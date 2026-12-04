-- Server 1.8.0 (password for all + username change, SYNC.md › "Password for all + username change"). Run on the live
-- database BEFORE deploying the 1.8.0 Worker:
--   npm run db:migrate:0006
-- Run it once (SQLite has no IF NOT EXISTS for columns). Additive only: nothing existing is changed or removed, every
-- existing account becomes kdf = 1 (legacy salts) by the default, and no passphrase or wrap is deleted.
ALTER TABLE accounts ADD COLUMN kdf INTEGER NOT NULL DEFAULT 1; -- 1: legacy salts L(username); 2: random salts below
ALTER TABLE accounts ADD COLUMN pw_kdf_salt TEXT;   -- kdf 2: random password salt
ALTER TABLE accounts ADD COLUMN rec_kdf_salt TEXT;  -- kdf 2: random recovery salt; '' wrap = no recovery key
ALTER TABLE passkeys ADD COLUMN prf_kdf_salt TEXT;  -- kdf 2: random salt of this passkey's PRF wrap
ALTER TABLE accounts ADD COLUMN pw_due_at INTEGER;  -- password-less account: when "Not now" runs out
ALTER TABLE accounts ADD COLUMN kdf_due_at INTEGER; -- unswitched account: when "Not now" for the Security update runs out
ALTER TABLE accounts ADD COLUMN key_salt TEXT;     -- data-key verifier (HMAC of keyAuth), set at create / Security update / restart
ALTER TABLE accounts ADD COLUMN key_hash TEXT;
ALTER TABLE passkeys ADD COLUMN legacy_prf INTEGER NOT NULL DEFAULT 0; -- 1: a wrap made before this migration
-- Every PRF wrap that exists now was made by the account's owner before 1.8.0: the only passkey proof a kdf 1 account's
-- Security update accepts (a wrap added later could come from a stolen session).
UPDATE passkeys SET legacy_prf = 1 WHERE wrapped_prf IS NOT NULL;
ALTER TABLE sessions ADD COLUMN via TEXT;           -- how the session signed in ('prf' = a passkey with a PRF wrap)
CREATE TABLE IF NOT EXISTS username_history (username TEXT PRIMARY KEY, account_id TEXT NOT NULL, retired_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS username_history_account ON username_history (account_id);
CREATE TABLE IF NOT EXISTS server_keys (name TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS links (
  id                  TEXT PRIMARY KEY,
  account_id          TEXT,
  commitment          TEXT NOT NULL,
  secret_hash         TEXT NOT NULL,
  device_name         TEXT NOT NULL,
  pub_n               TEXT,
  nonce_n             TEXT,
  pub_o               TEXT,
  wrapped             TEXT,
  state               TEXT NOT NULL,
  created_at          INTEGER NOT NULL,
  expires_at          INTEGER NOT NULL,
  approved_by_session TEXT,
  approved_at         INTEGER,
  collected_at        INTEGER,
  proof_used_at       INTEGER
);
CREATE INDEX IF NOT EXISTS links_account ON links (account_id, state);
CREATE INDEX IF NOT EXISTS links_expiry ON links (expires_at);
