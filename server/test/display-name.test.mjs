// Display name (backlog #150, server 1.10.0): set / clear / validation, returned next to username everywhere, never
// used for sign-in, health advertises it, household members and Friends carry it, migration 0008 on an old database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';

const ORIGIN = 'https://app.example.org';
const REGISTER_KEY = 'test-register-key-0123456789';
const split = (sql) => sql.replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
const SCHEMA = split(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
let mf, db, ipN = 0, userN = 0;
const freshIp = () => `41.${(ipN >> 8) & 255}.${ipN & 255}.${(ipN++ % 250) + 1}`;
before(async () => {
  mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    scriptPath: new URL('../src/index.js', import.meta.url).pathname, compatibilityDate: '2026-07-01',
    d1Databases: ['DB'], bindings: { ALLOWED_ORIGINS: ORIGIN, REGISTER_KEY, MAX_ACCOUNTS: '200', MAX_HOUSEHOLDS: '100' },
  });
  db = await mf.getD1Database('DB');
  for (const s of SCHEMA) await db.prepare(s).run();
});
after(async () => { await mf?.dispose(); });

const rnd = (n) => crypto.randomBytes(n).toString('base64url');
async function call(method, path, { body, token, headers = {} } = {}) {
  const r = await mf.dispatchFetch('https://push.local' + path, {
    method, headers: { Origin: ORIGIN, 'CF-Connecting-IP': freshIp(), 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}
async function account(extra = {}) {
  const u = { username: `dn${++userN}`, authKey: rnd(32), wrappedPw: rnd(60), pwSalt: rnd(32), keyAuth: rnd(32), deviceName: 'iPhone' };
  const r = await call('POST', '/api/account/create', { body: u, headers: { 'X-Register-Key': REGISTER_KEY, ...extra } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { ...u, id: r.body.accountId, token: r.body.token, created: r.body };
}
const setName = (a, displayName) => call('POST', '/api/account/display-name', { token: a.token, body: { displayName } });

test('health advertises displayNameApi; create returns displayName null', async () => {
  assert.equal((await call('GET', '/api/health')).body.displayNameApi, 1);
  const a = await account();
  assert.equal(a.created.displayName, null);
});

test('set, trim + NFC, clear; shown in account info, pull and login; sign-in still uses the username', async () => {
  const a = await account();
  let r = await setName(a, '  MickMatus02  ');
  assert.equal(r.status, 200);
  assert.equal(r.body.displayName, 'MickMatus02');
  assert.equal((await call('GET', '/api/account', { token: a.token })).body.displayName, 'MickMatus02');
  assert.equal((await call('GET', '/api/sync/pull?since=0', { token: a.token })).body.displayName, 'MickMatus02');
  const login = await call('POST', '/api/account/login', { body: { username: a.username, authKey: a.authKey, deviceName: 'x' } });
  assert.equal(login.status, 200);
  assert.equal(login.body.displayName, 'MickMatus02');
  assert.equal(login.body.username, a.username);
  // The display name is not a login handle.
  assert.equal((await call('POST', '/api/account/login', { body: { username: 'mickmatus02', authKey: a.authKey, deviceName: 'x' } })).status, 401);
  // NFC: "e" + combining acute becomes one character.
  r = await setName(a, 'Café');
  assert.equal(r.body.displayName, 'Café');
  // Empty string and null clear it.
  assert.equal((await setName(a, '   ')).body.displayName, null);
  assert.equal((await call('GET', '/api/account', { token: a.token })).body.displayName, null);
  await setName(a, 'Again');
  assert.equal((await setName(a, null)).body.displayName, null);
  assert.equal((await db.prepare('SELECT display_name FROM accounts WHERE id = ?1').bind(a.id).first()).display_name, null);
});

test('validation: too long, control, bidi, zero-width, non-text; needs a session; not unique', async () => {
  const a = await account(), b = await account();
  assert.equal((await setName(a, 'x'.repeat(41))).status, 400);
  assert.equal((await setName(a, 'x'.repeat(40))).status, 200);
  assert.equal((await setName(a, 'a' + '\u{1F600}'.repeat(39))).status, 200); // 40 code points
  for (const bad of ['a\u0000b', 'a\nb', 'a\tb', 'a‮b', 'a​b', 'a⁦b', 'a b', 'a﻿b', 'a b', 'a\u3164b', '\u3164', 'a\u115Fb', 'a\u1160b', 'a\uFFA0b', 'a\u2800b', 'a\u034Fb', 'a\uFE0Fb', 'a\u{E0100}b', '\u{1F600}', '...', 'a' + '\u0301'.repeat(6)]) {
    assert.equal((await setName(a, bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await setName(a, 42)).status, 400);
  assert.equal((await call('POST', '/api/account/display-name', { body: { displayName: 'x' } })).status, 401);
  assert.equal((await setName(a, 'Sam')).status, 200);
  assert.equal((await setName(b, 'Sam')).status, 200); // not unique
  assert.equal((await call('GET', '/api/account', { token: a.token })).body.username, a.username);
});

test('Friends and invites lists carry displayName', async () => {
  const O = { 'X-Register-Key': REGISTER_KEY };
  const inv = await call('POST', '/api/invites', { headers: O, body: { name: 'Pat' } });
  assert.equal(inv.status, 201);
  const u = { username: `dn${++userN}`, authKey: rnd(32), wrappedPw: rnd(60), pwSalt: rnd(32), keyAuth: rnd(32), deviceName: 'iPhone' };
  const c = await call('POST', '/api/account/create', { body: u, headers: { 'X-Invite-Code': inv.body.code } });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  await setName({ token: c.body.token }, 'Pat P.');
  const fr = await call('GET', '/api/invites/friends', { headers: O });
  assert.equal(fr.body.friends.find((f) => f.username === u.username).displayName, 'Pat P.');
  const li = await call('GET', '/api/invites', { headers: O });
  assert.equal(li.body.invites.find((i) => i.username === u.username).displayName, 'Pat P.');
});

test('household members, accepted invites and the invite peek carry displayName', async () => {
  const pub = () => Buffer.concat([Buffer.from([4]), crypto.randomBytes(64)]).toString('base64url');
  const owner = await account(), m = await account();
  for (const a of [owner, m]) a.pub = pub();
  for (const a of [owner, m]) assert.equal((await call('POST', '/api/household/keys', { token: a.token, body: { pub: a.pub, wrappedPriv: rnd(150), keyAuth: a.keyAuth } })).status, 200);
  await setName(owner, 'Owner Olive'); await setName(m, 'Member Max');
  const hid = rnd(16);
  const cr = await call('POST', '/api/household', { token: owner.token, body: { keyAuth: owner.keyAuth, id: hid, grants: [{ keyring: `hk:${hid}`, epoch: 0, grantee: owner.id, wrapped: rnd(157) }, { keyring: `ok:${hid}`, epoch: 0, grantee: owner.id, wrapped: rnd(157) }] } });
  assert.equal(cr.status, 201, JSON.stringify(cr.body));
  const token = crypto.randomBytes(32);
  const tokenHash = crypto.createHash('sha256').update(token).digest('base64url');
  const iv = await call('POST', '/api/household/invites', { token: owner.token, body: { keyAuth: owner.keyAuth, role: 'member', name: 'Max', tokenHash } });
  assert.equal(iv.status, 201, JSON.stringify(iv.body));
  const peek = await call('POST', `/api/household/invites/${iv.body.id}/peek`, { body: { token: token.toString('base64url') } });
  assert.equal(peek.body.inviter.displayName, 'Owner Olive');
  assert.equal(peek.body.inviter.username, owner.username);
  const acc = await call('POST', `/api/household/invites/${iv.body.id}/accept`, { token: m.token, body: { keyAuth: m.keyAuth, token: token.toString('base64url'), mac: rnd(32), grants: [{ keyring: m.id, epoch: 0, grantee: owner.id, wrapped: rnd(157) }] } });
  assert.equal(acc.status, 200, JSON.stringify(acc.body));
  let hh = (await call('GET', '/api/household', { token: owner.token })).body.household;
  assert.equal(hh.invites.find((i) => i.id === iv.body.id).displayName, 'Member Max');
  const c = await call('POST', `/api/household/invites/${iv.body.id}/confirm`, { token: owner.token, body: { keyAuth: owner.keyAuth, grants: [{ keyring: `hk:${hid}`, epoch: 0, grantee: m.id, wrapped: rnd(157) }] } });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  hh = (await call('GET', '/api/household', { token: m.token })).body.household;
  const row = hh.members.find((x) => x.accountId === owner.id);
  assert.equal(row.displayName, 'Owner Olive');
  assert.equal(row.username, owner.username);
  assert.equal(hh.members.find((x) => x.accountId === m.id).displayName, 'Member Max');
});

test('migration 0008 adds the nullable column to a 0007 database', async () => {
  const mig = split(readFileSync(new URL('../migrations/0008_display_name.sql', import.meta.url), 'utf8'));
  assert.equal(mig.length, 1);
  const noCol = SCHEMA.map((s) => s.replace(/,\s*display_name TEXT\s*\)/, '\n)'));
  assert.notEqual(noCol.join(), SCHEMA.join());
  const m2 = new Miniflare({ modules: true, script: 'export default { fetch(){ return new Response("") } }', compatibilityDate: '2026-07-01', d1Databases: ['D'] });
  try {
    const d = await m2.getD1Database('D');
    for (const s of noCol) await d.prepare(s).run();
    await d.prepare("INSERT INTO accounts (id, username, auth_hash, wrapped_pw, created_at, updated_at) VALUES ('a','u1','','',1,1)").run().catch(() => {});
    for (const s of mig) await d.prepare(s).run();
    await d.prepare("UPDATE accounts SET display_name = 'X' WHERE 1=0").run();
    const cols = (await d.prepare('PRAGMA table_info(accounts)').all()).results.map((c) => c.name);
    assert.ok(cols.includes('display_name'));
  } finally { await m2.dispose(); }
});

test('spaces collapse; combining marks up to 4; rate limit per account', async () => {
  const a = await account();
  assert.equal((await setName(a, '  Mick    Matus  ')).body.displayName, 'Mick Matus');
  assert.equal((await setName(a, 'a' + '\u0301'.repeat(5))).status, 200);
  let last;
  for (let i = 0; i < 40; i++) { last = await setName(a, 'N' + i); if (last.status === 429) break; }
  assert.equal(last.status, 429);
});
