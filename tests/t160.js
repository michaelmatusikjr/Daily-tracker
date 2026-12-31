// The Guide's deeper stats (js/guide/stats.js): needs real taps through cards, rows, the date picker and dragging. The household ones are in t148 P5–P9.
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
const habit = (id, name, order, o = {}) => ({ id, name, emoji: '📖', color: '#16a34a', schedule: { type: 'daily' }, goal: { type: 'check' }, target: null, reminder: null, order, createdAt: plus(-80), archived: false, ...o });
const lift = (id, exerciseId, n, lines, o = {}) => ({ id, exerciseId, date: plus(n), createdAt: 1000 + n, lines, weightUnit: 'lb', distanceUnit: 'mi', time: null, distance: null, note: '', ...o });
const data = () => ({
  version: 6, settings: { onboarded: true, theme: 'light', notifications: false, timeFormat: '12', sleep: { on: true, askTime: '23:59' }, workoutRecords: { strength: ['1rm', '3x5'], distances: [5], times: [1800] } }, journal: {}, tasks: [],
  habits: [habit('h1', 'Read <b>20</b> minutes', 0), habit('h2', 'Coffee', 1, { goal: { type: 'none' } })],
  logs: { h1: on(days(-20, -1)), h2: { [plus(-1)]: 2, [plus(-9)]: 1 } },
  exercises: [{ id: 'e1', name: 'Bench', type: 'strength', implement: 'barbell', createdAt: 1 }, { id: 'e2', name: 'Squat', type: 'strength', implement: 'barbell', createdAt: 1 }, { id: 'e3', name: 'Run', type: 'cardio', createdAt: 1 }],
  workouts: [lift('w1', 'e1', -1, [{ sets: 3, reps: 5, weight: 185 }]), lift('w2', 'e2', -2, [{ sets: 3, reps: 5, weight: 225 }]), lift('w3', 'e2', -40, [{ sets: 3, reps: 5, weight: 235 }]), lift('r1', 'e3', -2, [], { time: 1800, distance: 3 })],
  sleep: Object.fromEntries(days(-12, -1).map((n) => [plus(n), { rating: 3 + (Math.abs(n) % 3), asleep: '23:00', woke: '06:30', wakeups: 2 }])),
});
const waitFor = async (fn, ms = 6000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => false); if (v) return v; await sleep(80); } return v; };

