const __ROOT = require('path').resolve(__dirname, '..');
// Release 2.1.0, UI batch part B (BACKLOG #172 items 8, 10, 11, 12, 13). Miniflare Worker on port 8852 (items 10 and 11 need a household).
// 8  weather line: location left (ellipsis, never over the hi/lo), hi/lo centred, rain chance flush with the rows' right edge (320 and 390 px).
// 10 avatar menu: the account row above HOUSEHOLD is the tappable one for your own view (carries the check); no own line under the heading.
// 11 Household tab rows look like Mine rows (type bar, check button on the right, same swipe layer); swipe actions unchanged.
// 12 habit detail: no "tap to toggle today" control; the month calendar leads and tapping a day still completes it.
// 13 no Habits tab (mobile bar spread evenly, wide side nav); Stats › Habits rows open the habit; adding, ordering and archiving moved there;
//    an old #habits link opens Stats › Habits.
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8852';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const NOW = new Date();
const TODAY = keyOf(NOW);
const task = (id, title) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1 });
const habit = (id, name, o = {}) => ({ id, name, emoji: '📚', color: '#22c55e', schedule: { type: 'daily', days: [] }, goal: { type: 'check', target: 1, unit: '' }, reminder: null, target: null, createdAt: '2026-01-01', order: 1, archived: false, ...o });
const habitData = (name) => ({ name, color: '#6366f1', icon: '', goal: { type: 'check' }, schedule: { type: 'daily' }, createdAt: '2026-01-01', order: 1, archived: false });
const data = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: false, timeFormat: '24' }, categories: [], tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });
const shotDir = process.env.SHOT_DIR || null;

const days = Array.from({ length: 8 }, (_, i) => keyOf(new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + i)));
const cache = { '39.78,-89.65': { fetchedAt: Date.now(), tz: 'America/Chicago', days: Object.fromEntries(days.map((k) => [k, { hi: 22.2, lo: 10.6, pop: 20, code: 2 }])) } };
const wxSettings = (name) => ({ onboarded: true, theme: 'light', weekStart: 1, timeFormat: '24', weather: { on: true, units: 'F', selected: 'a1', locations: [{ id: 'a1', name, lat: 39.78, lon: -89.65 }] } });

