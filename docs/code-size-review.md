# Daily Tracker: code-size review and chunking plan (2026-12-11)

Handoff for a new Claude session working in `michaelmatusikjr/Daily-tracker`. Read `CLAUDE.md` first; its rules still apply: work directly, run only affected suites, release rules, and never lose user data. This file holds the findings and the plan. Nothing in it has been built yet.

**Status: waiting for the user's go-ahead.** The proposed first release is steps A, C, E and F below. Step B (removing one-time migrations) comes afterwards, only after the D1 check in B passes. Confirm with the user which steps to do before starting.

## Question asked
1. ToozBudgeting (`michaelmatusikjr/ToozBudgeting`) seems more complex, yet its code is much smaller. Why, and how can Daily Tracker's code shrink?
2. How can Daily Tracker be split up so an agent knows exactly where to edit without reading everything?

## Measurements (at Daily Tracker commit e97f0f1, version 2.4.1)

| | Daily Tracker | ToozBudgeting |
|---|---|---|
| App code (js, sw, html) | **1,856 KB**, 108 files | **730 KB**, 47 files |
| Server | 350 KB (`server/src`) | 180 KB (`worker-bank/src`) |
| Tests | **2.4 MB** (84 Playwright suites + 2 Node unit files) | 322 KB (Node unit tests only) |
| Docs agents read | ~395 KB (SYNC.md alone is 277 KB) | ~37 KB (HANDOFF.md) |
| Share of code that is comments | **20%** (436 KB) | 7% (65 KB) |

*What was counted: tracked text files only. Left out of both repos: images, fonts, `package-lock.json`, and Daily Tracker's `tests/b191-*.json` fixtures. Mockup HTML (~72 KB, `mockups/*.html`) is counted under app code.*

### Daily Tracker app code by area
| Area | KB | Files |
|---|---|---|
| Accounts / E2E sync / crypto | 472 | sync.js (236), account.js (75), syncCrypto, fileSync, secUpdate, deviceLink, ownServer, google, acctUi, freshGate, eraseDevice, takeover, pushKey, invites, setup, platform |
| Households | 350 | household.js (114), householdUi, family, watch (55), householdTab, assignUi, hhRemind, thanks, thanksArt, familyDetails, familyRemind, views/familyRows, householdItems, householdHistory, householdOrder, friends, extGuard, nudge |
| Push / reminders | 70 | push, reminders, notify, notifyLog, myReminders, upcomingReminders, pushConfig |
| What's new (release notes) | 54 | whatsNew.js (52 releases) |
| Profiles / profile merge | 51 | combine.js, profiles.js |
| **Everything else: tasks, habits, workouts, journal, Bible, views, store** | **~860** | Comparable to ToozBudgeting's whole app (730) |

