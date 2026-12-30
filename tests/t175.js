// 4.30, one person, changes in a row: a repeat in parts goes as one, habits that change between days and weeks, an old task made to
// repeat, a habit's first day, big goals, going back from a form. The Guide and the full app must agree. SHOTS=dir saves pictures.
const { chromium, TODAY, assert, task, habit, base, open, stored, go, finish } = require('./h118.js');
const LOOKS = process.env.SHOTS ? ['fields', 'bento', 'editorial', 'talk', 'orbit'] : ['fields'];
const shot = (p, n) => process.env.SHOTS && p.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
const D = (n) => { const d = new Date(2026, 10, 18 + n, 12); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }; // Nov 18 is a Wednesday
const days = (v, list) => Object.fromEntries(list.map((n) => [D(n), v]));
const span = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const text = (p, s) => p.evaluate((q) => document.querySelector(q)?.textContent.replace(/\s+/g, ' ').trim() ?? null, s);
const main = (p) => p.evaluate(() => document.querySelector('.gd, #main')?.innerText.replace(/\s+/g, ' ').trim() ?? '');
const toast = (p) => text(p, '#toasts');
const title = (p) => p.evaluate(() => [...document.querySelectorAll('.sheet-root.open .sheet-title')].at(-1)?.textContent ?? null);
const button = (p, t) => p.locator('button:visible', { hasText: t }).last();
const settle = (p) => p.waitForTimeout(500);
const guide = async (p, look = 'fields') => { await p.evaluate((l) => { localStorage.setItem('dailyTracker:guide', '1'); localStorage.setItem('dailyTracker:guideLook', l); location.hash = '#guide'; }, look); await p.reload(); await p.waitForSelector('.gd'); await p.waitForTimeout(1500); };
const full = async (p, hash) => { await p.evaluate(() => localStorage.removeItem('dailyTracker:guide')); await p.reload(); await p.waitForTimeout(900); await go(p, hash); };
const pick = async (p, t) => { await p.locator('.gd-pick, .gd-tool, .gd-next', { hasText: t }).first().click(); await p.waitForTimeout(1500); };
const app = (p, src, a) => p.evaluate(async ([s, x]) => { const T = await import('./js/store.js'), L = await import('./js/logic.js'), A = await import('./js/actions.js'), F = await import('./js/forms.js'); return new Function('T', 'L', 'A', 'F', 'a', `return (async () => {${s}})()`)(T, L, A, F, x); }, [src, a]);
const DAILY = { type: 'daily', days: [], interval: 2 }, WEEK3 = { type: 'perWeek', days: [1, 2, 3, 4, 5], times: 3 };
const openTask = async (p, id) => { await app(p, `F.openTaskForm(T.getState().tasks.find((t) => t.id === a));`, id); await settle(p); };
const openHabit = async (p, id = 'h1') => { await app(p, `F.openHabitForm(T.getState().habits.find((t) => t.id === a));`, id); await settle(p); };
const save = async (p) => { await button(p, /^Save$/).click(); await settle(p); };
const cards = (p) => p.evaluate(() => [...document.querySelectorAll('.stat-grid > *')].map((x) => x.innerText.replace(/\s+/g, ' ')).join(' | '));

