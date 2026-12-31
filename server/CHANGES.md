# Server release notes

What each server release added. Setup and the API are in [README.md](README.md).
Releases before 2.0.0 (encrypted reminder text, Google sign-in, passwords, households foundation, display name, Watch): [CHANGES-1.md](CHANGES-1.md).

## Household reminders, thanks and push kind (release 2.0.0 of the server)

Backlog #171 items 8, 10 and 4 (SYNC.md › 2.0 household reminders; 2.0 rotation, thanks, push kind, follow).

- **Upgrading an existing database:** back up D1, run `npm run db:migrate:0010` **once, before deploying 2.0.0** (new tables `hh_reminders` and `hh_reminder_done`; repeatable), then `npx wrangler deploy`, then publish the app. No secret changes.
- `GET` / `PUT /api/household/reminders` (owners): the owner's device schedules reminders for the people a household task is assigned to (full replace per item, ≤ 30 items, ≤ 12 rows per item, ≤ 400 rows; `stale` by `rev`, EPOCH 409, NOT_ENTITLED, REMIND_LIMIT 409). The cron sends each row at its due time unless a completion event cancelled that date (`hh_reminder_done`), with the same notification tag as the assignee's own copy.
- `POST /api/household/thanks { to, epoch, id, enc, kind: 'thanks' | 'dofor', keyring? }`: any member to any member (not the owner-only Nudge rule); `keyring: 'hk:<household id>'` seals under the household keyring. Limits: `thanks` 20/hour per pair, 100/day per recipient; `dofor` 30/hour, 200/day (429 `THANKS_LIMIT`).
- Every household push payload carries a non-secret `hh.kind` (`done | pastdue | nudge | assign | reminder | thanks | dofor`).
- Health: `householdRemindApi: 1`, `householdThanksApi: 1`. Tests: `test/household-watch.test.mjs`.

## Task request notices (app 2.6.0)

`POST /api/household/thanks` also takes `kind: 'ask'` (a household task request, its answer, or a hand-off), with its own limits (30 per sender and recipient an hour, 200 per recipient a day). Any member may send it to any other member, sealed under the household keyring like thanks; the server names the sender in `hh.from`. No migration.

## Task photos removed (app 2.8.0)

The app no longer has task photos, so the server stops storing them.

- **Upgrading an existing database:** run the Deploy server workflow with `migration: 0011_drop_photos.sql` (or back up D1 and run `npm run db:migrate:0011` **before deploying**). It gives each account's photo bytes back to `accounts.bytes`, then deletes every row of `files`, `file_chunks` and `file_uploads`. Safe to re-run. The tables stay (empty) until the cleanup release drops them.
- `/api/files/*` is gone (404) and the daily purge no longer looks at photo uploads. Apps older than 2.8.0 can no longer upload or download photos; they update on their next open.
- Tests: `test/files.test.mjs` removed; the 0011 migration is checked in `test/friends.test.mjs`.

## The encryption switch (app 2.9.0)

Rows stop being end-to-end encrypted (the switch's details are in git history; 3.0 rules: `docs/sync/plain.md`).

- **Upgrading an existing database:** run the Deploy server workflow with `migration: 0012_plain_switch.sql` (it backs up D1 first), then publish the app. The migration only adds `plain_at` to `accounts` and `hh_spaces` and the `records_e2e` table; nothing is rewritten until each phone opens 2.9.0.
- `POST /api/sync/convert` rewrites one space readable in one batch and keeps the old rows in `records_e2e`. Pulls take `plain=1` and say `plain`; pushes take `plain: true`. Apps older than 2.9.0 get 409 `UPDATE_APP` on a switched space.
- Rolling back: restore the D1 backup point; every device goes back to encrypted rows on its next sync.
- Tests: `test/plain-switch.test.mjs`.

## No encryption keys (app 3.0.0)

The key code goes (details: `docs/sync/plain.md`).

- **Deploying:** no migration. Run the Deploy server workflow (it saves a D1 restore point first), then publish the app right away: the server refuses apps from before 3.0 (409 `UPDATE_APP` without the `X-App-Api: 3` header), and those apps ask to update.
- Health says `appApi: 3`. Sign-in, Google and passkeys need no key material; `/api/sync/convert`, recovery, device approval, key grants and rotation are gone. Pushes are `{ records }` at epoch 0.
- Owners reset a member's password: `POST /api/household/members/<accountId>/password` (`newAuthKey`, `pwSalt`, `authKey` when the session isn't fresh); the member's sessions end.
- Still in D1 until the tidy (after every device runs 3.0, with the user's OK and a restore point): `records_e2e`, key tables and columns, photo tables.
- Rolling back: restore the D1 restore point and deploy the 2.9.x Worker; 3.0 apps then ask to update until the app goes back too.

## The tidy (server 3.2.0, migration 0013)

Drops what encryption and photos left in D1: `records_e2e`, `account_keys`, `key_grants`, `links`, the photo tables, the key columns of `accounts`, `passkeys` and `households`, and `plain_at`. No API change for 3.x apps; the account info and Friends detail no longer report photo counts.

- **Deploying:** every device must run 3.0 first. Run the Deploy server workflow with migration `0013_tidy.sql`: it saves a D1 restore point, runs the migration, then deploys. Run the migration once (it drops columns).
- Rolling back: restore the D1 restore point and deploy the 3.1.x Worker.

## Daily task lists (release 3.3.0 of the server)

Each person's open anytime tasks at their morning and afternoon times (6 AM and 4 PM by default, set in the app), built here from their synced records (`docs/sync/day-notices.md`). New: `PUT /api/account/day-notices`, table `day_notices`, a step in the every-minute cron, `dayLists: 1` in `/api/health`. The Worker now imports `js/logic.js` and `js/turns.js` from the app (bundled by wrangler).

- **Upgrading:** run the Deploy server workflow with migration `0014_day_notices.sql` (additive, repeatable; it saves a D1 restore point first). Then publish the app. Until a phone with the new app syncs, nothing is sent for that account.

## Nudge again? (release 3.4.0 of the server, app 3.13.0)

`POST /api/household/nudge` takes an optional `tag` (22 base64url characters, a hash of the household and item that the app makes) and `force`. When any owner nudged the same person with the same tag less than 2 minutes ago and `force` isn't `true`, it answers 409 `RECENT { by, at }` (the sender's account id and the time) and sends nothing, uncounted. The last nudge per person, tag and sender is a row in `rate` (`nr:<to>:<tag>:<sender>`, `count` = time), pruned by the cron. No migration; a request without `tag` works as before.

