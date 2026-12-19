const __ROOT = require('path').resolve(__dirname, '..');
// 3.23.0: the household's week start (Settings › Household › Week starts on). Real Worker in Miniflare (port 8859): needs a
// household, its sync to another person's phone, and a reload. Week math itself is in tests/unit/perWeek.test.mjs.
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8859';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const data = () => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: true, timeFormat: '24' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [] });

async function openApp(browser, pid, name) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: 'light', deviceScaleFactor: 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript(([api, rkey, pid, name, d]) => {
    if (localStorage.getItem('dailyTracker:pushConfig')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: pid, profiles: [{ id: pid, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:' + pid, JSON.stringify(d));
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ serverUrl: api, publicKey: 'BTestPublicKeyForNoticeLink', registerKey: rkey }));
  }, [API, RKEY, pid, name, data()]);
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
  const S = await import('./js/sync.js'); const HH = await import('./js/household.js'); const D = await import('./js/dates.js');
  try { return await new Function('S', 'H', 'D', 'a', 'return (async () => {' + s + '})()')(S, HH, D, a); } catch (e) { return { err: e.message, code: e.code || null }; }
}, [src, arg]);
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(500));
const text = (p, sel = 'main') => p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ')).catch(() => '');

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8859, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  const syncAll = async (...pages) => { for (let i = 0; i < 3; i++) for (const p of pages) await syncNow(p); };

  // ===== Setup: owner O, member M =====
  const O = await openApp(browser, 'po', 'Olive'), M = await openApp(browser, 'pm', 'Max');
  for (const [X, u, pid] of [[O, 'wsowner', 'po'], [M, 'wsmember', 'pm']]) {
    await H(X.p, `await S.createAccount({ username: '${u}', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['${pid}']); await S.syncNow(); await S.syncNow();`);
  }
  await H(O.p, `return H.createHousehold({ name: 'Weeks' });`);
  await syncAll(O.p);
  const inv = await H(O.p, `return H.makeInvite({ name: 'Max', role: 'member' });`);
  await H(M.p, `return H.acceptInvite(a);`, inv.link);
  await syncAll(O.p);
  await H(O.p, `return H.refresh();`);
  await H(O.p, `return H.confirmJoin(a);`, inv.id);
  await syncAll(M.p, O.p, M.p, O.p);
  const ws = (p) => H(p, `return D.weekStartDay();`);
  const weekFrom = (p) => p.evaluate(async () => { const L = await import('./js/pulseLogic.js'); const D = await import('./js/dates.js'); const T = await import('./js/store.js'); return [L.periodRange('week', T.getState(), D.todayKey()).from, D.dow(L.periodRange('week', T.getState(), D.todayKey()).from)]; });
  assert(await ws(O.p) === 0 && await ws(M.p) === 0, 'D1 Sunday by default');

  // ===== Settings: owners pick, members see =====
  await go(O.p, '#settings/household');
  assert(await waitFor(async () => O.p.locator('.hh-week .segmented button').count().then((n) => n === 2), 8000), 'S1 the owner gets Sun / Mon');
  assert(/Week starts on/.test(await text(O.p)) && /past weeks included/.test(await text(O.p)), 'S2 with its label and note');
  await go(M.p, '#settings/household');
  assert(await waitFor(async () => (await M.p.locator('#hh-week-day').textContent({ timeout: 500 }).catch(() => '')) === 'Sunday', 8000), 'S3 a member sees Sunday, no control');
  assert(await M.p.locator('.hh-week .segmented').count() === 0, 'S4 and can’t change it');
  const refused = await H(M.p, `return H.setHouseholdWeekStart(1);`);
  assert(refused?.code === 'NOT_OWNER', 'S5 the API refuses a member: ' + JSON.stringify(refused));

  await O.p.locator('.hh-week .segmented button:text-is("Mon")').click();
  assert(await waitFor(async () => (await ws(O.p)) === 1, 8000), 'S6 Monday on the owner’s phone right away');
  assert(await waitFor(async () => /Weeks now start on Monday/.test(await text(O.p, '#toasts')), 4000), 'S7 a toast says so');
  const [oFrom, oDow] = await weekFrom(O.p);
  assert(oDow === 1, 'S8 Stats This week starts on a Monday: ' + oFrom);
  assert(await O.p.evaluate(() => localStorage.getItem('dailyTracker:hhWeekStart')) === '1', 'S9 kept on the device');

  // ===== It reaches the member; a reload keeps it from the first screen =====
  await syncAll(O.p, M.p);
  assert(await waitFor(async () => { await syncNow(M.p); await H(M.p, 'return H.refresh();'); return (await ws(M.p)) === 1; }, 15000), 'M1 the member’s phone follows');
  assert(await waitFor(async () => (await M.p.locator('#hh-week-day').textContent({ timeout: 500 }).catch(() => '')) === 'Monday', 8000), 'M2 Settings shows Monday');
  await M.p.route('**/127.0.0.1:8859/**', (r) => r.abort()); // offline: only the kept copy can say Monday
  await M.p.reload(); await M.p.waitForTimeout(300);
  assert(await ws(M.p) === 1 && (await weekFrom(M.p))[1] === 1, 'M3 after a reload, offline, weeks still start on Monday');
  await M.p.unroute('**/127.0.0.1:8859/**');

  // ===== The picture and the week start don't overwrite each other =====
  const av = { type: 'emoji', emoji: '🏠', color: '#6366f1' };
  const r1 = await H(O.p, `return H.setHouseholdAvatar(a);`, av);
  assert(!r1?.err && await ws(O.p) === 1, 'P1 a new picture keeps Monday');
  await H(O.p, `return H.setHouseholdWeekStart(1);`);
  assert(!!(await H(O.p, `return H.householdAvatar();`)), 'P2 and Monday keeps the picture');

  // ===== The server sees it (day lists) =====
  const metaRows = (await db.prepare("SELECT blob FROM records r JOIN hh_spaces s ON s.id = r.account_id WHERE s.kind = 'items'").all()).results
    .map((r) => { try { return JSON.parse(Buffer.from(r.blob, 'base64url').toString('utf8')); } catch { return null; } }).filter((x) => x?.k === 'meta');
  assert(metaRows.length === 1 && metaRows[0].v.weekStart === 1 && metaRows[0].v.name === 'Weeks', 'V1 the household record on the server: ' + JSON.stringify(metaRows.map((x) => x.v)));

  // ===== Back to Sunday =====
  await go(O.p, '#settings/household');
  await O.p.locator('.hh-week .segmented button:text-is("Sun")').click();
  assert(await waitFor(async () => (await ws(O.p)) === 0, 8000), 'B1 Sunday again');
  assert(await O.p.evaluate(() => localStorage.getItem('dailyTracker:hhWeekStart')) === null, 'B2 the kept copy is cleared');
  await syncAll(O.p, M.p);
  assert(await waitFor(async () => { await syncNow(M.p); await H(M.p, 'return H.refresh();'); return (await ws(M.p)) === 0; }, 15000), 'B3 and on the member’s phone');

  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + (e.stack || e)); process.exit(1); });
