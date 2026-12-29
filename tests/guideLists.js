// The Guide's own screens for reminders, past notifications, categories, records and workout-checked habits: needs real taps, forms and IndexedDB.
const { chromium } = require('playwright');
const { everyLook } = require('./guideLooks.js');
const APP = 'http://localhost:8080/';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const NOW = new Date(2026, 11, 23, 14, 30); // a Wednesday
const plus = (n) => { const d = new Date(NOW); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const lift = (id, exerciseId, n, weight) => ({ id, exerciseId, date: plus(n), createdAt: 1000 + n, lines: [{ sets: 3, reps: 5, weight }], weightUnit: 'lb', distanceUnit: 'mi', time: null, distance: null, note: '' });
const habit = (id, name, order, o = {}) => ({ id, name, emoji: '📖', color: '#16a34a', schedule: { type: 'daily' }, goal: { type: 'check' }, target: null, reminder: null, order, createdAt: plus(-60), archived: false, ...o });
const task = (id, title, n, o = {}) => ({ id, title, notes: '', date: plus(n), time: null, duration: null, category: null, reminder: null, recur: null, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1, ...o });
const data = () => ({
  version: 6, categories: [{ id: 'c1', name: 'Home <b>', color: '#16a34a' }, { id: 'c2', name: 'Work', color: '#6366f1' }], settings: { onboarded: true, theme: 'light', notifications: true, timeFormat: '12' }, journal: {}, tasks: [task('t1', 'Dentist', 2, { time: '09:00', reminder: 15, category: 'c1' }), task('t2', 'Trash', -5, { time: '18:00', recur: { type: 'daily', days: [], interval: 2 } }), task('t3', 'Call Mom', 0), task('t4', 'Taxes', 40, { reminderAt: '08:00' })], logs: { h1: { [plus(-1)]: 1, [plus(-2)]: 1 }, h2: { [plus(0)]: 2 } },
  habits: [habit('h1', 'Stretch <i>daily</i>', 0), habit('h2', 'Water', 1, { target: '21:00', goal: { type: 'count', target: 3, unit: 'cups' } }), habit('h3', 'Read', 2, { target: '20:00', warn: 0 }), habit('h4', 'Old one', 3, { archived: true })],
  exercises: [{ id: 'e1', name: 'Bench <b>press</b>', type: 'strength', implement: 'barbell', createdAt: 1 }, { id: 'e2', name: 'Run', type: 'cardio', createdAt: 1 }, { id: 'e3', name: 'Rows', type: 'strength', implement: 'dumbbell', archived: true, createdAt: 1 }],
  workouts: [lift('w1', 'e1', -1, 185), lift('w2', 'e1', -8, 180), { ...lift('r1', 'e2', -3, 0), lines: [], time: 1800, distance: 3 }],
});
const waitFor = async (fn, ms = 6000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => false); if (v) return v; await sleep(80); } return v; };

