const __ROOT = require('path').resolve(__dirname, '..');
// The details a tapped notification opens for someone else's task (js/theirTask.js, js/famReopen.js): needs two signed-in phones. Real Worker in Miniflare (port 8862).
const { chromium } = require('playwright');
const fs = require('fs');
const { everyLook } = require('./guideLooks.js');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/', API = 'http://127.0.0.1:8862';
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
const looks = []; // what the five looks get wrong on the screens below
const shot = async (p, n) => { looks.push(...await everyLook(p, n)); };
const h1 = (p) => p.evaluate(() => document.querySelector('.gd h1')?.textContent ?? null);
const says = (p, t) => waitFor(async () => (await h1(p)) === t, 4000);
const pick = async (p, t) => { await p.locator('.gd-pick', { hasText: t }).first().click(); await p.waitForFunction(() => !document.querySelector('.gd-flood:not(.over)')); }; // the flood before the next card
const pill = async (p, t) => { if (t !== 'Cancel' && !(await p.locator('.gd-pill', { hasText: t }).count())) { await p.locator('.gd-home').click(); await says(p, 'What do you need?'); } await p.locator('.gd-pill', { hasText: t }).click(); }; // Full app and Settings are on the first screen only
const fromStart = async (p, t) => { await p.locator('.gd-home').click(); await says(p, 'What do you need?'); await pick(p, t); };
const pills = (p) => p.evaluate(() => [...document.querySelectorAll('.gd-pill')].map((b) => b.textContent).join());
const picks = (p) => p.evaluate(() => [...document.querySelectorAll('.gd-pick')].map((b) => b.innerText.slice(0, -(b.querySelector('.gd-face')?.innerText.length || 0) || undefined).trim().replace(/\n/g, ' | ')));
const toast = (p) => p.evaluate(() => document.querySelector('#toasts')?.textContent ?? '');
const st = (p, src, arg) => p.evaluate(async ([s, a]) => { const T = await import('./js/store.js'), F = await import('./js/family.js'), S = await import('./js/sync.js'), H = await import('./js/household.js'), X = await import('./js/asks.js'); return new Function('T', 'F', 'S', 'H', 'X', 'a', `return (async () => {${s}})()`)(T, F, S, H, X, a); }, [src, arg]);
const link = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash);
const turnOn = async (p) => { await link(p, '#settings/general'); await p.locator('.switch[aria-label="Guide tab"]').click(); await p.waitForSelector('.gd'); };

