-- Release 1.23.0 (owner can remove a friend's account). Run on the live database BEFORE deploying the 1.23.0 Worker:
--   npm run db:migrate:0004
-- Adds the tombstone table that lets a removed friend's phone be told once ("your account was removed") instead of a plain sign-in error.
CREATE TABLE IF NOT EXISTS removed_sessions (
  token_hash TEXT PRIMARY KEY,
  removed_at INTEGER NOT NULL
);
-- The owner's invite list keeps the username of a deleted friend (run once; SQLite has no IF NOT EXISTS for columns).
ALTER TABLE invites ADD COLUMN username TEXT;
