const __ROOT = require('path').resolve(__dirname, '..');
// Households stage 4a: other people's household items on the one Today list (js/householdTab.js; docs/sync/households-today.md).
// Real Worker in Miniflare (port 8840). Owner O (two devices), members M and P. Covers: no Mine | Household switch any more,
// other people's household items mixed into the owner's Schedule and Anytime (#169: family tasks and habits only; avatars, who
// it is for, status done / not yet / past due, time order then anytime, the Family tag), your own family items stay ordinary
// rows, swipe and press-and-hold actions (check off / un-check under the family rules, Edit), and a second device.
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
const showTab = async (p) => { await p.waitForTimeout(400); }; // one Today list since the tabs went
const row = (p, title) => p.locator('li.hh-row', { hasText: title });
const rowSel = (title) => `li.family-row[data-title="${title}"] .task-main`; // other people's rows and your own (one Today list)
const statusOf = (p, title) => row(p, title).first().getAttribute('data-status');
const ownRow = (p, title) => p.locator('li.family-row:not(.hh-row)', { hasText: title });
const openDone = async (p) => { if ((await p.evaluate(() => document.querySelector('#done-toggle')?.getAttribute('aria-expanded'))) === 'false') await p.locator('#done-toggle').click(); };
const inDone = (p, title) => p.evaluate((t) => [...document.querySelectorAll('#done-list li.family-row')].some((li) => li.dataset.title === t), title);
const inList = (p, title) => p.evaluate((t) => [...document.querySelectorAll('li.family-row')].some((li) => li.dataset.title === t && !li.closest('#done-list')), title);
const doneOf = (p, title) => H(p, `const d = F.dayEntries('${TODAY}'); return d.mine.concat(d.group).find((e) => e.item.title === a)?.done;`, title);

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8840, host: '127.0.0.1',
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
    await H(X.p, `await S.createAccount({ username: '${u}', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['${pid}']); await S.syncNow(); await S.syncNow();`);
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

  // ===== One list, no switch =====
  assert(await waitFor(async () => (await row(O.p, 'Take out trash').count()) === 1), 'A1 another person\'s household item is on the owner\'s Today');
  assert(await O.p.locator('.hh-switch, [role="tab"]').count() === 0 && await M.p.locator('.hh-switch, [role="tab"]').count() === 0, 'A2 no Mine | Household switch');
  assert(await O.p.locator('.family-section, .anyone-section').count() === 0 && /Owner chore/.test(await text(O.p)), 'A3 the owner\'s own items are on the same list');
  assert(await ownRow(O.p, 'Brush teeth').count() === 1 && await row(O.p, 'Brush teeth').count() === 0, 'A4 a family item assigned to the viewer is an ordinary row');
  assert(await row(O.p, 'Take out trash').first().evaluate((el) => el.classList.contains('hh-other')), 'A4b other people\'s rows are marked to sit lighter');
  const solo = await openApp(browser, { profiles: [['ps', 'Solo', data({ tasks: [task('s1', 'Solo chore')] })]] });
  assert(await solo.p.locator('.hh-switch, li.hh-row').count() === 0, 'A5 nothing household-only without a household');
  await solo.ctx.close();

  // ===== Counts and late labels are the same for everyone (3.48.0) =====
  assert(await waitFor(async () => /^Late · (00:01|12:01)/.test(await ownRow(M.p, 'Late chore').locator('.late-label').textContent({ timeout: 500 }))), 'A6 the person whose chore it is sees it is late too');
  const nums = (p) => p.evaluate(() => ({ any: document.querySelector('.any-list')?.previousElementSibling?.querySelector('.muted.small')?.textContent, rows: document.querySelectorAll('.any-list > li').length, day: document.querySelector('.ws-day.is-today')?.getAttribute('aria-label').match(/(\d+) of (\d+) done/)?.slice(1).join('/') }));
  const nO = await nums(O.p), nM = await nums(M.p);
  assert(nO.any === `0/${nO.rows}` && nO.rows === 4, 'A7 the Anytime count covers every row in the list: ' + JSON.stringify(nO));
  assert(nO.day === '0/3', 'A8 the day bar counts your household items, not other people’s: ' + nO.day);
  assert(nM.day === '1/10', 'A9 the member’s day bar too: ' + nM.day);

  // ===== The owner's combined schedule (household items only, #169) =====
  await showTab(O.p, 'Household');
  assert(await waitFor(async () => (await O.p.locator('li.hh-row').count()) >= 3), 'B1 other people\'s household items are listed');
  const titles = await O.p.locator('li.hh-row .task-title').allInnerTexts();
  for (const t of ['Take out trash', 'Feed the dog', 'Late chore']) assert(titles.includes(t), 'B2 row: ' + t);
  assert(titles.length === 3 && !titles.some((t) => ['Owner chore', 'Owner run', 'Late task', 'Evening task', 'Sweep', 'Done early', 'Max read', 'Pat chore'].includes(t)), 'B2b household items only, no personal items: ' + titles.join('|'));
  assert(await O.p.locator('li.hh-row .hh-who .avatar, li.hh-row .hh-who > *').count() >= 3, 'B3 every row has an avatar');
  assert(/Max/.test(await row(O.p, 'Late chore').first().textContent()) && /Max/.test(await row(O.p, 'Feed the dog').first().textContent()), 'B4 rows show who it is for');
  assert((await statusOf(O.p, 'Late chore')) === 'late' && /Late · (00:01|12:01)/.test(await row(O.p, 'Late chore').first().textContent()), 'C1 a timed item whose time has passed today is "Late"');
  assert((await statusOf(O.p, 'Take out trash')) === 'pending', 'C2 a later timed item is pending (2.1.0: no status pill, an unchecked round button)');
  const order = await O.p.locator('ol.timeline li.hh-row .task-title').allInnerTexts();
  assert(order.indexOf('Late chore') >= 0 && order.indexOf('Late chore') < order.indexOf('Take out trash'), 'C4 the Schedule is in time order: ' + order.join(' > '));
  const any = await O.p.locator('ul.any-list li.hh-row .task-title').allInnerTexts();
  assert(any.includes('Feed the dog') && !any.includes('Late chore') && /Brush teeth/.test(await text(O.p, 'ul.any-list')), 'C6 untimed items are under Anytime');
  {
    // Household Anytime rows move with the rest; the order is this person's own (settings.hhAnyOrder).
    const anyTitles = () => O.p.locator('ul.any-list > li .task-title').allInnerTexts();
    const before = await anyTitles();
    assert(before.length > 1 && await O.p.locator('ul.any-list li.hh-row .drag-handle').count() === (await O.p.locator('ul.any-list li.hh-row').count()), 'C6b every household Anytime row has a drag handle: ' + before.join('|'));
    await O.p.locator('ul.any-list > li').last().locator('.drag-handle').focus();
    await O.p.keyboard.press('ArrowUp');
    assert(await waitFor(async () => { const a = await anyTitles(); return a[a.length - 2] === before[before.length - 1]; }), 'C6c a household row moves up with the arrow key: ' + (await anyTitles()).join('|'));
    const saved = await O.p.evaluate(async () => (await import('./js/store.js')).getState().settings.hhAnyOrder || null);
    assert(saved && Object.keys(saved).length >= 1, 'C6d the order is saved for this person: ' + JSON.stringify(saved));
    await O.p.reload(); await O.p.waitForTimeout(600);
    await showTab(O.p, 'Household');
    assert(await waitFor(async () => { const a = await anyTitles(); return a[a.length - 2] === before[before.length - 1]; }), 'C6e the moved order stays after a reload');
    // A sheet that opens after the reload can hold the focus, so send the key to the handle itself.
    await O.p.evaluate(() => { const r = [...document.querySelectorAll('ul.any-list > li')]; r[r.length - 2].querySelector('.drag-handle').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); });
    assert(await waitFor(async () => (await anyTitles()).join('|') === before.join('|')), 'C6f moving it back restores the first order');
  }
  assert(await O.p.locator('#hh-missed-toggle').count() === 0, 'C7 no "Missed" section (family items are never marked missed)');
  const fam = row(O.p, 'Take out trash').first();
  assert(await fam.locator('.type-bar.bar-family').count() === 0 && /Max/.test(await fam.textContent()) && (await statusOf(O.p, 'Take out trash')) === 'pending', 'D1 an Only item shows the person it is for and its status, no Family tag (2.1 #172 item 9)');
  assert(await row(O.p, 'Feed the dog').first().locator('.type-bar.bar-family').count() === 1, 'D1b an Anyone item has the Family bar');
  assert(await ownRow(O.p, 'Brush teeth').first().locator('.done-avatars').count() === 0, 'D2 an Everyone item nobody has done shows no done-avatars yet');
  assert(!/Watch(?!ing)|Nudge/.test(await text(O.p)), 'D3 Watch and Nudge live in the menu, not on the rows (stage 4b; t103): ' + ((await text(O.p)).match(/.{0,40}(Watch|Nudge).{0,40}/) || [''])[0]);

  // ===== A member sees the family items assigned to them as ordinary rows =====
  for (const t of ['Brush teeth', 'Feed the dog', 'Late chore', 'Take out trash']) assert(await waitFor(async () => (await ownRow(M.p, t).count()) === 1), 'E1 the member has their family item on Today: ' + t);
  assert(await M.p.locator('li.hh-row').count() === 0, 'E2 …and no other people\'s rows (none are household items)');
  assert(!/Owner chore|Pat chore/.test(await text(M.p)), 'E3 other people\'s personal items never show to a member');

  // ===== Swipe and press-and-hold (owner) =====
  await hold(O.p, rowSel('Late chore'));
  const oi = await menuItems(O.p);
  assert(oi.join('|') === ['Check off', 'View details', 'Hand off…', 'Edit'].join('|'), 'F1 press-and-hold on a family item for another person: ' + oi.join('|'));
  await O.p.locator('.sheet-root.open .menu-item', { hasText: 'Hand off…' }).click();
  assert(await waitFor(async () => /Max’s part/.test(await O.p.evaluate(() => document.querySelector('.sheet-root.open .handoff')?.textContent || ''))), 'F1b Hand off there opens the sheet for that person’s part');
  await O.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
  await swipe(O.p, rowSel('Late chore'), -100);
  const under = await O.p.locator('li.hh-row[data-title="Late chore"] .swipe-under.side-left .sw-btn').allInnerTexts();
  assert(under.some((x) => /Check off/.test(x)), 'F2 a partial swipe left reveals Check off: ' + under.join('|'));
  await O.p.locator('li.hh-row[data-title="Late chore"] .swipe-under.side-left .sw-btn', { hasText: 'Check off' }).click();
  await O.p.waitForTimeout(500);
  assert((await statusOf(O.p, 'Late chore')) === 'done', 'F3 checking off an Only item for the person marks it done');
  await syncAll(O.p, M.p);
  await go(M.p, '#today');
  assert(await waitFor(async () => (await H(M.p, `return F.dayEntries('${TODAY}').mine.find((e) => e.item.title === 'Late chore')?.done;`)) === true), 'F4 the owner\'s check-off reaches the member');
  await openDone(O.p); // a checked-off item sits in Done
  await swipe(O.p, rowSel('Late chore'), -300); // full swipe = the outer action again: un-check
  assert(await waitFor(async () => (await statusOf(O.p, 'Late chore')) === 'late'), 'F6 a full swipe un-checks it (back to Late)');
  // Family items: Only (by an owner), Everyone (own part only), Anyone.
  // The list can redraw (a sync) between the swipe and the tap: swipe again until the tap lands.
  let tapped = false;
  for (let i = 0; i < 5 && !tapped; i++) {
    await swipe(O.p, rowSel('Take out trash'), -100);
    tapped = await O.p.locator('li.hh-row[data-title="Take out trash"] .swipe-under.side-left .sw-btn', { hasText: 'Check off' }).click({ timeout: 2000 }).then(() => true, () => false);
  }
  assert(await waitFor(async () => (await statusOf(O.p, 'Take out trash')) === 'done'), 'G1 an owner can check off an Only item for the person');
  await syncAll(O.p, M.p);
  await go(M.p, '#today');
  assert(await waitFor(async () => (await doneOf(M.p, 'Take out trash')) === true), 'G2 the member sees it done');
  assert(await ownRow(O.p, 'Brush teeth').first().locator('.habit-check:not([disabled])').count() === 1, 'G3 an Everyone item the owner is assigned to can be checked off by the owner');
  await ownRow(M.p, 'Brush teeth').first().locator('.habit-check').click();
  await syncAll(M.p, O.p); await go(O.p, '#today');
  assert(await waitFor(async () => (await ownRow(O.p, 'Brush teeth').first().locator('.done-avatars').count()) === 1), 'G4 an Everyone item shows who has done it');
  assert((await doneOf(O.p, 'Brush teeth')) === false, 'G5 and stays not done until everyone has');
  const feed = await H(P.p, `return F.dayEntries('${TODAY}').mine.map((e) => e.item.title);`);
  assert(feed.includes('Feed the dog'), 'G6 (setup) P has the Anyone item');
  await ownRow(M.p, 'Feed the dog').first().locator('.habit-check').click();
  await syncAll(M.p, O.p, P.p); await go(O.p, '#today');
  assert(await waitFor(async () => (await statusOf(O.p, 'Feed the dog')) === 'done'), 'G7 an Anyone item done by one person is done for the household');
  // Undo (2.9.3): a member undoes only their own check-off; owners anyone's.
  const ent = (p, t) => H(p, `const e = F.dayEntries('${TODAY}').mine.concat(F.dayEntries('${TODAY}').group).find((x) => x.item.title === a); return e ? { can: F.canUntick(e), done: e.done } : null;`, t);
  assert(await waitFor(async () => (await ent(P.p, 'Feed the dog'))?.done === true), 'G8 (setup) P sees it done');
  assert((await ent(P.p, 'Feed the dog')).can === false && (await ent(M.p, 'Feed the dog')).can === true && (await ent(O.p, 'Feed the dog')).can === true, 'G8 only the member who checked it off, or an owner, can undo it');
  assert((await H(P.p, `const e = F.dayEntries('${TODAY}').mine.find((x) => x.item.title === 'Feed the dog'); return await F.setCount(e, 0);`)) === false && (await ent(P.p, 'Feed the dog')).done === true, 'G9 another member\'s undo is refused');
  assert((await ent(M.p, 'Take out trash')).can === false, 'G10 a member can\'t undo what an owner checked off for them');
  // Checked-off household items go to Done like your own (user, 2026-12-14).
  await go(O.p, '#today'); await go(M.p, '#today');
  assert(await waitFor(async () => (await inDone(O.p, 'Feed the dog')) && !(await inList(O.p, 'Feed the dog'))), 'G11 another person\'s checked-off item moves to Done on the owner\'s Today');
  assert(await waitFor(async () => (await inDone(M.p, 'Take out trash')) && (await inDone(M.p, 'Feed the dog')) && (await inDone(M.p, 'Brush teeth'))), 'G12 your own checked-off household items move to Done (an Everyone item once your part is done)');
  assert((await inList(O.p, 'Brush teeth')) && !(await inDone(O.p, 'Brush teeth')), 'G13 an Everyone item stays on the list until your own part is done');
  const dn = await O.p.evaluate(() => ({ shown: Number(document.querySelector('#done-toggle .muted')?.textContent.match(/\d+/)?.[0]), rows: document.querySelectorAll('#done-list > li').length }));
  assert(dn.rows >= 2 && dn.shown === dn.rows, 'G13b the Done count includes them: ' + JSON.stringify(dn));
  await openDone(O.p);
  await O.p.locator('#done-list li.hh-row[data-title="Feed the dog"] .habit-check').click();
  assert(await waitFor(async () => (await inList(O.p, 'Feed the dog')) && !(await inDone(O.p, 'Feed the dog'))), 'G14 un-checking it in Done (an owner) puts it back on the list');
  await O.p.locator('li.hh-row[data-title="Feed the dog"] .habit-check').click();
  assert(await waitFor(async () => inDone(O.p, 'Feed the dog')), 'G15 checking it off again sends it back to Done');

  // ===== Edit =====
  await hold(O.p, rowSel('Take out trash'));
  await O.p.locator('.sheet-root.open .menu-item', { hasText: 'Edit' }).click();
  await O.p.waitForSelector('.sheet-root.open .form', { timeout: 8000 });
  assert(await waitFor(async () => !!(await O.p.evaluate(() => document.querySelector('.sheet-root.open input[placeholder^="What do you need"]')?.value === 'Take out trash'))), 'H1 Edit opens the task form of the household item');
  await O.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());

  // ===== Hiding was removed (#171.11); a second device of O =====
  await go(O.p, '#today');
  assert(await row(O.p, 'Late chore').count() === 1 && await O.p.locator('.hh-hidden-btn, .hh-tools').count() === 0, 'I2 every item shows, no "Show hidden items"');
  await hold(O.p, rowSel('Late chore'));
  assert(!(await menuItems(O.p)).some((x) => /Hide|hidden/i.test(x)), 'I3 the menu has no Hide / Show hidden entries: ' + (await menuItems(O.p)).join('|'));
  await O.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
  // Second device of O.
  const O2 = await openApp(browser, { profiles: [['px', 'Second', data()]] });
  await H(O2.p, `await S.signIn({ username: 'hhowner', password: '${PW}' }); await S.syncNow(); await S.syncNow(); await S.syncNow();`);
  await syncAll(O.p, O2.p);
  await go(O2.p, '#today');
  assert(await waitFor(async () => (await O2.p.locator('li.hh-row').count()) > 0 && (await ownRow(O2.p, 'Brush teeth').count()) === 1 && (await row(O2.p, 'Late chore').count()) === 1), 'K4 the same items show on the other device');
  const recs = await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1 AND private = 1').bind(oid).first();
  assert(recs.n >= 1, 'K6 the choices are account-private records (never readable by owners): ' + recs.n);
  const sv = await H(O.p, `return T.SCHEMA_VERSION;`);
  assert(sv === 31, 'K7 schema 31');
  // A device that was left on the old Household tab just shows the one list.
  await O.p.evaluate(() => localStorage.setItem('dailyTracker:todayTab', 'household'));
  await O.p.reload(); await O.p.waitForTimeout(1200);
  assert(await waitFor(async () => (await O.p.locator('li.hh-row').count()) > 0 && /Owner chore/.test(await text(O.p)) && (await O.p.locator('.hh-switch').count()) === 0), 'L1 an old saved tab is ignored: one list');

  // ===== Carry-over (3.33.0): yesterday's open household repeat stays on Today until the next one is due =====
  {
    const y = new Date(); y.setDate(y.getDate() - 1);
    const YK = keyOf(y);
    await H(O.p, `await F.saveItem({ kind: 'task', data: { title: 'Carry chore', date: '${YK}', recur: { type: 'weekly', days: [${y.getDay()}], interval: 2 } }, who: ['${mid}'] });`);
    await syncAll(O.p, M.p, O.p);
    await go(O.p, '#today'); await go(M.p, '#today');
    const card = (p) => p.locator('.overdue-card li.family-row', { hasText: 'Carry chore' });
    assert(await waitFor(async () => (await card(O.p).count()) === 1) && (await card(O.p).getAttribute('data-status')) === 'late' && (await card(O.p).locator('.late-label').count()) === 0, 'R1 the owner sees Max’s open chore from yesterday in From earlier, with no second label');
    assert(await waitFor(async () => (await card(M.p).count()) === 1), 'R2 Max has it in From earlier too');
    assert(/\w{3} \d{1,2}/.test(await card(M.p).textContent()), 'R3 it shows the day it was due');
    await card(M.p).locator('.check').click(); await M.p.locator('.when-pick', { hasText: 'Yesterday' }).click(); await M.p.waitForTimeout(600);
    assert(await waitFor(async () => (await H(M.p, `return F.dayEntries(a).mine.find((e) => e.item.title === 'Carry chore')?.done;`, YK)) === true), 'R4 checking it off counts for yesterday');
    assert(await waitFor(async () => (await card(M.p).count()) === 0), 'R5 and it leaves From earlier');
    // A one-time task stays until it's done.
    const d3 = new Date(); d3.setDate(d3.getDate() - 3);
    await H(O.p, `await F.saveItem({ kind: 'task', data: { title: 'Once chore', date: '${keyOf(d3)}', recur: { type: 'none' } }, who: ['${mid}'] });`);
    await syncAll(O.p, M.p, O.p); await go(O.p, '#today'); await go(M.p, '#today');
    const once = (p) => p.locator('.overdue-card li.family-row', { hasText: 'Once chore' });
    assert(await waitFor(async () => (await once(M.p).count()) === 1 && (await once(O.p).count()) === 1), 'R6 a one-time chore from three days ago is still on Max’s Today, and on the owner’s');
    await once(M.p).locator('.check').click(); await M.p.locator('.when-pick', { hasText: 'Yesterday' }).click();
    assert(await waitFor(async () => (await once(M.p).count()) === 0), 'R7 checked off, it leaves');
    await syncAll(M.p, O.p); assert(await waitFor(async () => (await once(O.p).count()) === 0), 'R8 on the owner’s phone, too');
  }

  // ===== "Everything done" waits for your household items, and one of them can set it off =====
  {
    await H(O.p, `await F.saveItem({ kind: 'task', data: { title: 'Last chore', date: '${TODAY}', recur: { type: 'none' } }, who: ['${pid_}'] });`);
    await syncAll(O.p, P.p); await go(P.p, '#today');
    assert(await waitFor(async () => (await ownRow(P.p, 'Last chore').count()) === 1), 'S1 (setup) Pat has one chore and one task left');
    const party = () => P.p.locator('.takeover').count();
    await P.p.locator('li.task[data-id="p1"] .check').click(); await P.p.waitForTimeout(600);
    assert((await party()) === 0, 'S2 finishing your own list is not "Everything done" while a chore of yours is open');
    await ownRow(P.p, 'Last chore').locator('.check').click();
    assert(await waitFor(async () => (await party()) === 1 && /Everything done/.test(await P.p.locator('.takeover').textContent()), 4000), 'S3 checking off that last chore is');
  }

  // ===== A half-typed household task keeps who it is for (js/drafts.js) =====
  {
    const openNew = async () => { await O.p.evaluate(async (d) => { (await import('./js/forms.js')).openTaskForm(null, { date: d }); }, TODAY); await O.p.waitForTimeout(400); };
    await openNew();
    await O.p.locator('.sheet-root.open input[placeholder^="What do you need"]').fill('Half chore');
    await require('./assignPick.js').setWho(O.p, [mid], oid);
    await O.p.waitForTimeout(200);
    await O.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets()); await O.p.waitForTimeout(400);
    await openNew();
    assert(await O.p.locator('.sheet-root.open .draft-bar').count() === 1 && /Only Max/.test(await O.p.locator('.sheet-root.open .assign-summary').textContent()), 'U1 it comes back assigned to Max');
    await O.p.locator('.sheet-root.open .sheet-foot .btn.primary').click();
    assert(await waitFor(async () => (await H(O.p, `return F.dayEntries('${TODAY}').group.some((e) => e.item.title === 'Half chore' && e.who.length === 1 && e.who[0] === '${mid}');`)) === true), 'U2 and is added for Max');
    assert(await waitFor(async () => (await O.p.evaluate(() => localStorage.getItem('dailyTracker:drafts'))) === null), 'U3 its draft is gone');
  }

  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
