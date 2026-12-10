#!/usr/bin/env bash
# Lists (or runs) only the suites that can be affected by what changed since the last passing run.
# Usage:  tests/affected.sh              # print suites for changes since tests/.last-pass (all suites if there is none)
#         tests/affected.sh <git-ref>    # changes since that commit instead
#         tests/affected.sh --run [ref]  # same, then run them via run-all.sh (a pass moves tests/.last-pass forward)
# "Changed" = the working tree (committed or not, untracked files included) compared with the recorded tree.
# Rules live in tests/test-map.txt (FULL / IGNORE / VERSION / glob: suites). Unmapped app files mean ALL suites.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
RUN=0; REF=""
for a in "$@"; do if [ "$a" = "--run" ]; then RUN=1; else REF="$a"; fi; done
MAP=tests/test-map.txt
ALLSUITES=$(sed -n 's/^  *ALL=(\(.*\))$/\1/p;s/^ALL=(\(.*\))$/\1/p' tests/run-all.sh)
TMPI="$(mktemp)"; rm -f "$TMPI"; trap 'rm -f "$TMPI"' EXIT
cur=$(GIT_INDEX_FILE="$TMPI" git add -A . >/dev/null 2>&1; GIT_INDEX_FILE="$TMPI" git write-tree)
if [ -n "$REF" ]; then base=$(git rev-parse "$REF^{tree}")
elif [ -f tests/.last-pass ]; then base=$(cat tests/.last-pass)
else echo "no tests/.last-pass yet: all suites" >&2; echo $ALLSUITES; base=""; fi
if [ -z "$base" ]; then picked="$ALLSUITES"
else
  files=$(git diff-tree -r --name-only "$base" "$cur")
  declare -A pick; all=0; notes=""
  addsuites() { for s in $1; do pick[$s]=1; done; }
  match() { # match <file> <space-separated globs>
    local f="$1" g; set -f; for g in $2; do [[ "$f" == $g ]] && { set +f; return 0; }; done; set +f; return 1; }
  while IFS= read -r f; do
    [ -z "$f" ] && continue
    if match "$f" "$(sed -n 's/^FULL: //p' $MAP)"; then
      if [ "$f" = sw.js ] || [ "$f" = js/store.js ]; then # a version bump alone is not a full run
        d=$(git diff-tree -p -U0 "$base" "$cur" -- "$f" | grep -E '^[+-][^+-]' | grep -vE "VERSION|CACHE" | wc -l)
        if [ "$d" -eq 0 ]; then addsuites "$(sed -n 's/^VERSION: //p' $MAP)"; continue; fi
      fi
      all=1; notes="$notes\nfull run: $f"; continue
    fi
    match "$f" "$(sed -n 's/^IGNORE: //p' $MAP)" && continue
    case "$f" in
      tests/unit/*) addsuites unit; continue;;   # Node unit tests (tests/unit/*.test.mjs)
      tests/*.js|tests/*.mjs)
        [ -f "$f" ] || continue   # a deleted suite or helper: nothing to run
        b=$(basename "$f"); n="${b%.*}"
        case "$n" in parse-test) n=parse;; biblePlansCheck) n=biblePlans;; bibleLogicCheck) n=bibleLogic;; esac
        if [[ " $ALLSUITES " == *" $n "* ]]; then addsuites "$n"
        else users=$(grep -lE "require\('\./$n(\.js)?'\)|from '\./$b'" tests/*.js tests/*.mjs 2>/dev/null | sed 's#tests/##;s#\.m\?js$##'); [ -z "$users" ] && all=1 || addsuites "$users"; fi
        continue;;
      tests/*) continue;;   # fixtures and data files
    esac
    hit=0
    while IFS= read -r line; do
      case "$line" in \#*|""|FULL:*|IGNORE:*|VERSION:*) continue;; esac
      if match "$f" "${line%%:*}"; then addsuites "${line#*: }"; hit=1; fi
    done <"$MAP"
    if [ $hit -eq 0 ]; then all=1; notes="$notes\nunmapped (all suites): $f"; fi
    case "$f" in js/logic.js|server/*) notes="$notes\nalso run: cd server && npm test";; esac
  done <<<"$files"
  if [ $all -eq 1 ]; then picked="$ALLSUITES"; else
    picked=""; for s in $ALLSUITES; do [ -n "${pick[$s]:-}" ] && picked="$picked $s"; done; fi
  [ -n "$notes" ] && printf "$notes\n" | sort -u >&2
fi
picked=$(echo $picked)
if [ $RUN -eq 1 ]; then
  [ -z "$picked" ] && { echo "Nothing to run: no app files changed since the last passing run."; MARK_PASS=1 true; exit 0; }
  echo "Running: $picked" >&2
  MARK_PASS=1 exec tests/run-all.sh $picked
fi
echo "$picked"
