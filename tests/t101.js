const __ROOT = require('path').resolve(__dirname, '..');
// Households stage 4a: the Household tab on Today (js/householdTab.js; SYNC.md › Stage 4a as built). Real Worker in Miniflare
// (port 8840). Owner O (two devices), members M and P. Covers: the Mine | Household switch (only in a household, last tab kept
// per device), the combined schedule of the household's items (#169: family tasks and habits only; avatars, who it is for, status
// done / not yet / past due, time order then anytime, the Family tag), a member sees the items assigned to them, swipe and
// press-and-hold actions (check off / un-check under the family rules, Edit, Hide / Show hidden), hide and show syncing to a second
// device of the same account (account-private record acct/hh/hidden, latest edit wins), and that Mine has no temporary Family group.
// (Stage 4b added Watch and Nudge to the menu: t103; #169 removed the personal rows and "Choose people": t109.)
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
    await F.saveItem({ kind: 'task', data: { title: 'Feed the dog', date: '${TODAY}', recur: { type: 'none' } }, who: ['${mid}', '${pid_}'], mode: 'anyone' });
    await F.saveItem({ kind: 'task', data: { title: 'Late chore', date: '${TODAY}', time: '00:01', recur: { type: 'none' } }, who: ['${mid}'] });`);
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

  // ===== The owner's combined schedule (household items only, #169) =====
  await showTab(O.p, 'Household');
  assert(await waitFor(async () => (await O.p.locator('li.hh-row').count()) >= 4), 'B1 the Household tab lists the household items');
  const titles = await O.p.locator('li.hh-row .task-title').allInnerTexts();
  for (const t of ['Take out trash', 'Brush teeth', 'Feed the dog', 'Late chore']) assert(titles.includes(t), 'B2 row: ' + t);
  assert(titles.length === 4 && !titles.some((t) => ['Owner chore', 'Owner run', 'Late task', 'Evening task', 'Sweep', 'Done early', 'Max read', 'Pat chore'].includes(t)), 'B2b household items only, no personal items: ' + titles.join('|'));
  assert(await O.p.locator('li.hh-row .hh-who .avatar, li.hh-row .hh-who > *').count() >= 4, 'B3 every row has an avatar');
  assert(/Max/.test(await row(O.p, 'Late chore').first().textContent()) && /Everyone|Max/.test(await row(O.p, 'Brush teeth').first().textContent()), 'B4 rows show who it is for');
  assert((await statusOf(O.p, 'Late chore')) === 'pastdue' && /Past due/.test(await row(O.p, 'Late chore').first().textContent()), 'C1 a timed item whose time has passed today is "Past due"');
  assert((await statusOf(O.p, 'Take out trash')) === 'pending' && /Not yet/.test(await row(O.p, 'Take out trash').first().textContent()), 'C2 a later timed item is "Not yet"');
  const order = await O.p.locator('.hh-schedule li.hh-row .task-title').allInnerTexts();
  assert(order.indexOf('Late chore') >= 0 && order.indexOf('Late chore') < order.indexOf('Take out trash'), 'C4 the Schedule is in time order: ' + order.join(' > '));
  const any = await O.p.locator('.hh-anytime li.hh-row .task-title').allInnerTexts();
  assert(any.includes('Brush teeth') && any.includes('Feed the dog') && !any.includes('Late chore'), 'C6 untimed items are under Anytime');
  assert(await O.p.locator('#hh-missed-toggle').count() === 0, 'C7 no "Missed" section (family items are never marked missed)');
  const fam = row(O.p, 'Take out trash').first();
  assert(/Family/.test(await fam.textContent()) && /Max/.test(await fam.textContent()) && (await statusOf(O.p, 'Take out trash')) === 'pending', 'D1 a family item has the Family tag, the person it is for and its status');
  assert(await row(O.p, 'Brush teeth').first().locator('.done-avatars').count() === 0, 'D2 an Everyone item nobody has done shows no done-avatars yet');
  assert(!/Watch|Nudge/.test(await text(O.p)), 'D3 Watch and Nudge live in the menu, not on the rows (stage 4b; t103)');
  assert(await O.p.locator('.hh-choose-btn').count() === 0, 'D4 no "Choose people" any more');

  // ===== A member sees the family items assigned to them =====
  await showTab(M.p, 'Household');
  const mTitles = await M.p.locator('li.hh-row .task-title').allInnerTexts();
  assert(mTitles.sort().join() === ['Brush teeth', 'Feed the dog', 'Late chore', 'Take out trash'].sort().join(), 'E1 a member\'s Household tab has the family items only: ' + mTitles.join());
  assert(await M.p.locator('.hh-choose-btn').count() === 0, 'E2 no "Choose people" for a member');
  assert(!/Owner chore|Pat chore/.test(await text(M.p)), 'E3 other people\'s personal items never show to a member');
  const mMenu = async () => { await hold(M.p, rowSel('Take out trash')); const it = await menuItems(M.p); await M.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets()); return it; };
  const mi = await mMenu();
  assert(mi.includes('Check off') && !mi.includes('Edit') && !mi.some((x) => /Open .* day/.test(x)) && mi.includes('Hide from my Household tab'), 'E4 a member\'s menu: Check off and Hide, no Edit: ' + mi.join('|'));

  // ===== Swipe and press-and-hold (owner) =====
  await hold(O.p, rowSel('Late chore'));
  const oi = await menuItems(O.p);
  assert(oi.join('|') === ['Check off', 'View details', 'Edit', 'Watch this item…', 'Watch Max…', 'Nudge…', 'Hide from my Household tab'].join('|'), 'F1 press-and-hold on a family item for another person: ' + oi.join('|'));
  await O.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
  await swipe(O.p, rowSel('Late chore'), -100);
  const under = await O.p.locator('.swipe-under.side-left .sw-btn').allInnerTexts();
  assert(under.some((x) => /Check off/.test(x)), 'F2 a partial swipe left reveals Check off: ' + under.join('|'));
  await O.p.locator('.swipe-under.side-left .sw-btn', { hasText: 'Check off' }).click();
  await O.p.waitForTimeout(500);
  assert((await statusOf(O.p, 'Late chore')) === 'done', 'F3 checking off an Only item for the person marks it done');
  await syncAll(O.p, M.p);
  await go(M.p, '#today');
  assert(await waitFor(async () => (await H(M.p, `return F.dayEntries('${TODAY}').mine.find((e) => e.item.title === 'Late chore')?.done;`)) === true), 'F4 the owner\'s check-off reaches the member');
  await swipe(O.p, rowSel('Late chore'), -300); // full swipe = the outer action again: un-check
  assert(await waitFor(async () => (await statusOf(O.p, 'Late chore')) === 'pastdue'), 'F6 a full swipe un-checks it (back to Past due)');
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

  // ===== Edit =====
  await hold(O.p, rowSel('Take out trash'));
  await O.p.locator('.sheet-root.open .menu-item', { hasText: 'Edit' }).click();
  await O.p.waitForSelector('.sheet-root.open .form', { timeout: 8000 });
  assert(await waitFor(async () => !!(await O.p.evaluate(() => document.querySelector('.sheet-root.open input[placeholder^="What do you need"]')?.value === 'Take out trash'))), 'H1 Edit opens the task form of the household item');
  await O.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());

  // ===== Hide / show hidden; a second device of O =====
  await hold(O.p, rowSel('Brush teeth'));
  await O.p.locator('.sheet-root.open .menu-item', { hasText: 'Hide from my Household tab' }).click();
  await O.p.waitForTimeout(400);
  assert(await row(O.p, 'Brush teeth').count() === 0, 'I1 a hidden item leaves the Household tab');
  assert(/Show hidden items \(1\)/.test(await text(O.p, '.hh-tools')), 'I2 a "Show hidden items" entry appears');
  const hidden = (await H(O.p, `return H.tabPrefs();`)).hidden;
  assert(hidden && hidden.length === 1 && /^item\//.test(hidden[0]), 'I3 the choice is a list of refs: ' + JSON.stringify(hidden));
  await O.p.locator('.hh-hidden-btn').click(); await O.p.waitForTimeout(300);
  assert(await row(O.p, 'Brush teeth').count() === 1 && /Hidden/.test(await row(O.p, 'Brush teeth').first().textContent()), 'I4 Show hidden items brings it back, marked Hidden');
  await hold(O.p, rowSel('Brush teeth'));
  assert((await menuItems(O.p)).includes('Show in my Household tab'), 'I5 its menu offers to show it again');
  await O.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
  await O.p.locator('.hh-hidden-btn').click(); await O.p.waitForTimeout(300); // stop showing
  // Second device of O.
  const O2 = await openApp(browser, { profiles: [['px', 'Second', data()]] });
  await H(O2.p, `await S.signIn({ username: 'hhowner', password: '${PW}' }); await S.syncNow(); await S.ensureKeyPair(); await S.syncNow(); await S.syncNow();`);
  await syncAll(O.p, O2.p);
  assert(await waitFor(async () => { await syncNow(O2.p); const pr = await H(O2.p, `return H.tabPrefs();`); return pr.hidden?.length === 1; }, 20000), 'K1 the hidden list reaches the other device of the same account');
  await go(O2.p, '#today');
  assert(await waitFor(async () => (await O2.p.locator('.hh-switch').count()) === 1), 'K2 the other device shows the switch');
  assert((await O2.p.locator('.hh-switch button[aria-selected="true"]').innerText()) === 'Mine', 'K3 the last tab is per device (this one starts on Mine)');
  await showTab(O2.p, 'Household');
  assert(await waitFor(async () => (await O2.p.locator('li.hh-row').count()) > 0 && (await row(O2.p, 'Brush teeth').count()) === 0 && (await row(O2.p, 'Late chore').count()) === 1), 'K4 the same items are hidden there');
  // Latest edit wins: O2 clears the list.
  await H(O2.p, `H.setTabPref('hidden', null);`);
  await syncAll(O2.p, O.p);
  assert(await waitFor(async () => { await syncNow(O.p); return (await H(O.p, `return H.tabPrefs();`)).hidden === null; }, 20000), 'K5 latest edit wins: the newer "hidden" record replaces the older one');
  const recs = await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1 AND private = 1').bind(oid).first();
  assert(recs.n >= 1, 'K6 the choices are account-private records (never readable by owners): ' + recs.n);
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
