// Households (SYNC.md › Households, server 1.9.0) end to end in Miniflare: key pairs, create, invites (peek / accept /
// decline / revoke / confirm / reject, sign-up by link), the authorisation matrix of spaces, writer, quotas and seq of
// the target account, epochs (EPOCH, ROTATE_PENDING, UPDATE_APP), rotations with exact grant sets, every row of the
// rotation table, LAST_OWNER (also two owners at once), compaction (replaces), grant repair, account and friend delete
// cascades, files in another account's space, migration 0007 on a 0006 database, rate limits.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';

const ORIGIN = 'https://app.example.org';
const REGISTER_KEY = 'test-register-key-0123456789';
const split = (sql) => sql.replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
const SCHEMA = split(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
const OLD_SCHEMA = split(readFileSync(new URL('./schema-0006.sql', import.meta.url), 'utf8'));
const MIG7 = split(readFileSync(new URL('../migrations/0007_household.sql', import.meta.url), 'utf8'));
let mf, db, old;
let ipN = 0;
const freshIp = () => `40.${(ipN >> 8) & 255}.${ipN & 255}.${(ipN++ % 250) + 1}`;

before(async () => {
  mf = new Miniflare({
    modules: true,
    modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    scriptPath: new URL('../src/index.js', import.meta.url).pathname,
    compatibilityDate: '2026-07-01',
    d1Databases: ['DB', 'OLD'],
    bindings: { ALLOWED_ORIGINS: ORIGIN, REGISTER_KEY, MAX_ACCOUNTS: '200', MAX_HOUSEHOLDS: '100' },
  });
  db = await mf.getD1Database('DB');
  old = await mf.getD1Database('OLD');
  for (const s of SCHEMA) await db.prepare(s).run();
  for (const s of SCHEMA) await db.prepare(s).run(); // safe to re-run
});
after(async () => { await mf?.dispose(); });

const b64u = (b) => Buffer.from(b).toString('base64url');
const rnd = (n) => b64u(crypto.randomBytes(n));
const pub = () => b64u(Buffer.concat([Buffer.from([4]), crypto.randomBytes(64)]));
const wrapped = () => rnd(157);
const rid = () => rnd(32);
const dev = rnd(16);
const blob = (n = 60) => rnd(n);

/** keyAuth per session token: household changes carry it (H1), unless a test passes `bare: true`. */
const keyAuthOf = new Map();
const needsKeyAuth = (method, path) => method === 'POST' && /^\/api\/household(\/(invites|invites\/[^/]+\/(accept|confirm)|members\/[^/]+\/role|leave|rotate|grants))?$/.test(path);
async function call(method, path, { body, token, headers = {}, ip, bare = false } = {}) {
  if (!bare && token && body && typeof body === 'object' && !('keyAuth' in body) && keyAuthOf.has(token)
    && (needsKeyAuth(method, path) || (method === 'DELETE' && /^\/api\/household\/members\//.test(path)))) body = { ...body, keyAuth: keyAuthOf.get(token) };
  const r = await mf.dispatchFetch('https://push.local' + path, {
    method,
    headers: { Origin: ORIGIN, 'CF-Connecting-IP': ip || freshIp(), 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}
let userN = 0;
/** A kdf 2 account (register key), optionally with its key pair. */
async function account({ key = true, headers = { 'X-Register-Key': REGISTER_KEY } } = {}) {
  const u = { username: `hh${++userN}`, authKey: rnd(32), wrappedPw: rnd(60), pwSalt: rnd(32), keyAuth: rnd(32), deviceName: 'iPhone' };
  const r = await call('POST', '/api/account/create', { body: u, headers });
  if (r.status !== 201) return { status: r.status, body: r.body };
  const a = { ...u, id: r.body.accountId, token: r.body.token, invited: r.body.invited, pub: pub() };
  keyAuthOf.set(a.token, a.keyAuth);
  if (key) assert.equal((await call('POST', '/api/household/keys', { token: a.token, body: { pub: a.pub, wrappedPriv: rnd(150), keyAuth: a.keyAuth } })).status, 200);
  return a;
}
const hhOf = async (a) => (await call('GET', '/api/household', { token: a.token })).body.household;
/** A new household with `a` as its owner. */
async function createHousehold(a) {
  const id = rnd(16);
  const r = await call('POST', '/api/household', { token: a.token, body: { id, grants: [{ keyring: `hk:${id}`, epoch: 0, grantee: a.id, wrapped: wrapped() }, { keyring: `ok:${id}`, epoch: 0, grantee: a.id, wrapped: wrapped() }] } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.household;
}
/** Invite + accept + confirm: `p` joins `owner`'s household as `role`. */
async function join(owner, p, role = 'member') {
  const token = crypto.randomBytes(32);
  const tokenHash = b64u(crypto.createHash('sha256').update(token).digest());
  const iv = await call('POST', '/api/household/invites', { token: owner.token, body: { role, name: 'Sam', tokenHash } });
  assert.equal(iv.status, 201, JSON.stringify(iv.body));
  const epochs = await epochsOf(p.id);
  const acc = await call('POST', `/api/household/invites/${iv.body.id}/accept`, { token: p.token, body: { token: b64u(token), mac: rnd(32), grants: epochs.map((e) => ({ keyring: p.id, epoch: e, grantee: owner.id, wrapped: wrapped() })) } });
  assert.equal(acc.status, 200, JSON.stringify(acc.body));
  const hh = await hhOf(owner);
  const ring = (k) => hh.keyrings.find((x) => x.id === k).epoch;
  const grants = [{ keyring: `hk:${hh.id}`, epoch: ring(`hk:${hh.id}`), grantee: p.id, wrapped: wrapped() }];
  if (role === 'owner') grants.push({ keyring: `ok:${hh.id}`, epoch: ring(`ok:${hh.id}`), grantee: p.id, wrapped: wrapped() });
  const c = await call('POST', `/api/household/invites/${iv.body.id}/confirm`, { token: owner.token, body: { grants } });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  return iv.body.id;
}
const epochsOf = async (aid) => {
  const a = await db.prepare('SELECT epoch FROM accounts WHERE id = ?1').bind(aid).first();
  const s = new Set([a.epoch]);
  for (const r of (await db.prepare('SELECT DISTINCT epoch FROM key_grants WHERE keyring = ?1').bind(aid).all()).results) s.add(r.epoch);
  for (const r of (await db.prepare('SELECT DISTINCT epoch FROM records WHERE account_id = ?1').bind(aid).all()).results) s.add(r.epoch);
  return [...s].sort();
};
const push = (a, records, { space, epoch = 0, noEpoch = false } = {}) => call('POST', `/api/sync/push${space ? '?space=' + space : ''}`, { token: a.token, body: { ...(noEpoch ? {} : { epoch }), records } });
const pull = (a, { space, epochs = true, since = 0 } = {}) => call('GET', `/api/sync/pull?since=${since}${space ? '&space=' + space : ''}${epochs ? '&epochs=1' : ''}`, { token: a.token });
const rec = (o = {}) => ({ rid: rid(), t: Date.now() - 1000, dev, blob: blob(), ...o });
const accRow = (id) => db.prepare('SELECT * FROM accounts WHERE id = ?1').bind(id).first();
/** Rotate keyring k from its current epoch, granted to `to`. */
async function rotate(a, k, to, from = null) {
  if (from === null) from = (await hhOf(a))?.keyrings.find((x) => x.id === k)?.epoch ?? (await accRow(k)).epoch;
  return call('POST', '/api/household/rotate', { token: a.token, body: { keyring: k, fromEpoch: from, grants: to.map((g) => ({ grantee: g, wrapped: wrapped() })) } });
}
const curEpoch = async (a, k) => (await hhOf(a)).keyrings.find((x) => x.id === k).epoch;

test('health and account: householdApi, keyPair, household', async () => {
  const h = await call('GET', '/api/health');
  assert.equal(h.body.householdApi, 1);
  const a = await account({ key: false });
  let g = await call('GET', '/api/account', { token: a.token });
  assert.equal(g.body.keyPair, false);
  assert.equal(g.body.household, null);
  assert.equal((await call('GET', '/api/household/keys/me', { token: a.token })).status, 404);
  assert.deepEqual((await hhOf(a)), null);
});

test('keys: insert once, keyAuth checked, kdf 1 refused, formats strict', async () => {
  const a = await account({ key: false });
  const p = pub(), wp = rnd(150);
  assert.equal((await call('POST', '/api/household/keys', { token: a.token, body: { pub: p, wrappedPriv: wp, keyAuth: rnd(32) } })).status, 403, 'wrong keyAuth');
  assert.equal((await call('POST', '/api/household/keys', { token: a.token, body: { pub: rnd(65), wrappedPriv: wp, keyAuth: a.keyAuth } })).status, 400, 'pub must start 0x04');
  assert.equal((await call('POST', '/api/household/keys', { token: a.token, body: { pub: p, wrappedPriv: rnd(400), keyAuth: a.keyAuth } })).status, 400, 'wrappedPriv ≤ 400 chars');
  assert.equal((await call('POST', '/api/household/keys', { token: a.token, body: { pub: p, wrappedPriv: wp, keyAuth: a.keyAuth } })).status, 200);
  const again = await call('POST', '/api/household/keys', { token: a.token, body: { pub: pub(), wrappedPriv: wp, keyAuth: a.keyAuth } });
  assert.equal(again.status, 409); assert.equal(again.body.code, 'KEY_EXISTS');
  const me = await call('GET', '/api/household/keys/me', { token: a.token });
  assert.deepEqual([me.body.pub, me.body.wrappedPriv], [p, wp], 'immutable: the first one stays');
  assert.equal((await call('GET', '/api/account', { token: a.token })).body.keyPair, true);
  const b = await account({ key: false });
  await db.prepare('UPDATE accounts SET kdf = 1 WHERE id = ?1').bind(b.id).run();
  const k1 = await call('POST', '/api/household/keys', { token: b.token, body: { pub: p, wrappedPriv: wp, keyAuth: b.keyAuth } });
  assert.equal(k1.status, 409); assert.equal(k1.body.code, 'SECURITY_UPDATE_FIRST');
});

test('create: key pair needed, self-grants of both keys, one household per account, three spaces', async () => {
  const n = await account({ key: false });
  const id = rnd(16);
  const body = { id, grants: [{ keyring: `hk:${id}`, epoch: 0, grantee: n.id, wrapped: wrapped() }, { keyring: `ok:${id}`, epoch: 0, grantee: n.id, wrapped: wrapped() }] };
  const r0 = await call('POST', '/api/household', { token: n.token, body });
  assert.equal(r0.status, 409); assert.equal(r0.body.code, 'NO_KEY_PAIR');
  const a = await account();
  const bad = await call('POST', '/api/household', { token: a.token, body: { id, grants: body.grants.slice(0, 1).map((g) => ({ ...g, grantee: a.id })) } });
  assert.equal(bad.status, 400); assert.equal(bad.body.code, 'GRANTS_INCOMPLETE');
  const hh = await createHousehold(a);
  assert.equal(hh.role, 'owner');
  assert.ok(hh.spaces.items && hh.spaces.done && hh.spaces.owners);
  assert.deepEqual(hh.members.map((m) => [m.accountId, m.role, m.pub]), [[a.id, 'owner', a.pub]]);
  assert.deepEqual(hh.keyrings.map((k) => k.id).sort(), [a.id, `hk:${hh.id}`, `ok:${hh.id}`].sort());
  assert.deepEqual(hh.missing, []);
  const again = await call('POST', '/api/household', { token: a.token, body: { id: rnd(16), grants: [] } });
  assert.equal(again.status, 400);
  const i2 = rnd(16);
  const r2 = await call('POST', '/api/household', { token: a.token, body: { id: i2, grants: [{ keyring: `hk:${i2}`, epoch: 0, grantee: a.id, wrapped: wrapped() }, { keyring: `ok:${i2}`, epoch: 0, grantee: a.id, wrapped: wrapped() }] } });
  assert.equal(r2.status, 409); assert.equal(r2.body.code, 'IN_HOUSEHOLD');
  assert.equal((await call('GET', '/api/account', { token: a.token })).body.household.role, 'owner');
  const g = await call('GET', '/api/household/grants', { token: a.token });
  assert.deepEqual(g.body.grants.map((x) => x.keyring).sort(), [`hk:${hh.id}`, `ok:${hh.id}`].sort());
});

test('invites: peek answers one 403 for every bad case; accept once; decline; revoke; owner-only; expiry', async () => {
  const o = await account();
  const hh = await createHousehold(o);
  const token = crypto.randomBytes(32), tokenHash = b64u(crypto.createHash('sha256').update(token).digest());
  const m0 = await account();
  assert.equal((await call('POST', '/api/household/invites', { token: m0.token, body: { role: 'member', name: 'X', tokenHash } })).status, 403, 'not an owner');
  assert.equal((await call('POST', '/api/household/invites', { token: o.token, body: { role: 'boss', name: 'X', tokenHash } })).status, 400);
  assert.equal((await call('POST', '/api/household/invites', { token: o.token, body: { role: 'member', name: 'a\u0001', tokenHash } })).status, 400);
  const iv = await call('POST', '/api/household/invites', { token: o.token, body: { role: 'member', name: 'Sam', tokenHash } });
  assert.equal(iv.status, 201);
  const id = iv.body.id;
  const peek = (t, i = id) => call('POST', `/api/household/invites/${i}/peek`, { body: { token: t } });
  const ok = await peek(b64u(token));
  assert.equal(ok.status, 200);
  assert.deepEqual([ok.body.role, ok.body.name, ok.body.inviter.accountId, ok.body.inviter.username, ok.body.inviter.pub], ['member', 'Sam', o.id, o.username, o.pub]);
  for (const [t, i] of [[rnd(32), id], [b64u(token), rnd(16)], ['short', id]]) {
    const r = await peek(t, i);
    assert.equal(r.status, 403); assert.equal(r.body.code, 'INVITE_INVALID');
  }
  // Accept: grants of every epoch of the account keyring to the inviter only.
  const p = await account(), q = await account();
  const bad = await call('POST', `/api/household/invites/${id}/accept`, { token: p.token, body: { token: b64u(token), mac: rnd(32), grants: [] } });
  assert.equal(bad.status, 400); assert.equal(bad.body.code, 'GRANTS_INCOMPLETE');
  const wrongTo = await call('POST', `/api/household/invites/${id}/accept`, { token: p.token, body: { token: b64u(token), mac: rnd(32), grants: [{ keyring: p.id, epoch: 0, grantee: q.id, wrapped: wrapped() }] } });
  assert.equal(wrongTo.status, 400);
  const acc = await call('POST', `/api/household/invites/${id}/accept`, { token: p.token, body: { token: b64u(token), mac: rnd(32), grants: [{ keyring: p.id, epoch: 0, grantee: o.id, wrapped: wrapped() }] } });
  assert.equal(acc.status, 200); assert.equal(acc.body.state, 'accepted');
  const twice = await call('POST', `/api/household/invites/${id}/accept`, { token: q.token, body: { token: b64u(token), mac: rnd(32), grants: [{ keyring: q.id, epoch: 0, grantee: o.id, wrapped: wrapped() }] } });
  assert.equal(twice.status, 403); assert.equal(twice.body.code, 'INVITE_INVALID');
  assert.equal((await peek(b64u(token))).status, 403, 'used');
  // The pending grant is not handed out before the confirm.
  assert.ok(!(await call('GET', '/api/household/grants', { token: o.token })).body.grants.some((g) => g.keyring === p.id));
  // The owner sees the acceptance with the person's pub and the MAC.
  const view = await hhOf(o);
  const inv = view.invites.find((x) => x.id === id);
  assert.deepEqual([inv.state, inv.accountId, inv.username, inv.pub], ['accepted', p.id, p.username, p.pub]);
  // Reject: the pending grant goes.
  assert.equal((await call('POST', `/api/household/invites/${id}/reject`, { token: o.token })).status, 200);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM key_grants WHERE keyring = ?1').bind(p.id).first()).n, 0);
  assert.equal((await call('POST', `/api/household/invites/${id}/confirm`, { token: o.token, body: { grants: [] } })).body.code, 'INVITE_STATE');
  // Decline, revoke, expiry.
  const mk = async () => { const t = crypto.randomBytes(32); const r = await call('POST', '/api/household/invites', { token: o.token, body: { role: 'member', name: '', tokenHash: b64u(crypto.createHash('sha256').update(t).digest()) } }); return { id: r.body.id, t: b64u(t) }; };
  const d = await mk();
  assert.equal((await call('POST', `/api/household/invites/${d.id}/decline`, { token: q.token, body: { token: d.t } })).status, 200);
  assert.equal((await peek(d.t, d.id)).status, 403);
  const r = await mk();
  assert.equal((await call('DELETE', `/api/household/invites/${r.id}`, { token: o.token })).status, 200);
  assert.equal((await peek(r.t, r.id)).status, 403);
  const e = await mk();
  await db.prepare('UPDATE household_invites SET expires_at = ?2 WHERE id = ?1').bind(e.id, Date.now() - 1).run();
  assert.equal((await peek(e.t, e.id)).status, 403);
  // Confirm needs an accepted invite and the hk grant.
  const c = await mk();
  assert.equal((await call('POST', `/api/household/invites/${c.id}/confirm`, { token: o.token, body: { grants: [] } })).body.code, 'INVITE_STATE');
  await call('POST', `/api/household/invites/${c.id}/accept`, { token: q.token, body: { token: c.t, mac: rnd(32), grants: [{ keyring: q.id, epoch: 0, grantee: o.id, wrapped: wrapped() }] } });
  const ng = await call('POST', `/api/household/invites/${c.id}/confirm`, { token: o.token, body: { grants: [] } });
  assert.equal(ng.status, 400); assert.equal(ng.body.code, 'GRANTS_INCOMPLETE');
  const good = await call('POST', `/api/household/invites/${c.id}/confirm`, { token: o.token, body: { grants: [{ keyring: `hk:${hh.id}`, epoch: 0, grantee: q.id, wrapped: wrapped() }] } });
  assert.equal(good.status, 200);
  const qv = await hhOf(q);
  assert.equal(qv.role, 'member'); assert.equal(qv.spaces.owners, undefined, 'members never see the owners space');
  assert.equal(qv.invites, undefined);
  // The owner now gets q's pending grant; q's keyring is listed for the owner.
  assert.ok((await call('GET', '/api/household/grants', { token: o.token })).body.grants.some((g) => g.keyring === q.id && g.epoch === 0));
  // In a household: no other household's invite can be accepted.
  const o2 = await account(); await createHousehold(o2);
  const t2 = crypto.randomBytes(32);
  const iv2 = await call('POST', '/api/household/invites', { token: o2.token, body: { role: 'member', name: '', tokenHash: b64u(crypto.createHash('sha256').update(t2).digest()) } });
  const in2 = await call('POST', `/api/household/invites/${iv2.body.id}/accept`, { token: q.token, body: { token: b64u(t2), mac: rnd(32), grants: [{ keyring: q.id, epoch: 0, grantee: o2.id, wrapped: wrapped() }] } });
  assert.equal(in2.status, 409); assert.equal(in2.body.code, 'IN_HOUSEHOLD');
});

test('sign-up with X-Household-Invite: once per invite, invited = 1, counts against MAX_ACCOUNTS', async () => {
  const o = await account();
  await createHousehold(o);
  const t = crypto.randomBytes(32);
  const iv = await call('POST', '/api/household/invites', { token: o.token, body: { role: 'member', name: 'Kid', tokenHash: b64u(crypto.createHash('sha256').update(t).digest()) } });
  const hdr = { 'X-Household-Invite': `${iv.body.id}.${b64u(t)}` };
  assert.equal((await account({ key: false, headers: { 'X-Household-Invite': `${iv.body.id}.${rnd(32)}` } })).status, 403, 'wrong token');
  const k = await account({ key: false, headers: hdr });
  assert.ok(k.id && k.invited, JSON.stringify(k));
  assert.equal((await accRow(k.id)).invited, 1);
  const again = await account({ key: false, headers: hdr });
  assert.equal(again.status, 403, 'one sign-up per invite');
  // Still joins by the same link afterwards (accept with its own account).
  await call('POST', '/api/household/keys', { token: k.token, body: { pub: k.pub, wrappedPriv: rnd(150), keyAuth: k.keyAuth } });
  const acc = await call('POST', `/api/household/invites/${iv.body.id}/accept`, { token: k.token, body: { token: b64u(t), mac: rnd(32), grants: [{ keyring: k.id, epoch: 0, grantee: o.id, wrapped: wrapped() }] } });
  assert.equal(acc.status, 200);
  // The server owner sees it in Friends.
  const f = await call('GET', `/api/invites/friends/${k.id}`, { headers: { 'X-Register-Key': REGISTER_KEY } });
  assert.equal(f.status, 200); assert.equal(f.body.friend.household, null, 'not in the household until confirmed');
});

test('authorisation matrix, writer, target quota and seq, UPDATE_APP, removed person 403 everywhere', async () => {
  const o = await account(), o2 = await account(), m = await account(), m2 = await account(), x = await account();
  const hh = await createHousehold(o);
  await join(o, o2, 'owner');
  await join(o, m); await join(o, m2);
  // A member's own sync: epochs=1 required now (in a household), the old shape refused.
  const noEp = await pull(m, { epochs: false });
  assert.equal(noEp.status, 409); assert.equal(noEp.body.code, 'UPDATE_APP');
  const legacyPush = await push(m, [rec()], { noEpoch: true });
  assert.equal(legacyPush.status, 409); assert.equal(legacyPush.body.code, 'UPDATE_APP');
  // An account in no household keeps the old shape (no epoch fields) and pushes without epoch.
  const xp = await push(x, [rec()], { noEpoch: true });
  assert.equal(xp.status, 200);
  const xr = await pull(x, { epochs: false });
  assert.equal(xr.status, 200); assert.equal(xr.body.records[0].epoch, undefined); assert.equal(xr.body.epoch, undefined);
  const xr1 = await pull(x);
  assert.deepEqual([xr1.body.records[0].epoch, xr1.body.records[0].writer, xr1.body.epoch, xr1.body.rotateDue, xr1.body.oldRows], [0, null, 0, false, 0]);
  // Owner writes into a member's account: writer, the member's seq and counters move.
  const before = await accRow(m.id);
  const w = await push(o, [rec()], { space: m.id });
  assert.equal(w.status, 200, JSON.stringify(w.body)); assert.equal(w.body.accepted, 1);
  const after = await accRow(m.id);
  assert.equal(after.seq, before.seq + 1); assert.equal(after.records, before.records + 1);
  const mp = await pull(m);
  assert.equal(mp.body.records.at(-1).writer, o.id);
  const ownW = await push(m, [rec()]);
  assert.equal(ownW.status, 200);
  assert.equal((await pull(m)).body.records.at(-1).writer, null, 'own writes: writer NULL');
  // Owner reads/writes another owner's account; the other owner reads ours.
  assert.equal((await pull(o, { space: o2.id })).status, 200);
  assert.equal((await push(o2, [rec()], { space: o.id })).status, 200);
  // Members: no one else's account.
  for (const s of [o.id, m2.id, x.id, rnd(16)]) {
    const r = await pull(m, { space: s });
    assert.equal(r.status, 403, s); assert.equal(r.body.code, 'NOT_IN_HOUSEHOLD');
  }
  // Owners: never an account outside the household; unknown spaces get the same answer.
  assert.equal((await pull(o, { space: x.id })).body.code, 'NOT_IN_HOUSEHOLD');
  assert.equal((await pull(o, { space: rnd(16) })).body.code, 'NOT_IN_HOUSEHOLD');
  // Household spaces: members read items, write done, not items or owners.
  const { items, done, owners } = hh.spaces;
  assert.equal((await pull(m, { space: items })).status, 200);
  assert.equal((await push(m, [rec()], { space: items })).body.code, 'NOT_IN_HOUSEHOLD');
  assert.equal((await push(m, [rec()], { space: done })).status, 200);
  assert.equal((await pull(m, { space: owners })).body.code, 'NOT_IN_HOUSEHOLD');
  assert.equal((await push(o, [rec()], { space: items })).status, 200);
  assert.equal((await push(o2, [rec()], { space: owners })).status, 200);
  assert.equal((await pull(x, { space: items })).body.code, 'NOT_IN_HOUSEHOLD');
  const sp = await db.prepare('SELECT seq, records FROM hh_spaces WHERE id = ?1').bind(items).first();
  assert.deepEqual([sp.seq, sp.records], [1, 1]);
  // Other spaces always need epochs=1.
  assert.equal((await pull(o, { space: items, epochs: false })).body.code, 'UPDATE_APP');
  // The target account's sync gates hold for writes into it.
  await db.prepare('UPDATE accounts SET kdf = 1, kdf_due_at = 1 WHERE id = ?1').bind(m2.id).run();
  assert.equal((await push(o, [rec()], { space: m2.id })).body.code, 'SECURITY_UPDATE_REQUIRED');
  await db.prepare('UPDATE accounts SET kdf = 2, kdf_due_at = NULL WHERE id = ?1').bind(m2.id).run();
  // The target's quota counts.
  await db.prepare('UPDATE accounts SET records = 200000 WHERE id = ?1').bind(m2.id).run();
  assert.equal((await push(o, [rec()], { space: m2.id })).status, 413);
  await db.prepare('UPDATE accounts SET records = 0 WHERE id = ?1').bind(m2.id).run();
  // Household space limits.
  await db.prepare('UPDATE hh_spaces SET records = 5000 WHERE id = ?1').bind(items).run();
  const full = await push(o, [rec()], { space: items });
  assert.equal(full.status, 413); assert.equal(full.body.error, 'Household storage is full');
  await db.prepare('UPDATE hh_spaces SET records = 1 WHERE id = ?1').bind(items).run();
  // Remove m: 403 everywhere for m, grants to m gone.
  const ring = await curEpoch(o, `hk:${hh.id}`);
  const others = [o.id, o2.id, m2.id];
  const rm = await call('DELETE', `/api/household/members/${m.id}`, { token: o.token, body: { rotations: [{ keyring: `hk:${hh.id}`, fromEpoch: ring, grants: others.map((g) => ({ grantee: g, wrapped: wrapped() })) }] } });
  assert.equal(rm.status, 200, JSON.stringify(rm.body));
  for (const s of [items, done, o.id]) assert.equal((await pull(m, { space: s })).body.code, 'NOT_IN_HOUSEHOLD');
  assert.equal((await pull(o, { space: m.id })).body.code, 'NOT_IN_HOUSEHOLD');
  assert.equal((await call('GET', '/api/household/grants', { token: m.id && m.token })).body.grants.length, 0);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM key_grants WHERE grantee = ?1 AND keyring != ?1').bind(m.id).first()).n, 0);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM key_grants WHERE keyring = ?1').bind(m.id).first()).n, 0, 'owners lose m\'s keyring grants');
  assert.equal((await accRow(m.id)).rotate_due, 1, 'm\'s own keyring must be rotated by m');
  const rp = await push(m, [rec()]);
  assert.equal(rp.status, 409); assert.equal(rp.body.code, 'ROTATE_PENDING');
  assert.equal((await hhOf(m)), null);
  // m rotates its own keyring (grant to m only) and syncs again.
  assert.equal((await rotate(m, m.id, [o.id], 0)).body.code, 'GRANTS_INCOMPLETE');
  const rot = await rotate(m, m.id, [m.id], 0);
  assert.equal(rot.status, 200, JSON.stringify(rot.body)); assert.equal(rot.body.epoch, 1);
  assert.equal((await push(m, [rec()])).body.code, 'EPOCH');
  assert.equal((await push(m, [rec()], { epoch: 1 })).status, 200);
  const mp2 = await pull(m);
  assert.equal(mp2.body.epoch, 1); assert.ok(mp2.body.oldRows > 0);
  // Not in a household any more, but at epoch 1: the old app shape is refused.
  assert.equal((await pull(m, { epochs: false })).body.code, 'UPDATE_APP');
});

test('epochs and rotation: exact grant sets, concurrent rotation 409, departed grants deleted, ROTATE_PENDING keeps writes out', async () => {
  const o = await account(), m = await account(), o2 = await account();
  const hh = await createHousehold(o);
  await join(o, m); await join(o, o2, 'owner');
  const hk = `hk:${hh.id}`;
  const inc = await rotate(o, hk, [o.id, m.id]);
  assert.equal(inc.status, 400); assert.equal(inc.body.code, 'GRANTS_INCOMPLETE'); assert.deepEqual(inc.body.missing, [o2.id]);
  const extra = await rotate(o, hk, [o.id, m.id, o2.id, rnd(16)]);
  assert.equal(extra.body.code, 'GRANTS_INCOMPLETE'); assert.equal(extra.body.extra.length, 1);
  assert.equal((await rotate(m, `ok:${hh.id}`, [o.id, o2.id], 0)).status, 403, 'members never rotate the owner key');
  const [r1, r2] = await Promise.all([rotate(o, hk, [o.id, m.id, o2.id], 0), rotate(o2, hk, [o.id, m.id, o2.id], 0)]);
  assert.deepEqual([r1.status, r2.status].sort(), [200, 409]);
  assert.equal((r1.status === 409 ? r1 : r2).body.code, 'EPOCH');
  assert.equal(await curEpoch(o, hk), 1);
  // Writes under the old epoch are refused, under the new one accepted.
  assert.equal((await push(m, [rec()], { space: hh.spaces.done, epoch: 0 })).body.code, 'EPOCH');
  assert.equal((await push(m, [rec()], { space: hh.spaces.done, epoch: 1 })).status, 200);
  // rotate_due on hk: members' completions wait (409 ROTATE_PENDING), never accepted under the old key.
  await db.prepare('UPDATE households SET hk_rotate_due = 1 WHERE id = ?1').bind(hh.id).run();
  const due = await push(m, [rec()], { space: hh.spaces.done, epoch: 1 });
  assert.equal(due.status, 409); assert.equal(due.body.code, 'ROTATE_PENDING'); assert.equal(due.body.keyring, hk);
  const view = await hhOf(m);
  assert.equal(view.keyrings.find((k) => k.id === hk).rotateDue, true);
  assert.equal((await rotate(o, hk, [o.id, m.id, o2.id], 1)).status, 200);
  const v2 = await hhOf(o);
  assert.equal(v2.keyrings.find((k) => k.id === hk).rotateDue, false);
  assert.ok(v2.keyrings.find((k) => k.id === hk).rotatedAt > 0);
  assert.equal((await push(m, [rec()], { space: hh.spaces.done, epoch: 2 })).status, 200);
  // Rotating someone else's account keyring: owners may (entitled), members may not.
  assert.equal((await rotate(m, o.id, [o.id, o2.id], 0)).status, 403);
  assert.equal((await rotate(o2, m.id, [m.id, o.id, o2.id], 0)).status, 200);
});

test('rotation table: remove owner, owner leaves, demote, promote, member leaves; ROTATION_REQUIRED', async () => {
  const o = await account(), o2 = await account(), o3 = await account(), m = await account();
  const hh = await createHousehold(o);
  await join(o, o2, 'owner'); await join(o, o3, 'owner'); await join(o, m);
  const hk = `hk:${hh.id}`, ok = `ok:${hh.id}`;
  const all = () => [o.id, o2.id, o3.id, m.id];
  const R = (k, from, to) => ({ keyring: k, fromEpoch: from, grants: to.map((g) => ({ grantee: g, wrapped: wrapped() })) });
  // Remove owner o3: hk, ok and every other account's keyring rotate in the request; o3's keyring becomes due.
  const need = await call('DELETE', `/api/household/members/${o3.id}`, { token: o.token, body: { rotations: [R(hk, 0, [o.id, o2.id, m.id])] } });
  assert.equal(need.status, 400); assert.equal(need.body.code, 'ROTATION_REQUIRED'); assert.deepEqual(need.body.keyrings.sort(), [ok, o.id, o2.id, m.id].sort());
  const remaining = [o.id, o2.id, m.id], ownersAfter = [o.id, o2.id];
  const rot = [R(hk, 0, remaining), R(ok, 0, ownersAfter), R(o.id, 0, ownersAfter), R(o2.id, 0, ownersAfter), R(m.id, 0, [m.id, ...ownersAfter])];
  const rm = await call('DELETE', `/api/household/members/${o3.id}`, { token: o.token, body: { rotations: rot } });
  assert.equal(rm.status, 200, JSON.stringify(rm.body));
  assert.deepEqual([(await accRow(o.id)).epoch, (await accRow(m.id)).epoch, (await accRow(o3.id)).rotate_due], [1, 1, 1]);
  assert.equal(await curEpoch(o, hk), 1); assert.equal(await curEpoch(o, ok), 1);
  assert.equal(all().length, 4);
  // Demote o2: ok + every other account's keyring rotate (o2 keeps hk; o2's own keyring keeps its owners).
  await db.prepare('UPDATE household_members SET mute_nudges = 1 WHERE account_id = ?1').bind(o2.id).run();
  const dm = await call('POST', `/api/household/members/${o2.id}/role`, { token: o.token, body: { role: 'member', rotations: [R(ok, 1, [o.id]), R(o.id, 1, [o.id]), R(m.id, 1, [m.id, o.id])] } });
  assert.equal(dm.status, 200, JSON.stringify(dm.body));
  assert.equal((await db.prepare('SELECT mute_nudges FROM household_members WHERE account_id = ?1').bind(o2.id).first()).mute_nudges, 0, 'L6 demoting clears the nudge mute');
  // L5: the invite name is only a fallback for people without a display name
  const named = (await hhOf(o)).members.filter((x) => x.inviteName);
  if (named.length) {
    await db.prepare('UPDATE accounts SET display_name = ?2 WHERE id = ?1').bind(named[0].accountId, 'Own Name').run();
    assert.equal((await hhOf(o)).members.find((x) => x.accountId === named[0].accountId).inviteName, null, 'L5 no inviteName once there is a display name');
    await db.prepare('UPDATE accounts SET display_name = NULL WHERE id = ?1').bind(named[0].accountId).run();
  }
  assert.equal((await hhOf(o2)).role, 'member');
  assert.equal((await pull(o2, { space: hh.spaces.owners })).body.code, 'NOT_IN_HOUSEHOLD');
  assert.ok(!(await call('GET', '/api/household/grants', { token: o2.token })).body.grants.some((g) => g.keyring === ok || g.keyring === m.id || g.keyring === o.id));
  // Promote o2 again: only new grants (the rest by grant repair).
  const pr = await call('POST', `/api/household/members/${o2.id}/role`, { token: o.token, body: { role: 'owner', grants: [{ keyring: ok, epoch: 2, grantee: o2.id, wrapped: wrapped() }] } });
  assert.equal(pr.status, 200, JSON.stringify(pr.body));
  const g2 = (await call('GET', '/api/household/grants', { token: o2.token })).body.grants;
  assert.ok(g2.some((g) => g.keyring === ok && g.epoch === 2));
  // Grant repair: o sees what o2 is missing (account keyrings it holds), o2 sees nothing it can fill of ok it lacks.
  const miss = (await hhOf(o)).missing;
  assert.ok(miss.some((x) => x.keyring === m.id && x.grantee === o2.id && x.epoch === 2), JSON.stringify(miss));
  assert.ok(miss.some((x) => x.keyring === o.id && x.grantee === o2.id));
  const fill = miss.filter((x) => x.grantee === o2.id).map((x) => ({ ...x, wrapped: wrapped() }));
  assert.equal((await call('POST', '/api/household/grants', { token: o.token, body: { grants: fill } })).body.stored, fill.length);
  // A sender must hold what it grants; a grantee must be entitled.
  const notHeld = await call('POST', '/api/household/grants', { token: m.token, body: { grants: [{ keyring: ok, epoch: 2, grantee: m.id, wrapped: wrapped() }] } });
  assert.equal(notHeld.body.stored, 0);
  const notEnt = await call('POST', '/api/household/grants', { token: o.token, body: { grants: [{ keyring: ok, epoch: 2, grantee: m.id, wrapped: wrapped() }] } });
  assert.equal(notEnt.body.stored, 0);
  // Members can't leave (#165): refused before anything else, with or without rotations; only an owner removes them.
  const lv0 = await call('POST', '/api/household/leave', { token: m.token, body: { rotations: [] } });
  assert.equal(lv0.status, 403); assert.equal(lv0.body.code, 'MEMBER_CANNOT_LEAVE');
  const lv = await call('POST', '/api/household/leave', { token: m.token, body: { rotations: [R(m.id, 2, [m.id])] } });
  assert.equal(lv.body.code, 'MEMBER_CANNOT_LEAVE');
  assert.ok(await db.prepare('SELECT 1 FROM household_members WHERE account_id = ?1').bind(m.id).first(), 'still a member');
  await db.prepare('DELETE FROM household_members WHERE account_id = ?1').bind(m.id).run(); // (removal is covered above) the rest needs m gone
  // Owner o2 leaves: own keyring rotation; hk, ok and every other account's keyring due.
  const ol = await call('POST', '/api/household/leave', { token: o2.token, body: { rotations: [R(o2.id, (await accRow(o2.id)).epoch, [o2.id])] } });
  assert.equal(ol.status, 200, JSON.stringify(ol.body));
  const v = await hhOf(o);
  assert.equal(v.keyrings.find((k) => k.id === ok).rotateDue, true);
  assert.equal((await accRow(o.id)).rotate_due, 1);
  // Last owner alone may leave = the household is deleted.
  const last = await call('POST', '/api/household/leave', { token: o.token, body: {} });
  assert.equal(last.status, 200); assert.equal(last.body.deleted, true);
  assert.equal(await db.prepare('SELECT 1 FROM households WHERE id = ?1').bind(hh.id).first(), null);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM hh_spaces WHERE household_id = ?1').bind(hh.id).first()).n, 0);
});

test('LAST_OWNER: demote, leave, account delete; two owners demoting each other at once', async () => {
  const o = await account(), m = await account();
  const hh = await createHousehold(o);
  await join(o, m);
  const d = await call('POST', `/api/household/members/${o.id}/role`, { token: o.token, body: { role: 'member' } });
  assert.equal(d.status, 409); assert.equal(d.body.code, 'LAST_OWNER');
  const l = await call('POST', '/api/household/leave', { token: o.token, body: {} });
  assert.equal(l.status, 409); assert.equal(l.body.code, 'LAST_OWNER');
  const del = await call('DELETE', '/api/account', { token: o.token, body: { authKey: o.authKey } });
  assert.equal(del.status, 409); assert.equal(del.body.code, 'LAST_OWNER');
  assert.ok(await accRow(o.id), 'the account stays');
  // Two owners: each demotes the other at the same time: exactly one succeeds, one owner remains.
  const o2 = await account();
  await join(o, o2, 'owner');
  const R = (k, from, to) => ({ keyring: k, fromEpoch: from, grants: to.map((g) => ({ grantee: g, wrapped: wrapped() })) });
  const ok = `ok:${hh.id}`;
  const a = call('POST', `/api/household/members/${o2.id}/role`, { token: o.token, body: { role: 'member', rotations: [R(ok, 0, [o.id]), R(o.id, 0, [o.id]), R(m.id, 0, [m.id, o.id])] } });
  const b = call('POST', `/api/household/members/${o.id}/role`, { token: o2.token, body: { role: 'member', rotations: [R(ok, 0, [o2.id]), R(o2.id, 0, [o2.id]), R(m.id, 0, [m.id, o2.id])] } });
  const [ra, rb] = await Promise.all([a, b]);
  assert.deepEqual([ra.status, rb.status].filter((s) => s === 200).length, 1, `${ra.status} ${rb.status}`);
  const owners = (await db.prepare("SELECT COUNT(*) AS n FROM household_members WHERE household_id = ?1 AND role = 'owner'").bind(hh.id).first()).n;
  assert.equal(owners, 1);
});

test('compaction: replaces deletes only older-epoch rows, only once the new row exists; counters; quota allowance', async () => {
  const a = await account();
  const oldRecs = [rec(), rec(), rec()];
  assert.equal((await push(a, oldRecs)).status, 200);
  await db.prepare('UPDATE accounts SET epoch = 1 WHERE id = ?1').bind(a.id).run();
  const c0 = await accRow(a.id);
  assert.equal((await pull(a)).body.oldRows, 3);
  // Re-encrypt two: new rids at epoch 1 replace the old rows.
  const n1 = rec({ replaces: oldRecs[0].rid }), n2 = rec({ replaces: oldRecs[1].rid });
  const r = await push(a, [n1, n2], { epoch: 1 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.replaced.sort(), [oldRecs[0].rid, oldRecs[1].rid].sort());
  const c1 = await accRow(a.id);
  assert.equal(c1.records, c0.records, 'two added, two removed');
  assert.equal((await pull(a)).body.oldRows, 1);
  // A replaces pointing at a current-epoch row deletes nothing.
  const cur = rec();
  await push(a, [cur], { epoch: 1 });
  const r2 = await push(a, [rec({ replaces: cur.rid })], { epoch: 1 });
  assert.deepEqual(r2.body.replaced, []);
  assert.ok(await db.prepare('SELECT 1 FROM records WHERE account_id = ?1 AND rid = ?2').bind(a.id, cur.rid).first());
  // A stale re-encryption (the new rid already holds a newer edit): the newer one stays, the old row still goes.
  const newer = rec({ t: Date.now() });
  await push(a, [newer], { epoch: 1 });
  const r3 = await push(a, [{ ...rec({ rid: newer.rid, t: Date.now() - 50000 }), replaces: oldRecs[2].rid }], { epoch: 1 });
  assert.deepEqual(r3.body.stale, [newer.rid]); assert.deepEqual(r3.body.replaced, [oldRecs[2].rid]);
  assert.equal((await pull(a)).body.oldRows, 0);
  // Quota allowance: compaction batches may go to twice the limit while old rows remain.
  const b = await account();
  const bo = rec();
  await push(b, [bo]);
  await db.prepare('UPDATE accounts SET epoch = 1, records = 200000 WHERE id = ?1').bind(b.id).run();
  assert.equal((await push(b, [rec()], { epoch: 1 })).status, 413, 'a plain write is over the limit');
  assert.equal((await push(b, [rec({ replaces: bo.rid })], { epoch: 1 })).status, 200, 'compaction is allowed');
});

test('files in another account\'s space: owners only, epoch on upload, list shows epoch', async () => {
  const o = await account(), m = await account(), x = await account();
  await createHousehold(o);
  await join(o, m);
  const fid = rid(), data = rnd(300).slice(0, 400);
  const up = await call('POST', `/api/files/upload?space=${m.id}`, { token: o.token, body: { fid, size: data.length, epoch: 1 } });
  assert.equal(up.status, 409); assert.equal(up.body.code, 'EPOCH');
  const s = await call('POST', `/api/files/upload?space=${m.id}`, { token: o.token, body: { fid, size: data.length, epoch: 0 } });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  const r = await mf.dispatchFetch(`https://push.local/api/files/upload/${s.body.upload}/0?space=${m.id}`, { method: 'PUT', headers: { Origin: ORIGIN, 'Content-Type': 'text/plain', Authorization: 'Bearer ' + o.token }, body: data });
  assert.equal(r.status, 200);
  assert.equal((await call('POST', `/api/files/upload/${s.body.upload}/commit?space=${m.id}`, { token: o.token })).status, 200);
  const l = await call('GET', '/api/files/list', { token: m.token });
  assert.deepEqual(l.body.files.map((f) => [f.fid, f.epoch]), [[fid, 0]]);
  assert.equal((await call('GET', `/api/files/${fid}/0?space=${m.id}`, { token: o.token })).status, 200);
  assert.equal((await call('POST', '/api/files/check?space=' + o.id, { token: m.token, body: { fids: [fid] } })).body.code, 'NOT_IN_HOUSEHOLD');
  assert.equal((await call('POST', '/api/files/check?space=' + m.id, { token: x.token, body: { fids: [fid] } })).body.code, 'NOT_IN_HOUSEHOLD');
  // A member in a household with an older app (no epoch) can't upload.
  const old = await call('POST', '/api/files/upload', { token: m.token, body: { fid: rid(), size: 40 } });
  assert.equal(old.body.code, 'UPDATE_APP');
  // An account in no household uploads without epoch, as before.
  assert.equal((await call('POST', '/api/files/upload', { token: x.token, body: { fid: rid(), size: 40 } })).status, 200);
});

test('account delete and friend delete cascades', async () => {
  // A member deletes its account: membership, key pair, grants to and from it go; hk becomes due.
  const o = await account(), m = await account();
  const hh = await createHousehold(o);
  await join(o, m);
  assert.equal((await call('DELETE', '/api/account', { token: m.token, body: { authKey: m.authKey } })).status, 200);
  for (const [t, c] of [['account_keys', 'account_id'], ['household_members', 'account_id'], ['key_grants', 'grantee'], ['key_grants', 'keyring']]) {
    assert.equal((await db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${c} = ?1`).bind(m.id).first()).n, 0, `${t}.${c}`);
  }
  assert.equal((await hhOf(o)).keyrings.find((k) => k.id === `hk:${hh.id}`).rotateDue, true);
  // A friend (invited account) who is the last owner with others: the friend delete takes the household too.
  const t = crypto.randomBytes(32);
  const hostO = await account(); await createHousehold(hostO);
  const iv = await call('POST', '/api/household/invites', { token: hostO.token, body: { role: 'member', name: '', tokenHash: b64u(crypto.createHash('sha256').update(t).digest()) } });
  const f = await account({ headers: { 'X-Household-Invite': `${iv.body.id}.${b64u(t)}` } });
  assert.equal(f.invited, true);
  // f makes its own household (leaves nothing behind for hostO's invite) and gets a member.
  const fh = await createHousehold(f);
  const k = await account();
  await join(f, k);
  const fr = await call('GET', `/api/invites/friends/${f.id}`, { headers: { 'X-Register-Key': REGISTER_KEY } });
  assert.equal(fr.body.friend.household, 'owner');
  const d = await call('DELETE', `/api/invites/friends/${f.id}`, { headers: { 'X-Register-Key': REGISTER_KEY } });
  assert.equal(d.status, 200, JSON.stringify(d.body));
  assert.equal(await db.prepare('SELECT 1 FROM households WHERE id = ?1').bind(fh.id).first(), null);
  assert.equal(await hhOf(k), null);
  assert.equal((await accRow(k.id)).rotate_due, 1, 'k\'s keyring was readable by f');
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id IN (?1, ?2, ?3)').bind(fh.spaces.items, fh.spaces.done, fh.spaces.owners).first()).n, 0);
});

test('delete household: owner proof, spaces gone, people\'s own data untouched', async () => {
  const o = await account(), m = await account();
  const hh = await createHousehold(o);
  await join(o, m);
  await push(o, [rec()], { space: hh.spaces.items });
  await push(m, [rec()]);
  assert.equal((await call('DELETE', '/api/household', { token: m.token, body: { authKey: m.authKey } })).status, 403, 'owners only');
  assert.equal((await call('DELETE', '/api/household', { token: o.token, body: { authKey: rnd(32) } })).status, 403, 'wrong password');
  // A fresh session from creating the account counts as proof (as QA change 3).
  assert.equal((await call('DELETE', '/api/household', { token: o.token, body: {} })).status, 200);
  assert.equal(await hhOf(m), null);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1').bind(hh.spaces.items).first()).n, 0);
  assert.equal((await pull(m)).body.records.length, 1, 'm\'s own records stay');
  assert.equal((await accRow(m.id)).rotate_due, 1);
});

test('limits: household size, open invites, MAX_HOUSEHOLDS, peek rate limit per IP', async () => {
  const o = await account();
  const hh = await createHousehold(o);
  const mk = () => call('POST', '/api/household/invites', { token: o.token, body: { role: 'member', name: '', tokenHash: rnd(32) } });
  for (let i = 0; i < 10; i++) assert.equal((await mk()).status, 201);
  const tm = await mk();
  assert.equal(tm.status, 409); assert.equal(tm.body.code, 'TOO_MANY_INVITES');
  await db.prepare("UPDATE household_invites SET state = 'revoked' WHERE household_id = ?1").bind(hh.id).run();
  for (let i = 0; i < 11; i++) await db.prepare("INSERT INTO household_members (account_id, household_id, role, joined_at) VALUES (?1, ?2, 'member', 1)").bind(rnd(16), hh.id).run();
  const full = await mk();
  assert.equal(full.status, 409); assert.equal(full.body.code, 'HOUSEHOLD_FULL');
  // Peek: 30/h per IP.
  let last;
  for (let i = 0; i < 31; i++) last = await call('POST', `/api/household/invites/${rnd(16)}/peek`, { body: { token: rnd(32) }, ip: '9.9.9.9' });
  assert.equal(last.status, 429);
  // MAX_HOUSEHOLDS (100 here): fill up and refuse.
  const { n } = await db.prepare('SELECT COUNT(*) AS n FROM households').first();
  for (let i = n; i < 100; i++) await db.prepare("INSERT INTO households (id, created_by, created_at, updated_at, items_space, done_space, owners_space) VALUES (?1, 'x', 1, 1, 'a', 'b', 'c')").bind(rnd(16)).run();
  const a = await account();
  const id = rnd(16);
  const r = await call('POST', '/api/household', { token: a.token, body: { id, grants: [{ keyring: `hk:${id}`, epoch: 0, grantee: a.id, wrapped: wrapped() }, { keyring: `ok:${id}`, epoch: 0, grantee: a.id, wrapped: wrapped() }] } });
  assert.equal(r.status, 503);
  await db.prepare("DELETE FROM households WHERE created_by = 'x'").run();
});

test('migration 0007 on a 0006 database: additive, existing rows epoch 0 / writer NULL; schema.sql re-runs safely after', async () => {
  for (const s of OLD_SCHEMA) await old.prepare(s).run();
  await old.prepare("INSERT INTO accounts (id, username, auth_salt, auth_hash, rec_salt, rec_hash, wrapped_pw, wrapped_rec, created_at, updated_at) VALUES ('a1', 'u1', 's', 'h', 's', 'h', 'w', 'w', 1, 1)").run();
  await old.prepare("INSERT INTO records (account_id, rid, seq, t, dev, blob) VALUES ('a1', 'r1', 1, 1, 'd', 'b')").run();
  await old.prepare("INSERT INTO files (account_id, fid, upload, size, chunks, created_at) VALUES ('a1', 'f1', 'u', 40, 1, 1)").run();
  for (const s of MIG7) await old.prepare(s).run();
  const r = await old.prepare("SELECT epoch, writer, blob FROM records WHERE rid = 'r1'").first();
  assert.deepEqual([r.epoch, r.writer, r.blob], [0, null, 'b']);
  const a = await old.prepare("SELECT epoch, rotate_due FROM accounts WHERE id = 'a1'").first();
  assert.deepEqual([a.epoch, a.rotate_due], [0, null]);
  assert.equal((await old.prepare("SELECT epoch FROM files WHERE fid = 'f1'").first()).epoch, 0);
  for (const s of SCHEMA) await old.prepare(s).run();
  for (const t of ['account_keys', 'households', 'household_members', 'hh_spaces', 'household_invites', 'key_grants']) {
    assert.ok(await old.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1").bind(t).first(), t);
  }
});

test('daily purge: old invites, unconfirmed acceptances, grants nobody may use, grants of emptied epochs', async () => {
  const o = await account(), p = await account(), m = await account();
  const hh = await createHousehold(o);
  await join(o, m);
  // An acceptance never confirmed for over 7 days: rejected, its pending grant goes.
  const t = crypto.randomBytes(32);
  const iv = await call('POST', '/api/household/invites', { token: o.token, body: { role: 'member', name: '', tokenHash: b64u(crypto.createHash('sha256').update(t).digest()) } });
  await call('POST', `/api/household/invites/${iv.body.id}/accept`, { token: p.token, body: { token: b64u(t), mac: rnd(32), grants: [{ keyring: p.id, epoch: 0, grantee: o.id, wrapped: wrapped() }] } });
  await db.prepare('UPDATE household_invites SET accepted_at = 1, expires_at = 2 WHERE id = ?1').bind(iv.body.id).run();
  // A grant to someone not entitled (inserted behind the server's back) and an old epoch with no rows left.
  await db.prepare('INSERT INTO key_grants (keyring, epoch, grantee, sender, wrapped, created_at) VALUES (?1, 0, ?2, ?2, ?3, 1)').bind(o.id, rnd(16), wrapped()).run();
  const R = (to) => to.map((g) => ({ grantee: g, wrapped: wrapped() }));
  assert.equal((await call('POST', '/api/household/rotate', { token: o.token, body: { keyring: `hk:${hh.id}`, fromEpoch: 0, grants: R([o.id, m.id]) } })).status, 200);
  await push(m, [rec()], { space: hh.spaces.done, epoch: 1 });
  const d = new Date(); d.setUTCHours(3, 0, 0, 0); if (d.getTime() < Date.now()) d.setUTCDate(d.getUTCDate() + 1);
  await (await mf.getWorker()).scheduled({ scheduledTime: d.getTime(), cron: '* * * * *' });
  assert.equal(await db.prepare('SELECT 1 FROM household_invites WHERE id = ?1').bind(iv.body.id).first(), null, 'deleted 30 days after expiry');
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM key_grants WHERE keyring = ?1').bind(p.id).first()).n, 0);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM key_grants WHERE keyring = ?1 AND grantee NOT IN (?1)').bind(o.id).first()).n, 0);
  const hk = (await db.prepare('SELECT epoch FROM key_grants WHERE keyring = ?1').bind(`hk:${hh.id}`).all()).results.map((r) => r.epoch);
  assert.ok(!hk.includes(0) && hk.includes(1), JSON.stringify(hk));
  assert.ok((await db.prepare('SELECT 1 FROM key_grants WHERE keyring = ?1 AND epoch = 0 AND grantee = ?2').bind(m.id, o.id).first()), 'grants of an epoch with rows stay');
});

// ---------- QA fix round (730c226): H1, H2, M1, M4, L1, L2, L3 ----------
test('H1: membership and key changes need keyAuth (a session token alone is not enough); own rotation only while due', async () => {
  const o = await account(), p = await account(), m = await account();
  const hhNo = { id: rnd(16) };
  const g0 = (id, a) => [{ keyring: `hk:${id}`, epoch: 0, grantee: a.id, wrapped: wrapped() }, { keyring: `ok:${id}`, epoch: 0, grantee: a.id, wrapped: wrapped() }];
  for (const keyAuth of [undefined, rnd(32)]) {
    const r = await call('POST', '/api/household', { token: o.token, bare: true, body: { id: hhNo.id, grants: g0(hhNo.id, o), ...(keyAuth ? { keyAuth } : {}) } });
    assert.equal(r.status, 403, 'create: ' + JSON.stringify(r.body));
  }
  const hh = await createHousehold(o);
  await join(o, m);
  const t = crypto.randomBytes(32), th = b64u(crypto.createHash('sha256').update(t).digest());
  const bare = (method, path, a, body) => call(method, path, { token: a.token, bare: true, body });
  assert.equal((await bare('POST', '/api/household/invites', o, { role: 'member', name: '', tokenHash: th })).status, 403, 'invite');
  const iv = await call('POST', '/api/household/invites', { token: o.token, body: { role: 'member', name: '', tokenHash: th } });
  const accBody = { token: b64u(t), mac: rnd(32), grants: [{ keyring: p.id, epoch: 0, grantee: o.id, wrapped: wrapped() }] };
  assert.equal((await bare('POST', `/api/household/invites/${iv.body.id}/accept`, p, accBody)).status, 403, 'accept');
  assert.equal((await bare('POST', `/api/household/invites/${iv.body.id}/accept`, p, { ...accBody, keyAuth: rnd(32) })).status, 403, 'accept, wrong keyAuth');
  assert.equal((await call('POST', `/api/household/invites/${iv.body.id}/accept`, { token: p.token, body: accBody })).status, 200);
  const cg = { grants: [{ keyring: `hk:${hh.id}`, epoch: 0, grantee: p.id, wrapped: wrapped() }] };
  assert.equal((await bare('POST', `/api/household/invites/${iv.body.id}/confirm`, o, cg)).status, 403, 'confirm');
  assert.equal((await call('POST', `/api/household/invites/${iv.body.id}/confirm`, { token: o.token, body: cg })).status, 200);
  assert.equal((await bare('POST', `/api/household/members/${m.id}/role`, o, { role: 'owner', grants: [] })).status, 403, 'role');
  assert.equal((await bare('DELETE', `/api/household/members/${m.id}`, o, { rotations: [] })).status, 403, 'remove');
  assert.equal((await bare('POST', '/api/household/leave', p, { rotations: [] })).status, 403, 'leave');
  assert.equal((await bare('POST', '/api/household/rotate', o, { keyring: `hk:${hh.id}`, fromEpoch: 0, grants: [o, m, p].map((x) => ({ grantee: x.id, wrapped: wrapped() })) })).status, 403, 'rotate');
  assert.equal((await bare('POST', '/api/household/grants', o, { grants: [{ keyring: `hk:${hh.id}`, epoch: 0, grantee: p.id, wrapped: wrapped() }] })).status, 403, 'grants');
  assert.equal((await hhOf(o)).members.length, 3, 'nothing changed');
  assert.equal(await curEpoch(o, `hk:${hh.id}`), 0);
  // Own keyring outside a household: only while rotate_due is set.
  const x = await account();
  const nd = await rotate(x, x.id, [x.id], 0);
  assert.equal(nd.status, 409); assert.equal(nd.body.code, 'ROTATE_NOT_DUE');
  await db.prepare('UPDATE accounts SET rotate_due = 1 WHERE id = ?1').bind(x.id).run();
  assert.equal((await call('POST', '/api/household/rotate', { token: x.token, bare: true, body: { keyring: x.id, fromEpoch: 0, grants: [{ grantee: x.id, wrapped: wrapped() }] } })).status, 403, 'still needs keyAuth');
  assert.equal((await rotate(x, x.id, [x.id], 0)).status, 200);
  assert.equal((await accRow(x.id)).rotate_due, null);
  assert.equal((await rotate(x, x.id, [x.id], 1)).body.code, 'ROTATE_NOT_DUE', 'not again at will');
});

test('H2: private records: own account only, hidden from owners and from apps before 1.37, never crossed by a plain write', async () => {
  const o = await account(), m = await account();
  await createHousehold(o);
  await join(o, m);
  const pr = rec({ private: true }), plain = rec();
  const w = await push(m, [pr, plain]);
  assert.equal(w.status, 200, JSON.stringify(w.body)); assert.equal(w.body.accepted, 2);
  const row = await db.prepare('SELECT private, writer FROM records WHERE account_id = ?1 AND rid = ?2').bind(m.id, pr.rid).first();
  assert.equal(row.private, 1); assert.equal(row.writer, null);
  const mine = await pull(m);
  assert.deepEqual(mine.body.records.filter((r) => r.private).map((r) => r.rid), [pr.rid], 'the account itself gets it, marked');
  assert.equal(mine.body.records.find((r) => r.rid === plain.rid).private, undefined);
  const theirs = await pull(o, { space: m.id });
  assert.equal(theirs.status, 200);
  assert.ok(!theirs.body.records.some((r) => r.rid === pr.rid), 'an owner never sees it');
  // An owner can't write a private record into a member's account, nor overwrite one with a plain write.
  const op = await push(o, [rec({ private: true })], { space: m.id });
  assert.equal(op.status, 403);
  const over = await push(o, [{ ...rec({ rid: pr.rid, t: Date.now() }) }], { space: m.id });
  assert.equal(over.status, 200); assert.deepEqual(over.body.stale, [pr.rid]);
  assert.equal((await db.prepare('SELECT private, writer FROM records WHERE account_id = ?1 AND rid = ?2').bind(m.id, pr.rid).first()).writer, null, 'untouched');
  // An app before 1.37 (no epochs) never meets one.
  const lone = await account();
  const lp = rec({ private: true }), lq = rec();
  assert.equal((await push(lone, [lp, lq])).status, 200);
  const legacy = await pull(lone, { epochs: false });
  assert.equal(legacy.status, 200);
  assert.deepEqual(legacy.body.records.map((r) => r.rid), [lq.rid]);
  assert.equal(legacy.body.seq, (await accRow(lone.id)).seq, 'the cursor still moves past it');
  // Validation: private is `true` or absent, never with replaces, one rid never both.
  assert.equal((await push(lone, [rec({ private: 1 })])).status, 400);
  assert.equal((await push(lone, [rec({ private: true, replaces: rid() })])).status, 400);
  const same = rid();
  assert.equal((await push(lone, [rec({ rid: same, private: true }), rec({ rid: same })])).status, 400);
  // Private rows never count as old-epoch rows to compact.
  await db.prepare('UPDATE accounts SET epoch = 1 WHERE id = ?1').bind(lone.id).run();
  const pl = await pull(lone);
  assert.equal(pl.body.oldRows, 1, 'only the plain row');
});

test('M1: sign-up by household invite only for households with an owner of the server owner\'s own', async () => {
  // An owner who was invited (invite code): their household can add existing accounts, but can't create new ones.
  const code = (await call('POST', '/api/invites', { headers: { 'X-Register-Key': REGISTER_KEY }, body: {} })).body.code;
  const f = await account({ headers: { 'X-Invite-Code': code } });
  assert.ok(f.id, JSON.stringify(f)); assert.equal((await accRow(f.id)).invited, 1);
  await createHousehold(f);
  const t = crypto.randomBytes(32);
  const iv = await call('POST', '/api/household/invites', { token: f.token, body: { role: 'member', name: 'Kid', tokenHash: b64u(crypto.createHash('sha256').update(t).digest()) } });
  assert.equal(iv.status, 201);
  const s = await account({ key: false, headers: { 'X-Household-Invite': `${iv.body.id}.${b64u(t)}` } });
  assert.equal(s.status, 403); assert.equal(s.body.code, 'INVITE_SIGNUP_NOT_ALLOWED');
  // An existing account still joins by the same link.
  const e = await account();
  await join(f, e);
  assert.equal((await hhOf(f)).members.length, 2);
  // Once one owner is the server owner's own, sign-ups work.
  const own = await account();
  await join(f, own, 'owner');
  const t2 = crypto.randomBytes(32);
  const iv2 = await call('POST', '/api/household/invites', { token: f.token, body: { role: 'member', name: 'Kid', tokenHash: b64u(crypto.createHash('sha256').update(t2).digest()) } });
  const s2 = await account({ key: false, headers: { 'X-Household-Invite': `${iv2.body.id}.${b64u(t2)}` } });
  assert.ok(s2.id, JSON.stringify(s2));
});

test('M4: guards compare the exact member set (same counts, different people or roles → abort)', async () => {
  const { accountDeleteStatements, sameMembers } = await import('../src/household.js');
  const env = { DB: db };
  const o = await account(), m = await account(), n = await account();
  const hh = await createHousehold(o);
  await join(o, m); await join(o, n);
  // m deletes its account; meanwhile o and n swap roles (same counts: one owner, two members).
  const h = await accountDeleteStatements(env, m.id);
  await db.batch([
    db.prepare("UPDATE household_members SET role = 'owner' WHERE account_id = ?1").bind(n.id),
    db.prepare("UPDATE household_members SET role = 'member' WHERE account_id = ?1").bind(o.id),
  ]);
  await assert.rejects(db.batch([...h.guard, ...h.stmts]), /NOT NULL constraint failed: meta\.value/);
  assert.ok(await db.prepare('SELECT 1 FROM household_members WHERE account_id = ?1').bind(m.id).first(), 'nothing changed');
  // The helper itself: the current set passes, a set with someone swapped for another doesn't.
  const now = (await db.prepare('SELECT account_id, role FROM household_members WHERE household_id = ?1').bind(hh.id).all()).results;
  await db.batch([sameMembers(env, hh.id, now)]);
  await assert.rejects(db.batch([sameMembers(env, hh.id, now.map((x) => (x.account_id === m.id ? { ...x, account_id: rnd(16) } : x)))]), /NOT NULL/);
  // Order-independent: any order of the same set passes; a missing, extra or re-roled member fails.
  await db.batch([sameMembers(env, hh.id, [...now].reverse())]);
  await assert.rejects(db.batch([sameMembers(env, hh.id, now.slice(1))]), /NOT NULL/);
  await assert.rejects(db.batch([sameMembers(env, hh.id, [...now, { account_id: rnd(16), role: 'member' }])]), /NOT NULL/);
  await assert.rejects(db.batch([sameMembers(env, hh.id, now.map((x) => ({ ...x, role: x.role === 'owner' ? 'member' : 'owner' })))]), /NOT NULL/);
});

test('L1: a push without epoch on an account waiting for a rotation answers UPDATE_APP', async () => {
  const a = await account();
  await db.prepare('UPDATE accounts SET rotate_due = 1 WHERE id = ?1').bind(a.id).run();
  const r = await push(a, [rec()], { noEpoch: true });
  assert.equal(r.status, 409); assert.equal(r.body.code, 'UPDATE_APP');
  const p = await pull(a, { epochs: false });
  assert.equal(p.status, 409, 'a pull without epochs too'); assert.equal(p.body.code, 'UPDATE_APP');
  assert.equal((await pull(a)).status, 200, 'with epochs=1 it reads');
});

test('L2: the compaction allowance needs every replaces to name an older-epoch row, and is capped by their size', async () => {
  const b = await account();
  const bo = rec();
  await push(b, [bo]);
  const big = (await accRow(b.id)).bytes;
  await db.prepare('UPDATE accounts SET epoch = 1, records = 200000 WHERE id = ?1').bind(b.id).run();
  assert.equal((await push(b, [rec({ replaces: rid() })], { epoch: 1 })).status, 413, 'replaces naming nothing: no allowance');
  assert.equal((await push(b, [rec({ replaces: bo.rid }), rec({ replaces: rid() })], { epoch: 1 })).status, 413, 'one names nothing: no allowance');
  // Bytes: at the byte limit, a re-encryption bigger than the old row is over by more than the allowance.
  await db.prepare('UPDATE accounts SET records = 1, bytes = ?2 WHERE id = ?1').bind(b.id, 200 * 1024 * 1024).run();
  assert.equal((await push(b, [rec({ replaces: bo.rid, blob: blob(big * 3) })], { epoch: 1 })).status, 413, 'capped at the old rows\' bytes');
  assert.equal((await push(b, [rec({ replaces: bo.rid, blob: blob(Math.floor(big * 3 / 4) - 2) })], { epoch: 1 })).status, 200, 'within the old row\'s size');
});

test('L3: confirm needs the hk (and, for an owner invite, ok) grant at the current epoch, checked in the batch', async () => {
  const o = await account(), p = await account();
  const hh = await createHousehold(o);
  const t = crypto.randomBytes(32);
  const iv = await call('POST', '/api/household/invites', { token: o.token, body: { role: 'owner', name: '', tokenHash: b64u(crypto.createHash('sha256').update(t).digest()) } });
  await call('POST', `/api/household/invites/${iv.body.id}/accept`, { token: p.token, body: { token: b64u(t), mac: rnd(32), grants: [{ keyring: p.id, epoch: 0, grantee: o.id, wrapped: wrapped() }] } });
  // The confirming owner no longer holds ok (its grant went behind the server's back): the ok grant can't be stored.
  await db.prepare('DELETE FROM key_grants WHERE keyring = ?1 AND grantee = ?2').bind(`ok:${hh.id}`, o.id).run();
  const grants = [{ keyring: `hk:${hh.id}`, epoch: 0, grantee: p.id, wrapped: wrapped() }, { keyring: `ok:${hh.id}`, epoch: 0, grantee: p.id, wrapped: wrapped() }];
  const c = await call('POST', `/api/household/invites/${iv.body.id}/confirm`, { token: o.token, body: { grants } });
  assert.equal(c.status, 400, JSON.stringify(c.body)); assert.equal(c.body.code, 'GRANTS_INCOMPLETE');
  assert.equal(await db.prepare('SELECT 1 FROM household_members WHERE account_id = ?1').bind(p.id).first(), null, 'not a member');
  assert.equal((await db.prepare('SELECT state FROM household_invites WHERE id = ?1').bind(iv.body.id).first()).state, 'accepted');
});
