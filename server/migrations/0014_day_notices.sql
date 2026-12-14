-- Server 3.3.0: daily task lists (docs/sync/day-notices.md). Run with the Deploy server workflow
-- (migration: 0014_day_notices.sql), which saves a D1 backup point first:
--   npm run db:migrate:0014
-- Additive only: safe to re-run.
CREATE TABLE IF NOT EXISTS day_notices (account_id TEXT PRIMARY KEY, am TEXT, pm TEXT, tz TEXT NOT NULL,
  next_at INTEGER, next_kind TEXT, next_date TEXT, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS day_notices_next ON day_notices (next_at);
