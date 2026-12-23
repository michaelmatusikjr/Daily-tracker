-- Server 3.11.0 (devices that stop opening the app). Run on the live database BEFORE deploying the 3.11.0 Worker:
--   npm run db:migrate:0015
-- Run it once (SQLite has no IF NOT EXISTS for columns). Additive only: existing devices get NULL (= "no alert sent").
ALTER TABLE devices ADD COLUMN warned_at INTEGER;
