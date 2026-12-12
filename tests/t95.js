const __ROOT = require('path').resolve(__dirname, '..');
// Households, stage-2 blockers (SYNC.md > Stage 1 as built #22). Real Worker in Miniflare.
// Covers: re-asserting rows another writer put on keys owners may not write (settings, meta tombstone): this device's own
// value is pushed again with a higher t and wins; nothing is pushed or invented when it has no local value; acct/* is never
// re-asserted; householdReady() (private keys + full pull + no legacy register key); the compaction tombstone helper.
const { chromium } = require('playwright');
const fs = require('fs');
const crypto = require('crypto');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8835';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = keyOf(new Date());
const task = (id, title) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1 });
const data = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: false, timeFormat: '24' }, tasks: [], habits: [], logs: {}, exercises: [], workouts: [], ...o });
const b64u = (b) => Buffer.from(b).toString('base64url');
const unb = (s) => Buffer.from(s, 'base64url');

async function openApp(browser, { profiles = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: 'light', deviceScaleFactor: 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.route('**/api/sync/convert*', (r) => r.abort()); // encrypted rows and epochs: hold back the 2.9.0 switch (t120)
  await ctx.addInitScript(([profs, api, rkey]) => {
    if (localStorage.getItem('dailyTracker:pushConfig')) return;
    if (profs) {
      localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: profs[0][0], profiles: profs.map(([id, name]) => ({ id, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } })) }));
      for (const [id, , d] of profs) localStorage.setItem('dailyTracker:data:' + id, JSON.stringify(d));
    }
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ serverUrl: api, registerKey: rkey }));
  }, [profiles, API, RKEY]);
  const p = await ctx.newPage();
  p.__reqs = [];
  p.on('request', (r) => { if (r.url().startsWith(API)) p.__reqs.push({ url: r.url(), method: r.method(), body: r.postData() }); });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP); await p.waitForTimeout(500);
  return { ctx, p };
}
const lsJSON = (p, k) => p.evaluate((x) => JSON.parse(localStorage.getItem(x) || 'null'), k);
const syncSt = (p) => lsJSON(p, 'dailyTracker:sync');
const profData = (p, id) => lsJSON(p, 'dailyTracker:data:' + id);
const syncNow = (p) => p.evaluate(async () => (await import('./js/sync.js')).syncNow());
const mutate = (p, id, fnSrc) => p.evaluate(async ([id, src]) => { const s = await import('./js/store.js'); return s.mutateProfileData(id, new Function('s', src)); }, [id, fnSrc]);
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(150); } return v; };

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8835, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  const S = (p, fn, arg) => p.evaluate(async ([src, a]) => { const m = await import('./js/sync.js'); const C = await import('./js/syncCrypto.js'); return new Function('S', 'C', 'a', 'return (async () => {' + src + '})()')(m, C, a); }, [fn, arg]);

  const A = await openApp(browser, { profiles: [['pa', 'Ann', data({ tasks: [task('t1', 'first')] })]] });
  await S(A.p, `await S.createAccount({ username: 'hhblock', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['pa']); await S.syncNow();`);
  const aid = (await syncSt(A.p)).accountId;
  const sv = await A.p.evaluate(async () => (await import('./js/store.js')).SCHEMA_VERSION);
  const OWN = 'accountOWNERxxxxxxxxxx', odev = b64u(crypto.randomBytes(16));
  const rowOf = async (k) => {
    const rid = await S(A.p, `const k = await C.loadKeys(); return C.ridOf(k.macKey, a);`, k);
    return db.prepare('SELECT rid, t, dev, blob, writer FROM records WHERE account_id = ?1 AND rid = ?2').bind(aid, rid).first();
  };
  const decRow = (row) => S(A.p, `const k = await C.loadKeys(); return C.decryptRecord(k.encKey, a.rid, a.blob);`, { rid: row.rid, blob: row.blob });
  const inject = async (k, v, t) => {
    const e = await S(A.p, `const k = await C.loadKeys(); const rid = await C.ridOf(k.macKey, a.k); return { rid, blob: await C.encryptRecord(k.encKey, rid, { k: a.k, v: a.v, t: a.t, dev: a.dev, sv: a.sv }) };`, { k, v, t, dev: odev, sv });
    const { seq } = await db.prepare('SELECT seq FROM accounts WHERE id = ?1').bind(aid).first();
    await db.prepare('INSERT OR REPLACE INTO records (account_id, rid, seq, t, dev, blob, epoch, writer) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7)').bind(aid, e.rid, seq + 1, t, odev, e.blob, OWN).run();
    await db.prepare('UPDATE accounts SET seq = seq + 1 WHERE id = ?1').bind(aid).run();
  };

  // ===== 1. A passed-over settings row: the member's value is pushed again and wins =====
  let mine = await rowOf('pa/set/theme');
  assert(mine && mine.writer === null && (await decRow(mine)).v === 'light', 'setup: the member\'s own theme row is on the server');
  const t1 = Date.now() + 4000;
  await inject('pa/set/theme', 'dark', t1);
  assert((await rowOf('pa/set/theme')).writer === OWN, 'the owner\'s row now holds the key');
  assert(await syncNow(A.p), 'syncs');
  let r1 = await rowOf('pa/set/theme');
  const d1 = await decRow(r1);
  assert(r1.writer === null && d1.v === 'light' && r1.t === t1 + 1, 'the member\'s value is pushed again with t = row.t + 1 and wins on the server');
  assert((await profData(A.p, 'pa')).settings.theme === 'light', 'the owner\'s value is never applied locally');
  A.p.__reqs = [];
  await syncNow(A.p);
  assert(!A.p.__reqs.some((x) => /sync\/push/.test(x.url) && /pa\/set\/theme/.test(x.body || '')), 'nothing is pushed again afterwards');

  // ===== 2. A passed-over meta tombstone: the profile's meta is pushed again =====
  const t2 = Date.now() + 5000;
  await inject('pa/meta', null, t2);
  assert(await syncNow(A.p), 'syncs with a meta tombstone from another writer');
  const m2 = await rowOf('pa/meta');
  const dm = await decRow(m2);
  assert(m2.writer === null && dm.v && dm.v.name === 'Ann' && m2.t === t2 + 1, 'the profile meta is re-pushed over the owner\'s tombstone');
  assert((await lsJSON(A.p, 'dailyTracker:profiles')).profiles.some((x) => x.id === 'pa'), 'the profile is still here');

  // ===== 3. No local value: nothing pushed, nothing invented or deleted =====
  const t3 = Date.now() + 6000;
  await inject('pa/sleep/' + TODAY, { rating: 4 }, t3);
  await inject('acct/registerKey', 'owner-planted-key-1', t3);
  A.p.__reqs = [];
  assert(await syncNow(A.p), 'syncs with rows for keys it has no value for');
  const j = await rowOf('pa/sleep/' + TODAY);
  assert(j && j.writer === OWN && j.t === t3, 'the owner\'s sleep row stays as it is (not re-pushed, not deleted)');
  const ar = await rowOf('acct/registerKey');
  assert(ar && ar.writer === OWN && ar.t === t3, 'an acct/* row of another writer is never re-asserted');
  assert(!((await profData(A.p, 'pa')).sleep || {})[TODAY], 'and nothing is invented locally');
  assert(!A.p.__reqs.some((x) => /sync\/push/.test(x.url) && /"records":\[\{/.test(x.body || '') && x.body.includes(j.rid)), 'no push touched the sleep row');

  // ===== 4. householdReady() =====
  const ready = () => S(A.p, `return S.householdReady();`);
  let rd = await ready();
  assert(rd.ok === true, 'ready after sign-up and a full pull: ' + JSON.stringify(rd));
  const setSt = (patch) => A.p.evaluate((pt) => { const s = JSON.parse(localStorage.getItem('dailyTracker:sync')); localStorage.setItem('dailyTracker:sync', JSON.stringify({ ...s, ...pt })); }, patch);
  await setSt({ legacyRk: [1, 'dev', 0] });
  rd = await ready();
  assert(rd.ok === false && rd.reason === 'LEGACY_REGISTER_KEY', 'not ready while legacyRk is set');
  const chk = await S(A.p, `return (await C.loadKeys()).check;`);
  await setSt({ legacyRk: null, privPulled: null });
  rd = await ready();
  assert(rd.ok === false && rd.reason === 'NOT_PULLED', 'not ready while a full pull is still due');
  await setSt({ privPulled: chk });
  await A.p.evaluate(async () => { const C = await import('./js/syncCrypto.js'); const k = await C.loadKeys(); delete k.pEnc; delete k.pMac; await C.saveKeys(k); });
  let pullsSeen = 0;
  await A.ctx.route(API + '/api/sync/pull*', (r) => (pullsSeen++ ? r.abort() : r.continue()));
  await A.p.reload(); await A.p.waitForTimeout(600);
  rd = await ready();
  // (the unlock may already have derived them again: then the full pull it schedules is still due)
  assert(rd.ok === false && (rd.reason === 'NO_PRIVATE_KEYS' || rd.reason === 'NOT_PULLED'), 'not ready without the private keys / before the full pull with them: ' + JSON.stringify(rd));
  assert(await waitFor(async () => (await A.p.evaluate(async () => !!(await (await import('./js/syncCrypto.js')).loadKeys())?.pEnc))), 'the private keys are derived at the next unlock');
  // derivation (any path) sets full and leaves privPulled null, before anything is set by hand
  const st1 = await syncSt(A.p);
  assert(st1.full === true && !st1.privPulled, 'key derivation sets full and clears privPulled');
  rd = await ready();
  assert(rd.ok === false && rd.reason === 'NOT_PULLED', 'private keys derived but the full pull with them not done yet: not ready ' + JSON.stringify(rd));
  await A.ctx.unroute(API + '/api/sync/pull*');
  await waitFor(async () => { await syncNow(A.p); return (await ready()).ok; });
  assert((await ready()).ok === true, 'ready again after the full pull with the private keys');

  // H1 race: an incremental cycle that started before the keys were derived finishes with full:false; that is not a full pull under them
  await setSt({ privPulled: null, full: false });
  rd = await ready();
  assert(rd.ok === false && rd.reason === 'NOT_PULLED', 'full:false alone (an overlapping incremental cycle) never makes it ready');
  assert(await syncNow(A.p) && (await ready()).ok === false, 'an incremental pull does not set privPulled');
  await setSt({ full: true });
  await waitFor(async () => { await syncNow(A.p); return (await ready()).ok; });
  assert((await ready()).ok === true && (await syncSt(A.p)).privPulled === chk, 'a complete full pull under the private keys sets privPulled = the keys\' check');

  // ===== 4b. Re-assert only when the row is newer than the device's own entry =====
  const sh = () => A.p.evaluate(async () => (await (await import('./js/syncCrypto.js')).idb('shadow', 'readonly', (x) => x.get('pa'))));
  const ownT = (await sh())['pa/set/theme'][1];
  await inject('pa/set/theme', 'dark', ownT - 1000);
  await setSt({ full: true });
  A.p.__reqs = [];
  assert(await syncNow(A.p), 'full pull with an older row from another writer');
  assert(!A.p.__reqs.some((x) => /sync\/push/.test(x.url) && /"records":\[\{/.test(x.body || '')), 'an older passed-over row is not re-asserted (no push on a full pull)');
  assert((await rowOf('pa/set/theme')).writer === OWN, 'and stays as it is');
  // A row from the account's own other device (writer null) is never re-asserted: it is applied.
  {
    const t = Date.now() + 7000;
    const e = await S(A.p, `const k = await C.loadKeys(); const rid = await C.ridOf(k.macKey, a.k); return { rid, blob: await C.encryptRecord(k.encKey, rid, { k: a.k, v: a.v, t: a.t, dev: a.dev, sv: a.sv }) };`, { k: 'pa/set/weekStart', v: 0, t, dev: odev, sv });
    const { seq } = await db.prepare('SELECT seq FROM accounts WHERE id = ?1').bind(aid).first();
    await db.prepare('INSERT OR REPLACE INTO records (account_id, rid, seq, t, dev, blob, epoch, writer) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, NULL)').bind(aid, e.rid, seq + 1, t, odev, e.blob).run();
    await db.prepare('UPDATE accounts SET seq = seq + 1 WHERE id = ?1').bind(aid).run();
    await syncNow(A.p);
    const w = await rowOf('pa/set/weekStart');
    assert(w.dev === odev && w.t === t && w.writer === null && (await profData(A.p, 'pa')).settings.weekStart === 0, 'a writer-null row is applied, never re-asserted');
  }
  // A local deletion (shadow tombstone) is re-asserted too.
  {
    const Y = keyOf(new Date(Date.now() - 86400000));
    await mutate(A.p, 'pa', `s.sleep = s.sleep || {}; s.sleep['${Y}'] = { rating: 3, asleep: null, woke: null, wakeups: null };`);
    await syncNow(A.p);
    // the deletion is still waiting in the outbox (pushes blocked) when the owner's newer row arrives
    await A.ctx.route(API + '/api/sync/push*', (r) => r.abort());
    await mutate(A.p, 'pa', `delete s.sleep['${Y}'];`);
    const tY = Date.now() + 8000;
    await inject('pa/sleep/' + Y, { rating: 5 }, tY);
    await syncNow(A.p);
    const shY = (await sh())['pa/sleep/' + Y];
    assert(shY && shY[0] === null && shY[1] === tY + 1 && shY[3] === 1, 'the pending shadow tombstone is re-asserted (t = row.t + 1)');
    await A.ctx.unroute(API + '/api/sync/push*');
    assert(await syncNow(A.p), 'syncs');
    const ry = await rowOf('pa/sleep/' + Y);
    assert(ry.writer === null && ry.t === tY + 1 && (await decRow(ry)).v === null, 'the shadow tombstone is re-asserted: the server ends deleted');
  }

  // ===== 5. Compaction helper: the legacy register key becomes a tombstone =====
  const c = await S(A.p, `
    const keys = await C.loadKeys();
    const es = C.newEpochSecret(); const ek = await C.epochKeys(es);
    const oldRid = await C.ridOf(keys.macKey, 'acct/registerKey');
    const out = await S.compactionRegisterKeyTombstone(keys, ek, { rid: oldRid, t: 5000, k: 'acct/registerKey' }, 'devX', 100);
    const other = await S.compactionRegisterKeyTombstone(keys, ek, { rid: oldRid, t: 5000, k: 'pa/task/t1' }, 'devX', 100);
    const dec = out && await C.decryptRecord(ek.encKey, out.rid, out.blob);
    return { oldRid, out: out && { rid: out.rid, t: out.t, dev: out.dev, replaces: out.replaces, blobLen: out.blob.length }, newRid: await C.ridOf(ek.macKey, 'acct/registerKey'), dec, other };
  `);
  assert(c.out && c.out.replaces === c.oldRid && c.out.rid === c.newRid && c.out.rid !== c.oldRid, 'compaction: a push record under the current epoch with replaces = the old rid');
  assert(c.dec && c.dec.k === 'acct/registerKey' && c.dec.v === null && c.dec.t === 5001 && c.out.t === 5001, 'it is a tombstone (no value re-encrypted), t = max(now, old t + 1)');
  assert(c.other === null, 'other keys are left to the ordinary compaction');

  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed ' + (e?.stack || e)); process.exitCode = 1; process.exit(1); });
