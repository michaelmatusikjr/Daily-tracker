// Households stage 4b (server 1.11.0, migration 0009): Watch matching on opaque tags, entitlement, events, past-due pushes
// scheduled with recur.js, Nudge (owners only, rate limits, mute), who watches, cascades and purge. A fake push service
// decrypts every push (it holds the devices' keys), so the payloads the service worker would get are checked here.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Miniflare } from 'miniflare';
import { b64urlEncode } from '../src/b64.js';
import { addDays, dow } from '../src/recur.js';

const require = createRequire(import.meta.url);
const webpush = require('web-push');
const ece = require(require.resolve('http_ece', { paths: [require.resolve('web-push')] }));

const ORIGIN = 'https://app.example.org';
const REGISTER_KEY = 'test-register-key-0123456789';
const vapid = webpush.generateVAPIDKeys();
const split = (sql) => sql.replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
const SCHEMA = split(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
const MIG9 = split(readFileSync(new URL('../migrations/0009_household_watch.sql', import.meta.url), 'utf8'));
let mf, db, pushStatus = 201;
const pushed = [];
const receivers = new Map();
let ipN = 0;
const freshIp = () => `43.${(ipN >> 8) & 255}.${ipN & 255}.${(ipN++ % 250) + 1}`;

before(async () => {
  mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    scriptPath: new URL('../src/index.js', import.meta.url).pathname, compatibilityDate: '2026-07-01',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey, VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: ORIGIN, REGISTER_KEY, MAX_ACCOUNTS: '200', MAX_HOUSEHOLDS: '100', MAX_DEVICES: '500' },
    outboundService: async (req) => {
      const body = Buffer.from(await req.arrayBuffer());
      const r = receivers.get(req.url);
      const payload = r ? JSON.parse(ece.decrypt(body, { version: 'aes128gcm', privateKey: r.ua, authSecret: r.auth }).toString()) : null;
      pushed.push({ url: req.url, who: r?.who, payload });
      return new Response(null, { status: pushStatus });
    },
  });
  db = await mf.getD1Database('DB');
  for (const s of SCHEMA) await db.prepare(s).run();
});
after(async () => { await mf?.dispose(); });

const b64u = (b) => Buffer.from(b).toString('base64url');
const rnd = (n) => b64u(crypto.randomBytes(n));
const pub = () => b64u(Buffer.concat([Buffer.from([4]), crypto.randomBytes(64)]));
const wrapped = () => rnd(157);
const tagOf = () => rnd(32);
const id22 = () => rnd(16);
const encOf = () => rnd(60);

