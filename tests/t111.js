const __ROOT = require('path').resolve(__dirname, '..');
// Release 2.0.0, UI cluster (BACKLOG #171 items 1, 2, 3, 5, 11, 12). Real Worker in Miniflare (port 8850). Owner O, members M and P.
// Covers: the slim "<person>'s day" pill and the avatar menu listing your own account first (1); the "Anyone can do" group on Mine
// for open household items (2); the personal order of people: drag handle (keyboard), account-private record, used by Settings and
// "Assign to" (3); Settings › Household tabs People | History | Habits & Tasks with the item lists and the details card (5); the
// Household tab rows' menu (no Watch / Hide) and swipes (left: Check off, Nudge…; right: Edit, View details; members: one each) and the
// old hidden list being cleared (11); the weather above the tabs (12). (#6 and #7: t112.)
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8850';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = keyOf(new Date());
const PLUS3 = keyOf(new Date(Date.now() + 3 * 86400000));
const task = (id, title) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1 });
const data = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: false, timeFormat: '24' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });
const habitData = (name) => ({ name, color: '#6366f1', icon: '', goal: { type: 'check' }, schedule: { type: 'daily' }, createdAt: '2026-01-01', order: 1, archived: false });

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
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(400));
const text = (p, sel = 'main') => p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ')).catch(() => '');
const closeSheets = (p) => p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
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
const hold = async (p, sel, ms = 650) => {
  const fire = (type) => p.evaluate(([s, t]) => { const el = document.querySelector(s); const r = el.getBoundingClientRect(); el.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: true, pointerId: 3, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })); }, [sel, type]);
  await fire('pointerdown'); await p.waitForTimeout(ms); await fire('pointerup'); await p.waitForTimeout(300);
};
const menuItems = (p) => p.locator('.sheet-root.open .menu-item').allInnerTexts().then((a) => a.map((x) => x.trim()));
const closeRow = (p) => p.evaluate(async () => (await import('./js/rowSwipe.js')).closeOpenRow()).then(() => p.waitForTimeout(350));
const showTab = async (p, name) => { await p.locator(`.hh-switch button[role="tab"]:text-is("${name}")`).click(); await p.waitForTimeout(400); };
const rowSel = (title) => `li.hh-row[data-title="${title}"] .task-main`;
const btns = async (p, title, dx) => { await swipe(p, rowSel(title), dx); return p.locator(`li.hh-row[data-title="${title}"] .sw-btn`).allInnerTexts().then((a) => a.map((x) => x.trim())); };

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8850, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  const syncAll = async (...pages) => { for (let i = 0; i < 3; i++) for (const p of pages) await syncNow(p); };

  // ===== Setup =====
  const O = await openApp(browser, { profiles: [['po', 'Olive', data({ tasks: [task('o1', 'Owner chore')] })]] });
  const M = await openApp(browser, { profiles: [['pm', 'Max', data({ tasks: [task('m1', 'Max personal')] })]] });
  const P = await openApp(browser, { profiles: [['pp', 'Pat', data()]] });
  for (const [X, u, pid] of [[O, 'hhowner', 'po'], [M, 'hhmember', 'pm'], [P, 'hhpartner', 'pp']]) {
    await H(X.p, `await S.createAccount({ username: '${u}', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['${pid}']); await S.syncNow(); await S.ensureKeyPair(); await S.syncNow();`);
  }
  const oid = (await syncSt(O.p)).accountId, mid = (await syncSt(M.p)).accountId, pid_ = (await syncSt(P.p)).accountId;
  await H(O.p, `return H.createHousehold({ name: 'Smiths' });`);
  await syncAll(O.p);
  for (const [X, nm] of [[M, 'Max'], [P, 'Pat']]) {
    const inv = await H(O.p, `return H.makeInvite({ name: '${nm}', role: 'member' });`);
    await H(X.p, `return H.acceptInvite(a);`, inv.link);
    await syncAll(O.p);
    await H(O.p, `return H.refresh();`);
    await H(O.p, `return H.confirmJoin(a);`, inv.id);
    await syncAll(X.p, O.p, X.p);
  }
  await syncAll(O.p, M.p, P.p, O.p);
  const rec = (title, extra = '') => `recur: { type: 'daily', days: [], interval: 2 }${extra}`;
  await H(O.p, `await F.saveItem({ kind: 'task', data: { title: 'Daily trash', date: '${TODAY}', ${rec()} }, who: ['${mid}'] });
    await F.saveItem({ kind: 'task', data: { title: 'Dentist', date: '${PLUS3}', recur: { type: 'none' } }, who: ['${mid}'] });
    await F.saveItem({ kind: 'task', data: { title: 'Open water', date: '${TODAY}', recur: { type: 'none' } }, who: ['${oid}', '${pid_}'], mode: 'anyone', open: true });
    await F.saveItem({ kind: 'task', data: { title: 'Pat only', date: '${TODAY}', ${rec()} }, who: ['${pid_}'] });
    await F.saveItem({ kind: 'habit', data: ${JSON.stringify(habitData('Read'))}, who: ['${mid}'] });
    await F.saveItem({ kind: 'habit', data: ${JSON.stringify(habitData('Meditate'))}, who: ['${pid_}'] });`);
  await syncAll(O.p, M.p, P.p, O.p);
  await go(O.p, '#today'); await go(M.p, '#today');
  assert(await waitFor(async () => (await H(M.p, `return F.model()?.items.size;`)) >= 4, 20000), 'S0 the household items reached the member');

  // ===== #12 weather above the tabs =====
  assert(await waitFor(async () => (await O.p.locator('.hh-switch').count()) === 1), 'W0 the switch shows');
  const order = (p) => p.evaluate(() => { const w = document.querySelector('.weather-slot'), t = document.querySelector('.hh-switch-wrap'); return !!w && !!t && !!(w.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING); });
  assert(await order(O.p), 'W1 the weather slot is above the Mine | Household tabs (Mine)');
  await showTab(O.p, 'Household');
  assert(await order(O.p), 'W2 …and on the Household tab too');
  await showTab(O.p, 'Mine');

  // ===== #2 "Anyone can do" on Mine =====
  assert(await waitFor(async () => (await M.p.locator('.anyone-section li[data-id]').count()) === 1), 'A1 a member sees the open item they aren\'t assigned to in an "Anyone can do" group on Mine');
  assert(/Anyone can do/.test(await text(M.p, '.anyone-section')) && /Open water/.test(await text(M.p, '.anyone-section')), 'A2 the group is titled and holds Open water');
  assert(await M.p.locator('.anyone-section ~ *, .anyone-section').count() >= 1 && (await M.p.locator('.anyone-section li').count()) === 1 && !/Pat only|Dentist/.test(await text(M.p, '.anyone-section')), 'A3 only open items, not other people\'s own');
  assert(await M.p.locator('.anyone-section .habit-check').first().isEnabled(), 'A4 the member can tick it');
  await M.p.locator('.anyone-section .habit-check').first().click();
  assert(await waitFor(async () => /Done by you/.test(await text(M.p, '.anyone-section'))), 'A5 ticking shows "Done by …" and it stays that day: ' + await text(M.p, '.anyone-section'));
  await syncAll(M.p, O.p);
  await go(O.p, '#today');
  assert(await waitFor(async () => (await H(O.p, `return F.dayEntries('${TODAY}').mine.find((e) => e.item.title === 'Open water')?.done;`)) === true), 'A6 the owner (assigned) sees it done by Max');
  await M.p.evaluate(async (k) => { (await import('./js/ctx.js')).ctx.setDate(k); }, PLUS3);
  await M.p.waitForTimeout(500);
  assert(await M.p.locator('.anyone-section').count() === 0, 'A7 it drops off the next day');
  await M.p.evaluate(async (k) => { (await import('./js/ctx.js')).ctx.setDate(k); }, TODAY);
  await M.p.waitForTimeout(400);
  assert((await M.p.locator('.hh-switch button[aria-selected="true"]').innerText()) === 'Mine', 'A8 (setup) back on Mine');
  await showTab(M.p, 'Household');
  assert(await waitFor(async () => (await M.p.locator('li.hh-row[data-title="Open water"]').count()) === 1), 'A9 it stays on the Household tab too');
  await showTab(M.p, 'Mine');

  // ===== #1 the slim pill and the avatar menu =====
  const mPid = await H(O.p, `return H.status().people.find((p) => p.accountId === '${mid}').profiles[0]?.pid;`);
  assert(await waitFor(async () => !!(await H(O.p, `return H.status().people.find((p) => p.accountId === '${mid}').profiles[0]?.pid;`)), 15000), 'P0 the owner has Max\'s day on this device');
  const mp = await H(O.p, `return H.status().people.find((p) => p.accountId === '${mid}').profiles[0].pid;`);
  await O.p.evaluate(async () => (await import('./js/profiles.js')).openProfileMenu());
  await O.p.waitForSelector('.hh-profile-list', { timeout: 8000 });
  const list = await O.p.locator('.hh-profile-list .hh-prof').evaluateAll((els) => els.map((e) => ({ me: e.classList.contains('hh-prof-me'), aid: e.dataset.aid })));
  assert(list.length === 2 && list.every((x) => !x.me) && await O.p.locator('.acct-menu-head.hh-prof-me').count() === 1, 'P1 (2.1.0) no separate line for your own account under HOUSEHOLD; the account row above is the tappable one: ' + JSON.stringify(list.map((x) => x.me)));
  assert(await O.p.locator('.acct-menu-head.hh-prof-me .profile-check').count() === 1, 'P2 it carries the check while your own day is open');
  await O.p.locator(`.hh-prof[data-aid="${mid}"]`).click();
  await O.p.locator('#ext-strip').waitFor({ timeout: 8000 });
  const strip = await text(O.p, '#ext-strip');
  assert(/^Max.*’s day\s*Back to mine$/.test(strip) && !/You can edit/.test(strip), 'P3 slim pill: "<person>’s day" and Back to mine, no explanation: ' + strip);
  const hgt = await O.p.locator('#ext-strip').evaluate((e) => e.getBoundingClientRect().height);
  assert(hgt <= 42, 'P4 the pill is one thin line (' + Math.round(hgt) + ' px)');
  await closeSheets(O.p); await O.p.waitForTimeout(500);
  await O.p.evaluate(async () => (await import('./js/profiles.js')).openProfileMenu());
  await O.p.waitForSelector('.sheet-root.open .hh-profile-list', { timeout: 8000 });
  assert(await O.p.locator('.sheet-root.open .acct-menu-head.hh-prof-me').count() === 1 && await O.p.locator('.sheet-root.open .hh-prof-me .profile-check').count() === 0, 'P5 while another day is open the account row has no check');
  await O.p.locator('.sheet-root.open .hh-prof-me').click();
  assert(await waitFor(async () => (await O.p.locator('#ext-strip').count()) === 0), 'P6 tapping your own account goes back to yours (same as Back to mine)');
  void mp; void mPid;

  // ===== #3 personal order =====
  await go(O.p, '#settings/household');
  assert(await waitFor(async () => (await O.p.locator('.hh-person-line').count()) === 3), 'R1 Settings › Household › People lists the three people with drag handles');
  const ids = () => O.p.locator('.hh-person-line').evaluateAll((els) => els.map((e) => e.dataset.id));
  const def = await ids();
  assert(def[0] === oid && await O.p.locator('.hh-person-line .drag-handle').count() === 3, 'R2 default: you first, then by name; a handle on each row');
  const second = def[1];
  await O.p.locator(`.hh-person-line[data-id="${def[2]}"] .drag-handle`).focus();
  await O.p.keyboard.press('ArrowUp'); await O.p.waitForTimeout(500);
  const after = await ids();
  assert(after[1] === def[2] && after[2] === second, 'R3 the handle (arrow keys) moves a person up: ' + after.join());
  assert(JSON.stringify(await H(O.p, `return H.tabPrefs().order;`)) === JSON.stringify(after), 'R4 the order is saved as the account\'s own record');
  assert(JSON.stringify((await H(O.p, `return F.assignees().map((p) => p.aid);`))) === JSON.stringify(after), 'R5 "Assign to" uses the same order');
  await syncAll(O.p, M.p);
  const priv = await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1 AND private = 1').bind(oid).first();
  assert(priv.n >= 1, 'R6 stored as an account-private record');
  assert(await M.p.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem('dailyTracker:sync') || '{}').hhPrefs?.order || null)) === 'null', 'R7 the other people never get it');
  await go(O.p, '#settings/household'); await O.p.reload(); await O.p.waitForTimeout(1200);
  assert(await waitFor(async () => JSON.stringify(await ids()) === JSON.stringify(after)), 'R8 the order is kept after a reload');

  // ===== #5 tabs: People | History | Habits & Tasks =====
  await O.p.waitForTimeout(1500); await closeSheets(O.p); // the Thank-you card may open on app open (reload)
  const tabNames = await O.p.locator('.hh-page-tabs [role="tab"]').allInnerTexts();
  assert(tabNames.join('|') === 'People|History|Habits & Tasks', 'T1 the tabs: ' + tabNames.join('|'));
  assert(await O.p.locator('#hh-history-row').count() === 0, 'T2 the old History row is gone');
  await O.p.locator('#hh-page-tab-history').click(); await O.p.waitForTimeout(500);
  assert((await O.p.evaluate(() => location.hash)) === '#settings/household/history' && (await O.p.locator('#hh-page-tab-history[aria-selected="true"]').count()) === 1, 'T3 History is a tab at the old address');
  await go(O.p, '#settings/household/history');
  assert(await O.p.locator('.hh-page-tabs').count() === 1, 'T4 #settings/household/history still works (with the tabs)');
  await O.p.locator('#hh-page-tab-items').click(); await O.p.waitForTimeout(600);
  assert((await O.p.evaluate(() => location.hash)) === '#settings/household/items', 'T5 Habits & Tasks tab');
  assert(await waitFor(async () => (await O.p.locator('#hh-habits-list .hh-item-row').count()) === 2), 'T6 Habits sub-tab lists every household habit for an owner');
  const hab = await O.p.locator('#hh-habits-list .hh-item-row .set-label').allInnerTexts();
  assert(hab.join('|') === 'Meditate|Read', 'T7 habits by name: ' + hab.join('|'));
  await O.p.locator('#hh-items-tab-tasks').click(); await O.p.waitForTimeout(500);
  const rc = await O.p.locator('#hh-tasks-recurring .hh-item-row .set-label').allInnerTexts();
  const up = await O.p.locator('#hh-tasks-upcoming .hh-item-row .set-label').allInnerTexts();
  assert(rc.join('|') === 'Daily trash|Pat only' && up.join('|') === 'Open water|Dentist', 'T8 Tasks: recurring first, then future one-offs by date: ' + rc.join() + ' / ' + up.join());
  assert(/Max/.test(await text(O.p, '#hh-tasks-upcoming')) && /Every day/.test(await text(O.p, '#hh-tasks-recurring')), 'T9 each line says who and when');
  await O.p.locator('#hh-tasks-upcoming .hh-item-row', { hasText: 'Dentist' }).click();
  assert(await waitFor(async () => (await O.p.locator('.family-details').count()) === 1 && /Dentist/.test(await text(O.p, '.sheet-root.open'))), 'T10 tapping a line opens the item\'s details card');
  await closeSheets(O.p);
  await go(M.p, '#settings/household/items');
  assert(await waitFor(async () => (await M.p.locator('#hh-habits-list .hh-item-row').count()) === 1) && /Read/.test(await text(M.p, '#hh-habits-list')), 'T11 a member sees their own habits only (Read, not Meditate)');
  await M.p.locator('#hh-items-tab-tasks').click(); await M.p.waitForTimeout(500);
  const mt = await M.p.locator('.hh-item-row .set-label').allInnerTexts();
  assert(mt.sort().join('|') === 'Daily trash|Dentist|Open water', 'T12 …and their tasks plus the open ones: ' + mt.join('|'));

  // ===== #11 Household tab rows: menu, swipes, old hidden list =====
  await H(O.p, `H.setTabPref('hidden', ['item/x']); return true;`);
  await go(O.p, '#today'); await showTab(O.p, 'Household');
  assert(await waitFor(async () => (await O.p.locator('li.hh-row').count()) >= 5), 'H1 the owner\'s Household tab lists the items');
  assert(await waitFor(async () => (await H(O.p, `return H.tabPrefs().hidden;`)) === null), 'H2 an old "hidden" list is cleared (everything shows again)');
  await hold(O.p, rowSel('Daily trash'));
  const mi = await menuItems(O.p);
  assert(!mi.some((x) => /Watch|watching|Hide|hidden|Nudge/i.test(x)) && mi.includes('View details') && mi.includes('Edit') && mi.includes('Check off'), 'H3 the menu: Check off, View details, Edit (no Watch, Hide, Show hidden, Nudge): ' + mi.join('|'));
  await closeSheets(O.p);
  let b = await btns(O.p, 'Daily trash', -100);
  assert(b.length === 2 && /Check off/.test(b[0]) && /Nudge/.test(b[1]), 'H4 swipe left: inner Check off, outer Nudge…: ' + b.join('|'));
  await closeRow(O.p);
  await swipe(O.p, rowSel('Daily trash'), -300);
  assert(await waitFor(async () => (await O.p.locator('#hh-nudge-send').count()) === 1), 'H5 a full swipe left opens the Nudge picker (never sends straight away)');
  assert((await O.p.locator('li.hh-row[data-title="Daily trash"].done').count()) === 0, 'H6 …and does not check the row off');
  await closeSheets(O.p);
  b = await btns(O.p, 'Daily trash', 100);
  assert(b.length === 2 && b.some((x) => /Edit/.test(x)) && /View details/.test(await O.p.locator('li.hh-row[data-title="Daily trash"] .sw-outer').innerText()), 'H7 swipe right: inner Edit, outer View details: ' + b.join('|'));
  await closeRow(O.p);
  await swipe(O.p, rowSel('Daily trash'), 300);
  assert(await waitFor(async () => (await O.p.locator('.family-details').count()) === 1), 'H8 a full swipe right opens the details');
  await closeSheets(O.p);
  // A done row has no Nudge.
  await swipe(O.p, rowSel('Daily trash'), -100);
  await O.p.locator('li.hh-row[data-title="Daily trash"] .sw-btn', { hasText: 'Check off' }).click();
  assert(await waitFor(async () => (await O.p.locator('li.hh-row[data-title="Daily trash"].done').count()) === 1), 'H9 (setup) checked off');
  await closeSheets(O.p); b = await btns(O.p, 'Daily trash', -100);
  assert(b.length === 1 && /Not done/.test(b[0]), 'H10 a done row: Not done only, no Nudge: ' + b.join('|'));
  await closeRow(O.p);
  // Members.
  await go(M.p, '#today'); await showTab(M.p, 'Household');
  assert(await waitFor(async () => (await M.p.locator('li.hh-row[data-title="Read"]').count()) === 1), 'H11 (setup) the member\'s Household tab');
  b = await btns(M.p, 'Read', -100);
  assert(b.length === 1 && /Check off/.test(b[0]), 'H12 a member: swipe left = Check off only: ' + b.join('|'));
  await closeRow(M.p);
  b = await btns(M.p, 'Read', 100);
  assert(b.length === 1 && /View details/.test(b[0]), 'H13 a member: swipe right = View details only: ' + b.join('|'));
  await closeRow(M.p);
  await swipe(M.p, rowSel('Read'), 300);
  assert(await waitFor(async () => (await M.p.locator('.family-details').count()) === 1), 'H14 a full swipe right opens the details for a member');
  await closeSheets(M.p);
  await hold(M.p, rowSel('Read'));
  assert((await menuItems(M.p)).join('|') === 'Check off|View details', 'H15 a member\'s menu: Check off, View details');
  await closeSheets(M.p);

  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
