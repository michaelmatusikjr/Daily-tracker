# Daily Tracker push server

An optional, free server that sends Daily Tracker reminders as **Web Push notifications**, so they arrive even when the app is closed. It runs on **Cloudflare Workers** (free plan) with a **D1** database (free plan).

You don't need this to use Daily Tracker. Without it, reminders still work while the app is open or was recently used.

## How it works

- When you turn on **Settings › Reminders › Remind me even when the app is closed**, the app asks your browser for a push subscription and registers it with this server. The server returns a random device id and a secret token. Only a SHA-256 hash of the token is stored.
- The app sends **reminder rules**: one per task or habit reminder, with the local time, the repeat pattern (daily, weekdays, weekly, monthly, every N days), the dates to skip, and your time zone. It sends them again whenever something changes.
- Every minute a cron trigger finds the reminders that are due (at most 10 per device and 200 in all per run, taking turns between devices), encrypts each one for your device (RFC 8291, aes128gcm), signs the request with your VAPID key (RFC 8292), and sends it through your browser's push service (Google, Mozilla, Apple…).
- The rules repeat on the server, so reminders keep coming even if you don't open the app for weeks.
- A reminder the server couldn't send within 15 minutes of its time (for example during a Cloudflare outage) is skipped. It is never sent hours late.
- **Limits:** at most 500 rules per device, and the time zone must be a real IANA time zone.

### What is stored, and for how long

| Data | Kept until |
|---|---|
| Device id, token **hash**, push subscription (endpoint and keys), time zone | You turn the feature off, reset the app's data, or the push service reports the subscription is gone (404/410). Devices not seen for **180 days** are deleted. |
| Reminder rules: title, body, link, time, repeat pattern, skip dates | Replaced on every sync; deleted with the device. With **Hide reminder text** on, titles and bodies are generic and contain no task or habit names. |
| Sent markers (rule id + date), so nothing is sent twice | 3 days |
| Rate-limit counters (per IP or device, per hour) | About 2 hours |
| The timer's last run time and last error (for `/api/health`) | Overwritten every minute |

Links contain only random ids and a date, for example `./#open/task/<profileId>/<taskId>/2026-11-20`. There are no names in them.

## Deploy (about 15 minutes)

You need a computer with a terminal. These steps also work from a phone with a cloud terminal such as GitHub Codespaces. The app's error messages refer to the step numbers below.

1. **Create a free Cloudflare account** at <https://dash.cloudflare.com/sign-up>.
2. **Install Node.js 20 or newer** from <https://nodejs.org> (the "LTS" button).
3. **Install the tools.** In a terminal, go to this folder:
   ```sh
   cd server
   npm install
   ```
4. **Log in to Cloudflare.** This opens your browser:
   ```sh
   npx wrangler login
   ```
5. **Make your keys:**
   ```sh
   npm run setup-keys
   ```
   It prints three values. Keep the terminal open.
   - **VAPID public key:** not secret.
   - **VAPID private key:** secret.
   - **Register key:** secret.
6. **Create the database:**
   ```sh
   npx wrangler d1 create daily-tracker-push
   ```
   Copy the `database_id` it prints into `wrangler.toml` (replace `REPLACE_WITH_YOUR_DATABASE_ID`). Then create the tables:
   ```sh
   npm run db:init
   ```
7. **Edit `wrangler.toml` › `[vars]`:**
   - `VAPID_PUBLIC_KEY`: the public key from step 5.
   - `VAPID_SUBJECT`: `mailto:` followed by an address push services can contact. It can be any address you read.
   - `ALLOWED_ORIGINS`: the address where your app runs, with no path and no trailing slash, for example `https://yourname.github.io`. Separate several with commas.
   - `MAX_DEVICES`: how many devices may sign up. The default is 20 (60 in the deployed config); raise it if your family has more phones and computers.
8. **Deploy:**
   ```sh
   npx wrangler deploy
   ```
   It prints your Worker's URL, like `https://daily-tracker-push.yourname.workers.dev`.
   - **First time on Workers?** If it says you need a `workers.dev` subdomain, open the Cloudflare dashboard › **Workers & Pages**, pick a subdomain name when asked, then run `npx wrangler deploy` again.
9. **Store the two secrets.** They are never written to a file. Paste each value from step 5 when asked:
   ```sh
   npx wrangler secret put VAPID_PRIVATE_KEY
   npx wrangler secret put REGISTER_KEY
   ```
   Open `<your Worker URL>/api/health` to check. Once the timer has run (it runs every minute), it shows `"ok":true`. Any `false` value points to the step to redo:
   - `vapidPrivate`: step 9
   - `registerKey`: step 9
   - `db`: step 6
10. **In the app**, open **Settings › Advanced** (the *Reminder server* box). Paste the Worker URL, the VAPID public key and the register key, then tap **Save**. Turn on **Remind me even when the app is closed**. Do this on each device.

   You can also put the URL and public key (not the register key) into `js/pushConfig.js` before publishing the app.