(async () => {
  const browser = await chromium.launch();
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({ modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }], modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8862, host: '127.0.0.1', d1Databases: ['DB'],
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
  await st(O, `await F.saveItem({ kind: 'task', data: a[0], who: [a[1], F.model().me], mode: 'everyone', hh: true, also: null });`, [task('x', 'Clear the desk'), mid]);
  await syncAll();
  const fam = (title) => st(O, `return [...F.model().items.values()].find((it) => it.fields.title === a).id;`, title);
  const maxTask = (id) => st(M, `const t = T.getState().tasks.find((x) => x.id === a); return { done: !!t.done, at: t.completedAt || null };`, id);
  const until = (fn) => waitFor(async () => { await syncAll(); return fn(); }, 15000);
  const maxDoes = async (id) => { await st(M, `(await import('./js/actions.js')).toggleTask(a[0], a[1]);`, [id, TODAY]); };
  const maxDoesFam = async (id) => { await st(M, `const e = F.entryById(a[0], a[1]); await F.setCount(e, e.target);`, [id, TODAY]); await syncAll(); };
  const maxDoesFamOnly = async (id) => { await st(M, `const e = F.entryById(a[0], a[1]); await F.setCount(e, e.target); await S.syncNow();`, [id, TODAY]); };
  const sheet = () => O.evaluate(() => document.querySelector('.sheet-root.open .sheet')?.innerText ?? '');
  const inSheet = (re) => waitFor(async () => re.test(await sheet()));
  const press = (sel) => O.locator(`.sheet-root.open ${sel}`).click();
  const undo = () => O.locator('#toasts .toast-action').last().click();
  const closeAll = async () => { await O.evaluate(async () => (await import('./js/ui.js')).closeAllSheets()); await waitFor(async () => await O.locator('.sheet-root').count() === 0); };
  const pic = async (n) => { if (process.env.SHOTS) { await O.waitForTimeout(500); await O.screenshot({ path: `${process.env.SHOTS}/${n}.png` }); } };
  const theirs = (id) => `#open/hh/${mid}/pm/task/${id}/${TODAY}`;

  // Full app: Max's own task. The tap comes before this phone has the check-off.
  await st(M, `T.update((s) => { Object.assign(s.tasks.find((t) => t.id === 'walk'), { notes: 'Take the long leash', time: '17:00' }); });`); await syncAll();
  await maxDoes('walk'); await st(M, 'await S.syncNow();'); const did = await maxTask('walk');
  await link(O, theirs('walk'));
  assert(await inSheet(/Walk the dog/) && await inSheet(/Completed[\s\S]*Max\s*Today, \d/i), 'A1 a followed task’s notification opens its details, with who and when: ' + await sheet());
  assert(/5 PM/.test(await sheet()) && /long leash/.test(await sheet()) && await st(O, 'return !T.getExternal();'), 'A2 with its time and notes, and your own day stays open'); await pic('full-their-task');
  await press('#tt-thanks'); await O.waitForSelector('.thanks-sheet .thanks-tile'); await pic('full-thanks'); await O.locator('.thanks-tile').first().click();
  assert(await waitFor(async () => /Thanks sent to Max/.test(await toast(O))), 'A3 a thank-you goes to Max: ' + await toast(O));
  await press('#tt-reopen'); assert(await inSheet(/Not done/) && /marked incomplete/.test(await toast(O)), 'A4 Mark incomplete changes the card'); await pic('full-their-open');
  assert(await until(async () => !(await maxTask('walk')).done), 'A5 and Max’s own list');
  await undo(); assert(await inSheet(/Completed/i) && await until(async () => (await maxTask('walk')).at === did.at), 'A6 Undo brings it back with the time Max did it');
  await press('#tt-day'); assert(await waitFor(async () => await st(O, 'return T.getExternal()?.aid;') === mid) && await inSheet(/Mark not done/), 'A7 Max’s day is one tap away');
  await closeAll(); await st(O, 'H.closeProfile();');
  await link(O, theirs('nope')); assert(await inSheet(/isn’t here/), 'A8 a deleted task says so'); await closeAll();
  await link(O, theirs('mail')); assert(await inSheet(/Not done/) && await O.locator('#tt-nudge').count() === 1 && !(await O.locator('#tt-reopen, #tt-thanks').count()), 'A9 one still open: Nudge, nothing to take back'); await closeAll();

  // Household tasks
  const dishes = await fam('Dishes'), desk = await fam('Clear the desk'), rec = () => st(O, `const e = F.entryById(a[0], a[1]); return { done: e.done, who: F.doersOf(e) };`, [dishes, TODAY]);
  await maxDoesFam(dishes); const before = await rec();
  await link(O, `#open/hhf/${encodeURIComponent(dishes)}/${TODAY}`);
  assert(await inSheet(/Done by[\s\S]*Max\s*Today, \d/i) && await O.locator('#fd-thanks').count() === 1, 'B1 a household task: who, when and a thank-you'); await pic('full-household');
  await press('#fd-reopen'); assert(await inSheet(/Not done/) && await until(() => st(M, `return !F.entryById(a[0], a[1]).done;`, [dishes, TODAY])), 'B2 an owner marks Max’s check-off incomplete, on both phones');
  await undo(); assert(await waitFor(async () => JSON.stringify(await rec()) === JSON.stringify(before)), 'B3 Undo keeps who and when: ' + JSON.stringify([before, await rec()])); await closeAll(); await syncAll();
  await maxDoesFam(desk); await st(O, `const e = F.entryById(a[0], a[1]); await F.setCount(e, 1);`, [desk, TODAY]);
  await link(O, `#open/hhf/${encodeURIComponent(desk)}/${TODAY}`); await inSheet(/Who’s done it/i); await press('#fd-reopen');
  await O.locator('.sheet-root.open .dialog-actions button', { hasText: 'Max' }).click();
  assert(await waitFor(async () => (await st(O, `return F.entryById(a[0], a[1]).doneBy;`, [desk, TODAY])).join() === await st(O, 'return F.model().me;')), 'B4 everyone does it: only the one picked is taken back'); await closeAll(); await syncAll();
  await link(M, `#open/hhf/${encodeURIComponent(desk)}/${TODAY}`); await M.waitForSelector('.sheet-root.open .family-details');
  assert(!(await M.locator('#fd-reopen').count()), 'B5 a member can’t take back someone else’s'); await M.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());

  // The Guide
  await turnOn(O); await link(O, theirs('walk'));
  assert(await says(O, 'Walk the dog') && await waitFor(async () => (await picks(O)).join() === 'Say thank you,Mark incomplete,Look closer,Open Max’s day'), 'C1 the Guide’s card has the same: ' + (await picks(O)).join());
  assert(/Max did it · today, \d[\s\S]*Due today, 5 PM[\s\S]*long leash/.test(await O.locator('.gd-lead').innerText()), 'C2 and the details: ' + await O.locator('.gd-lead').innerText()); await shot(O, 'theirs-done');
  await pick(O, 'Look closer'); assert(await inSheet(/Completed/i) && !(await O.locator('#tt-day').count()), 'C3 Look closer has all of it'); await pic('guide-closer');
  await press('#tt-reopen'); await inSheet(/Not done/); await closeAll(); assert(await waitFor(async () => (await picks(O)).join() === 'Nudge Max,Look closer,Open Max’s day'), 'C4 the card follows: ' + (await picks(O)).join());
  await maxDoesFam(dishes).catch(() => {}); await link(O, `#open/hhf/${encodeURIComponent(dishes)}/${TODAY}`); await says(O, 'Dishes');
  assert(await waitFor(async () => (await picks(O)).join() === 'Say thank you,Mark incomplete,Look closer'), 'C5 a household task, too: ' + (await picks(O)).join()); await shot(O, 'household-done');
  await pick(O, 'Mark incomplete'); assert(await waitFor(async () => (await picks(O)).some((x) => /Mark complete/.test(x))), 'C6 and it is open again: ' + (await picks(O)).join());
  // Later, without the notification
  await maxDoesFam(dishes); await maxDoes('walk'); await syncAll(); await fromStart(O, /^House/); await O.locator('.gd-tool', { hasText: 'Completed tasks' }).click(); await says(O, 'Completed tasks');
  const rows = () => O.evaluate(() => [...document.querySelectorAll('button.gd-row')].map((x) => x.innerText.replace(/\s+/g, ' ')));
  assert(await waitFor(async () => { const l = (await rows()).join(); return /Dishes/.test(l) && /Walk the dog/.test(l); }) && !(await rows()).some((x) => /Pay the bill|Water/.test(x)), 'D1 House › Completed tasks has what the others finished, without habits: ' + (await rows()).join(' / ')); await O.evaluate(async () => (await import('./js/toast.js')).clearToast()); await shot(O, 'completed');
  await O.locator('button.gd-row', { hasText: 'Walk the dog' }).click();
  assert(await waitFor(async () => (await picks(O)).join() === 'Say thank you,Mark incomplete,Look closer,Open Max’s day'), 'D2 a tap opens the card with Say thank you: ' + (await picks(O)).join());
  await pick(O, 'Say thank you'); await O.locator('.thanks-tile').first().click(); assert(await waitFor(async () => /Thanks sent to Max/.test(await toast(O))), 'D3 and the thank-you goes out'); await closeAll();
  await O.locator('.gd-tab', { hasText: 'Completed' }).click(); await says(O, 'Completed tasks'); await O.locator('button.gd-row', { hasText: 'Dishes' }).click();
  assert(await says(O, 'Dishes') && await waitFor(async () => (await picks(O)).join() === 'Say thank you,Mark incomplete,Look closer'), 'D4 a household task, too: ' + (await picks(O)).join());
  // The notification is ahead of this phone.
  const tapDishes = async () => { await link(O, '#guide'); await link(O, `#open/hhf/${encodeURIComponent(dishes)}/${TODAY}`); }, cardTitle = () => O.evaluate(() => document.querySelector('.gd-card h1')?.textContent ?? '');
  await st(O, `const e = F.entryById(a[0], a[1]); await F.setCount(e, 0); for (const x of F.doersOf(e)) await F.setCountFor(e, x.aid, 0).catch(() => {});`, [dishes, TODAY]); await syncAll(); await closeAll();
  assert(await until(() => st(M, `return !F.entryById(a[0], a[1]).done;`, [dishes, TODAY])), 'E0 open again on both');
  await tapDishes(); assert(await waitFor(async () => await cardTitle() === 'Dishes'), 'E1 one that is still open shows its card');
  await maxDoesFamOnly(dishes); await st(O, 'await S.syncNow();');
  assert(await waitFor(async () => (await picks(O)).join() === 'Say thank you,Mark incomplete,Look closer'), 'E2 and turns into the finished one when Max’s check-off arrives: ' + (await picks(O)).join());
  await pick(O, 'Mark incomplete'); await waitFor(async () => !(await picks(O)).includes('Mark incomplete')); await syncAll(); assert(await until(() => st(M, `return !F.entryById(a[0], a[1]).done;`, [dishes, TODAY])), 'E3 open again');
  await maxDoesFamOnly(dishes); const stale = await st(O, `return !F.entryById(a[0], a[1]).done;`, [dishes, TODAY]); await tapDishes();
  assert(stale && await waitFor(async () => (await picks(O)).join() === 'Say thank you,Mark incomplete,Look closer') && !(await cardTitle()), 'E4 a tap before the check-off got here opens the finished card: ' + (await picks(O)).join());
  assert(!looks.length, 'L1 the looks: ' + looks.join(' / '));
  assert(!errs.length, 'no page errors: ' + errs.join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + e.stack); process.exit(1); });
