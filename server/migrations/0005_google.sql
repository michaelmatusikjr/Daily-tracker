-- Release 1.23.1 (Google + passphrase sign-in, SYNC.md › Google sign-in). Run on the live database BEFORE deploying the 1.23.1 Worker:
--   npm run db:migrate:0005
-- Run it once (SQLite has no IF NOT EXISTS for columns). Nothing existing is changed: accounts without Google keep NULL in both columns.
ALTER TABLE accounts ADD COLUMN google_sub TEXT;
ALTER TABLE accounts ADD COLUMN wrapped_gp TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS accounts_google ON accounts (google_sub);
