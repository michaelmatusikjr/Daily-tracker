const __ROOT = require('path').resolve(__dirname, '..');
// Accounts and sync, phase 2 (SYNC.md › Register key): the register key reaching a second device, staying out
// of exports, latest edit wins; tasks that once had photos sync without them
// (task photos were removed in 2.8.0, and so was the server's photo service); `behind` after a pull that
// couldn't be stored. Two (or more) browser contexts against the REAL Worker in Miniflare; app on localhost:8080.
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8794';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = keyOf(new Date());
const task = (id, title, o = {}) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1, ...o });
const data = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: false, timeFormat: '24' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });

async function openApp(browser, { profiles, active = null, rkey = RKEY } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', deviceScaleFactor: 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript(([profs, act, api, key]) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    if (profs) {
      localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: act || profs[0][0], profiles: profs.map(([id, name]) => ({ id, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } })) }));
      for (const [id, , d] of profs) localStorage.setItem('dailyTracker:data:' + id, JSON.stringify(d));
    }
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    localStorage.setItem('dailyTracker:pushConfig', JSON.stringify(key ? { serverUrl: api, registerKey: key } : { serverUrl: api }));
  }, [profiles, active, API, rkey]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP); await p.waitForTimeout(500);
  return { ctx, p };
}
const lsJSON = (p, k) => p.evaluate((x) => JSON.parse(localStorage.getItem(x) || 'null'), k);
const syncSt = (p) => lsJSON(p, 'dailyTracker:sync');
const profData = (p, id) => lsJSON(p, 'dailyTracker:data:' + id);
const profiles = (p) => lsJSON(p, 'dailyTracker:profiles').then((x) => x.profiles);
const syncNow = (p) => p.evaluate(async () => (await import('./js/sync.js')).syncNow());
const mutate = (p, id, fnSrc) => p.evaluate(async ([id, src]) => { const s = await import('./js/store.js'); return s.mutateProfileData(id, new Function('s', src)); }, [id, fnSrc]);
const S = (p, fn, arg) => p.evaluate(async ([src, a]) => { const m = await import('./js/sync.js'); return new Function('S', 'a', 'return (async () => {' + src + '})()')(m, a); }, [fn, arg]);

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8794, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();

  // ===== A signs up with a task that once had a photo =====
  const A = await openApp(browser, { profiles: [['pm', 'Mick', data({ tasks: [task('t1', 'Receipt', { attachments: [{ id: 'fA1', w: 10, h: 10, type: 'image/jpeg' }] }), task('t2', 'Other')] })]] });
  await S(A.p, `await S.createAccount({ username: 'fam', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['pm']); await S.syncNow();`);
  assert(!('attachments' in (await profData(A.p, 'pm')).tasks.find((t) => t.id === 't1')), 'P1 the old photo reference is dropped on the device');
  const files = (await mf.dispatchFetch(API + '/api/files/upload', { method: 'POST', headers: { Origin: 'http://localhost:8080' } })).status;
  assert(files === 404, 'P2 the server has no photo service any more: ' + files);

  // ===== B (which has no register key yet) signs in =====
  const B = await openApp(browser, { profiles: [['pk', 'Kid', data()]], rkey: null });
  await S(B.p, `await S.signIn({ username: 'fam', password: '${PW}' });`);
  await syncNow(B.p);
  const bt1 = (await profData(B.p, 'pm')).tasks.find((t) => t.id === 't1');
  assert(bt1 && bt1.title === 'Receipt' && !('attachments' in bt1), 'P3 B gets the task, without any photo data');
  // Register key (#33): B gets the account's copy.
  const bKey = await B.p.evaluate(async () => (await import('./js/push.js')).pushConfig().registerKey);
  assert(bKey === RKEY, 'K1 the register key reaches a newly signed-in device');
  // Changed on B → reaches A (latest wins).
  await B.p.evaluate(async () => { const p = await import('./js/push.js'); const c = p.pushConfig(); p.setPushConfig({ serverUrl: c.serverUrl, publicKey: '', registerKey: 'changed-on-b-12345' }); });
  await syncNow(B.p); await syncNow(A.p);
  assert(await A.p.evaluate(async () => (await import('./js/push.js')).pushConfig().registerKey) === 'changed-on-b-12345', 'K2 a key changed on one device updates the others');
  const exp = await B.p.evaluate(async () => JSON.stringify((await import('./js/store.js')).exportPayload()));
  assert(!exp.includes('changed-on-b') && !exp.includes(RKEY), 'K3 the register key is never in an export');
  // Since 2.9.0 account rows are readable on the server (docs/sync/plain.md); the server knows its own register key.
  const recs = (await db.prepare('SELECT blob FROM records WHERE private = 1').all()).results.map((r) => Buffer.from(r.blob, 'base64url').toString('latin1')).join('');
  assert(recs.includes('changed-on-b'), 'K4 the key is an account-private row of the account');
  const aMeta = await A.p.evaluate(async () => (await import('./js/push.js')).registerKeyMeta());
  assert(aMeta.t > 0 && aMeta.dev && aMeta.key === 'changed-on-b-12345', 'K5 the key keeps its edit time and device when it arrives');
  await B.p.evaluate(async (k) => { const p = await import('./js/push.js'); const c = p.pushConfig(); p.setPushConfig({ serverUrl: c.serverUrl, publicKey: '', registerKey: k }); }, RKEY);
  await syncNow(B.p); await syncNow(A.p);

  // ===== behind: a pull this device couldn't store keeps `behind` until a complete pull =====
  await syncNow(A.p);
  await A.p.evaluate(() => { const orig = Storage.prototype.setItem; window.__origSet = orig; Storage.prototype.setItem = function (k, v) { if (k === 'dailyTracker:data:pm') { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; } return orig.call(this, k, v); }; });
  await mutate(B.p, 'pm', `s.tasks.push(${JSON.stringify(task('tb', 'From B'))});`);
  await syncNow(B.p); await syncNow(A.p);
  assert(!(await profData(A.p, 'pm')).tasks.some((t) => t.id === 'tb'), 'W1 the remote task couldn’t be stored on A');
  await A.p.evaluate(() => { Storage.prototype.setItem = window.__origSet; });
  await syncNow(A.p); await syncNow(A.p);
  assert(!(await syncSt(A.p)).behind && (await profData(A.p, 'pm')).tasks.some((t) => t.id === 'tb'), 'W2 with room again, a complete pull stores it and clears behind');

  // ===== Sign out leaves the device's register key =====
  await S(B.p, 'await S.signOut({ remove: false });');
  assert(await B.p.evaluate(async () => (await import('./js/push.js')).pushConfig().registerKey) === RKEY, 'X2 sign-out leaves the device’s register key');

  // A custom Clear completed cutoff after today is limited to today.
  const same = await A.p.evaluate(async () => {
    const { planClear } = await import('./js/clearCompleted.js');
    const { getState } = await import('./js/store.js');
    const { todayKey, addDays } = await import('./js/dates.js');
    const st = getState();
    const a = planClear(st, addDays(todayKey(), 30)), b = planClear(st, todayKey());
    return a.tasks.length === b.tasks.length && a.partial.length === b.partial.length;
  });
  assert(same, 'W6 a future cutoff clears no more than a cutoff of today');
  await A.ctx.close(); await B.ctx.close();

  const real = errs.filter((e) => !/Sync failed/.test(e));
  assert(real.length === 0, 'no page errors: ' + real.join(' | '));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed', e); process.exitCode = 1; process.exit(1); });
