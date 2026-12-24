const __ROOT = require('path').resolve(__dirname, '..');
// Someone else's day in the Guide (js/guide/their.js): two signed-in phones with real taps. Real Worker in Miniflare (port 8865).
const { chromium } = require('playwright');
const fs = require('fs');
const { everyLook } = require('./guideLooks.js');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/', API = 'http://127.0.0.1:8865';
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
const pill = (p, t) => p.locator('.gd-pill', { hasText: t }).click();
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
  const mf = new Miniflare({ modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }], modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8865, host: '127.0.0.1', d1Databases: ['DB'],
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
  await syncAll(); await turnOn(O); await turnOn(M);
  const open = () => st(O, 'return T.getExternal()?.aid || null;');
  const kicker = () => O.evaluate(() => document.querySelector('.gd-kicker')?.textContent ?? '');
  const go = (t) => O.locator('.gd-links button', { hasText: t }).first().click();
  const tab = (t) => O.locator('.gd-tab', { hasText: t }).first().click();
  const noSheet = () => waitFor(async () => await O.locator('.sheet-root').count() === 0);
  const has = async (t) => (await picks(O)).some((x) => x.startsWith(t));
  const toMax = async () => { await fromStart(O, 'How’s the house'); await says(O, 'Who are you checking on?'); await pick(O, 'Max'); await waitFor(async () => /^Max/.test(await h1(O))); };
  const maxDay = async () => { await toMax(); await go('Open Max'); await waitFor(open); await waitFor(async () => /day/.test(await kicker())); };
  const maxData = async (src, arg) => { await syncAll(); return waitFor(async () => { await syncAll(); return st(M, src, arg); }, 15000); };

  await fromStart(M, 'How’s the house'); await says(M, 'Who are you checking on?'); await M.locator('.gd-pick').first().click(); await waitFor(async () => (await h1(M)) !== 'Who are you checking on?');
  assert(!(await M.locator('.gd-links button', { hasText: 'Open' }).count()), 'O1 a member can’t open someone’s day');
  await maxDay();
  assert(await open() === mid && await says(O, 'Max has 4 left') && await kicker() === 'Max’s day', 'O2 an owner opens Max’s day: ' + await h1(O) + ' / ' + await kicker());
  const l = await picks(O); assert(['Walk the dog', 'Mail the box', 'Water', 'Dishes'].every((t) => l.some((x) => x.startsWith(t))) && !l.some((x) => /Pay the bill|Stretch/.test(x)), 'O3 Max’s own items and household ones, none of yours: ' + l.join(' / '));
  await shot(O, 'their-day');
  await pick(O, 'Walk the dog'); await says(O, 'Walk the dog'); await shot(O, 'their-item');
  assert((await picks(O)).join() === 'Max did it,Nudge Max,Max can’t do it,Edit it,Look closer', 'O4 what can be done with a task: ' + (await picks(O)).join());
  assert(/^Max’s day · /.test(await kicker()), 'O5 every card says whose day it is');
  await pick(O, 'Max did it'); assert(await says(O, 'Max has 3 left') && await open() === mid, 'O6 done, back on Max’s day');
  assert(await maxData(`return T.getState().tasks.find((t) => t.id === 'walk').done;`), 'O7 and checked off on Max’s phone');
  assert(await st(O, `return !T.readProfileState('po').tasks.some((t) => t.id === 'walk');`), 'O8 nothing of Max’s got into your own data');
  await pick(O, 'Water'); await says(O, 'Water'); await pick(O, 'Add one'); assert(await waitFor(() => has('Add one (1 of 2)')), 'O9 a counted habit goes up by one');
  await tab('Max’s day'); await pick(O, 'Dishes'); await says(O, 'Dishes'); await pick(O, 'Max did it');
  assert(await waitFor(() => st(O, `return [...F.model().items.values()].some((it) => it.fields.title === 'Dishes' && F.doneDays(it.id, a).length === 1);`, mid)) && await says(O, 'Max has 2 left'), 'O10 a household item is checked off as Max');
  await pick(O, 'Mail the box'); await pick(O, 'Max can’t do it'); await says(O, 'What should happen to it?'); assert(await pills(O) === 'Cancel', 'O11 Cancel while choosing'); await shot(O, 'their-move');
  await pill(O, 'Cancel'); assert(await says(O, 'Mail the box') && await open() === mid, 'O12 Cancel goes back to the task, still Max’s day');
  await pick(O, 'Max can’t do it'); await pick(O, 'Move to tomorrow'); assert(await says(O, 'Max has 1 left'), 'O13 moved');
  await go('Done today'); await says(O, 'Which one isn’t done after all?'); assert((await picks(O)).map((x) => x.split(' |')[0]).sort().join() === 'Dishes,Walk the dog', 'O14 what Max finished: ' + (await picks(O)).join()); await pick(O, 'Walk the dog');
  await tab('Max’s day'); assert(await says(O, 'Max has 2 left'), 'O15 put back');
  await go('More for Max'); await says(O, 'What do you need for Max?'); await shot(O, 'their-more');
  await pick(O, 'Add a task'); await O.waitForSelector('.sheet-root.open'); await O.locator('.sheet-root.open input').first().fill('Call Grandma'); await O.locator('.sheet-root.open .btn.primary').click(); await noSheet();
  assert(await maxData(`return T.getState().tasks.some((t) => t.title === 'Call Grandma');`) && !(await st(O, `return T.readProfileState('po').tasks.some((t) => t.title === 'Call Grandma');`)), 'O16 a new task lands with Max, not with you');
  await pick(O, 'Coming up'); await pick(O, 'Tomorrow'); await waitFor(() => O.locator('.gd-row').count());
  const rows = await O.locator('.gd-group, .gd-row').allInnerTexts(); assert(rows.includes('Max’s tasks') && rows.some((x) => /Pack gym bag/.test(x)) && rows.some((x) => /Mail the box/.test(x)) && !rows.includes('Everyone else'), 'O17 the days ahead are Max’s: ' + rows.join(' / ')); await shot(O, 'their-tomorrow');
  await tab('More'); await O.locator('.gd-date').click(); await says(O, 'Which day?'); await pick(O, 'Yesterday'); await waitFor(() => has('Water'));
  assert(await open() === mid && !(await has('Stretch')), 'O17b the date at the top goes back through Max’s days'); await pick(O, 'Water');
  assert(await maxData(`return T.getState().logs.mh?.[a] === 2;`, plus(-1)), 'O17c and what is checked off there counts for Max’s yesterday');
  await O.locator('.gd-past button').click(); assert(await waitFor(async () => /^Max has/.test(await h1(O))) && await open() === mid, 'O17d Back to today stays with Max'); await go('More for Max'); await says(O, 'What do you need for Max?');
  await pick(O, 'Habits'); await pick(O, 'Water'); await says(O, 'Water');
  assert(!(await has('Linked')) && !(await has('Add a reading')), 'O18 no switches that belong to Max’s settings');
  await pick(O, 'Fill in days'); await O.locator(`.mc-day[aria-label$=": not done"]`).first().click();
  assert(await maxData(`return Object.keys(T.getState().logs.mh || {}).length >= 3;`), 'O19 an earlier day filled in reaches Max');
  await tab('More'); await pick(O, 'Progress'); await waitFor(() => has('Workouts') || picks(O)); const pr = await picks(O);
  assert(pr.some((x) => /Workouts/.test(x)) && !pr.some((x) => /House|Pitched/.test(x)), 'O20 progress is Max’s: ' + pr.join(' / ')); await shot(O, 'their-progress');
  await O.locator('.gd-pick', { hasText: 'Workouts' }).click(); await waitFor(async () => /Workouts/.test(await kicker()) || await O.locator('.gd-bars').count());
  await go('Records and more'); await says(O, 'What do you want to see?');
  assert(!(await has('Exercises')) && !(await has('All past')) && await has('Records'), 'O21 workouts are only for looking');
  // Leaving goes back to your own data
  await tab('Max'); await waitFor(async () => !(await open())); assert(await open() === null && !/’s day/.test(await kicker()), 'O22 a tab from before closes Max’s day');
  await go('Open Max'); await waitFor(open); await O.locator('.gd-home').click(); await says(O, 'What do you need?'); assert(await open() === null, 'O23 so does starting over');
  await pick(O, 'What’s next'); assert(await has('Pay the bill') && !(await has('Water')), 'O24 your own list again: ' + (await picks(O)).join());
  await maxDay(); await pill(O, 'Settings'); await says(O, 'What do you want to change?'); assert(await open() === null, 'O25 Settings are your own');
  await maxDay(); await pill(O, 'Full app'); await O.waitForSelector('#ext-strip'); assert(await open() === mid, 'O26 Full app shows the same day');
  await O.locator('.nav-item[data-tab="guide"]').click(); assert(await waitFor(async () => await kicker() === 'Max’s day') && await open() === mid, 'O27 and the Guide tab goes back to it');
  await pick(O, 'Water'); await says(O, 'Water'); await st(O, 'H.closeProfile();');
  assert(await waitFor(async () => await O.locator('.gd-tab', { hasText: '’s day' }).count() === 0) && !/’s day/.test(await kicker()), 'O28 if the day closes by itself, its cards go too');
  await maxDay(); await link(O, `#open/task/po/own1/${TODAY}`);
  assert(await says(O, 'Pay the bill') && await open() === null, 'O29 a notification about your own task goes back to yours');
  await link(O, `#open/hh/${mid}/pm/task/walk/${TODAY}`); await says(O, 'Walk the dog'); await pick(O, 'Open Max');
  assert(await waitFor(async () => (await picks(O)).includes('Max did it')) && await h1(O) === 'Walk the dog' && await open() === mid, 'O30 news about Max’s task opens it in Max’s day');
  assert(looks.length === 0, 'every screen fits in all five looks:\n' + looks.join('\n'));
  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed: ' + e.stack); process.exitCode = 1; }).finally(() => process.exit());
