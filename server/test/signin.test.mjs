// Server 1.8.0 sign-in rework (SYNC.md › Password for all + username change) in Miniflare: the salt lookup with
// indistinguishable fakes, kdf 2 accounts, the one-time Security update (switch) and the empty-account restart, the
// recovery paths with recAuth / recAuth2, password proofs, the optional recovery key, renames, the 7-day "Not now"
// pause, older apps' writes, and migration 0006.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';

const ORIGIN = 'https://app.example.org';
const KEY = 'test-register-key-0123456789';
const SCHEMA = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
const sqlFile = (f) => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
let mf, db, ipN = 0;
const freshIp = () => `60.${(ipN >> 8) & 255}.${ipN & 255}.${(ipN++ % 250) + 1}`;
before(async () => {
  mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    scriptPath: new URL('../src/index.js', import.meta.url).pathname, compatibilityDate: '2026-07-01', d1Databases: ['DB'],
    bindings: { ALLOWED_ORIGINS: ORIGIN, REGISTER_KEY: KEY, MAX_ACCOUNTS: '500' },
  });
  db = await mf.getD1Database('DB');
  for (const s of SCHEMA) await db.prepare(s).run();
});
after(async () => { await mf?.dispose(); });

const rnd = (n) => crypto.randomBytes(n).toString('base64url');
const L = (name) => crypto.createHash('sha256').update('daily-tracker/v1/' + name).digest('base64url');
async function send(method, path, { body, key, token, ip = freshIp(), raw } = {}) {
  const r = await mf.dispatchFetch('https://push.local' + path, {
    method,
    headers: { Origin: ORIGIN, 'Content-Type': raw !== undefined ? 'text/plain' : 'application/json', 'CF-Connecting-IP': ip, ...(key ? { 'X-Register-Key': key } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}
let n = 0;
const newUser = (over = {}) => ({ username: `sign${++n}`, authKey: rnd(32), wrappedPw: rnd(60), pwSalt: rnd(32), recAuth: rnd(32), wrappedRec: rnd(60), recSalt: rnd(32), keyAuth: rnd(32), deviceName: 'iPhone', ...over });
async function create(over = {}) {
  const u = newUser(over);
  const r = await send('POST', '/api/account/create', { body: u, key: KEY });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { ...u, ...r.body };
}
/**
 * A legacy (kdf 1) account as made before 1.8.0: the same verifiers (the "legacy" authKey / recAuth are the ones it was
 * created with), no stored salts. With `passwordless`: a Google-made account without a password (and maybe a passphrase).
 */
async function legacy({ passwordless = false, gp = null, google = false } = {}) {
  const a = await create();
  await db.prepare('UPDATE accounts SET kdf = 1, pw_kdf_salt = NULL, rec_kdf_salt = NULL, key_salt = NULL, key_hash = NULL, wrapped_gp = ?2, google_sub = ?3 WHERE id = ?1').bind(a.accountId, gp, google ? rnd(32) : null).run();
  if (passwordless) await db.prepare("UPDATE accounts SET auth_hash = '', auth_salt = 'AAAAAAAAAAAAAAAAAAAAAA', wrapped_pw = '' WHERE id = ?1").bind(a.accountId).run();
  return a;
}
const row = (aid) => db.prepare('SELECT * FROM accounts WHERE id = ?1').bind(aid).first();
const login = (username, authKey, deviceName = 'Mac') => send('POST', '/api/account/login', { body: { username, authKey, deviceName } });
const addPasskey = (aid, { prf = true, salt = null } = {}) => {
  const id = rnd(32);
  return db.prepare('INSERT INTO passkeys (id, account_id, alg, jwk, sign_count, wrapped_prf, prf_kdf_salt, name, created_at) VALUES (?1, ?2, -7, ?3, 0, ?4, ?5, ?6, ?7)')
    .bind(id, aid, '{}', prf ? rnd(60) : null, salt, 'iPhone', Date.now()).run().then(() => id);
};
const sessionsOf = async (aid) => (await db.prepare('SELECT id FROM sessions WHERE account_id = ?1').bind(aid).all()).results.length;
const age = (aid) => db.prepare('UPDATE sessions SET created_at = created_at - ?2 WHERE account_id = ?1').bind(aid, 20 * 60000).run();
const pushOne = (token) => send('POST', '/api/sync/push', { token, body: { records: [{ rid: rnd(32), t: Date.now(), dev: rnd(16), blob: rnd(64) }] } });
/** The Security update body: new password wrap + salt, a recovery choice, PRF wraps re-made. */
const switchBody = (proof, recovery = { mode: 'none' }, prf = []) => ({ proof, newAuthKey: rnd(32), newWrappedPw: rnd(60), pwSalt: rnd(32), keyAuth: rnd(32), recovery, prf });

test('salt lookup: fakes for unknown and former names (stable, right shape), stored salts on kdf 2, L(name) on kdf 1; one saltKey; 60/h', async () => {
  const lookup = (username, ip) => send('POST', '/api/account/salt', { body: { username }, ip });
  const u1 = await lookup('nobody-here'), u2 = await lookup(' NOBODY-here ');
  assert.equal(u1.status, 200);
  assert.deepEqual([u1.body.salt, u1.body.recSalt, u1.body.v], [u2.body.salt, u2.body.recSalt, 2], 'stable per (normalised) name');
  for (const s of [u1.body.salt, u1.body.recSalt]) { assert.match(s, /^[A-Za-z0-9_-]{43}$/); assert.equal(Buffer.from(s, 'base64url').length, 32); }
  assert.notEqual(u1.body.salt, u1.body.recSalt, 'pw and rec fakes differ');
  assert.notEqual((await lookup('nobody-else')).body.salt, u1.body.salt, 'per name');
  assert.notEqual(u1.body.salt, L('nobody-here'), 'a fake is not the legacy salt');
  // The key is made once and never returned.
  const keys = (await db.prepare('SELECT * FROM server_keys').all()).results;
  assert.equal(keys.length, 1);
  assert.equal(keys[0].name, 'fakeSalt');
  assert.equal(Buffer.from(keys[0].value, 'base64url').length, 32);
  await lookup('another-one');
  assert.equal((await db.prepare('SELECT value FROM server_keys').first()).value, keys[0].value, 'created once');
  const expectFake = (kind, name) => crypto.createHmac('sha256', Buffer.from(keys[0].value, 'base64url')).update(`daily-tracker/fake-salt/v1/${kind}/${name}`).digest('base64url');
  assert.deepEqual([u1.body.salt, u1.body.recSalt], [expectFake('pw', 'nobody-here'), expectFake('rec', 'nobody-here')]);
  const health = await mf.dispatchFetch('https://push.local/api/health');
  assert.ok(!JSON.stringify(await health.json()).includes(keys[0].value), 'not in health');
  assert.equal((await (await mf.dispatchFetch('https://push.local/api/health')).json()).accountApi, 2);

  // kdf 2: the stored salts; without a recovery key the recSalt is a fake.
  const a = await create();
  let r = await lookup(a.username.toUpperCase());
  assert.deepEqual([r.body.salt, r.body.recSalt], [a.pwSalt, a.recSalt]);
  const nr = await create({ recAuth: undefined, wrappedRec: undefined, recSalt: undefined });
  r = await lookup(nr.username);
  assert.deepEqual([r.body.salt, r.body.recSalt], [nr.pwSalt, expectFake('rec', nr.username)]);
  // kdf 1: L(name) for the password (the accepted temporary leak), a fake recSalt.
  const old = await legacy();
  r = await lookup(old.username);
  assert.deepEqual([r.body.salt, r.body.recSalt], [L(old.username), expectFake('rec', old.username)]);
  // A former name answers fakes like an unknown one.
  const b = await create();
  const formerName = b.username;
  assert.equal((await send('POST', '/api/account/username', { token: b.token, body: { username: b.username + 'x', authKey: b.authKey } })).status, 200);
  r = await lookup(formerName);
  assert.deepEqual([r.body.salt, r.body.recSalt], [expectFake('pw', formerName), expectFake('rec', formerName)]);
  // Malformed name 400 (format only); 60/h per IP, the same 429 for every name.
  assert.equal((await lookup('a b')).status, 400);
  const ip = freshIp();
  for (let i = 0; i < 60; i++) assert.equal((await lookup(i % 2 ? a.username : 'ghost' + i, ip)).status, 200);
  const l1 = await lookup(a.username, ip), l2 = await lookup('ghost-x', ip);
  assert.deepEqual([l1.status, l2.status], [429, 429]);
  assert.equal(l1.body.error, l2.body.error);
});

test('create: kdf 2 with stored salts, recovery optional, older app shape → UPDATE_APP, former names refused', async () => {
  const a = await create();
  const r1 = await row(a.accountId);
  assert.deepEqual([r1.kdf, r1.pw_kdf_salt, r1.rec_kdf_salt], [2, a.pwSalt, a.recSalt]);
  const old = newUser({ pwSalt: undefined, recSalt: undefined });
  let r = await send('POST', '/api/account/create', { body: old, key: KEY });
  assert.deepEqual([r.status, r.body.code], [409, 'UPDATE_APP'], 'an older app makes no legacy account');
  assert.equal(await db.prepare('SELECT 1 FROM accounts WHERE username = ?1').bind(old.username).first(), null);
  r = await send('POST', '/api/account/create', { body: newUser({ recSalt: undefined }), key: KEY });
  assert.equal(r.status, 400, 'recovery fields go together');
  r = await send('POST', '/api/account/create', { body: newUser({ recAuth: undefined }), key: KEY });
  assert.equal(r.status, 400);
  const nr = await create({ recAuth: undefined, wrappedRec: undefined, recSalt: undefined });
  const r2 = await row(nr.accountId);
  assert.deepEqual([r2.rec_hash, r2.wrapped_rec, r2.rec_kdf_salt], ['', '', null]);
  // No recovery key: recovery fails like a wrong key.
  r = await send('POST', '/api/account/recover/start', { body: { username: nr.username, recAuth2: rnd(32) } });
  assert.deepEqual([r.status, r.body.error], [401, 'Wrong username or recovery key']);
  // login answers the new fields
  r = await login(a.username, a.authKey);
  assert.deepEqual([r.body.pwSalt, r.body.kdf, r.body.hasData, r.body.hasPassword, r.body.passphrase], [a.pwSalt, 2, false, true, false]);
  await pushOne(a.token);
  assert.equal((await login(a.username, a.authKey)).body.hasData, true);
  // A former name of another account is taken; with an invite too.
  const b = await create();
  const former = b.username;
  assert.equal((await send('POST', '/api/account/username', { token: b.token, body: { username: former + '-new', authKey: b.authKey } })).status, 200);
  r = await send('POST', '/api/account/create', { body: newUser({ username: former }), key: KEY });
  assert.deepEqual([r.status, r.body.error], [409, 'Username is taken']);
  const inv = (await send('POST', '/api/invites', { key: KEY, body: {} })).body;
  const ir = await mf.dispatchFetch('https://push.local/api/account/create', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': freshIp(), 'X-Invite-Code': inv.code }, body: JSON.stringify(newUser({ username: former })) });
  assert.equal(ir.status, 409);
  assert.equal((await send('POST', '/api/invites/check', { body: { code: inv.code } })).body.valid, true, 'the invite is not used up');
});

test('switch with the password: recovery rewrap (right and wrong key), PRF wraps re-made or cleared, passphrase removed, sessions kept, second switch 409', async () => {
  const a = await legacy({ gp: rnd(60), google: true });
  const other = (await login(a.username, a.authKey, 'iPad')).body.token;
  await pushOne(a.token);
  const pRemade = await addPasskey(a.accountId), pCleared = await addPasskey(a.accountId), pPlain = await addPasskey(a.accountId, { prf: false });
  const newRec = { mode: 'rewrap', recAuth: rnd(32), wrappedRec: rnd(60), recSalt: rnd(32) };
  // Wrong proofs / bodies change nothing.
  let r = await send('POST', '/api/account/kdf/switch', { token: a.token, body: switchBody({ authKey: rnd(32) }, { ...newRec, oldRecAuth: a.recAuth }) });
  assert.deepEqual([r.status, r.body.error], [403, 'Wrong password']);
  r = await send('POST', '/api/account/kdf/switch', { token: a.token, body: switchBody({ authKey: a.authKey }, { ...newRec, oldRecAuth: rnd(32) }) });
  assert.deepEqual([r.status, r.body.error], [403, 'Wrong recovery key'], 'a wrong recovery key refuses the whole update');
  r = await send('POST', '/api/account/kdf/switch', { token: a.token, body: switchBody({ authKey: a.authKey }, { ...newRec }) });
  assert.equal(r.status, 400, 'rewrap needs oldRecAuth');
  r = await send('POST', '/api/account/kdf/switch', { token: a.token, body: switchBody({ authKey: a.authKey }, { mode: 'keep' }) });
  assert.equal(r.status, 400);
  r = await send('POST', '/api/account/kdf/switch', { token: a.token, body: switchBody({ authKey: a.authKey }, { mode: 'none' }, [{ id: rnd(32), wrappedPrf: rnd(60), prfSalt: rnd(32) }]) });
  assert.equal(r.status, 404, 'a passkey of another account');
  r = await send('POST', '/api/account/kdf/switch', { token: a.token, body: switchBody({}, { mode: 'none' }) });
  assert.equal(r.status, 403, 'no proof');
  r = await send('POST', '/api/account/kdf/switch', { token: a.token, body: switchBody({ prf: true }, { mode: 'none' }) });
  assert.equal(r.status, 403, 'not a PRF passkey session');
  assert.equal((await row(a.accountId)).kdf, 1, 'still unswitched');
  // The real one.
  const prfWrap = rnd(60), prfSalt = rnd(32);
  const body = switchBody({ authKey: a.authKey }, { ...newRec, oldRecAuth: a.recAuth }, [{ id: pRemade, wrappedPrf: prfWrap, prfSalt }]);
  r = await send('POST', '/api/account/kdf/switch', { token: a.token, body });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const s = await row(a.accountId);
  assert.deepEqual([s.kdf, s.pw_kdf_salt, s.wrapped_pw, s.rec_kdf_salt, s.wrapped_rec, s.wrapped_gp, s.kdf_due_at], [2, body.pwSalt, body.newWrappedPw, newRec.recSalt, newRec.wrappedRec, null, null]);
  assert.ok(s.google_sub, 'Google stays linked');
  const pk = async (id) => ({ ...(await db.prepare('SELECT wrapped_prf, prf_kdf_salt FROM passkeys WHERE id = ?1').bind(id).first()) });
  assert.deepEqual(await pk(pRemade), { wrapped_prf: prfWrap, prf_kdf_salt: prfSalt });
  assert.deepEqual(await pk(pCleared), { wrapped_prf: null, prf_kdf_salt: null }, 'not re-made: sign-in only');
  assert.deepEqual(await pk(pPlain), { wrapped_prf: null, prf_kdf_salt: null });
  assert.equal((await send('GET', '/api/account', { token: other })).status, 200, 'the password proved it: sessions kept');
  // Password and recovery work with the new salts; the legacy ones don't.
  assert.equal((await login(a.username, a.authKey)).status, 401);
  const li = await login(a.username, body.newAuthKey);
  assert.deepEqual([li.status, li.body.pwSalt, li.body.kdf, li.body.passphrase], [200, body.pwSalt, 2, false]);
  assert.equal((await send('POST', '/api/account/recover/start', { body: { username: a.username, recAuth2: newRec.recAuth } })).body.recSalt, newRec.recSalt);
  assert.equal((await send('POST', '/api/account/recover/start', { body: { username: a.username, recAuth: a.recAuth } })).status, 401, 'the legacy recovery proof is gone');
  const lk = await send('POST', '/api/account/salt', { body: { username: a.username } });
  assert.deepEqual([lk.body.salt, lk.body.recSalt], [body.pwSalt, newRec.recSalt]);
  // A second switch: 409.
  r = await send('POST', '/api/account/kdf/switch', { token: a.token, body: switchBody({ authKey: body.newAuthKey }) });
  assert.deepEqual([r.status, r.body.code], [409, 'ALREADY_SWITCHED']);
  r = await send('POST', '/api/account/kdf/restart', { token: a.token, body: switchBody({ authKey: body.newAuthKey }) });
  assert.deepEqual([r.status, r.body.code], [409, 'ALREADY_SWITCHED']);
});

test('switch: recovery new / none; a PRF passkey session as proof ends other sessions; a password-less account with Google or a fresh session', async () => {
  // New recovery key, PRF proof (a reset: every other session ends).
  const a = await legacy();
  const other = (await login(a.username, a.authKey, 'iPad')).body.token;
  // A kdf 1 account accepts only a pre-0006 Face ID passkey's session ('prf-legacy'), never a newer wrap's ('prf').
  await db.prepare("UPDATE sessions SET via = 'prf' WHERE account_id = ?1 AND device_name = 'iPhone'").bind(a.accountId).run();
  const rec = { mode: 'new', recAuth: rnd(32), wrappedRec: rnd(60), recSalt: rnd(32) };
  let r = await send('POST', '/api/account/kdf/switch', { token: a.token, body: switchBody({ prf: true }, rec) });
  assert.equal(r.status, 403, 'a wrap added after the migration is no proof on kdf 1');
  await db.prepare("UPDATE sessions SET via = 'prf-legacy' WHERE account_id = ?1 AND device_name = 'iPhone'").bind(a.accountId).run();
  r = await send('POST', '/api/account/kdf/switch', { token: a.token, body: switchBody({ prf: true }, rec) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await send('GET', '/api/account', { token: other })).status, 401, 'a reset ends every other session');
  assert.equal((await send('GET', '/api/account', { token: a.token })).status, 200, 'this one stays');
  assert.equal((await row(a.accountId)).rec_kdf_salt, rec.recSalt);
  assert.equal((await send('POST', '/api/account/recover/start', { body: { username: a.username, recAuth2: a.recAuth } })).status, 401, 'the old recovery key stopped working');
  // An aged PRF session is not enough.
  const b = await legacy();
  await db.prepare("UPDATE sessions SET via = 'prf-legacy' WHERE account_id = ?1").bind(b.accountId).run();
  await age(b.accountId);
  assert.equal((await send('POST', '/api/account/kdf/switch', { token: b.token, body: switchBody({ prf: true }) })).status, 403);
  // keyAuth is required (the data-key verifier starts with the switch).
  r = await send('POST', '/api/account/kdf/switch', { token: b.token, body: { ...switchBody({ authKey: b.authKey }), keyAuth: undefined } });
  assert.equal(r.status, 400, 'no keyAuth');
  // Skip: the recovery wrap is removed.
  const sb = switchBody({ authKey: b.authKey }, { mode: 'none' });
  r = await send('POST', '/api/account/kdf/switch', { token: b.token, body: sb });
  assert.equal(r.status, 200);
  assert.ok((await row(b.accountId)).key_hash, 'verifier stored');
  assert.ok(!JSON.stringify(await row(b.accountId)).includes(sb.keyAuth), 'only a verifier, never keyAuth itself');
  const rb = await row(b.accountId);
  assert.deepEqual([rb.rec_hash, rb.wrapped_rec, rb.rec_kdf_salt], ['', '', null]);
  // Password-less (Google-made) account: Choose a password IS its Security update. A fresh session proves it; an aged one needs Google.
  const g = await legacy({ passwordless: true, gp: rnd(60), google: true });
  r = await send('POST', '/api/account/kdf/switch', { token: g.token, body: switchBody({ authKey: rnd(32) }) });
  assert.equal(r.status, 403, 'no password to prove');
  const gb = switchBody({ fresh: true }, { mode: 'rewrap', recAuth: rnd(32), wrappedRec: rnd(60), recSalt: rnd(32), oldRecAuth: g.recAuth });
  r = await send('POST', '/api/account/kdf/switch', { token: g.token, body: gb });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const rg = await row(g.accountId);
  assert.deepEqual([rg.kdf, rg.wrapped_gp, rg.wrapped_pw, !!rg.auth_hash, rg.pw_due_at], [2, null, gb.newWrappedPw, true, null]);
  assert.equal((await login(g.username, gb.newAuthKey)).status, 200, 'a password now');
  const h = await legacy({ passwordless: true });
  await age(h.accountId);
  assert.equal((await send('POST', '/api/account/kdf/switch', { token: h.token, body: switchBody({ fresh: true }) })).status, 403, 'an aged session needs Google');
});

test('switch: a failing statement leaves the account unswitched (one batch)', async () => {
  const a = await legacy({ gp: rnd(60) });
  await addPasskey(a.accountId);
  const before = await row(a.accountId);
  await db.prepare("CREATE TRIGGER fail_prf BEFORE UPDATE OF wrapped_prf ON passkeys BEGIN SELECT RAISE(ABORT, 'boom'); END").run();
  try {
    const r = await send('POST', '/api/account/kdf/switch', { token: a.token, body: switchBody({ authKey: a.authKey }) });
    assert.equal(r.status, 500);
  } finally { await db.prepare('DROP TRIGGER fail_prf').run(); }
  const after = await row(a.accountId);
  assert.deepEqual({ ...after }, { ...before }, 'nothing changed');
  assert.equal((await send('POST', '/api/account/kdf/switch', { token: a.token, body: switchBody({ authKey: a.authKey }) })).status, 200, 'works once the fault is gone');
});

test('restart: an empty account gets new wraps and ends other sessions; any record, tombstone, file or upload → HAS_DATA and nothing changes', async () => {
  const a = await legacy({ gp: rnd(60) });
  const other = (await login(a.username, a.authKey, 'iPad')).body.token;
  const p1 = await addPasskey(a.accountId), p2 = await addPasskey(a.accountId);
  const rec = { mode: 'new', recAuth: rnd(32), wrappedRec: rnd(60), recSalt: rnd(32) };
  assert.equal((await send('POST', '/api/account/kdf/restart', { token: a.token, body: switchBody({ authKey: a.authKey }, { ...rec, mode: 'rewrap', oldRecAuth: a.recAuth }) })).status, 400, 'no rewrap: the dataKey is new');
  const body = switchBody({ authKey: a.authKey }, rec, [{ id: p1, wrappedPrf: rnd(60), prfSalt: rnd(32) }]);
  let r = await send('POST', '/api/account/kdf/restart', { token: a.token, body });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const ra = await row(a.accountId);
  assert.deepEqual([ra.kdf, ra.wrapped_pw, ra.pw_kdf_salt, ra.wrapped_rec, ra.wrapped_gp], [2, body.newWrappedPw, body.pwSalt, rec.wrappedRec, null]);
  assert.equal((await db.prepare('SELECT prf_kdf_salt FROM passkeys WHERE id = ?1').bind(p1).first()).prf_kdf_salt, body.prf[0].prfSalt);
  assert.equal((await db.prepare('SELECT wrapped_prf FROM passkeys WHERE id = ?1').bind(p2).first()).wrapped_prf, null);
  assert.equal((await send('GET', '/api/account', { token: other })).status, 401, 'other sessions hold the old dataKey: ended');
  assert.equal((await send('GET', '/api/account', { token: a.token })).status, 200);
  // A push after the restart lands (under the new keys).
  assert.equal((await pushOne(a.token)).status, 200);

  // Any data refuses it, and nothing changes.
  const cases = [
    ['a record', async (x) => assert.equal((await pushOne(x.token)).status, 200)],
    ['a tombstone', async (x) => db.prepare("INSERT INTO records (account_id, rid, seq, t, dev, blob) VALUES (?1, ?2, 1, 1, 'd', 'x')").bind(x.accountId, rnd(32)).run()],
    ['a file', async (x) => db.prepare("INSERT INTO files (account_id, fid, upload, size, chunks, created_at) VALUES (?1, ?2, 'u', 40, 1, 1)").bind(x.accountId, rnd(32)).run()],
    ['an upload in progress', async (x) => assert.equal((await send('POST', '/api/files/upload', { token: x.token, body: { fid: rnd(32), size: 40 } })).status, 200)],
  ];
  for (const [what, add] of cases) {
    const x = await legacy();
    await add(x);
    const before = await row(x.accountId);
    r = await send('POST', '/api/account/kdf/restart', { token: x.token, body: switchBody({ authKey: x.authKey }) });
    assert.deepEqual([r.status, r.body.code], [409, 'HAS_DATA'], what);
    assert.deepEqual({ ...(await row(x.accountId)) }, { ...before }, `${what}: nothing changed`);
    // The Security update is the way for it.
    assert.equal((await send('POST', '/api/account/kdf/switch', { token: x.token, body: switchBody({ authKey: x.authKey }) })).status, 200, what);
  }
  // GET /api/account tells the app which screen to show.
  const y = await legacy();
  let info = (await send('GET', '/api/account', { token: y.token })).body;
  assert.deepEqual([info.kdf, info.hasData, info.records, info.files, info.uploads, info.recovery, info.pwSalt, info.kdfDueAt, info.pwDueAt], [1, false, 0, 0, 0, true, L(y.username), null, null]);
  await pushOne(y.token);
  info = (await send('GET', '/api/account', { token: y.token })).body;
  assert.equal(info.hasData, true);
});

test('recovery: recAuth (legacy) vs recAuth2; recover/finish on kdf 1 with the switch fields switches; an older app still resets the legacy way', async () => {
  const a = await legacy({ gp: rnd(60), google: true });
  const pk = await addPasskey(a.accountId);
  let r = await send('POST', '/api/account/recover/start', { body: { username: a.username, recAuth2: a.recAuth } });
  assert.equal(r.status, 401, 'kdf 1 checks the legacy recAuth');
  r = await send('POST', '/api/account/recover/start', { body: { username: a.username, recAuth: a.recAuth, recAuth2: rnd(32) } });
  assert.deepEqual([r.status, r.body.kdf, r.body.recSalt, r.body.wrappedRec], [200, 1, L(a.username), a.wrappedRec]);
  assert.equal((await send('POST', '/api/account/recover/start', { body: { username: a.username } })).status, 400);
  const fin = { username: a.username, recAuth: a.recAuth, newAuthKey: rnd(32), newWrappedPw: rnd(60), pwSalt: rnd(32), keyAuth: rnd(32), deviceName: 'Mac' };
  assert.equal((await send('POST', '/api/account/recover/finish', { body: fin })).status, 400, 'the switch needs a recovery choice');
  const rec = { mode: 'rewrap', recAuth: rnd(32), wrappedRec: rnd(60), recSalt: rnd(32) };
  assert.equal((await send('POST', '/api/account/recover/finish', { body: { ...fin, keyAuth: undefined, recovery: rec } })).status, 400, 'the switch needs keyAuth');
  r = await send('POST', '/api/account/recover/finish', { body: { ...fin, recovery: rec } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.kdf, r.body.pwSalt, r.body.googleRemoved], [2, fin.pwSalt, true]);
  const s = await row(a.accountId);
  assert.deepEqual([s.kdf, s.pw_kdf_salt, s.rec_kdf_salt, s.wrapped_rec, s.wrapped_gp, s.google_sub], [2, fin.pwSalt, rec.recSalt, rec.wrappedRec, null, null]);
  assert.equal((await db.prepare('SELECT wrapped_prf FROM passkeys WHERE id = ?1').bind(pk).first()).wrapped_prf, null, 'no passkey at hand: PRF wraps cleared');
  assert.equal(await sessionsOf(a.accountId), 1, 'every other session ended');
  assert.ok(s.key_hash, 'the data-key verifier starts with the switch');
  // kdf 2 now: recAuth2 from the stored recSalt.
  r = await send('POST', '/api/account/recover/finish', { body: { username: a.username, recAuth2: rec.recAuth, newAuthKey: rnd(32), newWrappedPw: rnd(60), deviceName: 'x' } });
  assert.equal(r.status, 400, 'kdf 2 needs pwSalt');
  const fin2 = { username: a.username, recAuth2: rec.recAuth, newAuthKey: rnd(32), newWrappedPw: rnd(60), pwSalt: rnd(32), deviceName: 'x' };
  r = await send('POST', '/api/account/recover/finish', { body: fin2 });
  assert.equal(r.status, 200);
  assert.equal((await row(a.accountId)).pw_kdf_salt, fin2.pwSalt);
  assert.equal((await login(a.username, fin2.newAuthKey)).status, 200);
  // An older app on a kdf 1 account: as before (no salt, stays kdf 1).
  const b = await legacy();
  r = await send('POST', '/api/account/recover/finish', { body: { username: b.username, recAuth: b.recAuth, newAuthKey: rnd(32), newWrappedPw: rnd(60), deviceName: 'x' } });
  assert.deepEqual([r.status, r.body.kdf], [200, 1]);
  assert.equal((await row(b.accountId)).kdf, 1);
});

test('password change on kdf 2: proofs (password, recovery key, PRF session), new salt, passphrase gone; older app UPDATE_APP; kdf 1 + salt SECURITY_UPDATE_FIRST', async () => {
  const a = await create();
  const other = (await login(a.username, a.authKey, 'iPad')).body.token;
  await db.prepare('UPDATE accounts SET wrapped_gp = ?2 WHERE id = ?1').bind(a.accountId, rnd(60)).run();
  const change = (proof, over = {}) => send('POST', '/api/account/password', { token: a.token, body: { newAuthKey: rnd(32), newWrappedPw: rnd(60), pwSalt: rnd(32), ...proof, ...over } });
  let r = await send('POST', '/api/account/password', { token: a.token, body: { authKey: a.authKey, newAuthKey: rnd(32), newWrappedPw: rnd(60) } });
  assert.deepEqual([r.status, r.body.code], [409, 'UPDATE_APP'], 'an older app (no salt) on a switched account');
  assert.equal((await change({ authKey: rnd(32) })).status, 403);
  assert.equal((await change({ recAuth: rnd(32) })).status, 403, 'wrong recovery key');
  assert.equal((await change({ prf: true })).status, 403, 'not a PRF passkey session');
  assert.equal((await change({})).status, 403, 'no proof');
  const salt = rnd(32), key = rnd(32);
  r = await change({ recAuth: a.recAuth }, { pwSalt: salt, newAuthKey: key });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const s = await row(a.accountId);
  assert.deepEqual([s.pw_kdf_salt, s.wrapped_gp], [salt, null]);
  assert.equal((await send('GET', '/api/account', { token: other })).status, 401, 'other sessions end');
  assert.equal((await login(a.username, key)).status, 200);
  // The proof can also be in `proof`; a fresh PRF passkey session counts, with keyAuth (the dataKey) only.
  await db.prepare("UPDATE sessions SET via = 'prf' WHERE token_hash = ?1").bind(crypto.createHash('sha256').update(a.token).digest('hex')).run();
  const viaPrf = (proof) => send('POST', '/api/account/password', { token: a.token, body: { newAuthKey: rnd(32), newWrappedPw: rnd(60), pwSalt: rnd(32), proof } });
  assert.equal((await viaPrf({ prf: true })).status, 403, 'a PRF session without keyAuth');
  assert.equal((await viaPrf({ prf: true, keyAuth: rnd(32) })).status, 403, 'a wrong keyAuth');
  assert.equal((await viaPrf({ prf: true, keyAuth: a.keyAuth })).status, 200);
  // kdf 1: the new app sends the switch; an older app's legacy request still works.
  const b = await legacy();
  assert.deepEqual([(await send('POST', '/api/account/password', { token: b.token, body: { authKey: b.authKey, newAuthKey: rnd(32), newWrappedPw: rnd(60), pwSalt: rnd(32) } })).body.code], ['SECURITY_UPDATE_FIRST']);
  const nk = rnd(32);
  assert.equal((await send('POST', '/api/account/password', { token: b.token, body: { authKey: b.authKey, newAuthKey: nk, newWrappedPw: rnd(60) } })).status, 200);
  assert.equal((await row(b.accountId)).kdf, 1);
  assert.equal((await login(b.username, nk)).status, 200);
});

test('recovery key: add, replace, remove on kdf 2 (password or fresh session); kdf 1 → SECURITY_UPDATE_FIRST', async () => {
  const a = await create({ recAuth: undefined, wrappedRec: undefined, recSalt: undefined });
  const rec = { recAuth: rnd(32), wrappedRec: rnd(60), recSalt: rnd(32) };
  let r = await send('POST', '/api/account/recovery', { token: a.token, body: rec });
  assert.deepEqual([r.status, r.body.recovery], [200, true], 'a fresh session needs no more');
  assert.equal((await send('POST', '/api/account/recover/start', { body: { username: a.username, recAuth2: rec.recAuth } })).body.recSalt, rec.recSalt);
  assert.equal((await send('GET', '/api/account', { token: a.token })).body.recovery, true);
  await age(a.accountId);
  const rec2 = { recAuth: rnd(32), wrappedRec: rnd(60), recSalt: rnd(32) };
  assert.equal((await send('POST', '/api/account/recovery', { token: a.token, body: rec2 })).status, 400, 'an aged session: authKey required');
  assert.equal((await send('POST', '/api/account/recovery', { token: a.token, body: { ...rec2, authKey: rnd(32) } })).status, 403);
  assert.equal((await send('POST', '/api/account/recovery', { token: a.token, body: { ...rec2, recSalt: undefined, authKey: a.authKey } })).status, 400);
  assert.equal((await send('POST', '/api/account/recovery', { token: a.token, body: { ...rec2, authKey: a.authKey } })).status, 200, 'replace');
  assert.equal((await send('POST', '/api/account/recover/start', { body: { username: a.username, recAuth2: rec.recAuth } })).status, 401, 'the old key stopped working');
  assert.equal((await send('DELETE', '/api/account/recovery', { token: a.token, body: {} })).status, 400);
  assert.equal((await send('DELETE', '/api/account/recovery', { token: a.token, body: { authKey: a.authKey } })).status, 200);
  const s = await row(a.accountId);
  assert.deepEqual([s.rec_hash, s.wrapped_rec, s.rec_kdf_salt], ['', '', null]);
  assert.equal((await send('DELETE', '/api/account/recovery', { token: a.token, body: { authKey: a.authKey } })).status, 404);
  const b = await legacy();
  assert.equal((await send('POST', '/api/account/recovery', { token: b.token, body: rec })).body.code, 'SECURITY_UPDATE_FIRST');
  assert.equal((await send('DELETE', '/api/account/recovery', { token: b.token, body: {} })).body.code, 'SECURITY_UPDATE_FIRST');
});

test('rename: password proof, SECURITY_UPDATE_FIRST on kdf 1, taken names incl. former ones, own former name, 3/day; salts, sessions and pull follow', async () => {
  const a = await create();
  const b = await create();
  const other = (await login(a.username, a.authKey, 'iPad')).body.token;
  const rn = (username, authKey = a.authKey, token = a.token) => send('POST', '/api/account/username', { token, body: { username, authKey } });
  assert.equal((await rn('fresh-name-1', rnd(32))).status, 403, 'wrong password');
  assert.equal((await rn('fresh-name-1', null)).status, 400, 'password required');
  assert.equal((await rn('x y')).status, 400);
  assert.deepEqual([(await rn(b.username.toUpperCase())).status], [409], 'a current name of another account');
  const first = a.username;
  let r = await rn('Alex.New');
  assert.deepEqual([r.status, r.body.username], [200, 'alex.new']);
  assert.equal((await login(first, a.authKey)).status, 401, 'the old name no longer signs in');
  const li = await login('alex.new', a.authKey);
  assert.deepEqual([li.status, li.body.pwSalt], [200, a.pwSalt], 'no salt depends on the name');
  assert.equal((await send('POST', '/api/account/recover/start', { body: { username: 'alex.new', recAuth2: a.recAuth } })).status, 200, 'the recovery key still works');
  const pull = await send('GET', '/api/sync/pull?since=0', { token: other });
  assert.deepEqual([pull.status, pull.body.username], [200, 'alex.new'], 'other devices keep their sessions and get the name');
  // Another account can't take the former name; this account can take it back.
  assert.deepEqual([(await rn(first, b.authKey, b.token)).status], [409]);
  r = await rn(first);
  assert.equal(r.status, 200, 'own former name');
  const hist = (await db.prepare('SELECT username FROM username_history WHERE account_id = ?1 ORDER BY username').bind(a.accountId).all()).results.map((x) => x.username);
  assert.deepEqual(hist, ['alex.new']);
  // 3 per day (the same name again is no rename and doesn't count).
  assert.equal((await rn(first)).status, 200);
  assert.equal((await rn('third-name')).status, 200);
  r = await rn('fourth-name');
  assert.equal(r.status, 429);
  assert.equal((await row(a.accountId)).username, 'third-name');
  // kdf 1: refused.
  const c = await legacy();
  assert.equal((await rn('legacy-new', c.authKey, c.token)).body.code, 'SECURITY_UPDATE_FIRST');
  // QA 6: the name check is an existence check: 10 attempts per day, "taken" answers included.
  const d = await create();
  for (let i = 0; i < 10; i++) assert.equal((await rn(b.username, d.authKey, d.token)).status, 409, 'taken');
  r = await rn('free-name-qa6', d.authKey, d.token);
  assert.equal(r.status, 429, 'the 11th attempt, even for a free name');
  assert.equal((await row(d.accountId)).username, d.username);
});

test('"Not now": the first showing sets 7 days, then push and uploads pause (403) until the update, pull and downloads keep working; a password-less account gets PASSWORD_REQUIRED', async () => {
  const a = await legacy();
  let r = await send('POST', '/api/account/kdf/shown', { token: a.token, body: {} });
  assert.equal(r.status, 200);
  assert.ok(Math.abs(r.body.kdfDueAt - (r.body.now + 7 * 86400000)) < 5000);
  assert.equal(r.body.pwDueAt, null);
  const due = r.body.kdfDueAt;
  assert.equal((await send('POST', '/api/account/kdf/shown', { token: a.token, body: {} })).body.kdfDueAt, due, 'set once');
  assert.equal((await send('GET', '/api/account', { token: a.token })).body.kdfDueAt, due);
  assert.equal((await pushOne(a.token)).status, 200, 'still syncing within the 7 days');
  await db.prepare('UPDATE accounts SET kdf_due_at = ?2 WHERE id = ?1').bind(a.accountId, Date.now() - 1000).run();
  for (const [m, p, body] of [['POST', '/api/sync/push', { records: [] }], ['POST', '/api/files/upload', { fid: rnd(32), size: 40 }], ['PUT', '/api/files/upload/' + rnd(16) + '/0'], ['POST', '/api/files/upload/' + rnd(16) + '/commit', {}]]) {
    r = await send(m, p, { token: a.token, body });
    assert.deepEqual([r.status, r.body.code], [403, 'SECURITY_UPDATE_REQUIRED'], p);
  }
  // Nobody is kept from getting their data onto a device.
  for (const [m, p, body] of [['GET', '/api/sync/pull?since=0'], ['POST', '/api/files/check', { fids: [] }], ['GET', '/api/files/list'], ['POST', '/api/files/delete', { fids: [] }]]) {
    r = await send(m, p, { token: a.token, body });
    assert.equal(r.status, 200, p);
  }
  assert.equal((await send('GET', '/api/files/' + rnd(32) + '/0', { token: a.token })).status, 404, 'downloads answer (no such file)');
  assert.equal((await send('GET', '/api/account', { token: a.token })).status, 200, 'the account itself still answers');
  assert.equal((await send('POST', '/api/account/kdf/switch', { token: a.token, body: switchBody({ authKey: a.authKey }) })).status, 200);
  assert.equal((await row(a.accountId)).kdf_due_at, null);
  assert.equal((await pushOne(a.token)).status, 200, 'sync resumes');
  // Password-less legacy account.
  const g = await legacy({ passwordless: true, google: true });
  r = await send('POST', '/api/account/kdf/shown', { token: g.token, body: {} });
  assert.ok(r.body.kdfDueAt && r.body.pwDueAt);
  await db.prepare('UPDATE accounts SET kdf_due_at = ?2, pw_due_at = ?2 WHERE id = ?1').bind(g.accountId, Date.now() - 1000).run();
  r = await pushOne(g.token);
  assert.deepEqual([r.status, r.body.code], [403, 'PASSWORD_REQUIRED']);
  assert.equal((await send('GET', '/api/sync/pull?since=0', { token: g.token })).status, 200);
  // A switched account: nothing to show.
  const k = await create();
  r = await send('POST', '/api/account/kdf/shown', { token: k.token, body: {} });
  assert.deepEqual([r.body.kdfDueAt, r.body.pwDueAt], [null, null]);
});

test('older apps: PRF wraps without a salt only on kdf 1; a salt on kdf 1 → SECURITY_UPDATE_FIRST; passphrase retired', async () => {
  const a = await legacy();
  const pk = await addPasskey(a.accountId, { prf: false });
  assert.equal((await send('POST', '/api/passkey/prf', { token: a.token, body: { id: pk, wrappedPrf: rnd(60), prfSalt: rnd(32) } })).body.code, 'SECURITY_UPDATE_FIRST');
  assert.equal((await send('POST', '/api/passkey/prf', { token: a.token, body: { id: pk, wrappedPrf: rnd(60) } })).status, 200, 'legacy wrap on a legacy account');
  assert.equal((await db.prepare('SELECT prf_kdf_salt FROM passkeys WHERE id = ?1').bind(pk).first()).prf_kdf_salt, null);
  const b = await create();
  const pk2 = await addPasskey(b.accountId, { prf: false });
  assert.equal((await send('POST', '/api/passkey/prf', { token: b.token, body: { id: pk2, wrappedPrf: rnd(60) } })).body.code, 'UPDATE_APP');
  const salt = rnd(32);
  assert.equal((await send('POST', '/api/passkey/prf', { token: b.token, body: { id: pk2, wrappedPrf: rnd(60), prfSalt: salt } })).status, 200);
  assert.equal((await db.prepare('SELECT prf_kdf_salt FROM passkeys WHERE id = ?1').bind(pk2).first()).prf_kdf_salt, salt);
  assert.equal((await send('POST', '/api/passkey/register', { token: b.token, body: { challengeId: rnd(16), name: 'x', wrappedPrf: rnd(60), credential: {} } })).body.code, 'UPDATE_APP');
  assert.equal((await send('POST', '/api/google/passphrase', { token: b.token, body: { wrappedGp: rnd(60) } })).body.code, 'PASSPHRASE_RETIRED');
});

test('friends list shows kdf; account delete frees former names and removes links', async () => {
  const inv = (await send('POST', '/api/invites', { key: KEY, body: {} })).body;
  const u = newUser();
  const fr = await mf.dispatchFetch('https://push.local/api/account/create', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': freshIp(), 'X-Invite-Code': inv.code }, body: JSON.stringify(u) });
  const f = await fr.json();
  let list = (await send('GET', '/api/invites/friends', { key: KEY })).body.friends;
  assert.equal(list.find((x) => x.id === f.accountId).kdf, 2);
  await db.prepare('UPDATE accounts SET kdf = 1 WHERE id = ?1').bind(f.accountId).run();
  list = (await send('GET', '/api/invites/friends', { key: KEY })).body.friends;
  assert.equal(list.find((x) => x.id === f.accountId).kdf, 1, 'Security update: not yet');
  assert.equal((await send('GET', '/api/invites/friends/' + f.accountId, { key: KEY })).body.friend.kdf, 1);
  // Own delete: former names and links go.
  const a = await create();
  const former = a.username;
  await send('POST', '/api/account/username', { token: a.token, body: { username: former + '-b', authKey: a.authKey } });
  await send('POST', '/api/link/start', { body: { username: former + '-b', commit: rnd(32), secretHash: rnd(32), deviceName: 'New phone' } });
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM links WHERE account_id = ?1').bind(a.accountId).first()).n, 1);
  assert.equal((await send('DELETE', '/api/account', { token: a.token, body: { authKey: a.authKey } })).status, 200);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM username_history WHERE account_id = ?1').bind(a.accountId).first()).n, 0);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM links WHERE account_id = ?1').bind(a.accountId).first()).n, 0);
  assert.equal((await send('POST', '/api/account/create', { body: newUser({ username: former }), key: KEY })).status, 201, 'the former name is free again');
  // The owner's friend delete too.
  await db.prepare('INSERT INTO username_history (username, account_id, retired_at) VALUES (?1, ?2, 1)').bind('friend-old-name', f.accountId).run();
  assert.equal((await send('DELETE', '/api/invites/friends/' + f.accountId, { key: KEY })).status, 200);
  assert.equal(await db.prepare('SELECT 1 FROM username_history WHERE account_id = ?1').bind(f.accountId).first(), null);
});

test('migration 0006 applies to a 0005 database: every account kdf 1, nothing removed', async () => {
  const m3 = new Miniflare({ modules: true, script: 'export default { fetch() { return new Response("x"); } }', compatibilityDate: '2026-07-01', d1Databases: ['DB'] });
  try {
    const d = await m3.getD1Database('DB');
    // The 1.7.0 tables (what schema.sql made before 0006, i.e. with 0005 applied).
    await d.prepare('CREATE TABLE accounts (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, auth_salt TEXT NOT NULL, auth_hash TEXT NOT NULL, rec_salt TEXT NOT NULL, rec_hash TEXT NOT NULL, wrapped_pw TEXT NOT NULL, wrapped_rec TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0, records INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, invited INTEGER NOT NULL DEFAULT 0, google_sub TEXT, wrapped_gp TEXT)').run();
    await d.prepare('CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, account_id TEXT NOT NULL, device_name TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL)').run();
    await d.prepare('CREATE TABLE passkeys (id TEXT PRIMARY KEY, account_id TEXT NOT NULL, alg INTEGER NOT NULL, jwk TEXT NOT NULL, sign_count INTEGER NOT NULL DEFAULT 0, wrapped_prf TEXT, name TEXT NOT NULL, created_at INTEGER NOT NULL, last_used INTEGER)').run();
    await d.prepare("INSERT INTO accounts (id, username, auth_salt, auth_hash, rec_salt, rec_hash, wrapped_pw, wrapped_rec, created_at, updated_at, wrapped_gp) VALUES ('a1', 'old', 's', 'h', 's', 'h', 'w', 'w', 1, 1, 'gp')").run();
    await d.prepare("INSERT INTO passkeys (id, account_id, alg, jwk, wrapped_prf, name, created_at) VALUES ('p1', 'a1', -7, '{}', 'prf', 'x', 1)").run();
    await d.prepare("INSERT INTO passkeys (id, account_id, alg, jwk, wrapped_prf, name, created_at) VALUES ('p2', 'a1', -7, '{}', NULL, 'y', 2)").run();
    await d.prepare("INSERT INTO sessions (token_hash, id, account_id, device_name, created_at, last_seen) VALUES ('t', 's1', 'a1', 'x', 1, 1)").run();
    for (const s of sqlFile('../migrations/0006_signin.sql')) await d.prepare(s).run();
    const a = await d.prepare('SELECT * FROM accounts').first();
    assert.deepEqual([a.kdf, a.pw_kdf_salt, a.rec_kdf_salt, a.pw_due_at, a.kdf_due_at, a.wrapped_gp, a.wrapped_pw, a.wrapped_rec], [1, null, null, null, null, 'gp', 'w', 'w'], 'kdf 1 by default, no wrap deleted');
    const p = await d.prepare("SELECT * FROM passkeys WHERE id = 'p1'").first();
    assert.deepEqual([p.wrapped_prf, p.prf_kdf_salt, p.legacy_prf], ['prf', null, 1], 'an existing wrap is marked legacy');
    assert.equal((await d.prepare("SELECT legacy_prf FROM passkeys WHERE id = 'p2'").first()).legacy_prf, 0);
    assert.deepEqual([a.key_salt, a.key_hash], [null, null], 'no data-key verifier before the Security update');
    assert.equal((await d.prepare('SELECT via FROM sessions').first()).via, null);
    for (const t of ['username_history', 'server_keys', 'links']) assert.equal((await d.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first()).n, 0, t);
    // schema.sql stays safe to re-run on the migrated database (CREATE … IF NOT EXISTS only for the new tables).
    for (const s of SCHEMA.filter((x) => /^CREATE (TABLE|UNIQUE INDEX|INDEX) IF NOT EXISTS (username_history|server_keys|links)/.test(x))) await d.prepare(s).run();
  } finally { await m3.dispose(); }
});

// ----- Server QA fixes (SYNC.md › Contract changes after server QA) -----
const tokenHash = (t) => crypto.createHash('sha256').update(t).digest('hex');
const setVia = (t, via) => db.prepare('UPDATE sessions SET via = ?2 WHERE token_hash = ?1').bind(tokenHash(t), via).run();

test('QA 1: a stolen old session can’t make itself a passkey proof (register, first PRF wrap) or reset the password with one', async () => {
  const a = await create();
  await age(a.accountId); // an old token, e.g. from a lost backup
  let r = await send('POST', '/api/passkey/register', { token: a.token, body: { challengeId: rnd(16), name: 'Thief', credential: {} } });
  assert.equal(r.status, 403, 'registering a passkey (even without a wrap) needs a proof');
  r = await send('POST', '/api/passkey/register', { token: a.token, body: { challengeId: rnd(16), name: 'Mine', credential: {}, authKey: a.authKey } });
  assert.equal(r.status, 400, 'with the password it goes on to the challenge check');
  const pk = await addPasskey(a.accountId, { prf: false });
  const wrap = () => ({ id: pk, wrappedPrf: rnd(60), prfSalt: rnd(32) });
  r = await send('POST', '/api/passkey/prf', { token: a.token, body: wrap() });
  assert.equal(r.status, 403, 'the first PRF wrap is no longer free');
  // A fresh Google sign-in alone is no proof either; with the dataKey (keyAuth) it is.
  const g = (await login(a.username, a.authKey, 'Google tab')).body.token;
  await setVia(g, 'google');
  assert.equal((await send('POST', '/api/passkey/prf', { token: g, body: wrap() })).status, 403, 'fresh Google session');
  assert.equal((await send('POST', '/api/passkey/prf', { token: g, body: { ...wrap(), keyAuth: rnd(32) } })).status, 403, 'a made-up keyAuth');
  assert.equal((await db.prepare('SELECT wrapped_prf FROM passkeys WHERE id = ?1').bind(pk).first()).wrapped_prf, null, 'nothing set');
  assert.equal((await send('POST', '/api/passkey/prf', { token: g, body: { ...wrap(), keyAuth: a.keyAuth } })).status, 200);
  // A session from a PRF passkey: no reset without keyAuth.
  await setVia(a.token, 'prf');
  const reset = (token, proof) => send('POST', '/api/account/password', { token, body: { newAuthKey: rnd(32), newWrappedPw: rnd(60), pwSalt: rnd(32), proof } });
  assert.equal((await reset(a.token, { prf: true })).status, 403, 'aged');
  await setVia(g, 'prf');
  assert.equal((await reset(g, { prf: true })).status, 403, 'no keyAuth');
  assert.equal((await reset(g, { prf: true, keyAuth: rnd(32) })).status, 403, 'a made-up keyAuth');
  assert.equal((await login(a.username, a.authKey)).status, 200, 'the password is unchanged');
  // kdf 1: no verifier, so keyAuth never helps; only the password or a pre-0006 Face ID passkey.
  const b = await legacy();
  const pb = await addPasskey(b.accountId, { prf: false });
  await age(b.accountId);
  r = await send('POST', '/api/passkey/prf', { token: b.token, body: { id: pb, wrappedPrf: rnd(60), keyAuth: b.keyAuth } });
  assert.equal(r.status, 403, 'keyAuth is ignored without a verifier');
  await setVia(b.token, 'prf');
  await db.prepare('UPDATE sessions SET created_at = ?2 WHERE token_hash = ?1').bind(tokenHash(b.token), Date.now()).run();
  r = await send('POST', '/api/account/kdf/switch', { token: b.token, body: switchBody({ prf: true, keyAuth: b.keyAuth }) });
  assert.equal(r.status, 403, 'a non-legacy PRF session can’t switch a kdf 1 account');
  assert.equal((await row(b.accountId)).kdf, 1);
});

test('QA 2: a Google or plain passkey sign-in alone can’t add, replace or remove the recovery key; keyAuth or a password sign-in can', async () => {
  const a = await create();
  const t = (await login(a.username, a.authKey, 'Google tab')).body.token;
  await setVia(t, 'google');
  const rec = { recAuth: rnd(32), wrappedRec: rnd(60), recSalt: rnd(32) };
  let r = await send('POST', '/api/account/recovery', { token: t, body: rec });
  assert.equal(r.status, 400, 'a fresh Google session needs the password');
  assert.equal((await send('POST', '/api/account/recovery', { token: t, body: { ...rec, keyAuth: rnd(32) } })).status, 403, 'a made-up keyAuth');
  assert.equal((await send('POST', '/api/account/recover/start', { body: { username: a.username, recAuth2: rec.recAuth } })).status, 401, 'not installed');
  assert.equal((await send('POST', '/api/account/recovery', { token: t, body: { ...rec, keyAuth: a.keyAuth } })).status, 200, 'with the dataKey');
  await setVia(t, 'passkey');
  assert.equal((await send('DELETE', '/api/account/recovery', { token: t, body: {} })).status, 400, 'a plain passkey sign-in');
  assert.equal((await send('DELETE', '/api/account/recovery', { token: t, body: { keyAuth: a.keyAuth } })).status, 200);
  // A fresh password sign-in needs nothing more.
  const p = (await login(a.username, a.authKey, 'Laptop')).body.token;
  assert.equal((await send('POST', '/api/account/recovery', { token: p, body: rec })).status, 200);
});

test('QA 4: a push or upload whose session ends meanwhile (a restart) writes nothing and gets 401', async () => {
  // A trigger on the rate counter ends the session between the sign-in check and the write, like a restart would.
  const during = async (aid, key, fn) => {
    await db.prepare(`CREATE TRIGGER qa4_i AFTER INSERT ON rate WHEN NEW.key = '${key}' BEGIN DELETE FROM sessions WHERE account_id = '${aid}'; END`).run();
    await db.prepare(`CREATE TRIGGER qa4_u AFTER UPDATE ON rate WHEN NEW.key = '${key}' BEGIN DELETE FROM sessions WHERE account_id = '${aid}'; END`).run();
    try { return await fn(); } finally { await db.prepare('DROP TRIGGER qa4_i').run(); await db.prepare('DROP TRIGGER qa4_u').run(); }
  };
  const a = await create();
  let r = await during(a.accountId, 'push:' + a.accountId, () => pushOne(a.token));
  assert.equal(r.status, 401, JSON.stringify(r.body));
  const ra = await row(a.accountId);
  assert.deepEqual([ra.seq, ra.records, ra.bytes], [0, 0, 0]);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1').bind(a.accountId).first()).n, 0);
  // Upload start.
  const b = await create();
  r = await during(b.accountId, 'fup:' + b.accountId, () => send('POST', '/api/files/upload', { token: b.token, body: { fid: rnd(32), size: 40 } }));
  assert.equal(r.status, 401);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM file_uploads WHERE account_id = ?1').bind(b.accountId).first()).n, 0);
  // A chunk, then the commit.
  const c = await create();
  const up = (await send('POST', '/api/files/upload', { token: c.token, body: { fid: rnd(32), size: 40 } })).body.upload;
  const put = async (token) => (await mf.dispatchFetch(`https://push.local/api/files/upload/${up}/0`, { method: 'PUT', headers: { Origin: ORIGIN, Authorization: 'Bearer ' + token, 'CF-Connecting-IP': freshIp() }, body: 'A'.repeat(40) })).status;
  assert.equal(await during(c.accountId, 'fup:' + c.accountId, () => put(c.token)), 401);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM file_chunks WHERE account_id = ?1').bind(c.accountId).first()).n, 0);
  const t2 = (await login(c.username, c.authKey)).body.token;
  assert.equal(await put(t2), 200);
  r = await during(c.accountId, 'fup:' + c.accountId, () => send('POST', `/api/files/upload/${up}/commit`, { token: t2, body: {} }));
  assert.equal(r.status, 401);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM files WHERE account_id = ?1').bind(c.accountId).first()).n, 0);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM file_uploads WHERE account_id = ?1').bind(c.accountId).first()).n, 1, 'left for the purge');
  assert.equal((await row(c.accountId)).bytes, 0);
});

