// 4.30, one person: past days keep their goal and repeat, a late task asks when, a link turned off keeps its days, a workout left running
// asks, a missed dose is late, an odd night asks, categories are renamed, the sleep bars carry one number. SHOTS=dir saves pictures.
const { chromium, URL, TODAY, assert, task, habit, base, open, stored, go, finish } = require('./h118.js');
const LOOKS = ['fields', 'bento', 'editorial', 'talk', 'orbit'];
const shot = (p, n) => process.env.SHOTS && p.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
const D = (n) => { const d = new Date(2026, 10, 18 + n, 12); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const at = (n, h, m = 0) => new Date(2026, 10, 18 + n, h, m).getTime();
const days = (v, a, b) => Object.fromEntries(Array.from({ length: b - a + 1 }, (_, i) => [D(a + i), v]));
const text = (p, s) => p.evaluate((q) => document.querySelector(q)?.textContent.replace(/\s+/g, ' ').trim() ?? null, s);
const toast = (p) => text(p, '#toasts');
const title = (p) => text(p, '.sheet-root:last-of-type .sheet-title');
const button = (p, t) => p.locator('button:visible', { hasText: t }).last();
const settle = (p) => p.waitForTimeout(500);
const guide = async (p, look = 'fields') => { await p.evaluate((l) => { localStorage.setItem('dailyTracker:guide', '1'); localStorage.setItem('dailyTracker:guideLook', l); location.hash = '#guide'; }, look); await p.reload(); await p.waitForSelector('.gd'); await p.waitForTimeout(1500); };
const h1 = (p) => text(p, '.gd h1');
const pick = async (p, t) => { await p.locator('.gd-pick, .gd-tool, .gd-next', { hasText: t }).first().click(); await p.waitForTimeout(1500); };

(async () => {
  const browser = await chromium.launch();
  const run = async (o, fn) => { const { ctx, p } = await open(browser, { data: base(o) }); await fn(p, ctx); await ctx.close(); };

  // ===== A: a new goal or new days (2) =====
  const water = habit('h1', 'Drink water', { goal: { type: 'count', target: 8, unit: 'glasses' }, createdAt: D(-60) });
  await run({ habits: [water], logs: { h1: days(8, -60, -1) } }, async (p) => {
    await go(p, '#habit/h1');
    const cards = () => p.evaluate(() => [...document.querySelectorAll('.stat-grid .stat-value')].map((x) => x.textContent).join(' '));
    const before = await cards();
    const edit = async (n) => { await p.locator('[aria-label="Edit habit"]').click(); await settle(p); await p.locator('[aria-label="Daily target"]').fill(String(n)); await settle(p); };
    await p.locator('[aria-label="Edit habit"]').click(); await settle(p);
    assert(!await p.locator('#habit-past').isVisible(), 'A1 the form opens without the box');
    await p.locator('[aria-label="Daily target"]').fill('10'); await settle(p);
    assert(await text(p, '.past-box') === 'Use the new goal for past days, too' && !await p.locator('#habit-past').isChecked(), `A2 a new goal shows the box, unticked: ${await text(p, '.past-box')}`);
    await p.locator('.past-box').scrollIntoViewIfNeeded(); await shot(p, 'goal-box');
    await p.locator('[aria-label="Daily target"]').fill('8'); await settle(p);
    assert(!await p.locator('#habit-past').isVisible(), 'A3 the old goal typed again: no box');
    await p.locator('[aria-label="Daily target"]').fill('10'); await button(p, 'Save').click(); await settle(p);
    assert(before.startsWith('60 60 ') && (await cards()) === before && /0 of 10 glasses today/.test(await text(p, '.detail-hero')), `A4 the streak and scores stay, today asks for 10: ${before} / ${await cards()}`);
    await shot(p, 'goal-after');
    await edit(12); await p.locator('.past-box').click(); await button(p, 'Save').click(); await settle(p);
    assert((await cards()).startsWith('0 0 '), `A5 ticked, past days go by the new goal: ${await cards()}`);
    const h = (await stored(p)).habits[0]; assert(h.goal.target === 12 && h.was.length === 0, 'A6 nothing is left of the old goals');
    await p.locator('[aria-label="Edit habit"]').click(); await settle(p); await button(p, 'Some days').click(); await settle(p);
    assert(await text(p, '.past-box') === 'Use the new days for past days, too', `A7 new days: ${await text(p, '.past-box')}`);
  });

  // ===== B: a new repeat day (3) =====
  const trash = task('t1', 'Take out trash', { date: D(-22), recur: { type: 'weekly', days: [2], interval: 2 }, doneDates: { [D(-22)]: true, [D(-15)]: true, [D(-8)]: true, [D(-1)]: true } });
  const rows = (p, k) => p.evaluate(async (d) => { const { tasksOn, isTaskDone } = await import('./js/logic.js'), { getState } = await import('./js/store.js'); return tasksOn(getState(), d).map((t) => t.title + (isTaskDone(t, d) ? ' done' : '')).join(); }, k);
  const editTask = async (p) => { await p.evaluate(async () => { const { openTaskForm } = await import('./js/forms.js'), { getState } = await import('./js/store.js'); openTaskForm(getState().tasks.find((t) => t.id === 't1')); }); await settle(p); };
  const toThursday = async (p) => { await editTask(p); await p.locator('.day-chip[aria-label="Thursday"]').click(); await p.locator('.day-chip[aria-label="Tuesday"]').click(); await settle(p); };
  await run({ tasks: [trash] }, async (p) => {
    await toThursday(p);
    assert(await text(p, '.past-box') === 'Change past weeks, too' && !await p.locator('#task-past').isChecked(), `B1 the box: ${await text(p, '.past-box')}`);
    await p.locator('.past-box').scrollIntoViewIfNeeded(); await shot(p, 'repeat-box');
    await button(p, 'Save').click(); await settle(p);
    const got = [await rows(p, D(-1)), await rows(p, D(-6)), await rows(p, D(1)), await rows(p, D(6))];
    assert(got.join('|') === 'Take out trash done||Take out trash|', `B2 last Tuesday stays done, Thursdays start: ${got.join('|')}`);
    await editTask(p); await p.getByLabel('Title').fill('Bins'); await settle(p);
    assert(!await p.locator('#task-past').isVisible(), 'B3 a new name shows no box');
  });
  await run({ tasks: [trash] }, async (p) => {
    await toThursday(p); await p.locator('.past-box').click(); await button(p, 'Save').click(); await settle(p);
    assert((await stored(p)).tasks.length === 1 && await rows(p, D(-1)) === 'Take out trash done' && await rows(p, D(-6)) === 'Take out trash', 'B4 ticked: past weeks change, too, and what was done stays');
  });

  // ===== C: when a late task was done (29, 22) =====
  const bill = task('t1', 'Pay the bill', { date: D(-1) }), milk = task('t2', 'Buy milk');
  await run({ tasks: [bill, milk, task('t3', 'Call Sam', { time: '18:00' })] }, async (p) => {
    const check = async (id) => { await p.locator(`li.task[data-id="${id}"] .check`).first().click(); await settle(p); };
    await check('t2');
    assert(/^Done today, 10(:0\d)? AM ?Change ?Undo$/.test(await toast(p)), `C1 on time: one tap: ${await toast(p)}`); await shot(p, 'done-toast');
    await check('t1');
    assert(await title(p) === 'Pay the bill: when was it done?', `C2 late: it asks: ${await title(p)}`); await shot(p, 'when-sheet');
    const opts = await p.evaluate(() => [...document.querySelectorAll('.when-pick')].map((b) => b.innerText.replace(/\n/g, ' | ')));
    assert(/^Just now \| Today, 10(:0\d)? AM;Yesterday \| Tue, Nov 17, the day it was due;Another time/.test(opts.join(';')), `C3 the answers: ${opts.join(';')}`);
    await button(p, 'Yesterday').click(); await settle(p);
    let t = (await stored(p)).tasks.find((x) => x.id === 't1');
    assert(t.done && !t.doneOn && !t.completedAt && /^Done yesterday/.test(await toast(p)), `C4 yesterday: on its day: ${await toast(p)}`);
    await p.locator('#toasts button', { hasText: 'Change' }).last().click(); await settle(p); await shot(p, 'when-pick');
    await p.locator('#when-date').fill(D(-1)); await p.locator('#when-time').fill('20:15'); await p.locator('#when-save').click(); await settle(p);
    t = (await stored(p)).tasks.find((x) => x.id === 't1');
    assert(t.completedAt === at(-1, 20, 15) && /^Done yesterday, 8:15 PM/.test(await toast(p)), `C5 Change: ${await toast(p)}`);
    const rate = () => p.evaluate(async () => { const { ownRows, counts } = await import('./js/taskLog.js'), { getState } = await import('./js/store.js'), { todayKey, addDays } = await import('./js/dates.js'), k = todayKey(), c = counts(ownRows(getState(), 'me', addDays(k, -6), k, k).rows); return `${c.done} of ${c.done + c.late}`; });
    assert(await rate() === '2 of 2', `C6 both count as done on the day: ${await rate()}`);
    await p.locator('#toasts button', { hasText: 'Undo' }).last().click(); await settle(p);
    assert(!(await stored(p)).tasks.find((x) => x.id === 't1').completedAt, 'C6b its Undo goes back to just yesterday');
    await p.evaluate(async (k) => (await import('./js/actions.js')).toggleTask('t1', k), D(-1)); await settle(p); await p.reload(); await p.waitForTimeout(900); // unticked and ticked again in one go, it gets its old time back
    await check('t1'); await button(p, 'Just now').click(); await settle(p);
    t = (await stored(p)).tasks.find((x) => x.id === 't1');
    assert(t.doneOn === TODAY && await rate() === '1 of 2', `C7 just now: late, on today: ${await rate()}`);
  });
  for (const look of LOOKS) await run({ tasks: [bill, milk] }, async (p) => {
    await guide(p, look); await pick(p, /^Today/); await pick(p, 'Pay the bill');
    assert(await h1(p) === 'When did you finish it?', `C8 ${look}: the late one asks: ${await h1(p)}`); await shot(p, `when-${look}`);
    await pick(p, 'Yesterday');
    const t = (await stored(p)).tasks.find((x) => x.id === 't1');
    assert(t.done && !t.doneOn && /Done yesterday|Done: Pay the bill/.test(await toast(p)), `C9 ${look}: ${await toast(p)}`);
    await shot(p, `when-done-${look}`);
  });

  // ===== D: a link turned off (1) =====
  const wo = (n) => ({ id: 'w' + n, exerciseId: 'e1', date: D(-n), createdAt: n, lines: [{ sets: 3, reps: 5, weight: 100 }], weightUnit: 'lb', distanceUnit: 'mi', time: null, distance: null, note: '' });
  const bench = { id: 'e1', name: 'Bench press', type: 'strength', implement: 'barbell', createdAt: 1 };
  const linked = { habits: [habit('h1', 'Work out', { createdAt: D(-30) })], exercises: [bench], workouts: [1, 3, 5].map(wo), settings: { ...base().settings, workoutHabit: [] } };
  await run(linked, async (p) => {
    await go(p, '#habit/h1'); await p.locator('#wo-link').click(); await settle(p);
    const n = async () => Object.keys((await stored(p)).logs.h1 || {}).length;
    assert(await n() === 3, 'D1 linked: three days');
    await p.locator('#wo-link').click(); await settle(p);
    assert(await n() === 3 && /^Link off\. Your 3 days are kept\. ?Remove them$/.test(await toast(p)), `D2 off: kept, and it says so: ${await toast(p)}`); await shot(p, 'link-off');
    await p.locator('#wo-link').click(); await settle(p); assert(await n() === 3 && Object.values((await stored(p)).logs.h1).every((v) => v === 1), 'D3 on again: each day once');
    await p.locator('#wo-link').click(); await settle(p); await button(p, 'Remove them').click(); await settle(p);
    assert(await n() === 0, 'D4 Remove them'); await button(p, 'Undo').click(); await settle(p); assert(await n() === 3, 'D5 and back');
    await p.locator('#wo-link').click(); await settle(p); await p.locator('[aria-label="Edit habit"]').click(); await settle(p); await button(p, 'Count it').click(); await button(p, 'Save').click(); await settle(p);
    assert(await n() === 3 && /is counted now, so its workout link is off\. Your 3 days are kept\./.test(await toast(p)), `D6 Count it keeps them: ${await toast(p)}`);
  });

  // ===== E: a workout left running (11) =====
  const push = { id: 'e2', name: 'Push-ups', type: 'strength', implement: 'bodyweight', createdAt: 1 };
  const left = { exerciseId: 'e2', sets: 2, reps: 10, unit: 'lb', weight: 0, noWeightOk: true, startedAt: at(-1, 21), stepStart: at(-1, 21, 5), cur: 1, view: 1, times: [{ w: false, wt: 0, r: 10, s: 60 }] };
  const leave = (p, a = left) => p.evaluate((x) => localStorage.setItem('dailyTracker:active:p', JSON.stringify(x)), a);
  await run({ exercises: [push] }, async (p) => {
    await leave(p); await p.reload(); await p.waitForTimeout(1200);
    assert(await title(p) === 'Did you finish it?' && await text(p, '.left-about') === 'Push-ups, started last night at 9 PM' && !await p.locator('.aw').count(), `E1 it asks when the app opens: ${await title(p)} ${await text(p, '.left-about')}`); await shot(p, 'left-sheet');
    await button(p, 'Yes, last night').click(); await settle(p);
    const w = (await stored(p)).workouts;
    assert(w.length === 1 && w[0].date === D(-1) && /^Push-ups logged for Tue, Nov 17/.test(await toast(p)) && !await p.evaluate(() => localStorage.getItem('dailyTracker:active:p')), `E2 logged on its day: ${await toast(p)}`);
    await button(p, 'Undo').click(); await settle(p); assert((await stored(p)).workouts.length === 0 && await p.locator('#aw-banner').count() === 1, 'E3 Undo: still running');
    await p.locator('#aw-banner').click(); await settle(p); await button(p, 'Still going').click(); await settle(p); assert(await p.locator('.aw').count() === 1, 'E4 still going: its screen');
    await p.reload(); await p.waitForTimeout(1200); assert(await p.locator('.aw').count() === 1 && !await p.locator('.left-about').count(), 'E5 and it doesn’t ask again');
  });
  await run({ exercises: [push] }, async (p) => {
    await leave(p, { ...left, cur: 0, view: 0, times: [] }); await p.reload(); await p.waitForTimeout(1200); await button(p, 'Yes, last night').click(); await settle(p);
    assert(await title(p) === 'Finish workout', 'E6 a set still open: it asks about the reps'); await button(p, 'No').click(); await settle(p); await p.locator('#fin-save').click(); await settle(p);
    assert((await stored(p)).workouts[0].repsDone === 10, 'E7 the reps really done');
    await leave(p); await p.reload(); await p.waitForTimeout(1200); await button(p, 'Throw it away').click(); await settle(p); assert((await stored(p)).workouts.length === 1 && /Workout thrown away/.test(await toast(p)), 'E8 thrown away');
    await leave(p, { ...left, tappedAt: at(0, 9, 30) }); await p.reload(); await p.waitForTimeout(1200); assert(await p.locator('.aw').count() === 1, 'E9 half an hour ago: it just opens');
  });
  for (const look of LOOKS) await run({ exercises: [push] }, async (p) => {
    await leave(p); await guide(p, look);
    assert(await h1(p) === 'Did you finish it?', `E10 ${look}: ${await h1(p)}`); await shot(p, `left-${look}`);
    await pick(p, 'Yes, last night'); assert((await stored(p)).workouts[0]?.date === D(-1) && await h1(p) === 'What do you need?', `E11 ${look}: logged, back at the start`);
  });

  // ===== F: a missed dose (21) =====
  const dose = habit('h1', 'Take medicine', { goal: { type: 'count', target: 3, unit: '' }, target: '07:00', targets: ['07:00', '09:00', '20:00'], createdAt: D(-5) });
  await run({ habits: [dose], logs: { h1: { [TODAY]: 1 } } }, async (p) => {
    const row = await text(p, 'li.habit-row[data-id="h1"]'); assert(/Late/i.test(row) && /9/.test(row), `F1 the second one is late: ${row}`); await shot(p, 'dose');
    await guide(p); await pick(p, /^Today/); const c = await text(p, '.gd-pick'); assert(/Late · 9 AM · 1 of 3/.test(c), `F2 and on its card: ${c}`); await shot(p, 'dose-guide');
  });

  // ===== G: sleep (24, 27) =====
  const night = (rating, asleep, woke) => ({ rating, asleep, woke, wakeups: null }), nights = { [D(-2)]: night(3, '22:14', '06:10'), [D(-1)]: night(2, '22:10', '06:10'), [TODAY]: night(4, '22:30', '06:10') };
  const zz = { settings: { ...base().settings, weekStart: 0, sleep: { on: true, askTime: '23:59' } } };
  await run({ ...zz }, async (p) => {
    await p.evaluate(async () => (await import('./js/sleep.js')).openSleepCheckin()); await settle(p);
    const fill = async (a, b) => { await p.locator('[data-field="asleep"]').fill(a); await p.locator('[data-field="woke"]').fill(b); await p.locator('#sleep-save').click(); await settle(p); };
    await fill('10:45', '06:10');
    assert(await title(p) === '19h 25m of sleep?', `G1 a 19-hour night asks: ${await title(p)}`); await shot(p, 'sleep-ask');
    await button(p, 'Pick another time').click(); await settle(p); assert(!(await stored(p)).sleep?.[TODAY] && await p.locator('#sleep-save').isVisible(), 'G2 pick again: nothing saved yet');
    await p.locator('#sleep-save').click(); await settle(p); await button(p, 'Change it to 10:45 PM').click(); await settle(p);
    assert((await stored(p)).sleep[TODAY].asleep === '22:45', 'G3 one tap puts it right');
  });
  for (const look of LOOKS) await run({ ...zz, sleep: nights }, async (p) => {
    await guide(p, look); await pick(p, 'progress'); await pick(p, 'Other days'); await pick(p, 'This week'); await pick(p, 'Sleep');
    const nums = () => p.evaluate(() => [...document.querySelectorAll('.gd-bars button')].map((b, i) => (b.querySelector('em') ? `${i} ${b.querySelector('em').textContent}` : '')).filter(Boolean).join());
    assert(await nums() === '3 7h 40m', `G4 ${look}: only the latest night has its number: ${await nums()}`); await shot(p, `bars-${look}`);
    const bar = await p.locator('.gd-bars button').nth(1).boundingBox(); await p.mouse.click(bar.x + bar.width / 2, bar.y + 4); await settle(p);
    assert(await nums() === '1 7h 56m', `G5 ${look}: a tap at the top of a column moves it there: ${await nums()}`); await shot(p, `bars-tap-${look}`);
    await p.locator('.gd-bars button').nth(1).click(); await p.waitForTimeout(1500); assert(/Mon/.test(await text(p, '.gd-tabs')), `G6 ${look}: a second tap opens that night: ${await text(p, '.gd-tabs')}`);
  });

  // ===== H: categories (25) and notes at the bottom of a box (28) =====
  await run({ categories: [{ id: 'c1', name: 'Errands', color: '#f59e0b' }, { id: 'c2', name: 'Work', color: '#3b82f6' }], tasks: [task('t1', 'Buy milk', { category: 'c1' })] }, async (p) => {
    await go(p, '#settings/today'); const row = p.locator('.cat-item').first(); await row.scrollIntoViewIfNeeded(); await shot(p, 'cats-full');
    await row.locator('[aria-label="Rename category Errands"]').click(); await settle(p); await p.locator('#cat-name').fill('work'); await p.locator('#cat-save').click(); await settle(p);
    assert(await p.locator('#cat-name').isVisible() && (await stored(p)).categories[0].name === 'Errands', 'H1 a name that is taken'); await p.locator('#cat-name').fill('Shopping'); await p.locator('#cat-save').click(); await settle(p);
    const s = await stored(p); assert(s.categories[0].name === 'Shopping' && s.tasks[0].category === 'c1', 'H2 renamed, its tasks stay in it');
    await guide(p); await p.locator('.gd-pill', { hasText: 'Settings' }).click(); await p.waitForTimeout(1200); await pick(p, 'My day'); await pick(p, 'Categories'); await pick(p, 'Shopping');
    assert(await title(p) === 'Shopping' && (await p.locator('.menu-item').allTextContents()).join() === 'Rename,Delete', 'H3 Guide: Rename and Delete'); await shot(p, 'cats-guide');
  });
  await run({ ...zz, sleep: nights }, async (p) => {
    for (const s of ['general', 'today', 'habits', 'workouts', 'sleep', 'data', 'account', 'advanced', 'household', 'reminders']) {
      await go(p, '#settings/' + s);
      const tight = await p.evaluate(() => [...document.querySelectorAll('.set-card')].filter((c) => c.offsetHeight).map((c) => { const r = document.createRange(); r.selectNodeContents(c); const last = [...c.querySelectorAll('*')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && e.offsetHeight).at(-1); r.selectNodeContents(last || c); return last && !last.closest('button, #recent-errors') && [Math.round(c.getBoundingClientRect().bottom - r.getBoundingClientRect().bottom), last.textContent.slice(0, 40)]; }).filter((x) => x && x[0] < 9));
      assert(!tight.length, `H4 ${s}: room under the last words ${JSON.stringify(tight)}`); if (['workouts', 'sleep'].includes(s)) await shot(p, 'notes-' + s);
    }
  });
  await browser.close(); finish('t173');
})();
