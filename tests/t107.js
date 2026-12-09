const __ROOT = require('path').resolve(__dirname, '..');
// 1.47.0 (BACKLOG #168): Settings › Household › History (completions of family items: grouping, person filter, entitlement,
// deleted items, Show more, details) and Settings › Storage › Archived tasks (read-only view, delete with Undo, photos released).
// Real Worker in Miniflare (port 8845); owner O, members M and P.
const { chromium } = require('playwright');
const crypto = require('crypto');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const req = require('module').createRequire(SERVER_DIR + '/package.json');
const webpush = req('web-push');
const ece = req(req.resolve('http_ece', { paths: [req.resolve('web-push')] }));
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8845';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = keyOf(new Date());
const b64u = (b) => Buffer.from(b).toString('base64url');
const vapid = webpush.generateVAPIDKeys();
const task = (id, title, extra = {}) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], createdAt: TODAY, order: 1, ...extra });
const data = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: false, timeFormat: '24' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });
const SW_SRC = fs.readFileSync(__ROOT + '/sw.js', 'utf8');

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
/** Run code in the page with S (sync), H (household), F (family), C (crypto), T (store), W (watch). */
const H = (p, src, arg) => p.evaluate(async ([s, a]) => {
  const S = await import('./js/sync.js'); const HH = await import('./js/household.js'); const F = await import('./js/family.js'); const C = await import('./js/syncCrypto.js'); const T = await import('./js/store.js'); const W = await import('./js/watch.js');
  try { return await new Function('S', 'H', 'F', 'C', 'T', 'W', 'a', 'return (async () => {' + s + '})()')(S, HH, F, C, T, W, a); } catch (e) { return { err: e.message, code: e.code || null }; }
}, [src, arg]);
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(400));
const text = (p, sel = 'main') => p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ')).catch(() => '');
const toastText = (p) => text(p, '#toasts');
const hold = async (p, sel, ms = 650) => {
  const fire = (type) => p.evaluate(([s, t]) => { const el = document.querySelector(s); const r = el.getBoundingClientRect(); el.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: true, pointerId: 3, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })); }, [sel, type]);
  await fire('pointerdown'); await p.waitForTimeout(ms); await fire('pointerup'); await p.waitForTimeout(300);
};
const menuItems = (p) => p.locator('.sheet-root.open .menu-item').allInnerTexts().then((a) => a.map((x) => x.trim()));
const closeSheets = (p) => p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
const tabBtn = (p, name) => p.locator(`.hh-switch button[role="tab"]:text-is("${name}")`);
const showTab = async (p, name) => { await tabBtn(p, name).click(); await p.waitForTimeout(400); };
const rowSel = (title) => `li.hh-row[data-title="${title}"] .task-main`;
const menuClick = async (p, title, label) => { await hold(p, rowSel(title)); await p.locator('.sheet-root.open .menu-item', { hasText: label }).first().click(); await p.waitForTimeout(500); };
/** Run the REAL sw.js push handler in the page (its indexedDB is the page's: it reads the keys the app published). → shown notifications. */
const swPush = (p, payload) => p.evaluate(async ([src, payload]) => {
  const listeners = {}; const shown = [];
  const self = { location: new URL('./sw.js', location.href), registration: { scope: location.origin + '/', showNotification: async (title, opts) => { shown.push({ title, body: opts.body, tag: opts.tag, url: opts.data.url }); } }, clients: { matchAll: async () => [], openWindow: async () => {}, claim: async () => {} }, addEventListener: (t, fn) => { listeners[t] = fn; }, skipWaiting() {} };
  new Function('self', 'caches', 'fetch', 'Request', 'Response', src)(self, {}, () => {}, class {}, class {});
  let pr; listeners.push({ data: { json: () => payload, text: () => JSON.stringify(payload) }, waitUntil: (x) => { pr = x; } }); await pr;
  return shown;
}, [SW_SRC, payload]);

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8845, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey, VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
    outboundService: async () => new Response(null, { status: 201 }),
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  const syncAll = async (...pages) => { for (let i = 0; i < 3; i++) for (const p of pages) await syncNow(p); };
  const yest = (() => { const d = new Date(); d.setDate(d.getDate() - 1); return keyOf(d); })();

  // ===== Setup: O owns a household with members M and P; O also has an archived task with a photo =====
  const arch = task('a1', 'Old chore', { archived: true, archivedOn: yest, notes: 'Used to be mine', recur: { type: 'daily', days: [], interval: 2 }, doneDates: { [yest]: true }, attachments: [{ id: 'fphoto1', w: 1, h: 1, type: 'image/png' }] });
  const O = await openApp(browser, { profiles: [['po', 'Olive', data({ tasks: [task('o1', 'Owner chore'), arch] })]] });
  const M = await openApp(browser, { profiles: [['pm', 'Max', data({ tasks: [task('m1', 'Max chore')] })]] });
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
  await H(O.p, `await F.saveItem({ kind: 'task', data: { title: 'Brush teeth', date: '${TODAY}', recur: { type: 'none' } }, who: ['${oid}', '${mid}'], mode: 'everyone' });
    await F.saveItem({ kind: 'task', data: { title: 'Feed the dog', date: '${TODAY}', recur: { type: 'none' } }, who: ['${mid}', '${pid_}'], mode: 'anyone' });
    await F.saveItem({ kind: 'task', data: { title: 'Mow lawn', date: '${TODAY}', recur: { type: 'none' } }, who: ['${pid_}'], mode: 'only' });`);
  await syncAll(O.p, M.p, P.p, O.p);
  const tick = (X, title) => H(X.p, `const e = F.dayEntries('${TODAY}'); const x = [...e.mine, ...e.group].find((y) => y.item.title === '${title}'); return await F.setCount(x, x.target);`);
  assert(await tick(M, 'Feed the dog') === true, 'A1 M checks off Feed the dog');
  assert(await tick(O, 'Brush teeth') === true && await tick(M, 'Brush teeth') === true, 'A2 O and M check off Brush teeth');
  assert(await tick(P, 'Mow lawn') === true, 'A3 P checks off Mow lawn (an Only item of P)');
  await syncAll(O.p, M.p, P.p, O.p, M.p, P.p);
  const hist = (X) => H(X.p, `await new Promise((r) => setTimeout(r, 300)); return F.history().map((e) => e.title + '|' + e.name + '|' + e.deleted);`);
  const sortedHist = async (X) => (await hist(X)).sort().join(' ; ');

  // ===== The page =====
  await go(O.p, '#settings/household');
  assert(await waitFor(async () => (await O.p.locator('#hh-page-tab-history').count()) === 1), 'B1 Settings › Household has a History tab (#171.5)');
  await O.p.locator('#hh-page-tab-history').click(); await O.p.waitForTimeout(600);
  assert((await O.p.evaluate(() => location.hash)) === '#settings/household/history' && await waitFor(async () => (await O.p.locator('.hh-hist-row').count()) === 4), 'B2 the tab opens #settings/household/history: 4 completions for the owner (' + await O.p.locator('.hh-hist-row').count() + ')');
  assert(/^today$/i.test((await O.p.locator('.hh-hist-day .set-title').first().innerText()).trim()), 'B3 grouped by day, "Today" first');
  const lines = await O.p.locator('.hh-hist-row').allInnerTexts();
  assert(lines.some((l) => /Feed the dog/.test(l) && /Max · \d\d:\d\d/.test(l.replace(/\s+/g, ' '))) && lines.some((l) => /Mow lawn/.test(l) && /Pat/.test(l)), 'B4 each line shows the item, the person and the time: ' + lines.map((l) => l.replace(/\s+/g, ' ')).join(' | '));
  assert(await O.p.locator('.hh-hist-chips .chip').count() === 4, 'B5 filter chips: Everyone + 3 people');
  await O.p.locator('.hh-hist-chips .chip', { hasText: 'Max' }).click(); await O.p.waitForTimeout(400);
  const maxRows = await O.p.locator('.hh-hist-row').count();
  assert(maxRows === 2 && (await O.p.locator('.hh-hist-row').allInnerTexts()).every((l) => /Max/.test(l)), 'B6 the Max chip shows only Max\'s two completions');
  await O.p.locator('.hh-hist-chips .chip', { hasText: 'Max' }).click(); // (still Max) then Everyone
  await O.p.locator('.hh-hist-chips .chip', { hasText: 'Everyone' }).click(); await O.p.waitForTimeout(300);
  await O.p.locator('.hh-hist-row', { hasText: 'Feed the dog' }).click(); await O.p.waitForTimeout(700);
  assert(await O.p.locator('.sheet-root.open .sheet-title', { hasText: 'Feed the dog' }).count() === 1 && /Done/.test(await text(O.p, '.sheet-root.open')), 'B7 tapping a line opens the item\'s details card');
  await closeSheets(O.p);
  const back = await O.p.locator('.app-head button, .app-head .back, header button').first().innerText().catch(() => '');
  assert(/Back to Settings/.test(await O.p.evaluate(() => [...document.querySelectorAll('header [aria-label], header button')].map((e) => (e.getAttribute('aria-label') || '') + e.textContent).join('|'))), 'B8 the History tab\'s back button goes to Settings (' + back.trim() + ')');

  // ===== Who may see what =====
  assert((await sortedHist(M)) === 'Brush teeth|Max|false ; Brush teeth|hhowner|false ; Feed the dog|Max|false', 'C1 a member sees the items assigned to them (not P\'s Mow lawn): ' + await sortedHist(M));
  assert((await sortedHist(P)) === 'Feed the dog|Max|false ; Mow lawn|Pat|false', 'C2 P sees Feed the dog (assigned) and Mow lawn, not Brush teeth: ' + await sortedHist(P));
  await go(M.p, '#settings/household/history');
  assert(await waitFor(async () => (await M.p.locator('.hh-hist-row').count()) === 3), 'C3 the member\'s page lists 3 rows');
  const mchips = await M.p.locator('.hh-hist-chips .chip').count();
  assert(mchips >= 2, 'C3b chips list the household people (' + mchips + ')');

  // ===== Old entries, Show more =====
  const old = new Date(); old.setDate(old.getDate() - 100);
  const oldKey = keyOf(old);
  await H(O.p, `const e = F.entryById([...H.famModel().items.values()].find((i) => i.fields.title === 'Feed the dog').id); await H.famWrite([{ space: 'done', k: H.famKey.anyDone(e.id, '${oldKey}'), v: { n: 1, at: ${old.getTime()}, by: '${oid}' } }]);`);
  await syncAll(O.p, M.p, O.p);
  await go(O.p, '#settings/household'); await O.p.locator('#hh-page-tab-history').click(); await O.p.waitForTimeout(700);
  assert(await O.p.locator('.hh-hist-row').count() === 4 && await O.p.locator('#hh-hist-more').count() === 1, 'D1 an entry older than 90 days is hidden behind Show more');
  await O.p.locator('#hh-hist-more').click(); await O.p.waitForTimeout(400);
  assert(await O.p.locator('.hh-hist-row').count() === 5 && await O.p.locator('#hh-hist-more').count() === 0, 'D2 Show more adds it (and the button goes)');

  // ===== Deleted items =====
  await H(O.p, `const x = F.dayEntries('${TODAY}'); const e = [...x.mine, ...x.group].find((y) => y.item.title === 'Feed the dog'); return await F.deleteItem(e);`);
  await syncAll(O.p, M.p, P.p, O.p, M.p, P.p);
  await go(O.p, '#settings/household/history'); await O.p.waitForTimeout(600);
  const del = O.p.locator('.hh-hist-row.deleted');
  assert(await del.count() === 2 && (await del.first().evaluate((e) => e.tagName)) === 'DIV' && /Deleted item/.test(await del.first().innerText()), 'E1 a deleted item shows as "Deleted item", not tappable (a plain row): ' + await del.count());
  assert((await sortedHist(M)).includes('Deleted item') === false && (await H(M.p, `return F.history().filter((e) => e.deleted).map((e) => e.name);`)).join() === 'Max', 'E2 a member sees a deleted item only when it was their own check-off');
  assert((await H(P.p, `return F.history().filter((e) => e.deleted).length;`)) === 0, 'E3 P sees no deleted items (none were theirs)');

  assert((await H(O.p, `return F.history().filter((e) => e.deleted).map((e) => e.name).sort().join();`)).length > 0 && (await H(P.p, `return F.history().filter((e) => e.deleted && e.name === 'Pat').length;`)) === 0, 'E4 deleted-item credit follows the record\'s person (Max\'s Feed the dog stays Max\'s)');

  // ===== Archived tasks =====
  await H(O.p, `const A = await import('./js/attachments.js'); await A.putFile({ id: 'fphoto1', profileId: 'po', taskId: 'a1', blob: new Blob(['x'], { type: 'image/png' }), thumbBlob: new Blob(['x'], { type: 'image/png' }), type: 'image/png', w: 1, h: 1, size: 1, createdAt: Date.now() });`);
  await go(O.p, '#settings/data');
  assert(await O.p.locator('#set-archived').count() === 1 && /1 task moved to the family/.test(await text(O.p, '#set-archived')), 'F1 Storage shows Archived tasks when there are some');
  await go(M.p, '#settings/data');
  assert(await M.p.locator('#set-archived').count() === 0, 'F2 and not when there are none');
  await O.p.locator('#archived-open').click(); await O.p.waitForTimeout(500);
  assert(await O.p.locator('.archived-row').count() === 1 && /Old chore/.test(await text(O.p, '.archived-row')), 'F3 the list shows the archived task');
  await O.p.locator('.archived-open').click(); await O.p.waitForTimeout(600);
  const view = await text(O.p, '.archived-view');
  assert(/Used to be mine/.test(view) && /Photos \(1\)/.test(view) && await O.p.locator('.archived-view .tv-done, .archived-view .tv-edit').count() === 0, 'F4 its card is read-only (notes and photo, no Mark done or Edit)');
  assert(/past check-offs stay in your history/.test(view), 'F4b the card says check-offs stay until deleted');
  await O.p.locator('#archived-delete').click(); await O.p.waitForTimeout(500);
  assert(/past check-offs will be removed/.test(await text(O.p, '.sheet-root.open, .dialog, body')) && await H(O.p, `return T.getState().tasks.some((t) => t.id === 'a1');`) === true, 'F4c a task with check-offs asks first');
  await O.p.locator('.sheet-root.open button, .dialog button', { hasText: /^Delete$/ }).last().click(); await O.p.waitForTimeout(500);
  assert(await H(O.p, `return T.getState().tasks.some((t) => t.id === 'a1');`) === false && /Deleted “Old chore”/.test(await toastText(O.p)), 'F5 Delete removes it with an Undo toast');
  await O.p.locator('#toasts .toast-action', { hasText: 'Undo' }).click(); await O.p.waitForTimeout(500);
  assert(await H(O.p, `return T.getState().tasks.some((t) => t.id === 'a1' && t.archived);`) === true, 'F6 Undo puts it back');
  await O.p.waitForTimeout(8500);
  assert(await H(O.p, `const A = await import('./js/attachments.js'); return !!(await A.getFile('fphoto1'));`) === true, 'F7 an undone delete keeps its photo');
  await closeSheets(O.p);
  await go(O.p, '#settings/data');
  await O.p.locator('#archived-open').click(); await O.p.waitForTimeout(400);
  await O.p.locator('.archived-del').click(); await O.p.waitForTimeout(500);
  await O.p.locator('.sheet-root.open button, .dialog button', { hasText: /^Delete$/ }).last().click(); await O.p.waitForTimeout(500);
  assert(await O.p.locator('.sheet-root.open').count() === 0 || !(await O.p.locator('.archived-row').count()), 'F8 deleting the last archived task closes the list');
  assert(await H(O.p, `const A = await import('./js/attachments.js'); return !!(await A.getFile('fphoto1'));`) === true, 'F9 the photo is still there inside the Undo window');
  assert(await waitFor(async () => (await H(O.p, `const A = await import('./js/attachments.js'); return !(await A.getFile('fphoto1'));`)) === true, 12000), 'F10 the photo is released after the Undo window');
  await syncAll(O.p);
  assert(await O.p.locator('#set-archived').count() === 0, 'F11 the Archived tasks row is gone');
  const stored = await H(O.p, `return JSON.parse(localStorage.getItem('dailyTracker:data:po')).tasks.map((t) => t.id).join();`);
  assert(stored === 'o1', 'F12 the deletion is saved (and syncs like any task deletion): ' + stored);

  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
