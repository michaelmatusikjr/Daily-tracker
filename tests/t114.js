const __ROOT = require('path').resolve(__dirname, '..');
// 2.1 (#172 items 1-7, 9): the assignment rework. Real Worker in Miniflare (port 8851). Owner O, members M, P, Q. Covers: the Assign to
// form states (Everyone separately | Anyone can complete, Take turns + turn order with keyboard reordering, Let others check it off
// with "Everyone else in the household" or picked people), `also` on items-space items (validation, `open: true` → `also: 'all'`,
// re-save keeps it), one person + helpers = Family, helper can check off / non-helper member can't (and doesn't see it), the turn
// person vs "Anyone can do" grouping, Everyone separately and Only look like ordinary tasks, the Family bar (class, label, contrast
// in light and dark), owners still check off an Only task from the Household tab. I: #172 item 17, sync before editing on open
// (two devices of one account: held ticks / forms after a stale resume, offline and failed sync, the form's field diff). J: #172 item 18,
// notifications name the item and the person, the worker keeps its household keys, and a tap (also an unreadable one's) opens the item.
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8851';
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
/** Run the REAL sw.js push handler in the page (its indexedDB is the page's: it reads the keys the app published). → shown notifications. */
const SW_SRC = fs.readFileSync(__ROOT + '/sw.js', 'utf8');
const swPush = (p, payload) => p.evaluate(async ([src, payload]) => {
  const listeners = {}; const shown = [];
  const self = { location: new URL('./sw.js', location.href), registration: { scope: location.origin + '/', showNotification: async (title, opts) => { shown.push({ title, body: opts.body, tag: opts.tag, url: opts.data.url }); } }, clients: { matchAll: async () => [], openWindow: async () => {}, claim: async () => {} }, addEventListener: (t, fn) => { listeners[t] = fn; }, skipWaiting() {} };
  new Function('self', 'caches', 'fetch', 'Request', 'Response', src)(self, {}, () => {}, class {}, class {});
  let pr; listeners.push({ data: { json: () => payload, text: () => JSON.stringify(payload) }, waitUntil: (x) => { pr = x; } }); await pr;
  return shown;
}, [SW_SRC, payload]);
const sel = (p, s) => p.locator('.sheet-root.open ' + s);
const lum = (rgb) => { const c = rgb.match(/\d+/g).slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8851, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  const syncAll = async (...pages) => { for (let i = 0; i < 3; i++) for (const p of pages) await syncNow(p); };

  // ===== Setup: O owns a household with members M, P and Q =====
  const O = await openApp(browser, { profiles: [['po', 'Olive', data()]] });
  const M = await openApp(browser, { profiles: [['pm', 'Max', data()]] });
  const P = await openApp(browser, { profiles: [['pp', 'Pat', data()]] });
  const Q = await openApp(browser, { profiles: [['pq', 'Quinn', data()]] });
  for (const [X, u, pid] of [[O, 'hhowner', 'po'], [M, 'hhmax', 'pm'], [P, 'hhpat', 'pp'], [Q, 'hhquinn', 'pq']]) {
    await H(X.p, `await S.createAccount({ username: '${u}', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['${pid}']); await S.syncNow(); await S.ensureKeyPair(); await S.syncNow();`);
  }
  const oid = (await syncSt(O.p)).accountId, mid = (await syncSt(M.p)).accountId, pid_ = (await syncSt(P.p)).accountId, qid = (await syncSt(Q.p)).accountId;
  await H(O.p, `return H.createHousehold({ name: 'Smiths' });`);
  await syncAll(O.p);
  for (const [X, nm] of [[M, 'Max'], [P, 'Pat'], [Q, 'Quinn']]) {
    const inv = await H(O.p, `return H.makeInvite({ name: '${nm}', role: 'member' });`);
    await H(X.p, `return H.acceptInvite(a);`, inv.link);
    await syncAll(O.p);
    await H(O.p, `return H.refresh();`);
    await H(O.p, `return H.confirmJoin(a);`, inv.id);
    await syncAll(X.p, O.p, X.p);
  }
  const ALL = [O.p, M.p, P.p, Q.p];
  await syncAll(...ALL, O.p);
  await syncAll(...ALL, O.p);
  const ppl = await H(O.p, `return F.model() ? F.model().people.size : 0;`);
  assert(ppl === 4, 'setup: four people in the household: ' + ppl);

  // ===== A. The form =====
  await go(O.p, '#today');
  await O.p.evaluate(async () => { (await import('./js/forms.js')).openTaskForm(null); });
  await O.p.waitForSelector('.sheet-root.open .assign-field');
  await sel(O.p, 'input[placeholder^="What do you need"]').fill('Water the plants');
  assert(await sel(O.p, '.assign-mode').isHidden() && /Just you/.test(await text(O.p, '.sheet-root.open .assign-field')), 'A1 just me: no Who completes it, "Just you" hint');
  assert(await sel(O.p, '#assign-help').isVisible() && (await sel(O.p, '#assign-help').getAttribute('aria-checked')) === 'false', 'A2 "Let others check it off" is offered (off) for one person');
  await O.p.click(`.sheet-root.open .assign-row[data-aid="${mid}"]`);
  await O.p.click(`.sheet-root.open .assign-row[data-aid="${oid}"]`);
  assert(/Only that person/.test(await text(O.p, '.sheet-root.open .assign-field')), 'A3 one other person: the Only hint');
  await sel(O.p, '#assign-help').click();
  assert(await sel(O.p, '#assign-help-all').isChecked() && /Makes it a Family task/.test(await text(O.p, '.sheet-root.open .assign-field')), 'A4 switching it on: "Everyone else in the household" is ticked and the hint says Family');
  const helpRows = await O.p.evaluate(() => [...document.querySelectorAll('.sheet-root.open .assign-help-row')].map((r) => r.dataset.aid));
  assert(helpRows.length === 3 && !helpRows.includes(mid), 'A5 the picker lists only the people not assigned: ' + JSON.stringify(helpRows));
  assert(await sel(O.p, `.assign-help-row[data-aid="${pid_}"] input`).isDisabled(), 'A6 with Everyone else ticked, single people are ticked and disabled');
  await sel(O.p, '#assign-help-all').uncheck();
  await sel(O.p, `.assign-help-row[data-aid="${pid_}"] input`).check();
  await clickDlg(O.p, 'Add task');
  await syncAll(O.p, M.p, P.p, Q.p);
  const water = await H(O.p, `const m = F.model(); return [...m.items.values()].find((x) => x.fields.title === 'Water the plants')?.id;`);
  const wItem = await H(M.p, `const e = F.itemById(a); return e && { mode: e.mode, who: e.who, also: e.also, loc: e.loc };`, water);
  assert(wItem && wItem.mode === 'anyone' && wItem.loc === 'items' && JSON.stringify(wItem.who) === JSON.stringify([mid]) && JSON.stringify(wItem.also) === JSON.stringify([pid_]), 'A7 one person + a helper = items space, Anyone, who [M], also [P]: ' + JSON.stringify(wItem));

  await O.p.evaluate(async () => { (await import('./js/forms.js')).openTaskForm(null); });
  await O.p.waitForSelector('.sheet-root.open .assign-field');
  await sel(O.p, 'input[placeholder^="What do you need"]').fill('Feed the dogs');
  await O.p.click(`.sheet-root.open .assign-row[data-aid="${mid}"]`);
  await O.p.click(`.sheet-root.open .assign-row[data-aid="${pid_}"]`);
  await O.p.click(`.sheet-root.open .assign-row[data-aid="${oid}"]`);
  const segs = await O.p.evaluate(() => [...document.querySelectorAll('.sheet-root.open .assign-mode button')].map((b) => b.textContent + ':' + b.getAttribute('aria-checked')));
  assert(JSON.stringify(segs) === JSON.stringify(['Everyone separately:true', 'Anyone can complete:false']), 'A8 2+ people: Everyone separately | Anyone can complete (default Everyone separately): ' + JSON.stringify(segs));
  assert(await sel(O.p, '.assign-help').isHidden(), 'A9 no "Let others check it off" for Everyone separately');
  await sel(O.p, '.assign-mode button:has-text("Anyone can complete")').click();
  assert(await sel(O.p, '.assign-help').isVisible() && await sel(O.p, '.assign-turns').isHidden(), 'A10 Anyone can complete: helpers offered; no Take turns for a one-off task');
  await sel(O.p, 'select:has(option[value="daily"])').selectOption('daily');
  await O.p.waitForTimeout(150);
  assert(await sel(O.p, '#assign-turns').isVisible(), 'A11 a repeating task offers Take turns under Anyone can complete');
  await sel(O.p, '#assign-turns').click();
  const order0 = await O.p.evaluate(() => [...document.querySelectorAll('.sheet-root.open .assign-order-card')].map((c) => c.dataset.aid));
  const nums = await O.p.evaluate(() => [...document.querySelectorAll('.sheet-root.open .assign-order-n')].map((c) => c.textContent));
  assert(order0.length === 2 && JSON.stringify(nums) === '["1","2"]' && await sel(O.p, '.assign-order-card .drag-handle').count() === 2, 'A12 the turn order: numbers 1..2 and a card with a handle per person: ' + JSON.stringify(order0));
  await sel(O.p, `[data-fk="turn-${order0[0]}"]`).focus();
  await O.p.keyboard.press('ArrowDown');
  await O.p.waitForTimeout(150);
  const order1 = await O.p.evaluate(() => [...document.querySelectorAll('.sheet-root.open .assign-order-card')].map((c) => c.dataset.aid));
  assert(order1[0] === order0[1] && order1[1] === order0[0], 'A13 the arrow keys on the handle move a person (keyboard alternative to dragging)');
  assert(await O.p.evaluate(() => document.activeElement?.classList.contains('drag-handle')), 'A14 focus stays on the moved handle');
  await clickDlg(O.p, 'Add task');
  await syncAll(O.p, M.p, P.p, Q.p);
  const dogs = await H(O.p, `const m = F.model(); return [...m.items.values()].find((x) => x.fields.title === 'Feed the dogs')?.id;`);
  const dItem = await H(O.p, `const e = F.itemById(a); return e && { mode: e.mode, who: e.who, also: e.also };`, dogs);
  assert(dItem && dItem.mode === 'rotate' && JSON.stringify(dItem.who) === JSON.stringify(order1) && !dItem.also, 'A15 saved as Take turns in the chosen order: ' + JSON.stringify(dItem));
  await O.p.evaluate(async () => { (await import('./js/forms.js')).openHabitForm(null); });
  await O.p.waitForSelector('.sheet-root.open .assign-field');
  await O.p.click(`.sheet-root.open .assign-row[data-aid="${mid}"]`);
  await sel(O.p, '.assign-mode button:has-text("Anyone can complete")').click();
  assert(await sel(O.p, '.assign-turns').isHidden(), 'A16 habits have no Take turns');
  await O.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());

  // ===== B. The `also` field: validation, conversion of `open`, re-save =====
  const v0 = { kind: 'task', mode: 'anyone', who: [mid], id: 'x1', title: 'T', date: TODAY, recur: { type: 'none' } };
  const norm = await H(O.p, `const v = a; return [H.famNorm('item/x1', { ...v, open: true }, 23).v, H.famNorm('item/x1', { ...v, also: 5 }, 24), H.famNorm('item/x1', { ...v, also: ['bad id'] }, 24), H.famNorm('item/x1', { ...v, also: 'all' }, 24).v, H.famNorm('item/x1', { ...v, mode: 'everyone', who: [a.who[0], '${pid_}'], also: 'all' }, 24).v, H.famNorm('item/x1', { ...v, also: ['${pid_}', '${pid_}'] }, 24).v];`, v0);
  assert(norm[0].also === 'all' && !('open' in norm[0]), 'B1 an older item with open: true reads as also: "all" (and drops `open`): ' + JSON.stringify(norm[0]));
  assert(norm[1].ok && !('also' in norm[1].v) && norm[2].ok && !('also' in norm[2].v), 'B2 a bad `also` drops the field, never the item');
  assert(norm[3].also === 'all' && !('also' in norm[4]) && JSON.stringify(norm[5].also) === JSON.stringify([pid_]), 'B3 "all" kept; never on Everyone separately; a list is de-duplicated');
  // An older client's record (sv 23, `open: true`) written straight into the items space, then read by everyone.
  await H(O.p, `return H.famWrite([{ space: 'items', k: 'item/oldopen1', v: { kind: 'task', mode: 'anyone', who: ['${mid}', '${oid}'], open: true, id: 'oldopen1', title: 'Old open', notes: '', date: '${TODAY}', time: null, recur: { type: 'none', days: [], interval: 2 }, createdAt: 1, order: 0 } }]);`);
  await syncAll(O.p, M.p, P.p, Q.p);
  const conv = await H(Q.p, `const e = F.itemById('oldopen1'); return e && e.also;`);
  assert(conv === 'all', 'B4 an item written with open: true converts to also "all" on another device: ' + JSON.stringify(conv));
  await H(O.p, `const e = F.itemById('oldopen1'); return F.saveItem({ entry: e, kind: 'task', data: { ...e.item, title: 'Old open 2' }, who: e.who, mode: e.mode, also: e.also });`);
  await syncAll(O.p, Q.p);
  const resaved = await H(Q.p, `const e = F.itemById('oldopen1'); return e && { also: e.also, title: e.item.title };`);
  assert(resaved && resaved.also === 'all' && resaved.title === 'Old open 2', 'B5 re-saving keeps also "all": ' + JSON.stringify(resaved));

  // ===== C. Helpers: P can check off "Water the plants", Q can't (and doesn't see it) =====
  const ent = async (X, id) => H(X.p, `const d = F.dayEntries('${TODAY}'); const e = d.mine.concat(d.group).find((x) => x.id === a); return e ? { mine: e.mine, canDo: !!e.canDo, can: F.canTick(e) } : null;`, id);
  const wm = await ent(M, water), wp = await ent(P, water), wq = await ent(Q, water);
  assert(wm && wm.mine && wm.can, 'C1 the assignee has it in their own list and can tick it');
  assert(wp && !wp.mine && wp.canDo && wp.can, 'C2 the helper has it under Anyone can do and can tick it: ' + JSON.stringify(wp));
  assert(wq === null, 'C3 a member who is neither assigned nor a helper doesn\'t see it: ' + JSON.stringify(wq));
  const qTick = await H(Q.p, `const it = F.itemById(a); return F.canTick({ ...it, mine: false, date: '${TODAY}', n: 0, target: 1 });`, water);
  assert(qTick === false, 'C4 that member can\'t check it off');
  await go(P.p, '#today');
  assert(await waitFor(async () => /Water the plants/.test(await text(P.p, '.anyone-section'))), 'C5 P sees it in the Anyone can do group on Mine');
  await P.p.locator('.anyone-section li', { hasText: 'Water the plants' }).locator('.habit-check').click();
  await syncAll(P.p, M.p);
  const mDone = await H(M.p, `const e = F.dayEntries('${TODAY}').mine.find((x) => x.id === a); return e && e.done && e.doneBy[0];`, water);
  assert(mDone === pid_, 'C6 the helper\'s tick completes it for the assignee (done by P)');
  await go(Q.p, '#today');
  assert(!/Water the plants/.test(await text(Q.p)), 'C7 nothing of it on Q\'s Today');
  // Helpers aren't reminded (rules come from the assignees / the turn person only)
  const tmr = keyOf(new Date(Date.now() + 86400000));
  const sweep = await H(O.p, `return F.saveItem({ kind: 'task', data: { title: 'Sweep', date: '${tmr}', time: null, reminderAt: '09:00', recur: { type: 'none' } }, who: ['${mid}'], mode: 'anyone', also: ['${pid_}'] });`);
  await syncAll(O.p, M.p, P.p);
  const rulesOf = (X) => H(X.p, `T.update((s) => { s.settings.notifications = true; }); const r = await import('./js/familyRemind.js'); return r.familyReminderRules('${TODAY}', '${TODAY}', '${tmr}').map((x) => x.id);`);
  const mR = await rulesOf(M), pR = await rulesOf(P);
  assert(Array.isArray(mR) && mR.some((x) => x.includes(sweep)) && Array.isArray(pR) && !pR.some((x) => x.includes(sweep)), 'C8 the assignee gets the reminder rule, the helper doesn\'t: ' + JSON.stringify([mR, pR]));

  // ===== D. Take turns: the turn person vs Anyone can do =====
  const turn = await H(O.p, `const m = F.model(); return F.turnOf(m, m.items.get(a), '${TODAY}');`, dogs);
  const [T, N] = turn === mid ? [M, P] : [P, M];
  const otherName = turn === mid ? 'Max' : 'Pat';
  await go(T.p, '#today'); await go(N.p, '#today');
  await syncAll(T.p, N.p);
  await go(T.p, '#today'); await go(N.p, '#today');
  const tRow = T.p.locator('li.family-row:not([data-open])', { hasText: 'Feed the dogs' });
  assert(await waitFor(async () => (await tRow.count()) === 1) && /Your turn/.test(await tRow.textContent()), 'D1 the turn person has it in their own list ("Your turn")');
  assert(await T.p.locator('.anyone-section li', { hasText: 'Feed the dogs' }).count() === 0, 'D2 …and not under Anyone can do');
  const nRow = N.p.locator('.anyone-section li', { hasText: 'Feed the dogs' });
  assert(await waitFor(async () => (await nRow.count()) === 1) && /turn/.test(await nRow.textContent()) && new RegExp(otherName).test(await nRow.textContent()), 'D3 the other person in the order sees it under Anyone can do with whose turn it is: ' + await nRow.textContent().catch(() => ''));
  assert(await nRow.locator('.habit-check').isEnabled(), 'D4 …and can check it off');
  assert((await ent(Q, dogs)) === null, 'D5 someone not in the order (no helpers) doesn\'t see it');

  // ===== E. Everyone separately and Only look like ordinary tasks; Family items get the Family bar =====
  await H(O.p, `return F.saveItem({ kind: 'task', data: { title: 'Make your bed', date: '${TODAY}', recur: { type: 'none' } }, who: ['${mid}', '${pid_}'], mode: 'everyone' });`);
  const piano = await H(O.p, `return F.saveItem({ kind: 'task', data: { title: 'Practice piano', date: '${TODAY}', recur: { type: 'none' } }, who: ['${mid}'] });`);
  await syncAll(O.p, M.p);
  await go(M.p, '#today');
  const bar = async (title) => M.p.evaluate((t) => { const li = [...document.querySelectorAll('.view-today li.family-row')].find((x) => x.textContent.includes(t)); const b = li?.querySelector('.type-bar'); return b ? { cls: b.className, text: b.textContent, tag: !!li.querySelector('.family-tag'), bg: getComputedStyle(b).backgroundColor, fg: getComputedStyle(b).color } : null; }, title);
  assert(await waitFor(async () => !!(await bar('Make your bed'))), 'E0 M has the items on Today');
  const bBed = await bar('Make your bed'), bPiano = await bar('Practice piano'), bWater = await bar('Water the plants');
  assert(/bar-task/.test(bBed.cls) && bBed.text === 'Task' && !bBed.tag, 'E1 Everyone separately: an ordinary Task bar, no Family tag: ' + JSON.stringify(bBed));
  assert(/bar-task/.test(bPiano.cls) && bPiano.text === 'Task' && !bPiano.tag, 'E2 Only: an ordinary Task bar: ' + JSON.stringify(bPiano));
  assert(/bar-family/.test(bWater.cls) && bWater.text === 'Family' && !bWater.tag, 'E3 one person + helpers: the Family bar, labelled Family: ' + JSON.stringify(bWater));
  assert(bWater.bg !== bBed.bg, 'E4 the Family bar has its own colour');
  // Contrast of the 10px label (AA 4.5:1) in light and dark, with every accent.
  const accents = ['indigo', 'teal', 'rose', 'amber', 'green', 'blue', 'violet', 'cyan', 'graphite'];
  let worst = 99;
  for (const theme of ['light', 'dark']) for (const acc of accents) {
    const c = await M.p.evaluate(([th, ac]) => { document.documentElement.dataset.theme = th; document.documentElement.dataset.accent = ac; const b = document.querySelector('.view-today .type-bar.bar-family'); return { bg: getComputedStyle(b).backgroundColor, fg: getComputedStyle(b).color }; }, [theme, acc]);
    worst = Math.min(worst, contrast(c.bg, c.fg));
  }
  assert(worst >= 4.5, 'E5 the Family bar label meets 4.5:1 in light and dark with every accent: worst ' + worst.toFixed(2));
  await M.p.evaluate(() => { document.documentElement.dataset.theme = 'light'; delete document.documentElement.dataset.accent; });
  await go(T.p, '#today');
  const tBar = await T.p.evaluate(() => { const li = [...document.querySelectorAll('.view-today li.family-row')].find((x) => x.textContent.includes('Feed the dogs')); return li?.querySelector('.type-bar')?.textContent; });
  assert(tBar === 'Family', 'E6 Take turns items are Family too');

  // ===== F. Owners still check off an Only task from the Household tab =====
  const hr = await O.p.evaluate(async ([k, id]) => { const HT = await import('./js/householdTab.js'); const r = HT.dayRows(k).rows.find((x) => x.id === id); if (!r) return null; const can = r.can; await HT.setRowDone(r, true); return { can }; }, [TODAY, piano]);
  assert(hr && hr.can, 'F1 the owner can check off the Only task on the Household tab');
  await syncAll(O.p, M.p);
  const pianoDone = await H(M.p, `const e = F.dayEntries('${TODAY}').mine.find((x) => x.id === a); return e && e.done;`, piano);
  assert(pianoDone === true, 'F2 …and it is done for the person');
  await go(O.p, '#today');
  await O.p.evaluate(() => localStorage.setItem('dailyTracker:todayTab', 'household'));
  await go(O.p, '#calendar'); await go(O.p, '#today');
  const tags = await O.p.evaluate(() => Object.fromEntries([...document.querySelectorAll('li.hh-row')].map((li) => [li.dataset.title, !!li.querySelector('.type-bar.bar-family')])));
  assert(tags['Practice piano'] === false && tags['Make your bed'] === false && tags['Water the plants'] === true, 'F3 on the Household tab only Family items carry the Family bar: ' + JSON.stringify(tags));

  // ===== G. Turning helpers on for an Only item moves it (confirm) and keeps today's check-off =====
  const trash = await H(O.p, `return F.saveItem({ kind: 'task', data: { title: 'Take out trash', date: '${TODAY}', recur: { type: 'none' } }, who: ['${mid}'] });`);
  await syncAll(O.p, M.p);
  await H(M.p, `const e = F.dayEntries('${TODAY}').mine.find((x) => x.id === a); return F.setCount(e, 1);`, trash);
  await syncAll(M.p, O.p);
  await H(O.p, `const e = F.itemById(a); window.__mv = F.saveItem({ entry: e, kind: 'task', data: e.item, who: e.who, mode: 'anyone', also: 'all' });`, trash);
  assert(await waitDlg(O.p, /Let others check off/), 'G1 the move asks first');
  await clickDlg(O.p, 'Move');
  await O.p.evaluate(() => window.__mv);
  await syncAll(O.p, M.p, Q.p);
  const tr = await H(M.p, `const e = F.dayEntries('${TODAY}').mine.find((x) => x.id === a); return e && { mode: e.mode, loc: e.loc, also: e.also, done: e.done };`, trash);
  assert(tr && tr.mode === 'anyone' && tr.loc === 'items' && tr.also === 'all' && tr.done, 'G2 it is a Family item now and the check-off came with it: ' + JSON.stringify(tr));
  assert((await ent(Q, trash))?.canDo === true, 'G3 with "Everyone else", every other member can do it');
  // QA M1: the check-off MOVED (the Only record is gone), so un-ticking the carried day sticks.
  const doneOf = (X, id) => H(X.p, `const e = F.dayEntries('${TODAY}'); const x = e.mine.concat(e.group).find((y) => y.id === a); return x ? x.done : null;`, id);
  await H(M.p, `const e = F.dayEntries('${TODAY}').mine.find((x) => x.id === a); return F.setCount(e, 0);`, trash);
  await syncAll(M.p, O.p, M.p);
  assert((await doneOf(M, trash)) === false && (await doneOf(O, trash)) === false, 'G4 un-ticking the carried day after helpers on sticks (no fall back to the old Only record)');
  // Reverse: helpers off (back to Only) carries today's tick and removes the shared record; un-tick while Only, then helpers on again: no old tick comes back.
  await H(M.p, `const e = F.dayEntries('${TODAY}').mine.find((x) => x.id === a); return F.setCount(e, 1);`, trash);
  await syncAll(M.p, O.p);
  await H(O.p, `const e = F.itemById(a); window.__mv = F.saveItem({ entry: e, kind: 'task', data: e.item, who: e.who, mode: 'anyone', also: null });`, trash);
  assert(await waitDlg(O.p, /only for the person/), 'G5 helpers off asks first');
  await clickDlg(O.p, 'Move');
  await O.p.evaluate(() => window.__mv);
  await syncAll(O.p, M.p, O.p);
  const g5 = await H(M.p, `const e = F.dayEntries('${TODAY}').mine.find((x) => x.id === a); return e && { mode: e.mode, done: e.done };`, trash);
  assert(g5 && g5.mode === 'only' && g5.done, 'G6 back to Only with the tick: ' + JSON.stringify(g5));
  await H(M.p, `const e = F.dayEntries('${TODAY}').mine.find((x) => x.id === a); return F.setCount(e, 0);`, trash);
  await syncAll(M.p, O.p);
  await H(O.p, `const e = F.itemById(a); window.__mv = F.saveItem({ entry: e, kind: 'task', data: e.item, who: e.who, mode: 'anyone', also: 'all' });`, trash);
  await waitDlg(O.p, /Let others check off/); await clickDlg(O.p, 'Move');
  await O.p.evaluate(() => window.__mv);
  await syncAll(O.p, M.p, O.p);
  assert((await doneOf(M, trash)) === false && (await doneOf(O, trash)) === false, 'G7 helpers on again: the tick taken off while Only does not come back');
  // QA M2: "Just you" + helpers moves a personal task to the family WITH its check-offs (a repeating task's days; a habit's counts).
  const YDAY = keyOf(new Date(Date.now() - 86400000));
  await H(O.p, `T.update((s) => { s.tasks.push({ id: 'ownrep', title: 'Walk the dog', notes: '', date: '${YDAY}', time: null, duration: null, category: null, reminder: null, reminderAt: null, recur: { type: 'daily', days: [], interval: 2 }, done: false, doneDates: { '${YDAY}': true, '${TODAY}': true }, doneAt: { '${TODAY}': 123456 }, exceptions: [], order: 9, createdAt: 1 });
    s.habits.push({ id: 'ownhab', name: 'Glasses of water', emoji: '💧', color: '#0ea5e9', schedule: { type: 'daily', days: [], times: 3 }, goal: { type: 'count', target: 3, unit: '' }, target: null, reminder: null, archived: false, createdAt: '${YDAY}', order: 9 }); s.logs.ownhab = { '${TODAY}': 2, '${YDAY}': 3 }; });`);
  await H(O.p, `const t = T.getState().tasks.find((x) => x.id === 'ownrep'); window.__mv = F.moveToFamily({ kind: 'task', personalId: 'ownrep', data: t, who: [a], mode: 'anyone', also: 'all' });`, oid);
  await clickDlg(O.p, 'Move'); await O.p.evaluate(() => window.__mv);
  await H(O.p, `const h = T.getState().habits.find((x) => x.id === 'ownhab'); window.__mv = F.moveToFamily({ kind: 'habit', personalId: 'ownhab', data: h, who: [a], mode: 'anyone', also: 'all' });`, oid);
  await clickDlg(O.p, 'Move'); await O.p.evaluate(() => window.__mv);
  await syncAll(O.p, M.p, O.p);
  const m2 = await H(M.p, `const pick = (k, n) => F.dayEntries(k).group.concat(F.dayEntries(k).mine).find((x) => (x.item.title || x.item.name) === n);
    const w = pick('${TODAY}', 'Walk the dog'), wy = pick('${YDAY}', 'Walk the dog'), g = pick('${TODAY}', 'Glasses of water'), gy = pick('${YDAY}', 'Glasses of water');
    return { w: w && w.done, wy: wy && wy.done, g: g && g.n, gy: gy && gy.n, mode: w && w.mode };`);
  assert(m2.w && m2.wy && m2.g === 2 && m2.gy === 3 && m2.mode === 'anyone', 'G8 a personal task / habit moved to the family with helpers keeps its check-offs: ' + JSON.stringify(m2));

  // 2.1 QA: a second Save with the same (now stale) entry while / after the first move doesn't move it twice.
  const dbl = await H(O.p, `return F.saveItem({ kind: 'task', data: { title: 'Sweep porch', date: '${TODAY}', recur: { type: 'none' } }, who: [a] });`, mid);
  await syncAll(O.p);
  await H(O.p, `const e = F.itemById(a); window.__d1 = F.saveItem({ entry: e, kind: 'task', data: e.item, who: e.who, mode: 'anyone', also: 'all' }); window.__d2 = F.saveItem({ entry: e, kind: 'task', data: e.item, who: e.who, mode: 'anyone', also: 'all' });`, dbl);
  await waitDlg(O.p, /Let others check off/); await clickDlg(O.p, 'Move');
  await waitDlg(O.p, /Let others check off/); await clickDlg(O.p, 'Move');
  const r12 = await O.p.evaluate(async () => [await window.__d1, await window.__d2]);
  const after12 = await H(O.p, `const e = F.itemById(a); return e && { loc: e.loc, mode: e.mode };`, dbl);
  assert(r12.filter(Boolean).length === 1 && after12?.loc === 'items' && after12.mode === 'anyone', 'G9 the second Save of the same move bails (moved once): ' + JSON.stringify([r12, after12]));
  // The form: Save is disabled while a family save is in flight.
  await O.p.evaluate(async (id) => { const F = await import('./js/family.js'); const e = F.itemById(id); (await import('./js/forms.js')).openTaskForm(e.item, {}, { family: e }); }, dbl);
  await O.p.waitForSelector('.sheet-root.open .assign-field');
  await O.p.click('.sheet-root.open #assign-help');
  await O.p.click('.sheet-root.open button:text-is("Save")');
  assert(await waitDlg(O.p, /only for the person/), 'G10 helpers off: the move asks first');
  assert(await O.p.locator('.sheet-root.open button:text-is("Save")').first().isDisabled(), 'G11 Save is disabled while the save is in flight (no double Save)');
  await clickDlg(O.p, 'Move');
  assert(await waitFor(async () => (await O.p.locator('.sheet-root.open .assign-field').count()) === 0, 10000), 'G12 the form closes after the move');

  // ===== H. #172 item 15: a thank-you note names its sender, readable or not, and the app shows sender + message =====
  // P seals a thanks for M under the household keyring, as W.sendNotice does (the server adds `from` = the proven sender).
  const tk = await P.p.evaluate(async () => {
    const W = await import('./js/watch.js'); const F = await import('./js/family.js');
    const kr = 'hk:' + F.model().hid; const e = W.curEpoch(kr); const k = await W.ringKeys(kr, e);
    const id = 'thx' + Math.random().toString(36).slice(2, 12).padEnd(10, '0');
    const enc = await W._test.seal(k.notifyKey, id, { title: 'Lifesaver!', body: 'Thanks for Water the plants', url: '#open/notifs/' + encodeURIComponent('thanks:' + id) });
    return { kr, e, id, enc };
  });
  const thanksPush = { hh: { kr: tk.kr, e: tk.e, id: tk.id, enc: tk.enc, kind: 'thanks', from: pid_ }, url: './#today', tag: 'thanks:' + tk.id };
  await M.p.evaluate(async () => (await import('./js/watch.js')).publishKeys({ force: true }));
  let shown = await swPush(M.p, thanksPush);
  assert(shown.length === 1 && shown[0].title === 'Pat: Lifesaver!' && shown[0].body === 'Thanks for Water the plants', 'H1 a readable thanks is titled "<sender>: <message>": ' + JSON.stringify(shown));
  // The worker can't read it (no key for that epoch): it still names the sender, and keeps the sealed text for the app.
  await M.p.evaluate(async () => { const K = await import('./js/pushKey.js'); await K.setHouseholdKeys({}); });
  // A second note (another message: the history drops a repeat of the same text within 10 minutes).
  const tk2 = await P.p.evaluate(async ([kr, e]) => {
    const W = await import('./js/watch.js'); const k = await W.ringKeys(kr, e);
    const id = 'thy' + Math.random().toString(36).slice(2, 12).padEnd(10, '0');
    return { id, enc: await W._test.seal(k.notifyKey, id, { title: 'You rock', body: 'Thanks for Feed the dogs', url: '#open/notifs/' + encodeURIComponent('thanks:' + id) }) };
  }, [tk.kr, tk.e]);
  const unread = { ...thanksPush, hh: { ...thanksPush.hh, id: tk2.id, enc: tk2.enc }, tag: 'thanks:' + tk2.id };
  shown = await swPush(M.p, unread);
  assert(shown.length === 1 && shown[0].title === 'Pat said thank you', 'H2 an unreadable thanks still says who it is from: ' + JSON.stringify(shown));
  const hist = await M.p.evaluate(async (tag) => (await (await import('./js/notifyLog.js')).listNotifications()).filter((e) => e.tag === tag).map((e) => ({ title: e.title, body: e.body })), unread.tag);
  assert(hist.length === 1 && hist[0].title === 'Pat: You rock' && hist[0].body === 'Thanks for Feed the dogs', 'H3 in the app (Notification history) it shows the sender and the message: ' + JSON.stringify(hist));
  await M.p.evaluate(async () => (await import('./js/watch.js')).publishKeys({ force: true }));

  // ===== I. #172 item 17: sync before editing on open (two devices of one account) =====
  const FA = await openApp(browser, { profiles: [['pf', 'Fay', data({ tasks: [task('ft1', 'Buy milk'), task('ft2', 'Call mom'), task('ft3', 'Pay rent')] })]] });
  await H(FA.p, `await S.createAccount({ username: 'hhfresh', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['pf']); await S.syncNow();`);
  const FB = await openApp(browser, {});
  let slowMs = 0, failApi = false;
  await FB.ctx.route('http://127.0.0.1:8851/**', async (r) => { try { if (failApi) return await r.abort(); if (slowMs) await sleep(slowMs); return await r.continue(); } catch { /* the page went offline meanwhile */ } });
  await H(FB.p, `await S.signIn({ username: 'hhfresh', password: '${PW}' }); await S.syncNow(); await S.syncNow();`);
  await waitFor(async () => (await profData(FB.p, 'pf'))?.tasks?.length === 3);
  await FB.p.evaluate(async () => { const T = await import('./js/store.js'); if (T.getActiveProfile()?.id !== 'pf') T.switchProfile('pf'); });
  await FB.p.waitForTimeout(300);
  const tasksB = async () => Object.fromEntries(((await profData(FB.p, 'pf'))?.tasks || []).map((t) => [t.id, { title: t.title, done: !!t.done, notes: t.notes }]));
  const staleB = () => FB.p.evaluate(() => { const k = 'dailyTracker:sync'; const s = JSON.parse(localStorage.getItem(k)); s.lastOk = Date.now() - 120000; localStorage.setItem(k, JSON.stringify(s)); });
  const resumeB = () => FB.p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const updatingB = () => FB.p.evaluate(() => document.documentElement.dataset.updating === '1');
  const actB = (src) => FB.p.evaluate(async (x) => { const A = await import('./js/actions.js'); new Function('A', x)(A); }, src);
  const lineB = () => FB.p.evaluate(() => { const hd = document.querySelector('.app-head'); return !!hd && getComputedStyle(hd, '::after').content !== 'none'; });
  const gateTimes = () => FB.p.evaluate(async () => (await import('./js/gateTimes.js')).readGateTimes());
  await FB.p.evaluate(() => localStorage.removeItem('dailyTracker:gateTimes'));
  // A renames "Buy milk" and ticks "Call mom"; B still has the old copy.
  await H(FA.p, `T.update((s) => { const a = s.tasks.find((t) => t.id === 'ft1'); a.title = 'Buy oat milk'; a.updatedAt = Date.now(); }); (await import('./js/actions.js')).setTaskDone('ft2', '${TODAY}', true); await S.syncNow();`);
  await go(FB.p, '#today');
  await staleB();
  slowMs = 700;
  await resumeB();
  assert(await updatingB(), 'I1 a resume with a stale copy starts updating');
  // View only: B's taps on its stale copy change nothing (a tick on "Call mom" would otherwise flip A's tick back).
  await actB(`A.toggleTask('ft1', '${TODAY}'); A.toggleTask('ft2', '${TODAY}');`);
  await FB.p.waitForTimeout(350);
  const mid1 = await tasksB();
  assert(!mid1.ft1.done && await lineB() && await FB.p.locator('.updating-pill').count() === 0, 'I2 while updating edits are refused, the header line shows and there is no "Updating…" pill: ' + JSON.stringify(mid1));
  assert(await waitFor(async () => !(await updatingB()), 15000), 'I3 the gate ends after the sync');
  await FB.p.waitForTimeout(300);
  const after1 = await tasksB();
  assert(after1.ft1.title === 'Buy oat milk' && !after1.ft1.done && after1.ft2.done && !(await lineB()), 'I4 A\'s changes arrive, nothing of B\'s refused taps ran, the line is gone: ' + JSON.stringify(after1));
  assert(!/Couldn’t get the latest/.test(await toastText(FB.p)), 'I5 no toast after a good sync');
  // After the check, edits run at once and sync.
  await actB(`A.toggleTask('ft1', '${TODAY}');`);
  await syncNow(FB.p); await syncNow(FA.p);
  const onA = (await profData(FA.p, 'pf')).tasks.find((t) => t.id === 'ft1');
  assert(onA.done && onA.title === 'Buy oat milk', 'I6 device A gets B\'s tick made after the check');
  await resumeB();
  assert(!(await updatingB()), 'I7 a resume right after a sync does not start the check');
  // A real tap while updating: the control shakes, a screen reader hears why, nothing changes.
  await staleB(); slowMs = 3000;
  await resumeB();
  assert(await updatingB(), 'I7b updating (stale)');
  await go(FB.p, '#today');
  const clicked = await FB.p.evaluate(() => { const el = document.querySelector('[data-id="ft1"] .check'); if (!el) return 'none: ' + location.hash; el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); el.click(); return 'ok'; });
  if (clicked !== 'ok') console.log('debug I7b: ' + clicked);
  await FB.p.waitForTimeout(120);
  const shook = await FB.p.locator('.gate-shake').count();
  const said = await FB.p.evaluate(() => [...document.querySelectorAll('.sr-only[role="status"]')].map((x) => x.textContent).join('|'));
  assert(shook === 1 && /Getting the latest changes/.test(said) && (await tasksB()).ft1.done, 'I7c a tap while updating shakes, is announced and changes nothing: ' + shook + ' ' + said);
  // Going to the background ends the check quietly.
  await FB.p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  assert(!(await updatingB()) && !/Couldn’t get/.test(await toastText(FB.p)), 'I7d hidden ends the check quietly');
  await FB.p.evaluate(() => { delete document.visibilityState; });
  await FB.p.waitForTimeout(3200); slowMs = 0;
  await syncNow(FB.p);
  // Offline while updating: the check ends and edits work on this device's copy.
  await staleB();
  slowMs = 5000;
  await resumeB();
  assert(await updatingB(), 'I8 updating again (stale)');
  await FB.ctx.setOffline(true);
  assert(await waitFor(async () => !(await updatingB()), 3000), 'I9 going offline ends the check');
  await actB(`A.toggleTask('ft3', '${TODAY}');`);
  await FB.p.waitForTimeout(300);
  assert((await tasksB()).ft3.done, 'I10 offline, edits run on this device’s copy');
  await FB.ctx.setOffline(false); slowMs = 0;
  // A failing sync also ends it.
  await FB.p.waitForTimeout(5500); // the slow request from I8 finishes
  await staleB(); failApi = true;
  await resumeB();
  assert(await waitFor(async () => !(await updatingB()), 9000), 'I11 a failed sync ends the check');
  failApi = false;
  await actB(`A.toggleTask('ft3', '${TODAY}');`);
  await FB.p.waitForTimeout(200);
  assert(!(await tasksB()).ft3.done, 'I11b edits run after a failed check');
  await FB.p.evaluate(() => { document.querySelector('#toasts').innerHTML = ''; });
  await syncNow(FB.p); await syncNow(FA.p); await syncNow(FB.p);
  // Opening an edit form is refused while updating; afterwards it opens with the latest copy.
  await H(FA.p, `T.update((s) => { const a = s.tasks.find((t) => t.id === 'ft3'); a.title = 'Pay the rent'; a.updatedAt = Date.now(); }); await S.syncNow();`);
  await staleB(); slowMs = 700;
  await resumeB();
  const openForm = () => FB.p.evaluate(async () => { const T = await import('./js/store.js'); (await import('./js/forms.js')).openTaskForm(T.getState().tasks.find((t) => t.id === 'ft3')); });
  await openForm();
  await FB.p.waitForTimeout(200);
  assert(await FB.p.locator('.sheet-root.open').count() === 0, 'I12 the edit form does not open while updating');
  assert(await waitFor(async () => !(await updatingB()), 15000), 'I12b the check ends');
  slowMs = 0;
  await openForm();
  await FB.p.waitForSelector('.sheet-root.open input[placeholder^="What do you need"]', { timeout: 15000 });
  assert((await FB.p.inputValue('.sheet-root.open input[placeholder^="What do you need"]')) === 'Pay the rent', 'I13 …and then opens with the latest copy');
  // Form field-diff: B changes only the notes while A renames the task; saving keeps A's new title.
  await FB.p.fill('.sheet-root.open textarea[placeholder^="Notes"]', 'Note from B');
  await H(FA.p, `T.update((s) => { const a = s.tasks.find((t) => t.id === 'ft3'); a.title = 'Pay rent on the 1st'; a.updatedAt = Date.now(); }); await S.syncNow();`);
  await syncNow(FB.p);
  assert(await waitFor(async () => (await tasksB()).ft3.title === 'Pay rent on the 1st'), 'I14 A\'s rename reached B while the form is open');
  await FB.p.click('.sheet-root.open button:text-is("Save")');
  await FB.p.waitForTimeout(300);
  const ft3 = (await tasksB()).ft3;
  assert(ft3.title === 'Pay rent on the 1st' && ft3.notes === 'Note from B', 'I15 the form saves only the changed field (A\'s rename survives): ' + JSON.stringify(ft3));
  // Each check's time and outcome is kept on the device and summed up in Settings › Advanced.
  const times = await gateTimes();
  const whys = new Set(times.map((x) => x.why));
  assert(times.length >= 5 && ['ok', 'hidden', 'offline', 'failed'].every((w) => whys.has(w)) && times.every((x) => Number.isFinite(x.ms) && x.ms >= 0), 'I16 every check is timed with its outcome: ' + JSON.stringify(times));
  await go(FB.p, '#settings/advanced');
  assert(/Last \d+ opens: usually \d+\.\d s, slowest \d+\.\d s\..*1 couldn’t connect\./.test(await text(FB.p, '#gate-times')), 'I17 Settings › Advanced sums the timings up: ' + await text(FB.p, '#gate-times'));
  await go(FB.p, '#today');

  // ===== J. #172 item 18: every notification says what and who, and opens the item =====
  const names = (X) => X.p.evaluate(async () => (await import('./js/pushKey.js')).householdKeyNames());
  await O.p.evaluate(async () => (await import('./js/watch.js')).publishKeys({ force: true }));
  const hkName = (await names(O)).find((n) => n.startsWith('hk:'));
  assert(!!hkName, 'J1 the worker has the household key: ' + (await names(O)).join(','));
  // The root cause: a keyring that can't be read at that moment (iOS after a resume) no longer strips its key from the worker's map.
  await O.p.evaluate(async (kr) => { const W = await import('./js/watch.js'); W._test.failRead = kr; await W.publishKeys({ force: true }); W._test.failRead = null; }, hkName.split('|')[0]);
  assert((await names(O)).includes(hkName), 'J2 a failed keyring read keeps the household key the worker already has');
  // A done push for "Water the plants" (household keyring), sealed as Max's device does; `from` = the server-proven poster.
  const wpId = await H(O.p, `const d = F.dayEntries('${TODAY}'); return d.mine.concat(d.group).find((x) => x.item.title === 'Water the plants').id;`);
  const sealDone = (body) => M.p.evaluate(async ([kr, wpId, body]) => {
    const W = await import('./js/watch.js'); const e = W.curEpoch(kr); const k = await W.ringKeys(kr, e);
    const id = 'dn' + Math.random().toString(36).slice(2, 12).padEnd(10, '0').slice(0, 20);
    return { kr, e, id, enc: await W._test.seal(k.notifyKey, id, { title: '✓ Water the plants', body, url: W.familyItemLink(wpId, 'today') }) };
  }, [hkName.split('|')[0], wpId, body]);
  const donePush = (x) => ({ hh: { kr: x.kr, e: x.e, id: x.id, enc: x.enc, kind: 'done', from: mid }, url: './#today', tag: 'hh:' + x.id });
  let d1 = await sealDone('Completed by Max');
  shown = await swPush(O.p, donePush(d1));
  assert(shown.length === 1 && shown[0].title === '✓ Water the plants' && shown[0].body === 'Completed by Max' && /#open\/hhf\//.test(shown[0].url), 'J3 a readable done push names the task and the person and opens the item: ' + JSON.stringify(shown));
  d1 = await sealDone('Completed');
  shown = await swPush(O.p, donePush(d1));
  assert(shown[0].body === 'Completed by Max', 'J4 no name inside: the proven poster names it: ' + shown[0].body);
  // Unreadable (the worker has no key): the person now, the item once the app opens it.
  await O.p.evaluate(async () => { const K = await import('./js/pushKey.js'); await K.setHouseholdKeys({}); });
  const d2 = await sealDone('Completed by Max at noon'); // another text: the history drops a repeat of the same text within 10 minutes
  shown = await swPush(O.p, donePush(d2));
  assert(shown.length === 1 && shown[0].title === 'A task you follow was completed' && /Checked off by Max/.test(shown[0].body) && shown[0].url.endsWith('#open/notifs/' + encodeURIComponent('hh:' + d2.id)), 'J5 unreadable: who did it, and the tap opens its history entry: ' + JSON.stringify(shown));
  shown = await swPush(O.p, { hh: { kr: mid, e: 0, id: 'pd' + d2.id.slice(2), enc: d2.enc, kind: 'pastdue' }, url: './#today', tag: 'hh:pd:x' });
  assert(shown[0].title === 'Max’s task is past due', 'J6 an unreadable past due of a person’s task names the person: ' + shown[0].title);
  shown = await swPush(O.p, { hh: { kr: mid, e: 0, id: 'nu' + d2.id.slice(2), enc: d2.enc, kind: 'nudge', from: oid }, url: './#today', tag: 'nudge:x' });
  const oName = await H(O.p, `return F.personOf(a).name;`, oid);
  assert(shown[0].title === `${oName} nudged you`, 'J7 an unreadable nudge names the sender: ' + shown[0].title);
  const hist2 = await O.p.evaluate(async (tag) => (await (await import('./js/notifyLog.js')).listNotifications()).filter((e) => e.tag === tag).map((e) => ({ title: e.title, body: e.body, url: e.url })), 'hh:' + d2.id);
  assert(hist2.length === 1 && hist2[0].title === '✓ Water the plants' && hist2[0].body === 'Completed by Max at noon' && /^#open\/hhf\//.test(hist2[0].url), 'J8 Notification history shows the real item and person and opens it: ' + JSON.stringify(hist2));
  await O.p.evaluate(async () => (await import('./js/watch.js')).publishKeys({ force: true }));
  // Tapping the unreadable notification: the app goes on to the item's details card.
  await go(O.p, '#today');
  await O.p.evaluate((h) => { location.hash = h; }, '#open/notifs/' + encodeURIComponent('hh:' + d2.id));
  assert(await waitFor(async () => /Water the plants/.test(await dlg(O.p)) && !/^Notifications/.test(await dlg(O.p))), 'J9 the tap opens the item, not just the history: ' + (await dlg(O.p)).slice(0, 80));
  await O.p.keyboard.press('Escape'); await O.p.waitForTimeout(300);

  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + (e.stack || e)); process.exit(1); });
