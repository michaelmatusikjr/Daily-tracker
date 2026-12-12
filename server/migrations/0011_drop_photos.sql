-- App 2.8.0 removed task photos. Deletes every stored photo and gives its size back to the account's storage count.
-- Run with the Deploy server workflow (migration: 0011_drop_photos.sql), which saves a D1 backup point first:
--   npm run db:migrate:0011
-- Safe to re-run (nothing left to delete the second time). The empty tables are dropped in the cleanup release.
UPDATE accounts SET bytes = MAX(0, bytes - COALESCE((SELECT SUM(size) FROM files WHERE files.account_id = accounts.id), 0))
  WHERE EXISTS (SELECT 1 FROM files WHERE files.account_id = accounts.id);
DELETE FROM file_chunks;
DELETE FROM file_uploads;
DELETE FROM files;