(async () => {
  const browser = await chromium.launch(), errs = [];
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', hasTouch: true, deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript((d) => {
    window.shown = []; window.Notification = class { constructor(t, o) { window.shown.push(o.body); } static permission = 'granted'; static requestPermission = async () => 'granted'; };
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p1', profiles: [{ id: 'p1', name: 'Sam', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p1', JSON.stringify(d)); localStorage.setItem('dailyTracker:guide', '1');
  }, data());
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  await p.clock.setFixedTime(NOW);
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(APP + '#guide'); await p.waitForSelector('.gd');
  const h1 = () => p.evaluate(() => document.querySelector('.gd h1')?.textContent ?? null);
  const says = (t) => waitFor(async () => (await h1()) === t);
  const texts = (s) => p.evaluate((q) => [...document.querySelectorAll(q)].map((b) => b.innerText.replace(/\n+/g, ' | ')), s);
  const settled = () => p.waitForFunction(() => !document.querySelector('.gd-flood:not(.over)'));
  const pick = async (t) => { await p.locator('.gd-pick', { hasText: t }).first().click(); await settled(); };
  const link = async (t) => { await p.locator('.gd-tool', { hasText: t }).click(); await settled(); };
  const tab = (t) => p.locator('.gd-tab', { hasText: t }).first().click();
  const saved = () => p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:p1')));
  const sheet = () => waitFor(() => p.locator('.sheet-root.open').count());
  const noSheet = () => waitFor(async () => await p.locator('.sheet-root').count() === 0);
  const looks = [], shot = async (n) => { looks.push(...await everyLook(p, n)); };
  const first = async () => (await texts('.gd-pick')).map((x) => x.split(' | ')[0]);

  const setting = async (t) => { await p.locator('.gd-home').click(); await p.locator('.gd-pill', { hasText: 'Settings' }).click(); await pick(t); };
  const type = async (...v) => { await sheet(); for (const [i, x] of v.entries()) await p.locator('.sheet-root.open .input').nth(i).fill(x); await p.locator('.sheet-root.open .btn.primary').click(); };
  const add = async () => { await p.locator('.gd-next').click(); await settled(); };
  const wrong = () => p.locator('.sheet-root.open .form-error').innerText();
  const undo = () => p.locator('.toast button', { hasText: 'Undo' }).click();
  const store = async (f) => waitFor(async () => f(await saved()));

  await setting('Reminders'); assert((await first()).length <= 6, 'R1 Reminders keeps to six cards'); await shot('set-reminders');
  await link('Send a test'); assert(await waitFor(() => p.evaluate(() => window.shown.some((x) => /working/.test(x)))), 'R2 a test notification is shown');
  await pick('My reminders'); await says('Which reminders?');
  assert((await texts('.gd-pick')).join(' / ') === 'Habits | 1 on, 1 off / Repeating tasks | 1 off / One-time tasks | 2 on', 'R3 reminders by kind: ' + (await texts('.gd-pick')).join(' / ')); await shot('reminder-kinds');
  await pick('One-time'); await says('Which one?'); assert((await texts('.gd-row')).join(' / ') === 'Dentist | Dec 25 · 15 min before 9 AM | On / Taxes | Feb 1 · At 8 AM | On', 'R4 one-time tasks: ' + (await texts('.gd-row')).join(' / ')); await shot('reminder-list');
  await p.locator('.gd-row', { hasText: 'Dentist' }).click(); await says('Dentist'); await shot('reminder');
  await pick('How early'); await sheet(); await p.locator('.sheet-root.open .btn', { hasText: '1 hour before' }).click(); await noSheet(); assert(await store((d) => d.tasks[0].reminder === 60), 'R5 how early changes');
  await pick('Reminder'); assert(await store((d) => d.tasks[0].reminder === null) && !(await first()).includes('How early'), 'R6 off, and nothing about how early');
  await pick('Reminder'); assert(await store((d) => d.tasks[0].reminder === 0), 'R7 on again, at its time');
  await tab('One-time'); await p.locator('.gd-row', { hasText: 'Taxes' }).click(); await says('Taxes'); await shot('reminder-anytime');
  await pick('Remind me at'); await type('07:30'); await noSheet(); assert(await store((d) => d.tasks.find((t) => t.id === 't4').reminderAt === '07:30'), 'R8 the time of a task without one changes');
  await pick('Remind me at'); await sheet(); await p.locator('.sheet-root.open .btn', { hasText: 'Turn off' }).click(); await noSheet();
  assert(await says('Which one?') && (await texts('.gd-row')).length === 1, 'R9 turned off, it leaves the list'); await undo(); assert(await waitFor(async () => (await texts('.gd-row')).length === 2), 'R10 and Undo brings it back');
  await tab('My reminders'); await pick('Habits'); await p.locator('.gd-row', { hasText: 'Read' }).click(); await says('Read'); await pick('Reminder'); assert(await store((d) => d.habits.find((x) => x.id === 'h3').warn === 30), 'R11 a habit’s warning turns on');
  await pick('Edit the habit'); assert(await sheet() && await p.locator('.gd').count() === 1, 'R12 editing opens over the Guide'); await p.keyboard.press('Escape'); await noSheet();

  await setting('Reminders'); await link('Past notifications'); assert(await waitFor(async () => /Nothing in/.test(await p.locator('.gd-say').innerText())), 'N1 no notifications yet'); await shot('notices-none');
  await p.evaluate(async () => { const m = await import('./js/notifyLog.js'); for (let i = 0; i < 10; i++) await m.recordNotification({ title: `Note <i>${i}</i>`, body: i ? 'Walk the dog, a long text that goes on for a while to see how it wraps' : '', url: i === 9 ? '#open/task/p1/t3/today' : '', tag: `n${i}`, at: Date.now() - i * 60000 }); });
  await tab('Reminders'); await link('Past notifications'); assert(await waitFor(async () => (await texts('.gd-row')).length === 9), 'N2 eight and Show more: ' + (await texts('.gd-row')).length); await shot('notices');
  await p.locator('.gd-more').click(); assert(await waitFor(async () => (await texts('.gd-row')).length === 10) && await p.locator('button.gd-row').count() === 1, 'N3 all ten; only one with something to open can be tapped');
  await p.locator('button.gd-row').click(); assert(await waitFor(async () => (await h1()) === 'Call Mom' || await p.locator('.sheet-root.open').count()) && await p.locator('.gd').count() === 1, 'N4 it opens in the Guide: ' + (await h1())); if (await p.locator('.sheet-root.open').count()) { await p.keyboard.press('Escape'); await noSheet(); }

  await setting('My day'); await pick('Categories'); await says('Your categories'); assert((await texts('.gd-pick')).join(' / ') === 'Home <b> | 1 task / Work | Not used', 'C1 categories and what uses them: ' + (await texts('.gd-pick')).join(' / ')); await shot('categories');
  await add(); await type(' '); assert(/name/.test(await wrong()), 'C2 a name is needed'); await shot('ask'); await type('garden'); await noSheet(); assert(await waitFor(async () => (await first()).includes('Garden')), 'C3 a new one shows');
  await pick('Home'); await sheet(); await p.locator('.sheet-root.open .menu-item', { hasText: 'Delete' }).click(); await p.locator('.sheet-root.open .btn.danger').click(); await noSheet(); assert(await store((d) => d.categories.length === 2 && d.tasks[0].category === null), 'C4 deleting asks first and keeps the task');
  await undo(); assert(await store((d) => d.categories[0].id === 'c1' && d.tasks[0].category === 'c1'), 'C5 Undo puts it back where it was');

  await setting('Workouts'); await pick('Records'); await says('Which records count?'); await pick('Sets and reps'); await shot('track-sets');
  await add(); await type('0', '5'); assert(/sets \(1 to 20\)/.test(await wrong()), 'T1 wrong numbers are explained'); await type('5', '5'); await noSheet(); assert(await waitFor(async () => (await first()).includes('5×5')), 'T2 5×5 is tracked');
  await pick('3×5'); assert(await store((d) => d.settings.workoutRecords.strength.join() === '1rm,5x5'), 'T3 a tap stops tracking'); await undo(); assert(await store((d) => d.settings.workoutRecords.strength.includes('3x5')), 'T4 with Undo');
  await tab('Records'); await pick('Time for a distance'); await shot('track-distances'); const n = (await first()).length; for (const [i, d] of ['7', '8', '9', '11'].entries()) { await add(); await type(d); await noSheet(); await store((x) => x.settings.workoutRecords.distances.length === n + i + 1); } assert((await first()).length === 6 && (await texts('.gd-pick')).at(-1) === 'More | 2 left', 'T5 six cards at most, the rest behind More: ' + (await texts('.gd-pick')).join()); await pick('More'); assert(await waitFor(async () => (await first()).length === 2), 'T5b which has the others');
  await add(); await type('7'); assert(/already/.test(await wrong()), 'T6 not twice'); await p.locator('.sheet-cancel').click(); await noSheet();
  await tab('Records'); await pick('Distance for a time'); await add(); await type('30'); await noSheet(); assert(await store((d) => d.settings.workoutRecords.times.join() === '1800'), 'T7 a time is added'); await shot('track-times');

  await setting('Workouts'); await pick('Checks off a habit'); await shot('workout-habits-none'); await add(); await says('Which habit?');
  assert((await first()).join() === 'Stretch <i>daily</i>,Read' && (await texts('.gd-pill')).join() === 'Cancel', 'W1 only habits that are checked off once, and Cancel: ' + (await first()).join()); await shot('pick-habit');
  await pick('Stretch'); await says('Which workouts check it off?'); assert(await store((d) => d.logs.h1[plus(-8)] === 1) && !(await texts('.gd-tab')).includes('Habit'), 'W2 linked, earlier workout days checked off'); await shot('workout-habit');
  await pick('Strength'); assert(await store((d) => d.settings.workoutHabit[0].types.join() === 'bodyweight,cardio'), 'W3 a kind turns off'); await pick('Bodyweight'); await store((d) => d.settings.workoutHabit[0].types.length === 1); await pick('Cardio');
  assert(await waitFor(async () => /At least one/.test(await p.locator('.toast').innerText())) && (await saved()).settings.workoutHabit[0].types.join() === 'cardio', 'W4 the last kind stays');
  await tab('Checks off'); assert((await texts('.gd-pick'))[0] === 'Stretch <i>daily</i> | Cardio', 'W5 the list says which'); await shot('workout-habits'); await pick('Stretch'); await pick('Stop checking');
  assert(await says('Should a workout check off a habit?') && await store((d) => !d.settings.workoutHabit.length), 'W6 unlinked, back to the list'); assert(/^Link off\. Your .* kept\. ?Remove them$/.test(await p.locator('.toast').innerText().then((t) => t.replace(/\s+/g, ' '))), 'W7 its days stay: ' + await p.locator('.toast').innerText());
  assert(looks.length === 0, 'every screen fits in all five looks:\n' + looks.join('\n'));
  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close();
})().catch((e) => { console.log('FAIL: crashed: ' + e.stack); process.exitCode = 1; }).finally(() => process.exit());
