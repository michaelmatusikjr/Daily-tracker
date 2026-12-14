// Sign-in in 3.0 (no encryption keys): the gate for older apps, the salt lookup with indistinguishable fakes, create,
// password change, renames, the last-way-in rule for passkeys, account delete, and migration 0006.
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
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }], modulesRoot: new URL('../..', import.meta.url).pathname,
    scriptPath: new URL('../src/index.js', import.meta.url).pathname, compatibilityDate: '2026-07-01', d1Databases: ['DB'],
    bindings: { ALLOWED_ORIGINS: ORIGIN, REGISTER_KEY: KEY, MAX_ACCOUNTS: '500' },
  });
  db = await mf.getD1Database('DB');
  for (const s of SCHEMA) await db.prepare(s).run();
});
after(async () => { await mf?.dispose(); });

const rnd = (n) => crypto.randomBytes(n).toString('base64url');
async function send(method, path, { body, key, token, ip = freshIp(), raw, app = '3' } = {}) {
  const r = await mf.dispatchFetch('https://push.local' + path, {
    method,
    headers: { Origin: ORIGIN, 'Content-Type': raw !== undefined ? 'text/plain' : 'application/json', 'CF-Connecting-IP': ip, ...(app ? { 'X-App-Api': app } : {}), ...(key ? { 'X-Register-Key': key } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}
let n = 0;
const newUser = (over = {}) => ({ username: `sign${++n}`, authKey: rnd(32), pwSalt: rnd(32), deviceName: 'iPhone', ...over });
async function create(over = {}) {
  const u = newUser(over);
  const r = await send('POST', '/api/account/create', { body: u, key: KEY });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { ...u, ...r.body };
}
const row = (aid) => db.prepare('SELECT * FROM accounts WHERE id = ?1').bind(aid).first();
const login = (username, authKey, deviceName = 'Mac') => send('POST', '/api/account/login', { body: { username, authKey, deviceName } });
const addPasskey = (aid) => {
  const id = rnd(32);
  return db.prepare('INSERT INTO passkeys (id, account_id, alg, jwk, sign_count, name, created_at) VALUES (?1, ?2, -7, ?3, 0, ?4, ?5)')
    .bind(id, aid, '{}', 'iPhone', Date.now()).run().then(() => id);
};
const sessionsOf = async (aid) => (await db.prepare('SELECT id FROM sessions WHERE account_id = ?1').bind(aid).all()).results.length;
const age = (aid) => db.prepare('UPDATE sessions SET created_at = created_at - ?2 WHERE account_id = ?1').bind(aid, 20 * 60000).run();
const pushOne = (token) => send('POST', '/api/sync/push', { token, body: { records: [{ rid: rnd(32), t: Date.now(), dev: rnd(16), blob: rnd(64) }] } });
const tokenHash = (t) => crypto.createHash('sha256').update(t).digest('hex');
const setVia = (t, via) => db.prepare('UPDATE sessions SET via = ?2 WHERE token_hash = ?1').bind(tokenHash(t), via).run();

test('older apps: every account call answers 409 UPDATE_APP and writes nothing; health and the salt lookup still answer', async () => {
  const a = await create();
  const health = await send('GET', '/api/health', { app: null });
  assert.deepEqual([health.status, health.body.appApi], [200, 3]);
  for (const app of [null, '2', '4']) {
    let r = await send('POST', '/api/account/create', { body: newUser(), key: KEY, app });
    assert.deepEqual([r.status, r.body.code], [409, 'UPDATE_APP'], 'create, app ' + app);
    r = await send('GET', '/api/sync/pull?since=0', { token: a.token, app });
    assert.deepEqual([r.status, r.body.code], [409, 'UPDATE_APP'], 'pull');
    r = await send('POST', '/api/sync/push', { token: a.token, app, body: { records: [{ rid: rnd(32), t: Date.now(), dev: rnd(16), blob: rnd(64) }] } });
    assert.deepEqual([r.status, r.body.code], [409, 'UPDATE_APP'], 'push');
    r = await send('POST', '/api/account/login', { app, body: { username: a.username, authKey: a.authKey, deviceName: 'x' } });
    assert.deepEqual([r.status, r.body.code], [409, 'UPDATE_APP'], 'login');
    r = await send('GET', '/api/household', { token: a.token, app });
    assert.deepEqual([r.status, r.body.code], [409, 'UPDATE_APP'], 'household');
  }
  assert.equal((await row(a.accountId)).records, 0);
  assert.equal(await sessionsOf(a.accountId), 1, 'no login went through');
  for (const p of ['/api/account/recover/start', '/api/account/recovery', '/api/google/passphrase', '/api/passkey/prf', '/api/link/start', '/api/sync/convert', '/api/household/keys', '/api/household/grants', '/api/household/rotate'])
    assert.ok([404, 405].includes((await send('POST', p, { token: a.token, body: {} })).status), p + ' is gone');
});

test('salt lookup: fakes for unknown and former names (stable, right shape), the stored salt otherwise; one saltKey; 60/h', async () => {
  const lookup = (username, ip) => send('POST', '/api/account/salt', { body: { username }, ip });
  const u1 = await lookup('nobody-here'), u2 = await lookup(' NOBODY-here ');
  assert.equal(u1.status, 200);
  assert.deepEqual([u1.body.salt, u1.body.v], [u2.body.salt, 2], 'stable per (normalised) name');
  assert.deepEqual(Object.keys(u1.body).sort(), ['now', 'salt', 'v']);
  assert.match(u1.body.salt, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual((await lookup('nobody-else')).body.salt, u1.body.salt, 'per name');
  const keys = (await db.prepare('SELECT * FROM server_keys').all()).results;
  assert.equal(keys.length, 1);
  assert.equal(keys[0].name, 'fakeSalt');
  await lookup('another-one');
  assert.equal((await db.prepare('SELECT value FROM server_keys').first()).value, keys[0].value, 'created once');
  const expectFake = (name) => crypto.createHmac('sha256', Buffer.from(keys[0].value, 'base64url')).update(`daily-tracker/fake-salt/v1/pw/${name}`).digest('base64url');
  assert.equal(u1.body.salt, expectFake('nobody-here'));
  assert.ok(!JSON.stringify((await send('GET', '/api/health')).body).includes(keys[0].value), 'not in health');
  const a = await create();
  let r = await lookup(a.username.toUpperCase());
  assert.deepEqual(Object.keys(r.body).sort(), ['now', 'salt', 'v'], 'the same shape as a fake');
  assert.equal(r.body.salt, a.pwSalt);
  // A former name answers a fake like an unknown one.
  const b = await create();
  const formerName = b.username;
  assert.equal((await send('POST', '/api/account/username', { token: b.token, body: { username: b.username + 'x', authKey: b.authKey } })).status, 200);
  r = await lookup(formerName);
  assert.equal(r.body.salt, expectFake(formerName));
  assert.equal((await lookup('a b')).status, 400);
  const ip = freshIp();
  for (let i = 0; i < 60; i++) assert.equal((await lookup(i % 2 ? a.username : 'ghost' + i, ip)).status, 200);
  const l1 = await lookup(a.username, ip), l2 = await lookup('ghost-x', ip);
  assert.deepEqual([l1.status, l2.status], [429, 429]);
  assert.equal(l1.body.error, l2.body.error);
});

test('create: stored salt, kdf 2, already plain, no key columns; login answers; former names refused', async () => {
  const a = await create();
  const r1 = await row(a.accountId);
  assert.equal(r1.pw_kdf_salt, a.pwSalt);
  for (const c of ['rec_salt', 'rec_hash', 'wrapped_pw', 'wrapped_rec', 'wrapped_gp', 'kdf', 'epoch', 'plain_at']) assert.ok(!(c in r1), c + ' is gone (0013)');
  let r = await send('POST', '/api/account/create', { body: newUser({ pwSalt: undefined }), key: KEY });
  assert.equal(r.status, 400, 'pwSalt is required');
  r = await send('POST', '/api/account/create', { body: newUser({ authKey: 'short' }), key: KEY });
  assert.equal(r.status, 400);
  r = await login(a.username, a.authKey);
  assert.deepEqual([r.status, r.body.hasData, r.body.hasPassword, r.body.displayName], [200, false, true, null]);
  for (const k of ['wrappedPw', 'wrappedGp', 'wrappedPrf', 'keyPair', 'passphrase', 'kdf']) assert.ok(!(k in r.body), k + ' is gone');
  assert.equal((await setVia(r.body.token, null), (await row(a.accountId)).id), a.accountId);
  await pushOne(a.token);
  assert.equal((await login(a.username, a.authKey)).body.hasData, true);
  assert.equal((await login(a.username, rnd(32))).status, 401);
  // GET /api/account
  const info = (await send('GET', '/api/account', { token: a.token })).body;
  assert.equal(info.pwSalt, a.pwSalt);
  for (const k of ['keyPair', 'passphrase', 'kdf', 'recovery', 'prf']) assert.ok(!(k in info), k + ' is gone');
  // A former name of another account is taken; with an invite too.
  const b = await create();
  const former = b.username;
  assert.equal((await send('POST', '/api/account/username', { token: b.token, body: { username: former + '-new', authKey: b.authKey } })).status, 200);
  r = await send('POST', '/api/account/create', { body: newUser({ username: former }), key: KEY });
  assert.deepEqual([r.status, r.body.error], [409, 'Username is taken']);
  const inv = (await send('POST', '/api/invites', { key: KEY, body: {} })).body;
  const ir = await mf.dispatchFetch('https://push.local/api/account/create', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'X-App-Api': '3', 'CF-Connecting-IP': freshIp(), 'X-Invite-Code': inv.code }, body: JSON.stringify(newUser({ username: former })) });
  assert.equal(ir.status, 409);
  assert.equal((await send('POST', '/api/invites/check', { body: { code: inv.code } })).body.valid, true, 'the invite is not used up');
});

test('password change: the current password or a fresh strong sign-in; other sessions signed out; new salt', async () => {
  const a = await create();
  const other = (await login(a.username, a.authKey, 'iPad')).body.token;
  const change = (body, token = a.token) => send('POST', '/api/account/password', { token, body });
  let k2 = rnd(32), s2 = rnd(32);
  assert.equal((await change({ newAuthKey: k2 })).status, 400, 'pwSalt required');
  // A fresh session from creating the account counts.
  let r = await change({ newAuthKey: k2, pwSalt: s2 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(await sessionsOf(a.accountId), 1, 'the iPad is signed out');
  assert.equal((await send('GET', '/api/sync/pull?since=0', { token: other })).status, 401);
  assert.equal((await login(a.username, a.authKey)).status, 401, 'the old password no longer works');
  assert.equal((await send('POST', '/api/account/salt', { body: { username: a.username } })).body.salt, s2);
  // An old session needs the password, and a wrong one is refused.
  await age(a.accountId);
  r = await change({ newAuthKey: rnd(32), pwSalt: rnd(32) });
  assert.equal(r.status, 403);
  assert.equal((await change({ newAuthKey: rnd(32), pwSalt: rnd(32), authKey: rnd(32) })).status, 403, 'wrong password');
  const k3 = rnd(32);
  assert.equal((await change({ newAuthKey: k3, pwSalt: rnd(32), authKey: k2 })).status, 200);
  assert.equal((await login(a.username, k3)).status, 200);
  // A fresh session from a Google sign-in is not proof on an account with a password.
  const g = (await login(a.username, k3)).body.token;
  await setVia(g, 'google');
  assert.equal((await change({ newAuthKey: rnd(32), pwSalt: rnd(32) }, g)).status, 403);
  // A fresh passkey sign-in is.
  await setVia(g, 'passkey');
  assert.equal((await change({ newAuthKey: rnd(32), pwSalt: rnd(32) }, g)).status, 200);
});

test('rename: password proof, taken names incl. former ones, own former name, 3/day; salts, sessions and pull follow', async () => {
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
  assert.equal((await login('alex.new', a.authKey)).status, 200);
  assert.equal((await send('POST', '/api/account/salt', { body: { username: 'alex.new' } })).body.salt, a.pwSalt, 'no salt depends on the name');
  const pull = await send('GET', '/api/sync/pull?since=0', { token: other });
  assert.deepEqual([pull.status, pull.body.username], [200, 'alex.new'], 'other devices keep their sessions and get the name');
  assert.deepEqual([(await rn(first, b.authKey, b.token)).status], [409]);
  r = await rn(first);
  assert.equal(r.status, 200, 'own former name');
  const hist = (await db.prepare('SELECT username FROM username_history WHERE account_id = ?1 ORDER BY username').bind(a.accountId).all()).results.map((x) => x.username);
  assert.deepEqual(hist, ['alex.new']);
  assert.equal((await rn(first)).status, 200);
  assert.equal((await rn('third-name')).status, 200);
  r = await rn('fourth-name');
  assert.equal(r.status, 429);
  assert.equal((await row(a.accountId)).username, 'third-name');
  // QA 6: the name check is an existence check: 10 attempts per day, "taken" answers included.
  const d = await create();
  for (let i = 0; i < 10; i++) assert.equal((await rn(b.username, d.authKey, d.token)).status, 409, 'taken');
  r = await rn('free-name-qa6', d.authKey, d.token);
  assert.equal(r.status, 429, 'the 11th attempt, even for a free name');
  assert.equal((await row(d.accountId)).username, d.username);
});

test('passkey removal: proof needed, never the last way in', async () => {
  const a = await create();
  const p1 = await addPasskey(a.accountId);
  const del = (id, body = {}, token = a.token) => send('DELETE', '/api/passkey/' + id, { token, body });
  // Fresh from create: allowed, the password is still a way in.
  assert.equal((await del(p1)).status, 200);
  const p2 = await addPasskey(a.accountId);
  await age(a.accountId);
  assert.equal((await del(p2)).status, 403, 'an old session needs the password');
  assert.equal((await del(p2, { authKey: rnd(32) })).status, 403);
  assert.equal((await del(p2, { authKey: a.authKey })).status, 200);
  assert.equal((await del(rnd(32), { authKey: a.authKey })).status, 404);
  // A passkey-only account (no password, no Google) keeps its last passkey.
  const c = await create();
  await db.prepare("UPDATE accounts SET auth_hash = '' WHERE id = ?1").bind(c.accountId).run();
  const q1 = await addPasskey(c.accountId), q2 = await addPasskey(c.accountId);
  await setVia(c.token, 'passkey');
  assert.equal((await del(q1, {}, c.token)).status, 200);
  const last = await del(q2, {}, c.token);
  assert.deepEqual([last.status, last.body.code], [409, 'LAST_SIGNIN']);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM passkeys WHERE account_id = ?1').bind(c.accountId).first()).n, 1);
});

test('account delete frees former names; the friend delete too', async () => {
  const inv = (await send('POST', '/api/invites', { key: KEY, body: {} })).body;
  const fr = await mf.dispatchFetch('https://push.local/api/account/create', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'X-App-Api': '3', 'CF-Connecting-IP': freshIp(), 'X-Invite-Code': inv.code }, body: JSON.stringify(newUser()) });
  const f = await fr.json();
  const a = await create();
  const former = a.username;
  await send('POST', '/api/account/username', { token: a.token, body: { username: former + '-b', authKey: a.authKey } });
  assert.equal((await send('DELETE', '/api/account', { token: a.token, body: { authKey: rnd(32) } })).status, 403);
  assert.equal((await send('DELETE', '/api/account', { token: a.token, body: { authKey: a.authKey } })).status, 200);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM username_history WHERE account_id = ?1').bind(a.accountId).first()).n, 0);
  assert.equal((await send('POST', '/api/account/create', { body: newUser({ username: former }), key: KEY })).status, 201, 'the former name is free again');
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

test('QA 4: a push whose session ends meanwhile (a restart) writes nothing and gets 401', async () => {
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
});

