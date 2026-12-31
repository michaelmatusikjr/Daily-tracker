# ToozDaily – project guide for Claude sessions

Read this first. Open `BACKLOG.md` only when you need an item's details or the user's recorded decisions for it. Keep sessions lean: don't re-derive what's written here.

## What it is
An offline-first **PWA** (plain HTML/CSS/vanilla JS ES modules, no build step) for daily tasks, habits and workouts. **One profile per account: the account is the profile** (user, 2026-12-08; #151): no profile switcher, no "profile" in user-facing text; the internal `<pid>` layer stays in storage and record keys. Live at **https://michaelmatusikjr.github.io/Daily-tracker/** (GitHub Pages serves the `main` branch; repo `michaelmatusikjr/Daily-tracker`). The user installs it to the iPhone Home Screen and tests there.
**The name is ToozDaily** (user, 2026-12-23; it was Daily Tracker). Ids nobody sees keep the old name, because changing one loses data, sign-ins or reminders: `dailyTracker:` storage keys and `dailyTracker-` databases, `daily-tracker/…` crypto and hash labels, `app: 'daily-tracker'` in backups, the `daily-tracker-push` Worker and D1, and the repository and its web address.

## New features: three options first (user, 2026-12-02)
Before building anything new (a feature, a new screen, a change to how the app fundamentally behaves), propose **3 options** and ask the user to choose (AskUserQuestion, one clear question):
- **2 solid, proven approaches** and **1 boundary-pushing idea** that hasn't been seen before.
- For each, a few sentences: how it feels to use, what's on screen, risks and cost (small / medium / large).
- **Recommend one.** Then ask, and build only after the user picks.
Small things (implementation details, naming, refactors, minor polish, bug fixes, changes the user already spelled out) don't need options: decide and do them.

## Layout
- **`CODEMAP.md`** (generated) lists every app and server file with its purpose and its section markers or exports. Find the file and line there, then read only that part. Don't open a whole large file to find one function.
- `sw.js` – service worker, versioned precache (`VERSION`). **Every new app file must be added to its precache list** and get a line in `tests/test-map.txt`.
- `js/store.js` – state, schema (`SCHEMA_VERSION`, migrations), `APP_VERSION`, storage keys (`dailyTracker:profiles`, `dailyTracker:data:<id>`), import/export validation.
- Sync, accounts and households follow the contract in **`SYNC.md`**, an index of topic files in `docs/sync/`. Open only the topic you touch. The rules behind the logic modules (barbell, Bible plan, task order, workout records) are in `docs/logic-rules.md`; what counts as done, late or missed in Stats is in `docs/task-history.md`.
- `server/` – Cloudflare Worker + D1 (rules-based recurrence in `src/recur.js` mirrors `js/logic.js`). Setup and API in `server/README.md`, release history in `server/CHANGES.md`, `npm test`.
- `js/guide/` – the Guide tab (off by default): `docs/guide.md`, with how to remove it.
- `tests/` – Playwright suites, `tests/unit/` Node tests, `run-all.sh`. `BACKLOG.md` – roadmap and decisions. `tools/` – code map and size check.

## Keep the code small (user, 2026-12-11)
Agents pay for every byte they read, so these hold for all new and changed code. `node tools/check-size.mjs` enforces them at each release.
- **App and server files under ~30 KB.** When a file gets close, split it along its `// ---------- name ----------` markers into a folder with an `index.js` that re-exports the same API. Splits are pure moves: no logic change in the same commit.
- **Comments explain why, an invariant or a data-safety rule. Nothing else.** No issue numbers, stage names, version history or restating the code; history lives in git and `BACKLOG.md`. A file starts with one comment line saying what it is (the code map shows it).
  `js/sync/` may stay above the 10% comment share for its data-safety notes (user, 2026-12-11), but no file there may grow past its baseline.
- **Docs under ~20 KB.** Add a new topic file and an index line instead of growing a doc.
- **Each one-time migration lives in its own file**, with a comment saying when it can be removed (for example, "remove once no account is waiting for X").
- **Logic checks go in Node unit tests** (`tests/unit/*.test.mjs`). Playwright only for what needs a real browser (DOM, service worker, IndexedDB, passkeys). A new Playwright suite needs a one-line reason at its top. When a logic check in a Playwright suite changes, move it to a unit test.
- **The app keeps the last 10 releases** in `RELEASES` (`js/whatsNew.js`); drop the oldest when adding one.
- A file that breaks a rule fails the check unless `tools/size-baseline.json` covers it. Entries there are added only with the user's OK and reason, can't grow, and are removed once the file meets the rule.

## Households and server notes
- Households (BACKLOG #149) are built (through 1.43.0 / 2.0.0). The binding contract is in the `docs/sync/households-*.md` files (see `SYNC.md`); read only the one you touch. Every household membership/key call must send `keyAuth` (`docs/sync/households-stage1.md` item 14).
- Migrations: 0009 = stage 4b, 0010 = household reminders, 0015 = quiet devices (all live). Never edit a live migration.
- Miniflare test ports are unique per suite (88xx, `grep -rn "port:" tests/`); next free: 8862 to 8864, then 8866.
- **Live deploy order for server changes:** back up D1 first (`npx wrangler d1 export daily-tracker-push --remote --output=<scratchpad>/d1-backup.sql`), then the migration (`wrangler d1 execute daily-tracker-push --remote --file=migrations/000N_….sql`), then `npx wrangler deploy`, then push the app to `main`, then check `SELECT * FROM meta` (`lastCronAt` within ~1 min). Set `WRANGLER_SEND_METRICS=false`. No rollback to the 1.8 Worker once households exist (server/README.md).

## Rules that must hold
- Use local date keys (`YYYY-MM-DD`), never `toISOString().slice`. Escape all user text (build DOM with `h()`/text nodes; no innerHTML with user data).
- Never lose user data: schema changes need a migration; imports are validated; destructive actions get Undo; profiles stay isolated.
- When releasing: bump **both** `VERSION` in `sw.js` and `APP_VERSION` in `js/store.js` to the same number.
- **Which number to raise (user, 2026-12-23):** the first for a big change in how the app works or feels (the Guide tab made it 4.0.0), the middle for a new feature, the last for a fix. The numbers after the raised one go back to 0. The server keeps its own version.
- Never commit secrets. `js/pushConfig.js` holds only the server URL + public VAPID key. The register key is a secret (user enters it in Settings › Advanced; the user has it).
- User preferences: short month names everywhere; notes about reminders appear only when reminders *won't* arrive with the app closed; ask before adding anything to a calendar or sending email.

## Testing
- `tests/run-all.sh t21 t25` runs specific browser suites (it starts the servers and holds a machine-wide lock; never run `node tests/tNN.js` directly). Chromium + `require('playwright')` are preinstalled; don't reinstall. Miniflare suites and t17 need `cd server && npm ci` once per container. Server tests: `cd server && npm test`.
- **Default: run only the suites the change affects.** `tests/affected.sh` lists them (reads `tests/test-map.txt`; add a line when you add an app file); or grep `tests/` for the changed selectors, strings and function names. A CSS change runs a smoke set (t1 t3 t62 nullcheck) + a screenshot. A version bump also needs t58 and t62; both read the version and release list from the code, so a release needs no test edits.
- **Logic first in Node:** recurrence, streaks, dates and workout records (`js/logic.js`, `js/dates.js`, `js/workouts.js`, other DOM-free modules) get tests in `tests/unit/*.test.mjs` (`node --test tests/unit/*.test.mjs`, under a second; the `unit` suite in run-all). Iterate there; run the browser suites once at the end.
- **Smart sleeps:** `run-all.sh` loads `tests/fastwait.js`, so `page.waitForTimeout(ms)` returns early once no open page can change before `ms` (no timer due, request, IndexedDB/crypto work or animation; with Playwright's clock, its fake timers). A sleep that waits for something a page can't see (server work after a response, push delivery, Node-side timers) must be a real sleep: `await new Promise((r) => setTimeout(r, ms))`. `FAST_WAIT=0` turns it off to check whether a failure is caused by it.
- **Writing tests:** never probe for something that may be absent with a locator's `textContent()`/`click()` without a timeout: Playwright waits 30 s each time (this once made t49 take 9 min). Read with `p.evaluate(() => document.querySelector(…)?.textContent ?? null)` or pass `{ timeout: 500 }`. Prefer `waitFor`-style polling over fixed `waitForTimeout` sleeps in new tests.
- **Full run (`tests/run-all.sh 2>&1 | tail -30`, directly in Bash) only** when a change touches sync, accounts, storage migrations or import/export, reminders/push, the service worker's file list, or the server. Once per release at most; after it passes, later fixes re-run only their affected suites.
- Add a `tests/tNN.js` for a new feature; update older suites' expectations when behaviour changes on purpose, and delete checks for behaviour that no longer exists as part of the same change.
- **GitHub Actions** (`.github/workflows/browser-tests.yml`, user 2026-12-11) runs the full suite on every push and pull request, in 4 shards (`SHARD=i/4 tests/run-all.sh`), with Chromium and npm cached. Read it with `gh api repos/michaelmatusikjr/Daily-tracker/commits/<sha>/check-runs`: the "Browser suite" check is the result; failed suites are `FAIL <suite>` annotations on the shard checks (`check-runs/<id>/annotations`). Use it for full runs, or whenever Chromium isn't available locally.
- `tests/b191-*.json` are rewritten by t26: restore them (`git checkout -- tests/b191-*.json`), don't commit them. If a suite flakes, check `pgrep -af http.server` for leftovers first.

## How to work (user, 2026-12-10: as lean as ToozBudgeting)
1. **Do the work directly in this session.** Don't spawn builder, test-runner or fix subagents. Read only the files the change needs.
2. **One review agent only for risky new logic:** genuinely new data-safety, sync, migration or server/security logic gets one fresh adversarial QA subagent on the risky part of the diff (`git diff main..HEAD -- <paths>`). Everything else: self-review + the affected suites (+ a screenshot for visible UI changes).
3. **Release** (standing approval, user 2026-11-30): when the tests pass (a full run may be the "Browser suite" check on the branch head, see Testing), bump `VERSION` in `sw.js` and `APP_VERSION` in `js/store.js` to the same number, add the release to `RELEASES` in `js/whatsNew.js` (plain-text list; see its header; no need to ask the user about it; keep the last 10), run `node tools/codemap.mjs` and `node tools/check-size.mjs` (a failure stops the release: fix it or ask the user for an exception), commit, and fast-forward `main` (`git push origin <commit>:main`). Server deploys the release needs are covered; still ask before changing server secrets or deleting user devices/data. Don't poll GitHub Pages.
4. Mark the item Done in `BACKLOG.md` with the version. Prune `BACKLOG.md` only when it grows past ~20 KB (keep Open items and decisions that still apply). Then tell the user briefly what changed (the app updates itself quietly; release notes show only in Settings › What’s new).
5. Never commit half-done work.

## Push server (deployed)
- Worker: `https://daily-tracker-push.michael-matusik-jr.workers.dev`, D1 `daily-tracker-push`, cron every minute. Config in `server/wrangler.toml` (no secrets). Secrets `VAPID_PRIVATE_KEY`, `REGISTER_KEY` live only in Cloudflare.
- Deploy from a cloud session: the Cloudflare API token is saved as a network secret for `api.cloudflare.com` in the user's Default environment. Run wrangler with `CLOUDFLARE_API_TOKEN=proxy-injected` (the proxy injects the real token) and `CLOUDFLARE_ACCOUNT_ID` from `GET /client/v4/accounts`. `workers.dev` is not reachable from the sandbox; check health via D1 (`SELECT * FROM meta` → `lastCronAt`).
- Never change server secrets or delete user devices without the user's OK.