(async () => {
  const browser = await chromium.launch();
  const run = async (o, fn) => { const { ctx, p } = await open(browser, { data: base(o) }); await fn(p, ctx); await ctx.close(); };

  // ===== 3: a deleted habit comes back with its workout link =====
  const bench = { id: 'e1', name: 'Bench press', type: 'strength', implement: 'barbell', createdAt: 1 };
  const lines = [{ habitId: 'h1', kind: 'strength' }, { habitId: 'h2', kind: 'any' }];
  await run({ habits: [habit('h1', 'Lift', { createdAt: D(-30) }), habit('h2', 'Move', { createdAt: D(-30), order: 2 })], exercises: [bench], settings: { ...base().settings, workoutHabit: lines } }, async (p) => {
    const links = async () => JSON.stringify((await stored(p)).settings.workoutHabit), was = await links();
    for (const [act, go1] of [['deleted', `A.deleteHabit('h1')`], ['archived', `A.setArchived('h1', true)`]]) {
      await app(p, go1); await settle(p); assert(!(await links()).includes('h1'), `3a ${act}: the link is off`);
      await button(p, 'Undo').click(); await settle(p); assert(await links() === was, `3b ${act}, Undo: the link is back in its place: ${await links()}`);
    }
    await go(p, '#settings/workouts'); await shot(p, 'n3');
  });

  // ===== 4: a repeat in parts =====
  const meds = task('t1', 'Walk the dog', { date: D(-20), recur: DAILY, doneDates: days(true, span(-20, -1)) });
  await run({ tasks: [meds] }, async (p) => {
    const edit = async (v) => { await openTask(p, 't1'); await p.getByLabel('Repeat', { exact: true }).selectOption(v); await settle(p); await save(p); };
    await edit('weekdays'); await edit('interval');
    let s = await stored(p); assert(s.tasks.length === 2 && s.tasks.filter((t) => t.series).length === 1, `4a two changes on one day: two parts: ${s.tasks.length}`);
    const before = JSON.stringify(s.tasks.map((t) => [t.id, t.date, t.endsOn, t.doneDates]).sort());
    const del = async (id, k, choice) => { app(p, `A.deleteTask(a[0], a[1]);`, [id, k]); await settle(p); const m = await p.evaluate(() => [...document.querySelectorAll('.sheet-root.open')].at(-1)?.innerText); if (choice === 'whole') { console.log('   ' + m.replace(/\n+/g, ' / ')); await shot(p, 'n4-ask'); } await p.locator('.sheet-root.open button', { hasText: choice === 'whole' ? 'whole series' : choice }).last().click(); await settle(p); };
    const old = s.tasks.find((t) => t.series).id;
    for (const id of ['t1', old]) {
      await del(id, id === 't1' ? TODAY : D(-3), 'whole'); s = await stored(p); assert(s.tasks.length === 0, `4b the whole series, from ${id === 't1' ? 'today' : 'a past day'}: both parts are gone: ${s.tasks.length}`);
      await button(p, 'Undo').click(); await settle(p); s = await stored(p);
      assert(JSON.stringify(s.tasks.map((t) => [t.id, t.date, t.endsOn, t.doneDates]).sort()) === before, '4c Undo brings both back, with their done days');
    }
    await openTask(p, old); assert(await p.getByLabel('Repeat', { exact: true }).inputValue() === 'interval', '4d the form opened from a past day shows what it is now'); await p.locator('.sheet-root.open [aria-label="Close"]').last().click(); await settle(p);
    await app(p, `A.duplicateTask('t1')`); s = await stored(p); assert(s.tasks.length === 3 && !s.tasks.at(-1).series, '4e a copy is a task of its own');
  });

  // ===== 5, 7, 8: a habit's goal changes kind =====
  const read = habit('h1', 'Read', { createdAt: D(-60) }), pct = (s) => (s.match(/\d+%/g) || []).join();
  const rates = (p) => app(p, `const s = T.getState(), h = s.habits[0], S = await import('./js/statsLogic.js'), P = await import('./js/pulseLogic.js'), D = await import('./js/dates.js'); const x = L.streaks(s, h); const r = (n) => { const v = L.completionRate(s, h, n); return v == null ? '-' : Math.round(v * 100); }; return { cur: x.current, best: x.best, unit: x.unit, before: x.before, week: r(7), month: r(30), all: r(null) };`);
  const kind = async (p, label) => { await openHabit(p); await button(p, label).click(); await settle(p); await save(p); };
  await run({ habits: [read], logs: { h1: days(1, span(-60, -1)) } }, async (p) => {
    await go(p, '#habit/h1'); await shot(p, 'n5-before'); let r = await rates(p); assert(r.cur === 60 && r.month === 100, `5a every day done: ${JSON.stringify(r)}`);
    await kind(p, /times a week|Times a week|per week/i); r = await rates(p);
    assert(r.month === 100 && r.all === 100 && r.cur === 0 && r.before && r.unit === 'week', `5b now times a week: old days stay 100%, the streak starts over: ${JSON.stringify(r)}`);
    await go(p, '#habit/h1'); console.log('   ' + await cards(p)); await shot(p, 'n5');
    assert(/60 Best this year \(days\)/.test(await cards(p)), `5c the old best stays in days: ${await cards(p)}`);
    await kind(p, /No goal|Just log|no goal/i); r = await rates(p); await go(p, '#habit/h1'); console.log('   ' + JSON.stringify(r) + ' ' + await cards(p)); assert(r.all === 100, `7a no goal: scored up to the day it changed: ${JSON.stringify(r)}`); await shot(p, 'n7');
    await go(p, '#stats'); await shot(p, 'n7-stats');
  });
  const wk = habit('h1', 'Gym', { schedule: WEEK3, createdAt: D(-59) }); // a Sunday
  await run({ habits: [wk], logs: { h1: days(1, span(-59, -1).filter((n) => [1, 3, 5].includes(new Date(2026, 10, 18 + n).getDay()))) } }, async (p) => {
    let r = await rates(p); assert(r.cur === 8 && r.unit === 'week', `8a eight weeks: ${JSON.stringify(r)}`); await go(p, '#habit/h1'); await shot(p, 'n8-before');
    await kind(p, /^Every day|^Daily/); r = await rates(p); assert(r.cur === 0 && r.unit === 'day' && r.before && r.all === 100, `8b now daily: the streak starts over, 8 weeks stays the old best: ${JSON.stringify(r)}`);
    await go(p, '#habit/h1'); assert(/8 weeks/.test(await cards(p)), `8c it says so: ${await cards(p)}`); await shot(p, 'n8');
    await app(p, `A.setHabitValue('h1', a, 1)`, TODAY); await settle(p); r = await rates(p); assert(r.cur === 1 && r.best === 1, `8d done today: one day: ${JSON.stringify(r)}`);
    const all = pct(await cards(p));
    for (const look of LOOKS) { await guide(p, look); await pick(p, 'progress'); await pick(p, 'Habits'); await shot(p, `n8-list-${look}`); await pick(p, 'Gym'); await shot(p, `n8-page-${look}`); await pick(p, 'Streaks and totals'); const g = await main(p); if (look === 'fields') console.log('   ' + all + ' // ' + g); assert(/8 weeks/.test(g) && /1 day/.test(g), `8e ${look}: the Guide shows the same: ${g.slice(0, 200)}`); await shot(p, `n8-${look}`); }
  });

  // ===== 6: an old one-time task made to repeat =====
  for (const [v, date, name] of [['weekly', TODAY, 'weekly'], ['daily', TODAY, 'daily'], ['monthly', '2026-12-08', 'monthly: its next same date'], ['perWeek', TODAY, 'times a week']]) await run({ tasks: [task('t1', 'Clean the gutters', { date: '2026-10-08' }), task('t2', 'Buy milk', { date: D(-1), done: true, completedAt: new Date(2026, 10, 17, 9).getTime() })] }, async (p) => {
    const missed = () => app(p, `const { pulse, periodRange } = await import('./js/pulseLogic.js'), { todayKey } = await import('./js/dates.js'); const x = pulse(T.getState(), periodRange('year', T.getState(), todayKey()), todayKey()).tasks; return Object.fromEntries(Object.entries(x.lists).map(([k, l]) => [k, l.length]));`);
    const was = await missed(); await openTask(p, 't1'); const inp = p.getByLabel('Date', { exact: true });
    await p.getByLabel('Repeat', { exact: true }).selectOption(v); await settle(p); assert(await inp.inputValue() === date, `6a ${name}: it starts ${date}: ${await inp.inputValue()}`); if (v === 'weekly') await shot(p, 'n6');
    await p.getByLabel('Repeat', { exact: true }).selectOption('none'); await settle(p); assert(await inp.inputValue() === '2026-10-08', '6b not repeating after all: its own date again');
    await p.getByLabel('Repeat', { exact: true }).selectOption(v); await settle(p); await save(p); const t = (await stored(p)).tasks.find((x) => x.id === 't1'), now = await missed();
    assert(t.date === date && (now.missed || 0) <= (was.missed || 0), `6c ${name}: no misses are added: ${JSON.stringify(was)} ${JSON.stringify(now)}`);
  });
  await run({ tasks: [task('t1', 'Clean the gutters', { date: '2026-10-08' })] }, async (p) => {
    await openTask(p, 't1'); await p.getByLabel('Date', { exact: true }).fill(D(-7)); await p.getByLabel('Repeat', { exact: true }).selectOption('weekly'); await settle(p); assert(await p.getByLabel('Date', { exact: true }).inputValue() === D(-7), '6d a date he picks stays');
  });

  // ===== 9: a count with a weekly goal in the Guide =====
  await run({ habits: [habit('h1', 'Drink water', { goal: { type: 'count', target: 8, unit: 'glasses' }, schedule: WEEK3, createdAt: D(-20) })], logs: { h1: { [TODAY]: 1 } } }, async (p) => {
    for (const look of LOOKS) {
      await guide(p, look); await pick(p, 'progress'); await pick(p, 'Habits'); await pick(p, 'Drink water'); const g = await main(p); if (look === 'fields') console.log('   ' + g);
      assert(/1 of 8/.test(g) && !/100%|Nothing recorded/.test(g), `9a ${look}: 1 of 8 is not done: ${g.slice(0, 260)}`); await shot(p, `n9-${look}`);
    }
    await app(p, `A.setHabitValue('h1', a, 8)`, TODAY); await guide(p); await pick(p, 'progress'); await pick(p, 'Habits'); await pick(p, 'Drink water'); assert(/8 of 8|Done/.test(await main(p)), `9b done at 8: ${(await main(p)).slice(0, 260)}`);
  });

  // ===== 12: a new habit whose time has passed =====
  await run({}, async (p) => {
    await app(p, `A.saveHabit({ name: 'Vitamins', emoji: '💊', color: '#16a34a', schedule: { type: 'daily' }, goal: { type: 'check', target: 1, unit: '' }, target: '07:00' })`); await settle(p); await go(p, '#today'); await settle(p);
    assert(!/Late/i.test(await main(p)), '12a never late on its first day');
    const id = (await stored(p)).habits[0].id; await go(p, '#habit/' + id); assert(/Starts tomorrow/.test(await main(p)) && !/Not done yet/.test(await main(p)), `12b it starts tomorrow: ${(await main(p)).slice(0, 200)}`); await shot(p, 'n12');
    await p.locator('[aria-label*="November 18"], [aria-label*="Nov 18"]').first().click(); await settle(p); assert((await stored(p)).logs[id]?.[TODAY] === 1, '12c and today can be tapped'); await shot(p, 'n12-done'); console.log('   ' + (await main(p)).slice(0, 400));
    const r = await rates(p); assert(r.cur === 1 && r.all === 100, `12d it counts: ${JSON.stringify(r)}`);
  });

  // ===== 13: big goals =====
  await run({ habits: [habit('h1', 'Steps', { goal: { type: 'count', target: 500, unit: 'steps' }, createdAt: D(-5) })] }, async (p) => {
    await openHabit(p); const goal = p.locator('[aria-label="Daily target"]');
    await goal.fill('100000'); await save(p); assert(/from 1 to 99,999/.test(await main(p) + await p.evaluate(() => [...document.querySelectorAll('.sheet-root.open')].at(-1)?.innerText)), '13a too big: it says so'); await shot(p, 'n13');
    await goal.fill('10000'); await save(p); assert((await stored(p)).habits[0].goal.target === 10000, '13b 10,000 stays 10,000');
    await go(p, '#habit/h1'); await p.locator('[aria-label*="November 18"], [aria-label*="Nov 18"]').first().click(); await settle(p); assert(await p.locator('.sheet-root.open input').count() === 1, `13c the count is typed: ${await title(p)}`); await shot(p, 'n13-count');
  });

  // ===== 14: going back from a form =====
  await run({ tasks: [task('t1', 'Buy milk')], habits: [read], exercises: [bench], workouts: [{ id: 'w1', exerciseId: 'e1', date: D(-1), createdAt: 1, lines: [{ sets: 3, reps: 5, weight: 100 }], weightUnit: 'lb', distanceUnit: 'mi', time: null, distance: null, note: '' }] }, async (p) => {
    const back = async () => { await p.evaluate(() => history.back()); await p.waitForTimeout(700); }, hash = () => p.evaluate(() => location.hash), sheets = () => p.locator('.sheet-root.open').count();
    await go(p, '#stats'); await go(p, '#today'); await openTask(p, 't1'); await back();
    assert(await hash() === '#today' && await sheets() === 0 && await p.locator('.view-today').count(), `14a nothing typed: the form closes, the page stays: ${await hash()}`);
    await openTask(p, 't1'); await p.getByLabel('Title').fill('Buy oat milk'); await back();
    assert(await hash() === '#today' && await title(p) === 'Keep editing?', `14b something typed: it asks: ${await title(p)}`); await shot(p, 'n14');
    await back(); assert(await title(p) === 'Edit task' && await p.getByLabel('Title').inputValue() === 'Buy oat milk', '14c back again: only the question closes');
    await p.keyboard.press('Escape'); await settle(p); await button(p, 'Keep editing').click(); await settle(p); assert(await p.getByLabel('Title').inputValue() === 'Buy oat milk', '14d Keep editing: what was typed is there');
    await p.mouse.click(195, 8); await settle(p); assert(await title(p) === 'Keep editing?', '14e a tap outside asks, too'); await button(p, 'Leave without saving').click(); await settle(p);
    assert(await sheets() === 0 && (await stored(p)).tasks[0].title === 'Buy milk', '14f leaving saves nothing');
    await openTask(p, 't1'); await p.getByLabel('Title').fill('Bread'); await save(p); assert((await stored(p)).tasks[0].title === 'Bread' && await sheets() === 0, '14g Save asks nothing');
    await back(); assert(await hash() === '#stats' && await sheets() === 0, `14h with no form open, back goes back: ${await hash()}`);
    await p.evaluate(() => history.forward()); await p.waitForTimeout(500); assert(await hash() === '#today' && await p.locator('.view-today').count() === 1, '14i and forward');
    await openHabit(p); await p.locator('.sheet-root.open input').first().fill('Read a book'); await back(); assert(await title(p) === 'Keep editing?', '14j a habit'); await button(p, 'Leave without saving').click(); await settle(p);
    await app(p, `const W = await import('./js/workoutForm.js'); const w = T.getState().workouts[0]; W.openWorkoutForm(w);`); await settle(p); await back(); assert(await sheets() === 0, `14k an untouched workout closes: ${await title(p)}`);
    await app(p, `const W = await import('./js/workoutForm.js'); W.openWorkoutForm(T.getState().workouts[0]);`); await settle(p); await p.locator('.sheet-root.open input[inputmode]').first().fill('4'); await settle(p); await back(); assert(await title(p) === 'Keep editing?', `14l a changed one asks: ${await title(p)}`); await button(p, 'Leave without saving').click(); await settle(p);
    await app(p, `F.openTaskForm(null)`); await settle(p); await p.locator('.sheet-root.open input').first().fill('Draft'); await back(); assert(await sheets() === 0 && await hash() === '#today', '14m a new one closes and is kept'); await app(p, `F.openTaskForm(null)`); await settle(p); assert(await p.locator('.sheet-root.open input').first().inputValue() === 'Draft', '14n as a draft');
    await p.evaluate(() => { location.hash = '#stats'; }); await p.waitForTimeout(700); assert(await hash() === '#stats' && await sheets() === 0, '14o a new page still opens over a form'); await back(); assert(await hash() === '#today', '14p and back from it');
    await p.reload(); await p.waitForTimeout(900); await openTask(p, 't1'); await back(); assert(await hash() === '#today' && await sheets() === 0, `14q after a reload, too: ${await hash()}`);
    await guide(p); await openTask(p, 't1'); await p.getByLabel('Title').fill('Oats'); await back(); assert(await title(p) === 'Keep editing?' && await hash() === '#guide', `14r in the Guide: ${await title(p)} ${await hash()}`); await shot(p, 'n14-guide');
  });

  // ===== 15: the words follow the week's start =====
  for (const [ws, words] of [[1, 'Mon–Sun'], [0, 'Sun–Sat']]) await run({}, async (p) => {
    await p.evaluate(async (w) => { const X = await import('./js/dates.js'); X.setWeekStartDay(w); }, ws); await app(p, `F.openTaskForm(null)`); await settle(p); await p.getByLabel('Repeat', { exact: true }).selectOption('perWeek'); await settle(p);
    const t = await p.evaluate(() => [...document.querySelectorAll('.sheet-root.open .recur-extra')].find((x) => !x.hidden && /times a week/.test(x.textContent))?.innerText.replace(/\s+/g, ' ')); assert(t.includes(`times a week (${words})`), `15 week starts on ${ws}: ${t}`); await p.locator('.sheet-root.open .recur-extra.inline').last().scrollIntoViewIfNeeded(); await shot(p, `n15-${ws}`);
  });
  await browser.close(); finish('t175');
})();