(async () => {
  const browser = await chromium.launch(), errs = [];
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', hasTouch: true, deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript((d) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p1', profiles: [{ id: 'p1', name: 'Sam', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p1', JSON.stringify(d)); localStorage.setItem('dailyTracker:guide', '1');
  }, data());
  const p = await ctx.newPage();
  await p.clock.setFixedTime(NOW);
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(APP + '#guide'); await p.waitForSelector('.gd');
  const text = (s) => p.evaluate((q) => document.querySelector(q)?.textContent ?? '', s);
  const texts = (s) => p.evaluate((q) => [...document.querySelectorAll(q)].map((b) => b.innerText.slice(0, -(b.querySelector('.gd-face')?.innerText.length || 0) || undefined).trim().replace(/\n+/g, ' | ')), s);
  const says = (t) => waitFor(async () => (await text('.gd h1')) === t), at = (t) => waitFor(async () => (await text('.gd-kicker')).includes(t));
  const pick = async (t) => { await p.locator('.gd-pick', { hasText: t }).first().click(); await p.waitForFunction(() => !document.querySelector('.gd-flood:not(.over)')); };
  const link = async (t) => { await p.locator('.gd-tool', { hasText: t }).click(); await p.waitForFunction(() => !document.querySelector('.gd-flood:not(.over)')); };
  const tab = (t) => p.locator('.gd-tab', { hasText: t }).first().click();
  const rows = () => texts('.gd-row');
  const looks = [], shot = async (n) => { looks.push(...await everyLook(p, n)); };
  const saved = () => p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:p1')));

  await pick(/^Progress/); await link('Other days'); await says('Which days?');
  assert((await texts('.gd-pick')).length === 6, 'A1 the periods, a few at a time'); await shot('period');
  await pick('Last week'); assert(await at('Tasks · Last week') && (await texts('.gd-tab')).join() === 'Start,Progress', 'A2 last week, back on Progress'); await shot('progress-last-week');
  await link('Habits'); assert(await at('Habits · Dec 13–19') && await text('.gd h1') === '100%', 'A3 its links open that week'); await tab('Progress');
  await link('Other days'); await pick('More'); await pick('Everything'); await link('Habits'); assert(await waitFor(async () => { const n = await p.locator('.gd-bars button').count(); return n > 1 && n <= 13; }), 'A4 all the days there are, in a handful of bars'); await shot('habits-all');
  await tab('Progress'); await link('Other days'); await p.locator('.gd-tool', { hasText: 'Pick the dates' }).click(); await p.waitForSelector('.sheet-root.open #rp-done');
  await p.locator(`.rp-day[data-k="${plus(-5)}"]`).click(); await p.locator(`.rp-day[data-k="${plus(-2)}"]`).click(); await p.click('#rp-done');
  assert(await at('Dec 18–21'), 'A5 picked dates: ' + await text('.gd-kicker')); await link('Workouts'); assert(await p.locator('.gd-bars button').count() === 4 && await text('.gd h1') === '1', 'A6 one bar per day');
  await tab('Progress'); await link('Other days'); await pick('This month'); assert(await at('Tasks · This month'), 'A7 and This month');

  await link('Habits'); await link('What stands out'); await at('Habits · 1 of'); const one = await text('.gd h1');
  assert(one === 'Streak at risk' && /20<\/b> minutes: your 20-day/.test(await text('.gd-say')), 'B1 one insight at a time, text escaped: ' + one); await shot('insight');
  await pick('Next one'); assert(await at('Habits · 2 of') && await text('.gd h1') !== one, 'B2 the next one'); assert((await texts('.gd-tab')).length === 4, 'B3 without another tab');
  await tab('Habits'); await pick('minutes'); await link('Streaks and totals'); await says('Streaks and totals');
  assert((await rows())[0] === 'In a row now | 20 days' && (await rows()).includes('Done this year | 20 times'), 'B4 streaks and totals: ' + (await rows()).join(' / ')); await shot('streaks');
  await tab('Habits'); await pick('Coffee'); await link('Streaks and totals'); assert(await says('Totals') && (await rows()).includes('Last 7 days | 2'), 'B5 a habit without a goal has totals only');

  await tab('Progress'); await link('Workouts'); await link('Records and more'); await says('What do you want to see?'); await shot('more-work');
  await pick('Kinds of workouts'); await says('Kinds of workouts'); assert((await rows()).join() === 'Barbell | 2,Cardio | 1,Cardio time | 30 min,Cardio distance | 3 mi', 'C1 this month by kind: ' + (await rows()).join()); await shot('kinds');
  await tab('More'); await pick('Records'); await says('Which records?'); await shot('records-which'); await pick('Barbell'); await says('Best weight for 3×5');
  const was = await rows(); assert(was.length === 2 && was.some((x) => /^Squat .*235 lbs$/.test(x)) && was.some((x) => /^Bench .*185 lbs$/.test(x)), 'C2 the exercises side by side: ' + was.join(' / ')); await shot('record-book');
  await p.locator('.gd-seg button', { hasText: '1RM' }).click(); assert(await says('One-rep max'), 'C3 another record');
  await link('Change the order'); await says('What comes first?'); await shot('exercise-order'); await p.locator('.gd-row .drag-handle').last().focus(); await p.keyboard.press('ArrowUp');
  assert(await waitFor(async () => (await saved()).settings.exerciseOrder?.[0] === (was[1].startsWith('Squat') ? 'e2' : 'e1')), 'C4 the order is kept'); await tab('Barbell');
  assert(await waitFor(async () => (await rows())[0].split(' | ')[0] === was[1].split(' | ')[0]), 'C5 and the table follows it');
  await p.locator('.gd-row').first().click(); assert(await says('Records'), 'C6 a row opens that exercise’s own records');
  await tab('More'); await pick('Records'); await pick('Cardio'); await says('Fastest 5K'); await p.locator('.gd-seg button').last().click();
  assert(await waitFor(async () => /^Farthest in/.test(await text('.gd h1')) && /3 mi$/.test((await rows())[0])), 'C7 cardio by distance and by time: ' + await text('.gd h1') + ' ' + (await rows()).join()); await shot('record-book-cardio');

  await tab('Progress'); await link('Sleep'); await link('Averages'); await says('Your nights');
  assert((await rows()).join() === 'Average sleep | 7h 30m,Average rating | 4 of 5,Average wake-ups | 2,Nights recorded | 12' && /4★\+/.test(await text('.gd-note')), 'D1 sleep averages and habits: ' + (await rows()).join()); await shot('sleep-more');
  await tab('Sleep'); await link('Record last night'); assert(await waitFor(() => p.locator('.sheet-root.open .sleep-rates').count()), 'D2 last night can be recorded'); await p.locator('.sleep-rate').nth(3).click(); await p.click('#sleep-save');
  assert(await waitFor(async () => (await saved()).sleep[plus(0)]?.rating === 4), 'D3 and is saved');

  assert(looks.length === 0, 'every screen fits in all five looks:\n' + looks.join('\n'));
  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close();
})().catch((e) => { console.log('FAIL: crashed: ' + e.stack); process.exitCode = 1; }).finally(() => process.exit());
