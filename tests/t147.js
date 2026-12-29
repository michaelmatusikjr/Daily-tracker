const __ROOT = require('path').resolve(__dirname, '..');
// What was typed in a new task, habit or workout form is kept when the form closes (js/drafts.js). Needs real sheets, touch
// closes, reloads and localStorage.
const { chromium } = require('playwright');
const APP = 'http://localhost:8080/';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const pad = (n) => String(n).padStart(2, '0');
const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const plus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return key(d); };
const TODAY = plus(0);
const errs = [];
const data = { version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: false, timeFormat: '12' }, tasks: [], habits: [], logs: {}, journal: {},
  exercises: [{ id: 'sq', name: 'Squat', type: 'strength', implement: 'barbell', archived: false, createdAt: 1 }, { id: 'run', name: 'Run', type: 'cardio', archived: false, createdAt: 1 }],
  workouts: [{ id: 'w1', date: plus(-2), exerciseId: 'sq', time: null, distance: null, weightUnit: 'lb', lines: [{ weight: 185, sets: 3, reps: 5 }], note: '', createdAt: 1 }] };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', hasTouch: true });
  await ctx.addInitScript((d) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p1', profiles: [{ id: 'p1', name: 'Sam', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p1', JSON.stringify(d));
  }, data);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(APP); await p.waitForTimeout(600);
  const S = '.sheet-root.open ';
  const wait = (ms = 450) => p.waitForTimeout(ms);
  const open = async (kind, arg = {}) => {
    await p.evaluate(async ([k, a]) => {
      const F = await import('./js/forms.js'), W = await import('./js/workoutForm.js');
      if (k === 'task') F.openTaskForm(null, a); else if (k === 'habit') F.openHabitForm(null); else W.openWorkoutForm(null, a);
    }, [kind, arg]);
    await wait();
  };
  const title = () => p.locator(S + 'input[placeholder^="What do you need"]');
  const val = (sel) => p.evaluate((s) => document.querySelector(s)?.value ?? null, S + sel);
  const bar = () => p.locator(S + '.draft-bar').count();
  const sheets = () => p.locator('.sheet-root.open').count();
  const outside = async () => { await p.mouse.click(195, 8); await wait(); };
  const stored = () => p.evaluate(() => localStorage.getItem('dailyTracker:drafts'));
  const tasks = () => p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:p1')).tasks);

  // ===== Task =====
  await open('task', { date: TODAY });
  assert(await bar() === 0, 'A1 a first form has no “Picked up” line');
  await outside();
  assert(await sheets() === 0 && await stored() === null, 'A2 closing an untouched form keeps nothing');
  await open('task', { date: TODAY });
  await title().fill('Book the dentist'); await p.locator(S + 'textarea').first().fill('Ask about the retainer');
  await p.locator('#task-time').fill('16:00');
  await p.evaluate(() => { const s = [...document.querySelectorAll('.sheet-root.open select')].find((x) => [...x.options].some((o) => o.value === 'weekly')); s.value = 'weekly'; s.dispatchEvent(new Event('change', { bubbles: true })); });
  await outside();
  assert(await sheets() === 0 && (await tasks()).length === 0, 'A3 a tap outside closes the form and adds nothing');
  await open('task', { date: TODAY });
  const shown = () => p.evaluate(() => { const r = document.querySelector('.sheet-root.open'); return { t: r.querySelector('input[placeholder^="What do you need"]').value, n: r.querySelector('textarea').value, time: r.querySelector('#task-time').value, date: r.querySelector('input[type=date]').value, rep: [...r.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.value === 'weekly')).value }; });
  let s = await shown();
  assert(await bar() === 1 && s.t === 'Book the dentist' && s.n === 'Ask about the retainer' && s.time === '16:00' && s.rep === 'weekly' && s.date === TODAY, 'A4 the next new task has it all: ' + JSON.stringify(s));
  await p.keyboard.press('Escape'); await wait();
  await open('task', { date: plus(3) });
  s = await shown();
  assert(s.t === 'Book the dentist' && s.date === plus(3), 'A5 a date never chosen follows the day the form opens for: ' + s.date);
  await p.locator(S + 'input[type=date]').first().fill(plus(5)); await wait(100);
  await p.locator(S + '.sheet-head .icon-btn').click(); await wait();
  await open('task', { date: TODAY });
  assert((await shown()).date === plus(5), 'A6 a chosen date stays');
  // The app is closed with the form open.
  await title().fill('Book the dentist for Riley'); await wait(100);
  await p.reload(); await p.waitForTimeout(700);
  await open('task', { date: TODAY });
  assert((await shown()).t === 'Book the dentist for Riley', 'A7 it is there after the app was closed with the form open');
  // A tapped notice closes every sheet.
  await title().fill('Dentist'); await p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets()); await wait();
  await open('task', { date: TODAY });
  assert((await shown()).t === 'Dentist', 'A8 and after a notice closed the form');
  // Start fresh, with Undo.
  await p.locator('#draft-fresh').click(); await wait();
  assert(await sheets() === 1 && await val('input[placeholder^="What do you need"]') === '' && await bar() === 0 && await stored() === null, 'A9 Start fresh empties the form');
  await p.locator('.toast-action:last-child').click(); await wait();
  assert(await sheets() === 1 && (await shown()).t === 'Dentist' && await bar() === 1, 'A10 Undo brings it back');
  await p.locator(S + '.btn.primary').click(); await wait();
  const added = await tasks();
  assert(added.length === 1 && added[0].title === 'Dentist' && added[0].notes === 'Ask about the retainer' && added[0].date === plus(5) && added[0].recur.type === 'weekly', 'A11 adding it saves everything: ' + JSON.stringify(added.map((t) => [t.title, t.date, t.recur.type])));
  assert(await stored() === null, 'A12 and the draft is gone');
  await open('task', { date: TODAY });
  assert(await title().inputValue() === '' && await bar() === 0, 'A13 the next new task is empty');
  await title().fill('x'); await wait(50); await title().fill(''); await outside();
  assert(await stored() === null, 'A14 text that was erased is not kept');
  // Editing an item neither shows nor touches a draft.
  await open('task', { date: TODAY }); await title().fill('Draft'); await outside();
  await p.evaluate(async () => { const F = await import('./js/forms.js'), T = await import('./js/store.js'); F.openTaskForm(T.getState().tasks[0]); }); await wait();
  assert(await title().inputValue() === 'Dentist' && await bar() === 0, 'A15 Edit shows the item, not the draft');
  await outside();
  assert(/Draft/.test(await stored()), 'A16 and leaves the draft alone');

  // ===== Habit =====
  await open('habit');
  assert(await bar() === 0, 'B1 a task draft is not offered for a habit');
  await p.locator(S + 'input[placeholder^="e.g. Drink"]').fill('Stretch');
  await p.locator(S + 'button', { hasText: 'Some days' }).click(); await p.locator(S + 'button', { hasText: 'By a time' }).click(); await wait(100);
  await p.locator(S + 'input[aria-label="Complete by"]').fill('07:30');
  await outside(); await open('habit');
  assert(await bar() === 1 && await val('input[placeholder^="e.g. Drink"]') === 'Stretch' && await val('input[aria-label="Complete by"]') === '07:30' && await p.locator(S + '[aria-checked="true"], ' + S + '[aria-pressed="true"]', { hasText: 'Some days' }).count() === 1, 'B2 a half-typed habit comes back');
  await p.locator(S + '.btn.primary').click(); await wait();
  const hb = await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:p1')).habits);
  assert(hb.length === 1 && hb[0].name === 'Stretch' && hb[0].target === '07:30' && hb[0].schedule.type === 'days', 'B3 and saves');
  assert(!/Stretch/.test(await stored()) && /Draft/.test(await stored()), 'B4 its draft goes, the task’s stays');

  // ===== Workout =====
  await open('workout', { exerciseId: 'sq' });
  assert(await bar() === 0 && await val('#wo-weight') === '185', 'C1 (setup) the log starts from last time');
  await outside();
  assert(!/"sq"/.test(await stored()), 'C2 opening and closing it keeps nothing');
  await open('workout', { exerciseId: 'sq' });
  await p.locator('#wo-weight').fill('200'); await p.locator('#wo-reps').fill('6');
  await outside(); await open('workout');
  assert(await bar() === 1 && await val('#wo-weight') === '200' && await val('#wo-reps') === '6' && /Squat/.test(await p.locator(S + '.ex-selected').textContent()), 'C3 a half-typed log comes back from the plain Log too');
  await outside(); await open('workout', { exerciseId: 'run' });
  assert(await bar() === 0 && /Run/.test(await p.locator(S + '.ex-selected').textContent()), 'C4 logging another exercise starts clean');
  await outside();
  assert(/"sq"/.test(await stored()), 'C5 and keeps the squat draft');
  await open('workout'); await p.locator(S + '.btn.primary').click(); await p.waitForTimeout(700);
  const ws = await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:p1')).workouts);
  assert(ws.length === 2 && ws.some((w) => w.lines[0].weight === 200 && w.lines[0].reps === 6), 'C6 it saves');
  assert(!/"sq"/.test(await stored()), 'C7 and its draft is gone');

  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  await browser.close();
})().catch((e) => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
