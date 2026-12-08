-- Server 1.11.0 (households stage 4b: Watch, done / past-due notifications, Nudge; SYNC.md › Stage 4b as built).
-- Run on the live database BEFORE deploying the 1.11.0 Worker:
--   npm run db:migrate:0009
-- New tables only (no data change); safe to re-run (IF NOT EXISTS). Never edit 0008 (display name) or earlier.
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
