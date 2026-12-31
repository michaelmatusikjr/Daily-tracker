#!/usr/bin/env bash
# Runs the ToozDaily browser test suites (Playwright + Chromium), several at a time.
# Usage:  tests/run-all.sh            # every suite
#         tests/run-all.sh t21 t25    # only the named suites
#         JOBS=2 tests/run-all.sh     # change how many run at once (default 4)
# Output: one PASS/FAIL block per suite, always in list order (not finish order); exit code 1 if any suite failed.
# Needs: node, python3, and `require('playwright')` with Chromium available.
# t17 (push client) and t39–t45 (accounts and sync) also need the push server's dev dependencies: (cd server && npm ci).
#
# Parallel rules (keep them true when adding a suite):
#  - every suite that starts a Miniflare Worker uses its OWN port (88xx, grep tests/ for `port:`), so they can overlap;
#  - a suite that edits files the others read runs ALONE after the pool (EXCLUSIVE below: t4 patches sw.js);
#  - suites only share the two static servers (8080 root, 8081 sub-path), which are read-only.
# After a run where everything passed the state of the working tree is
# recorded in tests/.last-pass (untracked); tests/affected.sh uses it to pick only the suites a change can affect.
set -u
# Suites use fixed ports (8080/8081, Miniflare ports): only one run at a time on this machine,
# even from several checkouts/worktrees. Other runs wait here.
exec 9>/tmp/daily-tracker-tests.lock
flock 9
# Never test against another checkout's server: the ports must be free once we hold the lock.
for port in 8080 8081; do
  if python3 -c "import socket,sys; s=socket.socket(); sys.exit(0 if s.connect_ex(('127.0.0.1',$port))==0 else 1)"; then
    echo "Port $port is already in use (another server outside run-all.sh?): stop it first (pgrep -af http.server)." >&2; exit 2
  fi
done
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TESTS="$ROOT/tests"
TMP="$(mktemp -d)"
trap 'kill $P1 $P2 2>/dev/null; rm -rf "$TMP"' EXIT
JOBS="${JOBS:-4}"
EXCLUSIVE=" t4 "   # suites that modify shared files (t4 rewrites sw.js for a moment): run alone, last

# 8080 serves the app at the site root; 8081 serves it under a sub-path, like GitHub Pages.
ln -s "$ROOT" "$TMP/Daily-tracker-"
# The servers are direct children (no subshell), so the trap's kill really stops them.
python3 -m http.server 8080 --bind 127.0.0.1 --directory "$ROOT" >/dev/null 2>&1 & P1=$!
python3 -m http.server 8081 --bind 127.0.0.1 --directory "$TMP" >/dev/null 2>&1 & P2=$!
sleep 1

