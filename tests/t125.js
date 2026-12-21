const __ROOT = require('path').resolve(__dirname, '..');
// Item 8 (user, 2026-12-14; all of the day's tasks since 2026-12-21): the morning and afternoon task lists. The app sends its two times and time zone
// (Settings › Reminders › Daily task lists, 6 AM and 4 PM by default); the server builds the list from the synced
// records and the real sw.js shows it. Real Worker in Miniflare (port 8871).
const { chromium } = require('playwright');
const crypto = require('crypto');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const req = require('module').createRequire(SERVER_DIR + '/package.json');
const webpush = req('web-push');
const ece = req(req.resolve('http_ece', { paths: [req.resolve('web-push')] }));
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8871';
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
const task = (id, title, extra = {}) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1, ...extra });
const data = (tasks) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: false, timeFormat: '24' }, categories: [], tasks, habits: [], logs: {}, journal: {}, exercises: [], workouts: [] });
const SW_SRC = fs.readFileSync(__ROOT + '/sw.js', 'utf8');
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
    modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8871, host: '127.0.0.1',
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
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: 'light', timezoneId: Intl.DateTimeFormat().resolvedOptions().timeZone });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript(([d, api, rkey]) => {
    if (localStorage.getItem('dailyTracker:pushConfig')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Me', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p', JSON.stringify(d));
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ serverUrl: api, registerKey: rkey }));
  }, [data([task('a', 'Water plants'), task('b', 'Dentist', { time: '09:00' }), task('c', 'Already done', { done: true, doneOn: TODAY }), task('d', 'Old one', { date: YESTERDAY })]), API, RKEY]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP); await p.waitForTimeout(500);
  const go = (hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(400));
  const rowOf = async (aid) => db.prepare('SELECT am, pm, tz, next_at FROM day_notices WHERE account_id = ?1').bind(aid).first();
  const waitFor = async (fn, ms = 10000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => false); if (v) return v; await sleep(200); } return v; };

  // ---- not signed in: no lists (the server sends them) ----
  await go('#settings/reminders');
  assert(!(await p.locator('#set-day-lists').count()), 'D1 not signed in: no Daily task lists group');

  // ---- signed in: the defaults reach the server on the next sync ----
  await p.evaluate(async ([pw, rkey]) => { const S = await import('./js/sync.js'); await S.createAccount({ username: 'daylists', password: pw, registerKey: rkey }); await S.syncProfiles(['p']); await S.syncNow(); await S.syncNow(); }, [PW, RKEY]);
  const aid = await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:sync')).accountId);
  const tz = await p.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  let row = await waitFor(() => rowOf(aid));
  assert(row && row.am === '06:00' && row.pm === '16:00' && row.tz === tz && row.next_at > Date.now(), 'D2 6 AM and 4 PM by default, in the phone\'s time zone: ' + JSON.stringify(row));

  // ---- Settings › Reminders: turn the morning list off, move the afternoon one ----
  await go('#settings/all'); await go('#settings/reminders');
  const grp = p.locator('#set-day-lists');
  assert(await grp.count() && /Daily task lists/.test(await grp.textContent()) && /Morning list/.test(await grp.textContent()) && /Afternoon list/.test(await grp.textContent()), 'D3 the group shows both lists');
  assert(/Notices are off on this phone/.test(await p.textContent('#day-lists-off').catch(() => '')), 'D3b notices are off on this phone: a warning above the lists (review 16)');
  assert(await p.inputValue('#set-day-am') === '06:00' && await p.inputValue('#set-day-pm') === '16:00', 'D4 the times show');
  await grp.locator('button.switch[aria-label="Morning list"]').click();
  assert(await waitFor(async () => (await rowOf(aid))?.am === null), 'D5 morning off reaches the server');
  assert(!(await p.locator('#set-day-am').count()), 'D6 its time row is hidden');
  await p.fill('#set-day-pm', '17:30'); await p.locator('#set-day-pm').dispatchEvent('change');
  assert(await waitFor(async () => (await rowOf(aid))?.pm === '17:30'), 'D7 a new afternoon time reaches the server');
  assert((await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:p')).settings.dayLists)).pm === '17:30', 'D8 saved in the profile\'s settings');

  // ---- the list itself, built from the synced records and shown by the real service worker ----
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const endpoint = 'https://fcm.googleapis.com/fcm/send/day-lists';
  receivers.set(endpoint, { ua, auth, who: aid });
  await db.prepare('INSERT INTO devices (id, token_hash, endpoint, p256dh, auth, tz, created_at, updated_at, last_seen, account_id) VALUES (?1, ?2, ?3, ?4, ?5, \'UTC\', 1, 1, ?6, ?7)')
    .bind('dev-day', 'x'.repeat(64), endpoint, b64u(ua.getPublicKey()), b64u(auth), Date.now(), aid).run();
  const now = Date.now();
  await db.prepare("UPDATE day_notices SET next_at = ?2, next_kind = 'pm', next_date = ?3 WHERE account_id = ?1").bind(aid, now, TODAY).run();
  await (await mf.getWorker()).scheduled({ scheduledTime: new Date(now), cron: '* * * * *' });
  const got = pushed.filter((x) => x.who === aid);
  assert(got.length === 1, 'L1 one push at the afternoon time');
  const shown = got.length ? await swPush(p, got[0].payload) : [];
  assert(shown.length === 1 && shown[0].title === 'Still to do today: 3' && /^• [A-Z][a-z]{2} \d{1,2} Old one\n• 9 AM Dentist\n• Water plants$/.test(shown[0].body) && shown[0].url.endsWith(`#open/day/${TODAY}`) && shown[0].tag === `day:${TODAY}`,
    'L2 the phone shows "Still to do today: 3": yesterday\'s task with its day, the timed task, then the anytime one (not the done one); tap opens the day card: ' + JSON.stringify(shown));

  // ---- the day card the notice opens (Mick picked mockup A, 2026-12-21) ----
  await go(`#open/day/${TODAY}`);
  const card = p.locator('.sheet.day-card');
  assert(await card.count() === 1, 'C1 the notice link opens the day card');
  const cardText = async () => p.evaluate(() => document.querySelector('.sheet.day-card')?.textContent ?? null);
  const heads = await p.evaluate(() => [...document.querySelectorAll('.day-card .dc-head')].map((x) => x.textContent));
  const rows = await p.evaluate(() => [...document.querySelectorAll('.day-card .dc-row')].map((x) => x.textContent.trim()));
  assert(JSON.stringify(heads) === '["From earlier","Schedule","Anytime"]' && /Old one/.test(rows[0] || '') && /(9 AM|09:00)\s*Dentist/.test(rows[1] || '') && /Water plants/.test(rows[2] || '') && rows.length === 3,
    'C2 From earlier, Schedule (timed, with its time), then Anytime, one row each: ' + JSON.stringify(rows));
  assert(/3 left · 1 done/.test(await cardText()) && /Done: Already done/.test(await cardText()), 'C3 counts and the done line');
  await p.locator('.day-card .dc-row', { hasText: 'Water plants' }).locator('button.dc-check').click();
  await p.waitForTimeout(300);
  assert(/2 left · 2 done/.test(await cardText()) && /Done: .*Water plants/.test(await cardText()) && /Done: .*Already done/.test(await cardText()), 'C4 checking a task off in the card updates it: ' + await cardText());
  assert((await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:p')).tasks.find((t) => t.id === 'a').done)) === true, 'C5 the check-off is saved');
  await p.locator('.day-card button.dc-open').click();
  await p.waitForTimeout(500);
  assert(!(await p.locator('.sheet.day-card').count()) && /#today$/.test(p.url()), 'C6 Open Today closes the card on Today');

  const bad = errs.filter((e) => !/401|403|404|Failed to fetch|Load failed|net::|favicon/.test(e));
  assert(bad.length === 0, 'Z no page errors: ' + bad.slice(0, 3).join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed: ' + (e && e.stack || e)); process.exitCode = 1; });
