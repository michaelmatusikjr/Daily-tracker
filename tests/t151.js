// The Guide's progress screens (js/guide/history.js, progress.js): needs real taps through the cards, bars, rows and the app's own sheets.
// The numbers themselves are in tests/unit/guideProgress.test.mjs. SHOTS=dir saves pictures.
const { chromium } = require('playwright');
const { everyLook } = require('./guideLooks.js');
const APP = 'http://localhost:8080/';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const NOW = new Date(2026, 11, 23, 14, 30); // a Wednesday
const plus = (n) => { const d = new Date(NOW); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const days = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const on = (list) => Object.fromEntries(list.map((n) => [plus(n), 1]));
const habit = (id, name, o = {}) => ({ id, name, emoji: '📖', color: '#16a34a', schedule: { type: 'daily' }, goal: { type: 'check' }, target: null, reminder: null, order: 1, createdAt: plus(-300), archived: false, ...o });
const daily = (id, title, done) => ({ id, title, notes: '', date: plus(-60), time: null, duration: null, category: null, reminder: null, recur: { type: 'daily', days: [], interval: 2 }, done: false, doneDates: on(done), doneAt: Object.fromEntries(done.map((n) => [plus(n), +NOW + n * 864e5 - 36e5])), exceptions: [], order: 1, createdAt: 1 });
const full = () => ({
  version: 6, settings: { onboarded: true, theme: 'light', notifications: false, timeFormat: '12' }, journal: {},
  habits: [habit('h1', 'Read <b>20</b> minutes'), habit('h2', 'Walk the dog'), habit('h3', 'Water', { goal: { type: 'count', target: 3, unit: 'cups' } }), habit('h4', 'Coffee', { goal: { type: 'none' } })],
  logs: { h1: on(days(-290, 0).filter((n) => n % 7 && n !== -8)), h2: on(days(-300, -1).filter((n) => n % 3)), h3: Object.fromEntries(days(-200, 0).map((n) => [plus(n), n % 2 ? 3 : 1])), h4: on([-1, -2]) },
  tasks: [daily('t1', 'Make the bed', days(-60, -1).filter((n) => n !== -2))],
  exercises: [{ id: 'e1', name: 'Bench press', type: 'strength', createdAt: 1 }, { id: 'e2', name: 'Run', type: 'cardio', createdAt: 1 }],
  workouts: [...days(0, 9).map((i) => ({ id: 'w' + i, exerciseId: 'e1', date: plus(-1 - i * 5), createdAt: i, lines: [{ sets: 3, reps: 5, weight: 185 - i * 5 }], weightUnit: 'lb', distanceUnit: 'mi', time: null, distance: null, notes: '' })), { id: 'r1', exerciseId: 'e2', date: plus(-1), createdAt: 1, lines: [], weightUnit: 'lb', distanceUnit: 'mi', time: 1800, distance: 3, notes: '' }],
  sleep: Object.fromEntries(days(-90, 0).map((n) => [plus(n), { rating: 3 + (Math.abs(n) % 3), asleep: '23:' + pad(Math.abs(n * 7) % 60), woke: '06:30', wakeups: Math.abs(n) % 2 }])),
});
const waitFor = async (fn, ms = 6000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => false); if (v) return v; await sleep(80); } return v; };

