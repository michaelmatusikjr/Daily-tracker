# Server release notes

What each server release added. Setup and the API are in [README.md](README.md).

## Encrypted reminder text (release 1.18.0)

Reminder text (task/habit names, times) never reaches the server in plaintext. Each device makes its own AES-256-GCM key (non-extractable, kept in the app's IndexedDB, never synced) and sends every rule's text as `enc` (base64url of a random 12-byte IV followed by the ciphertext of `{title, body}`, AAD = the rule id). The server validates only the size and alphabet of `enc` (24 to 2048 characters), stores it with the schedule fields, and forwards `{ enc, id, url, tag }` in the Web Push payload; the app's service worker decrypts it. Requests that still carry plaintext `title` / `body` (an app older than 1.18.0) are refused with a 400 telling the person to reload the app.

Upgrading an existing database: **deploy the Worker first, then run `npm run db:migrate:0003`.** (The migration removes the stored plaintext from every rule. If it ran before the deploy, the still-running 1.17 Worker could store plaintext again from 1.17 devices in the gap.) Re-running it later is safe and does nothing if there is no plaintext left; run it once more after the first 1.18 app opens if you want to be sure. Then publish the app. Devices send their rules again, encrypted, the next time the app opens; until then their rules send a generic "Reminder" notification.

What stays in plaintext on the server: fire times, recurrence, skip/exception dates, and the ids that appear in `id`, `url` and `tag` (ids only, no names). `url` and `tag` are not covered by the encryption's authenticated data (only the rule id is), so the server could change them; it cannot read or forge the text.

**No rollback to the 1.17 Worker** once 1.18 apps have uploaded their encrypted-only rules: the 1.17 Worker requires a plaintext `title`, so those devices' schedules could not be updated and their stored rules would fire without text.

## Google sign-in (release 1.23.1)

Optional "Continue with Google" next to username + password (details: `SYNC.md` › Google sign-in). Google only proves who someone is; their data stays end-to-end encrypted with a passphrase they choose. The server stores a SHA-256 hash of the Google account's `sub` and the passphrase-wrapped key (ciphertext), never the email.

- **`GOOGLE_CLIENT_ID`** (`wrangler.toml` `[vars]`, public, not a secret): the OAuth client ID of a Google Cloud "Web application" client whose **Authorized JavaScript origins** list the app's origin (`https://michaelmatusikjr.github.io`). No redirect URI and no client secret are needed (popup mode). The app has the same ID in `js/pushConfig.js` (`GOOGLE_CLIENT_ID`, `GOOGLE_ORIGINS`). Leave the var empty to turn Google sign-in off: the `/api/google/*` calls answer 404 and the app hides the button.
- The Worker verifies ID tokens itself (RS256 against `https://www.googleapis.com/oauth2/v3/certs`, cached; `iss`, `aud`, `azp`, `exp`, `iat`, and a single-use server challenge as the `nonce`).
- **Upgrading an existing database:** run `npm run db:migrate:0005` **once, before deploying the 1.23.1 Worker** (adds `accounts.google_sub` and `accounts.wrapped_gp` and the unique index `accounts_google`; it is not repeatable, and fresh installs skip it: `schema.sql` has the columns). Then `npx wrangler deploy`, then publish the app. Run the migration before re-running `npm run db:init`, because `schema.sql` now creates the index on the new column.
- Endpoints: `POST /api/google/options`, `/api/google/login`, `/api/google/create` (register key or invite code), `/api/google/link`, `/api/google/passphrase`, `DELETE /api/google`; `POST /api/account/password` and `DELETE /api/account` also accept a Google confirmation. Tests: `test/google.test.mjs`.

## Password for all + username change (release 1.8.0 of the server)

Every account gets a password (Google is an equal way in, the passphrase is retired), every key wrap gets its own random salt (stored here, not secret), usernames can change, and a signed-in device can approve a new one. Details and the exact contract: `SYNC.md` › "Password for all + username change".

- **Upgrading an existing database:** run `npm run db:migrate:0006` **once, before deploying the 1.8.0 Worker** (adds `accounts.kdf` (existing accounts become `1`, legacy), `pw_kdf_salt`, `rec_kdf_salt`, `pw_due_at`, `kdf_due_at`, `key_salt`, `key_hash`, `passkeys.prf_kdf_salt`, `legacy_prf` (set to 1 on every wrap that exists then), `sessions.via`, and the tables `username_history`, `server_keys`, `links`; additive only, nothing is deleted; not repeatable, and fresh installs skip it: `schema.sql` has everything). Then `npx wrangler deploy`, then publish the app. **No secret changes:** the key for the fake salts is created by the Worker itself in `server_keys`.
- Each existing account does a one-time **Security update** in the app (`/api/account/kdf/switch`, or `/kdf/restart` while it holds no data). Until then `POST /api/account/salt` reveals that the account exists (accepted, temporary). The owner's Friends list shows `kdf` per friend (2 = done).
- Older apps keep working on unswitched accounts; they can't create accounts (409 `UPDATE_APP`) or write wraps to switched ones.
- New endpoints: `POST /api/account/salt`, `/api/account/kdf/shown`, `/kdf/switch`, `/kdf/restart`, `/api/account/username`, `POST|DELETE /api/account/recovery`, and `/api/link/*` (start, poll, reveal; pending, offer, approve, deny). `GET /api/health` adds `accountApi: 2`. Tests: `test/signin.test.mjs`, `test/link.test.mjs`.
- **After the server QA:** a data-key verifier (`keyAuth`, an HMAC verifier like the password's) is required at create / switch / restart and with every link or passkey proof; link offer/approve need it; a fresh session counts as proof only after a password / create / recovery sign-in or with `keyAuth`; pushes and upload writes are conditional on their session (a restart racing them wins cleanly); after the 7 days only push and uploads pause; renames are limited to 10 attempts a day. See `SYNC.md` › "Contract changes after server QA".

## Households foundation (release 1.9.0 of the server)

Key pairs, keyring epochs, household spaces, invites, membership and rotations (backlog #149). Details and the exact contract: `SYNC.md` › "Households". Accounts that never join a household see no change: epoch 0 = today's keys, nothing is re-encrypted, and apps before 1.37 keep syncing them.

- **Upgrading an existing database:** run `npm run db:migrate:0007` **once, before deploying the 1.9.0 Worker** (adds `epoch` to `records`, `files`, `file_uploads` and `accounts` (all existing rows: 0), `records.writer` (NULL), `records.private` (0), `accounts.rotate_due` / `rotated_at`, the index `records_epoch`, and the tables `account_keys`, `households`, `household_members`, `hh_spaces`, `household_invites`, `key_grants`; additive only, not repeatable; fresh installs skip it: `schema.sql` has everything). Then `npx wrangler deploy`, then publish the app. Don't re-run `npm run db:init` on the live database before the migration (`schema.sql` creates `records_epoch` on the new column). **No secret changes.** Optional var `MAX_HOUSEHOLDS` (default = `MAX_ACCOUNTS`).
- New endpoints: `/api/household*` (keys, household, grants, invites with peek / accept / decline / confirm / reject, members role / remove, leave, rotate). Pull/push take `space` and `epochs=1`; push and photo uploads take `epoch` (and push `replaces` for compaction); account create accepts `X-Household-Invite` (only for households with an owner whose account isn't invited: else 403 `INVITE_SIGNUP_NOT_ALLOWED`). Membership and key changes need `keyAuth`. Push takes `private: true` per record (account-private `acct/*` records, own account only). `GET /api/health` adds `householdApi: 1`; `GET /api/account` adds `keyPair` and `household`. Tests: `test/household.test.mjs`.
- **No rollback to 1.8 once households exist.** The 1.8 Worker knows nothing of spaces, epochs, writers, private records or memberships: it would let owners' and members' apps misread rows of later epochs, write under stale keys and hand account-private rows to everyone. Rolling back is only safe while `SELECT COUNT(*) FROM households` is 0 and no account has `epoch > 0` or `rotate_due`; after that, fix forward. (Even then, private rows would reach apps before 1.37 as unreadable records and pause their photo clean-up.)

## Display name (release 1.10.0 of the server)

A cosmetic name (backlog #150): `accounts.display_name`, plain text, 1-40 characters, not unique, NULL = show the username. Never used for sign-in, salts, keys, rate-limit keys or the passkey name.

- **Upgrading an existing database:** run `npm run db:migrate:0008` **once, before deploying the 1.10.0 Worker** (adds the nullable column; additive only). Then `npx wrangler deploy`, then publish the app. No secret changes.
- `POST /api/account/display-name` `{ displayName }` (session only): NFC, trimmed, 1-40 characters, no control/format/invisible characters (400 otherwise); empty or `null` clears it. `displayName` (or `null`) is returned next to `username` in every sign-in answer, `GET /api/account`, the pull, household members / accepted invites / invite peek inviter, and the owner's Friends and invites lists. `GET /api/health` adds `displayNameApi: 1`. Tests: `test/display-name.test.mjs`.

## Household Watch, notifications and Nudge (release 1.11.0 of the server)

Households stage 4b (backlog #149; SYNC.md › Stage 4b as built). Owners and members can **watch** an item or a whole person and get a push when it is done or past due; owners can **nudge** a person. The server matches opaque tags only (HMAC under a key the household holds) and forwards ciphertext: it never sees item names, titles or notification text.

- **Upgrading an existing database:** run `npm run db:migrate:0009` **once, before deploying the 1.11.0 Worker** (new tables `watches` and `watch_done` only; repeatable). Then `npx wrangler deploy`, then publish the app. No secret changes. Back up D1 first (`wrangler d1 export`).
- Endpoints (all need a session; household members only): `PUT /api/household/watches` (full replace, ≤ 200; the watcher must be entitled to each keyring and hold the epoch, else 403 `NOT_ENTITLED { ids }`), `GET /api/household/watched?keyring=` (tags other people watch there, for the completing device), `POST /api/household/events` (a completion: the server pushes the encrypted text to every entitled watcher except the sender; an item is notified once per day), `POST /api/household/nudge` (owners only; 3/h per sender and recipient, 20/day per recipient, 409 `MUTED`), `POST /api/household/nudge/mute`, `GET /api/household/watchers` (who watches the caller's items; names and counts only). `GET /api/health` adds `householdWatchApi: 1`.
- **Past due:** a watch's `rule` is the reminder rule shape plus `graceMin`; the cron (same run as reminders, `src/watch.js`) sends it at due time + grace unless an event marked that date done, up to 15 minutes late, never later. `watch_done` rows are purged after 3 days; watches nobody may read any more are purged daily.
- **Assignment push (server 1.13.0, #170; no migration):** `POST /api/household/assign { to, epoch, id, enc }`, owners only, same checks as Nudge (recipient in the household, current epoch → 409 `EPOCH`) but **separate from Nudge**: not blocked by "Let owners nudge me", own limits in the existing `rate` table (30/hour per sender→recipient, 200/day per recipient, 429 `ASSIGN_LIMIT`), push tag `assign:<id>`. Answers `{ delivered }`. An app on a 1.12 server falls back to the nudge route on 404.
- Tests: `test/household-watch.test.mjs`.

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