async function openPlain(browser, d, { width = 390, height = 844, hash = '' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', colorScheme: 'light', deviceScaleFactor: 1 });
  for (const re of [/open-meteo\.com/, /weather\.gov/, /nominatim/, /bigdatacloud/, /zippopotam/]) await ctx.route(re, (r) => r.abort());
  await ctx.addInitScript(([dd, c]) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Me', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p', dd);
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    localStorage.setItem('dailyTracker:weatherCache', JSON.stringify(c));
    localStorage.setItem('dailyTracker:weatherPos', JSON.stringify({ lat: 39.78, lon: -89.65, name: 'x', at: Date.now() }));
  }, [JSON.stringify(d), cache]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP + hash); await p.waitForTimeout(700);
  return { ctx, p };
}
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
const H = (p, src, arg) => p.evaluate(async ([s, a]) => {
  const S = await import('./js/sync.js'); const HH = await import('./js/household.js'); const F = await import('./js/family.js'); const C = await import('./js/syncCrypto.js'); const T = await import('./js/store.js');
  try { return await new Function('S', 'H', 'F', 'C', 'T', 'a', 'return (async () => {' + s + '})()')(S, HH, F, C, T, a); } catch (e) { return { err: e.message, code: e.code || null }; }
}, [src, arg]);
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(450));
const text = (p, sel = 'main') => p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ')).catch(() => '');
const closeSheets = (p) => p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
const box = (p, sel) => p.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; });
const swipe = async (p, sel, dx, steps = 5) => {
  await p.evaluate(({ sel, dx, steps }) => {
    const el = document.querySelector(sel); const r = el.getBoundingClientRect();
    const x0 = r.left + r.width * 0.5, y0 = r.top + r.height / 2;
    const mk = (x, y) => new Touch({ identifier: 7, target: el, clientX: x, clientY: y });
    const fire = (type, x, y, list = true) => el.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: list ? [mk(x, y)] : [], targetTouches: list ? [mk(x, y)] : [], changedTouches: [mk(x, y)] }));
    fire('touchstart', x0, y0);
    for (let i = 1; i <= steps; i++) fire('touchmove', x0 + (dx * i) / steps, y0);
    fire('touchend', x0 + dx, y0, false);
  }, { sel, dx, steps });
  await p.waitForTimeout(450);
};
const closeRow = (p) => p.evaluate(async () => (await import('./js/rowSwipe.js')).closeOpenRow()).then(() => p.waitForTimeout(350));
const shot = async (p, name) => { if (shotDir) { fs.mkdirSync(shotDir, { recursive: true }); await p.screenshot({ path: `${shotDir}/${name}.png` }); } };

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8852, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();

  // ===== 8: the weather line =====
  const LONG = 'Springfield, a very long location name that cannot fit';
  for (const [width, label] of [[390, '390'], [320, '320']]) {
    const { ctx, p } = await openPlain(browser, data({ settings: wxSettings(LONG), tasks: [task('t1', 'Water plants')], habits: [habit('h1', 'Stretch')] }), { width });
    assert(await waitFor(async () => (await p.locator('.weather-line .wx-temps').count()) === 1 && /°/.test(await text(p, '.wx-temps'))), `W1 (${label}) the weather line shows hi/lo`);
    const pill = await box(p, '.wx-pill'), temps = await box(p, '.wx-temps'), pop = await box(p, '.wx-pop'), line = await box(p, '.weather-line'), row = await box(p, 'li.task, li.habit-row');
    assert(pill.r <= temps.l + 0.5, `W2 (${label}) a long location ends before the hi/lo (pill right ${pill.r.toFixed(1)} <= temps left ${temps.l.toFixed(1)})`);
    assert(await p.locator('.wx-pill .wx-name').evaluate((e) => e.scrollWidth > e.clientWidth && getComputedStyle(e).textOverflow === 'ellipsis'), `W3 (${label}) the long name is cut with an ellipsis`);
    const mid = (temps.l + temps.r) / 2, lineMid = (line.l + line.r) / 2;
    assert(Math.abs(mid - lineMid) <= 1.5, `W4 (${label}) hi/lo is centred (${mid.toFixed(1)} vs ${lineMid.toFixed(1)})`);
    assert(Math.abs(pop.r - row.r) <= 1, `W5 (${label}) the rain chance's right edge lines up with the rows below (${pop.r.toFixed(1)} vs ${row.r.toFixed(1)})`);
    assert(temps.r <= pop.l + 0.5, `W6 (${label}) hi/lo does not touch the rain chance`);
    await shot(p, 'weather-' + width);
    await ctx.close();
  }
  {
    const { ctx, p } = await openPlain(browser, data({ settings: wxSettings('Springfield'), tasks: [task('t1', 'Water plants')] }), { width: 390 });
    await waitFor(async () => (await p.locator('.weather-line .wx-pop').count()) === 1);
    const pill = await box(p, '.wx-pill'), line = await box(p, '.weather-line');
    assert(Math.abs(pill.l - line.l) <= 1 && (await p.locator('.wx-pill .wx-name').evaluate((e) => e.scrollWidth <= e.clientWidth)), 'W7 a short location sits flush left, not cut');
    await shot(p, 'weather-short');
    await ctx.close();
  }

  // ===== 13: no Habits tab; Stats › Habits =====
  {
    const hs = [habit('h1', 'Stretch'), habit('h2', 'Read', { order: 2 }), habit('h3', 'Old one', { order: 3, archived: true })];
    const { ctx, p } = await openPlain(browser, data({ habits: hs, tasks: [task('t1', 'Water plants')], logs: { h1: { [TODAY]: 1 } } }));
    assert(await p.locator('.nav a[data-tab="habits"], .nav a[href="#habits"]').count() === 0, 'N1 no Habits tab in the bottom nav');
    const items = await p.locator('.nav .nav-item').evaluateAll((els) => els.filter((e) => getComputedStyle(e).display !== 'none').map((e) => ({ tab: e.dataset.tab, w: e.getBoundingClientRect().width, l: e.getBoundingClientRect().left })));
    assert(items.map((x) => x.tab).join(',') === 'today,workouts,stats,journal', 'N2 the phone bar: Today, Workouts, Stats, Journal: ' + items.map((x) => x.tab).join(','));
    assert(items.every((x) => Math.abs(x.w - items[0].w) <= 1) && Math.abs(items[0].w * items.length - 390) <= 2, 'N3 the tabs are spread evenly: ' + items.map((x) => Math.round(x.w)).join('/'));
    await shot(p, 'nav-390');
    // old link
    await go(p, '#habits');
    assert((await p.evaluate(() => location.hash)) === '#stats' && (await p.locator('#st-tab-habits[aria-selected="true"]').count()) === 1, 'N4 an old #habits link opens Stats › Habits (hash now ' + await p.evaluate(() => location.hash) + ')');
    assert(await p.locator('.nav .nav-item[aria-current="page"]').getAttribute('data-tab') === 'stats', 'N5 Stats is the active tab');
    // rows open the habit
    assert(await p.locator('.rate-row.rate-open').count() >= 1, 'N6 each habit in Stats › Habits is tappable');
    await p.locator('.rate-row.rate-open', { hasText: 'Stretch' }).click(); await p.waitForTimeout(400);
    assert((await p.evaluate(() => location.hash)) === '#habit/h1', 'N7 tapping a habit opens its detail');
    assert(await p.locator('.nav .nav-item[aria-current="page"]').getAttribute('data-tab') === 'stats', 'N8 the nav keeps Stats lit on a habit page');
    await p.locator('.app-head .back, .app-head [aria-label*="Back"]').first().click(); await p.waitForTimeout(400);
    assert((await p.evaluate(() => location.hash)) === '#stats' && (await p.locator('#st-tab-habits[aria-selected="true"]').count()) === 1, 'N9 Back returns to Stats › Habits');
    // what the Habits tab did
    assert(await p.locator('#habits-manage li.habit-card').count() === 2, 'N10 "Your habits" lists the habits');
    assert(await p.locator('#habits-manage .habit-card .drag-handle').count() === 2, 'N11 the habits can be reordered there');
    assert(await p.locator('#habit-new').count() === 1, 'N12 a New habit button');
    await p.locator('#habit-new').click(); await p.waitForTimeout(400);
    assert(await p.locator('.sheet-root.open input#habit-name, .sheet-root.open input[name="name"], .sheet-root.open .input').count() >= 1, 'N13 New habit opens the habit form');
    await closeSheets(p); await p.waitForTimeout(300);
    await p.locator('#habits-manage .archived .collapse-btn').click(); await p.waitForTimeout(300);
    assert(/Old one/.test(await text(p, '#habits-manage .archived')), 'N14 the archived list is there');
    await p.locator('#habits-manage .archived-item .btn', { hasText: 'Restore' }).click(); await p.waitForTimeout(400);
    const st = await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:p')));
    assert(st.habits.find((x) => x.id === 'h3').archived === false, 'N15 Restore works');
    await p.locator('#habits-manage .habit-card:has-text("Stretch") .habit-open').click({ button: 'right' }); await p.waitForTimeout(350);
    assert(/Archive/.test(await text(p, '.sheet-root.open')), 'N16 the long-press menu (Archive, Delete…) still works there');
    await closeSheets(p);
    // empty
    await ctx.close();
  }
  {
    const { ctx, p } = await openPlain(browser, data(), { hash: '#stats' });
    await go(p, '#habits');
    assert(await p.locator('#habits-manage').count() === 1 && /Create a habit/.test(await text(p, '#habits-manage')) && /Add examples/.test(await text(p, '#habits-manage')), 'N17 with no habits: Create a habit and Add examples');
    await ctx.close();
  }
  {
    const { ctx, p } = await openPlain(browser, data({ habits: [habit('h1', 'Stretch')] }), { width: 1100, height: 800 });
    const tabs = await p.locator('.nav .nav-item').evaluateAll((els) => els.filter((e) => getComputedStyle(e).display !== 'none').map((e) => e.dataset.tab));
    assert(tabs.join(',') === 'today,workouts,stats,journal,settings', 'N18 the wide side nav: Today, Workouts, Stats, Journal, Settings: ' + tabs.join(','));
    await shot(p, 'nav-wide');
    await ctx.close();
  }

  // ===== 12: habit detail =====
  {
    const hs = [habit('h1', 'Stretch'), habit('h2', 'Water', { goal: { type: 'count', target: 3, unit: 'cups' } })];
    const { ctx, p } = await openPlain(browser, data({ habits: hs }), { hash: '#habit/h1' });
    assert(!/Tap to toggle today/i.test(await text(p, 'main')), 'D1 no "Tap to toggle today"');
    assert(await p.locator('.detail-hero .habit-check, .detail-hero .habit-count, .detail-hero button').count() === 0, 'D2 no toggle control in the top card');
    const order = await p.evaluate(() => { const c = document.querySelector('.mini-cal'), s = document.querySelector('.stat-grid'), hm = document.querySelector('.heatmap-card'); const f = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING); return c && s && hm ? [f(c, s), f(c, hm)] : null; });
    assert(order && order[0] && order[1], 'D3 the month calendar comes before the stats and the heatmap');
    const calTop = await p.evaluate(() => document.querySelector('.mini-cal').getBoundingClientRect().top);
    assert(calTop < 420, 'D4 the calendar is near the top of the screen (top ' + Math.round(calTop) + ')');
    const cell = p.locator('.mini-cal .mc-day.today');
    await cell.click(); await p.waitForTimeout(400);
    let st = await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:p')));
    assert((st.logs.h1 || {})[TODAY] >= 1, 'D5 tapping today in the calendar completes the habit');
    assert(await p.locator('.mini-cal .mc-day.today.done').count() === 1 && /Done for today/.test(await text(p, '.detail-hero')), 'D6 the day shows done and the status line says so');
    await p.locator('.mini-cal .mc-day.today').click(); await p.waitForTimeout(400);
    st = await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:p')));
    assert(!((st.logs.h1 || {})[TODAY] >= 1), 'D7 tapping again undoes it');
    await shot(p, 'habit-detail');
    await ctx.close();
  }

  // ===== 10 and 11: the household =====
  const O = await openApp(browser, { profiles: [['po', 'Olive', data({ tasks: [task('o1', 'Owner chore')] })]] });
  const M = await openApp(browser, { profiles: [['pm', 'Max', data({ tasks: [task('m1', 'Max personal')] })]] });
  const P = await openApp(browser, { profiles: [['pp', 'Pat', data()]] });
  for (const [X, u, pid] of [[O, 'hhowner', 'po'], [M, 'hhmember', 'pm'], [P, 'hhpartner', 'pp']]) {
    await H(X.p, `await S.createAccount({ username: '${u}', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['${pid}']); await S.syncNow(); await S.ensureKeyPair(); await S.syncNow();`);
  }
  const oid = (await syncSt(O.p)).accountId, mid = (await syncSt(M.p)).accountId;
  await H(O.p, `return H.createHousehold({ name: 'Smiths' });`);
  for (let i = 0; i < 3; i++) await syncNow(O.p);
  for (const [X, nm] of [[M, 'Max'], [P, 'Pat']]) {
    const inv = await H(O.p, `return H.makeInvite({ name: '${nm}', role: 'member' });`);
    await H(X.p, `return H.acceptInvite(a);`, inv.link);
    for (let i = 0; i < 3; i++) await syncNow(O.p);
    await H(O.p, `return H.refresh();`);
    await H(O.p, `return H.confirmJoin(a);`, inv.id);
    for (const q of [X.p, O.p, X.p]) for (let i = 0; i < 3; i++) await syncNow(q);
  }
  for (const q of [O.p, M.p, P.p, O.p]) for (let i = 0; i < 3; i++) await syncNow(q);
  await H(O.p, `await F.saveItem({ kind: 'task', data: { title: 'Daily trash', date: '${TODAY}', recur: { type: 'daily', days: [], interval: 2 } }, who: ['${mid}'] });
    await F.saveItem({ kind: 'habit', data: ${JSON.stringify(habitData('Read'))}, who: ['${mid}'] });`);
  for (const q of [O.p, M.p, O.p]) for (let i = 0; i < 3; i++) await syncNow(q);
  await go(O.p, '#today'); await go(M.p, '#today');

  // --- 10: the avatar menu ---
  assert(await waitFor(async () => !!(await H(O.p, `return H.status().people.find((p) => p.accountId === '${mid}').profiles[0]?.pid;`)), 15000), 'A0 (setup) the owner has Max\'s day on this device');
  await O.p.click('.avatar-btn');
  await O.p.waitForSelector('.sheet-root.open .hh-profile-list', { timeout: 8000 });
  const own = '.sheet-root.open .acct-menu-head.hh-prof-me';
  assert(await O.p.locator(own).count() === 1 && await O.p.locator('.sheet-root.open .hh-profile-list .hh-prof-me').count() === 0, 'A1 your own account is the row above the HOUSEHOLD header, with no second line under it');
  assert(await O.p.locator(own).evaluate((e) => e.tagName === 'BUTTON'), 'A2 that row is tappable');
  assert(await O.p.locator(own + ' .profile-check').count() === 1, 'A3 it shows the check while your own view is shown');
  assert(await O.p.locator('.sheet-root.open .hh-profile-list .hh-prof').count() === 2 && await O.p.locator('.sheet-root.open .hh-profile-list .profile-check').count() === 0, 'A4 the household list holds only the other people, none checked');
  await shot(O.p, 'avatar-menu-own');
  await O.p.locator(`.sheet-root.open .hh-prof[data-aid="${mid}"]`).click();
  await O.p.locator('#ext-strip').waitFor({ timeout: 8000 });
  await O.p.waitForTimeout(500);
  const stripTxt = await text(O.p, '#ext-strip');
  assert(/^\S[^@()]*’s day\s*Back to mine$/.test(stripTxt) && !/[@()]/.test(stripTxt), 'A4b (#172.16) the strip shows only the display name, no username or parentheses: ' + stripTxt);
  await O.p.click('.avatar-btn');
  await O.p.waitForSelector('.sheet-root.open .hh-profile-list', { timeout: 8000 });
  assert(await O.p.locator(own + ' .profile-check').count() === 0 && await O.p.locator(`.sheet-root.open .hh-prof[data-aid="${mid}"] .profile-check`).count() === 1, 'A5 with Max\'s day open the check moves to Max and leaves the account row');
  await shot(O.p, 'avatar-menu-other');
  await O.p.locator(own).click();
  assert(await waitFor(async () => (await O.p.locator('#ext-strip').count()) === 0), 'A6 tapping the account row returns to your own view');
  await O.p.waitForTimeout(400);
  await O.p.click('.avatar-btn');
  await O.p.waitForSelector('.sheet-root.open .hh-profile-list', { timeout: 8000 });
  assert(await O.p.locator(own + ' .profile-check').count() === 1, 'A7 …and the check is back on it');
  await closeSheets(O.p);
  // someone with no household still has a plain account row
  assert(await P.p.evaluate(() => { document.querySelector('.avatar-btn').click(); return true; }), 'A8 (setup)');
  await P.p.waitForTimeout(400);
  assert(await P.p.locator('.sheet-root.open .acct-menu-head').count() === 1 && await P.p.locator('.sheet-root.open button.acct-menu-head').count() === 0, 'A9 a member (no other people to open) keeps a plain, non-tappable account row');
  await closeSheets(P.p);

  // --- 11: the Household rows look like Mine rows ---
  assert(await waitFor(async () => (await M.p.locator('li.family-row[data-id]').count()) >= 2, 20000), 'R0 (setup) the member has the items on Mine');
  const mineSel = 'main li.family-row:not(.hh-row):has-text("Daily trash")';
  const fmt = (p, sel) => p.locator(sel).first().evaluate((e) => {
    const cs = getComputedStyle(e), bar = e.querySelector('.type-bar'), chk = e.querySelector('.habit-check, .habit-count'), ttl = e.querySelector('.task-title');
    return { radius: cs.borderTopLeftRadius, shadow: cs.boxShadow, bg: cs.backgroundColor, pl: cs.paddingLeft, pr: cs.paddingRight, border: cs.borderTopWidth, hasBar: !!bar, barBg: bar ? getComputedStyle(bar).backgroundColor : '', barW: bar ? bar.getBoundingClientRect().width : 0, chk: chk ? Math.round(chk.getBoundingClientRect().width) : 0, chkRight: chk ? Math.round(e.getBoundingClientRect().right - chk.getBoundingClientRect().right) : 0, fs: ttl ? getComputedStyle(ttl).fontSize + '/' + getComputedStyle(ttl).fontWeight : '', swipe: e.classList.contains('swipe-row') };
  });
  const mine = await fmt(M.p, mineSel);
  await M.p.locator('.hh-switch button[role="tab"]:text-is("Household")').click(); await M.p.waitForTimeout(500);
  assert(await waitFor(async () => (await M.p.locator('li.hh-row[data-title="Daily trash"]').count()) === 1), 'R1 (setup) the Household tab has the row');
  const hhr = await fmt(M.p, 'li.hh-row[data-title="Daily trash"]');
  assert(hhr.hasBar && hhr.barBg === mine.barBg && Math.abs(hhr.barW - mine.barW) < 0.6, 'R2 the same coloured type bar on the left');
  assert(hhr.radius === mine.radius && hhr.shadow === mine.shadow && hhr.bg === mine.bg && hhr.pl === mine.pl && hhr.pr === mine.pr && hhr.border === mine.border, 'R3 the same card: radius, shadow, background, padding ' + JSON.stringify([hhr.radius, hhr.pl, mine.radius, mine.pl]));
  assert(hhr.chk === mine.chk && hhr.chk > 0 && hhr.chkRight === mine.chkRight, 'R4 the same round check button on the right (' + hhr.chk + 'px, ' + hhr.chkRight + ' from the edge)');
  assert(hhr.fs === mine.fs, 'R5 the same title type: ' + hhr.fs);
  assert(hhr.swipe && mine.swipe === false || hhr.swipe, 'R6 swipeable rows');
  assert(await M.p.locator('li.hh-row .hh-status.done, li.hh-row > .hh-status').count() === 0, 'R7 no status pill on the row');
  // the check button ticks it
  await M.p.locator('li.hh-row[data-title="Daily trash"] .habit-check').click(); await M.p.waitForTimeout(600);
  assert(await M.p.locator('li.hh-row[data-title="Daily trash"].done .habit-check.done').count() === 1, 'R8 the check button checks the row off');
  await M.p.locator('li.hh-row[data-title="Daily trash"] .habit-check').click(); await M.p.waitForTimeout(600);
  assert(await M.p.locator('li.hh-row[data-title="Daily trash"].done').count() === 0, 'R9 …and back');
  // the same swipe layer as Mine
  const layerOf = async (p, sel) => { await swipe(p, sel, -100); const r = await p.locator(sel.replace(/ \.task-main$/, '')).first().evaluate((e) => ({ under: !!e.querySelector(':scope > .swipe-under'), slot: !!e.querySelector('.sw-slot'), lift: !!e.querySelector('.sw-lift'), shafts: e.querySelectorAll('.sw-shaft').length, cls: e.classList.contains('swiping') })); await closeRow(p); return r; };
  const hl = await layerOf(M.p, 'li.hh-row[data-title="Daily trash"] .task-main');
  assert(hl.under && hl.slot && hl.lift && hl.cls && hl.shafts >= 1, 'R10 swiping a Household row shows the same lift-out layer as Mine: ' + JSON.stringify(hl));
  const b = await (async () => { await swipe(M.p, 'li.hh-row[data-title="Daily trash"] .task-main', -100); const t = await M.p.locator('li.hh-row[data-title="Daily trash"] .sw-btn').allInnerTexts(); await closeRow(M.p); return t.map((x) => x.trim()); })();
  assert(b.length === 1 && /Check off/.test(b[0]), 'R11 the Household swipe actions are unchanged (member left: Check off): ' + b.join('|'));
  await shot(M.p, 'household-rows');
  await M.p.locator('.hh-switch button[role="tab"]:text-is("Mine")').click(); await M.p.waitForTimeout(400);
  await shot(M.p, 'mine-rows');
  // owner: Household tab, swipe actions as before
  for (const q of [M.p, O.p, M.p, O.p]) await syncNow(q);
  await go(O.p, '#today');
  await O.p.locator('.hh-switch button[role="tab"]:text-is("Household")').click(); await O.p.waitForTimeout(500);
  assert(await waitFor(async () => (await O.p.locator('li.hh-row[data-title="Daily trash"]:not(.done)').count()) === 1), 'R12 (setup) the owner\'s Household tab');
  await swipe(O.p, 'li.hh-row[data-title="Daily trash"] .task-main', -100);
  const ob = (await O.p.locator('li.hh-row[data-title="Daily trash"] .sw-btn').allInnerTexts()).map((x) => x.trim());
  assert(ob.length === 2 && /Check off/.test(ob[0]) && /Nudge/.test(ob[1]), 'R13 owner swipe left is unchanged: ' + ob.join('|'));
  await closeRow(O.p);

  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