test('QA 8: an older app’s password change or recovery on kdf 1 writes nothing when the account changed meanwhile (409)', async () => {
  const a = await legacy();
  const other = (await login(a.username, a.authKey, 'iPad')).body.token;
  // The account row refuses the update (as if another device switched it a moment earlier).
  await db.prepare(`CREATE TRIGGER qa8 BEFORE UPDATE ON accounts WHEN OLD.id = '${a.accountId}' BEGIN SELECT RAISE(IGNORE); END`).run();
  try {
    let r = await send('POST', '/api/account/password', { token: a.token, body: { authKey: a.authKey, newAuthKey: rnd(32), newWrappedPw: rnd(60) } });
    assert.deepEqual([r.status, r.body.code], [409, 'ALREADY_SWITCHED']);
    assert.equal((await send('GET', '/api/account', { token: other })).status, 200, 'no session ended');
    const n = await sessionsOf(a.accountId);
    r = await send('POST', '/api/account/recover/finish', { body: { username: a.username, recAuth: a.recAuth, newAuthKey: rnd(32), newWrappedPw: rnd(60), deviceName: 'x' } });
    assert.deepEqual([r.status, r.body.code], [409, 'ALREADY_SWITCHED']);
    assert.equal(await sessionsOf(a.accountId), n, 'no session ended, none added');
  } finally { await db.prepare('DROP TRIGGER qa8').run(); }
  assert.equal((await login(a.username, a.authKey)).status, 200, 'the password is unchanged');
});
