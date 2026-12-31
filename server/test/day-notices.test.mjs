// Daily task lists: the route, the list (own tasks + household tasks that are the person's that day, writer rules),
// sending at the person's times, never twice, never late, nothing when the list is empty, migration 0014.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Miniflare } from 'miniflare';
import { listText, openTasks } from '../src/dayList.js';
const titles = (rows) => rows.map((r) => (r.time ? `${r.time} ${r.title}` : r.title));
import { nextNotice } from '../src/dayNotice.js';

const require = createRequire(import.meta.url);
const webpush = require('web-push');
const ece = require(require.resolve('http_ece', { paths: [require.resolve('web-push')] }));

const ORIGIN = 'https://app.example.org';
const REGISTER_KEY = 'test-register-key-0123456789';
const vapid = webpush.generateVAPIDKeys();
const split = (sql) => sql.replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
const SCHEMA = split(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
const MIG14 = split(readFileSync(new URL('../migrations/0014_day_notices.sql', import.meta.url), 'utf8'));
let mf, db;
const pushed = [];
const receivers = new Map();
let ipN = 0;
const freshIp = () => `44.${(ipN >> 8) & 255}.${ipN & 255}.${(ipN++ % 250) + 1}`;

before(async () => {
  mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }], modulesRoot: new URL('../..', import.meta.url).pathname,
    scriptPath: new URL('../src/index.js', import.meta.url).pathname, compatibilityDate: '2026-07-01',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey, VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: ORIGIN, REGISTER_KEY, MAX_ACCOUNTS: '200', MAX_HOUSEHOLDS: '100', MAX_DEVICES: '500' },
    outboundService: async (req) => {
      const body = Buffer.from(await req.arrayBuffer());
      const r = receivers.get(req.url);
      const payload = r ? JSON.parse(ece.decrypt(body, { version: 'aes128gcm', privateKey: r.ua, authSecret: r.auth }).toString()) : null;
      pushed.push({ who: r?.who, payload });
      return new Response(null, { status: 201 });
    },
  });
  db = await mf.getD1Database('DB');
  for (const s of SCHEMA) await db.prepare(s).run();
});
after(async () => { await mf?.dispose(); });

