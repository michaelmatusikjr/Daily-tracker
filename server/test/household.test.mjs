// Households (3.0, no keys) end to end in Miniflare: create, invites (peek / accept / decline / revoke / confirm /
// reject, sign-up by link), the authorisation matrix of spaces, writer, quotas and seq of the target account,
// LAST_OWNER (also two owners at once), private records, an owner resetting a member's password, account and friend
// delete cascades, migration 0007 on a 0006 database, limits and the daily purge.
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
    modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }], modulesRoot: new URL('../..', import.meta.url).pathname,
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
const rid = () => rnd(32);
const dev = rnd(16);
const blob = (n = 60) => rnd(n);

async function call(method, path, { body, token, headers = {}, ip } = {}) {
  const r = await mf.dispatchFetch('https://push.local' + path, {
    method,
    headers: { Origin: ORIGIN, 'CF-Connecting-IP': ip || freshIp(), 'Content-Type': 'application/json', 'X-App-Api': '3', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}
let userN = 0;
async function account({ headers = { 'X-Register-Key': REGISTER_KEY } } = {}) {
  const u = { username: `hh${++userN}`, authKey: rnd(32), pwSalt: rnd(32), deviceName: 'iPhone' };
  const r = await call('POST', '/api/account/create', { body: u, headers });
  if (r.status !== 201) return { status: r.status, body: r.body };
  return { ...u, id: r.body.accountId, token: r.body.token, invited: r.body.invited };
}
const hhOf = async (a) => (await call('GET', '/api/household', { token: a.token })).body.household;
/** A new household with `a` as its owner. */
async function createHousehold(a) {
  const r = await call('POST', '/api/household', { token: a.token, body: { id: rnd(16) } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.household;
}
/** Invite + accept + confirm: `p` joins `owner`'s household as `role`. */
async function join(owner, p, role = 'member') {
  const token = crypto.randomBytes(32);
  const tokenHash = b64u(crypto.createHash('sha256').update(token).digest());
  const iv = await call('POST', '/api/household/invites', { token: owner.token, body: { role, name: 'Sam', tokenHash } });
  assert.equal(iv.status, 201, JSON.stringify(iv.body));
  const acc = await call('POST', `/api/household/invites/${iv.body.id}/accept`, { token: p.token, body: { token: b64u(token) } });
  assert.equal(acc.status, 200, JSON.stringify(acc.body));
  const c = await call('POST', `/api/household/invites/${iv.body.id}/confirm`, { token: owner.token, body: {} });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  return iv.body.id;
}
const push = (a, records, { space } = {}) => call('POST', `/api/sync/push${space ? '?space=' + space : ''}`, { token: a.token, body: { records } });
const pull = (a, { space, since = 0 } = {}) => call('GET', `/api/sync/pull?since=${since}${space ? '&space=' + space : ''}`, { token: a.token });
const rec = (o = {}) => ({ rid: rid(), t: Date.now() - 1000, dev, blob: blob(), ...o });
const accRow = (id) => db.prepare('SELECT * FROM accounts WHERE id = ?1').bind(id).first();

test('health and account: appApi 3, household', async () => {
  const h = await call('GET', '/api/health');
  assert.equal(h.body.appApi, 3);
  const a = await account();
  const g = await call('GET', '/api/account', { token: a.token });
  assert.equal(g.body.household, null);
  assert.ok(!('keyPair' in g.body));
  assert.deepEqual((await hhOf(a)), null);
});

test('create: one household per account, three spaces, already plain; no keys anywhere', async () => {
  const a = await account();
  assert.equal((await call('POST', '/api/household', { token: a.token, body: { id: 'short' } })).status, 400);
  const hh = await createHousehold(a);
  assert.equal(hh.role, 'owner');
  assert.ok(hh.spaces.items && hh.spaces.done && hh.spaces.owners);
  assert.deepEqual(hh.members.map((m) => [m.accountId, m.role]), [[a.id, 'owner']]);
  for (const k of ['keyrings', 'missing', 'mac']) assert.ok(!(k in hh), k + ' is gone');
  assert.ok(!('pub' in hh.members[0]));
  const spaces = (await db.prepare('SELECT * FROM hh_spaces WHERE household_id = ?1').bind(hh.id).all()).results;
  assert.equal(spaces.length, 3);
  assert.ok(spaces.every((x) => !('plain_at' in x)), 'no switch column (0013)');
  const r2 = await call('POST', '/api/household', { token: a.token, body: { id: rnd(16) } });
  assert.deepEqual([r2.status, r2.body.code], [409, 'IN_HOUSEHOLD']);
  assert.equal((await call('GET', '/api/account', { token: a.token })).body.household.role, 'owner');
  for (const p of ['/api/household/grants', '/api/household/keys/me']) assert.ok([404, 405].includes((await call('GET', p, { token: a.token })).status), p + ' is gone');
  assert.equal(await db.prepare("SELECT 1 FROM sqlite_master WHERE name IN ('key_grants', 'account_keys')").first(), null, 'no key tables');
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
  assert.deepEqual([ok.body.role, ok.body.name, ok.body.inviter.accountId, ok.body.inviter.username, 'pub' in ok.body.inviter], ['member', 'Sam', o.id, o.username, false]);
  for (const [t, i] of [[rnd(32), id], [b64u(token), rnd(16)], ['short', id]]) {
    const r = await peek(t, i);
    assert.equal(r.status, 403); assert.equal(r.body.code, 'INVITE_INVALID');
  }
  // Accept: the token only.
  const p = await account(), q = await account();
  assert.equal((await call('POST', `/api/household/invites/${id}/accept`, { token: p.token, body: {} })).status, 403, 'no token');
  const acc = await call('POST', `/api/household/invites/${id}/accept`, { token: p.token, body: { token: b64u(token) } });
  assert.equal(acc.status, 200); assert.equal(acc.body.state, 'accepted');
  const twice = await call('POST', `/api/household/invites/${id}/accept`, { token: q.token, body: { token: b64u(token) } });
  assert.equal(twice.status, 403); assert.equal(twice.body.code, 'INVITE_INVALID');
  assert.equal((await peek(b64u(token))).status, 403, 'used');
  // The owner sees the acceptance.
  const view = await hhOf(o);
  const inv = view.invites.find((x) => x.id === id);
  assert.deepEqual([inv.state, inv.accountId, inv.username], ['accepted', p.id, p.username]);
  // Reject.
  assert.equal((await call('POST', `/api/household/invites/${id}/reject`, { token: o.token })).status, 200);
  assert.equal((await call('POST', `/api/household/invites/${id}/confirm`, { token: o.token, body: {} })).body.code, 'INVITE_STATE');
  assert.equal(await hhOf(p), null, 'not in the household');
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
  // Confirm needs an accepted invite, and only an owner confirms.
  const c = await mk();
  assert.equal((await call('POST', `/api/household/invites/${c.id}/confirm`, { token: o.token, body: {} })).body.code, 'INVITE_STATE');
  assert.equal((await call('POST', `/api/household/invites/${c.id}/accept`, { token: q.token, body: { token: c.t } })).status, 200);
  assert.equal((await call('POST', `/api/household/invites/${c.id}/confirm`, { token: q.token, body: {} })).status, 403, 'not an owner');
  const good = await call('POST', `/api/household/invites/${c.id}/confirm`, { token: o.token, body: {} });
  assert.equal(good.status, 200);
  assert.equal((await call('POST', `/api/household/invites/${c.id}/confirm`, { token: o.token, body: {} })).body.code, 'INVITE_STATE', 'once');
  const qv = await hhOf(q);
  assert.equal(qv.role, 'member'); assert.equal(qv.spaces.owners, undefined, 'members never see the owners space');
  assert.equal(qv.invites, undefined);
  // In a household: no other household's invite can be accepted.
  const o2 = await account(); await createHousehold(o2);
  const t2 = crypto.randomBytes(32);
  const iv2 = await call('POST', '/api/household/invites', { token: o2.token, body: { role: 'member', name: '', tokenHash: b64u(crypto.createHash('sha256').update(t2).digest()) } });
  const in2 = await call('POST', `/api/household/invites/${iv2.body.id}/accept`, { token: q.token, body: { token: b64u(t2) } });
  assert.equal(in2.status, 409); assert.equal(in2.body.code, 'IN_HOUSEHOLD');
});

test('sign-up with X-Household-Invite: once per invite, invited = 1, counts against MAX_ACCOUNTS', async () => {
  const o = await account();
  await createHousehold(o);
  const t = crypto.randomBytes(32);
  const iv = await call('POST', '/api/household/invites', { token: o.token, body: { role: 'member', name: 'Kid', tokenHash: b64u(crypto.createHash('sha256').update(t).digest()) } });
  const hdr = { 'X-Household-Invite': `${iv.body.id}.${b64u(t)}` };
  assert.equal((await account({ headers: { 'X-Household-Invite': `${iv.body.id}.${rnd(32)}` } })).status, 403, 'wrong token');
  const k = await account({ headers: hdr });
  assert.ok(k.id && k.invited, JSON.stringify(k));
  assert.equal((await accRow(k.id)).invited, 1);
  const again = await account({ headers: hdr });
  assert.equal(again.status, 403, 'one sign-up per invite');
  // Still joins by the same link afterwards (accept with its own account).
  const acc = await call('POST', `/api/household/invites/${iv.body.id}/accept`, { token: k.token, body: { token: b64u(t) } });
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
  // Every pull has the same shape: writer, no epochs.
  assert.equal((await push(x, [rec()])).status, 200);
  const xr = await pull(x);
  assert.equal(xr.status, 200);
  assert.deepEqual([xr.body.records[0].writer, 'epoch' in xr.body.records[0], 'epoch' in xr.body, 'rotateDue' in xr.body], [null, false, false, false]);
  assert.equal((await db.prepare('SELECT epoch FROM records WHERE account_id = ?1').bind(x.id).first()).epoch, 0);
  // An old app's epoch field is ignored.
  assert.equal((await call('POST', '/api/sync/push', { token: x.token, body: { epoch: 7, records: [rec()] } })).status, 200);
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
  // The target's quota counts.
  await db.prepare('UPDATE accounts SET records = 200000 WHERE id = ?1').bind(m2.id).run();
  assert.equal((await push(o, [rec()], { space: m2.id })).status, 413);
  await db.prepare('UPDATE accounts SET records = 0 WHERE id = ?1').bind(m2.id).run();
  // Household space limits.
  await db.prepare('UPDATE hh_spaces SET records = 5000 WHERE id = ?1').bind(items).run();
  const full = await push(o, [rec()], { space: items });
  assert.equal(full.status, 413); assert.equal(full.body.error, 'Household storage is full');
  await db.prepare('UPDATE hh_spaces SET records = 1 WHERE id = ?1').bind(items).run();
  // Remove m: 403 everywhere for m; m's own sync goes on.
  assert.equal((await call('DELETE', `/api/household/members/${m.id}`, { token: m2.token, body: {} })).status, 403, 'a member can’t remove');
  const rm = await call('DELETE', `/api/household/members/${m.id}`, { token: o.token, body: {} });
  assert.equal(rm.status, 200, JSON.stringify(rm.body));
  for (const s of [items, done, o.id]) assert.equal((await pull(m, { space: s })).body.code, 'NOT_IN_HOUSEHOLD');
  assert.equal((await pull(o, { space: m.id })).body.code, 'NOT_IN_HOUSEHOLD');
  assert.equal((await push(o, [rec()], { space: m.id })).body.code, 'NOT_IN_HOUSEHOLD');
  assert.equal((await hhOf(m)), null);
  assert.equal((await push(m, [rec()])).status, 200);
  assert.equal((await pull(m)).status, 200);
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
  const a = call('POST', `/api/household/members/${o2.id}/role`, { token: o.token, body: { role: 'member' } });
  const b = call('POST', `/api/household/members/${o.id}/role`, { token: o2.token, body: { role: 'member' } });
  const [ra, rb] = await Promise.all([a, b]);
  assert.deepEqual([ra.status, rb.status].filter((s) => s === 200).length, 1, `${ra.status} ${rb.status}`);
  const owners = (await db.prepare("SELECT COUNT(*) AS n FROM household_members WHERE household_id = ?1 AND role = 'owner'").bind(hh.id).first()).n;
  assert.equal(owners, 1);
});

test('account delete and friend delete cascades', async () => {
  // A member deletes its account: membership goes, the owner sees one member.
  const o = await account(), m = await account();
  await createHousehold(o);
  await join(o, m);
  assert.equal((await call('DELETE', '/api/account', { token: m.token, body: { authKey: m.authKey } })).status, 200);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM household_members WHERE account_id = ?1').bind(m.id).first()).n, 0);
  assert.deepEqual((await hhOf(o)).members.map((x) => x.accountId), [o.id]);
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
  // An old session needs the password.
  const o3 = await account();
  await createHousehold(o3);
  await db.prepare('UPDATE sessions SET created_at = created_at - 1200000 WHERE account_id = ?1').bind(o3.id).run();
  assert.equal((await call('DELETE', '/api/household', { token: o3.token, body: {} })).status, 403);
  assert.equal((await call('DELETE', '/api/household', { token: o3.token, body: { authKey: o3.authKey } })).status, 200);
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
  const r = await call('POST', '/api/household', { token: a.token, body: { id: rnd(16) } });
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

test('daily purge: invites deleted 30 days after expiry; an acceptance never confirmed is rejected', async () => {
  const o = await account(), p = await account();
  await createHousehold(o);
  const t = crypto.randomBytes(32);
  const iv = await call('POST', '/api/household/invites', { token: o.token, body: { role: 'member', name: '', tokenHash: b64u(crypto.createHash('sha256').update(t).digest()) } });
  assert.equal((await call('POST', `/api/household/invites/${iv.body.id}/accept`, { token: p.token, body: { token: b64u(t) } })).status, 200);
  await db.prepare('UPDATE household_invites SET accepted_at = 1, expires_at = 2 WHERE id = ?1').bind(iv.body.id).run();
  const d = new Date(); d.setUTCHours(3, 0, 0, 0); if (d.getTime() < Date.now()) d.setUTCDate(d.getUTCDate() + 1);
  await (await mf.getWorker()).scheduled({ scheduledTime: d.getTime(), cron: '* * * * *' });
  assert.equal(await db.prepare('SELECT 1 FROM household_invites WHERE id = ?1').bind(iv.body.id).first(), null, 'deleted 30 days after expiry');
  assert.equal(await hhOf(p), null);
});

// ---------- QA fix round (730c226): H1, H2, M1, M4, L1, L2, L3 ----------
test('H2: private records: own account only, hidden from owners, never crossed by a plain write', async () => {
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
  // Validation: private is `true` or absent, one rid never both.
  const lone = await account();
  assert.equal((await push(lone, [rec({ private: 1 })])).status, 400);
  const same = rid();
  assert.equal((await push(lone, [rec({ rid: same, private: true }), rec({ rid: same })])).status, 400);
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
  const s = await account({ headers: { 'X-Household-Invite': `${iv.body.id}.${b64u(t)}` } });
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
  const s2 = await account({ headers: { 'X-Household-Invite': `${iv2.body.id}.${b64u(t2)}` } });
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


test('owner resets a member’s password: owners only, members only, same household, not self, proof, signed out everywhere, 10/day', async () => {
  const o = await account(), o2 = await account(), m = await account(), m2 = await account(), x = await account();
  await createHousehold(o);
  await join(o, o2, 'owner'); await join(o, m); await join(o, m2);
  const xo = await account(); await createHousehold(xo); await join(xo, x);
  const other = (await call('POST', '/api/account/login', { body: { username: m.username, authKey: m.authKey, deviceName: 'iPad' } })).body.token;
  const reset = (who, target, extra = {}) => call('POST', `/api/household/members/${target}/password`, { token: who.token, body: { newAuthKey: rnd(32), pwSalt: rnd(32), ...extra } });
  assert.equal((await reset(m2, m.id)).status, 403, 'a member can’t');
  assert.equal((await reset(o, o.id)).status, 400, 'not your own');
  assert.equal((await reset(o, x.id)).status, 404, 'another household');
  assert.equal((await reset(o, rnd(16))).status, 404, 'nobody');
  assert.equal((await reset(o, m.id, { pwSalt: 'x' })).status, 400);
  // An old session needs the owner's own password.
  await db.prepare('UPDATE sessions SET created_at = created_at - 1200000 WHERE account_id = ?1').bind(o.id).run();
  assert.equal((await reset(o, m.id)).status, 403);
  assert.equal((await reset(o, m.id, { authKey: rnd(32) })).status, 403, 'wrong password');
  const k = rnd(32), salt = rnd(32);
  const r = await call('POST', `/api/household/members/${m.id}/password`, { token: o.token, body: { newAuthKey: k, pwSalt: salt, authKey: o.authKey } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await call('GET', '/api/account', { token: m.token })).status, 401, 'signed out');
  assert.equal((await call('GET', '/api/account', { token: other })).status, 401, 'everywhere');
  assert.equal((await call('POST', '/api/account/login', { body: { username: m.username, authKey: m.authKey, deviceName: 'x' } })).status, 401, 'the old password is gone');
  const li = await call('POST', '/api/account/login', { body: { username: m.username, authKey: k, deviceName: 'x' } });
  assert.equal(li.status, 200);
  assert.equal((await call('POST', '/api/account/salt', { body: { username: m.username } })).body.salt, salt);
  assert.ok(await hhOf({ token: li.body.token }), 'still in the household');
  // Never an owner: a co-owner can't take over another owner's account.
  const ro = await reset(o2, o.id);
  assert.equal(ro.status, 403); assert.equal(ro.body.code, 'NOT_A_MEMBER');
  assert.equal((await call('POST', '/api/account/login', { body: { username: o.username, authKey: o.authKey, deviceName: 'x' } })).status, 200, 'the owner’s password is unchanged');
  // 10 per household per day.
  for (let i = 0; i < 9; i++) assert.equal((await reset(o2, m2.id)).status, 200);
  assert.equal((await reset(o2, m2.id)).status, 429);
});