**iPhone and iPad:** web push needs iOS/iPadOS **16.4 or later**, and Daily Tracker must be added to the Home Screen (Share › Add to Home Screen). Open it from there.

### What the register key protects

Your Worker's address is public. Without the register key, anyone who found it could sign up their own devices, use up your free quota and slow down your reminders.

With it, only devices where *you* typed the register key can sign up. Everything else is refused, and if the key isn't set, sign-ups are refused altogether ("Server not set up").

On top of that:
- `MAX_DEVICES` caps how many devices can exist.
- Each device gets at most 10 reminders sent per minute, in turn with the others, so a busy device can't hold up anyone else's.

The register key isn't needed after sign-up. Each device then uses its own token. If you think the key leaked, set a new one with `npx wrangler secret put REGISTER_KEY`; devices already signed up keep working.

The server only sends to real browser push services:
- `fcm.googleapis.com`
- `*.push.services.mozilla.com`
- `*.push.apple.com`
- `*.notify.windows.com`

It never sends to any other address, and each send gives up after 10 seconds.

### Deploying with an API token (no browser login)

Someone helping you, or a CI job, can deploy with a token instead of `wrangler login`:

1. In the Cloudflare dashboard, go to **My Profile › API Tokens › Create Token** and pick the **"Edit Cloudflare Workers"** template.
2. Add one more permission: **Account › D1 › Edit**.
3. Limit the token to your account, then create it.

Then run the same steps with the token and your account id in the environment:

```sh
export CLOUDFLARE_API_TOKEN=...      # never commit this
export CLOUDFLARE_ACCOUNT_ID=...     # dashboard › Workers & Pages › Account ID
npx wrangler d1 create daily-tracker-push   # then paste database_id into wrangler.toml
npm run db:init
npx wrangler deploy
npx wrangler secret put VAPID_PRIVATE_KEY   # paste when asked (or pipe it in)
npx wrangler secret put REGISTER_KEY
```

## API

All endpoints take and return JSON. CORS is limited to `ALLOWED_ORIGINS`, and requests from any other origin are refused. Bodies are size-limited (8 KB, or 256 KB for schedules).

| Method & path | Auth | Body | Result |
|---|---|---|---|
| `GET /api/health` | — | — | `{ok, time, vapidPublic, vapidPublicKey, vapidPrivate, registerKey, db, lastCronAt, lastCronError, accountApi}` |
| `POST /api/register` | `X-Register-Key: <REGISTER_KEY>`, **or** (no register key sent) a signed-in account session `Authorization: Bearer <session token>` | `{subscription}` (from `PushSubscription.toJSON()`) | `201 {deviceId, token}`. Possible errors: 401 for a bad session, 403 for a wrong key, 503 if the key isn't set or the device limit is reached, 400 if the endpoint isn't a known push service. Rate limit: 10/hour per IP. |
| `PUT /api/schedule` | `Authorization: Bearer <token>`, `X-Device: <deviceId>` | `{tz, rules:[…]}` | Replaces the device's rules. Rate limit: 120/hour. |
| `POST /api/subscription` | same | `{subscription}` | Updates a rotated subscription. Rate limit: 30/hour. |
| `DELETE /api/device` | same | — | Deletes the device and everything for it. |

A rule looks like this:

```json
{
  "id": "p:t:abc", "kind": "task", "title": "Gym", "body": "Starts at 6:00 PM",
  "url": "./#open/task/p/abc/{date}", "tag": "p:t:abc:{date}",
  "time": "17:50", "offsetDays": 0,
  "recur": { "type": "weekly", "start": "2026-11-02", "days": [1, 3] },
  "date": null, "exceptions": ["2026-11-25"], "skipDates": ["2026-11-16"], "until": null
}
```

