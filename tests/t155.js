// The Guide's own screens for the days ahead, workouts and habits: needs real taps through cards, rows and the app's forms.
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
  version: 6, settings: { onboarded: true, theme: 'light', notifications: false, timeFormat: '12' }, journal: {}, tasks: [task('t1', 'Dentist', 2, { time: '09:00' }), task('t2', 'Trash', -5, { recur: { type: 'daily', days: [], interval: 2 } }), task('t3', 'Call Mom', 0), task('t4', 'Taxes', 40)], logs: { h1: { [plus(-1)]: 1, [plus(-2)]: 1 }, h2: { [plus(0)]: 2 } },
  habits: [habit('h1', 'Stretch <i>daily</i>', 0), habit('h2', 'Water', 1, { goal: { type: 'count', target: 3, unit: 'cups' } }), habit('h3', 'Read Bible', 2), habit('h4', 'Old one', 3, { archived: true })],
  exercises: [{ id: 'e1', name: 'Bench <b>press</b>', type: 'strength', implement: 'barbell', createdAt: 1 }, { id: 'e2', name: 'Run', type: 'cardio', createdAt: 1 }, { id: 'e3', name: 'Rows', type: 'strength', implement: 'dumbbell', archived: true, createdAt: 1 }],
  workouts: [lift('w1', 'e1', -1, 185), lift('w2', 'e1', -8, 180), { ...lift('r1', 'e2', -3, 0), lines: [], time: 1800, distance: 3 }],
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
  const EX = 'Bench <b>press</b>', S = 'Stretch <i>daily</i>';

  await pick('on the schedule'); await shot('mine-links'); await link('Habits'); assert(await says('Which habit?'), 'T0 Habits is one tap from what’s next'); await p.locator('.gd-home').click();
  const oneDay = async (k) => { await tab('Coming up'); await link('Look at one day'); await sheet(); await p.fill('.sheet-root.open input[type="date"]', k); await p.locator('.sheet-root.open .btn.primary').click(); await noSheet(); };
  await pick('on the schedule'); await link('Coming up'); assert(await says('My upcoming tasks'), 'T1 nobody else at home: straight to your own tasks');
  // Each row with the day it stands under.
  const byDay = () => p.evaluate(() => { let day = ''; return [...document.querySelectorAll('.gd-list > *')].flatMap((e) => { if (e.matches('.gd-group')) { day = e.innerText; return []; } return [`${e.innerText.trim().replace(/\s*\n\s*/g, ' | ')} | ${day}`]; }); });
  const up = await byDay(); console.log('   ' + up.join(' / ')); await shot('coming');
  assert(up.filter((x) => /^Trash/.test(x)).length === 1 && up.some((x) => /^Dentist \| 9 AM \| Fri, Dec 25/.test(x)) && up.some((x) => /^Taxes .*Feb 1/.test(x)) && !up.some((x) => /Water|Stretch/.test(x)), 'T1b every one-time task, a repeating one once, no habits');
  assert(up.some((x) => /^Call Mom .*Today$/.test(x)) && /Today/.test(up[0]), 'T1c what isn’t done yet today is on it, first');
  await p.locator('.gd-row', { hasText: 'Call Mom' }).click(); assert(await says('Call Mom') && (await first()).join() === 'Done,I can’t do it today,Edit it,Look closer', 'T1d its card: ' + (await first()).join()); await shot('open-today');
  await pick('Done'); assert(await waitFor(async () => (await saved()).tasks.find((x) => x.id === 't3').done) && await says('My upcoming tasks') && !(await texts('.gd-row')).some((x) => /^Call Mom/.test(x)), 'T1e done there, off the list');
  await p.waitForFunction(() => !document.querySelector('.gd-cheer')); await p.locator('.toast-action:last-child').click(); assert(await waitFor(async () => (await texts('.gd-row')).some((x) => /^Call Mom/.test(x))), 'T1f Undo brings it back');
  assert(await p.locator('.gd-pill').count() === 0, 'T1g no Full app or Settings here');
  await oneDay(plus(2)); await says('Friday, Dec 25'); assert((await texts('.gd-row')).join() === `Dentist | 9 AM,Trash,${S},Water,Read Bible`, 'T2 a day’s tasks and habits: ' + (await texts('.gd-row')).join()); await shot('day');
  await p.locator('.gd-next').click(); await sheet(); await p.fill('.sheet-root.open input[placeholder^="What do you need"]', 'Wrap gifts'); await p.locator('.sheet-root.open .btn.primary').last().click(); await noSheet();
  assert(await waitFor(async () => (await saved()).tasks.find((t) => t.title === 'Wrap gifts')?.date === plus(2)) && await says('Friday, Dec 25'), 'T3 a new task lands on that day, and the card stays');
  await tab('Coming up'); await p.locator('.toast button', { hasText: 'View' }).click(); assert(await says('Friday, Dec 25'), 'T3b its View opens the day here');
  await p.locator('.gd-row', { hasText: 'Trash' }).click(); await says('Trash'); assert((await first())[0] === 'Move just this one', 'T3b a day ahead can be moved on its own: ' + (await first()).join()); await shot('ahead-repeating'); await pick('Skip it that day'); assert(await says('Friday, Dec 25') && !(await texts('.gd-row')).includes('Trash'), 'T4 a repeating task can be skipped that day');
  await p.locator('.gd-row', { hasText: 'Dentist' }).click(); await says('Dentist'); await shot('ahead'); await pick('already done');
  assert(await waitFor(async () => { const t = (await saved()).tasks.find((x) => x.id === 't1'); return t.done && t.date === plus(0); }), 'T5 a one-time task can be finished early');
  await tab('Coming up'); assert(!(await byDay()).some((x) => /^Dentist/.test(x)) && (await byDay()).some((x) => /^Trash .*Today/.test(x)), 'T6 what was finished early is off the list');
  await p.locator('.gd-row', { hasText: 'Taxes' }).click(); assert(await says('Taxes'), 'T6b a row opens its task');
  await tab('Coming up'); await link('Look at one day'); await sheet(); await p.fill('.sheet-root.open input[type="date"]', plus(0)); await p.locator('.sheet-root.open .btn.primary').click(); assert(/later/.test(await p.locator('.sheet-root.open .form-error').innerText()), 'T7 only days ahead'); await p.fill('.sheet-root.open input[type="date"]', plus(40)); await p.locator('.sheet-root.open .btn.primary').click(); await noSheet();
  assert(await waitFor(async () => (await texts('.gd-row')).includes('Taxes')), 'T8 any day can be opened');
  await p.locator('.gd-home').click(); await pick('on the schedule'); await pick('Call Mom'); await link('Done today'); await says('Which one isn’t done after all?'); await shot('done-today');
  await pick('Call Mom'); assert(await waitFor(async () => !(await saved()).tasks.find((x) => x.id === 't3').done), 'T9 a tap puts a finished one back');
  await p.locator('.gd-home').click(); await p.locator('.gd-pill', { hasText: 'Settings' }).click(); await pick('My day'); assert((await first()).length <= 6, 'T10 My day keeps to six at most'); await pick('Order of my list'); await says('What comes first?'); await shot('list-order');
  const was = await texts('.gd-row'); await p.locator('.gd-row .drag-handle').last().focus(); await p.keyboard.press('ArrowUp');
  assert(await waitFor(async () => (await texts('.gd-row')).at(-2) === was.at(-1)), 'T11 the order changes'); const order = (await texts('.gd-row')).map((x) => x.split(' | ')[0]);
  await p.locator('.gd-home').click(); await pick('on the schedule'); assert((await first()).filter((x) => order.includes(x)).join() === order.join(), 'T12 and your list follows it: ' + (await first()).join()); await p.locator('.gd-home').click();


  await p.locator('.gd-pill', { hasText: 'Settings' }).click(); await pick('Workouts');
  assert((await texts('.gd-pick')).length === 6, 'A1 Settings › Workouts keeps to six cards'); await shot('settings-workouts');
  await pick('Exercises'); await says('Which exercise?');
  assert((await texts('.gd-pick')).join(' / ') === `${EX} | Yesterday / Run | 3 days ago / New exercise | Add one`, 'A2 every exercise, latest first, without the archived one: ' + (await texts('.gd-pick')).join(' / ')); await shot('exercises');
  await link('Archived (1)'); await says('Archived exercises'); await pick('Rows');
  assert(await says('Rows') && !(await texts('.gd-pick')).some((x) => /Start|Log/.test(x)), 'A3 an archived exercise can only be changed');
  await tab('Exercises'); await pick('New exercise'); await sheet();
  await p.fill('.sheet-root.open input[aria-label="Exercise name"]', 'Bike'); await p.locator('.sheet-root.open button', { hasText: 'Cardio' }).click(); await p.locator('.sheet-root.open .btn.primary').click(); await noSheet();
  assert(await waitFor(async () => (await texts('.gd-pick')).some((x) => x.startsWith('Bike'))), 'A4 a new exercise joins the cards');

  await pick(EX); await says(EX);
  assert((await texts('.gd-pick')).map((x) => x.split(' | ')[0]).join() === 'Start it,Log it,Records,Chart and sessions,Change it', 'B1 what an exercise offers'); await shot('exercise');
  await pick('Start it'); await sheet(); assert(await p.locator('#st-weight').count() === 1, 'B2 Start asks for the weight, exercise already chosen'); await p.keyboard.press('Escape'); await noSheet();
  await pick('Records'); await says('Records'); assert((await texts('.gd-row')).some((x) => /185 lb/.test(x)), 'B3 its records: ' + (await texts('.gd-row')).join(' / ')); await shot('records');
  await tab(EX); await pick('Chart and sessions'); assert(await waitFor(() => p.locator('.line-chart').count()), 'B4 the chart and the sessions'); await shot('sessions');
  const tabs = (await texts('.gd-tab')).length;
  await link('start or log'); assert(await says(EX) && (await texts('.gd-tab')).length < tabs, 'B5 going back to the exercise adds no second tab for it');
  await pick('Change it'); await sheet(); await p.fill('.sheet-root.open input[aria-label="Exercise name"]', 'Bench'); await p.locator('.sheet-root.open .btn.primary').click(); await noSheet();
  assert(await says('Bench'), 'B6 renaming shows at once');

  await tab('Exercises'); await link('Past workouts'); await says('Past workouts');
  assert((await texts('.gd-row')).length === 3, 'C1 every workout'); await shot('past-workouts');
  await p.locator('.gd-row').nth(1).click(); await says('Run'); await shot('workout');
  await pick('Delete it'); assert(await says('Past workouts') && (await saved()).workouts.length === 2, 'C2 deleting goes back to the list');
  await p.locator('.toast button', { hasText: 'Undo' }).click(); assert(await waitFor(async () => (await saved()).workouts.length === 3), 'C3 and can be undone');
  await p.locator('.gd-row').first().click(); await says('Bench'); await pick('Edit it'); await sheet();
  assert(await p.locator('.gd').count() === 1, 'C4 editing opens over the Guide'); await p.keyboard.press('Escape'); await noSheet();
  await pick('Log it again'); await sheet(); await p.locator('.sheet-root.open .btn.primary').last().click(); await noSheet();
  assert(await waitFor(async () => (await saved()).workouts.filter((w) => w.date === plus(0)).length === 1), 'C5 logging it again saves one for today');
  const today = async () => (await saved()).workouts.filter((w) => w.date === plus(0)), bar = (re) => waitFor(async () => re.test(await p.locator('.toast').innerText({ timeout: 500 }))), undo = () => p.locator('.toast-action:last-child', { hasText: 'Undo' }).click();
  const calm = async () => { if (await p.locator('.takeover').count()) await p.keyboard.press('Escape'); };
  await calm(); assert(await bar(/^Added: Bench/), 'C5b the Guide says it was added'); await undo();
  assert(await waitFor(async () => (await today()).length === 0), 'C5c Undo takes it out');
  await pick('Log it again'); await sheet(); await p.locator('.sheet-root.open .btn.primary').last().click(); await noSheet(); await calm(); assert(await waitFor(async () => (await today()).length === 1), 'C5d and it can be logged again');
  // Finishing a workout, a new record included, then taking the finish back.
  await p.locator('.gd-home').click(); await p.locator('.gd-pill', { hasText: 'Settings' }).click(); await pick('Workouts'); await pick('Exercises'); await pick('Bench'); await pick('Start it'); await sheet();
  await p.fill('#st-weight', '200'); await p.click('#start-go'); await p.waitForSelector('.aw'); await p.click('#aw-next'); await sleep(400);
  const active = () => p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:active:p1'))), begun = await active();
  const finish = async () => { await p.click('.aw-complete'); await p.waitForSelector('#fin-yes'); await p.click('#fin-yes'); await waitFor(async () => (await today()).length === 2); };
  await finish(); assert(await waitFor(() => p.locator('.takeover').count()) && await p.locator('.toast').count() === 0, 'C7 a new record is shown first'); await calm();
  assert(await bar(/^Finished: Bench/) && await active() === null, 'C7b then what was finished'); await shot('finished'); await undo();
  assert(await waitFor(async () => (await today()).length === 1) && await waitFor(() => p.locator('.aw').count()), 'C7c Undo takes the finish back and opens the workout');
  const again = await active(); assert(again.cur === begun.cur && again.weight === 200 && again.times.length === begun.times.length && !('pausedAt' in again), 'C7d on the set it was on, still running: ' + JSON.stringify(again));
  await finish(); await calm(); assert(await bar(/^Finished: Bench/), 'C7e and it can be finished again'); await noSheet();
  await p.evaluate(() => { location.hash = '#guide'; }); await p.locator('.gd-home').click(); await p.locator('.gd-pill', { hasText: 'Settings' }).click(); await pick('Workouts'); await pick('Exercises'); await link('Past workouts'); await p.locator('.gd-row').first().click(); await says('Bench');
  await p.locator('.gd-pick', { hasText: 'Look closer' }).click({ button: 'right' }); await sheet();
  await p.locator('.menu-item', { hasText: 'View exercise' }).click();
  assert(await says('Bench') && await p.locator('.gd').count() === 1, 'C6 a menu’s View exercise stays in the Guide');

  await p.locator('.gd-home').click(); await p.locator('.gd-pill', { hasText: 'Settings' }).click(); await pick('My day'); await pick('Habits');
  assert(await says('Which habit?') && (await first()).join() === `${S},Water,Read Bible,New habit`, 'H1 every habit, in your order: ' + (await first()).join()); await shot('habits');
  await link('Change the order'); await says('What comes first?'); await shot('habit-order');
  const grip = p.locator('.gd-row .drag-handle').nth(1), box = await grip.boundingBox();
  await p.mouse.move(box.x + 20, box.y + 20); await p.mouse.down(); await p.mouse.move(box.x + 20, box.y - 50, { steps: 5 }); await p.mouse.up();
  assert(await waitFor(async () => (await texts('.gd-row'))[0] === 'Water'), 'H2 dragging changes the order');
  await grip.focus(); await p.keyboard.press('ArrowUp'); assert(await waitFor(async () => (await texts('.gd-row'))[0] === S), 'H3 so do the arrow keys');
  await tab('Habits'); await link('Archived (1)'); await pick('Old one'); await says('Old one'); await pick('Bring it back');
  assert(await waitFor(async () => !(await saved()).habits.find((x) => x.id === 'h4').archived), 'H4 an archived habit comes back');
  await tab('Habits'); await pick(S); await says(S); await shot('habit-card');
  assert((await first()).join() === 'Fill in days,How it’s going,Edit it,Linked to workouts,Archive it', 'H5 what a habit offers: ' + (await first()).join());
  await pick('Linked to workouts'); assert(await waitFor(async () => (await texts('.gd-pick')).includes('Linked to workouts | On')), 'H6 the workout link turns on in place');
  await pick('Fill in days'); await says('Which days did you do it?'); await shot('habit-days');
  await p.locator('.mc-day[aria-label="Dec 18: not done"]').click(); assert(await waitFor(async () => (await saved()).logs.h1[plus(-5)] === 1), 'H7 a tap on an earlier day fills it in');
  await tab('Habits'); await pick('Water'); await says('Water'); await pick('Fill in days'); await says('Which days did you do it?');
  const water = async () => (await saved()).logs.h2?.[plus(-5)] || 0, pad5 = (s) => p.locator(`.counter-pad ${s}`);
  await p.locator('.mc-day[aria-label^="Dec 18: 0 of 3"]').click(); assert(await waitFor(() => p.locator('.counter-pad').count()) && await water() === 0, 'H7b a counted habit asks how many instead of filling the goal');
  await pad5('.cp-plus').click(); await pad5('.cp-plus').click(); assert(await waitFor(async () => await water() === 2) && (await pad5('.cp-value').innerText()) === '2/3' && await p.locator('.mc-day.partial[aria-label^="Dec 18: 2 of 3"]').count() === 1, 'H7c two of three stays two'); await shot('habit-count');
  await pad5('.cp-all').click(); assert(await waitFor(async () => await water() === 3) && !(await pad5('.cp-all').isVisible()), 'H7d All 3 fills the goal'); await p.waitForFunction(() => !document.querySelector('.gd-cheer'));
  await pad5('.cp-minus').click(); assert(await waitFor(async () => await water() === 2), 'H7e and it can be changed again'); await pad5('.cp-done').click(); assert(await waitFor(async () => await p.locator('.counter-pad').count() === 0), 'H7f Done closes it');
  await tab('Habits'); await pick(S); await says(S); await pick('Fill in days'); await says('Which days did you do it?');
  await p.locator('.gd-cal .icon-btn').first().click(); assert(await waitFor(async () => /^Nov/.test(await p.locator('.gd-cal .section-title').innerText())), 'H8 and earlier months are there');
  await tab(S); await pick('How it’s going'); assert(await waitFor(() => p.locator('.gd-bars').count()), 'H9 its chart'); await link('About'); await says(S);
  await tab('Habits'); await pick('Read Bible'); await says('Read Bible'); await pick('Add a reading plan'); assert(await sheet(), 'H10 a reading plan can be added'); await p.keyboard.press('Escape'); await noSheet();
  await link('Delete it'); await sheet(); await p.locator('.sheet-root.open .btn.danger').click(); await noSheet();
  assert(await says('Which habit?') && !(await first()).includes('Read Bible'), 'H11 deleting asks first, then goes back to the list');
  await p.locator('.toast button', { hasText: 'Undo' }).click(); assert(await waitFor(async () => (await first()).includes('Read Bible')), 'H12 and can be undone');
  await p.locator('.gd-pick', { hasText: 'Water' }).click({ button: 'right' }); await sheet(); await p.locator('.menu-item', { hasText: 'View details' }).click();
  assert(await says('Water') && await p.locator('.gd').count() === 1, 'H13 a menu’s View details stays in the Guide');
  // A form that can't be saved yet says so where the empty box is.
  const inView = () => p.evaluate(() => { const e = document.querySelector('.sheet-root.open .form-error'), i = document.querySelector('.sheet-root.open .field input'), b = e.closest('.sheet-body').getBoundingClientRect(), r = e.getBoundingClientRect(), n = i.getBoundingClientRect(); return !!e.textContent && r.top >= n.bottom - 1 && r.top - n.bottom < 24 && n.top >= b.top && r.bottom <= b.bottom && document.activeElement === i; });
  for (const [t, name] of [['A task', 'task'], ['A habit', 'habit']]) for (const height of [844, 460]) { // 460: about what a keyboard leaves
    await p.setViewportSize({ width: 390, height }); await p.locator('.gd-home').click(); await says('What do you need?'); await link('Add something'); await says('What are you adding?'); await pick(t); await sheet(); await sleep(500);
    await p.evaluate(() => { const b = document.querySelector('.sheet-root.open .sheet-body'); b.scrollTop = b.scrollHeight; });
    await p.locator('.sheet-root.open .btn.primary').last().click();
    assert(await waitFor(inView, 2000), `J1 an empty ${name} jumps to its box, with the message right under it (${height})`);
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/empty-${name}-${height}.png` });
    await p.keyboard.type('x'); assert(await waitFor(() => p.evaluate(() => !document.querySelector('.sheet-root.open .form-error').textContent), 2000), 'J2 typing clears it');
    await p.keyboard.press('Backspace'); await p.locator('.sheet-root.open .sheet-cancel').click(); await noSheet();
  }
  await p.setViewportSize({ width: 390, height: 844 });
  assert(looks.length === 0, 'every screen fits in all five looks:\n' + looks.join('\n'));
  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close();
})().catch((e) => { console.log('FAIL: crashed: ' + e.stack); process.exitCode = 1; }).finally(() => process.exit());
