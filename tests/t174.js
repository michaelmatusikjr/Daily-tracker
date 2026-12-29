const __ROOT = require('path').resolve(__dirname, '..');
// 4.30, a household: two people finish one task, two devices count while offline, a late household task asks, away and back, a new goal
// or repeat with its past, and who takes the chores of someone removed. Real Worker in Miniflare (port 8874). SHOTS=dir saves pictures.
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/', API = 'http://127.0.0.1:8874';
const RKEY = 'reg-key-for-sync-tests-1', PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const plus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const TODAY = plus(0), YDAY = plus(-1), DAILY = { type: 'daily', days: [], interval: 2 };
const task = (id, title, o = {}) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1, ...o });
const habit = (id, name, goal, o = {}) => ({ id, name, emoji: '📖', color: '#16a34a', schedule: { type: 'daily' }, goal, target: null, reminder: null, order: 1, createdAt: plus(-10), archived: false, ...o });
const data = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', notifications: false, timeFormat: '12' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });
const waitFor = async (fn, ms = 10000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => false); if (v) return v; await sleep(120); } return v; };

async function openApp(browser, pid, name, d) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', hasTouch: true, deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript(([pid, name, d, cfg]) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: pid, profiles: [{ id: pid, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:' + pid, JSON.stringify(d));
    localStorage.setItem('dailyTracker:pushConfig', JSON.stringify(cfg));
  }, [pid, name, d, { serverUrl: API, registerKey: RKEY }]);
  const p = await ctx.newPage(); p.net = (on) => ctx.setOffline(!on);
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(APP); await p.waitForSelector('.view-today');
  return p;
}
const st = (p, src, arg) => p.evaluate(async ([s, a]) => {
  const T = await import('./js/store.js'), F = await import('./js/family.js'), S = await import('./js/sync.js'), H = await import('./js/household.js'), A = await import('./js/actions.js'), W = await import('./js/away.js'), L = await import('./js/logic.js'), C = await import('./js/whoDid.js');
  return new Function('T', 'F', 'S', 'H', 'A', 'W', 'L', 'C', 'a', `return (async () => {${s}})()`)(T, F, S, H, A, W, L, C, a);
}, [src, arg]);
const toast = (p) => p.evaluate(() => document.querySelector('#toasts')?.textContent ?? '');
const sheet = (p) => p.evaluate(() => [...document.querySelectorAll('.sheet-root.open')].at(-1)?.innerText.replace(/\s+/g, ' ') ?? '');
const option = async (p, t) => { await p.locator('.sheet-root.open').last().locator('button', { hasText: t }).first().click(); await p.waitForTimeout(400); };
const shot = (p, n) => process.env.SHOTS && p.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
const h1 = (p) => p.evaluate(() => document.querySelector('.gd h1')?.textContent ?? null);
const pick = async (p, t) => { await p.locator('.gd-pick, .gd-tool', { hasText: t }).first().click(); await p.waitForTimeout(1200); };