## Times a week (release 3.5.0 of the server, app 3.15.0)

A task can repeat a set number of times a week (`recur: { type: 'perWeek', times: 1–6 }`), Sunday to Saturday. The day-list notices skip a family task once its week has the count, and on days it's already done, using the week's done records. Reminders need no server change: the app sends such a task as `daily` with the met days in `skipDates`, plus a one-off catch-up rule. No migration.

## Household week start (release 3.6.0 of the server, app 3.23.0)

An owner can make the household's weeks start on Monday: the items-space `meta` record (name, picture) gets `weekStart: 1` (absent = Sunday). The day lists read it (only from a `meta` row an owner wrote) and group times-a-week counts by it, for household and personal tasks alike. Everything is still counted from dated check-offs, so past weeks regroup and nothing stored changes. No migration.

## Google-only sign-in (release 3.7.0 of the server, app 3.27.0)

`GOOGLE_ONLY = "1"` (`wrangler.toml` `[vars]`) makes Google the only way in (Mick, Dec 14: "Just Google sign ins"), switched on once every account had Google linked. Password and passkey ways in answer **410 `GOOGLE_ONLY`** ("Sign in with Google"): `/api/account/create`, `/api/account/salt`, `/api/account/login`, `/api/account/password`, every `POST /api/passkey/*`, and an owner's `POST /api/household/members/<id>/password`. `/api/google/create` takes no `authKey`/`pwSalt` (the account gets an empty verifier). Stored password verifiers and passkeys are kept but count for nothing: `GET /api/account` reports `hasPassword: false`, `googleOnly: true` and no passkeys. Proof (username change, account delete, household delete, an owner linking someone's Google) is a session under 15 minutes old or the person's own fresh Google answer (`google`; for the household link, the owner's goes in `proof` because `google` is the person being linked). `DELETE /api/google` answers 409: it's the only way in. `GET /api/health` adds `googleOnly`. No migration. Without the var (self-hosted servers, the test suites) everything works as before. Tests: `test/google-only.test.mjs`, browser suite `t145`.

## Every task in the daily lists (release 3.8.0 of the server, app 3.39.0)

The morning and afternoon lists now hold every open task of the day, timed and anytime (Mick, Dec 21): timed tasks first by time, each line starting with its time ("• 9:30 AM Dentist"), then the anytime ones. The morning title is "Today’s tasks: N". No migration.

## The day card link (release 3.9.0 of the server, app 3.42.0)

The daily list notices carry `url: '#open/day/<date>'` inside `enc`, so tapping one opens the day card. No migration. A phone that hasn't opened 3.42.0 yet shows "That reminder’s item was deleted" on tap, so each person opens the new app once.

## From earlier in the daily lists (release 3.10.0 of the server, app 3.44.0)

The lists start with tasks from earlier days, as Today's From earlier card has them: the person's own one-off tasks past their day, and repeating tasks (own and household that were theirs that day) not done on their last day until the next one is due. Each line starts with that day ("• Dec 19 Take out trash"). Check-offs are read back 400 days for this. No migration.

## New app name (release 3.10.1 of the server, app 4.1.0)

The name sent with passkey sign-up is ToozDaily. The passkey id (the hostname) is unchanged, so existing passkeys keep working. No migration.

## Quiet devices (release 3.11.0 of the server, app 4.4.0)

A device that hasn't opened the app for 60 days loses its sign-up, after one last alert on day 56 (Mick, Dec 23). Rules: `docs/sync/server-api.md` › Quiet devices.

- **Upgrading an existing database:** run the Deploy server workflow with `migration: 0015_quiet_devices.sql` (or back up D1 and run `npm run db:migrate:0015` once **before deploying**). It only adds `devices.warned_at`.
- Tests: `test/worker.test.mjs`.

## Missed one-time household tasks (release 3.12.0 of the server, app 4.37.0)

The daily lists' From earlier has one-time household tasks until they're done, as Today does (Mick, Dec 31), up to 400 days back. A check-off by someone who has left the household counts, and so does the second name on a task two people finished. No migration.

## "Did it for you" names the helper (release 3.12.1 of the server, app 4.37.1)

`POST /api/household/thanks` takes `by` with kind `dofor`: when an owner marks a task complete for a helper, `hh.from` is the helper. Owners only (403 `NOT_OWNER`); `by` has to be in the household and not the recipient. No migration.