ALL=(unit biblePlans bibleLogic t1 t3 t4 t9 t10 t12 t14 t16 t17 t17-sw t18 t20 t21 t25 t26 t27 t28 t30 t31 t32 t33 t34 t35 t37 t38 t39 t40 t41 t43 t44 t45 t47 t48 t49 t51 t53 t54 t58 t59 t60 t61 t62 t63 t64 t65 t66 t67 t68 t69 t77 t81 t84 t86 t87 t88 t92 t95 t96 t97 t98 t99 t100 t101 t102 t103 t104 t105 t106 t107 t108 t109 t110 t113 t111 t112 t114 t115 t116 t117 t118 t119 t121 t122 t123 t124 t125 t126 t127 t128 t129 t130 t131 t132 t133 t134 t145 t146 t147 t148 t149 t150 t151 t153 t155 t159 t160 t167 t168 guideLists t158 t169 t170 t171 t172 t173 t174 t175 t176 t177 t178 t179 t180 t181 t182 t183 barbell nullcheck)
SUITES=("$@")
FULL=0
if [ ${#SUITES[@]} -eq 0 ]; then SUITES=("${ALL[@]}"); FULL=1; fi
# SHARD=i/n (CI): run only every n-th suite of the full list, starting at the i-th (FULL stays 0: a shard is not a full run).
if [ -n "${SHARD:-}" ] && [ $FULL -eq 1 ]; then
  si="${SHARD%/*}"; sn="${SHARD#*/}"; picked=(); k=0
  for s in "${ALL[@]}"; do [ $((k % sn)) -eq $((si - 1)) ] && picked+=("$s"); k=$((k + 1)); done
  SUITES=("${picked[@]}"); FULL=0
fi

run_one() { # run_one <suite>: writes $TMP/<suite>.out and $TMP/<suite>.rc, and the duration
  local s="$1" cmd out t0 rc
  case "$s" in
    unit) cmd=(node --test "$TESTS"/unit/*.test.mjs) ;;
    biblePlans) cmd=(node "$TESTS/biblePlansCheck.mjs") ;;
    bibleLogic) cmd=(node "$TESTS/bibleLogicCheck.mjs") ;;
    barbell) cmd=(node "$TESTS/barbellCheck.mjs") ;;
    *)     cmd=(node -r "$TESTS/fastwait.js" "$TESTS/$s.js") ;;  # fastwait.js: smart sleeps (see its header; FAST_WAIT=0 = off)
  esac
  out="$TMP/$s.out"
  [ -n "${KEEP_OUT:-}" ] && out="$KEEP_OUT/$s.out"
  t0=$SECONDS
  if (cd "$TESTS" && timeout -k 20 "${SUITE_TIMEOUT:-300}" "${cmd[@]}") >"$out" 2>&1 && ! grep -q '^FAIL' "$out"; then rc=0; else rc=1; fi
  echo $((SECONDS - t0)) >"$TMP/$s.dur"
  echo "$rc" >"$TMP/$s.rc"   # written last: its existence means "finished"
}

# Slowest first (durations of the previous run, if any) so the pool finishes together; output order stays the list order.
order=()
if [ -f "$TESTS/.durations" ]; then
  while read -r s; do order+=("$s"); done < <(
    for s in "${SUITES[@]}"; do echo "$(awk -v s="$s" '$1==s{print $2}' "$TESTS/.durations" | head -1 | grep . || echo 999) $s"; done | sort -rn | awk '{print $2}')
else order=("${SUITES[@]}"); fi
pool=(); last=()
for s in "${order[@]}"; do case "$EXCLUSIVE" in *" $s "*) last+=("$s") ;; *) pool+=("$s") ;; esac; done

fail=0; next=0
flush() { # print finished suites in list order
  while [ $next -lt ${#SUITES[@]} ]; do
    local s="${SUITES[$next]}"
    [ -f "$TMP/$s.rc" ] || break
    if [ "$(cat "$TMP/$s.rc")" = 0 ]; then echo "PASS $s"
    else
      out="$TMP/$s.out"; [ -n "${KEEP_OUT:-}" ] && out="$KEEP_OUT/$s.out"
      echo "FAIL $s"
      grep '^FAIL' "$out" | head -5; tail -3 "$out"; fail=1
    fi
    next=$((next + 1))
  done
}
T0=$SECONDS
running=0
for s in "${pool[@]}"; do
  while [ $running -ge "$JOBS" ]; do wait -n; running=$((running - 1)); flush; done
  run_one "$s" & running=$((running + 1))
done
while [ $running -gt 0 ]; do wait -n; running=$((running - 1)); flush; done
for s in "${last[@]+"${last[@]}"}"; do run_one "$s"; flush; done
flush

# Remember how long each suite took (for the next run's scheduling).
{ for s in "${SUITES[@]}"; do [ -f "$TMP/$s.dur" ] && echo "$s $(cat "$TMP/$s.dur")"; done; [ -f "$TESTS/.durations" ] && cat "$TESTS/.durations"; } | awk '!seen[$1]++' >"$TESTS/.durations.new" && mv "$TESTS/.durations.new" "$TESTS/.durations"
echo "Done: ${#SUITES[@]} suites in $((SECONDS - T0)) s ($JOBS at a time)."
# Record the tested state (a tree hash of the working directory) when everything passed, for tests/affected.sh.
if [ $fail -eq 0 ] && { [ $FULL -eq 1 ] || [ -n "${MARK_PASS:-}" ]; }; then
  (cd "$ROOT" && ix="$TMP/index" && GIT_INDEX_FILE="$ix" git add -A . >/dev/null 2>&1 && GIT_INDEX_FILE="$ix" git write-tree >"$TESTS/.last-pass" 2>/dev/null) || true
fi
exit $fail