## Why Daily Tracker is bigger
1. **End-to-end encryption (biggest reason).** ToozBudgeting's server stores readable records, and the newest edit wins per record; its `js/sync.js` is 8 KB. Daily Tracker encrypts everything on the device. That brings key pairs, keyrings and epochs, passkeys with PRF (Face ID), a Google passphrase, a recovery key, approve-from-another-device, encrypted photo files, and a server that matches on hashed tags only. `js/sync.js` alone is 236 KB (3,951 lines).
2. **Households on top of E2E (350 KB).** Watch, Nudge, thank-yous, assignments and take-turns all work with data the server can't read.
3. **One-time migrations still in the live code (~130–150 KB):**
   - the profile merge (#151): `js/combine.js` (37 KB), sync.js lines ~1257–1892 and ~3792–3934 (~46 KB), and the store.js section "One profile per account" (~line 1472)
   - the Security update ("the one-time switch"): `js/secUpdate.js` (13 KB) and sync.js sections at ~2406 and ~3046 (~22 KB)
   - `js/profiles.js`
   - the code for data written by pre-1.3 tabs (store.js from ~line 1662, plus the `legacyBaseline` handling)
4. **Long comments (436 KB).** Many retell history ("stage 4b", "#172 item 2", "2.1") instead of explaining why the code works the way it does.
5. **Release notes in code.** `js/whatsNew.js` holds all 52 releases (54 KB); the What's new sheet renders all of them.
6. **Tests and docs.** 84 Playwright suites where ToozBudgeting uses only quick Node tests. SYNC.md is 277 KB (~70k tokens if an agent opens it). `docs/design-164-reset-link.md` is 35 KB, `server/README.md` 28 KB and `README.md` 24 KB.

Not worth cutting: E2E encryption and households are deliberate features. Their size is real complexity.

## Plan to reduce the code (most value first)

| Step | Saves | Risk |
|---|---|---|
| A. Trim comments to the "why" only; history stays in git and BACKLOG.md | ~200–250 KB | None (pure refactor) |
| B. Remove the finished one-time migrations, with their tests and server endpoints | ~130–150 KB app, plus tests and server code | Medium: D1 check first (see below) |
| C. Keep the last ~10 releases in `RELEASES`; drop the older ones | ~40 KB | Low (older notes no longer show in the app) |
| D. Move logic checks from Playwright to `tests/unit/*.test.mjs`; merge overlapping suites; delete checks for removed features | Large share of the 2.4 MB, plus faster runs | Low–medium |
| E. Split SYNC.md into topic files with an index | Agents stop loading ~70k tokens | None |

Estimated app size after A, B and C: ~1.35–1.45 MB.

### Notes per step
- **A:** Keep comments that explain a non-obvious why, an invariant, or a data-safety rule. Keep the SYNC.md pointers, but as `SYNC.md › <topic>` (updated to the new file names after E). Remove "as built in stage X" narratives, issue-number trails and restated code. Don't change any code in the same commit. Run the smoke set plus the suites for the touched files.
- **B:** Before removing anything, check live D1 **read-only**. Confirm that no account is still waiting for the Security update or Choose a password (`SECURITY_UPDATE_REQUIRED` / `PASSWORD_REQUIRED` paths) and that no profile merge is pending (there should be no device that still has several profiles). Ask the user before touching server endpoints. Follow the deploy order in CLAUDE.md for any server change; never edit a live migration. Keep the schema migrations 0→24 in store.js: old backups still need them to import. Run a full test run (this touches sync, accounts and storage). Per CLAUDE.md, this also gets one adversarial QA subagent on the diff.
- **C:** This is a behaviour change the user should OK: older release notes disappear from the app.
- **D:** Do this gradually, when a feature gets touched; it doesn't need its own project.

## Chunking plan: make edits findable without reading whole files

- **F1. Split the giant files along the section markers they already have** (`// ---------- name ----------`). Target: no file over ~30 KB (ToozBudgeting's typical size).
  - `js/sync.js` (236 KB) → `js/sync/` folder: `state.js` (persisted state, who is signed in), `api.js` (server calls), `flatten.js`, `shadows.js`, `cycle.js`, `keys.js` (generation, key pair, unlock setup, approve wrap), `passkeys.js`, `google.js`, `recovery.js` (recovery key, password, username), `approve.js`, `accountMgmt.js`, `files.js` (for fileSync), plus `index.js` that re-exports the current public API so importers don't change. Migration-only sections (combine, Security update) go to their own files so step B can delete whole files.
  - `js/household.js` (114 KB) → `household/store.js` (IndexedDB, cache, listeners), `trust.js`, `grants.js`, `spaces.js` (records, syncing one space, the cycle), `family.js` (stage 3 items), `others.js` (other people's profiles, other accounts' spaces), `rotation.js` (rotations, compaction), `flows.js`, `index.js`.
  - `js/store.js` (95 KB) → `store/migrations.js` (schema 0→24), `store/profiles.js` (index, profile API), `store/syncHelpers.js`, `store/index.js` (runtime store). Also split `js/account.js` (75 KB) into the panel and the flows (the existing split at line ~527).
  - Every new file goes in `sw.js`'s precache list and in `tests/test-map.txt`. Bump `VERSION`/`APP_VERSION` together. The service worker's file list changes, so run the full test run once.
  - Pure moves only: no logic changes in the split commits. After each split, run `node --check` on every changed file and the affected suites.
- **F2. Add a generated code map.** `tools/codemap.sh` writes `CODEMAP.md`: every app/server file with its one-line purpose (the first comment line) and its exported functions with line numbers. Regenerate it at each release (add that to the release steps in CLAUDE.md). CLAUDE.md then says: "Find the file in CODEMAP.md, then read only that file (or only the function's lines)."
- **F3. Give every file the same header:** line 1 says what the file owns; line 2 says what's not here ("X lives in Y"). Many files already have the first half.
- **E (from the reduction plan). Split SYNC.md** into `docs/sync/` topic files (for example `crypto.md`, `accounts.md`, `passkeys-faceid.md`, `google.md`, `approve-device.md`, `households.md`, `household-stage4.md`, `files.md`, `migrations-history.md`) plus a one-page `docs/sync/README.md` index. Update the pointers in CLAUDE.md and in code comments to the topic files.
- **Shrink CLAUDE.md's Layout section** to a pointer to CODEMAP.md, plus the few rules that aren't obvious from the code.

## Suggested order
1. Release 1 (no behaviour change): F1 splits → F2 code map → F3 headers → E SYNC.md split → A comment trim → C release-notes trim (after the user OKs C). Full test run once, then release per CLAUDE.md.
2. D1 read-only check for step B; report the result to the user.
3. Release 2: B (migration removal) with QA review, if the check passes and the user OKs it.
4. Ongoing: D, a little at a time.
