-- Server 2.0.0 (household reminders scheduled by an owner's device, thanks route, push kind; SYNC.md › 2.0 household reminders).
-- Run on the live database BEFORE deploying the 2.0.0 Worker:
--   npm run db:migrate:0010
-- New tables only (no data change); safe to re-run (IF NOT EXISTS). Never edit 0009 or earlier.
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
