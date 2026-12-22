const __ROOT = require('path').resolve(__dirname, '..');
// Households stage 4b: Watch, "done" / "past due" notifications and Nudge (js/watch.js, server/src/watch.js, sw.js; SYNC.md ›
// Stage 4b as built). Real Worker in Miniflare (port 8842) with fake push devices that decrypt what the Worker sends. Owner O,
// members M and P. Covers: the Watch / Watch <person> / Nudge menu entries (owners and members), the watch list as the private
// record acct/hh/watches mirrored to the server as opaque tags (no names in the tables), M checking an item off → O's push is
// decrypted by the REAL service worker code with the keys the app published (and shows "<name> did <item>"), once per item
// and day, never to the sender; a past-due push from the server cron; a whole-person watch (done through the person tag and
// one past-due entry per timed item); Nudge (owners only, 3/h per person, mute from Settings › Household); who watches (a
// member sees who watches their items); the generic fallback notification when a push can't be read.
const { chromium } = require('playwright');
const crypto = require('crypto');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const req = require('module').createRequire(SERVER_DIR + '/package.json');
const webpush = req('web-push');
const ece = req(req.resolve('http_ece', { paths: [req.resolve('web-push')] }));
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8842';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = keyOf(new Date());
const YESTERDAY = keyOf(new Date(Date.now() - 86400000));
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
const showTab = async (p) => { await p.waitForTimeout(400); }; // one Today list since the tabs went
const rowSel = (title) => `li.family-row[data-title="${title}"] .task-main`; // other people's rows and your own (one Today list)
const prow = (id, title) => ({ kind: 'task', aid: MID, pid: 'pm', id, title, personName: 'Max' });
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

