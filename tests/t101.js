const __ROOT = require('path').resolve(__dirname, '..');
// Households stage 4a: the Household tab on Today (js/householdTab.js; SYNC.md › Stage 4a as built). Real Worker in Miniflare
// (port 8840). Owner O (two devices), members M and P. Covers: the Mine | Household switch (only in a household, last tab kept
// per device), the combined schedule (avatars, names, status done / not yet / past due, time order then anytime, family items
// with the Family tag), a member sees family items only, swipe and press-and-hold actions (check off / un-check under the
// owner-write and family rules, Edit, Open <person>'s day, Hide / Show hidden), Choose people, hide and show syncing to a
// second device of the same account (account-private records acct/hh/show and acct/hh/hidden, latest edit wins), and that
// Mine no longer has the temporary Family group. (Stage 4b added Watch and Nudge to the menu: t103.)
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8840';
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
const profData = (p, id) => lsJSON(p, 'dailyTracker:data:' + id);
const syncNow = (p) => p.evaluate(async () => (await import('./js/sync.js')).syncNow());
const waitFor = async (fn, ms = 10000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => false); if (v) return v; await sleep(200); } return v; };
/** Run code in the page with S (sync), H (household), F (family), C (crypto), T (store); errors come back as { err, code }. */
const H = (p, src, arg) => p.evaluate(async ([s, a]) => {
  const S = await import('./js/sync.js'); const HH = await import('./js/household.js'); const F = await import('./js/family.js'); const C = await import('./js/syncCrypto.js'); const T = await import('./js/store.js');
  try { return await new Function('S', 'H', 'F', 'C', 'T', 'a', 'return (async () => {' + s + '})()')(S, HH, F, C, T, a); } catch (e) { return { err: e.message, code: e.code || null }; }
}, [src, arg]);
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(400));
const text = (p, sel = 'main') => p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ')).catch(() => '');
const dlg = (p) => p.locator('.sheet-root.open .sheet').last().textContent().then((t) => (t || '').replace(/\s+/g, ' ')).catch(() => ''); // the top-most dialog
const clickDlg = async (p, label) => { const b = p.locator(`.sheet-root.open button:text-is("${label}")`).last(); await b.waitFor({ timeout: 8000 }); await b.click(); await p.waitForTimeout(250); };
const waitDlg = (p, re) => waitFor(async () => re.test(await dlg(p)), 10000);
const toastText = (p) => text(p, '#toasts');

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
const tabBtn = (p, name) => p.locator(`.hh-switch button[role="tab"]:text-is("${name}")`);
const showTab = async (p, name) => { await tabBtn(p, name).click(); await p.waitForTimeout(400); };
const row = (p, title) => p.locator('li.hh-row', { hasText: title });
const rowSel = (title) => `li.hh-row[data-title="${title}"] .task-main`;
const statusOf = (p, title) => row(p, title).first().getAttribute('data-status');

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8840, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  const syncAll = async (...pages) => { for (let i = 0; i < 3; i++) for (const p of pages) await syncNow(p); };

  // ===== Setup: O owns a household with members M and P; M and P have their own tasks and habits =====
  const habit = (id, name) => ({ id, name, color: '#6366f1', icon: '', goal: { type: 'check' }, schedule: { type: 'daily' }, createdAt: '2026-01-01', order: 1, archived: false });
  const O = await openApp(browser, { profiles: [['po', 'Olive', data({ tasks: [task('o1', 'Owner chore')], habits: [habit('oh1', 'Owner run')] })]] });
  const M = await openApp(browser, { profiles: [['pm', 'Max', data({
    tasks: [{ ...task('m1', 'Late task'), time: '00:01' }, { ...task('m2', 'Evening task'), time: '23:59' }, task('m3', 'Sweep'), { ...task('m4', 'Done early'), done: true }, { ...task('m6', 'Skipped job'), missedDates: { [TODAY]: true } }],
    habits: [habit('mh1', 'Max read')],
  })]] });
  const P = await openApp(browser, { profiles: [['pp', 'Pat', data({ tasks: [task('p1', 'Pat chore')] })]] });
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
  // Family items: Only M "Take out trash" (timed 23:58), Everyone O+M "Brush teeth", Anyone M+P "Feed the dog".
  await H(O.p, `await F.saveItem({ kind: 'task', data: { title: 'Take out trash', date: '${TODAY}', time: '23:58', recur: { type: 'none' } }, who: ['${mid}'] });
    await F.saveItem({ kind: 'task', data: { title: 'Brush teeth', date: '${TODAY}', recur: { type: 'none' } }, who: ['${oid}', '${mid}'], mode: 'everyone' });
    await F.saveItem({ kind: 'task', data: { title: 'Feed the dog', date: '${TODAY}', recur: { type: 'none' } }, who: ['${mid}', '${pid_}'], mode: 'anyone' });`);
  await syncAll(O.p, M.p, P.p, O.p);
  await go(O.p, '#today'); await go(M.p, '#today');

  // ===== The switch =====
  assert(await waitFor(async () => (await O.p.locator('.hh-switch').count()) === 1 && (await M.p.locator('.hh-switch').count()) === 1), 'A1 the Mine | Household switch shows for an owner and a member');
  assert((await O.p.locator('.hh-switch button[role="tab"][aria-selected="true"]').innerText()) === 'Mine', 'A2 the default tab is Mine');
  assert(await O.p.locator('.family-section').count() === 0 && !/Take out trash/.test(await text(O.p)), 'A3 Mine has no "Family" group any more (items assigned to others live in Household)');
  assert(/Brush teeth/.test(await text(O.p)), 'A4 a family item assigned to the viewer stays in Mine');
  const solo = await openApp(browser, { profiles: [['ps', 'Solo', data({ tasks: [task('s1', 'Solo chore')] })]] });
  assert(await solo.p.locator('.hh-switch').count() === 0, 'A5 no switch without a household');
  await solo.ctx.close();

  // ===== The owner's combined schedule =====
  await showTab(O.p, 'Household');
  assert(await waitFor(async () => (await O.p.locator('li.hh-row').count()) >= 11), 'B1 the Household tab lists everyone\'s items');
  const titles = await O.p.locator('li.hh-row .task-title').allInnerTexts();
  for (const t of ['Owner chore', 'Owner run', 'Late task', 'Evening task', 'Sweep', 'Done early', 'Max read', 'Pat chore', 'Take out trash', 'Brush teeth', 'Feed the dog']) assert(titles.includes(t), 'B2 row: ' + t);
  assert(await O.p.locator('li.hh-row .hh-who .avatar, li.hh-row .hh-who > *').count() >= 11, 'B3 every row has an avatar');
  assert(/hhmember/.test(await row(O.p, 'Late task').first().textContent()) && /hhpartner/.test(await row(O.p, 'Pat chore').first().textContent()) && /hhowner/.test(await row(O.p, 'Owner chore').first().textContent()), 'B4 rows show the account name');
  assert(!/·/.test(await row(O.p, 'Late task').first().locator('.hh-name').innerText()), 'B5 the profile name is added only when a person has several profiles');
  assert((await statusOf(O.p, 'Late task')) === 'pastdue' && /Past due/.test(await row(O.p, 'Late task').first().textContent()), 'C1 a timed item whose time has passed today is "Past due"');
  assert((await statusOf(O.p, 'Evening task')) === 'pending' && /Not yet/.test(await row(O.p, 'Evening task').first().textContent()), 'C2 a later timed item is "Not yet"');
  assert((await statusOf(O.p, 'Sweep')) === 'pending' && (await statusOf(O.p, 'Done early')) === 'done' && /Done/.test(await row(O.p, 'Done early').first().textContent()), 'C3 untimed: not yet / done');
  const order = await O.p.locator('.hh-schedule li.hh-row .task-title').allInnerTexts();
  assert(order.indexOf('Late task') >= 0 && order.indexOf('Late task') < order.indexOf('Evening task'), 'C4 the Schedule is in time order: ' + order.join(' > '));
  assert(order.indexOf('Take out trash') < order.indexOf('Evening task'), 'C5 23:58 comes before 23:59');
  assert((await O.p.locator('.hh-anytime li.hh-row .task-title').allInnerTexts()).includes('Sweep') && !(await O.p.locator('.hh-anytime li.hh-row .task-title').allInnerTexts()).includes('Late task'), 'C6 untimed items are under Anytime');
  // #155: a missed item stays on the tab, in a collapsed "Missed" section, dimmed, with the person's avatar
  assert(await O.p.locator('#hh-missed-toggle').count() === 1 && /Missed · 1/.test(await O.p.textContent('#hh-missed-toggle')) && (await O.p.getAttribute('#hh-missed-toggle', 'aria-expanded')) === 'false' && await O.p.locator('#hh-missed-list').isHidden(), 'C7 (#155) "Missed · 1" is there, collapsed by default');
  assert(!(await O.p.locator('.hh-schedule li.hh-row .task-title, .hh-anytime li.hh-row .task-title').allInnerTexts()).includes('Skipped job'), 'C8 a missed item is not in Schedule or Anytime');
  await O.p.click('#hh-missed-toggle'); await O.p.waitForTimeout(250);
  const mrow = O.p.locator('#hh-missed-list li.hh-row[data-title="Skipped job"]');
  assert(await mrow.isVisible() && /hhmember/.test(await mrow.textContent()) && /Missed/.test(await mrow.locator('.hh-status').textContent()) && await mrow.locator('.hh-who > *').count() >= 1 && parseFloat(await mrow.evaluate((e) => getComputedStyle(e).opacity)) < 1, 'C9 expanded: dimmed row with avatar, name and a Missed status');
  await O.p.click('#hh-missed-toggle'); await O.p.waitForTimeout(250);
  assert(await O.p.locator('#hh-missed-list').isHidden(), 'C10 collapses again');
  const fam = row(O.p, 'Take out trash').first();
  assert(/Family/.test(await fam.textContent()) && /hhmember/.test(await fam.textContent()) && (await statusOf(O.p, 'Take out trash')) === 'pending', 'D1 a family item has the Family tag, the person it is for and its status');
  assert(await row(O.p, 'Brush teeth').first().locator('.done-avatars').count() === 0, 'D2 an Everyone item nobody has done shows no done-avatars yet');
  assert(!/Watch|Nudge/.test(await text(O.p)), 'D3 Watch and Nudge live in the menu, not on the rows (stage 4b; t103)');

  // ===== A member sees family items only =====
  await showTab(M.p, 'Household');
  const mTitles = await M.p.locator('li.hh-row .task-title').allInnerTexts();
  assert(mTitles.sort().join() === ['Brush teeth', 'Feed the dog', 'Take out trash'].sort().join(), 'E1 a member\'s Household tab has the family items only: ' + mTitles.join());
  assert(await M.p.locator('.hh-choose-btn').count() === 0, 'E2 no "Choose people" for a member');
  assert(!/Owner chore|Pat chore/.test(await text(M.p)), 'E3 other people\'s personal items never show to a member');
  const mMenu = async () => { await hold(M.p, rowSel('Take out trash')); const it = await menuItems(M.p); await M.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets()); return it; };
  const mi = await mMenu();
  assert(mi.includes('Check off') && !mi.includes('Edit') && !mi.some((x) => /Open .* day/.test(x)) && mi.includes('Hide from my Household tab'), 'E4 a member\'s menu: Check off and Hide, no Edit: ' + mi.join('|'));

  // ===== Swipe and press-and-hold (owner) =====
  await hold(O.p, rowSel('Late task'));
  const oi = await menuItems(O.p);
  assert(oi.join('|') === ['Check off', 'Edit', 'Open hhmember’s day', 'Watch: notify me when done / past due', 'Watch hhmember', 'Nudge hhmember', 'Hide from my Household tab'].join('|'), 'F1 press-and-hold on another person\'s item: ' + oi.join('|'));
  await O.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
  await swipe(O.p, rowSel('Late task'), -100);
  const under = await O.p.locator('.swipe-under.side-left .sw-btn').allInnerTexts();
  assert(under.some((x) => /Check off/.test(x)), 'F2 a partial swipe left reveals Check off: ' + under.join('|'));
  await O.p.locator('.swipe-under.side-left .sw-btn', { hasText: 'Check off' }).click();
  await O.p.waitForTimeout(500);
  assert((await statusOf(O.p, 'Late task')) === 'done', 'F3 checking off another person\'s task marks it done');
  await syncAll(O.p, M.p);
  assert(await waitFor(async () => (await profData(M.p, 'pm')).tasks.find((t) => t.id === 'm1').done === true), 'F4 the owner\'s check-off reaches the member\'s own profile');
  const mt = (await profData(M.p, 'pm')).tasks.find((t) => t.id === 'm1');
  assert(mt.completedAt > 0 && !(await profData(O.p, 'po')).tasks.some((t) => t.title === 'Late task'), 'F5 it is recorded as a completion; O\'s own profile is untouched');
  await swipe(O.p, rowSel('Late task'), -300); // full swipe = the outer action again: un-check
  assert(await waitFor(async () => (await statusOf(O.p, 'Late task')) === 'pastdue'), 'F6 a full swipe un-checks it (back to Past due)');
  // A habit of another person.
  await swipe(O.p, rowSel('Max read'), -300);
  assert(await waitFor(async () => (await statusOf(O.p, 'Max read')) === 'done'), 'F7 a habit of another person can be checked off');
  await syncAll(O.p, M.p);
  assert(await waitFor(async () => ((await profData(M.p, 'pm')).logs.mh1 || {})[TODAY] === 1), 'F8 the habit log reaches the member');
  // Own item (the ordinary action).
  await swipe(O.p, rowSel('Owner chore'), -300);
  assert(await waitFor(async () => (await statusOf(O.p, 'Owner chore')) === 'done') && (await profData(O.p, 'po')).tasks.find((t) => t.id === 'o1').done === true, 'F9 the owner\'s own item uses the ordinary check-off');
  // Family items: Only (by an owner), Everyone (own part only), Anyone.
  await swipe(O.p, rowSel('Take out trash'), -300);
  assert(await waitFor(async () => (await statusOf(O.p, 'Take out trash')) === 'done'), 'G1 an owner can check off an Only item for the person');
  await syncAll(O.p, M.p);
  await go(M.p, '#today');
  assert(await waitFor(async () => (await statusOf(M.p, 'Take out trash')) === 'done'), 'G2 the member sees it done');
  const g3 = await hold(O.p, rowSel('Brush teeth')).then(() => menuItems(O.p));
  assert(g3.includes('Check off'), 'G3 an Everyone item the owner is assigned to can be checked off by the owner: ' + g3.join('|'));
  await O.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
  await swipe(M.p, rowSel('Brush teeth'), -300);
  await syncAll(M.p, O.p);
  assert(await waitFor(async () => (await row(O.p, 'Brush teeth').first().locator('.done-avatars').count()) === 1), 'G4 an Everyone item shows who has done it');
  assert((await statusOf(O.p, 'Brush teeth')) === 'pending', 'G5 and stays "Not yet" until everyone has');
  const feed = await H(P.p, `return F.dayEntries('${TODAY}').mine.map((e) => e.item.title);`);
  assert(feed.includes('Feed the dog'), 'G6 (setup) P has the Anyone item');
  await swipe(M.p, rowSel('Feed the dog'), -300);
  await syncAll(M.p, O.p, P.p);
  assert(await waitFor(async () => (await statusOf(O.p, 'Feed the dog')) === 'done'), 'G7 an Anyone item done by one person is done for the household');
  // Future day: no check-offs for others.
  const tomorrow = await O.p.evaluate(async () => { const d = await import('./js/dates.js'); return d.addDays(d.todayKey(), 1); });
  await O.p.evaluate((d) => import('./js/ctx.js').then((m) => m.ctx.setDate(d)), tomorrow);
  await O.p.waitForTimeout(500);
  await hold(O.p, rowSel('Owner chore')).catch(() => {});
  await O.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
  await O.p.evaluate((d) => import('./js/ctx.js').then((m) => m.ctx.setDate(d)), TODAY);
  await O.p.waitForTimeout(400);

  // ===== Edit and Open day (the external-profile path) =====
  await hold(O.p, rowSel('Sweep'));
  await O.p.locator('.sheet-root.open .menu-item', { hasText: 'Edit' }).click();
  await O.p.waitForSelector('.sheet-root.open .form', { timeout: 8000 });
  assert(await waitFor(async () => !!(await O.p.evaluate(() => document.querySelector('.sheet-root.open input[placeholder^="What do you need"]')?.value === 'Sweep'))), 'H1 Edit opens the task form of another person\'s item');
  await O.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
  assert(await O.p.evaluate(async () => !!(await import('./js/household.js')).getOpenProfile()), 'H2 editing opened that person\'s profile (the existing external path)');
  await O.p.evaluate(async () => (await import('./js/household.js')).closeProfile());
  await O.p.waitForTimeout(400);
  await go(O.p, '#today');
  await showTab(O.p, 'Household');
  await hold(O.p, rowSel('Pat chore'));
  await O.p.locator('.sheet-root.open .menu-item', { hasText: 'Open hhpartner’s day' }).click();
  assert(await waitFor(async () => O.p.evaluate(async () => (await import('./js/household.js')).getOpenProfile()?.person === 'hhpartner')), 'H3 "Open <person>\'s day" switches to that person\'s profile');
  assert(await O.p.locator('.hh-switch').count() === 0, 'H4 no switch while another person\'s profile is open');
  await O.p.evaluate(async () => (await import('./js/household.js')).closeProfile());
  await O.p.waitForTimeout(500);
  assert(await tabBtn(O.p, 'Household').getAttribute('aria-selected') === 'true', 'H5 back on the Household tab (last tab kept)');

  // ===== Hide / show hidden; Choose people; a second device of O =====
  await hold(O.p, rowSel('Sweep'));
  await O.p.locator('.sheet-root.open .menu-item', { hasText: 'Hide from my Household tab' }).click();
  await O.p.waitForTimeout(400);
  assert(await row(O.p, 'Sweep').count() === 0, 'I1 a hidden item leaves the Household tab');
  assert(/Show hidden items \(1\)/.test(await text(O.p, '.hh-tools')), 'I2 a "Show hidden items" entry appears');
  const hidden = (await H(O.p, `return H.tabPrefs();`)).hidden;
  assert(hidden && hidden.length === 1 && /^pm\/task\/m3$/.test(hidden[0]), 'I3 the choice is a list of refs: ' + JSON.stringify(hidden));
  await O.p.locator('.hh-hidden-btn').click(); await O.p.waitForTimeout(300);
  assert(await row(O.p, 'Sweep').count() === 1 && /Hidden/.test(await row(O.p, 'Sweep').first().textContent()), 'I4 Show hidden items brings it back, marked Hidden');
  await hold(O.p, rowSel('Sweep'));
  assert((await menuItems(O.p)).includes('Show in my Household tab'), 'I5 its menu offers to show it again');
  await O.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
  await O.p.locator('.hh-hidden-btn').click(); await O.p.waitForTimeout(300); // stop showing
  // Choose people
  await O.p.locator('.hh-choose-btn').click();
  await O.p.waitForSelector('.sheet-root.open .hh-choose');
  const boxes = await O.p.locator('.sheet-root.open .hh-choose-row input').count();
  assert(boxes === 3 && (await O.p.locator('.sheet-root.open .hh-choose-row input:checked').count()) === 3, 'J1 Choose people lists every person, all checked by default');
  await O.p.locator(`.sheet-root.open .hh-choose-row[data-key="${pid_}"] input`).uncheck();
  await O.p.click('#hh-choose-save'); await O.p.waitForTimeout(500);
  assert(await row(O.p, 'Pat chore').count() === 0 && await row(O.p, 'Late task').count() === 1, 'J2 unchecking a person hides their items (family items stay)');
  assert(await row(O.p, 'Feed the dog').count() === 1, 'J3 family items always show');
  // Second device of O.
  const O2 = await openApp(browser, { profiles: [['px', 'Second', data()]] });
  await H(O2.p, `await S.signIn({ username: 'hhowner', password: '${PW}' }); await S.syncNow(); await S.ensureKeyPair(); await S.syncNow(); await S.syncNow();`);
  await syncAll(O.p, O2.p);
  assert(await waitFor(async () => { await syncNow(O2.p); const pr = await H(O2.p, `return H.tabPrefs();`); return pr.hidden?.length === 1 && pr.show?.length === 2; }, 20000), 'K1 the hidden list and the chosen people reach the other device of the same account');
  await go(O2.p, '#today');
  assert(await waitFor(async () => (await O2.p.locator('.hh-switch').count()) === 1), 'K2 the other device shows the switch');
  assert((await O2.p.locator('.hh-switch button[aria-selected="true"]').innerText()) === 'Mine', 'K3 the last tab is per device (this one starts on Mine)');
  await showTab(O2.p, 'Household');
  assert(await waitFor(async () => (await O2.p.locator('li.hh-row').count()) > 0 && (await row(O2.p, 'Sweep').count()) === 0 && (await row(O2.p, 'Pat chore').count()) === 0 && (await row(O2.p, 'Late task').count()) === 1), 'K4 the same items are hidden and the same people shown there');
  // Latest edit wins: O2 shows Pat again, O (device 1) later hides Max read.
  await H(O2.p, `H.setTabPref('show', null);`);
  await syncAll(O2.p, O.p);
  assert(await waitFor(async () => { await syncNow(O.p); return (await H(O.p, `return H.tabPrefs();`)).show === null; }, 20000), 'K5 latest edit wins: the newer "show" record replaces the older one');
  const recs = await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1 AND private = 1').bind(oid).first();
  assert(recs.n >= 3, 'K6 the choices are account-private records (never readable by owners): ' + recs.n);
  const sv = await H(O.p, `return T.SCHEMA_VERSION;`);
  assert(sv === 21, 'K7 schema 21');
  // The tab is remembered per device.
  await O.p.reload(); await O.p.waitForTimeout(1200);
  assert(await waitFor(async () => (await O.p.locator('.hh-switch button[aria-selected="true"]').innerText()) === 'Household'), 'L1 the last-used tab is remembered after a reload');
  await showTab(O.p, 'Mine');
  assert(await O.p.locator('li.hh-row').count() === 0 && /Brush teeth/.test(await text(O.p)), 'L2 back on Mine');

  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
