-- Server 3.2.0 (after app 3.0.0): the tidy (docs/sync/plain.md). Drops what the encryption and the photos left behind:
-- the pre-switch encrypted copies, the key tables and columns, approve-from-another-device links and the photo tables.
-- Run with the Deploy server workflow (migration: 0013_tidy.sql), which saves a D1 backup point first:
--   npm run db:migrate:0013
-- Run it once (SQLite has no IF EXISTS for columns). Every device must run 3.0 first: older apps can't sync anyway.
DROP TABLE IF EXISTS records_e2e;
DROP TABLE IF EXISTS account_keys;
DROP TABLE IF EXISTS key_grants;
DROP TABLE IF EXISTS links;
DROP TABLE IF EXISTS file_chunks;
DROP TABLE IF EXISTS file_uploads;
DROP TABLE IF EXISTS files;
ALTER TABLE accounts DROP COLUMN rec_salt;
ALTER TABLE accounts DROP COLUMN rec_hash;
ALTER TABLE accounts DROP COLUMN wrapped_pw;
ALTER TABLE accounts DROP COLUMN wrapped_rec;
ALTER TABLE accounts DROP COLUMN wrapped_gp;
ALTER TABLE accounts DROP COLUMN kdf;
ALTER TABLE accounts DROP COLUMN rec_kdf_salt;
ALTER TABLE accounts DROP COLUMN pw_due_at;
ALTER TABLE accounts DROP COLUMN kdf_due_at;
ALTER TABLE accounts DROP COLUMN key_salt;
ALTER TABLE accounts DROP COLUMN key_hash;
ALTER TABLE accounts DROP COLUMN epoch;
ALTER TABLE accounts DROP COLUMN rotate_due;
ALTER TABLE accounts DROP COLUMN rotated_at;
ALTER TABLE accounts DROP COLUMN plain_at;
ALTER TABLE passkeys DROP COLUMN wrapped_prf;
ALTER TABLE passkeys DROP COLUMN prf_kdf_salt;
ALTER TABLE passkeys DROP COLUMN legacy_prf;
ALTER TABLE households DROP COLUMN hk_epoch;
ALTER TABLE households DROP COLUMN ok_epoch;
ALTER TABLE households DROP COLUMN hk_rotate_due;
ALTER TABLE households DROP COLUMN ok_rotate_due;
ALTER TABLE households DROP COLUMN hk_rotated_at;
ALTER TABLE households DROP COLUMN ok_rotated_at;
ALTER TABLE hh_spaces DROP COLUMN plain_at;
