// Friends (backlog #46) in Miniflare: owner-only list and detail, delete (all rows, the owner's own account refused),
// the tombstone (410 ACCOUNT_REMOVED on the removed friend's next request) and that other accounts are untouched.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';

const ORIGIN = 'https://app.example.org';
const KEY = 'test-register-key-0123456789';
const SCHEMA = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
let mf, db, ipN = 0;
const freshIp = () => `40.${(ipN >> 8) & 255}.${ipN & 255}.${(ipN++ % 250) + 1}`;
before(async () => {
  mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    scriptPath: new URL('../src/index.js', import.meta.url).pathname, compatibilityDate: '2026-07-01', d1Databases: ['DB'],
    bindings: { ALLOWED_ORIGINS: ORIGIN, REGISTER_KEY: KEY, MAX_ACCOUNTS: '100', MAX_DEVICES: '100' },
  });
  db = await mf.getD1Database('DB');
  for (const s of SCHEMA) await db.prepare(s).run();
});
after(async () => { await mf?.dispose(); });

const rnd = (n) => crypto.randomBytes(n).toString('base64url');
async function send(method, path, { body, key, invite, token, ip = freshIp() } = {}) {
  const r = await mf.dispatchFetch('https://push.local' + path, {
    method,
    headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'X-App-Api': '3', 'CF-Connecting-IP': ip, ...(key ? { 'X-Register-Key': key } : {}), ...(invite ? { 'X-Invite-Code': invite } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}
let n = 0;
const newUser = () => ({ username: `pal${++n}`, authKey: rnd(32), recAuth: rnd(32), wrappedPw: rnd(60), wrappedRec: rnd(60), pwSalt: rnd(32), recSalt: rnd(32), keyAuth: rnd(32), deviceName: 'iPhone' });
async function makeFriend() {
  const inv = (await send('POST', '/api/invites', { key: KEY, body: { name: 'Sam' } })).body;
  const u = newUser();
  const r = await send('POST', '/api/account/create', { body: u, invite: inv.code });
  assert.equal(r.status, 201);
  return { ...r.body, user: u };
}
const owner = async () => { const u = newUser(); const r = await send('POST', '/api/account/create', { body: u, key: KEY }); assert.equal(r.status, 201); return r.body; };

test('friends list and detail are owner-only and show only invited accounts', async () => {
  const me = await owner();
  const f = await makeFriend();
  assert.equal((await send('GET', '/api/invites/friends')).status, 403);
  assert.equal((await send('GET', '/api/invites/friends', { key: 'nope' })).status, 403);
  assert.equal((await send('GET', '/api/invites/friends', { token: f.token })).status, 403, 'a friend\'s own session is not owner access');
  const l = await send('GET', '/api/invites/friends', { key: KEY });
  assert.equal(l.status, 200);
  assert.ok(l.body.friends.some((x) => x.id === f.accountId && x.username === f.username));
  assert.ok(!l.body.friends.some((x) => x.id === me.accountId), 'the owner\'s own account is not a friend');
  const row = l.body.friends.find((x) => x.id === f.accountId);
  assert.equal(row.inactive, false);
  assert.equal(row.kdf, 2, '1.8.0: Security update done (a new account is made switched)');
  assert.ok(!JSON.stringify(row).includes('hash') && !JSON.stringify(row).includes('wrapped'));
  // 60 days without a sync: inactive
  await db.prepare('UPDATE accounts SET updated_at = ?2 WHERE id = ?1').bind(f.accountId, l.body.now - 61 * 86400000).run();
  const l2 = await send('GET', '/api/invites/friends', { key: KEY });
  assert.equal(l2.body.friends.find((x) => x.id === f.accountId).inactive, true);
  assert.equal(l2.body.friends.find((x) => x.id === f.accountId).daysSinceSync, 61);
  // detail counts
  await db.prepare('INSERT INTO files (account_id, fid, upload, size, chunks, created_at) VALUES (?1, ?2, ?3, 1000, 1, 1)').bind(f.accountId, rnd(32), rnd(16)).run();
  await db.prepare('INSERT INTO devices (id, token_hash, endpoint, p256dh, auth, tz, created_at, updated_at, last_seen, account_id) VALUES (?1, \'h\', \'e\', \'p\', \'a\', \'UTC\', 1, 1, 1, ?2)').bind('dev' + rnd(12), f.accountId).run();
  const dev = (await db.prepare('SELECT id FROM devices WHERE account_id = ?1').bind(f.accountId).first()).id;
  await db.prepare('INSERT INTO rules (device_id, rule_id, def) VALUES (?1, \'r1\', \'{}\'), (?1, \'r2\', \'{}\')').bind(dev).run();
  const d = await send('GET', `/api/invites/friends/${f.accountId}`, { key: KEY });
  assert.equal(d.status, 200);
  assert.equal(d.body.friend.photos, 1); assert.equal(d.body.friend.photoBytes, 1000);
  assert.equal(d.body.friend.pushDevices, 1); assert.equal(d.body.friend.reminderRules, 2);
  assert.equal(d.body.friend.signIns, 1);
  assert.equal((await send('GET', `/api/invites/friends/${f.accountId}`)).status, 403);
});

test('delete: the owner\'s own account is refused; unknown id 404; needs the register key', async () => {
  const me = await owner();
  assert.equal((await send('DELETE', `/api/invites/friends/${me.accountId}`, { key: KEY })).status, 403);
  assert.ok(await db.prepare('SELECT 1 FROM accounts WHERE id = ?1').bind(me.accountId).first(), 'still there');
  assert.equal((await send('DELETE', `/api/invites/friends/${rnd(16)}`, { key: KEY })).status, 404);
  const f = await makeFriend();
  assert.equal((await send('DELETE', `/api/invites/friends/${f.accountId}`)).status, 403);
  assert.equal((await send('DELETE', `/api/invites/friends/${f.accountId}`, { token: f.token })).status, 403);
  assert.ok(await db.prepare('SELECT 1 FROM accounts WHERE id = ?1').bind(f.accountId).first());
});

test('delete removes every row of the friend, keeps the invite as history and leaves others alone', async () => {
  const f = await makeFriend(), other = await makeFriend();
  const aid = f.accountId;
  await db.prepare('INSERT INTO records (account_id, rid, seq, t, dev, blob) VALUES (?1, \'a\', 1, 1, \'d\', \'x\'), (?2, \'a\', 1, 1, \'d\', \'x\')').bind(aid, other.accountId).run();
  await db.prepare('INSERT INTO files (account_id, fid, upload, size, chunks, created_at) VALUES (?1, \'f\', \'u\', 5, 1, 1)').bind(aid).run();
  await db.prepare('INSERT INTO file_chunks (account_id, upload, n, data) VALUES (?1, \'u\', 0, \'zz\')').bind(aid).run();
  await db.prepare('INSERT INTO file_uploads (account_id, upload, fid, size, chunks, created_at) VALUES (?1, \'u2\', \'f2\', 5, 1, 1)').bind(aid).run();
  await db.prepare('INSERT INTO passkeys (id, account_id, alg, jwk, name, created_at) VALUES (?1, ?2, -7, \'{}\', \'k\', 1)').bind('pk' + rnd(8), aid).run();
  await db.prepare('INSERT INTO devices (id, token_hash, endpoint, p256dh, auth, tz, created_at, updated_at, last_seen, account_id) VALUES (\'devA\', \'h\', \'e\', \'p\', \'a\', \'UTC\', 1, 1, 1, ?1)').bind(aid).run();
  await db.prepare('INSERT INTO rules (device_id, rule_id, def) VALUES (\'devA\', \'r\', \'{}\')').run();
  await db.prepare('INSERT INTO fired (device_id, rule_id, date, at) VALUES (\'devA\', \'r\', \'2026-01-01\', 1)').run();
  await db.prepare('INSERT INTO username_history (username, account_id, retired_at) VALUES (?1, ?2, 1)').bind('old-' + f.username, aid).run();
  await db.prepare("INSERT INTO links (id, account_id, commitment, secret_hash, device_name, state, created_at, expires_at) VALUES (?1, ?2, 'c', 's', 'd', 'pending', 1, 9999999999999)").bind(rnd(16), aid).run();
  const r = await send('DELETE', `/api/invites/friends/${aid}`, { key: KEY });
  assert.equal(r.status, 200);
  for (const t of ['records', 'files', 'file_chunks', 'file_uploads', 'passkeys', 'sessions', 'devices', 'username_history', 'links']) {
    assert.equal((await db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE account_id = ?1`).bind(aid).first()).n, 0, t);
  }
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM rules WHERE device_id = \'devA\'').first()).n, 0);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM fired WHERE device_id = \'devA\'').first()).n, 0);
  assert.equal(await db.prepare('SELECT 1 FROM accounts WHERE id = ?1').bind(aid).first(), null);
  const inv = await db.prepare('SELECT used_at, account_id FROM invites WHERE account_id = ?1').bind(aid).first();
  assert.ok(inv && inv.used_at, 'the used invite stays as history');
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1').bind(other.accountId).first()).n, 1, 'another friend is untouched');
  assert.equal((await send('GET', '/api/account', { token: other.token })).status, 200);
  assert.equal((await send('DELETE', `/api/invites/friends/${aid}`, { key: KEY })).status, 404, 'second delete: gone');
});

test('the removed friend gets 410 ACCOUNT_REMOVED; sign-in errors stay the same for unknown user and wrong password', async () => {
  const f = await makeFriend();
  const keep = await makeFriend();
  assert.equal((await send('DELETE', `/api/invites/friends/${f.accountId}`, { key: KEY })).status, 200);
  for (const path of ['/api/account', '/api/sync/pull?since=0']) {
    const r = await send('GET', path, { token: f.token });
    assert.equal(r.status, 410, path);
    assert.equal(r.body.code, 'ACCOUNT_REMOVED');
  }
  // a random (never issued) token stays a plain 401
  const u = await send('GET', '/api/account', { token: rnd(32) });
  assert.equal(u.status, 401); assert.notEqual(u.body.code, 'ACCOUNT_REMOVED');
  // the tombstone holds only hashes of tokens
  const t = (await db.prepare('SELECT * FROM removed_sessions').all()).results;
  assert.ok(t.length >= 1 && t.every((x) => /^[0-9a-f]{64}$/.test(x.token_hash)));
  assert.ok(!JSON.stringify(t).includes(f.token));
  // login: removed user (unknown now) and wrong password on an existing user give the same answer
  const gone = await send('POST', '/api/account/login', { body: { username: f.username, authKey: f.user.authKey, deviceName: 'x' } });
  const wrong = await send('POST', '/api/account/login', { body: { username: keep.username, authKey: rnd(32), deviceName: 'x' } });
  assert.equal(gone.status, 401); assert.equal(wrong.status, 401);
  assert.equal(gone.body.error, wrong.body.error);
  // the username is free again
  assert.equal((await send('POST', '/api/account/create', { body: { ...f.user }, key: KEY })).status, 201);
});

test('a push after the delete inserts nothing; the invite keeps the friend\'s name', async () => {
  const f = await makeFriend();
  const rec = { rid: rnd(32), t: 5, dev: 'd', blob: 'x' };
  assert.equal((await send('POST', '/api/sync/push', { token: f.token, body: { records: [rec] } })).status < 500, true);
  assert.equal((await send('DELETE', `/api/invites/friends/${f.accountId}`, { key: KEY })).status, 200);
  const before = (await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1').bind(f.accountId).first()).n;
  await send('POST', '/api/sync/push', { token: f.token, body: { records: [rec] } });
  const reg = await send('POST', '/api/register', { token: f.token, body: { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: 'B' + 'A'.repeat(86), auth: 'A'.repeat(22) } } } });
  assert.equal(before, 0);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1').bind(f.accountId).first()).n, 0, 'nothing re-created');
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM devices WHERE account_id = ?1').bind(f.accountId).first()).n, 0, 'no device row for the deleted account');
  assert.ok(reg.status === 401 || reg.status === 410);
  const l = await send('GET', '/api/invites', { key: KEY });
  const inv = l.body.invites.find((x) => x.username === f.username);
  assert.ok(inv && inv.accountDeleted === true && inv.status === 'used', 'the list says who used it and that the account is deleted');
});

test('without migration 0004 the removed-friend lookup falls back to a plain 401', async () => {
  await db.prepare('DROP TABLE removed_sessions').run();
  const r = await send('GET', '/api/account', { token: rnd(32) });
  assert.equal(r.status, 401);
  await db.prepare('CREATE TABLE removed_sessions (token_hash TEXT PRIMARY KEY, removed_at INTEGER NOT NULL)').run();
});

test('0011: deletes every stored photo and gives its size back to the account', async () => {
  const a = await makeFriend(), b = await makeFriend();
  await db.prepare('UPDATE accounts SET bytes = 5000 WHERE id = ?1').bind(a.accountId).run();
  await db.prepare('UPDATE accounts SET bytes = 300 WHERE id = ?1').bind(b.accountId).run();
  await db.prepare('INSERT INTO files (account_id, fid, upload, size, chunks, created_at) VALUES (?1, ?2, \'u1\', 1200, 1, 1), (?1, ?3, \'u2\', 800, 1, 1)').bind(a.accountId, rnd(32), rnd(32)).run();
  await db.prepare('INSERT INTO file_chunks (account_id, upload, n, data) VALUES (?1, \'u1\', 0, \'zz\')').bind(a.accountId).run();
  await db.prepare('INSERT INTO file_uploads (account_id, upload, fid, size, chunks, created_at) VALUES (?1, \'u3\', \'f3\', 5, 1, 1)').bind(a.accountId).run();
  const sql = readFileSync(new URL('../migrations/0011_drop_photos.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
  for (let i = 0; i < 2; i++) for (const s of sql) await db.prepare(s).run(); // safe to run twice
  for (const t of ['files', 'file_chunks', 'file_uploads']) assert.equal((await db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first()).n, 0, t);
  assert.equal((await db.prepare('SELECT bytes FROM accounts WHERE id = ?1').bind(a.accountId).first()).bytes, 3000);
  assert.equal((await db.prepare('SELECT bytes FROM accounts WHERE id = ?1').bind(b.accountId).first()).bytes, 300, 'an account with no photos is unchanged');
});