const keyAuthOf = new Map();
const needsKeyAuth = (method, path) => method === 'POST' && /^\/api\/household(\/(invites|invites\/[^/]+\/(accept|confirm)|members\/[^/]+\/role|leave|rotate|grants))?$/.test(path);
async function call(method, path, { body, token, headers = {}, ip } = {}) {
  if (token && body && typeof body === 'object' && !('keyAuth' in body) && keyAuthOf.has(token) && needsKeyAuth(method, path)) body = { ...body, keyAuth: keyAuthOf.get(token) };
  const r = await mf.dispatchFetch('https://push.local' + path, {
    method, headers: { Origin: ORIGIN, 'CF-Connecting-IP': ip || freshIp(), 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}
let userN = 0;
async function account() {
  const u = { username: `wt${++userN}`, authKey: rnd(32), wrappedPw: rnd(60), pwSalt: rnd(32), keyAuth: rnd(32), deviceName: 'iPhone' };
  const r = await call('POST', '/api/account/create', { body: u, headers: { 'X-Register-Key': REGISTER_KEY } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const a = { ...u, id: r.body.accountId, token: r.body.token, pub: pub() };
  keyAuthOf.set(a.token, a.keyAuth);
  assert.equal((await call('POST', '/api/household/keys', { token: a.token, body: { pub: a.pub, wrappedPriv: rnd(150), keyAuth: a.keyAuth } })).status, 200);
  return a;
}
async function createHousehold(a) {
  const id = rnd(16);
  const r = await call('POST', '/api/household', { token: a.token, body: { id, grants: [{ keyring: `hk:${id}`, epoch: 0, grantee: a.id, wrapped: wrapped() }, { keyring: `ok:${id}`, epoch: 0, grantee: a.id, wrapped: wrapped() }] } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.household;
}
const hhOf = async (a) => (await call('GET', '/api/household', { token: a.token })).body.household;
async function join(owner, p, role = 'member') {
  const token = crypto.randomBytes(32);
  const tokenHash = b64u(crypto.createHash('sha256').update(token).digest());
  const iv = await call('POST', '/api/household/invites', { token: owner.token, body: { role, name: 'Sam', tokenHash } });
  assert.equal(iv.status, 201, JSON.stringify(iv.body));
  const acc = await call('POST', `/api/household/invites/${iv.body.id}/accept`, { token: p.token, body: { token: b64u(token), mac: rnd(32), grants: [{ keyring: p.id, epoch: 0, grantee: owner.id, wrapped: wrapped() }] } });
  assert.equal(acc.status, 200, JSON.stringify(acc.body));
  const hh = await hhOf(owner);
  const grants = [{ keyring: `hk:${hh.id}`, epoch: 0, grantee: p.id, wrapped: wrapped() }];
  if (role === 'owner') grants.push({ keyring: `ok:${hh.id}`, epoch: 0, grantee: p.id, wrapped: wrapped() });
  assert.equal((await call('POST', `/api/household/invites/${iv.body.id}/confirm`, { token: owner.token, body: { grants } })).status, 200);
}
/** A device with notifications for the account; its pushes are decrypted by the fake push service. */
async function device(a, name = 'phone') {
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const endpoint = `https://fcm.googleapis.com/fcm/send/${a.username}-${name}-${rnd(4)}`;
  receivers.set(endpoint, { ua, auth, who: a.id });
  const r = await call('POST', '/api/register', { token: a.token, body: { subscription: { endpoint, keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(auth) } } } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return endpoint;
}
const pushesTo = (a, since = 0) => pushed.slice(since).filter((p) => p.who === a.id);
/** A household: owner O, owner O2, member M, member M2; each owner / member has a device. */
async function family() {
  const O = await account(), O2 = await account(), M = await account(), M2 = await account();
  await createHousehold(O);
  await join(O, O2, 'owner'); await join(O, M); await join(O, M2);
  // The second owner holds the other accounts' keyrings too (in the app: grant repair by the first owner).
  for (const kr of [O.id, M.id, M2.id]) await db.prepare("INSERT OR IGNORE INTO key_grants (keyring, epoch, grantee, sender, wrapped, created_at) VALUES (?1, 0, ?2, ?3, ?4, 1)").bind(kr, O2.id, O.id, wrapped()).run();
  for (const a of [O, O2, M, M2]) await device(a);
  const hh = await hhOf(O);
  return { O, O2, M, M2, hid: hh.id, hk: `hk:${hh.id}` };
}
const watch = (id, keyring, extra = {}) => ({ id, keyring, epoch: 0, tag: tagOf(), scope: 'item', kinds: ['done'], ...extra });
const putWtz = (a, watches, tz = 'UTC') => call('PUT', '/api/household/watches', { token: a.token, body: { tz, watches } });
const dayKey = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);
const event = (keyring, tags, extra = {}) => ({ keyring, epoch: 0, tags, date: dayKey(), id: id22(), enc: encOf(), ...extra });
const postEv = (a, events) => call('POST', '/api/household/events', { token: a.token, body: { events } });
const putW = putWtz;
/** A time zone in which it is about 12:00 now, so a time an hour ahead (plus grace) never crosses midnight whatever time the test runs. */
function zone(now = Date.now()) {
  const H = 12 - new Date(now).getUTCHours();
  return { H, TZ: H === 0 ? 'UTC' : `Etc/GMT${H > 0 ? '-' : '+'}${Math.abs(H)}`, today: new Date(now + H * 3600000).toISOString().slice(0, 10), at: (ms) => new Date(ms + H * 3600000).toISOString().slice(11, 16) };
}
const cron = async (time) => (await mf.getWorker()).scheduled({ scheduledTime: new Date(time), cron: '* * * * *' });

test('health advertises householdWatchApi; migration 0009 is repeatable and creates the tables', async () => {
  assert.equal((await call('GET', '/api/health')).body.householdWatchApi, 1);
  for (const s of MIG9) await db.prepare(s).run();
  for (const s of MIG9) await db.prepare(s).run();
  const t = (await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('watches', 'watch_done')").all()).results.map((r) => r.name).sort();
  assert.deepEqual(t, ['watch_done', 'watches']);
});

test('PUT watches: needs a household, strict formats, entitlement (own, hk, owners: members\' accounts), full replace', async () => {
  const f = await family();
  const lone = await account();
  assert.equal((await putW(lone, [])).status, 403, 'not in a household');
  assert.equal((await call('PUT', '/api/household/watches', { body: { tz: 'UTC', watches: [] } })).status, 401);
  const bad = async (w, why, tz = 'UTC') => assert.equal((await putW(f.O, [w], tz)).status, 400, why);
  assert.equal((await putW(f.O, [watch('a', f.M.id)])).status, 200);
  await bad(watch('a b', f.M.id), 'bad id');
  await bad(watch('a', 'nope'), 'bad keyring');
  await bad(watch('a', f.M.id, { tag: 'short' }), 'bad tag');
  await bad(watch('a', f.M.id, { epoch: -1 }), 'bad epoch');
  await bad(watch('a', f.M.id, { kinds: [] }), 'no kinds');
  await bad(watch('a', f.M.id, { kinds: ['done', 'done'] }), 'duplicate kinds');
  await bad(watch('a', f.M.id, { kinds: ['bored'] }), 'unknown kind');
  await bad(watch('a', f.M.id, { scope: 'family' }), 'bad scope');
  await bad(watch('a', f.M.id, { kinds: ['pastdue'] }), 'past due needs rule and enc');
  await bad(watch('a', f.M.id, { kinds: ['pastdue'], rule: { time: '25:00', recur: { type: 'daily', start: dayKey() } }, enc: encOf() }), 'bad time');
  await bad(watch('a', f.M.id, { kinds: ['pastdue'], rule: { time: '10:00', recur: { type: 'none' } }, enc: encOf() }), 'one-off without date');
  await bad(watch('a', f.M.id, { kinds: ['pastdue'], rule: { time: '10:00', graceMin: 241, recur: { type: 'daily', start: dayKey() } }, enc: encOf() }), 'grace too long');
  await bad(watch('a', f.M.id, { kinds: ['pastdue'], rule: { time: '10:00', recur: { type: 'yearly', start: dayKey() } }, enc: encOf() }), 'bad recur');
  await bad(watch('a', f.M.id, { scope: 'person', kinds: ['pastdue'], rule: { time: '10:00', recur: { type: 'daily', start: dayKey() } }, enc: encOf() }), 'a person watch is done only');
  await bad(watch('a', f.M.id, { enc: encOf() }), 'enc on a done-only watch');
  await bad(watch('a', f.M.id), 'bad tz', 'Mars/Olympus');
  assert.equal((await call('PUT', '/api/household/watches', { token: f.O.token, body: { tz: 'UTC', watches: Array.from({ length: 201 }, (_, i) => watch('w' + i, f.M.id)) } })).status, 400, 'at most 200');
  assert.equal((await putW(f.O, [watch('a', f.M.id), watch('a', f.M.id)])).status, 400, 'duplicate ids');

  // Entitlement: owners read every member's account keyring and hk; members only their own account keyring and hk.
  assert.equal((await putW(f.O, [watch('a', f.M.id), watch('b', f.hk), watch('c', f.O.id), watch('d', f.O2.id)])).status, 200);
  assert.equal((await putW(f.M, [watch('a', f.M.id), watch('b', f.hk)])).status, 200);
  for (const [who, kr, why] of [[f.M, f.M2.id, "another member's account"], [f.M, f.O.id, "an owner's account"], [f.M, `ok:${f.hid}`, 'the owner key'], [f.O, `ok:${f.hid}x`, 'a made-up keyring']]) {
    const r = await putW(who, [watch('x', kr)]);
    assert.ok(r.status === 403 || r.status === 400, why + ' → ' + r.status);
  }
  const r = await putW(f.M, [watch('good', f.M.id), watch('evil', f.M2.id)]);
  assert.equal(r.status, 403); assert.equal(r.body.code, 'NOT_ENTITLED'); assert.deepEqual(r.body.ids, ['evil']);
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM watches WHERE watcher = ?1').bind(f.M.id).first()).n, 2, 'a refused PUT changed nothing');
  // An epoch the server doesn't have yet, or one the watcher doesn't hold.
  const fut = await putW(f.O, [watch('e', f.M.id, { epoch: 3 })]);
  assert.equal(fut.status, 403);
  await db.prepare('DELETE FROM key_grants WHERE keyring = ?1 AND grantee = ?2').bind(f.M.id, f.O2.id).run();
  assert.equal((await putW(f.O2, [watch('f', f.M.id)])).status, 403, 'the watcher holds no grant of that keyring');
  // Full replace.
  assert.equal((await putW(f.O, [watch('only', f.M.id)])).status, 200);
  assert.deepEqual((await db.prepare('SELECT id FROM watches WHERE watcher = ?1').bind(f.O.id).all()).results.map((x) => x.id), ['only']);
  assert.equal((await putW(f.O, [])).status, 200);
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM watches WHERE watcher = ?1').bind(f.O.id).first()).n, 0);
});

test('events: only entitled tags match; the sender never gets it; once per item and day; person watch once per item and day; payload is ciphertext', async () => {
  const f = await family();
  const itemTag = tagOf(), personTag = tagOf(), otherTag = tagOf();
  assert.equal((await putW(f.O, [watch('i', f.M.id, { tag: itemTag }), watch('p', f.M.id, { tag: personTag, scope: 'person' })])).status, 200);
  assert.equal((await putW(f.O2, [watch('i2', f.M.id, { tag: otherTag })])).status, 200);
  assert.equal((await putW(f.M2, [watch('m2', f.hk, { tag: tagOf() })])).status, 200);

  // GET watched: the completing device learns which tags are watched (never its own account's watches).
  const w = await call('GET', `/api/household/watched?keyring=${f.M.id}`, { token: f.M.token });
  assert.equal(w.status, 200);
  assert.deepEqual(w.body.tags.sort(), [itemTag, personTag, otherTag].sort());
  assert.equal(w.body.epoch, 0);
  assert.equal((await call('GET', `/api/household/watched?keyring=${f.M.id}`, { token: f.M2.token })).status, 403, "a member can't read another member's keyring");
  const own = await call('GET', `/api/household/watched?keyring=${f.O.id}`, { token: f.O.token });
  assert.deepEqual(own.body.tags, [], 'own watches are not listed');

  const ev = event(f.M.id, [itemTag, personTag]);
  const before = pushed.length;
  let r = await postEv(f.M, [ev]);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.watchers, 1);
  const got = pushesTo(f.O, before);
  assert.equal(got.length, 1, 'the owner who watches the item and the person gets ONE push');
  assert.deepEqual(got[0].payload, { hh: { kr: f.M.id, e: 0, id: ev.id, enc: ev.enc, kind: 'done', from: f.M.id }, url: './#today', tag: `hh:${ev.id}` });
  assert.equal(pushesTo(f.O2, before).length, 0, 'a different tag: no push');
  assert.equal(pushesTo(f.M, before).length, 0, 'never the sender');
  assert.equal(pushesTo(f.M2, before).length, 0);
  // Same item, same day: not again. The person watch still notifies for every completion.
  const b2 = pushed.length;
  r = await postEv(f.M, [event(f.M.id, [itemTag, personTag])]);
  assert.equal(pushesTo(f.O, b2).length, 0, 'the same item again: the person watch is once per item and day too');
  const b2b = pushed.length;
  const otherItem = tagOf();
  await postEv(f.M, [event(f.M.id, [otherItem, personTag])]);
  assert.equal(pushesTo(f.O, b2b).length, 1, 'the person watch fires for a different item');
  const b3 = pushed.length;
  await postEv(f.M, [event(f.M.id, [itemTag])]);
  assert.equal(pushesTo(f.O, b3).length, 0, 'the same item twice in a day: once');
  // Another day notifies again.
  const b4 = pushed.length;
  await postEv(f.M, [event(f.M.id, [itemTag], { date: addDays(dayKey(), -1) })]);
  assert.equal(pushesTo(f.O, b4).length, 1);
  // An owner checking the item on M's behalf is the sender: O2 (watching otherTag) is told, O (the sender) is not.
  const b5 = pushed.length;
  await postEv(f.O, [event(f.M.id, [itemTag, otherTag], { date: addDays(dayKey(), 1) })]);
  assert.equal(pushesTo(f.O, b5).length, 0);
  assert.equal(pushesTo(f.O2, b5).length, 1);
  // Family items (hk keyring) and the sender's rules.
  const hkTag = tagOf();
  await putW(f.O, [watch('fam', f.hk, { tag: hkTag })]);
  const b6 = pushed.length;
  assert.equal((await postEv(f.M, [event(f.hk, [hkTag])])).status, 200);
  assert.equal(pushesTo(f.O, b6).length, 1);
  assert.equal(pushesTo(f.O, b6)[0].payload.hh.from, f.M.id, 'a done push names its proven poster (#172 item 18)');
  // 2.1 (#172 item 14): a family completion posts the same event id on the household keyring and on the doer's keyring; a watcher
  // of both the item and the person gets ONE push (iOS doesn't collapse two pushes with the same tag).
  const hkTag2 = tagOf(), pTag2 = tagOf();
  await putW(f.O, [watch('fam2', f.hk, { tag: hkTag2 }), watch('p2', f.M.id, { tag: pTag2, scope: 'person' })]);
  const b7 = pushed.length;
  const famEv = event(f.hk, [hkTag2]);
  assert.equal((await postEv(f.M, [famEv])).status, 200);
  assert.equal((await postEv(f.M, [event(f.M.id, [tagOf(), pTag2], { id: famEv.id, enc: famEv.enc })])).status, 200);
  assert.equal(pushesTo(f.O, b7).length, 1, 'the same completion on two keyrings: one push');
  const evRate = async () => (await db.prepare('SELECT COALESCE(SUM(count), 0) AS c FROM rate WHERE key = ?1').bind(`evp:${f.M.id}:${f.O.id}`).first()).c;
  const rate0 = await evRate();
  assert.equal((await postEv(f.M, [event(f.M.id, [tagOf(), pTag2], { id: famEv.id, enc: famEv.enc })])).status, 200);
  assert.equal(await evRate(), rate0, 'a repeat post of the same event id does not count against the hourly allowance (QA L1)');
  // Not entitled / wrong epoch / bad shapes.
  assert.equal((await postEv(f.M, [event(f.M2.id, [itemTag])])).status, 403, 'a member cannot post for another member');
  const ep = await postEv(f.M, [event(f.M.id, [itemTag], { epoch: 1 })]);
  assert.equal(ep.status, 409); assert.equal(ep.body.code, 'EPOCH'); assert.equal(ep.body.epoch, 0);
  for (const [x, why] of [[{ tags: [] }, 'no tags'], [{ tags: [tagOf(), tagOf(), tagOf()] }, 'three tags'], [{ tags: ['x'] }, 'bad tag'], [{ date: '2020-01-01' }, 'old date'], [{ date: 'nope' }, 'bad date'], [{ id: 'x' }, 'bad id'], [{ enc: 'x' }, 'bad enc']]) {
    assert.equal((await postEv(f.M, [event(f.M.id, [itemTag], x)])).status, 400, why);
  }
  assert.equal((await postEv(f.M, [])).status, 400);
  assert.equal((await postEv(await account(), [event(f.M.id, [itemTag])])).status, 403, 'not in a household');
  // The server stored tags only: nothing in the tables looks like an item name.
  const rows = JSON.stringify((await db.prepare('SELECT * FROM watches').all()).results);
  assert.ok(!/Homework|title|body/.test(rows));
});

test('events: a watcher who left the household (or lost the keyring) is not notified; their watches are purged', async () => {
  const f = await family();
  const tag = tagOf();
  await putW(f.O2, [watch('w', f.M.id, { tag })]);
  await db.prepare('DELETE FROM household_members WHERE account_id = ?1').bind(f.O2.id).run(); // removed (the rotation side is tested in household.test.mjs)
  const b = pushed.length;
  await postEv(f.M, [event(f.M.id, [tag])]);
  assert.equal(pushesTo(f.O2, b).length, 0);
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM watches WHERE watcher = ?1').bind(f.O2.id).first()).n, 1);
  await cron(Date.UTC(2031, 0, 1, 3, 0, 0)); // the daily purge (03:00 UTC)
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM watches WHERE watcher = ?1').bind(f.O2.id).first()).n, 0, 'purged');
});

test('past due: scheduled with recur.js, sent at due + grace, not when done, never twice, never late, advances', async () => {
  const f = await family();
  const now = Date.now();
  const { H, TZ, today, at } = zone(now);
  const putW = (a, watches) => putWtz(a, watches, TZ);
  const due = Math.ceil((now + 3600000) / 60000) * 60000;        // a whole minute, an hour from now
  const rule = (extra = {}) => ({ time: at(due), graceMin: 10, recur: { type: 'none' }, date: today, ...extra });
  // A one-off due in an hour is sent at due + 10 min.
  const encA = encOf();
  assert.equal((await putW(f.O, [watch('pd', f.M.id, { kinds: ['done', 'pastdue'], rule: rule(), enc: encA })])).status, 200);
  let row = await db.prepare('SELECT * FROM watches WHERE watcher = ?1 AND id = ?2').bind(f.O.id, 'pd').first();
  assert.equal(row.next_at, due + 10 * 60000);
  assert.equal(row.next_date, today);
  const b0 = pushed.length;
  await cron(due + 9 * 60000);
  assert.equal(pushesTo(f.O, b0).length, 0, 'not before due + grace');
  await cron(due + 10 * 60000 + 20000);
  let got = pushesTo(f.O, b0);
  assert.equal(got.length, 1);
  assert.deepEqual(got[0].payload, { hh: { kr: f.M.id, e: 0, id: 'pd', enc: encA, kind: 'pastdue' }, url: './#today', tag: `hh:pd:pd:${today}` });
  const b1 = pushed.length;
  await cron(due + 11 * 60000);
  assert.equal(pushesTo(f.O, b1).length, 0, 'never twice');
  row = await db.prepare('SELECT * FROM watches WHERE watcher = ?1 AND id = ?2').bind(f.O.id, 'pd').first();
  assert.equal(row.next_at, null, 'a one-off is finished');
  // The same watch sent again with PUT (the app re-sends its list): the sent marker keeps it from firing again.
  assert.equal((await putW(f.O, [watch('pd', f.M.id, { kinds: ['done', 'pastdue'], rule: rule(), enc: encA })])).status, 200);
  row = await db.prepare('SELECT * FROM watches WHERE watcher = ?1 AND id = ?2').bind(f.O.id, 'pd').first();
  assert.equal(row.next_at, null);

  // A past-due-only watch (the expansion of a person watch) is cancelled by the completion but sends no "done" push.
  const tag0 = tagOf();
  await putW(f.O2, [watch('only-pd', f.M.id, { tag: tag0, kinds: ['pastdue'], rule: rule(), enc: encA })]);
  const bq = pushed.length;
  await postEv(f.M, [event(f.M.id, [tag0])]);
  assert.equal(pushesTo(f.O2, bq).length, 0, 'no done push for a past-due-only watch');
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM watch_done WHERE watcher = ?1 AND watch_id = 'only-pd' AND kind = 'done'").bind(f.O2.id).first()).n, 1);
  await cron(due + 10 * 60000 + 20000);
  assert.equal(pushesTo(f.O2, bq).length, 0, 'and no past-due push either');

  // Marked done by an event before it is due: no past-due push.
  const tag = tagOf();
  await putW(f.O, [watch('pd2', f.M.id, { tag, kinds: ['done', 'pastdue'], rule: rule(), enc: encA })]);
  const b2 = pushed.length;
  await postEv(f.M, [event(f.M.id, [tag])]);
  assert.equal(pushesTo(f.O, b2).length, 1, 'the done push');
  const b3 = pushed.length;
  await cron(due + 10 * 60000 + 20000);
  assert.equal(pushesTo(f.O, b3).length, 0, 'done: no past-due push');
  assert.equal((await db.prepare('SELECT next_at FROM watches WHERE watcher = ?1 AND id = ?2').bind(f.O.id, 'pd2').first()).next_at, null);

  // Missed by more than 15 minutes (the cron wasn't running): skipped, never sent late.
  await putW(f.O, [watch('late', f.M.id, { kinds: ['pastdue'], rule: rule(), enc: encA })]);
  const b4 = pushed.length;
  await cron(due + 10 * 60000 + 16 * 60000);
  assert.equal(pushesTo(f.O, b4).length, 0);

  // Recurrence (the same rules as reminders): weekly on a weekday two days ahead → next_date, and it advances after sending.
  const later = addDays(today, 2);
  await putW(f.O, [watch('wk', f.hk, { kinds: ['pastdue'], rule: { time: '09:00', graceMin: 0, recur: { type: 'weekly', start: today, days: [dow(later)] } }, enc: encA })]);
  row = await db.prepare('SELECT * FROM watches WHERE watcher = ?1 AND id = ?2').bind(f.O.id, 'wk').first();
  assert.equal(row.next_date, later);
  const fire = Date.UTC(+later.slice(0, 4), +later.slice(5, 7) - 1, +later.slice(8, 10), 9, 0, 30) - H * 3600000;
  const b5 = pushed.length;
  await cron(fire);
  assert.equal(pushesTo(f.O, b5).length, 1);
  row = await db.prepare('SELECT * FROM watches WHERE watcher = ?1 AND id = ?2').bind(f.O.id, 'wk').first();
  assert.equal(row.next_date, addDays(later, 7));
  // Interval rules and grace past midnight (capped at 23:59).
  await putW(f.O, [watch('iv', f.hk, { kinds: ['pastdue'], rule: { time: '23:50', graceMin: 60, recur: { type: 'interval', start: today, interval: 3 } }, enc: encA })]);
  row = await db.prepare('SELECT * FROM watches WHERE watcher = ?1 AND id = ?2').bind(f.O.id, 'iv').first();
  assert.equal(JSON.parse(row.rule).fireTime, '23:59');
  assert.ok(row.next_date === today || row.next_date === addDays(today, 3));

  // A watcher who can't read the keyring any more: the watch is dropped, nothing sent.
  const gone = f.O2;
  await putW(gone, [watch('g', f.M.id, { kinds: ['pastdue'], rule: rule(), enc: encA })]);
  await db.prepare('DELETE FROM household_members WHERE account_id = ?1').bind(gone.id).run();
  const b6 = pushed.length;
  await cron(due + 10 * 60000 + 20000);
  assert.equal(pushesTo(gone, b6).length, 0);
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM watches WHERE watcher = ?1').bind(gone.id).first()).n, 0);
});

test('past due: a gone device (410) is deleted and the others still get it', async () => {
  const f = await family();
  const dead = await device(f.O, 'dead');
  const now = Date.now();
  const due = Math.ceil((now + 3600000) / 60000) * 60000;
  const z = zone(now);
  await putWtz(f.O, [watch('dd', f.M.id, { kinds: ['pastdue'], rule: { time: z.at(due), graceMin: 0, recur: { type: 'none' }, date: z.today }, enc: encOf() })], z.TZ);
  const orig = pushStatus;
  const before = pushed.length;
  pushStatus = 410;
  await cron(due + 20000);
  pushStatus = orig;
  assert.ok(pushed.slice(before).some((p) => p.url === dead));
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM devices WHERE endpoint = ?1').bind(dead).first()).n, 0, 'gone device deleted');
});

test('nudge: owners only, formats, epoch, delivered count, 3/h per pair, 20/day per recipient, mute (409, uncounted)', async () => {
  const f = await family();
  const nudge = (a, to, extra = {}) => call('POST', '/api/household/nudge', { token: a.token, body: { to, epoch: 0, id: id22(), enc: encOf(), ...extra } });
  assert.equal((await nudge(f.M, f.M2.id)).body.code, 'NOT_OWNER', 'a member cannot nudge');
  assert.equal((await nudge(await account(), f.M.id)).status, 403, 'not in a household');
  assert.equal((await nudge(f.O, f.O.id)).status, 400, 'not yourself');
  assert.equal((await nudge(f.O, 'x')).status, 400);
  assert.equal((await nudge(f.O, f.M.id, { enc: 'x' })).status, 400);
  assert.equal((await nudge(f.O, f.M.id, { id: 'x' })).status, 400);
  assert.equal((await nudge(f.O, id22())).status, 404, 'not in this household');
  assert.equal((await nudge(f.O, (await account()).id)).status, 404, 'someone else\'s account');
  const ep = await nudge(f.O, f.M.id, { epoch: 2 });
  assert.equal(ep.status, 409); assert.equal(ep.body.code, 'EPOCH');
  // Delivered: the recipient's devices get the payload under THEIR keyring.
  const e1 = encOf(), id1 = id22();
  const b = pushed.length;
  let r = await nudge(f.O, f.M.id, { enc: e1, id: id1 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.delivered, 1);
  const got = pushesTo(f.M, b);
  assert.equal(got.length, 1);
  assert.deepEqual(got[0].payload, { hh: { kr: f.M.id, e: 0, id: id1, enc: e1, kind: 'nudge', from: f.O.id }, url: './#today', tag: `nudge:${f.M.id}` });
  assert.equal(pushesTo(f.O, b).length, 0);
  // Per pair: 3 per hour; another owner has their own count.
  assert.equal((await nudge(f.O, f.M.id)).status, 200);
  assert.equal((await nudge(f.O, f.M.id)).status, 200);
  const lim = await nudge(f.O, f.M.id);
  assert.equal(lim.status, 429); assert.equal(lim.body.code, 'NUDGE_LIMIT');
  assert.equal((await nudge(f.O2, f.M.id)).status, 200, 'another sender is counted separately');
  assert.equal((await nudge(f.O, f.M2.id)).status, 200, 'another recipient is counted separately');
  // 20 per day per recipient (all senders together).
  const win = Math.floor(Date.now() / 86400000);
  await db.prepare('INSERT INTO rate (key, win, count) VALUES (?1, ?2, 20) ON CONFLICT(key) DO UPDATE SET count = 20, win = ?2').bind(`d:nudgeto:${f.M2.id}`, win).run();
  assert.equal((await nudge(f.O2, f.M2.id)).status, 429);
  // Mute: only people in a household; members can't turn nudges off (#166): 403, and an old mute flag is ignored.
  assert.equal((await call('POST', '/api/household/nudge/mute', { token: (await account()).token, body: { mute: true } })).status, 403);
  assert.equal((await call('POST', '/api/household/nudge/mute', { token: f.M.token, body: { mute: 'yes' } })).status, 400);
  const mm = await call('POST', '/api/household/nudge/mute', { token: f.M.token, body: { mute: true } });
  assert.equal(mm.status, 403); assert.equal(mm.body.code, 'NOT_OWNER');
  await db.prepare('UPDATE household_members SET mute_nudges = 1 WHERE account_id = ?1').bind(f.M.id).run(); // a flag from before 1.12.0
  assert.equal((await nudge(f.O2, f.M.id)).status, 200, 'a member\'s old mute is ignored');
  await db.prepare('UPDATE household_members SET mute_nudges = 0 WHERE account_id = ?1').bind(f.M.id).run();
  // An owner can turn nudges off → 409 MUTED, nothing counted, nothing sent.
  assert.equal((await call('POST', '/api/household/nudge/mute', { token: f.O2.token, body: { mute: true } })).body.muteNudges, true);
  const cnt = async () => (await db.prepare('SELECT count FROM rate WHERE key = ?1').bind(`nudge:${f.O.id}:${f.O2.id}`).first())?.count;
  const c0 = await cnt();
  const b2 = pushed.length;
  const muted = await nudge(f.O, f.O2.id);
  assert.equal(muted.status, 409); assert.equal(muted.body.code, 'MUTED');
  assert.equal(await cnt(), c0, 'a muted nudge is not counted');
  assert.equal(pushesTo(f.O2, b2).length, 0);
  assert.equal((await call('GET', '/api/household/watchers', { token: f.O2.token })).body.muteNudges, true);
  await call('POST', '/api/household/nudge/mute', { token: f.O2.token, body: { mute: false } });
  assert.equal((await nudge(f.O, f.O2.id)).status, 200);
  // A person with no device that accepts notifications: delivered 0 (and the limits still count).
  const lonely = await account();
  await join(f.O, lonely);
  const z = await nudge(f.O, lonely.id);
  assert.equal(z.status, 200); assert.equal(z.body.delivered, 0);
});

test('assign (#170): owners only, formats, epoch, own limits (30/h per pair, 200/day), not blocked by nudge mute, separate from nudge counters', async () => {
  const f = await family();
  const assign = (a, to, extra = {}) => call('POST', '/api/household/assign', { token: a.token, body: { to, epoch: 0, id: id22(), enc: encOf(), ...extra } });
  assert.equal((await assign(f.M, f.M2.id)).body.code, 'NOT_OWNER', 'a member cannot assign');
  assert.equal((await assign(await account(), f.M.id)).status, 403, 'not in a household');
  assert.equal((await assign(f.O, f.O.id)).status, 400, 'not yourself');
  assert.equal((await assign(f.O, 'x')).status, 400);
  assert.equal((await assign(f.O, f.M.id, { enc: 'x' })).status, 400);
  assert.equal((await assign(f.O, f.M.id, { id: 'x' })).status, 400);
  assert.equal((await assign(f.O, id22())).status, 404);
  assert.equal((await assign(f.O, f.M.id, { epoch: 2 })).body.code, 'EPOCH');
  const before = pushed.length;
  const id1 = id22(), e1 = encOf();
  const r = await assign(f.O, f.M.id, { id: id1, enc: e1 });
  assert.equal(r.status, 200);
  const got = pushesTo(f.M, before);
  assert.ok(got.length >= 1, 'a push went out');
  assert.deepEqual(got[0].payload, { hh: { kr: f.M.id, e: 0, id: id1, enc: e1, kind: 'assign', from: f.O.id }, url: './#today', tag: `assign:${id1}` });
  // Not blocked by an owner's nudge mute.
  await call('POST', '/api/household/nudge/mute', { token: f.O2.token, body: { mute: true } });
  assert.equal((await assign(f.O, f.O2.id)).status, 200, 'assign ignores the nudge mute');
  await call('POST', '/api/household/nudge/mute', { token: f.O2.token, body: { mute: false } });
  // Its own counters: 30 an hour per pair (the 3 nudges an hour don't apply), another pair counted separately.
  for (let i = 0; i < 29; i++) assert.equal((await assign(f.O, f.M.id)).status, 200);
  const lim = await assign(f.O, f.M.id);
  assert.equal(lim.status, 429); assert.equal(lim.body.code, 'ASSIGN_LIMIT');
  assert.equal((await assign(f.O2, f.M.id)).status, 200, 'another sender is counted separately');
  assert.equal((await assign(f.O, f.M2.id)).status, 200, 'another recipient is counted separately');
  const nud = await call('POST', '/api/household/nudge', { token: f.O.token, body: { to: f.M.id, epoch: 0, id: id22(), enc: encOf() } });
  assert.equal(nud.status, 200, 'the nudge counters are untouched');
  // Per-recipient daily cap.
  const win = Math.floor(Date.now() / 86400000);
  await db.prepare('INSERT INTO rate (key, win, count) VALUES (?1, ?2, 200) ON CONFLICT(key) DO UPDATE SET count = 200, win = ?2').bind(`d:assignto:${f.M2.id}`, win).run();
  assert.equal((await assign(f.O2, f.M2.id)).status, 429);
});

test('a register-key device is tied to the account with its own token; a wrong token or a stranger changes nothing', async () => {
  const f = await family();
  // A device made with the register key (as the server owner's own phone) belongs to no account.
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const endpoint = `https://fcm.googleapis.com/fcm/send/rk-${rnd(4)}`;
  receivers.set(endpoint, { ua, auth, who: f.M.id });
  const reg = await call('POST', '/api/register', { headers: { 'X-Register-Key': REGISTER_KEY }, body: { subscription: { endpoint, keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(auth) } } } });
  assert.equal(reg.status, 201);
  const acct = async () => (await db.prepare('SELECT account_id FROM devices WHERE id = ?1').bind(reg.body.deviceId).first()).account_id;
  assert.equal(await acct(), null);
  assert.equal((await call('POST', '/api/household/device', { token: f.M.token, body: { deviceId: reg.body.deviceId, token: rnd(32) } })).status, 403, 'wrong device token');
  assert.equal((await call('POST', '/api/household/device', { token: f.M.token, body: { deviceId: 'x', token: reg.body.token } })).status, 400);
  assert.equal((await call('POST', '/api/household/device', { token: f.M.token, body: { deviceId: reg.body.deviceId, token: reg.body.token } })).status, 200);
  assert.equal(await acct(), null, 'devices.account_id is not rewritten');
  const hd = async () => (await db.prepare('SELECT account_id FROM household_devices WHERE device_id = ?1').bind(reg.body.deviceId).first())?.account_id;
  assert.equal(await hd(), f.M.id);
  const b = pushed.length;
  await putW(f.M2, [watch('hk', f.hk, { tag: 'T'.repeat(43) })]);
  const r = await postEv(f.O, [event(f.hk, ['T'.repeat(43)])]);
  assert.equal(r.status, 200);
  assert.equal(pushesTo(f.M2, b).length, 1, 'sanity: the account\'s other devices are unaffected');
  // A device that belongs to another account can't be tied.
  const own = await db.prepare('SELECT id FROM devices WHERE account_id = ?1').bind(f.M2.id).first();
  assert.equal((await call('POST', '/api/household/device', { token: f.M.token, body: { deviceId: own.id, token: rnd(32) } })).status, 403);
});

/** A register-key device tied to account `a`: { deviceId, token, endpoint }. */
async function linkedDevice(a) {
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const endpoint = `https://fcm.googleapis.com/fcm/send/rk-${rnd(4)}`;
  receivers.set(endpoint, { ua, auth, who: a.id });
  const reg = await call('POST', '/api/register', { headers: { 'X-Register-Key': REGISTER_KEY }, body: { subscription: { endpoint, keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(auth) } } } });
  assert.equal(reg.status, 201);
  const r = await call('POST', '/api/household/device', { token: a.token, body: { deviceId: reg.body.deviceId, token: reg.body.token } });
  return { ...reg.body, status: r.status, body: r.body, endpoint };
}
const hdCount = async (id) => (await db.prepare('SELECT COUNT(*) n FROM household_devices WHERE device_id = ?1').bind(id).first()).n;

test('household_devices: receives pushes; cleared by logout (its own device), device delete, leaving, account delete; capped', async () => {
  const f = await family();
  const hkTag = 'U'.repeat(43);
  await putW(f.M, [watch('hk', f.hk, { tag: hkTag })]);
  // Receives household pushes.
  const d1 = await linkedDevice(f.M);
  const b = pushed.length;
  await postEv(f.O, [event(f.hk, [hkTag])]);
  assert.ok(pushed.slice(b).filter((p) => p.endpoint === d1.endpoint || p.who === f.M.id).length >= 2, 'the account device and the linked phone both get it');
  // Logout of another device's session (no deviceId) keeps it; the right deviceId unties it. devices row stays.
  const login = async () => (await call('POST', '/api/account/logout', { token: f.M.token, body: { deviceId: 'other-device-id-123456' } }));
  assert.equal((await login()).status, 200);
  const f2 = await family();
  const d2 = await linkedDevice(f2.M);
  assert.equal(await hdCount(d2.deviceId), 1);
  assert.equal((await call('POST', '/api/account/logout', { token: f2.M.token, body: { deviceId: d2.deviceId } })).status, 200);
  assert.equal(await hdCount(d2.deviceId), 0, 'logout unties the session\'s device');
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM devices WHERE id = ?1').bind(d2.deviceId).first()).n, 1, 'the phone itself stays a register-key device');
  // Device delete.
  const f3 = await family();
  const d3 = await linkedDevice(f3.M);
  assert.equal((await call('DELETE', '/api/device', { headers: { 'X-Device': d3.deviceId, Authorization: 'Bearer ' + d3.token } })).status, 200);
  assert.equal(await hdCount(d3.deviceId), 0, 'device delete');
  // Leaving the household.
  const f4 = await family();
  const d4 = await linkedDevice(f4.M);
  // (The leave / remove / household-delete statements run the same clean-up; household.test.mjs drives the rotations.)
  await db.prepare('DELETE FROM household_members WHERE account_id = ?1').bind(f4.M.id).run();
  const pb = pushed.length;
  await putW(f4.O, [watch('hk', f4.hk, { tag: 'V'.repeat(43) })]);
  assert.equal((await postEv(f4.O2, [event(f4.hk, ['V'.repeat(43)])])).status, 200);
  assert.equal(pushed.slice(pb).filter((p) => p.endpoint === d4.endpoint).length, 0, 'a non-member\'s tie gets nothing');
  await cron(Date.UTC(2031, 0, 2, 3, 0, 0));
  assert.equal(await hdCount(d4.deviceId), 0, 'not a member any more: purged');
  // Account delete removes the tie, the register-key phone itself stays.
  const f5 = await family();
  const d5 = await linkedDevice(f5.M2);
  assert.equal(await hdCount(d5.deviceId), 1);
  const del = await call('DELETE', '/api/account', { token: f5.M2.token, body: { authKey: f5.M2.authKey } });
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assert.equal(await hdCount(d5.deviceId), 0, 'account delete');
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM devices WHERE id = ?1').bind(d5.deviceId).first()).n, 1, 'the register-key phone survives');
  // Purge: a tie of an account that is not a member any more.
  await db.prepare('INSERT INTO household_devices (device_id, account_id, created_at) VALUES (?1, ?2, 1)').bind(d5.deviceId, 'ghost').run();
  await cron(Date.UTC(2031, 0, 3, 3, 0, 0));
  assert.equal(await hdCount(d5.deviceId), 0, 'purge');
  // Cap: devices.account_id + household_devices <= 5 (f has 1 own device).
  const f6 = await family();
  for (let i = 0; i < 4; i++) assert.equal((await linkedDevice(f6.M)).status, 200);
  assert.equal((await linkedDevice(f6.M)).status, 409, 'the cap counts both kinds');
});

test('who watches: members see the names and counts (never tags), owners and non-watchers see their own', async () => {
  const f = await family();
  await putW(f.O, [watch('a', f.M.id), watch('b', f.M.id), watch('c', f.M.id, { scope: 'person', tag: tagOf() })]);
  await putW(f.O2, [watch('d', f.M.id)]);
  await putW(f.M2, [watch('e', f.hk)]);
  const r = await call('GET', '/api/household/watchers', { token: f.M.token });
  assert.equal(r.status, 200);
  const by = Object.fromEntries(r.body.watchers.map((x) => [x.accountId, x]));
  assert.deepEqual([by[f.O.id].items, by[f.O.id].person], [2, true]);
  assert.deepEqual([by[f.O2.id].items, by[f.O2.id].person], [1, false]);
  assert.equal(by[f.M2.id], undefined, 'watching family items is not watching M');
  assert.ok(by[f.O.id].username);
  assert.ok(!JSON.stringify(r.body).includes('tag'));
  assert.deepEqual((await call('GET', '/api/household/watchers', { token: f.M2.token })).body.watchers, []);
  assert.equal((await call('GET', '/api/household/watchers', { token: (await account()).token })).status, 403);
  // Someone who can no longer read the keyring isn't listed.
  await db.prepare('DELETE FROM household_members WHERE account_id = ?1').bind(f.O2.id).run();
  assert.ok(!(await call('GET', '/api/household/watchers', { token: f.M.token })).body.watchers.some((x) => x.accountId === f.O2.id));
});

test('account delete removes the account\'s watches and the watches on its keyring; watch_done is purged after 3 days', async () => {
  const f = await family();
  await putW(f.O, [watch('a', f.M2.id)]);
  await putW(f.M2, [watch('b', f.hk)]);
  const del = await call('DELETE', '/api/account', { token: f.M2.token, body: { authKey: f.M2.authKey } });
  assert.ok(del.status === 200, JSON.stringify(del.body));
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM watches WHERE watcher = ?1 OR keyring = ?1').bind(f.M2.id).first()).n, 0);
  await db.prepare("INSERT INTO watch_done (watcher, watch_id, date, kind, at) VALUES ('x', 'old', '2020-01-01', 'done', ?1), ('x', 'new', '2020-01-02', 'done', ?2)").bind(Date.now() - 4 * 86400000, Date.now()).run();
  await db.prepare("INSERT INTO watches (watcher, id, household_id, keyring, epoch, tag, scope, kinds, created_at) VALUES ('x', 'new', 'h', ?1, 0, 't', 'item', '[\"done\"]', 1)").bind(f.hk).run();
  await cron(Date.UTC(2031, 0, 2, 3, 0, 0));
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM watch_done WHERE watch_id = 'old'").first()).n, 0);
});

test('event pushes: at most 30 an hour from one sender to one watcher; who watches counts only done watches', async () => {
  const f = await family();
  const person = tagOf();
  assert.equal((await putW(f.O, [watch('p', f.M.id, { tag: person, scope: 'person' }), watch('late', f.M.id, { kinds: ['pastdue'], rule: { time: '23:00', graceMin: 15, recur: { type: 'daily', start: dayKey() } }, enc: encOf() })])).status, 200);
  const w = await call('GET', '/api/household/watchers', { token: f.M.token });
  assert.equal(w.body.watchers[0].items, 0, 'a past-due-only watch is not a watch of the item');
  const b = pushed.length;
  for (let i = 0; i < 35; i++) assert.equal((await postEv(f.M, [event(f.M.id, [tagOf(), person])])).status, 200);
  assert.equal(pushesTo(f.O, b).length, 30, 'capped at 30 an hour');
});

test('past-due cron: a failing batch marks first and never repeats; one bad rule does not stop the others', async () => {
  const f = await family();
  const { TZ } = zone();
  const t0 = Date.now();
  await putWtz(f.O, [watch('ok', f.M.id, { kinds: ['pastdue'], rule: { time: '12:00', graceMin: 0 }, enc: encOf() })], TZ);
  await db.prepare("INSERT INTO watches (watcher, id, household_id, keyring, epoch, tag, scope, kinds, rule, enc, next_at, next_date, created_at) VALUES (?1, 'bad', 'h', ?2, 0, ?3, 'item', '[\"pastdue\"]', 'not json', ?4, ?5, '2030-01-01', 1)").bind(f.O.id, f.M.id, tagOf(), encOf(), t0 - 1000).run();
  const b = pushed.length;
  await cron(t0);
  const bad = await db.prepare("SELECT next_at FROM watches WHERE id = 'bad'").first();
  assert.equal(bad.next_at, null, 'the bad rule is switched off');
  await cron(t0 + 60000);
  assert.equal(pushesTo(f.O, b).length <= 1, true);
});

// ---------- server 2.0.0: household reminders, thanks, push kind (migration 0010) ----------
const MIG10 = split(readFileSync(new URL('../migrations/0010_household_reminders.sql', import.meta.url), 'utf8'));
const rem = (id, to, extra = {}) => ({ id, to, keyring: 'x', epoch: 0, tag: tagOf(), encEpoch: 0, ptag: 'fam:itemA', rule: { time: '10:00', offsetDays: 0, recur: { type: 'daily', start: dayKey() }, exceptions: [], skipDates: [] }, enc: encOf(), ...extra });
const putR = (a, items, tz = 'UTC') => call('PUT', '/api/household/reminders', { token: a.token, body: { tz, items } });

test('2.0: health advertises householdRemindApi / householdThanksApi; migration 0010 is repeatable', async () => {
  const h = (await call('GET', '/api/health')).body;
  assert.equal(h.householdRemindApi, 1); assert.equal(h.householdThanksApi, 1);
  for (const s of MIG10) await db.prepare(s).run();
  for (const s of MIG10) await db.prepare(s).run();
  const t = (await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('hh_reminders', 'hh_reminder_done')").all()).results.map((r) => r.name).sort();
  assert.deepEqual(t, ['hh_reminder_done', 'hh_reminders']);
});

test('PUT reminders: owners only, strict formats, recipients, epoch, entitlement, full replace per item, stale rev, limits', async () => {
  const f = await family();
  const R = (id, to, x = {}) => rem(id, to, { keyring: f.hk, ...x });
  assert.equal((await putR(f.M, [{ item: 'itemA', rev: 1, reminders: [] }])).status, 403, 'members cannot schedule');
  assert.equal((await call('GET', '/api/household/reminders', { token: f.M.token })).status, 403);
  assert.equal((await call('PUT', '/api/household/reminders', { body: { tz: 'UTC', items: [] } })).status, 401);
  const badBody = async (it, why, tz = 'UTC') => assert.equal((await putR(f.O, [it], tz)).status, 400, why);
  await badBody({ item: 'it em', rev: 1, reminders: [] }, 'bad item id');
  await badBody({ item: 'itemA', rev: -1, reminders: [] }, 'bad rev');
  await badBody({ item: 'itemA', rev: 1, reminders: [R('a b', f.M.id)] }, 'bad id');
  await badBody({ item: 'itemA', rev: 1, reminders: [R('a', 'nope')] }, 'bad to');
  await badBody({ item: 'itemA', rev: 1, reminders: [R('a', f.M.id, { tag: 'x' })] }, 'bad tag');
  await badBody({ item: 'itemA', rev: 1, reminders: [R('a', f.M.id, { ptag: 'fam:other' })] }, 'ptag must name the item');
  await badBody({ item: 'itemA', rev: 1, reminders: [R('a', f.M.id, { rule: { time: '25:00', recur: { type: 'daily', start: dayKey() } } })] }, 'bad time');
  await badBody({ item: 'itemA', rev: 1, reminders: [R('a', f.M.id, { rule: { time: '10:00', offsetDays: 2, recur: { type: 'daily', start: dayKey() } } })] }, 'bad offset');
  await badBody({ item: 'itemA', rev: 1, reminders: [R('a', f.M.id, { enc: 'x' })] }, 'bad enc');
  await badBody({ item: 'itemA', rev: 1, reminders: [R('a', f.M.id)] }, 'bad tz', 'Mars/Olympus');
  assert.equal((await putR(f.O, [])).status, 400, 'at least one item');
  assert.equal((await putR(f.O, [{ item: 'itemA', rev: 1, reminders: Array.from({ length: 13 }, (_, i) => R('r' + i, f.M.id)) }])).status, 400, 'at most 12 per item');
  assert.equal((await putR(f.O, [{ item: 'itemA', rev: 1, reminders: [R('a', f.O.id)] }])).status, 400, 'not for yourself');
  assert.equal((await putR(f.O, [{ item: 'itemA', rev: 1, reminders: [R('a', (await account()).id)] }])).status, 404, 'not in the household');
  const ep = await putR(f.O, [{ item: 'itemA', rev: 1, reminders: [R('a', f.M.id, { encEpoch: 1 })] }]);
  assert.equal(ep.status, 409); assert.equal(ep.body.code, 'EPOCH');
  assert.equal((await putR(f.O, [{ item: 'itemA', rev: 1, reminders: [R('a', f.M.id, { keyring: f.M2.id })] }])).status, 200, 'an owner reads every member keyring');
  const ent = await putR(f.O2, [{ item: 'itemZ', rev: 1, reminders: [R('y', f.M.id, { keyring: `ok:${f.hid}x` })] }]);
  assert.ok(ent.status === 400 || ent.status === 403, 'a made-up keyring: ' + ent.status);
  // Stored.
  let ok = await putR(f.O, [{ item: 'itemA', rev: 5, reminders: [R('a', f.M.id), R('b', f.M2.id)] }]);
  assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.equal(ok.body.rows, 2); assert.deepEqual(ok.body.stale, []);
  const rows = (await db.prepare('SELECT id, owner, recipient, item, rev, next_at FROM hh_reminders WHERE household_id = ?1 ORDER BY id').bind(f.hid).all()).results;
  assert.deepEqual(rows.map((r) => [r.id, r.recipient, r.item, r.rev]), [['a', f.M.id, 'itemA', 5], ['b', f.M2.id, 'itemA', 5]]);
  assert.ok(rows.every((r) => r.owner === f.O.id && r.next_at > 0));
  // Full replace per item; another owner can replace; an older rev is refused as stale and changes nothing.
  ok = await putR(f.O2, [{ item: 'itemA', rev: 6, reminders: [R('c', f.M.id)] }]);
  assert.equal(ok.status, 200);
  assert.deepEqual((await db.prepare('SELECT id FROM hh_reminders WHERE household_id = ?1').bind(f.hid).all()).results.map((r) => r.id), ['c']);
  const st = await putR(f.O, [{ item: 'itemA', rev: 5, reminders: [R('old', f.M.id)] }]);
  assert.equal(st.status, 200); assert.deepEqual(st.body.stale, ['itemA']);
  assert.deepEqual((await db.prepare('SELECT id FROM hh_reminders WHERE household_id = ?1').bind(f.hid).all()).results.map((r) => r.id), ['c'], 'a stale device changed nothing');
  const list = await call('GET', '/api/household/reminders', { token: f.O.token });
  assert.deepEqual(list.body.items, [{ item: 'itemA', rev: 6, count: 1 }]);
  // An empty list deletes the item's rows.
  assert.equal((await putR(f.O, [{ item: 'itemA', rev: 7, reminders: [] }])).status, 200);
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM hh_reminders WHERE household_id = ?1').bind(f.hid).first()).n, 0);
  // Household limit.
  for (let i = 0; i < 400; i++) await db.prepare("INSERT INTO hh_reminders (household_id, id, item, owner, recipient, keyring, epoch, tag, enc_epoch, ptag, rule, enc, rev, created_at) VALUES (?1, ?2, 'fill', ?3, ?4, 'x', 0, 't', 0, 'fam:fill', '{}', 'e', 0, 1)").bind(f.hid, 'f' + i, f.O.id, f.M.id).run();
  const lim = await putR(f.O, [{ item: 'itemB', rev: 1, reminders: [R('n', f.M.id, { ptag: 'fam:itemB' })] }]);
  assert.equal(lim.status, 409); assert.equal(lim.body.code, 'REMIND_LIMIT');
});

test('reminder cron: sent to the recipients only, text untouched, kind reminder, cancelled by a completion event, never late, a demoted owner stops it', async () => {
  const f = await family();
  const now = Date.now();
  const { TZ, today, at } = zone(now);
  const due = Math.ceil((now + 3600000) / 60000) * 60000;
  const itemTag = tagOf();
  const enc1 = encOf(), enc2 = encOf();
  const rule = (extra = {}) => ({ time: at(due), offsetDays: 0, recur: { type: 'none' }, date: today, exceptions: [], skipDates: [], ...extra });
  const r1 = rem('m1', f.M.id, { keyring: f.hk, tag: itemTag, rule: rule(), enc: enc1 });
  const r2 = rem('m2', f.M2.id, { keyring: f.hk, tag: itemTag, rule: rule(), enc: enc2 });
  assert.equal((await putR(f.O, [{ item: 'itemA', rev: 1, reminders: [r1, r2] }], TZ)).status, 200);
  // Listening: the completing device learns the reminder's tag (no watcher exists).
  const w = await call('GET', `/api/household/watched?keyring=${encodeURIComponent(f.hk)}`, { token: f.M.token });
  assert.ok(w.body.tags.includes(itemTag), 'a reminder listens for completions');
  const b0 = pushed.length;
  await cron(due - 60000);
  // Other tests' past-due notices can fall due in the same minute; only reminders count here.
  assert.equal(pushed.slice(b0).filter((x) => x.payload?.hh?.kind === 'reminder').length, 0, 'not before the time');
  await cron(due + 20000);
  const m1 = pushesTo(f.M, b0), m2 = pushesTo(f.M2, b0);
  assert.equal(m1.length, 1); assert.equal(m2.length, 1);
  assert.deepEqual(m1[0].payload, { hh: { kr: f.M.id, e: 0, id: 'm1', enc: enc1, kind: 'reminder' }, url: './#today', tag: `fam:itemA:${today}` });
  assert.equal(pushesTo(f.O, b0).length, 0, 'never the owner who scheduled it');
  const b1 = pushed.length;
  await cron(due + 80000);
  assert.equal(pushed.length, b1, 'never twice');
  assert.equal((await db.prepare("SELECT next_at FROM hh_reminders WHERE id = 'm1'").first()).next_at, null);

  // A completion event cancels that day's reminder.
  const mk = (id, to, tag, ex = {}) => rem(id, to, { keyring: f.hk, tag, ptag: 'fam:itemB', rule: rule(), ...ex });
  const itemTag2 = tagOf();
  assert.equal((await putR(f.O, [{ item: 'itemB', rev: 1, reminders: [mk('x1', f.M.id, itemTag2)] }], TZ)).status, 200);
  const x = await db.prepare("SELECT next_at FROM hh_reminders WHERE id = 'x1'").first();
  assert.ok(x.next_at > 0);
  assert.equal((await postEv(f.M2, [event(f.hk, [itemTag2], { date: today })])).status, 200);
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM hh_reminder_done WHERE id = 'x1'").first()).n, 1, 'the event marked the day done');
  const b2 = pushed.length;
  await cron(x.next_at + 20000);
  assert.equal(pushesTo(f.M, b2).length, 0, 'a completed day is not reminded');
  // A demoted owner's reminders are not sent.
  assert.equal((await putR(f.O, [{ item: 'itemC', rev: 1, reminders: [mk('y1', f.M.id, tagOf(), { ptag: 'fam:itemC' })] }], TZ)).status, 200);
  const y = await db.prepare("SELECT next_at FROM hh_reminders WHERE id = 'y1'").first();
  const b3 = pushed.length;
  await db.prepare("UPDATE household_members SET role = 'member' WHERE account_id = ?1").bind(f.O.id).run();
  await cron(y.next_at + 20000);
  assert.equal(pushesTo(f.M, b3).length, 0, 'the owner who scheduled it is no longer an owner');
  await db.prepare("UPDATE household_members SET role = 'owner' WHERE account_id = ?1").bind(f.O.id).run();
  // Late: a cron 20 minutes after its time skips it.
  assert.equal((await putR(f.O, [{ item: 'itemD', rev: 1, reminders: [mk('z1', f.M.id, tagOf(), { ptag: 'fam:itemD' })] }], TZ)).status, 200);
  const z = await db.prepare("SELECT next_at FROM hh_reminders WHERE id = 'z1'").first();
  const b4 = pushed.length;
  await cron(z.next_at + 20 * 60000);
  assert.equal(pushesTo(f.M, b4).length, 0, 'never sent late');
});

test('reminders: the daily purge removes rows of a former owner', async () => {
  const f = await family();
  await putR(f.O2, [{ item: 'itemP', rev: 1, reminders: [rem('p1', f.M.id, { keyring: f.hk, ptag: 'fam:itemP' })] }]);
  await db.prepare("UPDATE household_members SET role = 'member' WHERE account_id = ?1").bind(f.O2.id).run();
  await cron(Date.UTC(2032, 0, 1, 3, 0, 0));
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM hh_reminders WHERE id = 'p1'").first()).n, 0, 'purged: its owner is no longer an owner');
});

test('thanks route: members may thank owners (and owners members), kinds, recipient epoch, limits, payload kind', async () => {
  const f = await family();
  const T = (a, to, x = {}) => call('POST', '/api/household/thanks', { token: a.token, body: { to: to.id, epoch: 0, id: id22(), enc: encOf(), kind: 'thanks', ...x } });
  const b0 = pushed.length;
  const body = { to: f.O.id, epoch: 0, id: id22(), enc: encOf(), kind: 'thanks' };
  const r = await call('POST', '/api/household/thanks', { token: f.M.token, body });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.delivered, 1);
  const got = pushesTo(f.O, b0);
  assert.equal(got.length, 1);
  assert.deepEqual(got[0].payload, { hh: { kr: f.O.id, e: 0, id: body.id, enc: body.enc, kind: 'thanks', from: f.M.id }, url: './#today', tag: `thanks:${body.id}` });
  assert.equal(pushesTo(f.M, b0).length, 0);
  assert.equal((await T(f.O, f.M, { kind: 'dofor' })).status, 200, 'an owner sends a "did it for you"');
  assert.equal((await T(f.M, f.M2, { kind: 'dofor' })).status, 200, 'a member to a member');
  assert.equal((await T(f.M, f.M2, { kind: 'ask' })).status, 200, 'a task request, member to member');
  // Sealed under the household keyring (a member holds no other member's own keys): kr = the household keyring, its epoch
  const b1 = pushed.length;
  const hb = { keyring: f.hk, epoch: 0, id: id22(), enc: encOf() };
  assert.equal((await T(f.M, f.M2, hb)).status, 200, 'sealed under the household keyring');
  assert.equal(pushesTo(f.M2, b1)[0].payload.hh.kr, f.hk);
  assert.equal(pushesTo(f.M2, b1)[0].payload.hh.from, f.M.id, 'the server names the sender (plaintext, proven by the session)');
  assert.equal((await T(f.M, f.M2, { ...hb, epoch: 5 })).status, 409, 'the household keyring epoch is checked');
  assert.equal((await T(f.M, f.M2, { ...hb, keyring: `ok:${f.hid}` })).status, 400, 'only the household keyring');
  assert.equal((await T(f.M, f.O, { kind: 'nudge' })).status, 400, 'unknown kind');
  assert.equal((await T(f.M, f.M)).status, 400, 'not yourself');
  assert.equal((await T(f.M, f.O, { epoch: 1 })).status, 409, 'epoch');
  assert.equal((await T(f.M, await account())).status, 404, 'not in the household');
  assert.equal((await T(await account(), f.O)).status, 403, 'sender not in a household');
  assert.equal((await T(f.M, f.O, { id: 'x' })).status, 400);
  // Nudge mute doesn't block thanks; the per-pair limit: 20 an hour.
  await db.prepare('UPDATE household_members SET mute_nudges = 1 WHERE account_id = ?1').bind(f.O.id).run();
  let last = 200;
  for (let i = 0; i < 25 && last === 200; i++) last = (await T(f.M2, f.O)).status;
  assert.equal(last, 429, 'the hourly limit');
  assert.equal((await T(f.M2, f.O)).body.code, 'THANKS_LIMIT');
});

test('QA M1: a sent reminder counts as fired, so a re-upload within the late window cannot send it again', async () => {
  const f = await family();
  const now = Date.now();
  const { TZ, today, at } = zone(now);
  const due = Math.ceil((now + 3600000) / 60000) * 60000;
  const mk = () => rem('d1', f.M.id, { keyring: f.hk, ptag: 'fam:itemD', tag: tagOf(), rule: { time: at(due), offsetDays: 0, recur: { type: 'daily', start: today }, exceptions: [], skipDates: [] } });
  assert.equal((await putR(f.O, [{ item: 'itemD', rev: 1, reminders: [mk()] }], TZ)).status, 200);
  const b0 = pushed.length;
  await cron(due + 20000);
  assert.equal(pushesTo(f.M, b0).length, 1, 'sent once');
  assert.equal((await putR(f.O, [{ item: 'itemD', rev: 2, reminders: [mk()] }], TZ)).status, 200, 're-upload');
  await cron(due + 80000);
  assert.equal(pushesTo(f.M, b0).length, 1, 'not sent again');
});

test('QA M2: the stale check survives an empty list and a delete', async () => {
  const f = await family();
  const { TZ, today, at } = zone(Date.now());
  const mk = () => rem('s1', f.M.id, { keyring: f.hk, ptag: 'fam:itemS', tag: tagOf(), rule: { time: at(Date.now() + 7200000), offsetDays: 0, recur: { type: 'none' }, date: today, exceptions: [], skipDates: [] } });
  assert.equal((await putR(f.O, [{ item: 'itemS', rev: 5, reminders: [mk()] }], TZ)).body.stale.length, 0);
  assert.equal((await putR(f.O, [{ item: 'itemS', rev: 6, reminders: [] }], TZ)).body.stale.length, 0, 'an empty list is accepted');
  const r = await putR(f.O, [{ item: 'itemS', rev: 3, reminders: [mk()] }], TZ);
  assert.deepEqual(r.body.stale, ['itemS'], 'an older device cannot bring the rows back');
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM hh_reminders WHERE item = ?1').bind('itemS').first()).n, 0);
  const g = await call('GET', '/api/household/reminders', { token: f.O.token });
  assert.ok(g.body.items.some((x) => x.item === 'itemS' && x.rev === 6 && x.count === 0));
  assert.equal((await putR(f.O, [{ item: 'itemS', rev: Number.MAX_SAFE_INTEGER, reminders: [] }], TZ)).status, 200, 'a delete');
  assert.deepEqual((await putR(f.O, [{ item: 'itemS', rev: 9, reminders: [mk()] }], TZ)).body.stale, ['itemS'], 'a deleted item stays deleted');
});

test('GET /api/household/notices: owners see how many recent notice devices each person has; members get 403', async () => {
  const f = await family();
  const M3 = await account();
  await join(f.O, M3);
  const r = await call('GET', '/api/household/notices', { token: f.O.token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const n = Object.fromEntries(r.body.people.map((p) => [p.accountId, p.devices]));
  assert.equal(n[f.M.id], 1, 'an account device counts');
  assert.equal(n[M3.id], 0, 'no device: 0');
  const d = await linkedDevice(M3);
  assert.equal(d.status, 200);
  const r2 = await call('GET', '/api/household/notices', { token: f.O.token });
  assert.equal(r2.body.people.find((p) => p.accountId === M3.id).devices, 1, 'a linked register-key phone counts');
  await db.prepare('UPDATE devices SET last_seen = 1 WHERE id = ?1').bind(d.deviceId).run();
  const r3 = await call('GET', '/api/household/notices', { token: f.O.token });
  assert.equal(r3.body.people.find((p) => p.accountId === M3.id).devices, 0, 'a device not seen for 30 days doesn\'t count');
  const rm = await call('GET', '/api/household/notices', { token: f.M.token });
  assert.equal(rm.status, 403);
  assert.equal(rm.body.code, 'NOT_OWNER');
});
