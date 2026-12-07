const __ROOT = require('path').resolve(__dirname, '..');
// #67: a realistic schedule (counted habits with a time per instance, tour habits, weekly / X-per-week habits, no-goal habit with a
// kept time, long and emoji task names, repeating tasks, two profiles, hidden text) is accepted by the REAL Worker (Miniflare + D1);
// and a failure while preparing the upload is recorded, warned about and retried instead of vanishing.
const { chromium } = require('playwright');
const crypto = require('crypto');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const req = require('module').createRequire(SERVER_DIR + '/package.json');
const webpush = req('web-push');
const APP = 'http://127.0.0.1:8080/', PUSH = 'http://127.0.0.1:8801';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const b64u = (b) => Buffer.from(b).toString('base64url');
const vapid = webpush.generateVAPIDKeys();
const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
const SUB = { endpoint: 'https://fcm.googleapis.com/fcm/send/device-60', keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(crypto.randomBytes(16)) } };
const RKEY = 'reg-key-for-tests-123';
const rec = { type: 'none', days: [], interval: 2 };
const task = (id, title, o = {}) => ({ id, title, notes: '', date: '2026-12-02', time: null, duration: null, priority: 0, category: null, reminder: null, recur: rec, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1, ...o });
const habit = (id, name, o = {}) => ({ id, name, emoji: '💧', color: '#0ea5e9', goal: { type: 'check', target: 1, unit: '' }, schedule: { type: 'daily', days: [] }, reminder: null, target: null, archived: false, order: 1, createdAt: '2026-11-01', ...o });
const data = (o) => ({ version: 9, settings: { onboarded: true, theme: 'light', weekStart: 1, timeFormat: '12', notifications: true }, categories: [], tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });
const per = ['09:00', '11:00', '13:00', '15:00', '17:00', '19:00', '21:00', '23:00'];
const mine = data({
  tasks: [
    task('t1', 'Dentist', { time: '15:00', reminder: 15 }), task('t2', 'Day before', { time: '00:10', reminder: 1440 }), task('t3', 'Anytime thing', { reminderAt: '06:00' }),
    task('t4', 'Long ' + 'name 🦷 '.repeat(25), { time: '08:00', reminder: 0 }),
    task('t5', 'Weekly', { time: '10:00', reminder: 30, recur: { type: 'weekly', days: [1, 3, 5], interval: 2 }, exceptions: ['2026-12-03'], doneDates: { '2026-12-01': true } }),
    task('t6', 'Monthly', { time: '10:00', reminder: 0, recur: { type: 'monthly', days: [], interval: 2 } }),
    task('t7', 'Every 3', { reminderAt: '07:30', recur: { type: 'interval', days: [], interval: 3 } }),
    task('t8', 'Weekdays', { time: '12:00', reminder: 10, recur: { type: 'weekdays', days: [], interval: 2 } }),
  ],
  habits: [
    habit('h1', 'Morning prayer', { target: '09:00', warn: 30 }), habit('h2', 'Evening prayer', { target: '23:59', warn: 30 }),
    habit('h3', 'Water', { goal: { type: 'count', target: 8, unit: 'glasses' }, target: '09:00', targets: per, warn: 15 }),
    habit('h4', 'Gym', { schedule: { type: 'perWeek', days: [], times: 3 }, target: '18:00' }),
    habit('h5', 'Floss', { schedule: { type: 'days', days: [1, 3, 5] }, target: '21:00', warn: 120 }),
    habit('h6', 'Early', { target: '00:10', warn: 30 }),
    habit('h7', 'Coffee', { goal: { type: 'none', target: 1, unit: '' }, target: '10:00', warn: 30 }),
  ],
  logs: { h3: { '2026-12-01': 3 } },
});
const second = data({ tasks: [task('s1', 'Sam’s thing', { time: '09:00', reminder: 5 })], habits: [habit('s2', 'Sam reads', { target: '20:00', warn: 30 })] });

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }], modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js',
    compatibilityDate: '2026-07-01', port: 8801, host: '127.0.0.1', d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey, VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://127.0.0.1:8080', REGISTER_KEY: RKEY },
    outboundService: async () => new Response(null, { status: 201 }),
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 820 }, serviceWorkers: 'allow' });
  await ctx.grantPermissions(['notifications']);
  await ctx.addInitScript(([profs, sub, cfg]) => {
    const fake = window.__fakePush = { sub: null, opts: null };
    const mk = () => ({ endpoint: sub.endpoint, options: { applicationServerKey: fake.opts.applicationServerKey.buffer }, toJSON() { return { endpoint: this.endpoint, expirationTime: null, keys: sub.keys }; }, unsubscribe: async () => true });
    const pm = { subscribe: async (o) => { fake.opts = o; fake.sub = mk(); return fake.sub; }, getSubscription: async () => fake.sub, permissionState: async () => 'granted' };
    if (window.ServiceWorkerRegistration) Object.defineProperty(ServiceWorkerRegistration.prototype, 'pushManager', { configurable: true, get: () => pm });
    if (!window.PushManager) window.PushManager = function PushManager() {};
    if (window.Notification) { Object.defineProperty(Notification, 'permission', { configurable: true, get: () => 'granted' }); Notification.requestPermission = async () => 'granted'; }
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: profs.map(([id, name]) => ({ id, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } })) }));
    for (const [id, , d] of profs) localStorage.setItem('dailyTracker:data:' + id, JSON.stringify(d));
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    localStorage.setItem('dailyTracker:pushConfig', JSON.stringify(cfg));
  }, [[['p', 'Me', mine], ['q', 'Sam', second]], SUB, { serverUrl: PUSH, publicKey: vapid.publicKey, registerKey: RKEY }]);
  const p = await ctx.newPage();
  const warns = [];
  p.on('console', (m) => { if (m.type() === 'warning') warns.push(m.text()); });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await p.goto(APP); await p.waitForTimeout(800);
  const st = () => p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:push') || 'null'));

  const en = await p.evaluate(async () => (await import('./js/push.js')).enablePush());
  await p.waitForTimeout(800);
  let s = await st();
  const built = await p.evaluate(async () => { const P = await import('./js/push.js'); const b = P.buildRules(); return { n: b.rules.length, total: b.total, ids: b.rules.map((r) => r.id) }; });
  const rows = (await db.prepare('SELECT rule_id FROM rules').all()).results.map((r) => r.rule_id).sort();
  assert(en.ok && s.on && s.lastOk && !s.error && !s.pending, 'A1 enabling with realistic data uploads without error (' + JSON.stringify(en) + ' ' + (s && s.error) + ')');
  assert(built.n >= 12 && rows.length === built.n && JSON.stringify(rows) === JSON.stringify([...built.ids].sort()), 'A2 the server stored every rule the app built (' + rows.length + ' of ' + built.n + ')');
  assert(built.ids.some((i) => i.includes(':hw:h3:8')) && !built.ids.some((i) => i.includes('h7')) && !built.ids.some((i) => i.includes('h6')), 'A3 per-instance rules present; no-goal and before-midnight habits send none');
  // hidden text profile setting
  const hid = await p.evaluate(async () => { const P = await import('./js/push.js'); P.setHideText(true); await new Promise((r) => setTimeout(r, 1500)); return JSON.parse(localStorage.getItem('dailyTracker:push')); });
  assert(hid.hideText && !hid.error && hid.lastOk, 'A4 hidden-text schedule is accepted too (' + hid.error + ')');
  await p.evaluate(async () => { (await import('./js/push.js')).setHideText(false); await new Promise((r) => setTimeout(r, 1500)); });
  // forced upload on open
  const lastSeen = (await db.prepare('SELECT last_seen FROM devices').first()).last_seen;
  await p.evaluate(async () => { const P = await import('./js/push.js'); await P.pushOnOpen(); });
  const after = (await db.prepare('SELECT last_seen FROM devices').first()).last_seen;
  assert(after >= lastSeen, 'A5 opening the app re-uploads (last_seen moves)');
  // a failure while preparing the upload is recorded, warned about and retried, never swallowed
  const r = await p.evaluate(async () => {
    const P = await import('./js/push.js');
    (await import('./js/store.js')).update((x) => { x.tasks.push({ id: 'zz', title: 'Fresh', notes: '', date: (() => { const d = new Date(Date.now() + 4 * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })(), time: '10:00', duration: null, priority: 0, category: null, reminder: 0, reminderAt: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 99, createdAt: 1 }); }); // a changed schedule: nothing cached to reuse
    await new Promise((r) => setTimeout(r, 50));
    const orig = crypto.subtle.encrypt.bind(crypto.subtle);
    crypto.subtle.encrypt = async () => { throw new Error('boom'); };
    let threw = false, res;
    try { res = await P.syncNow({ force: true }); } catch { threw = true; }
    crypto.subtle.encrypt = orig;
    return { threw, res, state: JSON.parse(localStorage.getItem('dailyTracker:push')), status: P.pushStatus() };
  });
  assert(!r.threw && r.res === false && r.state.error && r.state.pending && r.status.kind === 'error', 'B1 a sealing failure is recorded (error + pending) and shown, not thrown (' + r.status.kind + ': ' + r.state.error + ')');
  assert(warns.some((w) => /reminder sync failed/.test(w)), 'B2 and warned about in the console');
  const ok = await p.evaluate(async () => { const P = await import('./js/push.js'); const res = await P.syncNow({ force: true }); return { res, state: JSON.parse(localStorage.getItem('dailyTracker:push')) }; });
  assert(ok.res === true && !ok.state.error && !ok.state.pending, 'B3 the next sync recovers and clears the error');
  // a stale upload no longer counts as "the server has my schedule"
  const stale = await p.evaluate(async () => { const P = await import('./js/push.js'); const s = JSON.parse(localStorage.getItem('dailyTracker:push')); s.lastOk = Date.now() - 3 * 86400000; localStorage.setItem('dailyTracker:push', JSON.stringify(s)); return { covers: P.pushCoversReminders(), status: P.pushStatus() }; });
  assert(stale.covers === false && stale.status.kind === 'error' && /haven’t reached the server/.test(stale.status.text), 'C1 an upload older than 36 h: local timers resume and Settings says so');
  await browser.close(); await mf.dispose();
  if (errs.length) { console.log('FAIL: console errors: ' + errs.slice(0, 5).join(' | ')); process.exitCode = 1; } else console.log('ok: no console errors');
  console.log('t60 done');
})();