(async () => {
  const browser = await chromium.launch();
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({ modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }], modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8874, host: '127.0.0.1', d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' } });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const water = habit('mh', 'Water', { type: 'count', target: 8, unit: 'cups' });
  const O = await openApp(browser, 'po', 'Olive', data());
  const M = await openApp(browser, 'pm', 'Max', data({ tasks: [task('own', 'Stretch', { recur: DAILY })], habits: [water], logs: { mh: { [TODAY]: 2 } } }));
  const N = await openApp(browser, 'pn', 'Nina', data());
  const all = [O, M, N], syncAll = async (...l) => { for (let i = 0; i < 3; i++) for (const q of l.length ? l : all) await st(q, 'await S.syncNow(); await H.refresh().catch(() => {});'); };
  for (const [q, u, pid] of [[O, 'hhownr', 'po'], [M, 'hhmaxx', 'pm'], [N, 'hhnina', 'pn']]) await st(q, `await S.createAccount({ username: a[0], password: a[1], registerKey: a[2] }); await S.syncProfiles([a[3]]); await S.syncNow();`, [u, PW, RKEY, pid]);
  await st(O, `await H.createHousehold({ name: 'Smiths' }); await S.syncNow();`);
  for (const [q, name] of [[M, 'Max'], [N, 'Nina']]) {
    const inv = await st(O, `return H.makeInvite({ name: a, role: 'member' });`, name);
    await st(q, `await H.acceptInvite(a);`, inv.link); await syncAll(); await st(O, `await H.refresh(); await H.confirmJoin(a);`, inv.id); await syncAll();
  }
  const me = (q) => st(q, 'return F.model().me;'), mid = await me(M), nid = await me(N), oid = await me(O);
  const save = (d, who, mode, more = {}) => st(O, `return F.saveItem({ kind: a.kind || 'task', data: a.d, who: a.who, mode: a.mode, hh: a.mode === 'anyone', also: null, ...a.more });`, { d, who, mode, more, kind: more.kind });
  const F_ = (id, title, o = {}) => ({ title, date: TODAY, recur: { type: 'none', days: [], interval: 2 }, ...o });
  const bins = await save(F_('b', 'Take out bins'), [mid, nid, oid], 'anyone');
  const bill = await save(F_('p', 'Pay the bill', { date: YDAY, recur: { type: 'weekly', days: [new Date(YDAY + 'T12:00:00').getDay()], interval: 2 } }), [mid, nid, oid], 'anyone');
  const beds = await save(F_('e', 'Make the beds', { recur: DAILY }), [mid, nid], 'everyone');
  await syncAll();
  const entry = (q, id, k = TODAY) => st(q, `const e = F.entryById(a[0], a[1]); return e && { done: e.done, by: F.doersOf(e).map((x) => F.personOf(x.aid).name).sort().join(), who: e.who.length };`, [id, k]);

  // ===== A: two people finish one task (14) =====
  for (const q of [M, N]) await q.net(false);
  for (const q of [M, N]) await st(q, `C.checkOff(F.entryById(a[0], a[1]), 1, 'Take out bins').catch(() => {}); await new Promise((r) => setTimeout(r, 400));`, [bins, TODAY]);
  for (const q of [M, N]) await q.net(true);
  await syncAll();
  let e = await entry(O, bins); assert(e.done && e.by === 'Max,Nina', `A1 finished on two phones that were offline: both names stay: ${JSON.stringify(e)}`);
  e = await entry(M, bins); assert(e.by === 'Max,Nina', `A2 on Max’s, too: ${JSON.stringify(e)}`);

  // ===== B: counts tapped on two devices (16) =====
  const M2 = await openApp(browser, 'pz', 'Second', data());
  await st(M2, `await S.signIn({ username: 'hhmaxx', password: a }); await S.syncNow(); await S.syncNow(); await S.syncNow(); T.switchProfile('pm');`, PW); await M2.waitForTimeout(800);
  const mine = (q) => st(q, `const s = T.getState(); return s.logs.mh?.[a] ?? null;`, TODAY);
  assert(await waitFor(async () => (await mine(M2)) === 2), `B1 the second device has the count: ${await mine(M2)}`);
  await M.net(false); await M2.net(false);
  for (const [q, n] of [[M, 3], [M2, 2]]) for (let i = 0; i < n; i++) await st(q, `A.bumpHabit('mh', a, 1);`, TODAY);
  await M.net(true); for (let i = 0; i < 2; i++) await st(M, 'await S.syncNow();');
  await M2.net(true); for (let i = 0; i < 2; i++) for (const q of [M2, M]) await st(q, 'await S.syncNow();');
  assert(await mine(M) === 7 && await mine(M2) === 7, `B2 2, then 3 here and 2 there: 7 on both: ${await mine(M)} ${await mine(M2)}`);

  // ===== C: a late household task (29) =====
  await M.evaluate(() => { location.hash = '#today'; }); await M.reload(); await M.waitForSelector('.view-today'); await M.waitForTimeout(800);
  await waitFor(() => M.locator('.overdue-card li', { hasText: 'Pay the bill' }).count()); if (!(await M.locator('.overdue-card li', { hasText: 'Pay the bill' }).count())) console.log('   ' + await M.evaluate(() => document.querySelector('.view')?.innerText.replace(/\s+/g, ' ')));
  await M.locator('.overdue-card li', { hasText: 'Pay the bill' }).locator('.check').first().click({ timeout: 5000 }); await M.waitForTimeout(500);
  assert(/^Pay the bill: when was it done\? Just now .*Yesterday .*the day it was due/.test(await sheet(M)), `C1 it asks: ${await sheet(M)}`); await shot(M, 'hh-when');
  await option(M, 'Yesterday'); assert(await waitFor(async () => /^Done yesterday ?Change ?Undo/.test(await toast(M))), `C2 done, with Change: ${await toast(M)}`);
  await M.locator('#toasts button', { hasText: 'Change' }).click(); await M.waitForTimeout(400); await M.locator('#when-time').fill('00:05'); await M.locator('#when-save').click();
  await waitFor(async () => /12:05 AM/.test(await toast(M))); await syncAll();
  const when = await st(O, `const e = F.entryById(a[0], a[1]), w = F.whenOf(e, a[2]); return w && [w.day, new Date(w.at).getHours() * 60 + new Date(w.at).getMinutes()].join();`, [bill, YDAY, mid]);
  assert(when === `${YDAY},5`, `C3 the owner sees that time: ${when}`);

  // ===== D: away, skipped, back early (15, 17) =====
  await st(M, `const plan = await W.loadAway(), rows = W.rowsFor(plan, a[0], a[1]); await W.saveAway(plan, rows.map((r) => ({ ...r, pick: 'skip' })), a[0], a[1]);`, [TODAY, plus(4)]);
  await syncAll();
  assert(await st(M, `const t = T.getState().tasks.find((x) => x.id === 'own'); return t.exceptions.length;`) === 5, 'D1 away five days: his own repeat is skipped');
  await st(N, `await C.checkOff(F.entryById(a[0], a[1]), 1, 'Make the beds');`, [beds, TODAY]); await syncAll();
  e = await entry(O, beds); assert(e.done && e.by === 'Nina', `D2 everyone’s task: Nina did it, Max isn’t named: ${JSON.stringify(e)}`);
  await st(M, 'await W.endAway(a);', mid); assert(/^Welcome back\. 2 skipped tasks are back on your list/.test(await toast(M)), `D3 back early: ${await toast(M)}`); await shot(M, 'back-early'); await syncAll();
  assert(await st(M, `const t = T.getState().tasks.find((x) => x.id === 'own'), e = F.entryById(a[0], a[1]); return t.exceptions.length === 0 && !e.done;`, [beds, plus(1)]), 'D4 both are his again');
  e = await entry(O, beds); assert(!e.done && e.by === 'Nina', `D5 and today waits for him: ${JSON.stringify(e)}`);

  // ===== E: a new goal and a new repeat day (2, 3) =====
  const D = (k) => new Date(k + 'T12:00:00').getDay();
  const plants = await save(F_('w', 'Water plants', { date: plus(-14), recur: { type: 'weekly', days: [D(plus(-2))], interval: 2 } }), [mid], 'only'); await syncAll();
  for (const k of [plus(-9), plus(-2)]) await st(M, `await F.setCount(F.entryById(a[0], a[1]), 1, { day: a[1], at: null });`, [plants, k]);
  await syncAll();
  await st(O, `const e = F.itemById(a[0]); await F.saveItem({ entry: e, kind: 'task', data: { ...e.item, recur: { ...e.item.recur, days: [a[1]] } }, who: e.who, mode: e.mode, past: false });`, [plants, D(plus(1))]); await syncAll();
  const on = (q, k) => st(q, `return F.dayEntries(a[0], a[1]).mine.filter((x) => x.item.title === 'Water plants').map((x) => x.done).join();`, [k, mid]);
  const seen = [await on(M, plus(-9)), await on(M, plus(-2)), await on(M, plus(-6)), await on(M, plus(1)), await on(M, plus(5))];
  assert(seen.join('|') === 'true|true||false|', `E1 past weeks stay, the new day starts now: ${seen.join('|')}`);

  // ===== The House and Pitched in charts carry one number, too (27) =====
  await O.evaluate(() => { localStorage.setItem('dailyTracker:guide', '1'); localStorage.setItem('dailyTracker:guideLook', 'fields'); location.hash = '#guide'; }); await O.reload(); await O.waitForSelector('.gd'); await O.waitForTimeout(1200); await pick(O, 'progress');
  const nums = () => O.evaluate(() => [...document.querySelectorAll('.gd-bars button')].map((b, i) => (b.querySelector('em') ? i : -1)).filter((i) => i >= 0)), last = () => O.evaluate(() => [...document.querySelectorAll('.gd-bars button')].findLastIndex((b) => !b.disabled));
  for (const area of ['House', 'Pitched in']) {
    await pick(O, area); const n = await nums(), l = await last(); assert(n.length === 1 && n[0] === l, `E2 ${area}: one number, on the latest day: ${n}`);
    if (l > 0) { await O.locator('.gd-bars button').nth(l - 1).click(); await O.waitForTimeout(400); assert((await nums()).join() === String(l - 1), `E3 ${area}: a tap moves it`); }
    await O.locator('.gd-tab', { hasText: 'Progress' }).click(); await O.waitForTimeout(1200);
  }

  // ===== F: removing someone who has chores (12) =====
  await save(F_('d', 'Feed the dog', { recur: DAILY }), [mid], 'only'); await save(F_('v', 'Vacuum'), [mid], 'only'); await syncAll();
  await O.evaluate(() => { localStorage.setItem('dailyTracker:guide', '1'); location.hash = '#settings/household'; }); await O.waitForTimeout(900);
  const chores = await st(O, `const X = await import('./js/householdActions.js'); return X.onlyTheirs(a).map((x) => x.item.title).sort().join();`, mid);
  assert(chores === 'Feed the dog,Vacuum,Water plants', `F1 what only Max does, one line per task: ${chores}`);
  await O.evaluate(async (a) => { const X = await import('./js/householdActions.js'), H = await import('./js/household.js'); X.removePerson(H.status().people.find((p) => p.accountId === a), (fn) => fn()); }, mid); await O.waitForTimeout(500);
  assert(/^Who does Max’s 3 chores\? Anyone can take them I’ll do them Give them to Nina Delete them/.test(await sheet(O)), `F2 it asks: ${await sheet(O)}`); await shot(O, 'chores-full');
  await O.keyboard.press('Escape'); await O.waitForTimeout(500); assert(await st(O, 'return F.model().people.size;') === 3, 'F3 closed: nobody is removed');
  const LOOKS = process.env.SHOTS ? ['bento', 'editorial', 'talk', 'orbit', 'fields'] : ['fields'];
  for (const look of LOOKS) {
    await O.evaluate((l) => { localStorage.setItem('dailyTracker:guideLook', l); location.hash = '#guide'; }, look); await O.reload(); await O.waitForSelector('.gd'); await O.waitForTimeout(1200);
    if (look === 'orbit' && !(await O.locator('.gd-pill', { hasText: 'Settings' }).count())) await O.locator('.gd-home').click();
    await O.locator('.gd-pill', { hasText: 'Settings' }).click(); await O.waitForTimeout(1200); await pick(O, 'Household'); await pick(O, 'People'); await O.locator('.gd-row, .gd-pick', { hasText: 'Max' }).first().click(); await O.waitForTimeout(1200);
    await pick(O, 'Remove from household'); assert(await h1(O) === 'Who does Max’s 3 chores?', `F4 ${look}: the Guide asks: ${await h1(O)}`); await shot(O, `chores-${look}`);
  }
  await pick(O, 'Give them to Nina'); await option(O, 'Continue'); await option(O, 'Remove');
  assert(await waitFor(() => st(O, 'return F.model().people.size === 2;')), 'F5 Max is removed'); await syncAll(O, N);
  const hers = await st(N, `return F.dayEntries(a[0]).mine.map((x) => x.item.title).filter((t) => /dog|Vacuum/.test(t)).sort().join();`, [TODAY]);
  assert(hers === 'Feed the dog,Vacuum', `F6 Nina has them: ${hers}`);
  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed: ' + e.stack); process.exitCode = 1; }).finally(() => process.exit());
