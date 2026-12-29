// The Guide's Missed yesterday tile and its date (js/guide/past.js): needs real taps, the app's own actions and all five looks.
// What counts as missed is in tests/unit/guidePast.test.mjs. SHOTS=dir saves pictures.
const { chromium } = require('playwright');
const { everyLook } = require('./guideLooks.js');
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const NOW = new Date(2026, 11, 24, 9, 30); // a Thursday
const plus = (n) => { const d = new Date(NOW); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const Y = plus(-1), run = (from, to, v = 1) => Object.fromEntries(Array.from({ length: to - from + 1 }, (_, i) => [plus(from + i), v]));
const task = (id, title, o = {}) => ({ id, title, notes: '', date: Y, time: null, duration: null, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1, ...o });
const habit = (id, name, o = {}) => ({ id, name, emoji: '📖', color: '#16a34a', schedule: { type: 'daily' }, goal: { type: 'check' }, target: null, reminder: null, order: 1, createdAt: plus(-10), archived: false, ...o });
const data = {
  version: 6, settings: { onboarded: true, theme: 'light', notifications: false, timeFormat: '12' }, journal: {}, exercises: [], workouts: [],
  habits: [habit('h1', 'Read <b>20</b> minutes'), habit('h2', 'Drink water', { goal: { type: 'count', target: 8, unit: 'cups' } }), habit('h3', 'Swim', { schedule: { type: 'perWeek', times: 3 } }), habit('h5', 'Piano', { schedule: { type: 'days', days: [0] }, order: 5 })],
  logs: { h1: run(-10, -2), h2: { ...run(-10, -2, 8), [Y]: 6 } },
  tasks: [task('t1', 'Pay the water bill'), task('t2', 'Make the bed', { date: plus(-10), recur: { type: 'daily', days: [], interval: 2 }, doneDates: run(-10, -3), doneAt: { [plus(-3)]: 1234 } })],
};
const waitFor = async (fn, ms = 6000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => false); if (v) return v; await sleep(80); } return v; };

