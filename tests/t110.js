const __ROOT = require('path').resolve(__dirname, '..');
// #170: (1) assignment pushes on their own server route (POST /api/household/assign: one push per assignment, no Nudge limits or mute,
// sealed text read by the real sw.js); (2) the notification history (avatar menu > Notifications): the service worker and the in-app timers
// record, newest first, 7 days, cap 500, tap opens the item, text escaped, no unread marks. Real Worker in Miniflare (port 8848).
const { chromium } = require('playwright');
const crypto = require('crypto');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const req = require('module').createRequire(SERVER_DIR + '/package.json');
const webpush = req('web-push');
const ece = req(req.resolve('http_ece', { paths: [req.resolve('web-push')] }));
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8848';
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
const PHOTO = { type: 'photo', data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' };
const task = (id, title, extra = {}) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], createdAt: TODAY, order: 1, ...extra });
const habit = (id, name) => ({ id, name, color: '#6366f1', icon: '', goal: { type: 'check' }, schedule: { type: 'daily' }, createdAt: '2026-01-01', order: 1, archived: false });
const data = (o = {}, notifications = false) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications, timeFormat: '24' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });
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
const closeSheets = (p) => p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
const tabBtn = (p, name) => p.locator(`.hh-switch button[role="tab"]:text-is("${name}")`);
const showTab = async (p, name) => { await tabBtn(p, name).click(); await p.waitForTimeout(400); };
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
  const receivers = new Map();
  const pushed = [];
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8848, host: '127.0.0.1',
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

  // ===== Setup: O (owner) and M (member) in one household =====
  const O = await openApp(browser, { profiles: [['po', 'Olive', data({ tasks: [task('o1', 'Owner chore')] })]] });
  const M = await openApp(browser, { profiles: [['pm', 'Max', data({ tasks: [task('m3', 'Sweep')] }, true)]] });
  for (const [X, u, pid] of [[O, 'hhowner', 'po'], [M, 'hhmember', 'pm']]) {
    await H(X.p, `await S.createAccount({ username: '${u}', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['${pid}']); await S.syncNow(); await S.ensureKeyPair(); await S.syncNow();`);
  }
  const oid = (await syncSt(O.p)).accountId, mid = (await syncSt(M.p)).accountId;
  await H(O.p, `return H.createHousehold({ name: 'Smiths' });`);
  await syncAll(O.p);
  const inv = await H(O.p, `return H.makeInvite({ name: 'Max', role: 'member' });`);
  await H(M.p, `return H.acceptInvite(a);`, inv.link);
  await syncAll(O.p);
  await H(O.p, `return H.refresh();`);
  await H(O.p, `return H.confirmJoin(a);`, inv.id);
  await syncAll(M.p, O.p, M.p);
  await syncAll(O.p, M.p, O.p);
  await addDevice(oid, 'dev-owner'); await addDevice(mid, 'dev-member');
  assert(await waitFor(async () => (await H(O.p, `return W.available();`)) === true && (await H(M.p, `return W.available();`)) === true, 15000), 'S0 household push is available');

  // ===== Part 1: assignment push on its own route =====
  const rateKeys = async () => (await db.prepare('SELECT key FROM rate').all()).results.map((r) => r.key);
  const mk = (title) => H(O.p, `return await F.saveItem({ kind: 'task', data: { title: '${title}', date: '${TODAY}', time: '23:59', recur: { type: 'none' } }, who: ['${mid}'], mode: 'only' });`);
  const c0 = pushed.length;
  const idA = await mk('Water garden');
  assert(await waitFor(async () => to(mid, c0).length === 1, 20000), 'A1 M got a push when O assigned a task');
  const sh = await swPush(M.p, to(mid, c0)[0].payload);
  assert(sh.length === 1 && sh[0].title === 'hhowner assigned you' && sh[0].body === 'Water garden' && new RegExp('#open/hhf/' + idA + '/today$').test(sh[0].url) && /^assign:/.test(sh[0].tag || ''), 'A2 the real service worker shows "<creator> assigned you" / the task, opening the item: ' + JSON.stringify(sh[0]));
  const keys = await rateKeys();
  assert(keys.some((k) => k.startsWith(`assign:${oid}:`)) && !keys.some((k) => k.startsWith('nudge:') || k.startsWith('d:nudgeto:')), 'A3 the assign route used its own counters, not the nudge ones: ' + keys.join(','));
  // Four more in a row (the nudge limit is 3 an hour): every one arrives, one push each, and no failure toast.
  for (const t of ['Two', 'Three', 'Four', 'Five']) await mk(t);
  assert(await waitFor(async () => to(mid, c0).length === 5, 30000), 'A4 five assignments, five pushes, no Nudge limit (' + to(mid, c0).length + ')');
  assert(!/Couldn’t notify/.test(await toastText(O.p)), 'A5 no "Couldn\'t notify" toast');
  // A real failure (the server is offline for this call) still tells the owner.
  await O.p.route('**/api/household/assign', (r) => r.abort());
  await mk('Six');
  assert(await waitFor(async () => /Couldn’t notify|offline/i.test(await toastText(O.p)) || to(mid, c0).length === 5, 8000), 'A6 (route blocked: no extra push)');
  await O.p.unroute('**/api/household/assign');
  assert(to(mid, c0).length === 5, 'A7 nothing was delivered while the route failed');

  // ===== Part 2: notification history =====
  await go(M.p, '#today');
  await M.p.click('.avatar-btn'); await M.p.waitForSelector('.menu-items');
  assert((await text(M.p, '.menu-items')).includes('Notifications'), 'H1 the avatar menu has Notifications');
  await M.p.keyboard.press('Escape'); await closeSheets(M.p);
  // Show the assign push through the real worker (it records), plus a local-timer notification, a duplicate and hostile text.
  const hist = (p) => p.evaluate(async () => (await import('./js/notifyLog.js')).listNotifications());
  await closeSheets(M.p);
  await M.p.evaluate(async () => {
    window.Notification = class { constructor() {} }; // the in-app timers fall back to this without a service worker
    const n = await import('./js/notify.js');
    await n.showNotification('Reminder <b>x</b>', '<img src=x onerror=window.__xss=1> body', 'tag-local', './#open/task/pm/m3/' + new Date().toISOString().slice(0, 10));
    await n.showNotification('Daily Tracker', 'Notifications are working', 'test');
  });
  await sleep(300);
  const ev0 = await hist(M.p);
  assert(ev0.length === 2 && ev0.some((e) => e.title === 'Reminder <b>x</b>'), 'H2 the local notification is recorded, the Settings test one is not: ' + JSON.stringify(ev0.map((e) => e.title)));
  await swPush(M.p, to(mid, c0)[0].payload);
  await sleep(50);
  await swPush(M.p, to(mid, c0)[0].payload); // the same push again within minutes counts once
  const ev1 = await hist(M.p);
  assert(ev1.filter((e) => e.title === 'hhowner assigned you' && e.body === 'Water garden').length === 1 && ev1.length === 2, 'H3 the service worker records the push once: ' + ev1.length);
  assert(ev1[0].title === 'hhowner assigned you' && ev1[ev1.length - 1].title === 'Reminder <b>x</b>' || ev1[0].at >= ev1[1].at, 'H4 newest first');
  await swPush(M.p, to(mid, c0)[1].payload);
  // Hostile text must show as text.
  await M.p.evaluate(async () => { await (await import('./js/notifyLog.js')).recordNotification({ title: '<u>t</u>', body: '<img src=x onerror=window.__xss=1>', url: '', tag: 'x1' }); });
  // An old entry and a flood.
  await M.p.evaluate(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('dailyTracker-notifs', 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    await new Promise((res, rej) => { const t = db.transaction('log', 'readwrite'); const s = t.objectStore('log'); s.add({ id: 'oldone0001', at: Date.now() - 8 * 86400000, title: 'Old one', body: '', url: '', tag: 'old' }); s.add({ id: 'sixdays001', at: Date.now() - 6 * 86400000, title: 'Six days ago', body: '', url: '', tag: 'six' }); t.oncomplete = res; t.onerror = () => rej(t.error); }); db.close();
  });
  await M.p.click('.avatar-btn'); await M.p.waitForSelector('.menu-items');
  await M.p.locator('.menu-item:has-text("Notifications")').click();
  await M.p.waitForSelector('.notif-row');
  const rows = await M.p.evaluate(() => [...document.querySelectorAll('#notif-list .notif-row')].map((r) => ({ t: r.querySelector('.notif-title')?.textContent, b: r.querySelector('.notif-body')?.textContent, w: r.querySelector('.notif-time')?.textContent, btn: r.tagName === 'BUTTON' })));
  assert(!rows.some((r) => r.t === 'Old one') && rows.some((r) => r.t === 'Six days ago'), 'H5 entries older than 7 days are gone on open, newer ones stay: ' + rows.map((r) => r.t).join('|'));
  assert(await M.p.evaluate(async () => { const T = await import('./js/store.js'); return !Object.values(T.readProfileState('pm').nlog).some((e) => e.title === 'Old one'); }), 'H5b and deleted from the synced history');
  assert(rows.every((r) => /^[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2}/.test(r.w || '')), 'H6 each has a short time like "Dec 9, 7:12 PM": ' + rows[0]?.w);
  assert(rows[0].t === '<u>t</u>' && await M.p.evaluate(() => !document.querySelector('#notif-list u') && !window.__xss && !document.querySelector('#notif-list img')), 'H7 text is shown as text (newest first: the last one recorded is on top)');
  assert(rows.findIndex((r) => r.t === 'hhowner assigned you') < rows.findIndex((r) => r.t === 'Six days ago'), 'H8 newest first');
  assert(await M.p.evaluate(() => !document.querySelector('.notif-dot, .notif-badge, .unread, .avatar-btn .badge')), 'H9 no unread indicators');
  // Tap: the assigned entry opens the item's details (as the push does).
  await M.p.locator('#notif-list .notif-row:has(.notif-body:text-is("Water garden"))').first().click();
  assert(await waitFor(async () => (await M.p.locator('.family-details').count()) === 1 && /Water garden/.test(await text(M.p, '.task-view-sheet'))), 'H10 tapping an entry opens the item\'s details card');
  await closeSheets(M.p);

  // ===== Part 3: the history syncs; owners read it from the person's page =====
  await swPush(M.p, to(mid, c0)[3].payload);
  await M.p.evaluate(async () => (await import('./js/notifyLog.js')).flushNotifications());
  await syncAll(M.p, O.p, M.p, O.p);
  const mine = await M.p.evaluate(async () => { const T = await import('./js/store.js'); return Object.keys(T.readProfileState('pm').nlog).length; });
  const ownerSees = await waitFor(async () => (await O.p.evaluate(async (a) => { const mod = await import('./js/notifyLog.js'); return (await mod.listNotifications(a)).map((e) => e.body); }, mid)).length >= 3, 15000);
  assert(ownerSees, 'O1 the owner\'s device holds the member\'s history (' + mine + ' entries on M)');
  await go(O.p, '#settings/household/' + encodeURIComponent(mid)); await O.p.waitForSelector('#hh-person-notifs');
  await O.p.click('#hh-person-notifs'); await O.p.waitForSelector('#notif-list .notif-row');
  const orows = await O.p.evaluate(() => [...document.querySelectorAll('#notif-list .notif-row')].map((r) => ({ t: r.querySelector('.notif-title')?.textContent, b: r.querySelector('.notif-body')?.textContent, btn: r.tagName === 'BUTTON' })));
  assert(orows.some((r) => r.t === 'hhowner assigned you' && r.b === 'Water garden' && r.btn), 'O2 the owner sees what Max got, newest first, with the household item tappable: ' + JSON.stringify(orows.slice(0, 3)));
  assert(orows.filter((r) => /Reminder/.test(r.t || '')).every((r) => !r.btn), 'O3 an entry for Max\'s own (personal) item is shown but not tappable for the owner');
  await O.p.locator('#notif-list .notif-row:has(.notif-body:text-is("Water garden"))').first().click();
  assert(await waitFor(async () => (await O.p.locator('.family-details').count()) === 1), 'O4 tapping it opens the item\'s details');
  await closeSheets(O.p);
  // A member sees no such row for anyone.
  await go(M.p, '#settings/household/' + encodeURIComponent(oid)); await M.p.waitForTimeout(500);
  assert(await M.p.locator('#hh-person-notifs').count() === 0, 'O5 a member has no Notifications row for another person');
  // Old (7+ day) entries never show on the owner's side either.
  assert(!orows.some((r) => r.t === 'Old one'), 'O6 nothing older than 7 days');

  // The cap.
  const capN = await M.p.evaluate(async () => {
    const mod = await import('./js/notifyLog.js');
    const db = await new Promise((res, rej) => { const r = indexedDB.open('dailyTracker-notifs', 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    await new Promise((res, rej) => { const t = db.transaction('log', 'readwrite'); const s = t.objectStore('log'); for (let i = 0; i < 520; i++) s.add({ id: 'flood' + String(i).padStart(4, '0'), at: Date.now() - 3 * 86400000 - i * 1000, title: 'Flood ' + i, body: '', url: '', tag: 'f' + i }); t.oncomplete = res; t.onerror = () => rej(t.error); }); db.close();
    await mod.flushNotifications();
    return Object.keys((await import('./js/store.js')).readProfileState('pm').nlog).length;
  });
  assert(capN <= 200, 'H11 the synced list is capped at 200 (' + capN + ')');
  // The worker's own pruning and cap (same rules, its copy of the code): a push with old and over-cap entries present.
  await swPush(M.p, to(mid, c0)[2].payload);
  assert((await M.p.evaluate(async () => (await (await import('./js/notifyLog.js')).listNotifications()).length)) <= 200, 'H12 the worker keeps it within the cap');
  // M1: bounded key space: every slot is <device id (5)><0-199>, at most 200 keys per device however many notifications came
  const slots = await M.p.evaluate(async () => Object.keys((await import('./js/store.js')).readProfileState('pm').nlog));
  assert(slots.length <= 200 && slots.every((k) => /^[a-z0-9]{5}\d{1,3}$/.test(k) && Number(k.slice(5)) < 200), 'R1 ring slots: ' + slots.length + ' keys, e.g. ' + slots.slice(0, 3).join(','));
  assert(new Set(slots.map((k) => k.slice(0, 5))).size === 1, 'R2 one device id for this device');
  // M2: the same notification on two devices counts once (a second device's slot with the same tag within 10 minutes)
  const dd = await M.p.evaluate(async () => {
    const T = await import('./js/store.js'); const N = await import('./js/notifyLog.js');
    const now = Date.now();
    T.update((st) => { st.nlog = { aaaaa1: { at: now, title: 'Dup', body: 'x', url: '', tag: 'same-tag' }, bbbbb2: { at: now + 60000 - 1000, title: 'Dup', body: 'x', url: '', tag: 'same-tag' }, ccccc3: { at: now - 30 * 60000, title: 'Dup', body: 'x', url: '', tag: 'same-tag' } }; });
    return (await N.listNotifications()).filter((e) => e.title === 'Dup').length;
  });
  assert(dd === 2, 'D1 two devices\' copies within 10 minutes count once, one 30 minutes apart stays: ' + dd);
  // L6: an entry from the far future is dropped
  const fut = await M.p.evaluate(async () => { const N = await import('./js/notifyLog.js'); return [await N.recordNotification({ title: 'Future', body: 'x', at: Date.now() + 3 * 86400000 }), (await N.listNotifications()).some((e) => e.title === 'Future')]; });
  assert(fut[0] === false && fut[1] === false, 'L6 a far-future entry is refused');
  // M3: while another person's profile is open nothing is written into it, and the inbox is kept until it was moved
  await H(O.p, `return H.openProfile('${mid}', 'pm');`);
  const ext = await O.p.evaluate(async () => {
    const N = await import('./js/notifyLog.js'); const T = await import('./js/store.js');
    const db = await new Promise((res, rej) => { const r = indexedDB.open('dailyTracker-notifs', 1); r.onupgradeneeded = () => r.result.createObjectStore('log', { keyPath: 'id' }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    await new Promise((res, rej) => { const t = db.transaction('log', 'readwrite'); t.objectStore('log').add({ id: 'extinbox1', at: Date.now(), title: 'While away', body: 'b', url: '', tag: 'wa' }); t.oncomplete = res; t.onerror = () => rej(t.error); }); db.close();
    const before = JSON.stringify(T.getState().nlog || {});
    const r = await N.flushNotifications();
    return { r, same: JSON.stringify(T.getState().nlog || {}) === before };
  });
  assert(ext.r === false && ext.same, 'X1 flush does nothing while another person\'s profile is open');
  await H(O.p, `return H.closeProfile();`);
  const back = await O.p.evaluate(async () => { const N = await import('./js/notifyLog.js'); await N.flushNotifications(); return (await N.listNotifications()).some((e) => e.title === 'While away'); });
  assert(back, 'X2 the inbox entry was kept and moved once the own profile is back');
  // L4: a blocked history database never stops the notification
  const blocked = await M.p.evaluate(async ([src, payload]) => {
    const real = indexedDB.open.bind(indexedDB);
    indexedDB.open = (n, v) => (n === 'dailyTracker-notifs' ? {} : real(n, v));
    const t0 = Date.now();
    try {
      const listeners = {}; const shown = [];
      const self = { location: new URL('./sw.js', location.href), registration: { scope: location.origin + '/', showNotification: async (title, opts) => { shown.push(title); } }, clients: { matchAll: async () => [], openWindow: async () => {}, claim: async () => {} }, addEventListener: (t, fn) => { listeners[t] = fn; }, skipWaiting() {} };
      new Function('self', 'caches', 'fetch', 'Request', 'Response', src)(self, {}, () => {}, class {}, class {});
      let pr; listeners.push({ data: { json: () => payload }, waitUntil: (x) => { pr = x; } }); await pr;
      return { shown, ms: Date.now() - t0 };
    } finally { indexedDB.open = real; }
  }, [SW_SRC, to(mid, c0)[4].payload]);
  assert(blocked.shown.length === 1 && blocked.ms < 4000, 'L4 shown first, the log waits at most ~1 s even when its database is blocked (' + blocked.ms + ' ms)');

  // ===== wrap-up =====
  const bad = errs.filter((e) => !/401|403|Failed to fetch|Load failed|net::|favicon/.test(e));
  assert(bad.length === 0, 'Z no page errors: ' + bad.slice(0, 3).join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed: ' + (e && e.stack || e)); process.exitCode = 1; });
