const __ROOT = require('path').resolve(__dirname, '..');
// 2.9.0 (docs/sync/plain-switch.md): the encryption switch. Real Worker in Miniflare (port 8855). Covers: while the
// switch is held back nothing changes on the server; the owner's phone rewrites its own account and the household's
// spaces readable in one go (old copies kept aside in records_e2e); a member whose own account hasn't switched yet still
// reads and writes the switched household; the member's phone then switches its own account; a second device signed in
// later reads everything; an app from before the switch is told to update; old copies don't count as data.
const { chromium } = require('playwright');
const fs = require('fs');
const crypto = require('crypto');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8855';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const data = (tasks = []) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: true, timeFormat: '24' }, tasks, habits: [], logs: {}, journal: {}, exercises: [], workouts: [] });

async function openApp(browser, pid, name, tasks = [], hold = false) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: 'light', deviceScaleFactor: 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  if (hold) await ctx.route('**/api/sync/convert*', (r) => r.abort()); // an old app: never switches
  await ctx.addInitScript(([api, rkey, pid, name, d]) => {
    if (localStorage.getItem('dailyTracker:pushConfig')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: pid, profiles: [{ id: pid, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:' + pid, JSON.stringify(d));
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ serverUrl: api, publicKey: 'BTestPublicKeyForPlainSwitch', registerKey: rkey }));
  }, [API, RKEY, pid, name, data(tasks)]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP); await p.waitForTimeout(500);
  return { ctx, p };
}
const lsJSON = (p, k) => p.evaluate((x) => JSON.parse(localStorage.getItem(x) || 'null'), k);
const syncNow = (p) => p.evaluate(async () => (await import('./js/sync.js')).syncNow());
const waitFor = async (fn, ms = 10000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => false); if (v) return v; await sleep(200); } return v; };
const H = (p, src, arg) => p.evaluate(async ([s, a]) => {
  const S = await import('./js/sync.js'); const HH = await import('./js/household.js'); const N = await import('./js/noticeLink.js');
  try { return await new Function('S', 'H', 'N', 'a', 'return (async () => {' + s + '})()')(S, HH, N, a); } catch (e) { return { err: e.message, code: e.code || null }; }
}, [src, arg]);
const pad = (n) => String(n).padStart(2, '0');
const TODAY = ((d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`)(new Date());
const item = (id, title, who) => ({ kind: 'task', mode: 'anyone', who, open: true, id, title, notes: '', date: TODAY, time: null, recur: { type: 'none', days: [], interval: 2 }, createdAt: 1, order: 0 });
const readable = (blob) => { try { const v = JSON.parse(Buffer.from(blob, 'base64url').toString('utf8')); return v && typeof v === 'object'; } catch { return false; } };
const allData = (p) => p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('dailyTracker:data:')).map((k) => localStorage.getItem(k)).join('\n'));
const titles = (p) => p.evaluate(async () => { const F = await import('./js/family.js'); const m = F.model(); return m ? [...m.items.values()].map((i) => i.fields?.title) : []; }).catch(() => []);
const sees = (p, ...ts) => waitFor(async () => { const t = await titles(p); return ts.every((x) => t.includes(x)); }, 15000);

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8855, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  const syncAll = async (...pages) => { for (let i = 0; i < 3; i++) for (const p of pages) await syncNow(p); };
  const q = async (sql, ...b) => (await db.prepare(sql).bind(...b).all()).results;

  // ===== Setup with the switch held back (like apps from before 2.9.0): owner O with a task, member M =====
  const O = await openApp(browser, 'po', 'Olive', [{ id: 't1', title: 'Dentist visit', date: TODAY, time: '10:15' }], true);
  const M = await openApp(browser, 'pm', 'Max', [], true);
  for (const [X, u, pid] of [[O, 'plowner', 'po'], [M, 'plmember', 'pm']]) {
    await H(X.p, `await S.createAccount({ username: '${u}', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['${pid}']); await S.syncNow(); await S.ensureKeyPair(); await S.syncNow();`);
  }
  const oid = (await lsJSON(O.p, 'dailyTracker:sync')).accountId, mid = (await lsJSON(M.p, 'dailyTracker:sync')).accountId;
  await H(O.p, `return H.createHousehold({ name: 'Plain' });`);
  await syncAll(O.p);
  const inv = await H(O.p, `return H.makeInvite({ name: 'Max', role: 'member' });`);
  await H(M.p, `return H.acceptInvite(a);`, inv.link);
  await syncAll(O.p);
  await H(O.p, `return H.refresh();`);
  await H(O.p, `return H.confirmJoin(a);`, inv.id);
  await syncAll(M.p, O.p, M.p);
  const wA = await H(O.p, `return H.famWrite([{ space: 'items', k: 'item/plainA', v: a }]);`, item('plainA', 'Take out trash', [oid, mid]));
  assert(!wA?.err, 'S0a the owner adds a household item: ' + JSON.stringify(wA));
  await syncAll(O.p, M.p, O.p, M.p);
  assert(await sees(M.p, 'Take out trash'), 'S0 the member reads the encrypted household item: ' + JSON.stringify(await titles(M.p)));

  const spaces = await q('SELECT id, kind, plain_at FROM hh_spaces');
  const oRows = (await q('SELECT rid, blob FROM records WHERE account_id = ?1', oid));
  assert(spaces.length >= 3 && spaces.every((s) => s.plain_at == null), 'S1 nothing switched while held back: ' + JSON.stringify(spaces.map((s) => [s.kind, s.plain_at])));
  assert((await q('SELECT plain_at FROM accounts')).every((a) => a.plain_at == null), 'S2 no account switched');
  assert(oRows.length > 3 && !oRows.some((r) => readable(r.blob)), 'S3 the owner\'s rows are scrambled: ' + oRows.length);
  assert((await q('SELECT COUNT(*) n FROM records_e2e'))[0].n === 0, 'S4 no old copies yet');

  // ===== The owner's phone gets 2.9.0: it switches its own account and the household spaces =====
  await O.ctx.unroute('**/api/sync/convert*');
  await O.p.reload(); await O.p.waitForTimeout(500);
  await syncAll(O.p);
  const oAcct = await waitFor(async () => (await q('SELECT plain_at FROM accounts WHERE id = ?1', oid))[0].plain_at, 10000);
  assert(oAcct, 'P1 the owner\'s account switched');
  const sw = await waitFor(async () => { const v = await q('SELECT kind, plain_at FROM hh_spaces'); return v.every((s) => s.kind === 'acct' || s.plain_at) && v; }, 10000);
  assert(sw, 'P2 the household spaces switched: ' + JSON.stringify(await q('SELECT kind, plain_at FROM hh_spaces')));
  const oNow = await q('SELECT blob, epoch FROM records WHERE account_id = ?1', oid);
  assert(oNow.length > 0 && oNow.every((r) => readable(r.blob) && r.epoch === 0), 'P3 the owner\'s rows are readable now: ' + oNow.length);
  assert((await q('SELECT COUNT(*) n FROM records_e2e WHERE account_id = ?1', oid))[0].n === oRows.length, 'P4 every old row of the owner kept aside');
  const mRows = await q('SELECT blob FROM records WHERE account_id = ?1', mid);
  assert(mRows.length > 0 && !mRows.some((r) => readable(r.blob)), 'P5 the owner never touches the member\'s own account');
  assert((await allData(O.p)).includes('Dentist visit'), 'P6 the owner still has the task');
  assert(await sees(O.p, 'Take out trash'), 'P7 the owner still reads the household item: ' + JSON.stringify(await titles(O.p)));

  // ===== The member's phone (still held back) reads and writes the switched household =====
  const wB = await H(O.p, `return H.famWrite([{ space: 'items', k: 'item/plainB', v: a }]);`, item('plainB', 'Water plants', [oid, mid]));
  assert(!wB?.err, 'M0 the owner adds an item after the switch: ' + JSON.stringify(wB));
  await syncAll(O.p, M.p, M.p);
  assert(await sees(M.p, 'Water plants'), 'M1 the member reads an item written after the switch: ' + JSON.stringify(await titles(M.p)));
  const before = (await q('SELECT COUNT(*) n FROM records r JOIN hh_spaces s ON s.id = r.account_id WHERE s.kind = ?1', 'done'))[0].n;
  const dw = await H(M.p, `return H.famWrite([{ space: 'done', k: H.famKey.anyDone('plainB', '${TODAY}'), v: { n: 1, at: Date.now(), by: '${mid}' } }]);`);
  await syncAll(M.p, O.p);
  const doneRows = await q('SELECT r.blob FROM records r JOIN hh_spaces s ON s.id = r.account_id WHERE s.kind = ?1', 'done');
  assert(!dw?.err && doneRows.length > before && doneRows.every((r) => readable(r.blob)), 'M2 the member writes readable rows to the switched space: ' + JSON.stringify(dw));
  const mSyncErr = await lsJSON(M.p, 'dailyTracker:sync');
  assert(!mSyncErr?.error, 'M3 no sync error on the member: ' + JSON.stringify(mSyncErr?.error || null));

  // ===== The member's phone gets 2.9.0: it switches its own account =====
  await M.ctx.unroute('**/api/sync/convert*');
  await M.p.reload(); await M.p.waitForTimeout(500);
  await syncAll(M.p);
  assert(await waitFor(async () => (await q('SELECT plain_at FROM accounts WHERE id = ?1', mid))[0].plain_at, 10000), 'M4 the member\'s account switched');
  assert((await q('SELECT blob FROM records WHERE account_id = ?1', mid)).every((r) => readable(r.blob)), 'M5 the member\'s rows are readable');
  assert(await sees(M.p, 'Take out trash', 'Water plants'), 'M6 the member still reads the household');

  // ===== A second device signed in later reads everything =====
  const O2 = await openApp(browser, 'pz', 'Spare');
  await H(O2.p, `await S.signIn({ username: 'plowner', password: '${PW}' }); await S.syncNow(); await S.ensureKeyPair(); await S.syncNow();`);
  await syncAll(O2.p);
  assert(await waitFor(async () => (await allData(O2.p)).includes('Dentist visit')), 'D1 a new device gets the task');
  assert(await sees(O2.p, 'Take out trash', 'Water plants'), 'D2 and the household items: ' + JSON.stringify(await titles(O2.p)));

  // ===== An app from before the switch is told to update; old copies don't count =====
  const tok = (await lsJSON(O.p, 'dailyTracker:sync')).token;
  const old = await fetch(API + '/api/sync/pull?since=0&limit=10&epochs=1', { headers: { Authorization: 'Bearer ' + tok, Origin: 'http://localhost:8080' } });
  const ob = await old.json().catch(() => ({}));
  assert(old.status === 409 && ob.code === 'UPDATE_APP', 'U1 an old app gets "update the app": ' + old.status + ' ' + ob.code);
  const acc = (await q('SELECT records FROM accounts WHERE id = ?1', oid))[0].records;
  assert(acc === (await q('SELECT COUNT(*) n FROM records WHERE account_id = ?1', oid))[0].n, 'U2 the row count leaves out the old copies');

  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + (e.stack || e)); process.exit(1); });
