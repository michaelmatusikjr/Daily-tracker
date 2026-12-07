-- Households (SYNC.md › Households, server 1.9.0). Additive only: run once on the live database, BEFORE deploying the
-- 1.9.0 Worker. Every existing row gets epoch 0 and writer NULL (today's keys: nothing is re-encrypted).
ALTER TABLE records  ADD COLUMN epoch  INTEGER NOT NULL DEFAULT 0;
ALTER TABLE records  ADD COLUMN writer TEXT;
ALTER TABLE records  ADD COLUMN private INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS records_epoch ON records (account_id, epoch);
ALTER TABLE files    ADD COLUMN epoch  INTEGER NOT NULL DEFAULT 0;
ALTER TABLE file_uploads ADD COLUMN epoch INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN epoch  INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN rotate_due INTEGER;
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
CREATE INDEX IF NOT EXISTS hh_spaces_hh ON hh_spaces (household_id);
CREATE TABLE IF NOT EXISTS household_invites (id TEXT PRIMARY KEY, household_id TEXT NOT NULL, role TEXT NOT NULL, name TEXT NOT NULL DEFAULT '',
  token_hash TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  state TEXT NOT NULL,
  account_id TEXT, mac TEXT, accepted_at INTEGER, signup_account TEXT);
CREATE INDEX IF NOT EXISTS household_invites_hh ON household_invites (household_id, state);
CREATE TABLE IF NOT EXISTS key_grants (keyring TEXT NOT NULL, epoch INTEGER NOT NULL, grantee TEXT NOT NULL, sender TEXT NOT NULL,
  wrapped TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (keyring, epoch, grantee));
CREATE INDEX IF NOT EXISTS key_grants_grantee ON key_grants (grantee);