- **`time`** is local time, already moved earlier by the reminder lead. When the lead crosses midnight, `offsetDays` is `-1`: fire on the day before the occurrence.
- **`recur.type`** is one of `none` (uses `date`), `daily`, `weekdays`, `weekly` (`days`: 0 = Sunday … 6), `monthly` (day of the start date, clamped to the month's end), or `interval` (every `interval` days from `start`).
- **`{date}`** in `url` and `tag` is replaced with the occurrence's date when sending.
- **Time zones** are converted with `Intl` only.
  - A time that doesn't exist (clocks spring forward) fires at the next valid minute.
  - A time that happens twice (clocks fall back) fires once, at the first one.

## Accounts and sync

The same Worker also holds **sync accounts** (`/api/account/*`, `/api/passkey/*`, `/api/sync/*`, `/api/files/*`). The full contract is in [`../SYNC.md`](../SYNC.md). In short:

- Everything is **end-to-end encrypted** on the devices. The server stores ciphertext records (an opaque id, an edit time, a device id and an encrypted blob), wrapped keys it can't open, and a salted HMAC verifier of the key derived from the password. It never sees a password, a recovery key or the data.
- Creating an account needs the same **register key** as reminders (`X-Register-Key`), or a single-use **invite code** (`X-Invite-Code`, see below).
- **`MAX_ACCOUNTS`** (in `wrangler.toml` `[vars]`, default 10; 25 in the deployed config) caps how many accounts can be created.
- **Task photos** (sync phase 2) are stored as encrypted files: an opaque file id (an HMAC the app derives), and one AES-GCM ciphertext split into chunks of at most 512 KiB of base64url text (a D1 value is limited to about 2 MB). An upload is all-or-nothing: its chunks only become a file when every one is there and the upload is committed. Files count toward the account's **200 MB** (shared with records; 413 beyond); at most 16 MiB of text per file and 8 uploads in progress per account. The server never decides that a photo is unused – only an app that has downloaded everything deletes one, after a 7-day delay (see SYNC.md).
- New tables: `accounts`, `sessions`, `passkeys`, `records`, `challenges`, and (photos) `files`, `file_uploads`, `file_chunks`. **After updating, run `npm run db:init` once more** (it only adds missing tables and indexes; existing data is untouched), then `npx wrangler deploy`.
- **Invite codes** (backlog #35, table `invites`): the owner makes one per friend, so the register key is never shared. A code looks like `7K3Q-X9PM` (8 symbols from a 32-symbol alphabet without 0/O/1/I: 40 bits), is single-use and expires after 30 days. The server stores only `HMAC-SHA-256(REGISTER_KEY, "invite:" + code)`; the code itself is shown once, when it is made (changing the register key voids open codes). At most 50 open codes at once.

  | Method & path | Auth | Body | Result |
  |---|---|---|---|
  | `POST /api/invites` | `X-Register-Key` | `{name?}` (up to 40 characters) | `201 {id, code, name, createdAt, expiresAt, status}` |
  | `GET /api/invites` | `X-Register-Key` | — | `{invites:[{id, name, createdAt, expiresAt, usedAt, username, status}]}`, newest first. `status` is `unused`, `used`, `expired` or `revoked`. |
  | `DELETE /api/invites/<id>` | `X-Register-Key` | — | Revokes an invite of any status (idempotent; 404 if unknown). A used invite is only marked revoked in the list: the friend's account and devices are untouched. |
  | `DELETE /api/invites/<id>?purge=1` | `X-Register-Key` | — | Deletes a revoked invite for good. 409 if it isn't revoked, 404 if unknown. |
  | `POST /api/invites/check` | none | `{code}` | `{valid: true\|false}` only (nothing else is revealed). 20 calls/hour per IP. |
  | `POST /api/account/create` | `X-Invite-Code: <code>` instead of `X-Register-Key` | as in SYNC.md | The code is spent in the same atomic D1 batch that inserts the account and its session (a conditional `UPDATE … WHERE used_at IS NULL AND revoked = 0 AND expires_at > now`), so two simultaneous uses give one account, and a failed creation never leaves a spent code. One 403 "Invalid or expired invite code" covers unknown, used, revoked and expired. |

  Owner calls are rate limited per IP (120/hour; 10 wrong keys/hour). Revoked codes and codes expired for 90 days are removed by the daily purge; used codes stay as the record of who joined.
- **Upgrading an existing database (release 1.17.0), in this order:** (1) `npm run db:init` (adds the `invites` table); (2) `npm run db:migrate:0002` once (adds `devices.account_id` and `accounts.invited`; it is not repeatable and fresh installs must skip it, they get the columns from `schema.sql`); (3) `npx wrangler deploy`; (4) only then publish the app (fast-forward `main`). The Worker needs both columns: deploying it first makes account creation, login and device sign-up fail with a 500.
- **Per-account device cap:** a device added through an account session (no register key) counts against that account, at most 5 (409 beyond that); devices added with the register key (the owner) are not capped per account. Deleting an account deletes its devices. Account responses (create, login, passkey login, recovery, `GET /api/account`) include `invited` (true when the account was made with an invite code).
- Sessions unused for 400 days, expired passkey challenges and photo uploads abandoned for a day are removed by the daily purge. Deleting an account removes all of its records, photos, passkeys and sessions.

## Develop and test

```sh
npm test         # crypto vs the web-push reference library, recurrence parity with the app, Worker + D1 in Miniflare (push, accounts/sync, photo files)
npm run dev      # local Worker; trigger the cron with: curl "http://localhost:8787/__scheduled?cron=*+*+*+*+*"
```

`test/recur.test.mjs` loads the app's `js/logic.js` and checks that the server's recurrence rules give the same answers. Keep the two in step when changing repeat rules.

**Real delivery can't be tested here.** The tests check the encryption byte-for-byte against the reference implementation and run the whole flow against a fake push service. Actual delivery through Google, Mozilla or Apple push services only happens after you deploy.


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
