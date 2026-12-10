# Daily Tracker – project guide for Claude sessions

Read this first. Open `BACKLOG.md` only when you need an item's details or the user's recorded decisions for it. Keep sessions lean: don't re-derive what's written here.

## What it is
An offline-first **PWA** (plain HTML/CSS/vanilla JS ES modules, no build step) for daily tasks, habits, workouts, journal. **One profile per account: the account is the profile** (user, 2026-12-08; #151): no profile switcher, no "profile" in user-facing text; the internal `<pid>` layer stays in storage and record keys. Live at **https://michaelmatusikjr.github.io/daily-tracker/** (GitHub Pages serves the `main` branch; repo `michaelmatusikjr/Daily-tracker`). The user installs it to the iPhone Home Screen and tests there.

## New features: three options first (user, 2026-12-02)
Before building anything new (a feature, a new screen, a change to how the app fundamentally behaves), propose **3 options** and ask the user to choose (AskUserQuestion, one clear question):
- **2 solid, proven approaches** and **1 boundary-pushing idea** that hasn't been seen before.
- For each, a few sentences: how it feels to use, what's on screen, risks and cost (small / medium / large).
- **Recommend one.** Then ask, and build only after the user picks.
Small things (implementation details, naming, refactors, minor polish, bug fixes, changes the user already spelled out) don't need options: decide and do them.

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
- `js/freshGate.js` – 2.1 (#172 item 17): "Updating…" after an open / resume; edit actions are held (`hold()`) until the first sync (SYNC.md › 2.1 #8).
- `js/views/*.js` – today, habits, habitDetail, workouts, calendar, stats, completed, settings, widgets.
- `server/` – Cloudflare Worker + D1 push server (rules-based recurrence in `src/recur.js`, mirrored from `js/logic.js`; VAPID/aes128gcm in `src/webpush.js`). Has its own `README.md` and `npm test`.
- `tests/` – Playwright browser suites + `run-all.sh`. `BACKLOG.md` – roadmap and decisions.

## Households and server notes
- Households (BACKLOG #149) are built (through 1.43.0 / 2.0.0). The binding contract is SYNC.md › "Households (backlog #149, stage 2–4)"; read it only when touching household, key or sync code. Every household membership/key call must send `keyAuth` (SYNC.md #14).
- Migrations: 0009 = stage 4b, 0010 = household reminders (both live). Never edit a live migration.
- Miniflare test ports are unique per suite (88xx, `grep -rn "port:" tests/`); next free: 8853.
- **Live deploy order for server changes:** back up D1 first (`npx wrangler d1 export daily-tracker-push --remote --output=<scratchpad>/d1-backup.sql`), then the migration (`wrangler d1 execute daily-tracker-push --remote --file=migrations/000N_….sql`), then `npx wrangler deploy`, then push the app to `main`, then check `SELECT * FROM meta` (`lastCronAt` within ~1 min). Set `WRANGLER_SEND_METRICS=false`. No rollback to the 1.8 Worker once households exist (server/README.md).

## Rules that must hold
- Use local date keys (`YYYY-MM-DD`), never `toISOString().slice`. Escape all user text (build DOM with `h()`/text nodes; no innerHTML with user data).
- Never lose user data: schema changes need a migration; imports are validated; destructive actions get Undo; profiles stay isolated.
- When releasing: bump **both** `VERSION` in `sw.js` and `APP_VERSION` in `js/store.js` to the same number.
- Never commit secrets. `js/pushConfig.js` holds only the server URL + public VAPID key. The register key is a secret (user enters it in Settings › Advanced; the user has it).
- User preferences: short month names everywhere; notes about reminders appear only when reminders *won't* arrive with the app closed; ask before adding anything to a calendar or sending email.

## Testing
- `tests/run-all.sh t21 t25` runs specific browser suites (it starts the servers and holds a machine-wide lock; never run `node tests/tNN.js` directly). Chromium + `require('playwright')` are preinstalled; don't reinstall. Miniflare suites and t17 need `cd server && npm ci` once per container. Server tests: `cd server && npm test`.
- **Default: run only the suites the change affects.** `tests/affected.sh` lists them (reads `tests/test-map.txt`; add a line when you add an app file); or grep `tests/` for the changed selectors, strings and function names. A CSS change runs a smoke set (t1 t3 t62 nullcheck) + a screenshot. A version bump also needs t58 and t62; both read the version and release list from the code, so a release needs no test edits.
- **Logic first in Node:** recurrence, streaks, dates and workout records (`js/logic.js`, `js/dates.js`, `js/workouts.js`, other DOM-free modules) get tests in `tests/unit/*.test.mjs` (`node --test tests/unit/*.test.mjs`, under a second; the `unit` suite in run-all). Iterate there; run the browser suites once at the end.
- **Smart sleeps:** `run-all.sh` loads `tests/fastwait.js`, so `page.waitForTimeout(ms)` returns early once no open page can change before `ms` (no timer due, request, IndexedDB/crypto work or animation; with Playwright's clock, its fake timers). A sleep that waits for something a page can't see (server work after a response, push delivery, Node-side timers) must be a real sleep: `await new Promise((r) => setTimeout(r, ms))`. `FAST_WAIT=0` turns it off to check whether a failure is caused by it.
- **Writing tests:** never probe for something that may be absent with a locator's `textContent()`/`click()` without a timeout: Playwright waits 30 s each time (this once made t49 take 9 min). Read with `p.evaluate(() => document.querySelector(…)?.textContent ?? null)` or pass `{ timeout: 500 }`. Prefer `waitFor`-style polling over fixed `waitForTimeout` sleeps in new tests.
- **Full run (`tests/run-all.sh 2>&1 | tail -30`, directly in Bash) only** when a change touches sync, accounts/encryption, storage migrations or import/export, reminders/push, the service worker's file list, or the server. Once per release at most; after it passes, later fixes re-run only their affected suites.
- Add a `tests/tNN.js` for a new feature; update older suites' expectations when behaviour changes on purpose, and delete checks for behaviour that no longer exists as part of the same change.
- `tests/b191-*.json` are rewritten by t26: restore them (`git checkout -- tests/b191-*.json`), don't commit them. If a suite flakes, check `pgrep -af http.server` for leftovers first.

## How to work (user, 2026-12-10: as lean as ToozBudgeting)
1. **Do the work directly in this session.** Don't spawn builder, test-runner or fix subagents. Read only the files the change needs.
2. **One review agent only for risky new logic:** genuinely new data-safety, sync, encryption, migration or server/security logic gets one fresh adversarial QA subagent on the risky part of the diff (`git diff main..HEAD -- <paths>`). Everything else: self-review + the affected suites (+ a screenshot for visible UI changes).
3. **Release** (standing approval, user 2026-11-30): when the tests pass, bump `VERSION` in `sw.js` and `APP_VERSION` in `js/store.js` to the same number, add the release to `RELEASES` in `js/whatsNew.js` (plain-text list; see its header; no need to ask the user about it), commit, and fast-forward `main` (`git push origin <commit>:main`). Server deploys the release needs are covered; still ask before changing server secrets or deleting user devices/data. Don't poll GitHub Pages.
4. Mark the item Done in `BACKLOG.md` with the version. Prune `BACKLOG.md` only when it grows past ~20 KB (keep Open items and decisions that still apply). Then tell the user briefly what changed (the app updates itself; a What’s new banner shows after the update).
5. Never commit half-done work.

## Push server (deployed)
- Worker: `https://daily-tracker-push.michael-matusik-jr.workers.dev`, D1 `daily-tracker-push`, cron every minute. Config in `server/wrangler.toml` (no secrets). Secrets `VAPID_PRIVATE_KEY`, `REGISTER_KEY` live only in Cloudflare.
- Deploy from a cloud session: the Cloudflare API token is saved as a network secret for `api.cloudflare.com` in the user's Default environment. Run wrangler with `CLOUDFLARE_API_TOKEN=proxy-injected` (the proxy injects the real token) and `CLOUDFLARE_ACCOUNT_ID` from `GET /client/v4/accounts`. `workers.dev` is not reachable from the sandbox; check health via D1 (`SELECT * FROM meta` → `lastCronAt`).
- Never change server secrets or delete user devices without the user's OK.
