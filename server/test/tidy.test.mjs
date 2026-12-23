// Migration 0013 (the tidy): on a 0012 database it drops only the encryption and photo leftovers, keeps every other
// row and value, and leaves the same tables and columns that schema.sql makes on a fresh database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';

const sql = (f) => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
const run = async (d, stmts) => { for (const s of stmts) await d.prepare(s).run(); };
async function shape(d) {
  const t = (await d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name").all()).results.map((r) => r.name);
  const out = {};
  for (const n of t) out[n] = (await d.prepare(`PRAGMA table_info(${n})`).all()).results.map((c) => c.name).sort();
  return out;
}
const mf = () => new Miniflare({ modules: true, script: 'export default { fetch() { return new Response("x"); } }', compatibilityDate: '2026-07-01', d1Databases: ['DB'] });

test('0013 on a 0012 database: drops the leftovers, keeps everything else, matches schema.sql', async () => {
  const m = mf(), f = mf();
  try {
    const d = await m.getD1Database('DB');
    await run(d, sql('./schema-0012.sql'));
    await run(d, [
      "INSERT INTO accounts (id, username, auth_salt, auth_hash, rec_salt, rec_hash, wrapped_pw, wrapped_rec, seq, records, bytes, created_at, updated_at, invited, google_sub, wrapped_gp, kdf, pw_kdf_salt, key_salt, key_hash, epoch, plain_at, display_name) VALUES ('a1', 'mick', 'as', 'ah', 'rs', 'rh', 'w', 'w', 7, 2, 30, 1, 2, 0, 'g1', 'gp', 2, 'salt1', 'ks', 'kh', 3, 5, 'Mick')",
      "INSERT INTO accounts (id, username, auth_salt, auth_hash, rec_salt, rec_hash, wrapped_pw, wrapped_rec, created_at, updated_at, invited, pw_kdf_salt) VALUES ('a2', 'kid', 'as2', 'ah2', '', '', '', '', 1, 1, 1, 'salt2')",
      "INSERT INTO passkeys (id, account_id, alg, jwk, sign_count, wrapped_prf, name, created_at, last_used, prf_kdf_salt, legacy_prf) VALUES ('p1', 'a1', -7, '{}', 4, 'prf', 'iPhone', 1, 9, 's', 1)",
      "INSERT INTO sessions (token_hash, id, account_id, device_name, created_at, last_seen, via) VALUES ('t1', 's1', 'a1', 'iPhone', 1, 2, 'password')",
      "INSERT INTO records (account_id, rid, seq, t, dev, blob, epoch, writer, private) VALUES ('a1', 'r1', 1, 1, 'd', '{\"x\":1}', 0, NULL, 0), ('a1', 'r2', 2, 2, 'd', '{\"y\":2}', 0, 'a2', 1), ('sp1', 'r3', 1, 1, 'd', '{}', 0, NULL, 0)",
      "INSERT INTO records_e2e (account_id, rid, seq, t, dev, blob, moved_at) VALUES ('a1', 'r1', 1, 1, 'd', 'old', 1)",
      "INSERT INTO account_keys (account_id, pub, wrapped_priv, created_at) VALUES ('a1', 'p', 'w', 1)",
      "INSERT INTO key_grants (keyring, epoch, grantee, sender, wrapped, created_at) VALUES ('hk:h1', 0, 'a2', 'a1', 'w', 1)",
      "INSERT INTO households (id, created_by, created_at, updated_at, hk_epoch, ok_epoch, items_space, done_space, owners_space) VALUES ('h1', 'a1', 1, 2, 3, 4, 'sp1', 'sp2', 'sp3')",
      "INSERT INTO household_members (account_id, household_id, role, joined_at) VALUES ('a1', 'h1', 'owner', 1), ('a2', 'h1', 'member', 2)",
      "INSERT INTO hh_spaces (id, household_id, kind, keyring, seq, records, bytes, updated_at, plain_at) VALUES ('sp1', 'h1', 'items', 'hk:h1', 1, 1, 2, 3, 4)",
    ]);
    const before = {};
    for (const t of ['records', 'sessions', 'household_members']) before[t] = (await d.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all()).results;
    await run(d, sql('../migrations/0013_tidy.sql'));

    for (const t of ['records', 'sessions', 'household_members']) assert.deepEqual((await d.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all()).results, before[t], t + ' unchanged');
    const a = await d.prepare("SELECT * FROM accounts WHERE id = 'a1'").first();
    assert.deepEqual({ ...a }, { id: 'a1', username: 'mick', auth_salt: 'as', auth_hash: 'ah', seq: 7, records: 2, bytes: 30, created_at: 1, updated_at: 2, invited: 0, google_sub: 'g1', pw_kdf_salt: 'salt1', display_name: 'Mick' });
    assert.equal((await d.prepare('SELECT COUNT(*) AS n FROM accounts').first()).n, 2);
    const p = await d.prepare("SELECT * FROM passkeys WHERE id = 'p1'").first();
    assert.deepEqual({ ...p }, { id: 'p1', account_id: 'a1', alg: -7, jwk: '{}', sign_count: 4, name: 'iPhone', created_at: 1, last_used: 9 });
    assert.deepEqual({ ...(await d.prepare('SELECT * FROM households').first()) }, { id: 'h1', created_by: 'a1', created_at: 1, updated_at: 2, items_space: 'sp1', done_space: 'sp2', owners_space: 'sp3' });
    assert.deepEqual({ ...(await d.prepare('SELECT * FROM hh_spaces').first()) }, { id: 'sp1', household_id: 'h1', kind: 'items', keyring: 'hk:h1', seq: 1, records: 1, bytes: 2, updated_at: 3 });

    await run(d, sql('../migrations/0014_day_notices.sql'));
    await run(d, sql('../migrations/0015_quiet_devices.sql')); // later migrations, so the shape compares with today's schema.sql
    const fresh = await f.getD1Database('DB');
    await run(fresh, sql('../schema.sql'));
    assert.deepEqual(await shape(d), await shape(fresh), 'the migrated database has exactly the tables and columns of schema.sql');
    await run(d, sql('../schema.sql')); // schema.sql stays safe to re-run on the migrated database
  } finally { await m.dispose(); await f.dispose(); }
});
