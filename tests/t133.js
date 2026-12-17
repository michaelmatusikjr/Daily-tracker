const __ROOT = require('path').resolve(__dirname, '..');
// Today view chips (All, Mine, Household) in a household: real browser plus the Worker in Miniflare (port 8858), since the
// household's items arrive by sync. Covers: chips only in a household, what each view shows, the counts, that the choice stays,
// and the chips on someone else's day an owner opens (their counts, a separate choice).
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8858';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = keyOf(new Date());
const task = (id, title) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1 });
const data = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: false, timeFormat: '24' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });

async function openApp(browser, { profiles = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: 'light', deviceScaleFactor: 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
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
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP); await p.waitForTimeout(500);
  return { ctx, p };
}
const lsJSON = (p, k) => p.evaluate((x) => JSON.parse(localStorage.getItem(x) || 'null'), k);
const syncSt = (p) => lsJSON(p, 'dailyTracker:sync');
const syncNow = (p) => p.evaluate(async () => (await import('./js/sync.js')).syncNow());
const waitFor = async (fn, ms = 10000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => false); if (v) return v; await sleep(200); } return v; };
/** Run code in the page with S (sync), H (household), F (family), C (crypto), T (store); errors come back as { err, code }. */
const H = (p, src, arg) => p.evaluate(async ([s, a]) => {
  const S = await import('./js/sync.js'); const HH = await import('./js/household.js'); const F = await import('./js/family.js'); const C = await import('./js/syncCrypto.js'); const T = await import('./js/store.js');
  try { return await new Function('S', 'H', 'F', 'C', 'T', 'a', 'return (async () => {' + s + '})()')(S, HH, F, C, T, a); } catch (e) { return { err: e.message, code: e.code || null }; }
}, [src, arg]);
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(400));
const text = (p, sel = 'main') => p.evaluate((s) => (document.querySelector(s)?.textContent || '').replace(/\s+/g, ' '), sel);
const chip = (p, v) => p.locator(`.today-view .chip[data-view="${v}"]`);
const checked = (p) => p.evaluate(() => document.querySelector('.today-view .chip[aria-checked="true"]')?.dataset.view ?? null);
const nums = (p) => p.evaluate(() => Object.fromEntries([...document.querySelectorAll('.today-view .chip')].map((c) => [c.dataset.view, Number(c.querySelector('.tv-n').textContent)])));
const has = async (p, re) => re.test(await text(p));

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8858, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  const syncAll = async (...pages) => { for (let i = 0; i < 3; i++) for (const p of pages) await syncNow(p); };

  // ===== Setup: owner O (own task "Owner chore") and member M; household items for M only and for anyone =====
  const O = await openApp(browser, { profiles: [['po', 'Olive', data({ tasks: [task('o1', 'Owner chore')] })]] });
  const M = await openApp(browser, { profiles: [['pm', 'Max', data({ tasks: [task('m1', 'Max chore')] })]] });
  for (const [X, u, pid] of [[O, 'tvowner', 'po'], [M, 'tvmember', 'pm']]) {
    await H(X.p, `await S.createAccount({ username: '${u}', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['${pid}']); await S.syncNow(); await S.syncNow();`);
  }
  const oid = (await syncSt(O.p)).accountId, mid = (await syncSt(M.p)).accountId;
  await H(O.p, `return H.createHousehold({ name: 'Smiths' });`);
  await syncAll(O.p);
  const inv = await H(O.p, `return H.makeInvite({ name: 'Max', role: 'member' });`);
  await H(M.p, `return H.acceptInvite(a);`, inv.link);
  await syncAll(O.p);
  await H(O.p, `return H.refresh();`);
  await H(O.p, `return H.confirmJoin(a);`, inv.id);
  await syncAll(M.p, O.p, M.p, O.p);
  // A second owner W with an own task, so O can open an owner's day as well as a member's.
  const W = await openApp(browser, { profiles: [['pw', 'Wren', data({ tasks: [task('w1', 'Wren chore')] })]] });
  await H(W.p, `await S.createAccount({ username: 'tvowner2', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['pw']); await S.syncNow(); await S.syncNow();`);
  const wid = (await syncSt(W.p)).accountId;
  const invW = await H(O.p, `return H.makeInvite({ name: 'Wren', role: 'owner' });`);
  await H(W.p, `return H.acceptInvite(a);`, invW.link);
  await syncAll(O.p);
  await H(O.p, `return H.refresh();`);
  await H(O.p, `return H.confirmJoin(a);`, invW.id);
  await syncAll(W.p, O.p, M.p, W.p, O.p, M.p);
  await H(O.p, `await F.saveItem({ kind: 'task', data: { title: 'Take out trash', date: '${TODAY}', recur: { type: 'none' } }, who: ['${mid}'] });
    await F.saveItem({ kind: 'task', data: { title: 'Feed the dog', date: '${TODAY}', recur: { type: 'none' } }, who: ['${oid}', '${mid}'], mode: 'anyone' });`);
  await syncAll(O.p, M.p, W.p, O.p, M.p, W.p);
  await go(O.p, '#today'); await go(M.p, '#today');

  // ===== Owner: All by default, then Mine and Household =====
  assert(await waitFor(async () => (await chip(O.p, 'all').count()) === 1 && await has(O.p, /Take out trash/)), 'A1 the chips show in a household');
  assert(await checked(O.p) === 'all' && await has(O.p, /Owner chore/) && await has(O.p, /Feed the dog/), 'A2 All is the default and shows everything');
  assert(JSON.stringify(await nums(O.p)) === JSON.stringify({ all: 3, mine: 2, hh: 2 }), 'A3 counts: all 3, mine 2 (own + anyone), household 2: ' + JSON.stringify(await nums(O.p)));
  await chip(O.p, 'mine').click(); await O.p.waitForTimeout(300);
  assert(await checked(O.p) === 'mine' && await has(O.p, /Owner chore/) && await has(O.p, /Feed the dog/) && !(await has(O.p, /Take out trash/)), 'B1 Mine: own task and the anyone-can-do task, not someone else\'s');
  await chip(O.p, 'hh').click(); await O.p.waitForTimeout(300);
  assert(await checked(O.p) === 'hh' && !(await has(O.p, /Owner chore/)) && await has(O.p, /Feed the dog/) && await has(O.p, /Take out trash/), 'B2 Household: both household tasks, not the own task');
  await O.p.reload(); await O.p.waitForTimeout(1200); await go(O.p, '#today');
  assert(await waitFor(async () => (await checked(O.p)) === 'hh' && !(await has(O.p, /Owner chore/))), 'B3 the choice stays after a reload');
  await chip(O.p, 'all').click(); await O.p.waitForTimeout(300);
  assert(await checked(O.p) === 'all' && await has(O.p, /Owner chore/) && await has(O.p, /Take out trash/), 'B4 back to All');

  // ===== Member: the task assigned to them and the anyone task are theirs =====
  assert(await waitFor(async () => (await chip(M.p, 'mine').count()) === 1), 'C1 a member gets the chips too');
  await chip(M.p, 'mine').click(); await M.p.waitForTimeout(300);
  assert(await has(M.p, /Max chore/) && await has(M.p, /Take out trash/) && await has(M.p, /Feed the dog/), 'C2 member Mine: own task, assigned task and anyone task');
  assert(JSON.stringify(await nums(M.p)) === JSON.stringify({ all: 3, mine: 3, hh: 2 }), 'C3 member counts: ' + JSON.stringify(await nums(M.p)));
  await chip(M.p, 'hh').click(); await M.p.waitForTimeout(300);
  assert(!(await has(M.p, /Max chore/)) && await has(M.p, /Take out trash/), 'C4 member Household: household tasks only');

  // ===== Someone else's day (O looking in): their chips, their counts, a choice kept apart from O's own =====
  const openDay = async (aid, pid) => { await H(O.p, `return H.openProfile(a[0], a[1]);`, [aid, pid]); await go(O.p, '#today'); };
  await openDay(wid, 'pw');
  assert(await waitFor(async () => (await chip(O.p, 'all').count()) === 1 && await has(O.p, /Wren chore/)), 'E1 another owner\'s day has the chips');
  assert(await checked(O.p) === 'all' && JSON.stringify(await nums(O.p)) === JSON.stringify({ all: 3, mine: 1, hh: 2 }), 'E2 their counts as on their phone (an owner sees every household item): ' + JSON.stringify(await nums(O.p)));
  assert(await has(O.p, /Take out trash/) && await has(O.p, /Feed the dog/), 'E3 an owner\'s All shows every household item');
  await chip(O.p, 'mine').click(); await O.p.waitForTimeout(300);
  assert(await checked(O.p) === 'mine' && await has(O.p, /Wren chore/) && !(await has(O.p, /Take out trash/)) && !(await has(O.p, /Owner chore/)), 'E4 Mine is theirs: their own task only');
  await chip(O.p, 'hh').click(); await O.p.waitForTimeout(300);
  assert(!(await has(O.p, /Wren chore/)) && await has(O.p, /Take out trash/) && await has(O.p, /Feed the dog/), 'E5 Household: the household items, not their own task');
  await openDay(mid, 'pm');
  assert(await waitFor(async () => (await checked(O.p)) === 'hh' && await has(O.p, /Take out trash/)), 'E6 the choice for other people\'s days carries to the next person');
  await chip(O.p, 'all').click(); await O.p.waitForTimeout(300);
  assert(JSON.stringify(await nums(O.p)) === JSON.stringify({ all: 3, mine: 3, hh: 2 }) && await has(O.p, /Max chore/), 'E7 a member\'s day: their counts: ' + JSON.stringify(await nums(O.p)));
  await H(O.p, `return H.closeProfile();`); await go(O.p, '#today');
  assert(await waitFor(async () => (await checked(O.p)) === 'all' && await has(O.p, /Owner chore/)), 'E8 O\'s own day kept its own choice (All)');
  await chip(O.p, 'mine').click(); await O.p.waitForTimeout(300);
  await openDay(wid, 'pw');
  assert(await waitFor(async () => (await checked(O.p)) === 'all'), 'E9 and changing O\'s own choice leaves other people\'s days alone');
  await H(O.p, `return H.closeProfile();`);

  // ===== Outside a household: no chips, and a saved view is ignored =====
  const solo = await openApp(browser, { profiles: [['ps', 'Solo', data({ tasks: [task('s1', 'Solo chore')] })]] });
  await solo.p.evaluate(() => localStorage.setItem('dailyTracker:todayView', 'hh'));
  await solo.p.reload(); await solo.p.waitForTimeout(800);
  assert(await solo.p.locator('.today-view').count() === 0 && await has(solo.p, /Solo chore/), 'D1 no chips without a household, and the own task still shows');
  await solo.ctx.close();

  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
