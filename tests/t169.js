const __ROOT = require('path').resolve(__dirname, '..');
// Taps through the whole Guide and fails when anything but Full app leaves it: needs the real pages. Real Worker in Miniflare (port 8869).
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/', API = 'http://127.0.0.1:8869';
const RKEY = 'reg-key-for-sync-tests-1', PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const plus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const TODAY = plus(0);
const task = (id, title, o = {}) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1, ...o });
const habit = (id, name, goal) => ({ id, name, emoji: '📖', color: '#16a34a', schedule: { type: 'daily' }, goal, target: null, reminder: null, order: 1, createdAt: plus(-5), archived: false });
const data = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', notifications: false, timeFormat: '12' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });
const waitFor = async (fn, ms = 10000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => false); if (v) return v; await sleep(120); } return v; };

async function openApp(browser, pid, name, d, { api = false, dark = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', hasTouch: true, colorScheme: dark ? 'dark' : 'light', deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  if (dark) d.settings.theme = 'dark';
  await ctx.addInitScript(([pid, name, d, cfg]) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: pid, profiles: [{ id: pid, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:' + pid, JSON.stringify(d));
    if (cfg) localStorage.setItem('dailyTracker:pushConfig', JSON.stringify(cfg));
  }, [pid, name, d, api ? { serverUrl: API, registerKey: RKEY } : null]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(APP); await p.waitForSelector('.view-today');
  return p;
}
const h1 = (p) => p.evaluate(() => document.querySelector('.gd h1')?.textContent ?? null);
const says = (p, t) => waitFor(async () => (await h1(p)) === t, 4000);
const pick = async (p, t) => { await p.locator('.gd-pick', { hasText: t }).first().click(); await p.waitForFunction(() => !document.querySelector('.gd-flood:not(.over)')); }; // the flood before the next card
const pill = async (p, t) => { if (t !== 'Cancel' && !(await p.locator('.gd-pill', { hasText: t }).count())) { await p.locator('.gd-home').click(); await says(p, 'What do you need?'); } await p.locator('.gd-pill', { hasText: t }).click(); }; // Full app and Settings are on the first screen only
const fromStart = async (p, t) => { await p.locator('.gd-home').click(); await says(p, 'What do you need?'); await pick(p, t); };
const pills = (p) => p.evaluate(() => [...document.querySelectorAll('.gd-pill')].map((b) => b.textContent).join());
const picks = (p) => p.evaluate(() => [...document.querySelectorAll('.gd-pick')].map((b) => b.innerText.replace(/\n/g, ' | ')));
const toast = (p) => p.evaluate(() => document.querySelector('#toasts')?.textContent ?? '');
const st = (p, src, arg) => p.evaluate(async ([s, a]) => { const T = await import('./js/store.js'), F = await import('./js/family.js'), S = await import('./js/sync.js'), H = await import('./js/household.js'), X = await import('./js/asks.js'); return new Function('T', 'F', 'S', 'H', 'X', 'a', `return (async () => {${s}})()`)(T, F, S, H, X, a); }, [src, arg]);
const link = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash);
const turnOn = async (p) => { await link(p, '#settings/general'); await p.locator('.switch[aria-label="Guide tab"]').click(); await p.waitForSelector('.gd'); };

(async () => {
  const browser = await chromium.launch();
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({ modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }], modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8869, host: '127.0.0.1', d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' } });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const O = await openApp(browser, 'po', 'Olive', data({ tasks: [task('own1', 'Pay the bill')], habits: [habit('oh', 'Stretch', { type: 'check' })] }), { api: true });
  const M = await openApp(browser, 'pm', 'Max', data({ tasks: [task('walk', 'Walk the dog'), task('mail', 'Mail the box'), task('gym', 'Pack gym bag', { date: plus(1) })], habits: [habit('mh', 'Water', { type: 'count', target: 2, unit: 'cups' })],
    exercises: [{ id: 'e1', name: 'Bench', type: 'strength', implement: 'barbell', createdAt: 1 }], workouts: [{ id: 'w1', exerciseId: 'e1', date: TODAY, createdAt: 1, lines: [{ sets: 3, reps: 5, weight: 100 }], weightUnit: 'lb', distanceUnit: 'mi', time: null, distance: null, note: '' }] }), { api: true });
  const syncAll = async () => { for (let i = 0; i < 4; i++) for (const q of [O, M]) await st(q, 'await S.syncNow();'); };
  for (const [q, u, pid] of [[O, 'gdowner', 'po'], [M, 'gdmax', 'pm']]) await st(q, `await S.createAccount({ username: a[0], password: a[1], registerKey: a[2] }); await S.syncProfiles([a[3]]); await S.syncNow();`, [u, PW, RKEY, pid]);
  await st(O, `await H.createHousehold({ name: 'Smiths' }); await S.syncNow();`);
  const inv = await st(O, `return H.makeInvite({ name: 'Max', role: 'member' });`);
  await st(M, `await H.acceptInvite(a);`, inv.link); await syncAll();
  await st(O, `await H.refresh(); await H.confirmJoin(a);`, inv.id); await syncAll();
  const mid = await st(M, 'return F.model().me;');
  await st(O, `await F.saveItem({ kind: 'task', data: a[0], who: [a[1]], mode: 'anyone', hh: true, also: null });`, [task('x', 'Dishes'), mid]);
  await st(O, `T.update((s) => { s.tasks.push(a); });`, task('far', 'Renew passport', { date: plus(9) }));
  await syncAll(); await turnOn(O);
  // Every card, link and row in the Guide, three levels deep and the settings: only Full app leaves it. What a tap opens on top counts as staying.
  await O.locator('.gd-home').click(); await says(O, 'What do you need?');
  await O.emulateMedia({ reducedMotion: 'reduce' });
  const crawl = await O.evaluate(async () => {
    const { ctx } = await import('./js/ctx.js'), wait = (ms) => new Promise((r) => setTimeout(r, ms)), out = new Set(), seen = new Set();
    const SKIP = /^(Full app|Undo|Erase|Sign out|Turn off|Guide look|Opens to|Install|Save a backup|Bring in|.* did it|I did it|Done|Delete|Leave|Remove|Archive|Move|Skip|Mark as|Mark complete|Not today|Add one)/i;
    const real = ctx.go; ctx.go = (r) => { real(r); if (!location.hash.startsWith('#guide') || !document.querySelector('.gd')) out.add(`${path.join(' > ')} → ${r}`); };
    let path = [], n = 0;
    const btns = () => [...document.querySelectorAll('.gd-pick, .gd-tool, .gd-next, button.gd-row')].map((b) => (b.querySelector('span')?.firstChild?.textContent || b.textContent).trim());
    const press = (label) => [...document.querySelectorAll('.gd-pick, .gd-tool, .gd-next, button.gd-row')].find((b) => (b.querySelector('span')?.firstChild?.textContent || b.textContent).trim() === label)?.click();
    const shut = async () => { for (let i = 0; i < 6 && document.querySelector('.sheet-root'); i++) { (document.querySelector('.sheet-root:last-of-type .sheet-cancel') || document.querySelector('.sheet-root:last-of-type .sheet-head .icon-btn'))?.click(); await wait(30); if (document.querySelector('.sheet-root')) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); for (let j = 0; j < 20 && document.querySelector('.sheet-root'); j++) await wait(20); } };
    const settle = async () => { for (let i = 0; i < 30 && document.querySelector('.gd-flood:not(.over)'); i++) await wait(16); await wait(16); };
    const to = async (steps, root) => { document.querySelector('.gd-home').click(); await settle(); if (root) { [...document.querySelectorAll('.gd-pill')].find((b) => b.textContent === root)?.click(); await settle(); } for (const s of steps) { press(s); await settle(); } };
    const end = performance.now() + 60000;
    const walk = async (steps, root, depth) => {
      await to(steps, root);
      const title = document.querySelector('.gd h1')?.textContent; if (seen.has(title)) return; seen.add(title);
      for (const label of btns().slice(0, 12)) {
        if (SKIP.test(label) || performance.now() > end) continue;
        path = [root || 'Start', ...steps, label]; await to(steps, root); press(label); n++; await settle();
        if (!document.querySelector('.gd')) { out.add(path.join(' > ')); location.hash = '#guide'; await wait(200); continue; }
        if (document.querySelector('.sheet-root')) { await shut(); continue; }
        if (depth > 1) await walk([...steps, label], root, depth - 1);
      }
    };
    await walk([], 'Settings', 3); await walk([], null, 3);
    ctx.go = real;
    return { out: [...out], n, cards: seen.size, titles: [...seen], late: performance.now() > end };
  });
  console.log(`   ${crawl.n} taps on ${crawl.cards} cards${crawl.late ? ' (stopped at a minute)' : ''}`);
  if (process.env.SHOTS) console.log(crawl.titles.join(' | '));
  assert(crawl.out.length === 0 && !crawl.late && crawl.cards > 40, 'W nothing but Full app leaves the Guide: ' + crawl.out.join(' / '));
  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed: ' + e.stack); process.exitCode = 1; }).finally(() => process.exit());
