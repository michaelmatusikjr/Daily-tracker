-- ToozDaily push server schema (Cloudflare D1 / SQLite).
CREATE TABLE IF NOT EXISTS devices (
  id          TEXT PRIMARY KEY,      -- random 128-bit id (base64url)
  token_hash  TEXT NOT NULL,         -- SHA-256 of the device token (the token itself is never stored)
  endpoint    TEXT NOT NULL,         -- push service URL from the browser
  p256dh      TEXT NOT NULL,         -- subscription public key
  auth        TEXT NOT NULL,         -- subscription auth secret
  tz          TEXT NOT NULL,         -- IANA time zone of the device (for local reminder times)
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  last_seen   INTEGER NOT NULL,
  account_id  TEXT,                  -- NULL: registered with the register key (the owner); else the signed-in account that added it
  warned_at   INTEGER                -- when the last alert about not opening the app went out (migration 0015)
);
-- One row per reminder rule (a task's or habit's reminder, with its recurrence).
CREATE TABLE IF NOT EXISTS rules (
  device_id TEXT NOT NULL,
  rule_id   TEXT NOT NULL,
  def       TEXT NOT NULL,           -- validated rule JSON (enc, url, tag, time, recur, dates…); the reminder text is ciphertext (enc) only the device can read
  next_at   INTEGER,                 -- next fire time, UTC ms (NULL: nothing left to fire)
  next_date TEXT,                    -- occurrence date of next_at (YYYY-MM-DD, the device's local date)
  PRIMARY KEY (device_id, rule_id)
);
CREATE INDEX IF NOT EXISTS rules_next ON rules (next_at) WHERE next_at IS NOT NULL;
-- Occurrences already sent (so nothing fires twice); purged after 3 days.
CREATE TABLE IF NOT EXISTS fired (
  device_id TEXT NOT NULL,
  rule_id   TEXT NOT NULL,
  date      TEXT NOT NULL,
  at        INTEGER NOT NULL,
  PRIMARY KEY (device_id, rule_id, date)
);
CREATE TABLE IF NOT EXISTS rate (
  key   TEXT PRIMARY KEY,
  win   INTEGER NOT NULL,
  count INTEGER NOT NULL
);
-- Server status (cron heartbeat) for /api/health.
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- ===== Accounts and sync (SYNC.md). Additive only: safe to re-run on the live database. =====
CREATE TABLE IF NOT EXISTS accounts (
  id          TEXT PRIMARY KEY,      -- random 128-bit id (base64url)
  username    TEXT NOT NULL UNIQUE,  -- lower-case, [a-z0-9._-]{3,40}
  auth_salt   TEXT NOT NULL,         -- random 16 bytes (base64url) for auth_hash
  auth_hash   TEXT NOT NULL,         -- PBKDF2-SHA-256(authKey, auth_salt, 100000), hex
  seq         INTEGER NOT NULL DEFAULT 0, -- last sync sequence number handed out
  records     INTEGER NOT NULL DEFAULT 0, -- number of rows in records
  bytes       INTEGER NOT NULL DEFAULT 0, -- total blob length in records
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  invited     INTEGER NOT NULL DEFAULT 0, -- 1: created with an invite code (never gets the owner's register key)
  -- Google sign-in (migration 0005). A Google-created account has no password until one is added:
  -- auth_hash = '' then (a password login can never match an empty verifier).
  google_sub  TEXT,                  -- SHA-256 of "daily-tracker/google-sub/" + the Google account's sub (never the email)
  pw_kdf_salt TEXT,                  -- random password salt (made by the client, not secret; migration 0006)
  -- Display name (migration 0008, server 1.10.0): cosmetic, 1-40 chars, not unique; NULL = show the username.
  display_name TEXT
);
-- One account per Google account (NULLs, i.e. accounts without Google, don't clash).
CREATE UNIQUE INDEX IF NOT EXISTS accounts_google ON accounts (google_sub);
-- Signed-in devices. Only the SHA-256 of the session token is stored.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,
  id          TEXT NOT NULL UNIQUE,  -- public session id (for "sign out this device")
  account_id  TEXT NOT NULL,
  device_name TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  last_seen   INTEGER NOT NULL,
  via         TEXT                   -- how it signed in (migration 0006): 'prf' / 'prf-legacy' = a passkey with a PRF wrap, 'password', 'google', …
);
CREATE INDEX IF NOT EXISTS sessions_account ON sessions (account_id);
CREATE INDEX IF NOT EXISTS sessions_seen ON sessions (last_seen);
-- WebAuthn credentials (passkeys).
CREATE TABLE IF NOT EXISTS passkeys (
  id          TEXT PRIMARY KEY,      -- credential id (base64url)
  account_id  TEXT NOT NULL,
  alg         INTEGER NOT NULL,      -- COSE alg: -7 (ES256) or -257 (RS256)
  jwk         TEXT NOT NULL,         -- public key as JWK JSON
  sign_count  INTEGER NOT NULL DEFAULT 0,
  name        TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  last_used   INTEGER
);
CREATE INDEX IF NOT EXISTS passkeys_account ON passkeys (account_id);
-- Sync records (stored readable since 3.0, docs/sync/plain.md); the latest (t, dev) wins.
CREATE TABLE IF NOT EXISTS records (
  account_id TEXT NOT NULL,
  rid        TEXT NOT NULL,
  seq        INTEGER NOT NULL,       -- account sequence number of the last accepted write
  t          INTEGER NOT NULL,       -- edit time (ms)
  dev        TEXT NOT NULL,          -- writer's device id
  blob       TEXT NOT NULL,
  epoch      INTEGER NOT NULL DEFAULT 0, -- always 0 since 3.0 (migration 0007)
  writer     TEXT,                   -- account that wrote it, when not the space's own account (migration 0007)
  private    INTEGER NOT NULL DEFAULT 0, -- 1: an account-private record (acct/*), only its own account sees it (migration 0007)
  PRIMARY KEY (account_id, rid)
);
CREATE INDEX IF NOT EXISTS records_seq ON records (account_id, seq);
CREATE INDEX IF NOT EXISTS records_epoch ON records (account_id, epoch);
-- Single-use WebAuthn challenges (5 minutes).
CREATE TABLE IF NOT EXISTS challenges (
  id         TEXT PRIMARY KEY,
  challenge  TEXT NOT NULL,          -- base64url
  purpose    TEXT NOT NULL,          -- 'register' or 'login'
  account_id TEXT,                   -- set for 'register'
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS challenges_expiry ON challenges (expires_at);
-- ===== Invite codes (backlog #35). Additive only: safe to re-run on the live database. =====
-- A friend's single-use code for creating an account without the register key. Only an HMAC of
-- the code is stored (the code itself is shown once, to the owner, when it is made).
CREATE TABLE IF NOT EXISTS invites (
  id         TEXT PRIMARY KEY,       -- random id (base64url), what the owner's list uses to revoke
  code_hash  TEXT NOT NULL UNIQUE,   -- HMAC-SHA-256(REGISTER_KEY, "invite:" + code), hex
  name       TEXT NOT NULL DEFAULT '', -- the owner's label ("Sam"), optional
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,       -- created_at + 30 days
  used_at    INTEGER,                -- set atomically when an account is created with it
  account_id TEXT,                   -- the account it created
  revoked    INTEGER NOT NULL DEFAULT 0,
  username   TEXT                    -- kept when the friend's account is deleted, so the owner's list can still say who used it
);
CREATE INDEX IF NOT EXISTS invites_created ON invites (created_at);

-- ===== Friends removed by the owner (backlog #46). Additive only: safe to re-run on the live database. =====
-- The SHA-256 of each session token of a deleted friend's account. Only used to answer that device's next
-- request with 410 ACCOUNT_REMOVED instead of 401; a hash of a token can't sign anyone in. Purged after 400 days.
CREATE TABLE IF NOT EXISTS removed_sessions (
  token_hash TEXT PRIMARY KEY,
  removed_at INTEGER NOT NULL
);

-- ===== Password for all + username change (migration 0006, server 1.8.0). Additive only: safe to re-run. =====
-- Former usernames stay reserved for their account (they no longer sign in).
CREATE TABLE IF NOT EXISTS username_history (username TEXT PRIMARY KEY, account_id TEXT NOT NULL, retired_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS username_history_account ON username_history (account_id);
-- Keys the Worker makes itself (name 'fakeSalt': the key of the fake salts for unknown names). Never returned by any endpoint.
CREATE TABLE IF NOT EXISTS server_keys (name TEXT PRIMARY KEY, value TEXT NOT NULL);

-- ===== Households (migration 0007, server 1.9.0; SYNC.md › Households). Additive only: safe to re-run. =====
-- `records.account_id` holds a space id: an account id, or one of a household's three spaces (hh_spaces).
CREATE TABLE IF NOT EXISTS households (id TEXT PRIMARY KEY, created_by TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  items_space TEXT NOT NULL, done_space TEXT NOT NULL, owners_space TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS household_members (account_id TEXT PRIMARY KEY, household_id TEXT NOT NULL, role TEXT NOT NULL, joined_at INTEGER NOT NULL,
  added_by TEXT, mute_nudges INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS household_members_hh ON household_members (household_id);
CREATE TABLE IF NOT EXISTS hh_spaces (id TEXT PRIMARY KEY, household_id TEXT NOT NULL, kind TEXT NOT NULL, keyring TEXT NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0, records INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS hh_spaces_hh ON hh_spaces (household_id);
CREATE TABLE IF NOT EXISTS household_invites (id TEXT PRIMARY KEY, household_id TEXT NOT NULL, role TEXT NOT NULL, name TEXT NOT NULL DEFAULT '',
  token_hash TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  state TEXT NOT NULL,
  account_id TEXT, mac TEXT, accepted_at INTEGER, signup_account TEXT);
CREATE INDEX IF NOT EXISTS household_invites_hh ON household_invites (household_id, state);

-- ===== Households stage 4b: Watch, notifications, Nudge (migration 0009, server 1.11.0; SYNC.md › Stage 4b as built). Additive only: safe to re-run. =====
CREATE TABLE IF NOT EXISTS watches (
  watcher      TEXT NOT NULL,
  id           TEXT NOT NULL,          -- the watcher's own watch id (≤ 64 chars)
  household_id TEXT NOT NULL,
  keyring      TEXT NOT NULL,          -- the keyring of the watched item / person (an account id, hk:<hid>)
  epoch        INTEGER NOT NULL,       -- the epoch the tag and the encrypted text were made under
  tag          TEXT NOT NULL,          -- HMAC(watchKey, "w:" + ref): opaque; the server never sees the item
  scope        TEXT NOT NULL DEFAULT 'item', -- 'item' | 'person' (a whole-person watch: done only)
  kinds        TEXT NOT NULL,          -- JSON ["done","pastdue"]
  rule         TEXT,                   -- JSON: the past-due rule (time, grace, recurrence, tz): same shape as reminder rules
  enc          TEXT,                   -- the past-due notification text, encrypted by the watcher's device (notifyKey of the keyring)
  next_at      INTEGER,
  next_date    TEXT,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (watcher, id)
);
CREATE INDEX IF NOT EXISTS watches_tag  ON watches (keyring, tag);
CREATE INDEX IF NOT EXISTS watches_next ON watches (next_at);
-- 'done': the watched item was completed on `date`; 'sent': the past-due push for `date` went out. Purged after 3 days.
CREATE TABLE IF NOT EXISTS watch_done (
  watcher  TEXT NOT NULL,
  watch_id TEXT NOT NULL,
  date     TEXT NOT NULL,
  kind     TEXT NOT NULL DEFAULT 'done',
  at       INTEGER NOT NULL,
  PRIMARY KEY (watcher, watch_id, date, kind)
);
CREATE INDEX IF NOT EXISTS watch_done_at ON watch_done (at);
-- Register-key push devices an account tied to itself to receive household pushes (devices.account_id is left alone).
CREATE TABLE IF NOT EXISTS household_devices (
  device_id  TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS household_devices_account ON household_devices (account_id);

-- ===== Household reminders (migration 0010, server 2.0.0; SYNC.md › 2.0 household reminders). Additive only: safe to re-run. =====
CREATE TABLE IF NOT EXISTS hh_reminders (
  household_id TEXT NOT NULL,
  id           TEXT NOT NULL,          -- the row id (≤ 64 chars; the owner's device derives it per item and recipient); also the AAD of enc
  item         TEXT NOT NULL,          -- the household item's id (random, already visible in rule tags)
  owner        TEXT NOT NULL,          -- the owner account whose device scheduled it
  recipient    TEXT NOT NULL,          -- the assignee account that gets the push
  keyring      TEXT NOT NULL,          -- completion tag: the keyring of the item (hk:<hid> / an account id) ...
  epoch        INTEGER NOT NULL,
  tag          TEXT NOT NULL,          -- ... and HMAC(watchKey, "w:" + ref): opaque; an event carrying it cancels that day
  enc_epoch    INTEGER NOT NULL,       -- the recipient's account keyring epoch the text is sealed under
  ptag         TEXT NOT NULL,          -- notification tag base, "fam:<item id>" (+ ":<date>"): the recipient's own copy uses the same tag
  rule         TEXT NOT NULL,          -- JSON: time (the fire time), offsetDays, recur, date, exceptions, skipDates, until, tz
  enc          TEXT NOT NULL,          -- { title, body, url } sealed under the recipient's account notifyKey
  rev          INTEGER NOT NULL DEFAULT 0, -- the item record's edit time: an older device never replaces newer rows
  next_at      INTEGER,
  next_date    TEXT,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (household_id, id)
);
CREATE INDEX IF NOT EXISTS hh_reminders_item ON hh_reminders (household_id, item);
CREATE INDEX IF NOT EXISTS hh_reminders_tag  ON hh_reminders (keyring, tag);
CREATE INDEX IF NOT EXISTS hh_reminders_next ON hh_reminders (next_at);
-- A completion of the item on `date` (the reminder of that day is not sent). Purged after 3 days.
CREATE TABLE IF NOT EXISTS hh_reminder_done (
  household_id TEXT NOT NULL,
  id           TEXT NOT NULL,
  date         TEXT NOT NULL,
  at           INTEGER NOT NULL,
  PRIMARY KEY (household_id, id, date)
);
CREATE INDEX IF NOT EXISTS hh_reminder_done_at ON hh_reminder_done (at);
-- The last accepted rev of each item's reminder list (kept even when the list is empty, so a delete / an older device can't be undone).
CREATE TABLE IF NOT EXISTS hh_reminder_items (
  household_id TEXT NOT NULL,
  item         TEXT NOT NULL,
  rev          INTEGER NOT NULL,
  PRIMARY KEY (household_id, item)
);

-- ===== Daily task lists (migration 0014, server 3.3.0; docs/sync/day-notices.md). Additive only: safe to re-run. =====
CREATE TABLE IF NOT EXISTS day_notices (account_id TEXT PRIMARY KEY, am TEXT, pm TEXT, tz TEXT NOT NULL,
  next_at INTEGER, next_kind TEXT, next_date TEXT, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS day_notices_next ON day_notices (next_at);
