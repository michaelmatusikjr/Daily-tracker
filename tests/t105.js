const __ROOT = require('path').resolve(__dirname, '..');
// Release 1.45.0 (BACKLOG #161 #162 #163 #169 #170): an item "anyone in the household can check it off" (it lives in the shared items
// space, members see and tick it, "Done by <name>", moving with confirm + Undo), the Nudge… picker (everyone but you, assignees who
// haven't done it pre-ticked, one summary toast), a photo avatar opens larger (initials don't; the tap never reaches the row), View
// details in Household rows, and the shorter notification texts. Real Worker in Miniflare (port 8843), fake push devices. (The past-due notification text is asserted in t103 E5.)
const { chromium } = require('playwright');
const crypto = require('crypto');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const req = require('module').createRequire(SERVER_DIR + '/package.json');
const webpush = req('web-push');
const ece = req(req.resolve('http_ece', { paths: [req.resolve('web-push')] }));
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8843';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const TINY = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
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
      localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: profs[0][0], profiles: profs.map(([id, name, , av]) => ({ id, name, avatar: av || { type: 'emoji', emoji: '', color: '#6366f1' } })) }));
      for (const [id, , d] of profs) localStorage.setItem('dailyTracker:data:' + id, JSON.stringify(d));
    }
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    localStorage.setItem('dailyTracker:assignMore', '1'); // review 17: the full Assign to controls open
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
const dlg = (p) => text(p, '.sheet-root.open .sheet');
const clickDlg = async (p, label) => { const b = p.locator(`.sheet-root.open button:text-is("${label}")`).last(); await b.waitFor({ timeout: 8000 }); await b.click(); await p.waitForTimeout(250); };
const waitDlg = (p, re) => waitFor(async () => re.test(await dlg(p)), 10000);
const closeSheets = (p) => p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
const tabBtn = (p, name) => p.locator(`.hh-switch button[role="tab"]:text-is("${name}")`);
const showTab = async (p) => { await p.waitForTimeout(400); }; // one Today list since the tabs went
const rowSel = (title) => `li.family-row[data-title="${title}"] .task-main`; // other people's rows and your own (one Today list)
const openDone = async (p) => { if ((await p.evaluate(() => document.querySelector('#done-toggle')?.getAttribute('aria-expanded'))) === 'false') { await p.locator('#done-toggle').click(); await p.waitForTimeout(200); } }; // checked-off rows sit in Done
const menuClick = async (p, title, label) => { await hold(p, rowSel(title)); await p.locator('.sheet-root.open .menu-item', { hasText: label }).first().click(); await p.waitForTimeout(500); };

