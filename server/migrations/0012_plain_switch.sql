-- Server 2.9.0 / app 2.9.0: the encryption switch (docs/sync/plain-switch.md). Run with the Deploy server workflow
-- (migration: 0012_plain_switch.sql), which saves a D1 backup point first:
--   npm run db:migrate:0012
-- Additive only. Run it once (SQLite has no IF NOT EXISTS for columns).
ALTER TABLE accounts ADD COLUMN plain_at INTEGER;
ALTER TABLE hh_spaces ADD COLUMN plain_at INTEGER;
CREATE TABLE IF NOT EXISTS records_e2e (account_id TEXT NOT NULL, rid TEXT NOT NULL, seq INTEGER NOT NULL, t INTEGER NOT NULL, dev TEXT NOT NULL,
  blob TEXT NOT NULL, epoch INTEGER NOT NULL DEFAULT 0, writer TEXT, private INTEGER NOT NULL DEFAULT 0, moved_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, rid));
