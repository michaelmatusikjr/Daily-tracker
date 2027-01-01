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
  const go = (t) => O.locator('.gd-tool', { hasText: t }).first().click();
  const tab = (t) => O.locator('.gd-tab', { hasText: t }).first().click();
  const noSheet = () => waitFor(async () => await O.locator('.sheet-root').count() === 0);
  const has = async (t) => (await picks(O)).some((x) => x.startsWith(t));
  const toMax = async () => { await fromStart(O, /^House/); await says(O, 'Who are you checking on?'); await pick(O, 'Max'); await waitFor(async () => /^Max (has|is)/.test(await h1(O)) && await open() === mid); };
  const maxDay = toMax;
  const tools = () => O.locator('.gd-tool').allInnerTexts();
  const maxData = async (src, arg) => { await syncAll(); return waitFor(async () => { await syncAll(); return st(M, src, arg); }, 15000); };

  await fromStart(M, /^House/); await says(M, 'Who are you checking on?'); await M.locator('.gd-pick').first().click(); await waitFor(async () => (await h1(M)) !== 'Who are you checking on?');
  assert(!(await M.locator('.gd-tool', { hasText: 'Open' }).count()), 'O1 a member can’t open someone’s day');
  // What an owner follows of Max's own
  await fromStart(O, /^House/); await says(O, 'Who are you checking on?'); assert(await waitFor(async () => (await picks(O)).join() === 'Max | 4 left'), 'V0 House counts what Max’s day lists: ' + (await picks(O)).join());
  await toMax(); assert(await open() === mid && await kicker() === 'Max’s day' && (await O.locator('.gd-tab').allInnerTexts()).join() === 'Start,House,Max’s day' && (await picks(O)).length === 4, 'V1 one tap on Max opens the whole day, followed or not: ' + (await picks(O)).join(' / '));
  const W = `const W = await import('./js/watch.js'); await waitFor2(() => W.available());`.replace('waitFor2(() => W.available())', '(async () => { for (let i = 0; i < 50 && !W.available(); i++) await new Promise((r) => setTimeout(r, 100)); })()');
  await st(O, `${W} await W.toggleItem({ kind: 'task', id: 'walk', aid: a, pid: 'pm', title: 'Walk the dog', personName: 'Max' });`, mid);
  await toMax(); assert((await picks(O)).filter((x) => /Walk the dog/.test(x)).length === 1, 'V2 a task you follow is there once: ' + (await picks(O)).join(' / '));
  await st(O, `${W} await W.setPersonFollow(a, 'Max', 'task', ['done']);`, mid);
  await toMax(); assert(!/Needs attention/.test((await tools()).join()), 'V3 nothing late, no Needs attention: ' + (await tools()).join(' / '));
  await st(M, `T.update((s) => { s.tasks.find((t) => t.id === 'mail').time = '00:00'; });`); await syncAll();
  assert(await waitFor(async () => /1 late/.test(await O.evaluate(() => [...document.querySelectorAll('.gd-tool')].map((b) => b.innerText).join()))), 'V4 a late one is behind Needs attention, as soon as it syncs');
  await go('Needs attention'); await says(O, 'Mail the box'); assert(/^Max’s own task/.test(await O.locator('.gd-card .gd-kicker').innerText()) && /Nudge/.test(await O.locator('.gd-card').innerText()), 'V5 its card: whose it is, and Nudge'); await shot(O, 'person-late');
  await O.locator('.gd-card button', { hasText: 'Open it in Max’s day' }).click(); assert(await says(O, 'Mail the box') && await waitFor(async () => await open() === mid) && await has('Max did it'), 'V6 it opens in Max’s day');
  await O.locator('.gd-tab', { hasText: 'Needs attention' }).click(); await O.locator('.gd-card button', { hasText: 'Later' }).click(); await O.locator('.gd-done button', { hasText: 'Back to Max' }).click(); assert(await says(O, 'Max has 4 left') && await open() === mid, 'V7 and the last card leads back to Max’s day');
  // Late habits of others stay quiet; tasks from earlier days need you, one-time and repeating ones.
  const toolText = () => O.evaluate(() => [...document.querySelectorAll('.gd-tool')].map((b) => b.innerText).join());
  await st(M, `T.update((s) => { s.tasks.find((t) => t.id === 'mail').time = null; s.habits[0].target = '00:00'; });`); await syncAll();
  await st(O, `${W} await W.setPersonFollow(a, 'Max', 'habit', ['done']);`, mid);
  await toMax(); assert(await waitFor(() => has('Water')) && await waitFor(async () => !/Needs attention/.test(await toolText())) && !(await O.locator('.gd-pick small.warn').count()), 'V7b a late habit of Max’s shows without a late tag and needs nothing: ' + (await picks(O)).join(' / '));
  await st(O, `for (const d of a[0]) await F.saveItem({ kind: 'task', data: d, who: [a[1]], mode: 'anyone', hh: true, also: null });`, [[task('x', 'Old errand', { date: plus(-2) }), task('x', 'Mow the lawn', { date: plus(-1), recur: { type: 'interval', days: [], interval: 5 } })], mid]);
  await syncAll(); await toMax(); assert(await waitFor(async () => /2 late/.test(await toolText())), 'V7c tasks left from earlier days are behind Needs attention: ' + await toolText()); await shot(O, 'person-overdue');
  await go('Needs attention'); await says(O, 'Old errand'); assert(/^From /.test(await O.locator('.gd-card .gd-say').innerText()), 'V7d with the day it was due'); await shot(O, 'overdue-card');
  await O.locator('.gd-card button', { hasText: 'Mark complete' }).click(); await says(O, 'Who did it?'); await pick(O, 'Max');
  if (await waitFor(() => O.locator('.sheet-root.open').count(), 1500)) await O.locator('.sheet-root.open button', { hasText: 'Just now' }).first().click();
  assert(await waitFor(() => says(O, 'Mow the lawn')), 'V7e marked complete, it’s gone and the next one comes up: ' + await h1(O));
  await st(O, `for (const it of F.model().items.values()) if (it.fields.title === 'Mow the lawn') await F.setCount(F.entryById(it.id, a[0]), 1, { day: a[0], at: null });
    await (await import('./js/watch.js')).setPersonFollow(a[1], 'Max', 'habit', null);`, [plus(-1), mid]); await syncAll();
  await toMax(); await waitFor(() => has('Walk the dog')); await pick(O, 'Walk the dog'); assert(await says(O, 'Walk the dog') && await waitFor(async () => await open() === mid), 'V8 a tap opens it in Max’s day');
  await O.locator('.gd-home').click(); await waitFor(async () => !(await open()));
  await maxDay();
  assert(await open() === mid && await says(O, 'Max has 4 left') && await kicker() === 'Max’s day', 'O2 an owner opens Max’s day: ' + await h1(O) + ' / ' + await kicker());
  const l = await picks(O); assert(['Walk the dog', 'Mail the box', 'Water', 'Dishes'].every((t) => l.some((x) => x.startsWith(t))) && !l.some((x) => /Pay the bill|Stretch/.test(x)), 'O3 Max’s own items and household ones, none of yours: ' + l.join(' / '));
  await shot(O, 'their-day');
  await pick(O, 'Walk the dog'); await says(O, 'Walk the dog'); await shot(O, 'their-item');
  assert((await picks(O)).join() === 'Max did it,Nudge Max,Max can’t do it,Edit it,Look closer', 'O4 what can be done with a task: ' + (await picks(O)).join());
  assert(/^Max’s day · /.test(await kicker()), 'O5 every card says whose day it is');
  await pick(O, 'Max did it'); assert(await waitFor(async () => /Max did it/i.test(await O.evaluate(() => document.querySelector('.gd-cheer')?.textContent ?? '')), 3000), 'O6a the big moment says who did it'); assert(await says(O, 'Max has 3 left') && await open() === mid, 'O6 done, back on Max’s day');
  assert(await maxData(`return T.getState().tasks.find((t) => t.id === 'walk').done;`), 'O7 and checked off on Max’s phone');
  assert(await st(O, `return !T.readProfileState('po').tasks.some((t) => t.id === 'walk');`), 'O8 nothing of Max’s got into your own data');
  await pick(O, 'Water'); await says(O, 'Water'); assert((await picks(O)).join() === 'Nudge Max,Edit it,Look closer', 'O9 Max’s habit is only for Max to check off: ' + (await picks(O)).join()); await shot(O, 'their-habit');
  await tab('Max’s day'); await pick(O, 'Dishes'); await says(O, 'Dishes'); await pick(O, 'Mark complete'); await says(O, 'Who did it?'); await pick(O, 'Max');
  assert(await waitFor(() => st(O, `return [...F.model().items.values()].some((it) => it.fields.title === 'Dishes' && F.doneDays(it.id, a).length === 1);`, mid)) && await says(O, 'Max has 2 left'), 'O10 a household item is checked off as Max');
  await pick(O, 'Mail the box'); await pick(O, 'Max can’t do it'); await says(O, 'What should happen to it?'); assert(await pills(O) === 'Cancel', 'O11 Cancel while choosing'); await shot(O, 'their-move');
  await pill(O, 'Cancel'); assert(await says(O, 'Mail the box') && await open() === mid, 'O12 Cancel goes back to the task, still Max’s day');
  await pick(O, 'Max can’t do it'); await pick(O, 'Move to tomorrow'); assert(await says(O, 'Max has 1 left'), 'O13 moved');
  await go('Completed tasks'); await says(O, 'What Max finished'); const doneRows = () => O.evaluate(() => [...document.querySelectorAll('button.gd-row > span')].filter((x) => x.querySelector('small')).map((x) => x.firstChild.textContent).sort().join());
  assert(await waitFor(async () => await doneRows() === 'Dishes,Old errand,Walk the dog') && await open() === null, 'O14 what Max finished, back in your own day: ' + await doneRows()); await O.locator('button.gd-row', { hasText: 'Walk the dog' }).click();
  await waitFor(async () => (await picks(O)).includes('Mark incomplete')); await pick(O, 'Mark incomplete'); await waitFor(async () => !(await picks(O)).includes('Mark incomplete')); await pick(O, 'Open Max’s day'); await tab('Max’s day'); assert(await says(O, 'Max has 2 left'), 'O15 put back');
  await go('More for Max'); await says(O, 'What do you need for Max?'); await shot(O, 'their-more');
  await pick(O, 'Add a task'); await O.waitForSelector('.sheet-root.open'); await O.locator('.sheet-root.open input').first().fill('Call Grandma'); await O.locator('.sheet-root.open .btn.primary').click(); await noSheet();
  assert(await maxData(`return T.getState().tasks.some((t) => t.title === 'Call Grandma');`) && !(await st(O, `return T.readProfileState('po').tasks.some((t) => t.title === 'Call Grandma');`)), 'O16 a new task lands with Max, not with you');
  await pick(O, 'Coming up'); assert(await says(O, 'Max’s upcoming tasks'), 'O16b in Max’s day, Coming up is Max’s'); await go('Look at one day'); await O.waitForSelector('.sheet-root.open'); await O.locator('.sheet-root.open .btn.primary').click(); await noSheet(); await waitFor(async () => (await O.locator('.gd-group').count()) > 0);
  const rows = await O.locator('.gd-group, .gd-row').allInnerTexts(); assert(rows.includes('Max’s tasks') && rows.some((x) => /Pack gym bag/.test(x)) && rows.some((x) => /Mail the box/.test(x)) && !rows.includes('Everyone else'), 'O17 the days ahead are Max’s: ' + rows.join(' / ')); await shot(O, 'their-tomorrow');
  await tab('More'); await O.locator('.gd-date').click(); await says(O, 'Which day?'); await st(O, `T.update((s) => { s.tasks.push(a); });`, task('feed', 'Feed the cat', { date: plus(-1) })); await pick(O, 'Yesterday'); await waitFor(() => has('Feed the cat'));
  assert(await open() === mid && (await picks(O)).length === 1, 'O17b the date at the top goes back through Max’s days, without the habits: ' + (await picks(O)).join(' / ')); await pick(O, 'Feed the cat'); await O.locator('.when-pick', { hasText: 'Yesterday' }).click();
  assert(await maxData(`return T.getState().tasks.find((t) => t.id === 'feed')?.done === true;`), 'O17c and what is checked off there counts for Max’s yesterday');
  await O.locator('.gd-past button').click(); assert(await waitFor(async () => /^Max has/.test(await h1(O))) && await open() === mid, 'O17d Back to today stays with Max'); await go('More for Max'); await says(O, 'What do you need for Max?');
  await pick(O, 'Habits'); await pick(O, 'Water'); await says(O, 'Water');
  assert(!(await has('Linked')) && !(await has('Add a reading')), 'O18 no switches that belong to Max’s settings');
  await pick(O, 'See the days'); assert(await says(O, 'Which days it was done') && await O.locator('.mc-day.view').count() > 0 && await O.locator('button.mc-day:enabled').count() === 0, 'O19 Max’s days are only for looking');
  await tab('More'); await pick(O, 'Progress'); await waitFor(async () => (await O.locator('.gd-tool').count()) > 1); const pr = await O.locator('.gd-row, .gd-seg button, .gd-tool').allInnerTexts();
  assert(pr.some((x) => /^Workouts/.test(x)) && pr.some((x) => /Mow the lawn/.test(x)) && !pr.some((x) => /Everyone|Olive/.test(x)), 'O20 progress is Max’s: ' + pr.join(' / ')); await shot(O, 'their-progress');
  await go('Workouts'); await waitFor(async () => /Workouts/.test(await kicker()) || await O.locator('.gd-bars').count());
  await go('Records and more'); await says(O, 'What do you want to see?');
  assert(!(await has('Exercises')) && !(await has('All past')) && await has('Records'), 'O21 workouts are only for looking');
  // Leaving goes back to your own data
  await tab('Completed'); await waitFor(async () => !(await open())); assert(await says(O, 'What Max finished') && await open() === null && !/’s day/.test(await kicker()), 'O22 a tab from before closes Max’s day');
  await toMax(); await go('More for Max'); await pick(O, 'More about Max'); assert(await says(O, 'Max') && await waitFor(async () => !(await open())), 'O22b Max’s household settings are over your own day'); await toMax(); await O.locator('.gd-home').click(); await says(O, 'What do you need?'); assert(await open() === null, 'O23 so does starting over');
  await pick(O, /^Today/); assert(await has('Pay the bill') && !(await has('Water')), 'O24 your own list again: ' + (await picks(O)).join());
  await maxDay(); await pill(O, 'Settings'); await says(O, 'What do you want to change?'); assert(await open() === null, 'O25 Settings are your own');
  await maxDay(); assert(await pills(O) === '', 'O26 no Full app or Settings in Max’s day: ' + await pills(O)); assert(await O.locator('.gd-needs').count() === 0, 'O27 nor a number: Max’s items don’t need you'); await O.evaluate(async () => (await import('./js/ctx.js')).ctx.go('today')); await O.waitForSelector('#ext-strip');
  // Someone else's habit, in the full app
  await O.locator('.nav-item[data-tab="today"]').click(); const hr = O.locator('li', { has: O.locator('.habit-count') }).filter({ hasText: 'Water' }).first(); await hr.waitFor();
  assert(await hr.locator('.habit-count').isDisabled(), 'Z1 Max’s habit can’t be tapped in the full app'); if (process.env.SHOTS) await O.screenshot({ path: process.env.SHOTS + '/full-their-habit.png' });
  const tried = await st(O, `const A = await import('./js/actions.js'), I = await import('./js/itemMenu.js'), k = a; const was = JSON.stringify([T.getState().logs, T.getState().habits]);
    A.bumpHabit('mh', k, 1); A.toggleHabitDay('mh', k); A.setHabitValue('mh', k, 2); A.setMissed('habit', 'mh', k, true); A.resetHabitDay('mh', k);
    return { same: JSON.stringify([T.getState().logs, T.getState().habits]) === was, menu: I.habitMenu('mh', k).items.filter(Boolean).map((i) => i.label).join() };`, TODAY);
  assert(tried.same && !/Add one|Mark|Reset/.test(tried.menu) && /Edit/.test(tried.menu), 'Z2 nor any other way, but it can be edited: ' + JSON.stringify(tried));
  await O.locator('.nav-item[data-tab="guide"]').click(); assert(await waitFor(async () => await kicker() === 'Max’s day') && await open() === mid, 'O27 and the Guide tab goes back to it');
  await pick(O, 'Water'); await says(O, 'Water'); await st(O, 'H.closeProfile();');
  assert(await waitFor(async () => await O.locator('.gd-tab', { hasText: '’s day' }).count() === 0) && !/’s day/.test(await kicker()), 'O28 if the day closes by itself, its cards go too');
  await maxDay(); await link(O, `#open/task/po/own1/${TODAY}`);
  assert(await says(O, 'Pay the bill') && await open() === null, 'O29 a notification about your own task goes back to yours');
  await link(O, `#open/hh/${mid}/pm/task/walk/${TODAY}`); await says(O, 'Walk the dog'); await pick(O, 'Open Max');
  assert(await waitFor(async () => (await picks(O)).includes('Max did it')) && await h1(O) === 'Walk the dog' && await open() === mid, 'O30 news about Max’s task opens it in Max’s day');
  // Coming up with a household: mine, the household's, or both
  await O.locator('.gd-home').click(); await waitFor(async () => await open() === null);
  await st(O, `T.update((s) => { s.tasks.push(...a); });`, [task('oa', 'Renew passport', { date: plus(40) }), task('or', 'Backup laptop', { recur: { type: 'daily', days: [], interval: 2 } })]);
  await st(O, `for (const [d, who, mode] of a) await F.saveItem({ kind: 'task', data: d, who, mode, hh: true, also: null });`, [[task('x', 'Clean gutters', { date: plus(5) }), [mid], 'anyone'], [task('x', 'Mop floor', { date: plus(3), recur: { type: 'weekly', days: [], interval: 2 } }), [mid, await st(O, 'return F.model().me;')], 'anyone']]);
  await st(M, `T.update((s) => { s.tasks.push(a); });`, task('walk2', 'Vet visit', { date: plus(6) })); await st(M, `T.update((s) => { s.tasks.push(a); });`, task('piano', 'Practice piano'));
  await st(O, `await F.saveItem({ kind: 'task', data: a[0], who: [a[1]], mode: 'anyone', hh: true, also: null });`, [task('x', 'Laundry today'), mid]); await syncAll();
  const rowsOf = async (q, t) => { await fromStart(q, /^Today/); await q.locator('.gd-tool', { hasText: 'Coming up' }).click(); await says(q, 'Whose upcoming tasks?'); if (t) { await pick(q, t); await waitFor(async () => !/Getting/.test(await q.evaluate(() => document.querySelector('.gd-say')?.textContent ?? ''))); const m = q.locator('.gd-more'); if (await m.count()) await m.click(); } return q.evaluate(() => { let day = ''; return [...document.querySelectorAll('.gd-list > *')].flatMap((e) => { if (e.matches('.gd-group')) { day = e.innerText; return []; } return [`${e.innerText.trim().replace(/\s*\n\s*/g, ' | ')} | ${day}`]; }); }); };
  const names = (l) => l.map((x) => x.split(' | ')[0]);
  await rowsOf(O); assert((await picks(O)).map((x) => x.split(' | ')[0]).join() === 'My upcoming tasks,My household’s upcoming tasks,Mine and my household’s', 'U1 three options: ' + (await picks(O)).join(' / ')); await shot(O, 'coming-who');
  const mine = await rowsOf(O, 'My upcoming tasks'); await shot(O, 'coming-mine');
  assert(['Backup laptop', 'Mop floor', 'Renew passport'].every((t) => names(mine).filter((x) => x === t).length === 1) && !names(mine).some((x) => /gutters|Vet|Gym/i.test(x)), 'U2 mine: ' + mine.join(' / '));
  const theirs = await rowsOf(O, 'My household’s'); await shot(O, 'coming-household');
  assert(['Clean gutters', 'Mop floor', 'Vet visit', 'Pack gym bag'].every((t) => names(theirs).includes(t)) && !names(theirs).some((x) => /laptop|passport/.test(x)) && theirs.some((x) => /^Vet visit \| Max \|/.test(x)), 'U3 the household’s, with whose it is: ' + theirs.join(' / '));
  const both = await rowsOf(O, 'Mine and my'); await shot(O, 'coming-both');
  assert(['Backup laptop', 'Clean gutters', 'Mop floor', 'Renew passport', 'Vet visit'].every((t) => names(both).filter((x) => x === t).length === 1), 'U4 both together, each once: ' + both.join(' / '));
  const rowFaces = (q) => q.evaluate(() => Object.fromEntries([...document.querySelectorAll('.gd-row:not(.gd-more)')].map((b) => [b.querySelector('span').firstChild.textContent, b.querySelector(':scope > .gd-face')?.textContent ?? null])));
  const bf = await rowFaces(O); assert(!Object.values(bf).includes(null) && bf['Backup laptop'] === 'GD' && bf['Vet visit'] === 'MA' && bf['Mop floor'] === '', 'U4a a picture on every row: yours, Max’s, the household’s on a shared one: ' + JSON.stringify(bf));
  assert(theirs.some((x) => /^Laundry today .*Max.*Today/.test(x)) && theirs.some((x) => /^Practice piano \| Max \|.*Today/.test(x)) && !names(mine).some((x) => /Laundry today|piano/.test(x)) && names(both).filter((x) => /Laundry today|piano/.test(x)).length === 2, 'U4b what Max has left today is there too, the household’s and Max’s own');
  await O.locator('.gd-row', { hasText: 'Laundry today' }).click(); assert(await says(O, 'Laundry today') && (await picks(O)).some((x) => /Mark complete/.test(x)), 'U4c a household one opens its card: ' + (await picks(O)).join()); await O.locator('.gd-tab', { hasText: 'Everyone' }).click();
  await O.locator('.gd-row', { hasText: 'Practice piano' }).click(); assert(await says(O, 'Practice piano') && (await picks(O)).includes('Max did it') && await open() === mid, 'U4d Max’s own opens in Max’s day'); await O.locator('.gd-tab', { hasText: 'Everyone' }).click(); await waitFor(async () => await open() === null && await O.locator('.gd-row').count() > 0); if (await O.locator('.gd-more').count()) await O.locator('.gd-more').click();
  await O.locator('.gd-row', { hasText: 'Vet visit' }).click(); assert(await says(O, 'Vet visit') && await waitFor(async () => await open() === mid), 'U5 someone’s own task opens in their day'); await pick(O, 'Move it to today');
  await O.locator('.gd-tab', { hasText: 'Everyone' }).click(); assert(await waitFor(async () => await open() === null && await O.locator('.gd-row').count() > 0 && await O.evaluate(() => { let e = [...document.querySelectorAll('.gd-row')].find((x) => /Vet visit/.test(x.innerText)); while (e && !e.matches('.gd-group')) e = e.previousElementSibling; return e?.innerText === 'Today'; })), 'U6 and what was moved to today there is under today on return');
  const mm = await rowsOf(M, 'My household’s'); assert(names(mm).includes('Mop floor') && !names(mm).some((x) => /passport|laptop|Vet/.test(x)), 'U7 a member doesn’t see others’ own tasks: ' + mm.join(' / '));
  // I did something for someone else
  await st(O, `for (const [d, who, mode, also] of a) await F.saveItem({ kind: 'task', data: d, who, mode, hh: true, also });`, [[task('x', 'Wash the car'), [mid], 'anyone', null], [task('x', 'Clear the desk'), [mid, await st(O, 'return F.model().me;')], 'everyone', null], [task('x', 'Sweep the porch'), [await st(O, 'return F.model().me;')], 'anyone', 'all']]); await syncAll();
  await st(O, `await F.saveItem({ kind: 'task', data: a[0], who: [a[1], F.model().me], mode: 'anyone', hh: true, also: null });`, [task('x', 'Buy milk'), mid]); await syncAll();
  const forThem = async (q) => { await q.locator('.gd-home').click(); await says(q, 'What do you need?'); await q.locator('.gd-tool', { hasText: 'Did it for someone' }).click(); await says(q, 'What did you do for someone?'); };
  const recOf = (q, title) => st(q, `return F.history().filter((r) => r.title === a).map((r) => [r.aid, r.by || null]);`, title), oid = await st(O, 'return F.model().me;'), titles = async (q) => (await picks(q)).map((x) => x.split(' | ').find((y) => y.length > 2));
  const faces = (q) => q.evaluate(() => Object.fromEntries([...document.querySelectorAll('.gd-pick')].map((b) => [b.querySelector(':scope > span').textContent, !!b.querySelector('.gd-face')])));
  const undone = async (q) => waitFor(async () => !(await q.locator('.gd-cheer').count()));
  await forThem(O); assert(await waitFor(async () => (await titles(O)).includes('Walk the dog')), 'X1 one list, straight away: ' + (await picks(O)).join(' / ')); await shot(O, 'for-what');
  const list = await picks(O), row = (t) => list.find((x) => x.includes(t)) || '';
  assert(/Max/.test(row('Wash the car')) && /Max/.test(row('Clear the desk')) && /Max’s own/.test(row('Walk the dog')) && /Anyone’s/.test(row('Buy milk')) && list.filter((x) => /Buy milk/.test(x)).length === 1 && !list.some((x) => /Pay the bill|Sweep/.test(x)), 'X2 whose each is, none of only yours: ' + list.join(' / '));
  const f = await faces(O); assert(f['Wash the car'] && f['Walk the dog'] && f['Buy milk'] === false, 'X2b with that person’s picture, and none on what anyone can do: ' + JSON.stringify(f));
  await pick(O, 'Wash the car'); assert(await waitFor(async () => JSON.stringify(await recOf(O, 'Wash the car')) === JSON.stringify([[oid, null]])), 'X3 a household item counts as done by you: ' + JSON.stringify(await recOf(O, 'Wash the car'))); await undone(O);
  await pick(O, 'Clear the desk'); assert(await waitFor(async () => JSON.stringify(await recOf(O, 'Clear the desk')) === JSON.stringify([[mid, oid]])), 'X4 on an Everyone item it is Max’s share, checked off by you, and not your own: ' + JSON.stringify(await recOf(O, 'Clear the desk')));
  await O.locator('#toasts button', { hasText: 'Undo' }).last().click(); assert(await waitFor(async () => (await recOf(O, 'Clear the desk')).length === 0), 'X5 Undo takes it back'); await undone(O);
  await pick(O, 'Walk the dog'); assert(await says(O, 'Walk the dog') && await waitFor(async () => await open() === mid && (await picks(O)).includes('Max did it')), 'X6 Max’s own opens in Max’s day');
  await O.locator('.gd-tab', { hasText: 'For someone' }).click(); assert(await says(O, 'What did you do for someone?') && await waitFor(async () => await open() === null), 'X7 and back');
  await syncAll(); await forThem(M); assert((await titles(M)).sort().join() === 'Buy milk,Sweep the porch', 'X8 a member sees only what they may check off: ' + (await picks(M)).join(' / '));
  await pick(M, 'Sweep the porch'); assert(await waitFor(async () => JSON.stringify(await recOf(M, 'Sweep the porch')) === JSON.stringify([[mid, null]])), 'X9 done by Max: ' + JSON.stringify(await recOf(M, 'Sweep the porch'))); await undone(M);
  await pick(M, 'Buy milk'); assert(await says(M, 'Nothing to check off for anyone'), 'X10 and nothing is left');
  // Household habits: only the people they are for
  const hab = (name) => ({ ...habit('x', name, { type: 'check', target: 1, unit: '' }) });
  await st(O, `const me = F.model().me; for (const [d, who, mode, also, hh] of a) await F.saveItem({ kind: 'habit', data: d, who: who.map((w) => w || me), mode, also, hh });`,
    [[hab('Floss'), [mid], 'anyone', null, true], [hab('Make the bed'), [mid, null], 'everyone', null, false], [hab('Read together'), [mid, null], 'anyone', null, true], [hab('Journal'), [null], 'anyone', [mid], true]]); await syncAll();
  const tryIt = (q, title, as) => st(q, `const id = [...F.model().items.values()].find((it) => it.fields.name === a[0]).id, d = F.dayEntries(a[1], a[2]), e = [...d.mine, ...d.group].find((x) => x.id === id);
    return { can: F.canTick(e), did: await F.setCount(e, 1), share: a[3] ? await F.setCountFor(e, a[3], 1) : null, by: F.entryById(id, a[1]).doneBy };`, [title, TODAY, as || null, title === 'Make the bed' && q === O ? mid : null]);
  let t = await tryIt(O, 'Floss'); assert(!t.can && !t.did && !t.by.length, 'H1 an owner can’t check off Max’s household habit: ' + JSON.stringify(t));
  t = await tryIt(O, 'Floss', mid); assert(!t.can && !t.did && !t.by.length, 'H2 nor from Max’s day: ' + JSON.stringify(t));
  t = await tryIt(O, 'Make the bed'); assert(t.can && t.did && t.share === false && t.by.join() === oid, 'H3 an Everyone habit: your own share only: ' + JSON.stringify(t));
  t = await tryIt(M, 'Journal'); assert(!t.can && !t.did, 'H4 a member ticked as a helper before can’t either: ' + JSON.stringify(t));
  t = await tryIt(M, 'Floss'); assert(t.can && t.did && t.by.join() === mid, 'H5 Max checks off Max’s: ' + JSON.stringify(t)); await syncAll();
  assert(await st(O, `const e = [...F.dayEntries(a).group].find((x) => x.item.name === 'Floss'); return e.done && !F.canUntick(e) && await F.setCount(e, 0) === false;`, TODAY), 'H6 and an owner can’t undo it');
  t = await tryIt(O, 'Read together'); assert(t.can && t.did && t.by.length === 1, 'H7 one that any of you can do still takes one check: ' + JSON.stringify(t));
  assert(await st(M, `const e = [...F.dayEntries(a).mine].find((x) => x.item.name === 'Floss'); return await F.setCount(e, 0);`, TODAY), 'H8 Max can undo it'); await syncAll();
  await forThem(O); assert(!(await picks(O)).some((x) => /Floss|bed|together|Journal|Water|Stretch/.test(x)), 'H9 no habits under what you did for someone: ' + (await picks(O)).join(' / '));
  await toMax(); await pick(O, 'Floss'); await says(O, 'Floss'); assert(!(await picks(O)).some((x) => /did it/.test(x)), 'H10 its card has no check-off: ' + (await picks(O)).join()); await shot(O, 'max-habit');
  // Your household habit with no goal, on a day that is over
  await st(O, `const me = F.model().me; await F.saveItem({ kind: 'habit', data: a, who: [me, '${mid}'], mode: 'everyone', also: null, hh: true, entry: null });
    const m = F.model(), it = [...m.items.values()].find((x) => x.fields.name === 'Ate out'); it.fields.createdAt = a.createdAt; await F.saveItem({ entry: { ...it, item: it.fields }, kind: 'habit', data: it.fields, who: it.who, mode: 'everyone', also: null, hh: true });`, { ...habit('x', 'Ate out', { type: 'none', target: 1, unit: '' }) });
  const ate = () => st(O, `const e = F.dayEntries(a).mine.find((x) => x.item.name === 'Ate out'); return e ? e.n : null;`, plus(-1));
  await O.locator('.gd-home').click(); await says(O, 'What do you need?'); await O.locator('.gd-date').click(); await says(O, 'Which day?'); await pick(O, 'Yesterday'); assert(await waitFor(() => has('Ate out')), 'H11 listed on an earlier day: ' + (await picks(O)).join(' / '));
  await pick(O, 'Ate out'); assert(await waitFor(async () => await ate() === 1 && await has('Ate out | Done')), 'H12 one tap marks it for that day: ' + await ate()); await undone(O);
  await pick(O, 'Ate out'); assert(await waitFor(async () => await ate() === 0), 'H13 and a second tap takes it back: ' + await ate());
  // Today's household tasks: everyone's, done or not
  await syncAll(); await O.locator('.gd-home').click(); await says(O, 'What do you need?'); await st(O, `await F.saveItem({ kind: 'task', data: a[0], who: [F.model().me], mode: 'anyone', hh: true, also: null });`, [task('x', 'Water the plants')]); await syncAll();
  const dayList = async (q) => { await fromStart(q, /^House/); await q.locator('.gd-tool', { hasText: 'Today’s household tasks' }).click(); await says(q, 'Today’s household tasks'); return picks(q); };
  const all = await dayList(O), of = (l, t) => l.find((x) => x.includes(t)) || ''; await shot(O, 'house-day');
  assert(/Max/.test(of(all, 'Dishes')) && /You/.test(of(all, 'Water the plants')) && /Everyone · 0 of 2 done/.test(of(all, 'Clear the desk')) && !all.some((x) => /Pay the bill|Walk the dog|Stretch/.test(x)), 'Y1 everyone’s household tasks, with whose each is, nobody’s own: ' + all.join(' / '));
  assert(/Done by you/.test(of(all, 'Wash the car')) && /Done by Max/.test(of(all, 'Sweep the porch')) && /Done by Max/.test(of(all, 'Buy milk')) && await O.locator('.gd-group').innerText() === 'Done', 'Y2 done ones are there too, by whom: ' + all.join(' / '));
  await pick(O, 'Water the plants'); await says(O, 'Water the plants'); await pick(O, 'Done'); assert(await waitFor(async () => /^You did it/.test(await O.evaluate(() => document.querySelector('.gd-say')?.textContent ?? ''))), 'Y3 your own is checked off from its card'); assert(await O.evaluate(() => document.querySelector('.gd-lead > .gd-face')?.textContent) === 'GD', 'Y3b with your picture on it'); await undone(O);
  await O.locator('.gd-tab', { hasText: 'Today' }).click(); assert(await waitFor(async () => /Done by you/.test(of(await picks(O), 'Water the plants'))), 'Y4 and moves to Done');
  await pick(O, 'Wash the car'); assert(await says(O, 'Wash the car') && /^You did it/.test(await O.locator('.gd-say').first().innerText()), 'Y5 a done one says who and when');
  const theirsToo = await dayList(M); assert(['Wash the car', 'Water the plants', 'Clear the desk'].every((t) => of(theirsToo, t)), 'Y6 a member sees the household’s tasks as well: ' + theirsToo.join(' / '));
  // The household's tasks on a day that is over, from the date at the top
  await st(O, `const me = F.model().me; for (const [d, who, mode] of a) await F.saveItem({ kind: 'task', data: d, who: who.map((w) => w || me), mode, hh: true, also: null });`,
    [[task('x', 'Mop the floor', { date: plus(-3), recur: { type: 'daily', days: [], interval: 1 } }), [mid], 'only'], [task('x', 'Rake the leaves', { date: plus(-1), time: '09:00' }), [mid, null], 'anyone']]); await syncAll();
  const pastDay = async (q, d = 'Yesterday') => { await q.locator('.gd-home').click(); await says(q, 'What do you need?'); await q.locator('.gd-date').click(); await says(q, 'Which day?'); await pick(q, d); await q.waitForSelector('.gd-seg'); };
  const side = (q, t) => q.locator('.gd-seg button', { hasText: t }).click(), hh = async (q, t, re) => waitFor(async () => re.test(of(await picks(q), t)));
  await pastDay(O); assert(!of(await picks(O), 'Mop the floor'), 'Z1 the day opens on your own'); await side(O, 'Household');
  assert(await hh(O, 'Mop the floor', /Max/) && await hh(O, 'Rake the leaves', /Anyone’s/) && /household tasks? not done$/.test(await h1(O)) && !(await picks(O)).some((x) => /Ate out|Feed the cat|Walk the dog/.test(x)), 'Z2 the switch shows everyone’s household tasks that day: ' + await h1(O) + ': ' + (await picks(O)).join(' / ')); await shot(O, 'house-past');
  await pick(O, 'Mop the floor'); await says(O, 'Mop the floor'); await pick(O, 'Mark complete'); await says(O, 'Who did it?'); await pick(O, 'Max'); await O.locator('.when-pick', { hasText: 'Yesterday' }).click();
  const doneOn = (q, k) => st(q, `return F.entryById([...F.model().items.values()].find((it) => it.fields.title === 'Mop the floor').id, a).doneBy;`, k);
  assert(await waitFor(async () => (await doneOn(O, plus(-1))).join() === mid) && !(await doneOn(O, plus(0))).length, 'Z3 marked complete for that day only'); await undone(O);
  await O.locator('.gd-tab', { hasText: 'Yesterday' }).click(); assert(await hh(O, 'Mop the floor', /Done by Max/), 'Z4 back on the household’s list, under Done: ' + (await picks(O)).join(' / '));
  await side(O, 'Mine'); assert(await waitFor(async () => !of(await picks(O), 'Mop the floor')), 'Z5 and back to yours');
  await syncAll(); await pastDay(M, /^(?!Today)\w+, /); await side(M, 'Household'); await waitFor(async () => of(await picks(M), 'Mop the floor'));
  await pick(M, 'Mop the floor'); await says(M, 'Mop the floor'); await pick(M, 'Done'); assert(await says(M, 'When did you finish it?'), 'Z6 a member can mark a repeating one of an earlier day: ' + await h1(M)); await pick(M, 'Today');
  assert(await waitFor(async () => (await doneOn(M, plus(-2))).join() === mid && /^You did it/.test(await M.evaluate(() => document.querySelector('.gd-say')?.textContent ?? ''))), 'Z7 and it is done for that day'); await undone(M);
  assert(looks.length === 0, 'every screen fits in all five looks:\n' + looks.join('\n'));
  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed: ' + e.stack); process.exitCode = 1; }).finally(() => process.exit());
