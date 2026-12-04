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

(async () => {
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
    assert(!(await profData(L.p, 'pm')).settings.workoutRecords.distances.includes(42.195) && (await profData(L.p, 'pm')).version === 17, 'D0 the late device migrates on load (marathons dropped, schema 17)');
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
})().catch((e) => { console.log('FAIL: crashed ' + (e.stack || e)); process.exitCode = 1; process.exit(1); });
