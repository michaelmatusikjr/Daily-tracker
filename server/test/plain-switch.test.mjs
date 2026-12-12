// The encryption switch (docs/sync/plain-switch.md, server 2.9.0) in Miniflare: converting the own account (private rows,
// writer kept, old rows moved to records_e2e), the seq guard and completeness check, who may convert, pull and push of
// a switched space (plain=1 / plain: true, UPDATE_APP, NOT_PLAIN), household spaces, rotations after a switch, deletes.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';

const ORIGIN = 'https://app.example.org';
const REGISTER_KEY = 'test-register-key-0123456789';
const split = (sql) => sql.replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
const SCHEMA = split(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
let mf, db;
let ipN = 0;
const freshIp = () => `41.${(ipN >> 8) & 255}.${ipN & 255}.${(ipN++ % 250) + 1}`;

before(async () => {
  mf = new Miniflare({
    modules: true,
    modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    scriptPath: new URL('../src/index.js', import.meta.url).pathname,
    compatibilityDate: '2026-07-01',
    d1Databases: ['DB'],
    bindings: { ALLOWED_ORIGINS: ORIGIN, REGISTER_KEY, MAX_ACCOUNTS: '200', MAX_HOUSEHOLDS: '100' },
  });
  db = await mf.getD1Database('DB');
  for (const s of SCHEMA) await db.prepare(s).run();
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
  const u = { username: `pl${++userN}`, authKey: rnd(32), wrappedPw: rnd(60), pwSalt: rnd(32), keyAuth: rnd(32), deviceName: 'iPhone' };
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


const pushP = (a, records, { space } = {}) => call('POST', `/api/sync/push${space ? '?space=' + space : ''}`, { token: a.token, body: { epoch: 0, plain: true, records } });
const pullP = (a, { space, since = 0 } = {}) => call('GET', `/api/sync/pull?since=${since}&epochs=1&plain=1${space ? '&space=' + space : ''}`, { token: a.token });
const plainBlob = (o) => b64u(Buffer.from(JSON.stringify(o)));
const plainRid = (k, priv = false) => b64u(crypto.createHash('sha256').update(`daily-tracker/plain/${priv ? 'q' : 'p'}|${k}`).digest());
/** Converts every row of the space as read from a full pull: each row keeps its t / dev / private. */
async function convertAll(a, { space, skip = [], seq: seqOver } = {}) {
  const p = await pull(a, { space });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  const records = p.body.records.filter((r) => !skip.includes(r.rid)).map((r, i) => ({ rid: plainRid(`k${i}/${r.rid}`, !!r.private), t: r.t, dev: r.dev, blob: plainBlob({ k: `k${i}`, v: null, t: r.t, dev: r.dev }), ...(r.private ? { private: true } : {}), from: r.rid }));
  return call('POST', `/api/sync/convert${space ? '?space=' + space : ''}`, { token: a.token, body: { seq: seqOver ?? p.body.seq, records, skip } });
}

test('health: plainApi', async () => {
  assert.equal((await call('GET', '/api/health')).body.plainApi, 1);
});

test('own account: converts, keeps private and writer, moves the old rows, then only plain reads and writes', async () => {
  const a = await account();
  const r1 = rec(), r2 = rec(), r3 = { ...rec(), private: true };
  assert.equal((await push(a, [r1, r2, r3])).status, 200);
  // An unswitched space says plain: false to an app that asks, nothing to one that doesn't.
  assert.equal((await pullP(a)).body.plain, false);
  assert.equal((await pull(a)).body.plain, undefined);
  const before = await accRow(a.id);
  const c = await convertAll(a);
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.equal(c.body.converted, 3);
  const after = await accRow(a.id);
  assert.ok(after.plain_at > 0);
  assert.equal(after.seq, before.seq + 3);
  assert.equal(after.records, 3);
  const moved = (await db.prepare('SELECT rid, private, blob FROM records_e2e WHERE account_id = ?1 ORDER BY rid').bind(a.id).all()).results;
  assert.deepEqual(moved.map((x) => x.rid), [r1.rid, r2.rid, r3.rid].sort());
  assert.equal(moved.find((x) => x.rid === r1.rid).blob, r1.blob, 'unchanged');
  const now = (await db.prepare('SELECT rid, epoch, private FROM records WHERE account_id = ?1').bind(a.id).all()).results;
  assert.equal(now.length, 3);
  assert.equal(now.filter((x) => x.private).length, 1);
  assert.ok(now.every((x) => x.epoch === 0 && ![r1.rid, r2.rid, r3.rid].includes(x.rid)));
  // Reads: plain=1 needed.
  const old = await pull(a);
  assert.equal(old.status, 409); assert.equal(old.body.code, 'UPDATE_APP');
  const p = await pullP(a);
  assert.equal(p.status, 200);
  assert.equal(p.body.plain, true);
  assert.equal(p.body.records.length, 3);
  assert.equal(p.body.records.filter((x) => x.private).length, 1);
  // Writes: plain only, no replaces.
  const w = await push(a, [rec()]);
  assert.equal(w.status, 409); assert.equal(w.body.code, 'UPDATE_APP');
  const w2 = await pushP(a, [rec({ blob: plainBlob({ k: 'x', v: null, t: 1, dev }) })]);
  assert.equal(w2.status, 200, JSON.stringify(w2.body)); assert.equal(w2.body.accepted, 1);
  assert.equal((await pushP(a, [rec({ replaces: rid() })])).status, 400);
  // The old shared rows can still be checked by the account's own devices (keys kept after a sign-in).
  const smp = await call('GET', '/api/sync/e2e-sample', { token: a.token });
  assert.equal(smp.status, 200);
  assert.deepEqual(smp.body.records.map((x) => x.rid).sort(), [r1.rid, r2.rid].sort());
  assert.equal((await call('GET', '/api/sync/e2e-sample', {})).status, 401);
  // Twice: refused.
  const again = await call('POST', '/api/sync/convert', { token: a.token, body: { seq: 0, records: [], skip: [] } });
  assert.equal(again.status, 409); assert.equal(again.body.code, 'PLAIN');
  // An unswitched account refuses a plain write.
  const b = await account();
  const np = await pushP(b, [rec()]);
  assert.equal(np.status, 409); assert.equal(np.body.code, 'NOT_PLAIN');
});

test('convert: the seq must be current and every row named once', async () => {
  const a = await account();
  const r1 = rec(), r2 = rec();
  await push(a, [r1, r2]);
  const stale = await convertAll(a, { seq: 999 });
  assert.equal(stale.status, 409); assert.equal(stale.body.code, 'CHANGED');
  const p = await pull(a);
  const one = { rid: plainRid('a'), t: r1.t, dev: r1.dev, blob: plainBlob({ k: 'a', v: null, t: r1.t, dev }), from: r1.rid };
  const missing = await call('POST', '/api/sync/convert', { token: a.token, body: { seq: p.body.seq, records: [one], skip: [] } });
  assert.equal(missing.status, 409, 'r2 not named');
  const twice = await call('POST', '/api/sync/convert', { token: a.token, body: { seq: p.body.seq, records: [one], skip: [r1.rid, r2.rid] } });
  assert.equal(twice.status, 400);
  const badT = await call('POST', '/api/sync/convert', { token: a.token, body: { seq: p.body.seq, records: [{ ...one, t: one.t + 1 }], skip: [r2.rid] } });
  assert.equal(badT.status, 400, 'time must stay');
  const priv = await call('POST', '/api/sync/convert', { token: a.token, body: { seq: p.body.seq, records: [{ ...one, private: true }], skip: [r2.rid] } });
  assert.equal(priv.status, 400, 'kind must stay');
  assert.equal((await accRow(a.id)).plain_at, null, 'nothing written');
  // Skipping an unreadable row: it stays in records_e2e only.
  const ok = await call('POST', '/api/sync/convert', { token: a.token, body: { seq: p.body.seq, records: [one], skip: [r2.rid] } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal((await pullP(a)).body.records.length, 1);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM records_e2e WHERE account_id = ?1').bind(a.id).first()).n, 2);
  // A write that lands between the pull and the convert: refused as CHANGED.
  const b = await account();
  await push(b, [rec()]);
  const pb = await pull(b);
  await push(b, [rec()]);
  const recs = pb.body.records.map((r) => ({ rid: plainRid(r.rid), t: r.t, dev: r.dev, blob: plainBlob({ k: r.rid, t: r.t, dev }), from: r.rid }));
  const late = await call('POST', '/api/sync/convert', { token: b.token, body: { seq: pb.body.seq, records: recs, skip: [] } });
  assert.equal(late.status, 409);
});

test('an empty account switches too', async () => {
  const a = await account();
  const c = await convertAll(a);
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.equal((await pullP(a)).body.plain, true);
});

test('households: owners convert the spaces, members and other accounts can’t; writer kept; rotations after a switch', async () => {
  const o = await account(), m = await account();
  const hh = await createHousehold(o);
  await join(o, m, 'member');
  const items = hh.spaces.items, done = hh.spaces.done;
  assert.equal((await push(o, [rec(), rec()], { space: items })).status, 200);
  assert.equal((await push(m, [rec()], { space: done })).status, 200);
  assert.equal((await push(o, [rec()], { space: done })).status, 200);
  // An owner writes into the member's account.
  assert.equal((await push(o, [rec()], { space: m.id })).status, 200);
  // The member can't convert household spaces, the owner can't convert the member's account.
  assert.equal((await convertAll(m, { space: done })).status, 403);
  assert.equal((await convertAll(o, { space: m.id })).status, 403);
  const writers = async (sp) => (await db.prepare('SELECT writer FROM records WHERE account_id = ?1 ORDER BY t, writer').bind(sp).all()).results.map((x) => x.writer).sort();
  const wDone = await writers(done);
  assert.equal((await convertAll(o, { space: done })).status, 200);
  assert.deepEqual(await writers(done), wDone, 'each row keeps who wrote it');
  assert.equal((await convertAll(o, { space: items })).status, 200);
  // The member converts its own account: the owner's row keeps the owner as writer.
  const wM = await writers(m.id);
  assert.equal((await convertAll(m)).status, 200);
  assert.deepEqual(await writers(m.id), wM);
  assert.equal((await pullP(o, { space: m.id })).body.plain, true);
  const op = await pull(o, { space: m.id });
  assert.equal(op.status, 409); assert.equal(op.body.code, 'UPDATE_APP');
  // Members write to a switched done space as plain; an encrypted write is refused.
  assert.equal((await pushP(m, [rec()], { space: done })).status, 200);
  assert.equal((await push(m, [rec()], { space: done })).status, 409);
  // A rotation after the switch: no old rows to re-encrypt, and plain writes still go.
  assert.equal((await rotate(o, `hk:${hh.id}`, [o.id, m.id])).status, 200);
  const k = (await hhOf(o)).keyrings.find((x) => x.id === `hk:${hh.id}`);
  assert.equal(k.epoch, 1); assert.equal(k.oldRows, 0);
  assert.equal((await pullP(o, { space: items })).body.oldRows, 0);
  assert.equal((await pushP(o, [rec()], { space: items })).status, 200);
});

test('deleting a switched account removes its moved rows too', async () => {
  const a = await account();
  await push(a, [rec()]);
  assert.equal((await convertAll(a)).status, 200);
  const d = await call('DELETE', '/api/account', { token: a.token, body: { authKey: a.authKey } });
  assert.ok(d.status === 200 || d.status === 204, JSON.stringify(d.body));
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM records_e2e WHERE account_id = ?1').bind(a.id).first()).n, 0);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1').bind(a.id).first()).n, 0);
});

test('migration 0012 adds the columns and the table to a 0011 database', async () => {
  const mig = split(readFileSync(new URL('../migrations/0012_plain_switch.sql', import.meta.url), 'utf8'));
  const pre = SCHEMA.filter((s) => !/records_e2e/.test(s)).map((s) => s.replace(/,\s*plain_at\s+INTEGER\b/g, ''));
  assert.ok(pre.every((s) => !/plain_at/.test(s)));
  const m2 = new Miniflare({ modules: true, script: 'export default { fetch(){ return new Response("") } }', compatibilityDate: '2026-07-01', d1Databases: ['D'] });
  try {
    const d = await m2.getD1Database('D');
    for (const s of pre) await d.prepare(s).run();
    for (const s of mig) await d.prepare(s).run();
    for (const t of ['accounts', 'hh_spaces']) assert.ok((await d.prepare(`PRAGMA table_info(${t})`).all()).results.some((c) => c.name === 'plain_at'), t);
    assert.ok((await d.prepare('PRAGMA table_info(records_e2e)').all()).results.some((c) => c.name === 'moved_at'));
  } finally { await m2.dispose(); }
});
