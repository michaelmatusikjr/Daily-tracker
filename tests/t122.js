const __ROOT = require('path').resolve(__dirname, '..');
// 2.9.5: a key-storage error (iOS can drop IndexedDB's connection while the app is in the background) never asks for
// the password again: the read is retried, the sync waits, and a lock an earlier error left behind is lifted.
// Real Worker in Miniflare (port 8856).
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8856';
const RKEY = 'reg-key-for-sync-tests-1';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const data = { version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, timeFormat: '24' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [] };

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8856, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: 'light' });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript(([api, rkey, d]) => {
    // Test hook: window.__idbFail = n makes the next n transactions on the key store fail like a lost connection.
    window.__idbFail = Number(sessionStorage.getItem('idbFail') || 0); sessionStorage.removeItem('idbFail');
    const tx = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (store, ...a) {
      if (window.__idbFail > 0 && String(store) === 'keys') { window.__idbFail--; throw new DOMException('Connection to Indexed Database server lost. Refresh the page to try again', 'UnknownError'); }
      return tx.call(this, store, ...a);
    };
    if (localStorage.getItem('dailyTracker:pushConfig')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Me', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p', JSON.stringify(d));
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ serverUrl: api, publicKey: 'BTestPublicKey', registerKey: rkey }));
  }, [API, RKEY, data]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP); await p.waitForTimeout(500);
  const run = (src) => p.evaluate(async (s) => { const S = await import('./js/sync.js'); const C = await import('./js/sync/cycle.js'); return new Function('S', 'C', 'return (async () => {' + s + '})()')(S, C); }, src);
  await run(`await S.createAccount({ username: 'idbuser', password: 'correct horse battery', registerKey: '${'reg-key-for-sync-tests-1'}' }); await S.syncProfiles(['p']); await S.syncNow();`);
  const st = () => p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:sync') || '{}'));
  const sessions = async () => (await db.prepare('SELECT COUNT(*) n FROM sessions').first()).n;
  const n0 = await sessions();
  assert((await st()).token && !(await st()).locked, 'L0 signed in, not locked');

  // One lost connection: the read is opened again and the sync goes on.
  const reloadFailing = async (n) => { await p.evaluate((x) => sessionStorage.setItem('idbFail', String(x)), n); await p.reload(); await p.waitForTimeout(800); };
  await reloadFailing(1);
  await run(`await S.syncNow();`);
  assert(!(await st()).locked, 'L1 one lost connection: still signed in, no password asked');

  // Every read fails for a while: the sync waits, it doesn't lock.
  await reloadFailing(1000);
  await run(`await S.syncNow();`);
  assert(!(await st()).locked, 'L2 storage failing: no lock');
  assert(await p.evaluate(() => window.__idbFail < 1000), 'L2b the failing reads were tried');
  await p.evaluate(() => { window.__idbFail = 0; });

  // A lock that an older version left after such an error is lifted once the keys read fine.
  await p.evaluate(() => { const s = JSON.parse(localStorage.getItem('dailyTracker:sync')); s.locked = true; localStorage.setItem('dailyTracker:sync', JSON.stringify(s)); });
  await p.reload(); await p.waitForTimeout(300);
  await run(`await S.syncNow();`);
  const end = Date.now() + 5000; while ((await st()).locked && Date.now() < end) await p.waitForTimeout(200);
  assert(!(await st()).locked, 'L3 a stale lock is lifted when the keys are there');
  assert(await sessions() === n0, 'L4 no new sign-in was made (sessions ' + n0 + ')');

  assert(errs.filter((e) => !/Key storage|Sync failed/.test(e)).length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + (e.stack || e)); process.exit(1); });
