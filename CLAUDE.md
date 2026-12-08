# Daily Tracker – project guide for Claude sessions

Read this first; read `BACKLOG.md` for what to build next and the user's recorded decisions. Keep sessions lean: don't re-derive what's written here.

## What it is
An offline-first **PWA** (plain HTML/CSS/vanilla JS ES modules, no build step) for daily tasks, habits, workouts, journal. **One profile per account: the account is the profile** (user, 2026-12-08; #151): no profile switcher, no "profile" in user-facing text; the internal `<pid>` layer stays in storage and record keys. Live at **https://michaelmatusikjr.github.io/daily-tracker/** (GitHub Pages serves the `main` branch; repo `michaelmatusikjr/Daily-tracker`). The user installs it to the iPhone Home Screen and tests there.

## New features: three options first (user, 2026-12-02)
Before building anything new (a feature, a new screen, a change to how the app fundamentally behaves), propose **3 options** and ask the user to choose (AskUserQuestion, one clear question):
- **2 solid, proven approaches** and **1 boundary-pushing idea** that hasn't been seen before.
- For each, a few sentences: how it feels to use, what's on screen, risks and cost (small / medium / large).
- **Recommend one.** Then ask, and build only after the user picks.
Small things (implementation details, naming, refactors, minor polish, bug fixes) don't need options: decide and do them.

## Layout
- `index.html`, `css/styles.css`, `manifest.webmanifest`, `icons/`
- `sw.js` – service worker: versioned precache (`VERSION`), push + notificationclick handlers. **Every new app file must be added to its precache list.**
- `js/store.js` – state, schema (`SCHEMA_VERSION`, migrations), `APP_VERSION`, profiles index (`dailyTracker:profiles`, `dailyTracker:data:<id>`), import/export validation. `js/profiles.js` profile UI.
- `js/logic.js` – recurrence, streaks, weekly-habit rules, `dayProgress`. `js/dates.js` – local-date helpers and formatters (short month names everywhere).
- `js/actions.js` – all mutations (with Undo). `js/forms.js` task/habit forms. `js/taskView.js` View-task sheet. `js/itemMenu.js` long-press menus. `js/ui.js` sheets/toasts/gestures.
- `js/workouts.js` + `js/workoutForm.js` – workouts and records (1RM, 3×5 rules, bodyweight periods, cardio standard distances). `js/attachments.js` – task photos in IndexedDB (`dailyTracker-files`). `js/habitIcon.js` – habit image/Genmoji icons.
- `js/push.js` + `js/pushConfig.js` + `js/reminders.js` + `js/notify.js` – reminders: local timers, plus closed-app Web Push via the server.
- `js/sync.js` + `js/syncCrypto.js` + `js/account.js` – accounts and end-to-end encrypted sync (see `SYNC.md`): records, shadows/keys in IndexedDB `dailyTracker-sync`, state in `dailyTracker:sync`, Settings › Account UI. `js/fileSync.js` – phase 2: task photos as encrypted files (`server/src/files.js`), background upload/download, the delayed account clean-up; the register key syncs as the account record `acct/registerKey`. Tests: `tests/t39.js`–`t45.js` (t42 now lives in t41; real Worker in Miniflare, app on `http://localhost:8080` for passkeys).
- `js/household.js` – households data/crypto layer (API in its top comment; no UI). `js/householdUi.js` – Settings › Household (`#settings/household[/<account id>]`), the `#hh=` invite-link dialog, the profile menu's Household section, the header strip for another person's profile, the sign-out confirm; `js/extGuard.js` – read-only guard for non-editable kinds in another person's profile. `js/householdTab.js` – Today's `Mine | Household` switch and the combined schedule (stage 4a, test `tests/t101.js`). Tests: `tests/t96.js` (layer), `tests/t97.js` (UI).
- `js/invites.js` (invite codes: owner UI in Settings › Advanced › Friends and invites since 1.36.0, the `#invite=` link) + `js/setup.js` ("Install first"/"Open in your browser" gate and the Get set up wizard) + `js/platform.js` (device/browser context: each person sees only their own steps). Server: `server/src/invites.js`. Tests: `tests/t49.js`.
- `js/google.js` – optional "Continue with Google" (lazy Google Identity Services, popup mode; client ID in `js/pushConfig.js`) + passphrase that unlocks the data key on new devices (SYNC.md › Google sign-in). Server: `server/src/google.js` (ID-token check) and `/api/google/*` in `server/src/account.js`. Tests: `tests/t64.js`, `server/test/google.test.mjs`. Since 1.25.0 Face ID (a passkey with PRF) is the primary unlock and the passphrase a fallback (SYNC.md › Face ID first; `biometric()` wording in `js/platform.js`; tests `tests/t68.js`).
- `js/views/*.js` – today, habits, habitDetail, workouts, calendar, stats, completed, settings, widgets.
- `server/` – Cloudflare Worker + D1 push server (rules-based recurrence in `src/recur.js`, mirrored from `js/logic.js`; VAPID/aes128gcm in `src/webpush.js`). Has its own `README.md` and `npm test`.
- `tests/` – Playwright browser suites + `run-all.sh`. `BACKLOG.md` – roadmap and decisions.

## Households (BACKLOG #149): where we are (updated 2026-12-08)
- **Read first:** BACKLOG #149 (the user's decisions, stages, NEXT step, stage-2 blockers) and SYNC.md › "Households (backlog #149, stage 2–4)" (binding contract: model, keyrings/epochs, grants, invites, rotation, spaces, server API, "Stage 1 as built" #1–#22, "Decisions for the user", "Build split", tests). Don't re-derive or re-ask what's recorded there.
- **Done:** 1.36.0 Settings cleanup (t92). 1.37.0 foundation: server 1.9.0 (migration 0007 **applied live**), key pair, epoch-aware sync, account-private records (t94). 1.38.0 stage 2: blockers (t95), `js/household.js` (t96), Settings › Household UI + invite link + profile-menu Household section (t97); choices in SYNC.md › Stage 2 as built.
- **Next:** stage 4b (Watch, notifications, Nudge; migration 0009), see BACKLOG #149 › NEXT. Reserved Miniflare ports: t93 8833, t95 8835, t96 8836, t97 8837 (t99 8838, t100 8839, t101 8840, t102 8841; next free: 8842). Every household membership/key call must send `keyAuth` (SYNC.md #14). Stage 4b will need migration 0009 (0008 = display name, #150; never edit a live migration).
- **Live deploy order for server changes:** back up D1 first (`npx wrangler d1 export daily-tracker-push --remote --output=<scratchpad>/d1-backup.sql`), then the migration (`wrangler d1 execute daily-tracker-push --remote --file=migrations/000N_….sql`), then `npx wrangler deploy`, then push the app to `main`, then check `SELECT * FROM meta` (`lastCronAt` within ~1 min). Set `WRANGLER_SEND_METRICS=false` (the metrics host is blocked). No rollback to the 1.8 Worker once households exist (server/README.md).

## Rules that must hold
- Use local date keys (`YYYY-MM-DD`), never `toISOString().slice`. Escape all user text (build DOM with `h()`/text nodes; no innerHTML with user data).
- Never lose user data: schema changes need a migration; imports are validated; destructive actions get Undo; profiles stay isolated.
- When releasing: bump **both** `VERSION` in `sw.js` and `APP_VERSION` in `js/store.js` to the same number.
- Never commit secrets. `js/pushConfig.js` holds only the server URL + public VAPID key. The register key is a secret (user enters it in Settings › Advanced; the user has it).
- User preferences: short month names everywhere; notes about reminders appear only when reminders *won't* arrive with the app closed; ask before adding anything to a calendar or sending email.

## Testing
- `tests/run-all.sh` runs every suite (servers on 127.0.0.1:8080 root and :8081 sub-path are started automatically). `tests/run-all.sh t21 t25` runs specific ones. Chromium + `require('playwright')` are preinstalled in cloud sessions; don't reinstall.
- t17 (push client) needs `cd server && npm ci` first. Server tests: `cd server && npm test`.
- t12's old "storage event → sheet appears" flake: leftover http.servers from older `run-all.sh` versions were suspected (fixed: the servers are now direct children the trap kills), but the real cause was t12's seed script re-seeding the legacy key in a helper tab (fixed in 1.15.0). If a suite flakes, check `pgrep -af http.server` for leftovers first.
- **Parallel + pick (BACKLOG #110):** `run-all.sh` runs 4 suites at once (`JOBS=n` to change), output in list order; t4 (patches `sw.js`) runs alone last. Every Miniflare suite has its **own port** (88xx; keep them unique when adding one). After a passing full run the tested tree is saved in untracked `tests/.last-pass`. `tests/affected.sh` prints the suites affected by changes since then (`tests/affected.sh --run` runs them and advances the marker; `tests/affected.sh <git-ref>` compares with a commit instead). It reads `tests/test-map.txt` (glob: suites; FULL for sw.js/store.js/sync/server/app.js/index.html; a version-only bump in sw.js/store.js maps to t58 t62; unmapped app files mean all suites): add a line when you add an app file.
- Always run browser suites through `tests/run-all.sh` (it holds a machine-wide lock so parallel agents/worktrees never share ports); never `node tests/tNN.js` directly while another run may be going.
- Add a new `tests/tNN.js` for each feature; update expectations in older suites when behaviour changes on purpose.

## Release workflow (tiered – keep it token-efficient)
1. Work on a feature branch; batch backlog items into one release.
2. **Model choice:** spin up an agent for each task using the *cheapest* model that can do it (`haiku` first, e.g. searches, simple edits, test runs); step up to `sonnet` and only then `opus` when the task genuinely needs it (complex logic, data safety, QA review). State the reason when using a more expensive model.
   - **Always (user, 2026-11-24):** `opus` only for QA reviews and for designing/building genuinely new data-safety logic. Fix rounds with a precise findings list → `sonnet`; small, well-described fixes → `sonnet` or `haiku`; running test suites and reporting results → a `haiku` agent (builders shouldn't sit waiting on long suite runs). Deploy/release commands: do them directly.
   - **Never commit half-done work** (e.g. while a builder is still editing the checkout), even if a hook asks. Commit only finished, tested steps; a builder commits its own work when done.
3. **Build:** for anything beyond a small fix, use one *fresh* builder subagent on the cheapest model that can handle it (see step 2) with a self-contained spec. Don't resume long-lived agents across releases. Small fixes: do them directly.
   - **Within a release, reuse the builder:** send scope additions and QA fix lists to the *same* builder (SendMessage) instead of spawning a new agent that has to re-learn the code. The builder records new items in `BACKLOG.md` itself, so the main session never edits files in a checkout a builder is using.
   - **Specs point at BACKLOG.md** (item numbers + decisions) instead of restating them; ask for a short bullet report.
4. **Test:** builders run only their new suites plus directly affected ones. Re-run only failing suites after fixes.
   - **Full run only for major changes (user, 2026-12-01):** run the full `tests/run-all.sh` once (directly in Bash, output trimmed to the summary with `| tail`, not through an agent) for feature releases, multi-item batches, and anything touching data safety, storage/import/export, sync, accounts, reminders/push, the service worker's file list, or the server.
   - **Quick fixes** (the user says "quick fix": small UI/wording/layout or single-behaviour fixes) skip the full run: run the new/changed suite plus the directly affected ones, found by grepping `tests/` for the changed selectors, strings and function names. A version bump always also needs t58 and t62 (they check the version and the release notes). If a "quick fix" turns out to touch one of the full-run areas above, say so and run the full suite anyway.
   - **Test only what changed since the last run (user, 2026-12-02):** once a full run has passed on a commit, later fixes in the same release re-run only the suites affected by those fixes. Never repeat a full run for a release.
   - **After each release, prune the tests (user, 2026-12-02):** review the release's new/changed suites against older ones; delete tests that no longer guard anything (removed or replaced behaviour) and merge suites that walk the same flow into one file. Keep `run-all.sh` in step. A cheap model can do this; report what was removed or merged.
   - Server dependencies: the Miniflare suites (t39–t41, t43–t45, t48, t49, t60, t63, t64, t65, t68, t88, t92, t94–t97) need `cd server && npm ci` first in a fresh container.
   - `tests/b191-*.json` are rewritten by t26 on every run; restore them (`git checkout -- tests/b191-*.json`), don't commit them.
5. **QA gate (risk-based, diff-scoped):** give the QA agent only the risky part of the diff (`git diff main..HEAD -- <paths>`) plus the backlog items it implements, not the whole repo.
   - Data safety, storage/import/export, sync, reminders/push, security, server changes → one *fresh* QA subagent reviewing a `git archive` copy (adversarial, verdict + ranked findings).
   - Cosmetic/wording/layout → no QA agent; relevant suites + a screenshot check.
   - **Don't poll:** no sleep loops waiting on GitHub Pages or agents; check Pages only if the user reports a problem.
6. **Release:** fast-forward `main` to the tested commit (`git push origin <commit>:main`). Only QA-approved/tested commits go to `main` because Pages serves it live.
   - **Standing approval (user, 2026-11-30):** when the user asks for something to be built, release it to `main` as soon as it passes the tests (and QA where required). Don't ask for an OK first; the user wants to see it live. Server deploys that the release needs are covered too. Still ask before changing server secrets or deleting user devices/data.
6b. **What's new (every release):** all changes go in the release notes as a plain list (Settings › What's new); bug fixes never go in the tour. **Before touching the release notes, ask the user (user, 2026-12-03):** (1) which of this release's items get a tour page (`tour: true` + a snip, see #76), only the most important ones; (2) whether to keep any earlier releases' tour pages in the tour (`TOUR_KEEP` in `js/whatsNew.js`). "Defer to next release" is always an option. Do nothing with the release notes until the user answers. The automatic tour after an update shows only the current release's tour items; kept pages are shown by Settings › What's new › Replay tour. A cheap model can write the entries once the user has answered.
7. Mark items Done in `BACKLOG.md` with the version. **Then prune `BACKLOG.md` (user, 2026-12-02):** keep only the Open items and the items completed in this release. Delete older Done entries and finished release plans/build notes; git history keeps them. If an older entry holds a decision that still applies to open or future work, move that decision into the open item it affects (or into CLAUDE.md if it's a standing rule) before deleting it. Then tell the user briefly what changed and to tap **Reload** in the app.

## Push server (deployed)
- Worker: `https://daily-tracker-push.michael-matusik-jr.workers.dev`, D1 `daily-tracker-push`, cron every minute. Config in `server/wrangler.toml` (no secrets). Secrets `VAPID_PRIVATE_KEY`, `REGISTER_KEY` live only in Cloudflare.
- Deploy from a cloud session: the Cloudflare API token is saved as a network secret for `api.cloudflare.com` in the user's Default environment. Run wrangler with `CLOUDFLARE_API_TOKEN=proxy-injected` (the proxy injects the real token) and `CLOUDFLARE_ACCOUNT_ID` from `GET /client/v4/accounts`. `workers.dev` is not reachable from the sandbox; check health via D1 (`SELECT * FROM meta` → `lastCronAt`).
- Never change server secrets or delete user devices without the user's OK.
