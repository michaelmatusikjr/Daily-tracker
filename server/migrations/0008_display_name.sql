-- Server 1.10.0 (display name, backlog #150). Run on the live database BEFORE deploying the 1.10.0 Worker:
--   npm run db:migrate:0008
-- Run it once (SQLite has no IF NOT EXISTS for columns). Additive only: existing accounts get NULL (= "no display name").
ALTER TABLE accounts ADD COLUMN display_name TEXT; -- cosmetic, plain text, not unique; never used for sign-in, salts, keys or limits