(async () => {
  const browser = await chromium.launch(), errs = [], looks = [];
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', hasTouch: true, deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript((d) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p1', profiles: [{ id: 'p1', name: 'Sam', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p1', JSON.stringify(d)); localStorage.setItem('dailyTracker:guide', '1');
  }, data);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.clock.setFixedTime(NOW);
  await p.goto('http://localhost:8080/?launch'); await p.waitForSelector('.gd');
  const h1 = () => p.evaluate(() => document.querySelector('.gd h1')?.textContent ?? null), says = (t) => waitFor(async () => (await h1()) === t, 4000);
  const picks = () => p.evaluate(() => [...document.querySelectorAll('.gd-pick')].map((b) => b.innerText.replace(/\n/g, ' | ')));
  const pick = async (t) => { await p.locator('.gd-pick', { hasText: t }).first().click(); await p.waitForFunction(() => !document.querySelector('.gd-flood:not(.over)')); };
  const has = (x) => waitFor(async () => (await picks()).includes(x), 4000);
  const shot = async (n) => { looks.push(...await everyLook(p, n)); };
  const st = (src) => p.evaluate(async (s) => { const T = await import('./js/store.js'), L = await import('./js/logic.js'); return new Function('T', 'L', s)(T, L); }, src);
  const streak = () => st(`const s = T.getState(); return L.streaks(s, s.habits.find((h) => h.id === 'h1')).current;`);

  assert((await picks())[1] === 'Missed yesterday | 4 to check', 'A1 the tile counts habits and tasks: ' + (await picks()).join(' / ')); await shot('past-home');
  assert(await streak() === 0, 'A2 the streak is broken');
  await pick('Missed yesterday'); await says('What did you do yesterday?');
  assert((await picks()).join() === 'Read <b>20</b> minutes,Drink water | 6 of 8 cups,Pay the water bill,Make the bed,Swim | 0 of 3 that week', 'A3 the checklist; text is escaped: ' + (await picks()).join(' / ')); await shot('past-list');
  await pick('Read'); assert(await has('Read <b>20</b> minutes | Done') && await streak() === 10, 'A4 a habit counts for yesterday and mends the streak');
  await pick('Read'); assert(await has('Read <b>20</b> minutes') && await streak() === 0, 'A5 a second tap takes it back'); await pick('Read');
  const was = (t) => p.locator('.when-pick', { hasText: t }).click(); // when was it done? (4.30)
  const cup = (s) => p.locator(`.counter-pad ${s}`), cups = (n) => waitFor(async () => await st(`return T.getState().logs.h2['${Y}'];`) === n);
  await pick('Drink water'); assert(await waitFor(async () => (await cup('.cp-value').innerText()) === '6/8') && await cups(6), 'A6 a counted habit asks how many');
  await cup('.cp-plus').click(); assert(await cups(7) && await has('Drink water | 7 of 8 cups'), 'A7 one more is one more');
  await cup('.cp-all').click(); assert(await cups(8) && await has('Drink water | Done'), 'A7b All 8 fills it, and it stays in sight'); await p.waitForFunction(() => !document.querySelector('.gd-cheer')); await cup('.cp-done').click();
  await pick('Pay the'); await was('Yesterday'); await has('Pay the water bill | Done'); await pick('Make the'); await was('Yesterday'); await has('Make the bed | Done');
  const own = await st(`const s = T.getState(), on = (id, k) => { const t = s.tasks.find((x) => x.id === id); return L.occursOn(t, k) && L.isTaskDone(t, k); }; return [on('t1', '${Y}'), on('t1', '${plus(0)}'), on('t2', '${Y}'), on('t2', '${plus(0)}'), s.tasks.length];`);
  assert(own.join() === 'true,false,true,false,2', 'A8 own tasks count for yesterday, not today, with no late copy: ' + own);
  await pick('Pay the'); assert(await has('Pay the water bill') && await st(`return !T.getState().tasks.find((t) => t.id === 't1').done;`), 'A9 a task goes back too'); await pick('Pay the'); await was('Yesterday');
  assert(await says('Yesterday is all done') && await p.locator('.gd-past').count() === 0, 'A10 all done'); await shot('past-done');
  await p.locator('.gd-tool', { hasText: 'Log something else' }).click(); await says('What else did you do?');
  assert((await picks()).join() === 'Piano,Read <b>20</b> minutes | Done,Drink water | Done,Pay the water bill | Done,Make the bed | Done', 'E1 a habit that wasn’t due, then what is done: ' + (await picks()).join(' / ')); await shot('past-other');
  await pick('Piano'); assert(await has('Piano | Done') && await st(`return T.getState().logs.h5['${Y}'];`) === 1, 'E2 it counts for that day');
  await pick('Piano'); assert(await has('Piano') && !(await st(`return T.getState().logs.h5?.['${Y}'];`)), 'E3 a second tap takes it back'); await pick('Piano'); await has('Piano | Done');
  const bed = () => st(`const t = T.getState().tasks.find((x) => x.id === 't2'); return [!!t.doneDates['${Y}'], t.doneAt?.['${Y}'] || 0].join();`), bedWas = await bed();
  await pick('Make the bed'); assert(await has('Make the bed') && await bed() === 'false,0', 'E4 a done task can be taken back');
  await pick('Make the bed'); assert(await has('Make the bed | Done') && await bed() === bedWas && await st('return T.getState().tasks.length;') === 2, 'E5 and put back with the time it had: ' + await bed());
  await p.locator('.gd-next', { hasText: 'Add a task on this day' }).click(); await p.locator('.sheet-root.open input[placeholder^="What do you need"]').fill('Water the tree'); await p.locator('.sheet-root.open .btn.primary').last().click();
  assert(await waitFor(() => st(`return T.getState().tasks.find((x) => x.title === 'Water the tree')?.date === '${Y}';`)), 'E6 a new task lands on that day');
  await waitFor(async () => await p.locator('.sheet-root').count() === 0); await p.locator('.gd-tab', { hasText: 'Yesterday' }).click(); assert(await has('Water the tree'), 'E7 and is on its card'); await pick('Water the tree'); await was('Yesterday'); await says('Yesterday is all done');
  await st(`T.update((s) => { s.tasks = s.tasks.filter((x) => x.title !== 'Water the tree'); });`);
  await p.locator('.gd-home').click(); await says('What do you need?');
  assert(!(await picks()).some((x) => /yesterday/i.test(x)), 'A11 nothing missed: no tile');

  await p.locator('.gd-date').click(); await says('Which day?');
  const d = await picks();
  assert(d.length === 8 && d[0] === 'Today | Thu, Dec 24' && d[1] === 'Yesterday | All done' && d[2] === 'Tue, Dec 22 | 1 missed' && /^Thu, Dec 17/.test(d[7]), 'B1 today and the last seven days: ' + d.join(' / ')); await shot('past-days');
  await pick('Tue, Dec 22'); await says('What did you do on Tuesday?');
  assert(await p.locator('.gd-past b').innerText() === 'You’re on Tue, Dec 22' && await p.locator('.gd-date').innerText() === 'Tue, Dec 22', 'B2 it is clear that this is another day'); await shot('past-day');
  await p.locator('.gd-pick', { hasText: 'Make the bed' }).click({ button: 'right' }); await p.locator('.menu button, [role=menuitem], .sheet-root.open button', { hasText: 'Mark done' }).first().click(); await was('The day it was due');
  assert(await waitFor(() => st(`const s = T.getState(); return s.tasks.length === 2 && s.tasks[1].doneDates['${plus(-2)}'];`)), 'B3 Mark done in its menu counts for that day too');
  await says('Tuesday is all done');
  await p.locator('.gd-past button').click(); assert(await says('What do you need?') && await p.locator('.gd-date').innerText() === 'Thu, Dec 24', 'B4 Back to today');
  // Habits with no goal
  await st(`T.update((s) => { s.habits.push({ ...s.habits[0], id: 'n1', name: 'Called Mom', goal: { type: 'none' }, order: 9 }); s.logs.n1 = { '${plus(-3)}': 2 }; });`);
  const logs = () => st(`return JSON.stringify(T.getState().logs.n1);`), D3 = plus(-3);
  await pick('What’s on the schedule'); const tool = async (t) => { await p.locator('.gd-tool', { hasText: t }).click({ timeout: 4000 }); await p.waitForFunction(() => !document.querySelector('.gd-flood:not(.over)')); };
  await tool('Add one to a count'); await says('What are you counting?'); await shot('past-count');
  await tool('An earlier day'); await says('Which day?');
  await pick('Yesterday'); assert(await says('Nothing missed') && (await picks()).at(-1) === 'Called Mom', 'C1 a habit with no goal is listed, not missed: ' + (await picks()).join(' / '));
  await pick('Called Mom'); assert(await has('Called Mom | 1 that day') && await logs() === JSON.stringify({ [D3]: 2, [Y]: 1 }) && await h1() === 'Nothing missed', 'C2 one tap logs it for yesterday, not today: ' + await logs()); await shot('past-no-goal');
  await pick('Called Mom'); assert(await has('Called Mom') && await logs() === JSON.stringify({ [D3]: 2 }), 'C3 a second tap takes it back');
  await p.locator('.gd-date').click(); await says('Which day?'); await pick('Mon, Dec 21'); await has('Called Mom | 2 that day');
  await pick('Called Mom'); assert(await has('Called Mom | 3 that day'), 'C4 a day that has some gets one more');
  await pick('Called Mom'); assert(await has('Called Mom | 2 that day') && await logs() === JSON.stringify({ [D3]: 2 }), 'C5 taking it back keeps what was there');
  assert(looks.length === 0, 'every screen fits in all five looks:\n' + looks.join('\n'));
  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close();
})().catch((e) => { console.log('FAIL: ' + e.stack); process.exit(1); });