(async () => {
  const browser = await chromium.launch();
  const errs = [];
  const open = async (d) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', hasTouch: true, deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
    await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
    await ctx.addInitScript((d) => {
      if (localStorage.getItem('dailyTracker:profiles')) return;
      localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p1', profiles: [{ id: 'p1', name: 'Sam', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
      localStorage.setItem('dailyTracker:data:p1', JSON.stringify(d)); localStorage.setItem('dailyTracker:guide', '1');
    }, d);
    const p = await ctx.newPage();
    await p.clock.setFixedTime(NOW);
    p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(APP + '#guide'); await p.waitForSelector('.gd');
    return p;
  };
  const p = await open(full());
  const h1 = () => p.evaluate(() => document.querySelector('.gd h1')?.textContent ?? null);
  const texts = (s) => p.evaluate((q) => [...document.querySelectorAll(q)].map((b) => b.innerText.replace(/\n+/g, ' | ')), s);
  const kicker = () => p.evaluate(() => document.querySelector('.gd-kicker')?.textContent ?? '');
  const pick = async (t) => { await p.locator('.gd-pick', { hasText: t }).first().click(); await p.waitForFunction(() => !document.querySelector('.gd-flood:not(.over)')); }; // the flood before the next card
  const tab = (t) => p.locator('.gd-tab', { hasText: t }).first().click();
  const at = (t) => waitFor(async () => (await kicker()).includes(t));
  const looks = [], shot = async (n) => { looks.push(...await everyLook(p, n)); }; // what the five looks get wrong on each screen
  const fits = () => p.evaluate(() => { const s = document.querySelector('.gd-scene'); return s.scrollWidth <= s.clientWidth; });
  const closeSheet = async () => { await p.keyboard.press('Escape'); await waitFor(async () => await p.locator('.sheet-root').count() === 0); };

  await shot('home'); await pick(/^Progress/);
  const link = async (t) => { await p.locator('.gd-tool', { hasText: t }).click(); await p.waitForFunction(() => !document.querySelector('.gd-flood:not(.over)')); };
  const period = async (t) => { await tab('Progress'); await link('Other days'); await pick(t); await waitFor(async () => (await kicker()) === `Tasks · ${t}`); };
  assert(await waitFor(async () => (await kicker()) === 'Tasks · Last 30 days') && (await texts('.gd-row')).join().replace(/^\S+ \| /, '') === 'Make the bed | 28 of 29 done | 1 missed', 'A1 progress opens on the tasks of the last 30 days: ' + (await texts('.gd-row')).join(' / '));
  assert((await texts('.gd-seg button')).join() === 'By day,By task' && (await texts('.gd-tool')).map((x) => x.split(' | ')[0]).join() === 'Habits,Workouts,Sleep,Other days', 'A2 nobody to choose without a household; the rest is a tap away: ' + (await texts('.gd-tool')).join(' / '));
  await shot('progress');
  await period('This year'); assert((await texts('.gd-tab')).join() === 'Start,Progress', 'A4 another period adds no tab');

  await link('Habits'); assert(await at('Habits · 2026'), 'B1 a link opens its area, for the same period');
  assert(await p.locator('.gd-bars button').count() === 12, 'B2 a year has 12 bars'); await shot('habits-year');
  await p.locator('.gd-bars button').nth(11).click(); assert(await at('Habits · Dec') && await p.locator('.gd-bars button').count() === 5, 'B3 a bar zooms in: December by week');
  await p.locator('.gd-bars button').nth(3).click(); assert(await at('Dec 20') && await p.locator('.gd-bars button').count() === 7, 'B4 then a week by day');
  assert(await p.locator('.gd-bars button:disabled').count() === 3, 'B5 days to come can’t be opened'); await shot('habits-week');
  assert(await p.locator('.gd-bars button').nth(2).locator('em').count() === 1, 'B5b nothing done yet today: the number is on yesterday’s bar'); await p.locator('.gd-bars button').nth(2).click(); assert(await at('Tue, Dec 22'), 'B6 then a day');
  const rows = await texts('.gd-row');
  assert(rows.includes('Read <b>20</b> minutes | Done') && rows.includes('Water | 3 of 3'), 'B7 the records of that day, text escaped: ' + rows.join(' / ')); await shot('habits-day');
  await shot('b8'); assert(await fits() && await waitFor(() => p.evaluate(() => { const r = document.querySelector('.gd-tab[aria-current]').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })), 'B8 nothing runs off the side, and the open tab stays in view');
  await tab('Dec'); assert(await at('Habits · Dec'), 'B9 a tab zooms back out');
  await pick('Walk the dog'); assert(await at('Walk the dog · Dec') && /in a row now|done/.test(await p.locator('.gd-say').innerText()), 'B10 one habit on its own'); await shot('habit');
  assert(await p.locator('.gd-more').count() === 1, 'B11 a long list starts short'); await p.locator('.gd-more').click();
  assert(await waitFor(async () => await p.locator('.gd-row').count() > 20), 'B12 Show more shows the rest');
  await period('This week'); await link('Habits');
  assert((await texts('.gd-pick')).includes('Coffee | 2 logged'), 'B13 a no-goal habit shows a count');

  await tab('Progress'); await p.locator('.gd-row', { hasText: 'Make the bed' }).click(); assert(await waitFor(async () => await h1() === '1 missed'), 'C1 one task and how it went: ' + await h1()); await shot('one-task');
  await p.locator('.gd-seg button', { hasText: 'Missed' }).click(); assert(await waitFor(async () => (await texts('.gd-row')).join() === 'Mon, Dec 21 | Missed'), 'C1b only the missed days: ' + (await texts('.gd-row')).join(' / '));
  await p.locator('.gd-row').first().click();
  assert(await waitFor(() => p.locator('.sheet-root.open').count()), 'C2 a day opens the task’s card, over the Guide'); await closeSheet();
  assert(await h1() === '1 missed', 'C3 closing it stays on the card');
  await tab('Progress'); await p.locator('.gd-seg button', { hasText: 'By day' }).click(); assert(await waitFor(async () => (await p.locator('.gd-group').count()) === 3 && (await texts('.gd-row'))[1]?.endsWith('Missed')), 'C4 this week by day, newest first: ' + (await texts('.gd-group, .gd-row')).join(' / ')); await shot('by-day');

  await tab('Progress'); await link('Workouts'); await at('Workouts'); await shot('workouts');
  await pick('Bench press'); assert(await waitFor(async () => /^Best: 185/.test(await h1())) && await p.locator('.line-chart').count() === 1, 'D1 an exercise shows its best and the Stats chart'); await shot('lift');
  assert(await p.locator('.gd-row').count() === 9 && await fits(), 'D2 its sessions under it');
  await p.locator('.gd-row').first().click(); assert(await at('Tue, Dec 22') && await h1() === 'Bench press', 'D3 a session opens its card');

  await tab('Progress'); await link('Sleep'); assert(await at('Sleep') && /a night, rated/.test(await p.locator('.gd-say').innerText()), 'E1 sleep: ' + await h1()); await shot('sleep');
  await p.locator('.gd-row').first().click(); assert(await waitFor(() => p.locator('.sheet-root.open .sleep-rates').count()), 'E2 a night opens its check-in'); await closeSheet();

  const q = await open({ version: 6, settings: { onboarded: true, theme: 'light' }, journal: {}, habits: [], logs: {}, tasks: [], exercises: [], workouts: [] });
  await q.locator('.gd-pick', { hasText: /^Progress/ }).click();
  assert(await waitFor(async () => /What got done/.test(await q.locator('.gd h1').innerText())) && await q.locator('.gd-row').count() === 0 && await q.locator('.gd-tool').count() === 1, 'F1 a new account: nothing yet, no error');
  assert(looks.length === 0, 'every screen fits in all five looks:\n' + looks.join('\n'));
  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close();
})().catch((e) => { console.log('FAIL: crashed: ' + e.stack); process.exitCode = 1; }).finally(() => process.exit());
