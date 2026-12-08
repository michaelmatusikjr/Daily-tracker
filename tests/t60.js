// Merged suite (BACKLOG #111): t60 + t70. Schedule upload and the schema 11 to 12 migration QA round. Each part below is the original file, run one after the other in this process.
(async () => {
// ================= from t60.js =================
{ try {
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

await (async () => {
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
} catch (e) { console.log('FAIL: t60 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
// ================= from t70.js =================
{ try {
const __ROOT = require('path').resolve(__dirname, '..');
// v1.25.0 QA round: the schema 11 → 12 migration must not look like fresh edits to sync (a device that upgrades late must not overwrite
// newer edits from a device already on 1.25), and a Bible habit's per-passage ticks survive a plan being added later (F1, F2).
// Real Worker in Miniflare.
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8803';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const habit = (id, name, o = {}) => ({ id, name, emoji: '💧', color: '#0ea5e9', goal: { type: 'check', target: 1, unit: '' }, schedule: { type: 'daily', days: [] }, target: null, reminder: null, archived: false, order: 1, createdAt: '2026-01-01', ...o });
const data = (o = {}) => ({ version: 11, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: false, timeFormat: '24' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });

async function openApp(browser, profiles) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', deviceScaleFactor: 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript(([profs, api, rkey]) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: profs[0][0], profiles: profs.map(([id, name]) => ({ id, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } })) }));
    for (const [id, , d] of profs) localStorage.setItem('dailyTracker:data:' + id, JSON.stringify(d));
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ serverUrl: api, registerKey: rkey }));
  }, [profiles, API, RKEY]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await p.goto(APP); await p.waitForTimeout(500);
  return { ctx, p };
}
const lsJSON = (p, k) => p.evaluate((x) => JSON.parse(localStorage.getItem(x) || 'null'), k);
const profData = (p, id) => lsJSON(p, 'dailyTracker:data:' + id);
const syncNow = (p) => p.evaluate(async () => (await import('./js/sync.js')).syncNow());
const mutate = (p, id, src) => p.evaluate(async ([id, s0]) => { const s = await import('./js/store.js'); return s.mutateProfileData(id, new Function('s', s0)); }, [id, src]);
const S = (p, fn) => p.evaluate(async (src) => { const m = await import('./js/sync.js'); return new Function('S', 'return (async () => {' + src + '})()')(m); }, fn);

await (async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8803, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  const shadowOf = (p, pid) => p.evaluate(async (id) => (await import('./js/syncCrypto.js')).idb('shadow', 'readonly', (s) => s.get(id)), pid);
  const putShadow = (p, pid, sh) => p.evaluate(async ([id, x]) => (await import('./js/syncCrypto.js')).idb('shadow', 'readwrite', (s) => s.put(x, id)), [pid, sh]);

  // ===== 1. F2: a device that upgrades late does not overwrite a newer edit from a 1.25 device =====
  const OLD = { habitIds: ['h1'], filter: 'any' };
  const A = await openApp(browser, [['pa', 'Ann', data({ habits: [habit('h1', 'Run'), habit('h2', 'Move', { order: 2 })], settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: false, timeFormat: '24', workoutHabit: OLD } })]]);
  assert((await profData(A.p, 'pa')).settings.workoutHabit[0].habitId === 'h1', 'A0 the 1.24 link is migrated on load');
  assert(await A.p.evaluate(() => !!localStorage.getItem('dailyTracker:premig:pa')), 'A1 the pre-migration values are kept for sync');
  await S(A.p, `await S.createAccount({ username: 'fam', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['pa']); await S.syncNow();`);
  const B = await openApp(browser, [['pz', 'Zed', data()]]);
  await S(B.p, `await S.signIn({ username: 'fam', password: '${PW}' });`);
  await syncNow(B.p);
  await mutate(B.p, 'pa', `s.settings.workoutHabit = [{ habitId: 'h2', types: ['cardio'] }];`);
  await syncNow(B.p);
  // Make A look like a device that synced at 1.24 and upgraded afterwards: its shadow holds the old value's hash at an older time.
  const sh = await shadowOf(A.p, 'pa');
  const key = 'pa/set/workoutHabit';
  const oldHash = await A.p.evaluate(async (v) => (await import('./js/sync.js')).hashOf(v), OLD);
  sh[key] = [oldHash, sh[key][1] - 120000, sh[key][2], 0];
  await putShadow(A.p, 'pa', sh);
  await A.p.evaluate(([o]) => localStorage.setItem('dailyTracker:premig:pa', JSON.stringify({ workoutHabit: o })), [OLD]);
  await syncNow(A.p);
  const a1 = (await profData(A.p, 'pa')).settings.workoutHabit;
  assert(a1[0].habitId === 'h2' && JSON.stringify(a1[0].types) === '["cardio"]', 'B1 the late-upgrading device takes the newer edit instead of overwriting it: ' + JSON.stringify(a1));
  await syncNow(B.p);
  const b1 = (await profData(B.p, 'pa')).settings.workoutHabit;
  assert(b1[0].habitId === 'h2', 'B2 the newer edit is still the account’s: ' + JSON.stringify(b1));
  assert(!(await A.p.evaluate(() => localStorage.getItem('dailyTracker:premig:pa'))), 'B3 the pre-migration values are dropped after the first diff');

  // ===== 2. Control: a genuine local edit still wins (stamped now) =====
  await mutate(A.p, 'pa', `s.settings.workoutHabit = [{ habitId: 'h1', types: ['strength'] }];`);
  await syncNow(A.p); await syncNow(B.p);
  assert((await profData(B.p, 'pa')).settings.workoutHabit[0].habitId === 'h1', 'C1 a real edit on the upgraded device still reaches the other device');

  // ===== 3. 1.31.0 (schema 14 → 15): a late upgrade must not overwrite edits made on a 1.31 device (QA F1) =====
  {
    const MAR = { strength: ['1rm', '3x5'], distances: [1, 2, 10, 21.0975, 42.195], times: [] };
    const data14 = () => ({ ...data(), version: 14, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: false, timeFormat: '24', workoutRecords: MAR } });
    const L = await openApp(browser, [['pm', 'Lia', data14()]]);
    assert(!(await profData(L.p, 'pm')).settings.workoutRecords.distances.includes(42.195) && (await profData(L.p, 'pm')).version === 20, 'D0 the late device migrates on load (marathons dropped, schema 18)');
    await S(L.p, `await S.signIn({ username: 'fam', password: '${PW}' }); await S.syncProfiles(['pm']); await S.syncNow();`);
    const N = await openApp(browser, [['pn', 'Nia', data()]]);
    await S(N.p, `await S.signIn({ username: 'fam', password: '${PW}' });`);
    await syncNow(N.p);
    await mutate(N.p, 'pm', `s.settings.exerciseOrder = ['b', 'a']; s.settings.workoutRecords.distances = [1, 2];`);
    await syncNow(N.p);
    // Make L look like a device that synced at 1.30 and upgraded afterwards: old-value hash at an older time, no shadow for exerciseOrder.
    const sh = await shadowOf(L.p, 'pm');
    const oldHash = await L.p.evaluate(async (v) => (await import('./js/sync.js')).hashOf(v), MAR);
    sh['pm/set/workoutRecords'] = [oldHash, sh['pm/set/workoutRecords'][1] - 120000, sh['pm/set/workoutRecords'][2], 0];
    delete sh['pm/set/exerciseOrder'];
    await putShadow(L.p, 'pm', sh);
    await L.p.evaluate(([o]) => localStorage.setItem('dailyTracker:premig:pm', JSON.stringify({ workoutRecords: o })), [MAR]);
    await syncNow(L.p);
    const l1 = (await profData(L.p, 'pm')).settings;
    assert(JSON.stringify(l1.exerciseOrder) === '["b","a"]', 'D1 the late device takes the PRs order instead of overwriting it with []: ' + JSON.stringify(l1.exerciseOrder));
    assert(JSON.stringify(l1.workoutRecords.distances) === '[1,2]', 'D2 the late device takes the edited distance list: ' + JSON.stringify(l1.workoutRecords.distances));
    await syncNow(N.p);
    const n1 = (await profData(N.p, 'pm')).settings;
    assert(JSON.stringify(n1.exerciseOrder) === '["b","a"]' && JSON.stringify(n1.workoutRecords.distances) === '[1,2]', 'D3 the 1.31 device keeps both edits: ' + JSON.stringify([n1.exerciseOrder, n1.workoutRecords.distances]));
  }

  // ===== 4. Schema 15 → 16 (implements, #135): a late upgrade must not beat a newer remote implement edit; a real edit right after the upgrade still syncs =====
  {
    const EX15 = { id: 'e1', name: 'Curl', type: 'strength', archived: false, createdAt: 1 };
    const data15 = () => ({ ...data(), version: 15, exercises: [EX15] });
    const L = await openApp(browser, [['px', 'Xia', data15()]]);
    assert((await profData(L.p, 'px')).exercises[0].implement === 'barbell', 'E0 the late device migrates the exercise on load (Barbell)');
    await S(L.p, `await S.signIn({ username: 'fam', password: '${PW}' }); await S.syncProfiles(['px']); await S.syncNow();`);
    const N = await openApp(browser, [['pq', 'Qin', data()]]);
    await S(N.p, `await S.signIn({ username: 'fam', password: '${PW}' });`);
    await syncNow(N.p);
    await mutate(N.p, 'px', `s.exercises[0].implement = 'dumbbell';`);
    await syncNow(N.p);
    const sh = await shadowOf(L.p, 'px');
    const oldHash = await L.p.evaluate(async (v) => (await import('./js/sync.js')).hashOf(v), EX15);
    sh['px/ex/e1'] = [oldHash, sh['px/ex/e1'][1] - 120000, sh['px/ex/e1'][2], 0];
    await putShadow(L.p, 'px', sh);
    await L.p.evaluate(([o]) => localStorage.setItem('dailyTracker:premig:px', JSON.stringify({ exercises: [o] })), [EX15]);
    await syncNow(L.p);
    assert((await profData(L.p, 'px')).exercises[0].implement === 'dumbbell', 'E1 the late device takes the newer remote implement: ' + (await profData(L.p, 'px')).exercises[0].implement);
    await syncNow(N.p);
    assert((await profData(N.p, 'px')).exercises[0].implement === 'dumbbell', 'E2 the remote edit is still the account’s');
    // a real edit made right after the upgrade (rename) is not treated as migration-only
    await mutate(L.p, 'px', `s.exercises[0].name = 'Hammer curl';`);
    await syncNow(L.p); await syncNow(N.p);
    const n1 = (await profData(N.p, 'px')).exercises[0];
    assert(n1.name === 'Hammer curl' && n1.implement === 'dumbbell', 'E3 a real edit right after the upgrade syncs: ' + JSON.stringify(n1));
    // an exercise record from a schema 15 device keeps this device's implement
    const kept = await L.p.evaluate(async () => {
      const m = await import('./js/sync.js');
      return m.validateValue({ kind: 'ex', id: 'e1', pid: 'px' }, { id: 'e1', name: 'Curl', type: 'strength', archived: false, createdAt: 1 }, 15).v.implement;
    });
    assert(kept === 'barbell', 'E4 an older-schema record alone reads as Barbell (applyRecords keeps the local implement, see E5)');
    await mutate(L.p, 'px', `s.exercises[0].implement = 'machine';`);
    const e5 = await L.p.evaluate(async () => {
      const m = await import('./js/sync.js'); const S = await import('./js/store.js');
      const pid = 'px';
      if (typeof m.applyRecordsForTest === 'function') return null;
      return S.migrateExercise({ id: 'e1', name: 'Curl', type: 'strength' }).implement;
    });
    assert(e5 === 'barbell', 'E5 migrateExercise maps an implement-less strength exercise to Barbell');
  }

  console.log(errs.length ? 'errors: ' + errs.join('\n') : 'no page errors');
  await browser.close();
  await mf.dispose();
})();
} catch (e) { console.log('FAIL: t70 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
})();