// 2.0.0 (#171.11): Watch left the row menu (Follow lives in the details; swipes: left = Check off, Nudge…; right = Edit, View details).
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
const swipeBtns = async (p, title, dx) => { await swipe(p, rowSel(title), dx); return p.locator(`li.hh-row[data-title="${title}"] .sw-btn`).allInnerTexts().then((a) => a.map((x) => x.trim())); };
const nudgeSwipe = async (p, title) => { await swipe(p, rowSel(title), -100); await p.locator('.swipe-under.side-left .sw-btn', { hasText: 'Nudge' }).click(); await p.waitForTimeout(400); };
/** Watch an item / a person through the API (the menu entries are gone). */
const watchRow = (p, title, kinds) => p.evaluate(async ([t, k, d]) => { const W = await import('./js/watch.js'); const T = await import('./js/householdTab.js'); const r = T.dayRows(d).rows.find((x) => x.title === t); return await W.toggleItem(r, k); }, [title, kinds, TODAY]);
const setKindsRow = (p, title, kinds) => p.evaluate(async ([t, k, d]) => { const W = await import('./js/watch.js'); const T = await import('./js/householdTab.js'); const r = T.dayRows(d).rows.find((x) => x.title === t); return W.setKinds({ ref: W.targetOfRow(r).ref }, k); }, [title, kinds, TODAY]);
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
  const receivers = new Map(); // endpoint → { ua, auth, who }
  const pushed = [];           // { who, payload } as the fake push services got them
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8843, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey, VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
    outboundService: async (r) => {
      const body = Buffer.from(await r.arrayBuffer());
      const rc = receivers.get(r.url);
      let payload = null;
      try { payload = JSON.parse(ece.decrypt(body, { version: 'aes128gcm', privateKey: rc.ua, authSecret: rc.auth }).toString()); } catch { /* ignore */ }
      pushed.push({ who: rc?.who, payload });
      return new Response(null, { status: 201 });
    },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const addDevice = async (aid, name) => {
    const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
    const auth = crypto.randomBytes(16);
    const endpoint = `https://fcm.googleapis.com/fcm/send/${name}`;
    receivers.set(endpoint, { ua, auth, who: aid });
    await db.prepare('INSERT INTO devices (id, token_hash, endpoint, p256dh, auth, tz, created_at, updated_at, last_seen, account_id) VALUES (?1, ?2, ?3, ?4, ?5, \'UTC\', 1, 1, ?6, ?7)')
      .bind(name, 'x'.repeat(64), endpoint, b64u(ua.getPublicKey()), b64u(auth), Date.now(), aid).run();
  };
  const to = (aid, since = 0) => pushed.slice(since).filter((x) => x.who === aid);
  const browser = await chromium.launch();
  const syncAll = async (...pages) => { for (let i = 0; i < 3; i++) for (const p of pages) await syncNow(p); };

  // ===== Setup: O owns a household with members M and P =====
  const O = await openApp(browser, { profiles: [['po', 'Olive', data({ tasks: [task('o1', 'Owner chore')] })]] });
  const M = await openApp(browser, { profiles: [['pm', 'Max', data({ tasks: [task('m1', 'Late task', { time: '00:01' }), task('m2', 'Evening task', { time: '23:59' }), task('m3', 'Sweep'), task('m5', 'Water plants')] }), { type: 'photo', data: TINY }]] });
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
  await H(O.p, `return H.refresh();`);
  const dogs = await H(O.p, `return await F.saveItem({ kind: 'task', data: { title: 'Feed dogs', date: '${TODAY}', recur: { type: 'none' } }, who: ['${mid}'], mode: 'anyone', open: true });`);
  await H(O.p, `return await F.saveItem({ kind: 'task', data: { title: 'Pat family chore', date: '${TODAY}', recur: { type: 'none' } }, who: ['${pid_}'], mode: 'only' });`);
  const water = await H(O.p, `return await F.saveItem({ kind: 'task', data: { title: 'Water lawn', date: '${TODAY}', recur: { type: 'none' } }, who: ['${mid}'], mode: 'everyone' });`);
  await syncAll(O.p, M.p, P.p, O.p, P.p);
  for (const [aid, n] of [[oid, 'dev-owner'], [mid, 'dev-member']]) await addDevice(aid, n); // P has no push device on purpose
  await go(O.p, '#today'); await go(M.p, '#today'); await go(P.p, '#today');
  await showTab(O.p, 'Household'); await showTab(M.p, 'Household'); await showTab(P.p, 'Household');
  assert(await waitFor(async () => (await H(O.p, `return W.available();`)) === true && (await H(P.p, `return W.available();`)) === true, 15000), 'A0 Watch / Nudge available');

  // ===== #161: Anyone in the household can check it off =====
  const it = await H(O.p, `return F.itemById('${dogs}');`);
  assert(it.also === 'all' && it.loc === 'items' && it.mode === 'anyone' && it.who.length === 1 && it.who[0] === mid, 'A1 an item for ONE person with the switch on lives in the items space (open, anyone mode): ' + JSON.stringify({ o: it.open, l: it.loc, m: it.mode }));
  const it2 = await H(O.p, `return F.itemById('${water}');`);
  assert(!it2.also && it2.loc !== 'items' || it2.mode === 'everyone', 'A2 the same without the switch: not open (' + it2.loc + ' / ' + it2.mode + ')');
  assert(await waitFor(async () => (await P.p.locator('li.hh-row[data-title="Feed dogs"]').count()) === 1), 'A3 a member who isn\'t assigned sees the open item on Today');
  assert((await P.p.locator('li.hh-row[data-title="Water lawn"]').count()) === 0, 'A4 …and not the item that isn\'t open');
  const pPlan = await H(P.p, `const e = F.dayEntries('${TODAY}'); return { n: [...e.mine, ...e.group].map((x) => x.item.title), can: F.canTick([...e.mine, ...e.group].find((x) => x.item.title === 'Feed dogs')) };`);
  assert(pPlan.can === true && !pPlan.n.includes('Water lawn'), 'A5 the member can tick it (canTick): ' + JSON.stringify(pPlan));
  // Watch it, then P ticks it.
  await watchRow(O.p, 'Feed dogs', null); await O.p.waitForTimeout(500);
  assert(await waitFor(async () => (await db.prepare('SELECT COUNT(*) n FROM watches WHERE watcher = ?1').bind(oid).first()).n >= 1, 15000), 'A6 the owner watches it');
  const b0 = pushed.length;
  await menuClick(P.p, 'Feed dogs', 'Check off');
  assert(await waitFor(async () => (await P.p.locator('li.hh-row[data-title="Feed dogs"].done').count()) === 1), 'A7 the member checked it off');
  assert(/Done by you/.test(await text(P.p, 'li.hh-row[data-title="Feed dogs"]')), 'A8 the row says who did it (to the one who did): ' + await text(P.p, 'li.hh-row[data-title="Feed dogs"]'));
  await syncAll(P.p, O.p, M.p);
  assert(await waitFor(async () => /Done by Pat|Done by hhpartner/.test(await text(O.p, 'li.hh-row[data-title="Feed dogs"]')), 12000), 'A9 the owner sees "Done by <name>": ' + await text(O.p, 'li.hh-row[data-title="Feed dogs"]'));
  assert(await waitFor(async () => /Done by/.test(await M.p.locator('li.family-row', { hasText: 'Feed dogs' }).first().textContent())), 'A10 and so does the assignee (their own row)');
  assert(await waitFor(async () => to(oid, b0).length === 1, 15000), 'A11 the watcher got ONE push');
  let sh = await swPush(O.p, to(oid, b0)[0].payload);
  assert(sh[0].title === '✓ Feed dogs' && /^Completed by /.test(sh[0].body), 'A12 (#170) done notification: title "✓ <item>", body "Completed by <name>": ' + JSON.stringify([sh[0].title, sh[0].body]));
  assert(sh[0].title.length <= 30, 'A12b the title fits ~30 characters on an iPhone');
  // Un-check by the member (back on).
  await menuClick(P.p, 'Feed dogs', 'Mark not done');
  assert(await waitFor(async () => (await P.p.locator('li.hh-row[data-title="Feed dogs"].done').count()) === 0), 'A13 and back');

  // Turning the switch off is a move: confirm + Undo.
  await H(O.p, `const e = F.itemById('${dogs}'); window.__mv = F.saveItem({ entry: e, kind: 'task', data: e.item, who: e.who, mode: 'anyone', open: false });`);
  await waitDlg(O.p, /Make “Feed dogs” only for the person it’s assigned to\?/);
  await clickDlg(O.p, 'Move');
  await O.p.evaluate(() => window.__mv); await O.p.waitForTimeout(500);
  const mv = await H(O.p, `return F.itemById('${dogs}');`);
  assert(mv && !mv.also && mv.loc !== 'items' && mv.mode === 'only', 'B1 switch off: the item moved to the person\'s account (' + (mv && mv.loc) + ')');
  assert(/back to its assigned person/.test(await toastText(O.p)), 'B2 a toast with Undo: ' + await toastText(O.p));
  await syncAll(O.p, P.p);
  assert(await waitFor(async () => (await P.p.locator('li.hh-row[data-title="Feed dogs"]').count()) === 0), 'B3 the other member no longer sees it');
  await O.p.locator('#toasts button:has-text("Undo")').click(); await O.p.waitForTimeout(800);
  const un = await H(O.p, `return F.itemById('${dogs}');`);
  assert(un && un.also === 'all' && un.loc === 'items', 'B4 Undo puts it back, open, in the items space');
  // Turning it on for the other item (water lawn) and cancelling the confirm changes nothing.
  await H(O.p, `const e = F.itemById('${water}'); window.__mv2 = F.saveItem({ entry: e, kind: 'task', data: e.item, who: e.who, mode: 'anyone', open: true });`);
  await waitDlg(O.p, /Make “Water lawn” a household task\?/);
  await clickDlg(O.p, 'Cancel');
  await O.p.evaluate(() => window.__mv2); await O.p.waitForTimeout(300);
  assert((await H(O.p, `return F.itemById('${water}').also;`)) === null, 'B5 cancelling the confirm leaves the item as it was');
  // M1: moving an item to open keeps WHO did the past check-offs (not the owner who moved it).
  await H(M.p, `const e = F.dayEntries('${TODAY}'); const x = [...e.mine, ...e.group].find((y) => y.item.title === 'Water lawn'); await F.setCount(x, 1);`);
  await syncAll(M.p, O.p, M.p, O.p);
  await H(O.p, `const e = F.itemById('${water}'); window.__mv3 = F.saveItem({ entry: e, kind: 'task', data: e.item, who: e.who, mode: 'anyone', open: true });`);
  await waitDlg(O.p, /Make “Water lawn” a household task\?/);
  await clickDlg(O.p, 'Move');
  await O.p.evaluate(() => window.__mv3); await O.p.waitForTimeout(500);
  const wby = await H(O.p, `const e = F.dayEntries('${TODAY}'); const x = [...e.mine, ...e.group].find((y) => y.item.title === 'Water lawn'); return { open: !!x.also, done: x.done, by: x.doneBy };`);
  assert(wby.open && wby.done && wby.by.length === 1 && wby.by[0] === mid, 'B6 (M1/L1) the check-off carried over still names Max, not the owner who moved it: ' + JSON.stringify(wby));
  await syncAll(O.p, M.p, P.p, O.p);

  // ===== #162: the Nudge… picker =====
  await go(O.p, '#today'); await showTab(O.p, 'Household');
  assert(await waitFor(async () => (await O.p.locator('li.hh-row[data-title="Feed dogs"]').count()) === 1), 'C0 the owner sees the item again');
  await hold(O.p, rowSel('Feed dogs'));
  let mi = await menuItems(O.p);
  assert(mi.includes('View details') && !mi.some((x) => /Nudge/.test(x)), 'C1 (#171.11) the menu has View details and no Nudge: ' + mi.join('|'));
  await closeSheets(O.p);
  await nudgeSwipe(O.p, 'Feed dogs');
  const names = await O.p.locator('.hh-nudge-row .hh-choose-name').allInnerTexts();
  assert(names.length === 2 && !names.includes('hhowner') && names.includes('Max') && names.includes('Pat'), 'C2 everyone but you is listed: ' + names.join(','));
  assert(await O.p.locator(`.hh-nudge-row[data-aid="${mid}"] input`).isChecked() && !(await O.p.locator(`.hh-nudge-row[data-aid="${pid_}"] input`).isChecked()), 'C3 the assignee who hasn\'t done it is pre-ticked, the others are not');
  await O.p.locator(`.hh-nudge-row[data-aid="${pid_}"] input`).check();
  const nb = pushed.length;
  await O.p.locator('#hh-nudge-send').click(); await O.p.waitForTimeout(1200);
  const tt = await toastText(O.p);
  assert(/Nudged Max/.test(tt) && /Pat hasn’t turned on notifications/.test(tt), 'C4 ONE summary toast says who got it and who didn\'t: ' + tt);
  assert(to(mid, nb).length === 1 && to(pid_, nb).length === 0, 'C5 one push each to the picked people that have a device');
  sh = await swPush(M.p, to(mid, nb)[0].payload);
  assert(sh[0].title === 'hhowner nudged you' && sh[0].body === 'Feed dogs', 'C6 (#170) nudge: title "<owner> nudged you", body = the item: ' + JSON.stringify([sh[0].title, sh[0].body]));
  // Nothing to pre-tick when the item is done (by anyone).
  await H(P.p, `const e = F.dayEntries('${TODAY}'); const x = [...e.mine, ...e.group].find((y) => y.item.title === 'Feed dogs'); await F.setCount(x, 1);`);
  await syncAll(P.p, O.p);
  assert(await waitFor(async () => (await O.p.locator('li.hh-row[data-title="Feed dogs"].done').count()) === 1, 12000), 'C7 done again (by Pat)');
  await O.p.evaluate(async () => (await import('./js/rowSwipe.js')).closeOpenRow());
  assert((await swipeBtns(O.p, 'Feed dogs', -100)).every((x) => !/Nudge/.test(x)), 'C7b (#171.11) a done row has no Nudge swipe');
  await O.p.evaluate(async () => (await import('./js/rowSwipe.js')).closeOpenRow());
  await O.p.evaluate(async () => { const W = await import('./js/watch.js'); const T = await import('./js/householdTab.js'); const d = (await import('./js/dates.js')).todayKey(); const r = T.dayRows(d).rows.find((x) => x.title === 'Feed dogs'); T.openNudgePicker(r); });
  await O.p.waitForTimeout(400);
  assert((await O.p.locator('.hh-nudge-row input:checked').count()) === 0 && await O.p.locator('#hh-nudge-send').isDisabled(), 'C8 a finished item pre-ticks nobody; Send is off until someone is picked');
  await closeSheets(O.p);
  assert((await H(M.p, `return F.model().role;`)) === 'member' && !(await swipeBtns(M.p, 'Feed dogs', -100)).some((y) => /Nudge/.test(y)), 'C9 members have no Nudge…');

  // ===== #169: View details =====
  await hold(O.p, rowSel('Feed dogs'));
  await O.p.locator('.sheet-root.open .menu-item', { hasText: 'View details' }).first().click(); await O.p.waitForTimeout(600);
  assert(await waitFor(async () => (await O.p.locator('.family-details').count()) === 1 && /Feed dogs/.test(await text(O.p, '.task-view-sheet')) && /Everyone in the household can check it off/.test(await text(O.p, '.task-view-sheet'))), 'D1 a family row opens the same details card as its notification');
  assert((await O.p.locator('.family-details .fd-done-row[data-done="true"]').count()) === 1 && /Done by/.test(await O.p.textContent('.family-details')) && /Done · \d/.test(await O.p.textContent('.family-details .fd-done-row')), 'D1b done once: who did it and when');
  await closeSheets(O.p);
  await hold(M.p, rowSel('Feed dogs'));
  await M.p.locator('.sheet-root.open .menu-item', { hasText: 'View details' }).first().click(); await M.p.waitForTimeout(600);
  assert(await M.p.locator('.family-details').count() === 1 && await M.p.locator('.task-view-sheet .btn.primary:has-text("Edit")').count() === 0, 'D2 a member gets the read-only card (no Edit)');
  await closeSheets(M.p);
  // ===== #163: a photo avatar opens larger =====
  await go(O.p, '#today'); await showTab(O.p, 'Household'); await openDone(O.p); // Feed dogs is checked off
  const photo = O.p.locator('li.hh-row[data-title="Feed dogs"] .avatar.photo.avatar-zoom');
  assert(await waitFor(async () => (await photo.count()) === 1), 'E1 Max\'s photo avatar in a Household row is tappable');
  await photo.click(); await O.p.waitForTimeout(300);
  assert(await O.p.locator('.avatar-viewer .avatar-viewer-img').isVisible() && (await O.p.locator('.sheet-root.open').count()) === 0, 'E2 it opens the viewer and the tap did NOT open the row\'s menu');
  await O.p.locator('.avatar-viewer-close').click(); await O.p.waitForTimeout(200);
  assert((await O.p.locator('.avatar-viewer').count()) === 0, 'E3 Close dismisses it');
  await photo.click(); await O.p.waitForTimeout(200);
  await O.p.locator('.avatar-viewer').click({ position: { x: 5, y: 5 } }); await O.p.waitForTimeout(200);
  assert((await O.p.locator('.avatar-viewer').count()) === 0, 'E4 a tap dismisses it');
  assert((await photo.getAttribute('role')) === 'button' && (await photo.getAttribute('tabindex')) === '0', 'E2b (L9) the photo is focusable and a button');
  await photo.focus(); await O.p.keyboard.press('Enter'); await O.p.waitForTimeout(200);
  assert(await O.p.locator('.avatar-viewer').count() === 1, 'E2c Enter opens it');
  await O.p.keyboard.press('Escape'); await O.p.waitForTimeout(200);
  assert((await O.p.locator('li.hh-row[data-title="Pat family chore"] .avatar-zoom').count()) === 0, 'E5 an avatar without a photo (initials) isn\'t tappable');
  await O.p.locator('li.hh-row[data-title="Pat family chore"] .hh-who .avatar').click(); await O.p.waitForTimeout(250);
  assert((await O.p.locator('.avatar-viewer').count()) === 0, 'E6 tapping initials opens nothing');
  // Assign to list: the tap opens the viewer and does not toggle the checkbox.
  await H(O.p, `const f = await import('./js/forms.js'); f.openTaskForm();`); await O.p.waitForTimeout(600);
  const chk = O.p.locator(`.assign-row[data-aid="${mid}"]`);
  const was = await chk.isChecked();
  await O.p.locator('.assign-row[data-aid=\"' + mid + '\"] .avatar-zoom').click(); await O.p.waitForTimeout(250);
  assert(await O.p.locator('.avatar-viewer').count() === 1 && (await chk.isChecked()) === was, 'E7 in Assign to the photo opens the viewer without ticking the person');
  await O.p.keyboard.press('Escape'); await O.p.waitForTimeout(200);
  assert(await O.p.locator('.avatar-viewer').count() === 0, 'E8 Escape closes the viewer');
  await closeSheets(O.p);
  // Settings › Household: the people list.
  await go(O.p, '#settings/household');
  assert(await waitFor(async () => (await O.p.locator('.hh-person.acct-nav .avatar.avatar-zoom').count()) >= 1, 8000), 'E9 Settings › Household: a person\'s photo is tappable');
  await O.p.locator('.hh-person.acct-nav .avatar.avatar-zoom').first().click(); await O.p.waitForTimeout(250);
  assert(await O.p.locator('.avatar-viewer').count() === 1 && /household$/.test(await O.p.evaluate(() => location.hash)), 'E10 it opens the viewer and the row (a button to the person page) did not navigate');
  await O.p.locator('.avatar-viewer-close').click();

  // ===== F. A check-off after the item's day still tells followers (2.7.1) =====
  const YDAY = keyOf(new Date(Date.now() - 86400000));
  const nW = async () => (await db.prepare('SELECT COUNT(*) n FROM watches WHERE watcher = ?1').bind(oid).first()).n;
  const w0 = await nW();
  await H(O.p, `return await F.saveItem({ kind: 'task', data: { title: 'Late chore', date: '${YDAY}', recur: { type: 'none' } }, who: ['${mid}'], mode: 'anyone' });`);
  await syncAll(O.p, M.p);
  assert(await waitFor(async () => { await H(O.p, `await W.sync({ force: true });`); return (await nW()) > w0; }, 20000), 'F1 the owner follows the new item');
  const b1 = pushed.length;
  const lr = await H(M.p, `const e = F.dayEntries('${YDAY}').mine.find((x) => x.item.title === 'Late chore'); return e ? await F.setCount(e, 1) : 'none';`);
  assert(lr === true, 'F2 the member checks off yesterday’s task: ' + JSON.stringify(lr));
  await syncAll(M.p, O.p);
  assert(await waitFor(async () => to(oid, b1).length === 1, 15000), 'F3 the owner who follows it is told: ' + to(oid, b1).length);
  sh = await swPush(O.p, to(oid, b1)[0].payload);
  assert(sh[0].title === '✓ Late chore', 'F4 the notice names it: ' + JSON.stringify(sh[0]));

  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
