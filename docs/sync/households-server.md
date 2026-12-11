# Households: server 1.9.0, safety, decisions

Part of the sync contract; index: [SYNC.md](../../SYNC.md).

### Server (1.9.0) and D1 migration 0007
`server/migrations/0007_household.sql` (once, before the Worker that needs it; the same in `schema.sql`; additive only):
```sql
ALTER TABLE records  ADD COLUMN epoch  INTEGER NOT NULL DEFAULT 0;
ALTER TABLE records  ADD COLUMN writer TEXT;                -- account that wrote it, when not the space's own account
CREATE INDEX IF NOT EXISTS records_epoch ON records (account_id, epoch);
ALTER TABLE files    ADD COLUMN epoch  INTEGER NOT NULL DEFAULT 0;
ALTER TABLE file_uploads ADD COLUMN epoch INTEGER NOT NULL DEFAULT 0;   -- (added while building: an upload's epoch between start and commit)
ALTER TABLE accounts ADD COLUMN epoch  INTEGER NOT NULL DEFAULT 0;   -- account keyring's current epoch
ALTER TABLE accounts ADD COLUMN rotate_due INTEGER;                   -- set: the next push must wait for a rotation
ALTER TABLE accounts ADD COLUMN rotated_at INTEGER;
CREATE TABLE IF NOT EXISTS account_keys (account_id TEXT PRIMARY KEY, pub TEXT NOT NULL, wrapped_priv TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS households (id TEXT PRIMARY KEY, created_by TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  hk_epoch INTEGER NOT NULL DEFAULT 0, ok_epoch INTEGER NOT NULL DEFAULT 0, hk_rotate_due INTEGER, ok_rotate_due INTEGER, hk_rotated_at INTEGER, ok_rotated_at INTEGER,
  items_space TEXT NOT NULL, done_space TEXT NOT NULL, owners_space TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS household_members (account_id TEXT PRIMARY KEY, household_id TEXT NOT NULL, role TEXT NOT NULL, joined_at INTEGER NOT NULL,
  added_by TEXT, mute_nudges INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS household_members_hh ON household_members (household_id);
CREATE TABLE IF NOT EXISTS hh_spaces (id TEXT PRIMARY KEY, household_id TEXT NOT NULL, kind TEXT NOT NULL, keyring TEXT NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0, records INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS household_invites (id TEXT PRIMARY KEY, household_id TEXT NOT NULL, role TEXT NOT NULL, name TEXT NOT NULL DEFAULT '',
  token_hash TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  state TEXT NOT NULL, -- open, accepted, confirmed, declined, rejected, revoked
  account_id TEXT, mac TEXT, accepted_at INTEGER, signup_account TEXT);
CREATE INDEX IF NOT EXISTS household_invites_hh ON household_invites (household_id, state);
CREATE TABLE IF NOT EXISTS key_grants (keyring TEXT NOT NULL, epoch INTEGER NOT NULL, grantee TEXT NOT NULL, sender TEXT NOT NULL,
  wrapped TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (keyring, epoch, grantee));
CREATE INDEX IF NOT EXISTS key_grants_grantee ON key_grants (grantee);
```
Stage 4 adds migration **0009** (new tables only, no data change; 0008 is the display name, live): `watches` and `watch_done` (purged after 3 days, like `fired`); the columns as built are in "Stage 4b as built".

All `/api/household/*` calls need a session, carry `now`, errors `{ error, code? }`. Formats are strict (400): `pub` 65 bytes starting `0x04`; `wrappedPriv` ≤ 400 chars; `wrapped` exactly 157 bytes; `mac`, `token`, `tokenHash` 32 bytes; ids 22 chars; `role` `owner`|`member`; `name` ≤ 40 chars, no control characters.