let MID = null;
(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const receivers = new Map(); // endpoint → { ua, auth, who }
  const pushed = [];           // { who, payload } as the fake push services got them
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8842, host: '127.0.0.1',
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
  const M = await openApp(browser, { profiles: [['pm', 'Max', data({ tasks: [task('m1', 'Late task', { time: '00:01' }), task('m2', 'Evening task', { time: '23:59' }), task('m3', 'Sweep'), task('m5', 'Water plants'), task('m6', 'Take out trash', { date: YESTERDAY })], habits: [{ id: 'mh', name: 'Stretch', color: '#6366f1', icon: '', goal: { type: 'check' }, schedule: { type: 'daily' }, createdAt: '2026-01-01', order: 1, archived: false }] })]] });
  const P = await openApp(browser, { profiles: [['pp', 'Pat', data({ tasks: [task('p1', 'Pat chore')] })]] });
  for (const [X, u, pid] of [[O, 'hhowner', 'po'], [M, 'hhmember', 'pm'], [P, 'hhpartner', 'pp']]) {
    await H(X.p, `await S.createAccount({ username: '${u}', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['${pid}']); await S.syncNow(); await S.syncNow();`);
  }
  const oid = (await syncSt(O.p)).accountId, mid = (await syncSt(M.p)).accountId, pid_ = (await syncSt(P.p)).accountId; MID = mid;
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
  await H(O.p, `await F.saveItem({ kind: 'task', data: { title: 'Brush teeth', date: '${TODAY}', recur: { type: 'none' } }, who: ['${oid}', '${mid}'], mode: 'everyone' });`);
  await H(O.p, `await F.saveItem({ kind: 'task', data: { title: 'Fam sweep', date: '${TODAY}', recur: { type: 'none' } }, who: ['${mid}'], mode: 'only' });`);
  await syncAll(O.p, M.p, P.p, O.p);
  for (const [aid, n] of [[oid, 'dev-owner'], [mid, 'dev-member'], [pid_, 'dev-partner']]) await addDevice(aid, n);
  await go(O.p, '#today'); await go(M.p, '#today');
  await showTab(O.p, 'Household'); await showTab(M.p, 'Household');
  assert(await waitFor(async () => (await H(O.p, `return W.available();`)) === true && (await H(M.p, `return W.available();`)) === true, 15000), 'A1 Watch is available to the owner and the member (server 1.11.0, household)');
  assert(await waitFor(async () => (await O.p.locator('li.hh-row[data-title="Fam sweep"]').count()) === 1) && (await O.p.locator('li.family-row:not(.hh-row)', { hasText: 'Brush teeth' }).count()) === 1, 'A2 the owner\'s Today lists other people\'s household items, and their own as ordinary rows');

  // ===== The menu =====
  await hold(O.p, rowSel('Fam sweep'));
  let mi = await menuItems(O.p);
  assert(mi.includes('View details') && !mi.some((x) => /Watch|Nudge|Hide/.test(x)), 'B1 (#171.11) the menu has no Watch, Nudge or Hide entries any more: ' + mi.join('|'));
  await closeSheets(O.p);
  let sb = await swipeBtns(O.p, 'Fam sweep', -100);
  assert(sb.length === 2 && /Check off/.test(sb[0]) && /Nudge/.test(sb[1]), 'B2 an owner\'s swipe left: inner Check off, outer Nudge…: ' + sb.join('|'));
  await O.p.evaluate(async () => (await import('./js/rowSwipe.js')).closeOpenRow());
  await O.p.waitForTimeout(400);
  assert(await M.p.locator('li.hh-row').count() === 0 && await M.p.locator('li.family-row', { hasText: 'Brush teeth' }).count() === 1, 'B3 a member\'s own household items are ordinary rows (no Nudge); member swipes on other people\'s rows: t111');

  // ===== Watch an item; the server holds opaque tags only =====
  // (#169: another person's personal items are no longer rows in the Household tab; the Watch API is driven directly)
  assert((await H(O.p, `return await W.toggleItem(a.r, a.k);`, { r: prow('m3', 'Sweep'), k: ['done'] })) === 'on', 'C1 watching a personal item of M turns on');
  const wl = (await H(O.p, `return S.getHhPrefs().watches;`)) || [];
  assert(wl.length === 1 && wl[0].scope === 'item' && wl[0].ref === 'pm/task/m3' && wl[0].kr === mid && wl[0].kinds.join() === 'done', 'C2 the watch list is a private record: ' + JSON.stringify(wl[0]));
  assert(await waitFor(async () => (await db.prepare("SELECT COUNT(*) n FROM watches WHERE watcher = ?1 AND id IN (SELECT value FROM json_each(?2))").bind(oid, JSON.stringify(await H(O.p, 'return W.watchList().map((w) => w.id);'))).first()).n === 1, 15000), 'C3 the watch reached the server (the watch list’s own entries; 2.4.0 owners also follow household items automatically)');
  const wrow = await db.prepare('SELECT * FROM watches WHERE watcher = ?1').bind(oid).first();
  assert(wrow.keyring === mid && wrow.tag.length === 43 && wrow.scope === 'item' && wrow.kinds === '["done"]' && wrow.epoch === 0, 'C4 an opaque tag under M\'s keyring (Sweep has no time: done only)');
  const all = JSON.stringify((await db.prepare('SELECT * FROM watches').all()).results);
  assert(!/Sweep|pm\/task/.test(all), 'C5 the server never sees the item or its name (not "m3": a random tag can hold those 2 letters)');

  // ===== M checks it off → O's push, read by the real service worker =====
  const b0 = pushed.length;
  // 2.4.1 upload first: while M's check-off can't reach the server, O gets no push; it goes out once the sync has carried it.
  await M.p.route('**/api/sync/push', (r) => r.abort());
  const tTick = Date.now();
  await H(M.p, `const A = await import('./js/actions.js'); A.toggleTask('m3', '${TODAY}');`);
  await sleep(4000);
  assert(to(oid, b0).length === 0, 'D0 (2.4.1) no done push while the check-off hasn\'t uploaded');
  await M.p.unroute('**/api/sync/push');
  await syncNow(M.p);
  assert(await waitFor(async () => to(oid, b0).length === 1, 15000), 'D1 O\'s device got ONE push when M checked the item off');
  assert((await db.prepare('SELECT COUNT(*) n FROM records WHERE account_id = ?1 AND t >= ?2').bind(mid, tTick).first()).n >= 1, 'D1b (2.4.1) the check-off was on the server before the push went out');
  assert(to(mid, b0).length === 0 && to(pid_, b0).length === 0, 'D2 not the sender, not a bystander');
  const p1 = to(oid, b0)[0].payload;
  assert(p1.hh && p1.hh.kr === mid && p1.hh.e === 0 && typeof p1.hh.enc === 'string' && p1.url === './#today' && !JSON.stringify(p1).includes('Sweep'), 'D3 the payload carries only ciphertext: ' + JSON.stringify(p1).slice(0, 120));
  let sh = await swPush(O.p, p1);
  assert(sh.length === 1 && sh[0].title === '✓ Sweep' && sh[0].body === 'Completed by Max' && new RegExp('/#open/hh/' + mid + '/pm/task/m3/' + TODAY + '$').test(sh[0].url), 'D4 (#157) the real service worker decrypts it: "' + (sh[0] && sh[0].title) + '" -> ' + (sh[0] && sh[0].url));
  await H(M.p, `const A = await import('./js/actions.js'); A.toggleTask('m3', '${TODAY}'); A.toggleTask('m3', '${TODAY}');`);
  await sleep(1500);
  assert(to(oid, b0).length === 1, 'D5 un-check and check again the same day: no second push');
  const wd = await db.prepare("SELECT COUNT(*) n FROM watch_done WHERE watcher = ?1 AND kind = 'done'").bind(oid).first();
  assert(wd.n === 1, 'D6 the server noted the completion for that watch and date');

  // ===== #157: the notification's link opens the item's details =====
  const link1 = await H(M.p, `return W.personalItemLink('${mid}', 'pm', 'task', 'm3', '${TODAY}');`);
  const ownBack = await H(M.p, `const m = await import('./js/householdTab.js'); return await m.openHhLink(a);`, link1);
  assert(ownBack === `#open/task/pm/m3/${TODAY}`, 'D7 for the person\'s own item the link becomes the ordinary reminder link: ' + ownBack);
  const link2 = await H(O.p, `return W.personalItemLink('${mid}', 'pm', 'task', 'm3', '${TODAY}');`);
  await H(O.p, `const m = await import('./js/householdTab.js'); return await m.openHhLink(a);`, link2);
  assert(await waitFor(async () => (await O.p.locator('.task-view-sheet').count()) === 1 && /Sweep/.test(await text(O.p, '.task-view-sheet'))), 'D8 an owner opening another person\'s item sees its details card');
  assert((await H(O.p, `return H.getOpenProfile()?.aid;`)) === mid, 'D9 that person\'s day is open behind it');
  await closeSheets(O.p);
  await H(O.p, `return H.closeProfile();`);
  await O.p.waitForTimeout(400);
  const famId = await H(O.p, `return F.dayEntries('${TODAY}').mine.concat(F.dayEntries('${TODAY}').group).find((e) => e.item.title === 'Brush teeth')?.id;`);
  await H(O.p, `const m = await import('./js/householdTab.js'); return await m.openHhLink(W.familyItemLink(a, '${TODAY}'));`, famId);
  assert(await waitFor(async () => (await O.p.locator('.task-view-sheet').count()) === 1 && /Brush teeth/.test(await text(O.p, '.task-view-sheet')) && /Everyone does it/.test(await text(O.p, '.task-view-sheet'))), 'D10 a family item opens its details card');
  await closeSheets(O.p);

  // ===== Past due: the server cron =====
  await H(O.p, `return await W.toggleItem(a.r, a.k);`, { r: prow('m2', 'Evening task'), k: ['done', 'pastdue'] });
  assert(await waitFor(async () => (await db.prepare("SELECT COUNT(*) n FROM watches WHERE watcher = ?1 AND id IN (SELECT value FROM json_each(?2))").bind(oid, JSON.stringify(await H(O.p, 'return W.watchList().map((w) => w.id);'))).first()).n === 2, 15000), 'E1 a second watch (a timed item) (the watch list’s own entries; 2.4.0 owners also follow household items automatically)');
  const pd = await db.prepare("SELECT * FROM watches WHERE watcher = ?1 AND kinds LIKE '%pastdue%'").bind(oid).first();
  assert(pd && pd.next_at > Date.now() && pd.enc && pd.enc.length > 24 && !/Evening/.test(JSON.stringify(pd)), 'E2 a past-due watch holds a rule and ciphertext only');
  const rule = JSON.parse(pd.rule);
  assert(rule.time === '23:59' && rule.recur.type === 'none' && rule.date === TODAY && rule.graceMin === 15, 'E3 the rule: ' + JSON.stringify(rule));
  const b1 = pushed.length;
  await (await mf.getWorker()).scheduled({ scheduledTime: new Date(pd.next_at + 20000), cron: '* * * * *' });
  assert(await waitFor(async () => to(oid, b1).length === 1, 10000), 'E4 the cron sent the past-due push to O');
  sh = await swPush(O.p, to(oid, b1)[0].payload);
  assert(sh[0].title === '⏰ Evening task' && /^Past due · Max · was due 23:59$/.test(sh[0].body) && /#open\/hh\/.+\/task\/m2\/today$/.test(sh[0].url), 'E5 the service worker shows "<item> is past due": ' + JSON.stringify(sh[0]));
  const b2 = pushed.length;
  await (await mf.getWorker()).scheduled({ scheduledTime: new Date(pd.next_at + 80000), cron: '* * * * *' });
  assert(to(oid, b2).length === 0, 'E6 never twice');

  // ===== Watch a whole person =====
  await H(O.p, `return await W.togglePerson('${mid}', 'Max', ['done', 'pastdue']);`);
  assert(await waitFor(async () => (await db.prepare("SELECT COUNT(*) n FROM watches WHERE watcher = ?1 AND scope = 'person'").bind(oid).first()).n === 2, 15000), 'F2 a person watch reached the server (one entry per kind: habits and tasks, #169)');
  const rows = (await db.prepare('SELECT id, scope, kinds FROM watches WHERE watcher = ?1').bind(oid).all()).results;
  assert(rows.some((r) => r.scope === 'item' && r.kinds === '["pastdue"]'), 'F3 expanded on this device into past-due entries for the person\'s timed items (' + rows.length + ' rows)');
  const b3 = pushed.length;
  await H(M.p, `const A = await import('./js/actions.js'); A.toggleTask('m5', '${TODAY}');`);
  assert(await waitFor(async () => to(oid, b3).length === 1, 15000), 'F4 anything the person finishes notifies the person watcher');
  sh = await swPush(O.p, to(oid, b3)[0].payload);
  assert(sh[0].title === '✓ Water plants' && sh[0].body === 'Completed by Max' && /#open\/hh\/.+\/task\/m5\//.test(sh[0].url), 'F5 "' + sh[0].title + '" -> ' + sh[0].url);
  const b4 = pushed.length;
  await H(M.p, `const A = await import('./js/actions.js'); A.toggleTask('m1', '${TODAY}');`);
  assert(await waitFor(async () => to(oid, b4).length >= 1, 15000), 'F6 the person watch also covers the timed item');
  await sleep(800);
  assert(to(oid, b4).length === 1, 'F7 a completion notifies a watcher once even when two watches match');
  // A check-off for an earlier day names that day (Mick, 2026-12-21): a habit logged for yesterday, a task finished late.
  const yWords = await M.p.evaluate((k) => new Date(k + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }), YESTERDAY);
  const b5 = pushed.length;
  await H(M.p, `const A = await import('./js/actions.js'); A.setHabitValue('mh', '${YESTERDAY}', 1);`);
  assert(await waitFor(async () => to(oid, b5).length === 1, 15000), 'F7b a habit checked off for yesterday notifies the person watcher');
  sh = await swPush(O.p, to(oid, b5)[0].payload);
  assert(sh[0].title === '✓ Stretch' && sh[0].body === 'Completed by Max for ' + yWords && new RegExp('/habit/mh/' + YESTERDAY + '$').test(sh[0].url), 'F7c the notice names the day it counts for: ' + JSON.stringify(sh[0]));
  const b6 = pushed.length;
  await H(M.p, `const A = await import('./js/actions.js'); A.toggleTask('m6', '${YESTERDAY}');`);
  assert(await waitFor(async () => to(oid, b6).length === 1, 15000), 'F7d a task finished late notifies the person watcher');
  sh = await swPush(O.p, to(oid, b6)[0].payload);
  assert(sh[0].title === '✓ Take out trash' && sh[0].body === 'Completed by Max for ' + yWords, 'F7e a task finished late names its due day: ' + JSON.stringify(sh[0]));
  // The owner checking an item off for M: the owner is the sender (not notified); the item watcher on the member's own account would be.
  await H(O.p, `return await W.toggleItem(a);`, prow('m3', 'Sweep'));
  assert(await waitFor(async () => (await H(O.p, `return S.getHhPrefs().watches.length;`)) === 2), 'F8 Stop watching removes it from the list');
  assert(await waitFor(async () => (await db.prepare("SELECT COUNT(*) n FROM watches WHERE watcher = ?1 AND tag = ?2").bind(oid, wrow.tag).first()).n === 0, 15000), 'F9 and from the server');

  // ===== Nudge =====
  // The details sheet a past-due notice opens has Nudge at the bottom right; it opens the same picker.
  const details = async (X, title) => { await X.p.evaluate(async ([t, d]) => { const F = await import('./js/family.js'), W = await import('./js/watch.js'), T = await import('./js/householdTab.js'); const x = F.dayEntries(d); await T.openHhLink(W.familyItemLink([...x.mine, ...x.group].find((e) => e.item.title === t).id, 'today')); }, [title, TODAY]); await X.p.waitForSelector('.family-details'); await X.p.waitForTimeout(500); };
  await details(O, 'Fam sweep');
  await O.p.setViewportSize({ width: 393, height: 852 }); await O.p.evaluate(() => { document.documentElement.dataset.theme = 'dark'; }); await O.p.waitForTimeout(300); await O.p.screenshot({ path: process.env.SHOT + '/sheet.png' });
  const foot = await O.p.evaluate(() => { const bs = [...document.querySelectorAll('.fd-foot .btn')], f = document.querySelector('.sheet-foot').getBoundingClientRect(), n = bs.at(-1).getBoundingClientRect(); return { names: bs.map((b) => b.textContent.trim()).join('|'), primary: bs.filter((b) => b.classList.contains('primary')).map((b) => b.id).join(), gap: Math.round(f.right - n.right), over: document.querySelector('.fd-foot').scrollWidth - document.querySelector('.fd-foot').clientWidth }; });
  assert(foot.names === 'Delete|Edit|Nudge' && foot.primary === 'fd-nudge' && foot.gap <= 24 && foot.over <= 0, 'N1 an open item for someone else: Nudge is the main button, at the bottom right: ' + JSON.stringify(foot));
  await O.p.locator('#fd-nudge').click(); await O.p.waitForTimeout(500);
  await O.p.screenshot({ path: process.env.SHOT + '/picker.png' });
  assert(await O.p.locator(`.hh-nudge-row[data-aid="${mid}"] input`).isChecked() && await O.p.locator('.family-details').count() === 0, 'N2 it opens the who-to-nudge list, that person ticked');
  await closeSheets(O.p);
  await details(M, 'Fam sweep');
  assert(await M.p.locator('#fd-nudge').count() === 0, 'N3 a member has no Nudge');
  await closeSheets(M.p);
  const can = await O.p.evaluate(async ([d, me]) => { const F = await import('./js/family.js'), N = await import('./js/hhNudge.js'); const x = F.dayEntries(d); const e = [...x.mine, ...x.group].find((y) => y.item.title === 'Fam sweep'); const mine = x.mine.find((y) => y.who.length === 1 && y.who[0] === me); const next = new Date(d + 'T12:00'); next.setDate(next.getDate() + 1); return [N.canNudge(e), N.canNudge({ ...e, date: next.toLocaleDateString('en-CA') }), mine ? N.canNudge(mine) : false]; }, [TODAY, oid]);
  assert(can.join() === 'true,false,false', 'N4 not for a later day or my own item: ' + can.join());
  const nudge = async (title) => { // #162: "Nudge…" opens the picker (the assignee is pre-ticked); send
    const b = pushed.length; await nudgeSwipe(O.p, title); const cb = O.p.locator(`.hh-nudge-row[data-aid="${mid}"] input`); if (!(await cb.isChecked())) await cb.check(); await O.p.locator('#hh-nudge-send').click(); await O.p.waitForTimeout(600); return b; };
  let nb = await nudge('Fam sweep');
  assert(/Nudged Max/.test(await toastText(O.p)) && to(mid, nb).length === 1, 'G1 Nudge sends the person a push');
  sh = await swPush(M.p, to(mid, nb)[0].payload);
  assert(sh[0].title === 'hhowner nudged you' && sh[0].body === 'Fam sweep' && /#open\/hhf\//.test(sh[0].url), 'G2 (#156) the person\'s service worker reads it under their own keyring: "' + sh[0].title + '" -> ' + sh[0].url);
  assert((await H(M.p, `return await W.nudge('${pid_}', 'x').then(() => null).catch((e) => e.code);`)) === 'NOT_OWNER', 'G3 a member cannot nudge');
  // Mute (Settings › Household, the member's own switch)
  await go(M.p, '#settings/household');
  assert(await waitFor(async () => /watch/i.test(await text(M.p, '#hh-watchers'))) && (await M.p.locator('#hh-nudge-switch').count()) === 0, 'G4 (#166) members have no "Let owners nudge me" switch');
  assert(/hhowner watches you and 2 of your items|hhowner watches you and 1 of your item/.test(await text(M.p, '#hh-watchers')) || await waitFor(async () => /hhowner watches/.test(await text(M.p, '#hh-watchers'))), 'H1 a member sees who watches: ' + await text(M.p, '#hh-watchers'));
  assert((await H(M.p, `return await W.setMuteNudges(true).then(() => null).catch((e) => e.code || e.message);`)) !== null, 'G5 (#166) a member can’t mute nudges');
  // A second nudge about the same item within 2 minutes asks first: Dismiss sends nothing, Nudge anyway sends.
  const again = async (label) => { await O.p.getByRole('button', { name: label }).click(); await O.p.waitForTimeout(600); };
  nb = await nudge('Fam sweep');
  const msg = await O.p.evaluate(() => document.querySelector('.dialog-msg')?.textContent ?? null);
  assert(msg === 'You just nudged Max to “Fam sweep” less than 2 minutes ago.', 'G6 a repeat within 2 minutes asks first: ' + msg);
  await again('Dismiss');
  assert(to(mid, nb).length === 0, 'G7 Dismiss sends nothing');
  nb = await nudge('Fam sweep'); await again('Nudge anyway');
  assert(to(mid, nb).length === 1 && /Nudged Max/.test(await toastText(O.p)), 'G7b Nudge anyway sends it');
  nb = await nudge('Fam sweep'); await again('Nudge anyway');
  assert(to(mid, nb).length === 1, 'G8 the third nudge still goes');
  nb = await nudge('Fam sweep'); await again('Nudge anyway');
  await waitFor(async () => /few times already/.test(await toastText(O.p)), 8000); // the refusal comes from the server (fastwait can't see it)
  assert(/few times already/.test(await toastText(O.p)) && to(mid, nb).length === 0, 'G9 the fourth within the hour is refused: ' + await toastText(O.p));

  // ===== A device that lacks data must not replace the server's list with a partial copy =====
  const nBefore = (await db.prepare('SELECT COUNT(*) n FROM watches WHERE watcher = ?1').bind(oid).first()).n;
  const r1 = await H(O.p, `
    const list = S.getHhPrefs().watches;
    const ghost = { ...list.find((w) => w.scope === 'item' && w.kinds.includes('pastdue')), id: 'ghostwatch1234567890a', ref: 'pm/task/not-pulled-yet' }; ghost.src = { ...ghost.src, itemId: 'not-pulled-yet' };
    S.setHhPref('watches', [...list, ghost]);
    const r = await W.sync({ force: true });
    S.setHhPref('watches', list);
    return r;`);
  assert(r1 === 'incomplete', 'J1 an item whose data this device lacks → the list is not sent: ' + r1);
  assert((await db.prepare('SELECT COUNT(*) n FROM watches WHERE watcher = ?1').bind(oid).first()).n === nBefore, 'J2 the server\'s list is untouched');

  // ===== Who watches (a member), and a person with no watchers =====
  const wo = await H(M.p, `return await W.whoWatches();`);
  assert(wo.watchers.length === 1 && wo.watchers[0].accountId === oid && wo.watchers[0].person === true && wo.watchers[0].items >= 1 && !JSON.stringify(wo).includes('tag'), 'H2 who watches M: ' + JSON.stringify(wo));
  assert(/hhowner watches you and \d+ of your items?\b/.test(W_line(wo.watchers[0])), 'H3 wording (2.4.0: household items followed per person count too): ' + W_line(wo.watchers[0]));
  assert((await H(P.p, `return (await W.whoWatches()).watchers.length;`)) === 0, 'H4 nobody watches P');

  // ===== The tap target inside the notice: only a relative #open/ hash is ever used =====
  const forged = async (url) => {
    const enc = await H(O.p, `return await W.seal(null, 'forge1', { title: 'T', body: 'B', url: a });`, url);
    return swPush(O.p, { hh: { kr: mid, e: 0, id: 'forge1', enc }, url: './#today' });
  };
  sh = await forged('https://evil.example/x');
  assert(sh.length === 1 && sh[0].title === 'T' && /\/#today$/.test(sh[0].url) && !/evil/.test(sh[0].url), 'K1 an absolute url inside the payload is ignored (the server\'s is used): ' + sh[0].url);
  sh = await forged('#today');
  assert(/\/#today$/.test(sh[0].url), 'K2 a hash that is not #open/… is ignored');
  sh = await forged('#open/../../x');
  assert(!/\.\./.test(sh[0].url), 'K3 a path-climbing #open url is ignored: ' + sh[0].url);
  sh = await forged('#open/task/pm/m3/' + TODAY);
  assert(/#open\/task\/pm\/m3\//.test(sh[0].url), 'K4 a valid #open/… url is used: ' + sh[0].url);

  // ===== The generic fallback =====
  sh = await swPush(O.p, { hh: { kr: 'z'.repeat(22), e: 0, id: 'abc', enc: 'AAAA' }, url: './#today', tag: 'x' });
  assert(sh.length === 1 && sh[0].title === 'Household update' && /Open Daily Tracker/.test(sh[0].body), 'I1 a household push this device holds no key for shows a generic notification');
  const good = to(oid, b1)[0].payload;
  sh = await swPush(O.p, { ...good, hh: { ...good.hh, enc: good.hh.enc.slice(0, -4) + 'AAAA' } });
  assert(sh.length === 1 && /^(A task you follow|.+’s task) is past due$/.test(sh[0].title), 'I2 a push that fails to decrypt shows the generic notification (naming whose task when known, #172 item 18), never an error: ' + sh[0].title);
  sh = await swPush(O.p, { hh: null, url: './#today' });
  assert(sh.length === 1, 'I3 a malformed push still shows a notification');

  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
function W_line(w) { const parts = []; if (w.person) parts.push('you'); if (w.items) parts.push(`${w.items} of your ${w.items === 1 ? 'item' : 'items'}`); return `${w.displayName || w.username} watches ${parts.join(' and ')}`; }
