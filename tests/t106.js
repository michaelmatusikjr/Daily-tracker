const __ROOT = require('path').resolve(__dirname, '..');
// 1.46.0 (BACKLOG #168): per-watch choice (Done / Past due / Both), a person watch also hears about family items (one
// notification even with an item watch too), owners checking off an "Everyone does it" item for someone else. Real Worker in
// Miniflare (port 8844) with fake push devices; owner O, members M and P.
const { chromium } = require('playwright');
const crypto = require('crypto');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const req = require('module').createRequire(SERVER_DIR + '/package.json');
const webpush = req('web-push');
const ece = req(req.resolve('http_ece', { paths: [req.resolve('web-push')] }));
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8844';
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
const showTab = async (p) => { await p.waitForTimeout(400); }; // one Today list since the tabs went
const rowSel = (title) => `li.family-row[data-title="${title}"] .task-main`; // other people's rows and your own (one Today list)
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
const setKindsRow = (p, title, kinds) => p.evaluate(async ([t, k, d]) => { const W = await import('./js/watch.js'); const T = await import('./js/householdTab.js'); const r = T.dayRows(d).rows.find((x) => x.title === t); const x = W.targetOfRow(r); return W.setKinds({ ref: x.ref }, k) || W.followItem(x.src.itemId, true, k); }, [title, kinds, TODAY]);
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
    modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8844, host: '127.0.0.1',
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
  const M = await openApp(browser, { profiles: [['pm', 'Max', data({ tasks: [task('m1', 'Late task', { time: '00:01' }), task('m2', 'Evening task', { time: '23:59' }), task('m3', 'Sweep'), task('m5', 'Water plants')] })]] });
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
  await H(O.p, `await F.saveItem({ kind: 'task', data: { title: 'Brush teeth', date: '${TODAY}', recur: { type: 'none' } }, who: ['${oid}', '${mid}'], mode: 'everyone' });
    for (const [t, tm] of [['Late task', '00:01'], ['Evening task', '23:59'], ['Sweep', null], ['Water plants', null]]) await F.saveItem({ kind: 'task', data: { title: t, date: '${TODAY}', time: tm, recur: { type: 'none' } }, who: ['${mid}'], mode: 'only' });
    await F.saveItem({ kind: 'task', data: { title: 'Feed the dog', date: '${TODAY}', recur: { type: 'none' } }, who: ['${mid}', '${pid_}'], mode: 'anyone' });`);
  await syncAll(O.p, M.p, P.p, O.p);
  for (const [aid, n] of [[oid, 'dev-owner'], [mid, 'dev-member'], [pid_, 'dev-partner']]) await addDevice(aid, n);
  await go(O.p, '#today'); await go(M.p, '#today');
  await showTab(O.p, 'Household'); await showTab(M.p, 'Household');
  assert(await waitFor(async () => (await H(O.p, `return W.available();`)) === true && (await H(M.p, `return W.available();`)) === true, 15000), 'A1 Watch is available');
  assert(await waitFor(async () => (await O.p.locator('li.hh-row').count()) >= 5), 'A2 the owner\'s Today lists other people\'s household items');
  const famDone = (title) => H(M.p, `const e = F.dayEntries('${TODAY}'); const x = [...e.mine, ...e.group].find((y) => y.item.title === a); await F.setCount(x, x.target);`, title);
  const wkinds = async (title) => { await hold(O.p, rowSel(title)); const mi = await menuItems(O.p); await closeSheets(O.p); return mi; };
  const dbKinds = async () => (await db.prepare('SELECT kinds, scope FROM watches WHERE watcher = ?1 AND id IN (SELECT value FROM json_each(?2)) ORDER BY id').bind(oid, JSON.stringify(((await H(O.p, 'return W.watchList();')) || []).map((w) => w.id))).all()).results.map((r) => r.scope + ':' + r.kinds).sort().join(' '); // the watch list's own entries (2.4.0: owners also follow household items automatically)

  // ===== Per-watch choice =====
  await watchRow(O.p, 'Late task', ['done']);
  // Wait for the save itself (a fixed sleep raced it under load).
  let wl = await waitFor(async () => { const w = await H(O.p, `return S.getHhPrefs().watches;`); return w && w.length ? w : null; }, 20000);
  assert(wl && wl.length === 1 && wl[0].kinds.join() === 'done', 'B2 "Done" is saved as the watch kinds: ' + JSON.stringify(wl && wl[0] && wl[0].kinds));
  assert(await waitFor(async () => (await dbKinds()) === 'item:["done"]', 15000), 'B4 the server holds a done-only entry (a timed item, no past-due rule): ' + await dbKinds());
  const b0 = pushed.length;
  await famDone('Late task');
  assert(await waitFor(async () => to(oid, b0).length === 1, 15000), 'B5 a done watch notifies when the item is done');
  // change to Past due only
  await setKindsRow(O.p, 'Late task', ['pastdue']); await O.p.waitForTimeout(500);
  // Under load the app has often moved the watch to Follow by now (migrateItemWatches): the choice is in one of the two.
  const held = await H(O.p, `const w = (S.getHhPrefs().watches || [])[0], f = H.tabPrefs().follow || []; return w ? [w.kinds] : f.filter((x) => x.on).map((x) => x.kinds);`);
  assert(held.length === 1 && held[0].join() === 'pastdue', 'B8 changed to Past due without turning the watch off');
  // Evening task: past-due only; the server must not notify on done
  await watchRow(O.p, 'Evening task', ['pastdue']); await O.p.waitForTimeout(500);
  // The app may have moved the watch to Follow by now (migrateItemWatches): the server holds it either way.
  const allKinds = async () => (await db.prepare("SELECT kinds FROM watches WHERE watcher = ?1 AND scope = 'item'").bind(oid).all()).results.map((r) => r.kinds);
  assert(await waitFor(async () => (await allKinds()).includes('["pastdue"]'), 15000), 'B9 the server holds a past-due-only entry with its rule: ' + await allKinds());
  const pdRows = (await db.prepare("SELECT rule, enc FROM watches WHERE watcher = ?1 AND kinds = '[\"pastdue\"]'").bind(oid).all()).results;
  assert(pdRows.some((r) => JSON.parse(r.rule).time === '23:59' && r.enc), 'B10 rule and ciphertext are there');
  const b1 = pushed.length;
  await famDone('Evening task');
  await sleep(2500);
  assert(to(oid, b1).length === 0, 'B11 a past-due-only watch does not notify when the item is done');
  const wdn = await db.prepare("SELECT COUNT(*) n FROM watch_done WHERE watcher = ?1 AND kind = 'done'").bind(oid).first();
  assert(wdn.n >= 1, 'B12 but the completion is still noted (it cancels the past-due push)');
  await closeSheets(O.p);

  // L4: an item with no time can't be past due
  assert((await O.p.evaluate(async ([d]) => { const W = await import('./js/watch.js'); const T = await import('./js/householdTab.js'); return W.canBePastDue(T.dayRows(d).rows.find((x) => x.title === 'Sweep')); }, [TODAY])) === false, 'B13 an item with no time can\'t be past due');

  // ===== Person watch hears about family items =====
  await H(O.p, `return await W.togglePerson('${mid}', 'Max', ['done', 'pastdue']);`); await O.p.waitForTimeout(500);
  assert(await waitFor(async () => (await H(O.p, `return S.getHhPrefs().watches.some((w) => w.scope === 'person' && w.kinds.join() === 'done,pastdue');`)) === true), 'C1 the person watch defaults to Both');
  assert(await waitFor(async () => (await db.prepare("SELECT COUNT(*) n FROM watches WHERE watcher = ?1 AND scope = 'person'").bind(oid).first()).n === 2, 15000), 'C2 it reached the server (habits + tasks entries)');
  const b2 = pushed.length;
  await famDone('Water plants');
  await waitFor(async () => to(oid, b2).length >= 1, 15000);
  const b3 = pushed.length;
  await H(M.p, `const F2 = await import('./js/family.js'); const e = F2.dayEntries('${TODAY}'); const x = [...e.mine, ...e.group].find((y) => y.item.title === 'Feed the dog'); await F2.setCount(x, x.target);`);
  assert(await waitFor(async () => to(oid, b3).length === 1, 15000), 'C3 an Anyone family item M completes notifies O who watches M as a person');
  let sh = await swPush(O.p, to(oid, b3)[0].payload);
  assert(sh.length === 1 && sh[0].title === '✓ Feed the dog' && sh[0].body === 'Completed by Max', 'C4 the real service worker reads it: ' + JSON.stringify(sh[0]));
  // M1: a second family item the same person finishes the same day notifies the person watcher again
  await H(O.p, `await F.saveItem({ kind: 'task', data: { title: 'Walk the dog', date: '${TODAY}', recur: { type: 'none' } }, who: ['${mid}', '${pid_}'], mode: 'anyone' });`);
  await syncAll(O.p, M.p, O.p, M.p);
  const b3b = pushed.length;
  await H(M.p, `const F2 = await import('./js/family.js'); const e = F2.dayEntries('${TODAY}'); const x = [...e.mine, ...e.group].find((y) => y.item.title === 'Walk the dog'); await F2.setCount(x, x.target);`);
  assert(await waitFor(async () => to(oid, b3b).length === 1, 15000), 'C4b a second family item by the same person the same day still notifies the person watcher');
  // an item watch on the same family item too → still one notification
  await watchRow(O.p, 'Brush teeth', null); await O.p.waitForTimeout(500);
  assert(await waitFor(async () => (await db.prepare("SELECT COUNT(*) n FROM watches WHERE watcher = ?1 AND scope = 'item' AND keyring LIKE 'hk:%'").bind(oid).first()).n >= 1, 15000), 'C5 O also watches the Everyone item (2.4.0: and every older household item it follows by default)');
  const b4 = pushed.length;
  await H(M.p, `const F2 = await import('./js/family.js'); const e = F2.dayEntries('${TODAY}'); const x = [...e.mine, ...e.group].find((y) => y.item.title === 'Brush teeth'); await F2.setCount(x, x.target);`);
  assert(await waitFor(async () => to(oid, b4).length >= 1, 15000), 'C6 completing the watched family item notifies O');
  await sleep(1500);
  const got = to(oid, b4);
  assert(new Set(got.map((x) => x.payload.tag)).size === 1, 'C7 an item watch plus a person watch for one completion share one notification tag (the device shows one): ' + got.map((x) => x.payload.tag).join(','));
  assert(!to(mid, b4).length, 'C8 never the sender');

  // ===== Check off for someone else (owners) =====
  await hold(M.p, rowSel('Brush teeth'));
  assert(!(await menuItems(M.p)).some((x) => /Check off for/.test(x)), 'D1 a member has no Check off for…');
  await closeSheets(M.p);
  await H(M.p, `const F2 = await import('./js/family.js'); const e = F2.dayEntries('${TODAY}'); const x = [...e.mine, ...e.group].find((y) => y.item.title === 'Brush teeth'); await F2.setCount(x, 0);`); // M un-checks to start clean
  await syncAll(M.p, O.p, M.p, O.p);
  await hold(O.p, rowSel('Brush teeth'));
  const mi = await menuItems(O.p);
  assert(mi.includes('Check off for…'), 'D2 an owner\'s menu on an Everyone item has Check off for…: ' + mi.join('|'));
  await closeSheets(O.p);
  await hold(O.p, rowSel('Feed the dog'));
  assert(!(await menuItems(O.p)).some((x) => /Check off for/.test(x)), 'D3 not on an Anyone item');
  await closeSheets(O.p);
  // P watches Max as a person: ticking for Max tells P
  const pr = await H(O.p, `return H.setRole('${pid_}', 'owner');`);
  assert(!pr?.err, 'D4a P becomes a second owner (only owners can watch a person): ' + JSON.stringify(pr));
  await syncAll(O.p, P.p, O.p, P.p);
  assert(await waitFor(async () => (await H(P.p, `return W.available();`)) === true, 15000), 'D4a2 P can watch');
  const pw = await H(P.p, `return await W.togglePerson('${mid}', 'Max');`);
  assert(pw === 'on', 'D4b P turns on a person watch: ' + JSON.stringify(pw));
  assert(await waitFor(async () => (await db.prepare("SELECT COUNT(*) n FROM watches WHERE watcher = ?1").bind(pid_).first()).n >= 1, 15000), 'D4 P watches Max');
  const b5 = pushed.length;
  await menuClick(O.p, 'Brush teeth', 'Check off for');
  const prow = O.p.locator('.hh-checkfor-row');
  assert(await prow.count() === 1 && /Max/.test(await prow.innerText()) && /Not done/.test(await prow.innerText()), 'D5 the picker lists the item\'s other people who haven\'t done it: ' + await prow.allInnerTexts());
  await prow.click(); await O.p.waitForTimeout(800);
  assert(/Checked off for Max/.test(await toastText(O.p)), 'D6 a toast confirms: ' + await toastText(O.p));
  assert(await waitFor(async () => (await H(O.p, `const e = F.dayEntries('${TODAY}'); const x = [...e.mine, ...e.group].find((y) => y.item.title === 'Brush teeth'); return x.doneBy.includes('${mid}');`)) === true), 'D7 Max counts as having done it (the layer accepts the owner\'s record)');
  assert(await O.p.locator('li.family-row[data-title="Brush teeth"] .hh-who-done, li.family-row[data-title="Brush teeth"] [class*="done"]').count() > 0, 'D8 the row shows who did it');
  assert(await waitFor(async () => to(pid_, b5).length >= 1, 15000), 'D9 ticking for Max tells P (who watches Max)');
  await syncAll(O.p, M.p, O.p);
  assert(await waitFor(async () => (await H(M.p, `const e = F.dayEntries('${TODAY}'); const x = [...e.mine, ...e.group].find((y) => y.item.title === 'Brush teeth'); return x.n >= x.target;`)) === true, 15000), 'D10 it syncs to Max\'s device as done');
  await menuClick(O.p, 'Brush teeth', 'Check off for');
  assert(/Done · tap to undo/.test(await O.p.locator('.hh-checkfor-row').innerText()), 'D11 the picker shows Max as done');
  await O.p.locator('.hh-checkfor-row').click(); await O.p.waitForTimeout(800);
  assert(await waitFor(async () => (await H(O.p, `const e = F.dayEntries('${TODAY}'); const x = [...e.mine, ...e.group].find((y) => y.item.title === 'Brush teeth'); return x.doneBy.includes('${mid}');`)) === false), 'D12 tapping again undoes it');
  await O.p.locator('#toasts .toast-action:last-child', { hasText: 'Undo' }).click(); await O.p.waitForTimeout(800);
  assert(await waitFor(async () => (await H(O.p, `const e = F.dayEntries('${TODAY}'); const x = [...e.mine, ...e.group].find((y) => y.item.title === 'Brush teeth'); return x.doneBy.includes('${mid}');`)) === true), 'D13 the removal has an Undo that puts the check-off back');

  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