| Method path | Body → response |
|---|---|
| `POST /api/household/keys` | `{ pub, wrappedPriv, keyAuth }` → `{ ok }`; 409 `KEY_EXISTS`; 403 wrong `keyAuth` (failure limits); 409 `SECURITY_UPDATE_FIRST` on `kdf 1`. |
| `GET /api/household/keys/me` | → `{ pub, wrappedPriv }` or 404. (`GET /api/account` adds `keyPair: bool`, `household: { id, role } \| null`.) |
| `GET /api/household` | → `{ household: null }` or `{ household: { id, createdAt, role, spaces: { items, done, owners (owners only) }, keyrings: [{ id, epoch, rotateDue, rotatedAt, oldRows }] (those the caller is entitled to), members: [{ accountId, username, role, joinedAt, pub }], invites (owners): [{ id, role, name, state, createdAt, expiresAt, accountId, username, pub, mac }], missing: [{ keyring, epoch, grantee }] } }`. |
| `GET /api/household/grants` | → `{ grants: [{ keyring, epoch, sender, wrapped }] }` (grantee = caller, entitled keyrings only). |
| `POST /api/household/grants` | `{ grants: [{ keyring, epoch, grantee, wrapped }] }` (≤ 200) → `{ stored }`. Sender must hold that (keyring, epoch) (a grant row, or its own keyring), grantee must be entitled; `INSERT OR IGNORE`. |
| `POST /api/household` | create: `{ id, grants }` (`id`: the household id, 22 chars, made on the device, because the self-grants' `info` names `hk:<id>` / `ok:<id>`; `grants`: self-grants of `hk` and `ok` epoch 0) → `201 { household }`. 409 `IN_HOUSEHOLD`, `NO_KEY_PAIR`, `ID_TAKEN` (try another id), `SECURITY_UPDATE_FIRST`; 503 household limit. Creates the three spaces. |
| `POST /api/household/invites` (owner) | `{ role, name, tokenHash }` → `201 { id, expiresAt }`; 409 `TOO_MANY_INVITES`, `HOUSEHOLD_FULL`. |
| `DELETE /api/household/invites/<id>` (owner) | revoke → `{ ok }`. |
| `POST /api/household/invites/<id>/peek` (no session needed) | `{ token }` → `{ role, name, inviter: { accountId, username, pub }, expiresAt }`; one 403 `INVITE_INVALID` for unknown / used / expired / revoked / wrong token. 30/h per IP. |
| `POST /api/household/invites/<id>/accept` | `{ token, mac, grants }` → `{ ok, state: 'accepted' }`; 409 `IN_HOUSEHOLD`, `NO_KEY_PAIR`; 403 `INVITE_INVALID`. Single acceptance (`WHERE state = 'open'`). |
| `POST /api/household/invites/<id>/decline` | `{ token }` → `{ ok }`. |
| `POST /api/household/invites/<id>/confirm` (owner) | `{ grants }` → `{ ok }`; needs `state = 'accepted'` (409 `INVITE_STATE`), P ← `hk` current epoch at least (400 `GRANTS_INCOMPLETE`); P's household row inserted in the same batch (`IN_HOUSEHOLD` if P joined elsewhere meanwhile). |
| `POST /api/household/invites/<id>/reject` (owner) | → `{ ok }`. |
| `POST /api/household/members/<aid>/role` (owner) | `{ role, rotations, grants }` → `{ ok }`; 409 `LAST_OWNER`; 400 `ROTATION_REQUIRED { keyrings }` when a required rotation is missing. |
| `DELETE /api/household/members/<aid>` (owner) | `{ rotations }` → `{ ok }`; 409 `LAST_OWNER`; 400 `ROTATION_REQUIRED`. |
| `POST /api/household/leave` | `{ rotations }` (own keyring) → `{ ok }`; 409 `LAST_OWNER`. |
| `DELETE /api/household` (owner) | `{ authKey }` or fresh-session proof (as QA change 3) → `{ ok }`. |
| `POST /api/household/rotate` | `{ keyring, fromEpoch, grants: [{ grantee, wrapped }] }` → `{ epoch }`; 409 `EPOCH { epoch }`; 400 `GRANTS_INCOMPLETE { missing, extra }`; 403 when the caller isn't entitled after the change. Clears `rotate_due`, sets `rotated_at`, deletes grants of people no longer entitled. |
| `GET /api/sync/pull?space=…&epochs=1`, `POST /api/sync/push?space=…` | see "Sync of other spaces"; 403 `NOT_IN_HOUSEHOLD`; 409 `EPOCH`, `ROTATE_PENDING`, `UPDATE_APP`. |
| `/api/files/*?space=<aid>` | account spaces only; same authorisation; uploads take `epoch`. |
| Stage 4: `PUT /api/household/watches`, `GET /api/household/watched`, `POST /api/household/events`, `POST /api/household/nudge`, `POST /api/household/nudge/mute` | see Stage 4. |
| `GET /api/health` | adds `householdApi: 1` (an own server without it: the app hides Households). |

- `rotations` = `[{ keyring, fromEpoch, grants }]`, applied in the membership change's batch, each checked against the entitled set **after** the change. Every membership change runs as one D1 batch whose first statement is guarded (state, role and last-owner checks in SQL, `changes = 0` → 409), so two owners acting at once can't both succeed or leave no owner.
- **Account delete** (own, and the server owner's friend delete; `deleteAccountStatements`) also: refuses a last owner with others in the household (409 `LAST_OWNER`; the Friends confirm shows "Also in a household as owner/member" and the friend delete then deletes the household too), removes `account_keys`, grants to and from the account's keyring, its membership, open invites it made or accepted; marks the keyrings it held `rotate_due`.
- **Purge:** invites 30 days after expiry; grants of epochs with no rows, files or later need; `watch_done` after 3 days.
- **Rate limits:** household management calls 120/h per account (reads – `GET /api/household`, `GET …/grants`, `GET …/keys/me`, made every household sync cycle – 1200/h per account); invite creation 20/day per household; accept/decline 20/h per account; peek 30/h per IP; rotate and grants 120/h per account; events 600/h per account; watches PUT 120/h per account; nudges as above.
- Never log tokens, secrets, MACs, wraps, public keys next to usernames, or `enc`.

### Where data could be lost or leaked, and what prevents it
| Risk | Prevention |
|---|---|
| Owner's or member's edits lost during a rotation | Outbox is per record key and encrypted at push time; 409 `EPOCH` / `ROTATE_PENDING` keep records pending; nothing is re-queued or dropped. |
| Compaction crash loses a record | Per record in one transaction: the old row is deleted only when the new rid exists; the server keeps the work list; any entitled device resumes. |
| A removed person reads new data | Every keyring they held rotates (in the same batch, or before the next push to it); the server refuses their spaces (403); grants to them are deleted. |
| Someone who left can still read old data they had | Accepted: they could already see it. Compaction stops rid ↔ key linking afterwards. |
| An owner's device overwrites a member's journal/settings through normalizer drift | External diff covers only `task/`, `habit/`, `log/` (and `fam/`); other kinds are read-only; no meta writes or tombstones. |
| An unreadable/missing external copy tombstones someone's data | Never diffed; external profiles are only built from a full pull. |
| Other people's data mixed into own profiles, exports or imports | Separate IndexedDB database, never in the profiles index; exports/imports ignore it. |
| Sign-out loses an owner's pending edits to others | Sync first; the confirm names what will be lost. |
| Server swaps public keys / adds a ghost | `fpr` in the link, MAC from `secret`, rosters under `ok`/`hk`, authenticated grants; nothing is wrapped to an unverified key. |
| Server rolls back an epoch | Devices keep `maxSeen` per keyring and never write under a lower epoch. |
| A household with no owner | Last-owner checks inside each batch (409 `LAST_OWNER`), also for account deletes. |
| Older app writes with stale keys into a household account | 409 `UPDATE_APP` without `epochs=1`; `SCHEMA_VERSION` bumps for new record kinds. |
| A private key that doesn't belong to the account | `x`/`y` in the dataKey-wrapped JWK must equal the server's `pub`; the pub is immutable. |
| Owner deletes the household by mistake | Two-step confirm listing people and family items; (no server undo: the spaces are deleted). People's own data is never touched. |

### Decisions for the user (answered 2026-12-07; binding)
1. **Removed / leaving person's copies of others' profiles:** deleted from their phone the next time it connects, with a short notice (option a). Their own profiles are untouched.
2. **One household per account** for now (more later without moving data).
3. **An owner confirms each join** ("sam_k accepted your invite. Add?") before the person is in.
4. **Owners see everything in members' synced profiles** (journal, sleep, workouts included); the Join screen says so. "On this device only" profiles stay private.
5. **Nudge: owners only.**
6. **Members see when their items are watched** ("Mom gets notified when this is done").
7. **New accounts by household invite: "Only your households"** (user, 2026-12-07, QA M1). A sign-up with `X-Household-Invite` creates an account only when the inviting household has an owner whose account is the server owner's own (`accounts.invited = 0`: made with the register key, not an invite code or a household invite). Otherwise 403 `INVITE_SIGNUP_NOT_ALLOWED` ("This household can only add people who already have an account"); such households can still invite existing accounts.

### Build split
1. **Server 1.9.0 + app 1.37.x (foundation, no visible change):** migration 0007, `/api/household/*` for keys, households, invites, membership, grants, rotation; `space`/`epochs`/`writer`/`replaces` in pull, push and files; app: key pair at next unlock, epoch-aware own-space sync (always epoch 0 in practice). Opus QA (server + crypto).
2. **App (stage 2, households):** Settings › Household (start, invite + link, join for new and existing accounts, confirm, roles, remove, leave, delete, members' "who can see"), grant repair, rotations and compaction, owners' sync of other accounts, Household section in the profile menu with view + edit of tasks/habits/logs, removed-device cleanup. Opus QA.
3. **Stage 3 (family items):** items/done spaces in use, Anyone / Everyone / Only, completion records, person cards, `SCHEMA_VERSION` bump. Sonnet build, Opus QA (new record kinds).
4. **Stage 4a (Household tab):** `Mine | Household`, show/hide choices, combined schedule rows, swipe and press-and-hold actions. Cosmetic-level QA.
5. **Stage 4b (Watch, done / past due, Nudge):** migration 0009 (0008 became the display name), events, watches, nudge, service-worker decrypt. Opus QA (push + server). Built: see "Stage 4b as built".