const b64u = (b) => Buffer.from(b).toString('base64url');
const rnd = (n) => b64u(crypto.randomBytes(n));
async function call(method, path, { body, token, headers = {} } = {}) {
  const r = await mf.dispatchFetch('https://push.local' + path, {
    method, headers: { Origin: ORIGIN, 'CF-Connecting-IP': freshIp(), 'Content-Type': 'application/json', 'X-App-Api': '3', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}
let userN = 0;
async function account() {
  const u = { username: `dn${++userN}`, authKey: rnd(32), pwSalt: rnd(32), deviceName: 'iPhone' };
  const r = await call('POST', '/api/account/create', { body: u, headers: { 'X-Register-Key': REGISTER_KEY } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { id: r.body.accountId, token: r.body.token };
}
async function device(a) {
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const endpoint = `https://fcm.googleapis.com/fcm/send/dn-${rnd(6)}`;
  receivers.set(endpoint, { ua, auth, who: a.id });
  const r = await call('POST', '/api/register', { token: a.token, body: { subscription: { endpoint, keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(auth) } } } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
}
async function join(owner, p, role = 'member') {
  const token = crypto.randomBytes(32);
  const tokenHash = b64u(crypto.createHash('sha256').update(token).digest());
  const iv = await call('POST', '/api/household/invites', { token: owner.token, body: { role, name: 'Sam', tokenHash } });
  assert.equal(iv.status, 201, JSON.stringify(iv.body));
  assert.equal((await call('POST', `/api/household/invites/${iv.body.id}/accept`, { token: p.token, body: { token: b64u(token) } })).status, 200);
  assert.equal((await call('POST', `/api/household/invites/${iv.body.id}/confirm`, { token: owner.token, body: {} })).status, 200);
}
/** A record as the app writes it since 3.0 (readable blob, opaque rid). */
let seq = 1;
async function put(space, k, v, writer = null) {
  const t = Date.now() + seq, dev = 'devA';
  const rid = b64u(crypto.createHash('sha256').update(`daily-tracker/plain/p|${k}`).digest());
  const blob = b64u(Buffer.from(JSON.stringify({ k, v, t, dev, sv: 1 })));
  await db.prepare('INSERT OR REPLACE INTO records (account_id, rid, seq, t, dev, blob, writer, private) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0)').bind(space, rid, seq++, t, dev, blob, writer).run();
}
const task = (id, title, date, extra = {}) => ({ id, title, date, order: 0, recur: { type: 'daily' }, ...extra });
const cron = async (time) => (await mf.getWorker()).scheduled({ scheduledTime: new Date(time), cron: '* * * * *' });
const mine = (a, from) => pushed.slice(from).filter((p) => p.who === a.id).map((p) => p.payload);
const textOf = (p) => JSON.parse(Buffer.from(p.hh.enc, 'base64url').toString());

test('migration 0014 is repeatable; health advertises day lists', async () => {
  for (const s of MIG14) await db.prepare(s).run();
  for (const s of MIG14) await db.prepare(s).run();
  assert.equal((await call('GET', '/api/health')).body.dayLists, 1);
});

test('next time: the earlier of the two, strictly later, in the person\'s zone; off when both are null', () => {
  const at = Date.UTC(2031, 2, 3, 11, 0); // 05:00 in Chicago (CST)
  assert.deepEqual(nextNotice('06:00', '16:00', 'America/Chicago', at), { at: Date.UTC(2031, 2, 3, 12, 0), kind: 'am', date: '2031-03-03' });
  assert.deepEqual(nextNotice('06:00', '16:00', 'America/Chicago', Date.UTC(2031, 2, 3, 12, 0)), { at: Date.UTC(2031, 2, 3, 22, 0), kind: 'pm', date: '2031-03-03' });
  assert.deepEqual(nextNotice(null, '16:00', 'America/Chicago', Date.UTC(2031, 2, 3, 23, 0)), { at: Date.UTC(2031, 2, 4, 22, 0), kind: 'pm', date: '2031-03-04' });
  assert.equal(nextNotice(null, null, 'UTC', at), null);
});

test('the list: open tasks, timed first by time; household tasks only when they are the person\'s that day; writer rules', () => {
  const me = 'A'.repeat(22), o = 'O'.repeat(22), x = 'X'.repeat(22), day = '2031-03-03';
  const hh = { id: 'h1', members: new Set([me, o, x]), owners: new Set([o]) };
  const own = [
    { k: 'p1/task/t1', v: task('t1', 'Dishes', '2031-03-01'), author: me },
    { k: 'p1/task/t2', v: task('t2', 'Timed', '2031-03-01', { time: '09:00' }), author: me },
    { k: 'p1/task/t3', v: task('t3', 'Done', '2031-03-01', { doneDates: { [day]: true } }), author: me },
    { k: 'p1/task/t4', v: task('t4', 'Tomorrow', '2031-03-04', { recur: { type: 'none' } }), author: me },
    { k: 'p1/task/t5', v: task('t5', 'Missed', '2031-03-01', { missedDates: { [day]: true } }), author: me },
    { k: 'fam/h1/item/f1', v: { kind: 'task', mode: 'only', ...task('f1', 'Only mine', '2031-03-01') }, author: o },
    { k: 'fam/h1/item/f2', v: { kind: 'task', mode: 'only', ...task('f2', 'Planted by a member', '2031-03-01') }, author: x },
  ];
  const items = [
    { k: 'item/e1', v: { kind: 'task', mode: 'everyone', who: 'all', ...task('e1', 'Everyone', '2031-03-01') }, author: o },
    { k: 'item/n1', v: { kind: 'task', mode: 'anyone', who: [x], ...task('n1', 'Someone else', '2031-03-01') }, author: o },
    { k: 'item/n2', v: { kind: 'task', mode: 'anyone', who: [me, x], ...task('n2', 'Anyone done', '2031-03-01') }, author: o },
    { k: 'item/r1', v: { kind: 'task', mode: 'rotate', who: [me, x], rot: { from: '2031-03-01' }, ...task('r1', 'Turns', '2031-03-01') }, author: o },
    { k: 'item/r2', v: { kind: 'task', mode: 'rotate', who: [x, me], rot: { from: '2031-03-01' }, ...task('r2', 'Not my turn', '2031-03-01') }, author: o },
    { k: 'item/m1', v: { kind: 'task', mode: 'everyone', who: 'all', ...task('m1', 'Member-made', '2031-03-01') }, author: x },
    { k: 'item/h1', v: { kind: 'habit', mode: 'everyone', who: 'all', ...task('h1', 'A habit', '2031-03-01') }, author: o },
  ];
  const done = [{ k: `done/n2/${day}`, v: { n: 1, at: 1, by: x }, author: x }, { k: `done/e1/${day}/${x}`, v: { n: 1, at: 1, by: x }, author: x }];
  // Day 3 of the rotation from Mar 1: index 2 → who[0] (me) for r1, x for r2.
  assert.deepEqual(titles(openTasks({ me, day, own, items, done, hh })), ['09:00 Timed', 'Dishes', 'Everyone', 'Only mine', 'Turns']);
  assert.deepEqual(titles(openTasks({ me, day, own: own.slice(0, 5) })), ['09:00 Timed', 'Dishes']);
  // A turn given to someone who doesn't take turns is on their list, unless they left the household.
  const given = (who, to) => titles(openTasks({ me, day, items: [{ k: 'item/g', v: { kind: 'task', mode: 'rotate', who, rot: { from: '2031-03-01', swaps: { [day]: to } }, ...task('g', 'Given', '2031-03-01') }, author: o }], hh }));
  assert.deepEqual([given([x, o], me), given([me, x], o), given([me, x], 'L'.repeat(22))], [['Given'], [], ['Given']]);
  // Done for me (Everyone counts per person).
  assert.deepEqual(titles(openTasks({ me, day, own, items, done: [...done, { k: `done/e1/${day}/${me}`, v: { n: 1, at: 1, by: me }, author: me }], hh })), ['09:00 Timed', 'Dishes', 'Only mine', 'Turns']);
});

test('the list: a times-a-week task leaves once its week (Sunday to Saturday) has the count', () => {
  const me = 'A'.repeat(22), o = 'O'.repeat(22), day = '2031-03-05'; // a Wednesday; the week began Sunday Mar 2
  const hh = { id: 'h1', members: new Set([me, o]), owners: new Set([o]) };
  const pw = { recur: { type: 'perWeek', times: 2 } };
  const own = [
    { k: 'p1/task/t1', v: task('t1', 'Mine twice', '2031-03-01', { ...pw, doneDates: { '2031-03-02': true, '2031-03-04': true } }), author: me },
    { k: 'p1/task/t2', v: task('t2', 'Mine once so far', '2031-03-01', { ...pw, doneDates: { '2031-03-01': true, '2031-03-04': true } }), author: me },
    { k: 'fam/h1/item/f1', v: { kind: 'task', mode: 'only', ...task('f1', 'Walk the dog', '2031-03-01', pw) }, author: o },
    { k: 'fam/h1/done/f1/2031-03-02', v: { n: 1, at: 1 }, author: me },
    { k: 'fam/h1/done/f1/2031-03-03', v: { n: 1, at: 1 }, author: me },
  ];
  const items = [{ k: 'item/e1', v: { kind: 'task', mode: 'everyone', who: 'all', ...task('e1', 'Everyone twice', '2031-03-01', pw) }, author: o }];
  const done = [{ k: `done/e1/2031-03-03/${o}`, v: { n: 1, at: 1 }, author: o }, { k: `done/e1/2031-03-04/${o}`, v: { n: 1, at: 1 }, author: o }, { k: `done/e1/2031-03-03/${me}`, v: { n: 1, at: 1 }, author: me }];
  assert.deepEqual(titles(openTasks({ me, day, own, items, done, hh })), ['Mine once so far', 'Everyone twice']);
  // An owner set Monday weeks (Mar 3 to 9): Sunday's check-offs belong to the week before, for every task.
  const monday = [...items, { k: 'meta', v: { name: 'Home', weekStart: 1 }, author: o }];
  assert.deepEqual(titles(openTasks({ me, day, own, items: monday, done, hh })), ['Mine twice', 'Mine once so far', 'Everyone twice', 'Walk the dog']);
  // Only an owner's meta counts.
  assert.deepEqual(titles(openTasks({ me, day, own, items: [...items, { k: 'meta', v: { name: 'Home', weekStart: 1 }, author: me }], done, hh })), ['Mine once so far', 'Everyone twice']);
});

test('the list: tasks from earlier days come first, with their day, until the next one is due', () => {
  const me = 'A'.repeat(22), o = 'O'.repeat(22), x = 'X'.repeat(22), day = '2031-03-05'; // a Wednesday
  const hh = { id: 'h1', members: new Set([me, o, x]), owners: new Set([o]) };
  const mon = { recur: { type: 'weekly', days: [1] } };
  const own = [
    { k: 'p1/task/t1', v: task('t1', 'Old one-off', '2031-03-03', { recur: { type: 'none' } }), author: me },
    { k: 'p1/task/t2', v: task('t2', 'Monday chore', '2031-03-03', mon), author: me },
    { k: 'p1/task/t3', v: task('t3', 'Monday done', '2031-03-03', { ...mon, doneDates: { '2031-03-03': true } }), author: me },
    { k: 'p1/task/t4', v: task('t4', 'Today', day), author: me },
  ];
  const items = [
    { k: 'item/e1', v: { kind: 'task', mode: 'everyone', who: 'all', ...task('e1', 'Household Monday', '2031-03-03', mon) }, author: o },
    { k: 'item/e2', v: { kind: 'task', mode: 'everyone', who: [x], ...task('e2', 'Not mine', '2031-03-03', mon) }, author: o },
    { k: 'item/e3', v: { kind: 'task', mode: 'everyone', who: 'all', ...task('e3', 'Household done', '2031-03-03', mon) }, author: o },
  ];
  // One-time household tasks stay until they're done, also by one of two or by someone who left since; not past what is read back.
  const once = (id, title, date, who = [me], mode = 'anyone') => ({ k: `item/${id}`, v: { kind: 'task', mode, who, ...task(id, title, date, { recur: { type: 'none' } }) }, author: o }), gone = 'L'.repeat(22);
  items.push(once('o1', 'Household once', '2031-02-20'), once('o2', 'Done once', '2031-02-20'), once('o3', 'Done by who left', '2031-02-20'), once('o4', 'Theirs', '2031-02-20', [x]), once('o5', 'Too old to tell', '2029-01-01'), once('o6', 'Second name left', '2031-02-20', [me, x]), once('o7', 'Sat out', '2031-02-20', [me, x], 'everyone'));
  const done = [{ k: `done/e3/2031-03-03/${me}`, v: { n: 1, at: 1, by: me }, author: me }, { k: 'done/o2/2031-02-20', v: { n: 1, at: 1, by: me }, author: me },
    { k: 'done/o3/2031-02-20', v: { n: 1, at: 1, by: gone }, author: gone }, { k: `done/o7/2031-02-20/${me}`, v: { n: 0, at: 1, skip: true }, author: me }, { k: `done/o6/2031-02-20/${x}`, v: { n: 1, at: 1, by: x }, author: x }];
  const rows = openTasks({ me, day, own, items, done, hh });
  assert.deepEqual(rows.map((r) => [r.title, r.due || null]), [['Household once', '2031-02-20'], ['Old one-off', '2031-03-03'], ['Monday chore', '2031-03-03'], ['Household Monday', '2031-03-03'], ['Today', null]]);
  assert.equal(listText('am', rows.slice(1, 2)).body, '• Mar 3 Old one-off');
});

test('the text: counts, a line per task, "+ N more" within 240 characters', () => {
  assert.deepEqual(listText('am', [{ title: 'A', time: '09:30' }, { title: 'B', time: '14:00' }, { title: 'C' }]), { title: 'Today’s tasks: 3', body: '• 9:30 AM A\n• 2 PM B\n• C' });
  const t = listText('pm', Array.from({ length: 40 }, (_, i) => ({ title: `Task number ${i}` })));
  assert.equal(t.title, 'Still to do today: 40');
  assert.ok(t.body.length <= 240 && /\+ \d+ more$/.test(t.body));
});

test('PUT /api/account/day-notices: strict, needs a session, both off removes it', async () => {
  const a = await account();
  assert.equal((await call('PUT', '/api/account/day-notices', { body: { am: '06:00', pm: '16:00', tz: 'UTC' } })).status, 401);
  for (const b of [{ am: '6:00', pm: null, tz: 'UTC' }, { am: '06:00', pm: '24:00', tz: 'UTC' }, { am: '06:00', pm: null, tz: 'Nowhere/City' }])
    assert.equal((await call('PUT', '/api/account/day-notices', { token: a.token, body: b })).status, 400, JSON.stringify(b));
  const r = await call('PUT', '/api/account/day-notices', { token: a.token, body: { am: '06:00', pm: '16:00', tz: 'America/Chicago' } });
  assert.equal(r.status, 200);
  assert.ok(r.body.next > Date.now());
  assert.equal((await db.prepare('SELECT am, pm, tz FROM day_notices WHERE account_id = ?1').bind(a.id).first()).pm, '16:00');
  assert.equal((await call('PUT', '/api/account/day-notices', { token: a.token, body: { am: null, pm: null, tz: 'UTC' } })).status, 200);
  assert.equal(await db.prepare('SELECT 1 FROM day_notices WHERE account_id = ?1').bind(a.id).first(), null);
});

test('cron: sends each list once at its time, the 4 PM one replaces the morning one, nothing when all is done, never late', async () => {
  const O = await account(), M = await account();
  assert.equal((await call('POST', '/api/household', { token: O.token, body: { id: rnd(16) } })).status, 201);
  await join(O, M);
  await device(M);
  await db.prepare('UPDATE devices SET last_seen = ?1').bind(Date.UTC(2031, 2, 2)).run(); // else the 60-day alert comes too
  const { household_id: hid } = await db.prepare('SELECT household_id FROM household_members WHERE account_id = ?1').bind(M.id).first();
  const items = (await db.prepare("SELECT id FROM hh_spaces WHERE household_id = ?1 AND kind = 'items'").bind(hid).first()).id;
  const doneSp = (await db.prepare("SELECT id FROM hh_spaces WHERE household_id = ?1 AND kind = 'done'").bind(hid).first()).id;
  const day = '2031-03-03';
  await put(M.id, 'p1/task/t1', task('t1', 'Water plants', '2031-03-01'));
  await put(items, 'item/e1', { kind: 'task', mode: 'everyone', who: 'all', ...task('e1', 'Take out trash', '2031-03-01') }, O.id);
  await put(items, 'item/e2', { kind: 'task', mode: 'everyone', who: 'all', ...task('e2', 'Dentist', day, { time: '08:30', recur: { type: 'none' } }) }, O.id);
  // Set the times while it's Mar 2 evening in Chicago.
  await db.prepare("INSERT INTO day_notices (account_id, am, pm, tz, next_at, next_kind, next_date, updated_at) VALUES (?1, '06:00', '16:00', 'America/Chicago', ?2, 'am', ?3, 0)")
    .bind(M.id, Date.UTC(2031, 2, 3, 12, 0), day).run();
  const at = Date.UTC(2031, 2, 3, 12, 0);
  let from = pushed.length;
  await cron(at - 60000);
  assert.equal(mine(M, from).length, 0, 'not yet');
  await cron(at);
  await cron(at + 60000);
  let got = mine(M, from);
  assert.equal(got.length, 1, 'once');
  assert.equal(got[0].tag, `day:${day}`);
  assert.equal(got[0].hh.kind, 'day');
  assert.deepEqual(textOf(got[0]), { title: 'Today’s tasks: 3', body: '• 8:30 AM Dentist\n• Water plants\n• Take out trash', url: `#open/day/${day}` });
  // By 4 PM the trash is out.
  await put(doneSp, `done/e1/${day}/${M.id}`, { n: 1, at: 1, by: M.id }, M.id);
  from = pushed.length;
  await cron(Date.UTC(2031, 2, 3, 22, 0));
  got = mine(M, from);
  assert.equal(got.length, 1);
  assert.equal(got[0].tag, `day:${day}`, 'same tag: replaces the morning list');
  assert.deepEqual(textOf(got[0]), { title: 'Still to do today: 2', body: '• 8:30 AM Dentist\n• Water plants', url: `#open/day/${day}` });
  // Next morning everything is done (Water plants ticked for Mar 4 too): no notice.
  await put(M.id, 'p1/task/t1', task('t1', 'Water plants', '2031-03-01', { doneDates: { '2031-03-04': true } }));
  await put(doneSp, `done/e1/2031-03-04/${M.id}`, { n: 1, at: 1, by: M.id }, M.id);
  await put(doneSp, `done/e2/${day}/${M.id}`, { n: 1, at: 1, by: M.id }, M.id); // a one-time one stays until it's done
  from = pushed.length;
  await cron(Date.UTC(2031, 2, 4, 12, 0));
  assert.equal(mine(M, from).length, 0, 'nothing left: no notice');
  assert.equal((await db.prepare('SELECT next_kind FROM day_notices WHERE account_id = ?1').bind(M.id).first()).next_kind, 'pm');
  // The cron wasn't running for an hour: skipped, never sent late, and it moves on.
  from = pushed.length;
  await cron(Date.UTC(2031, 2, 4, 23, 0));
  assert.equal(mine(M, from).length, 0, 'late');
  assert.equal((await db.prepare('SELECT next_at FROM day_notices WHERE account_id = ?1').bind(M.id).first()).next_at, Date.UTC(2031, 2, 5, 12, 0));
});

test('purge drops rows of accounts that are gone', async () => {
  await db.prepare("INSERT INTO day_notices (account_id, am, pm, tz, next_at, next_kind, next_date, updated_at) VALUES ('gone', '06:00', NULL, 'UTC', 1, 'am', '2031-01-01', 0)").run();
  await cron(Date.UTC(2031, 0, 1, 3, 0, 0));
  assert.equal(await db.prepare("SELECT 1 FROM day_notices WHERE account_id = 'gone'").first(), null);
});
