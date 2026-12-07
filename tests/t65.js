// Merged suite (BACKLOG #111): t65 + t73 + t76. Bible reading-plan habit: setup and plan sheet, future-day passages, plan runs. Each part below is the original file, run one after the other in this process.
(async () => {
// ================= from t65.js =================
{ try {
// v1.24.0 (#75): Bible reading-plan habit. Detection, setup, the plan sheet, behind / catch-up, mode, edit/remove, undo,
// migration, import validation and sync records. Phone size, fixed clock (Wed Nov 18 2026). The pure date maths is in tests/bibleLogicCheck.mjs.
const { chromium, assert, habit, base, open, stored, finish, TODAY } = require('./h118.js');
const YEST = '2026-11-17';
const bibleHabit = (o = {}) => habit('hb', 'Bible reading', { emoji: '📖', color: '#8b5cf6', bible: { plan: 'canonical', start: TODAY, mode: 'any' }, ...o });
const seed = (hb = bibleHabit(), extra = {}) => base({ habits: [hb, habit('h2', 'Water')], ...extra });
const tickAll = async (p) => { for (let i = 0; i < 12 && await p.locator('.bible-reading .habit-check:not(.done)').count(); i++) { await p.locator('.bible-reading .habit-check:not(.done)').first().click(); await p.waitForTimeout(450); } };
const row = (p) => p.locator('li.habit-row[data-id="hb"]');
const openPlan = async (p) => { await row(p).locator('.bible-btn').click(); await p.waitForTimeout(450); };
const closeSheet = async (p) => { await p.click('.sheet.bible-plan #bible-done'); await p.waitForTimeout(450); };

await (async () => {
  const browser = await chromium.launch();

  // ===== A. Detection + setup sheet =====
  {
    const { ctx, p } = await open(browser, { data: base() });
    const create = async (name) => {
      await p.evaluate(async () => (await import('./js/forms.js')).openHabitForm());
      await p.waitForTimeout(400);
      await p.fill('.sheet input[placeholder^="e.g. Drink water"]', name);
      await p.click('.sheet .btn.primary:has-text("Create habit")'); await p.waitForTimeout(900);
      // 1.32.0 (#124): the plan is offered the first time the habit is completed, not at creation.
      if (/bible/i.test(name)) {
        assert(await p.locator('.sheet.bible-setup').count() === 0, 'A0 creating ' + name + ' does not open the plan sheet: ' + await p.evaluate(() => [...document.querySelectorAll('.sheet')].map((e) => e.className + '/' + e.textContent.slice(0, 40)).join('|')));
        await p.evaluate(async (n) => { const S = await import('./js/store.js'); const A = await import('./js/actions.js'); const D = await import('./js/dates.js'); A.bumpHabit(S.getState().habits.find((x) => x.name === n).id, D.todayKey(), 1); }, name);
        await p.waitForTimeout(1400);
      }
    };
    await create('Water');
    assert(await p.locator('.sheet.bible-setup').count() === 0, 'A1 a habit that is not about the Bible gets no plan offer');
    await create('Bible reading');
    assert(await p.locator('.sheet.bible-setup').count() === 1 && /Add a reading plan to “Bible reading”\?/.test(await p.textContent('.sheet.bible-setup .sheet-title')), 'A2 “Bible reading” offers a reading plan');
    const plans = await p.$$eval('.bible-plan-row', (r) => r.map((x) => x.dataset.plan));
    assert(plans.join() === 'mcheyne,canonical,days90,chronological', 'A3 four plans offered, M’Cheyne first: ' + plans.join());
    assert(await p.getAttribute('.bible-plan-row[data-plan="mcheyne"]', 'aria-checked') === 'true', 'A4 M’Cheyne is selected by default');
    assert((await p.textContent('.bible-plans')).includes('M’Cheyne') && (await p.textContent('.bible-plans')).includes('Bible in a year') && (await p.textContent('.bible-plans')).includes('Bible in 90 days') && (await p.textContent('.bible-plans')).includes('Chronological'), 'A5 plan names shown');
    assert(await p.inputValue('#bible-start') === TODAY, 'A6 start date defaults to today');
    assert((await p.textContent('.sheet.bible-setup')).includes('Any Bible reading') && (await p.textContent('.sheet.bible-setup')).includes('Day’s readings done'), 'A7 what counts as done: two choices');
    await p.click('#bible-add'); await p.waitForTimeout(500);
    const s1 = await stored(p);
    const hb = s1.habits.find((x) => x.name === 'Bible reading');
    assert(hb && hb.bible && hb.bible.plan === 'mcheyne' && hb.bible.start === TODAY && hb.bible.mode === 'any', 'A8 plan saved on the habit: ' + JSON.stringify(hb?.bible));
    assert(!s1.habits.find((x) => x.name === 'Water').bible, 'A9 other habits untouched');
    // "No thanks" keeps a plain habit
    await create('Read the Bible');
    await p.click('#bible-skip'); await p.waitForTimeout(500);
    assert(!(await stored(p)).habits.find((x) => x.name === 'Read the Bible').bible, 'A10 No thanks keeps a plain habit');
    // Chronological + "Day’s readings done" can be chosen
    await create('Daily Bible');
    await p.click('.bible-plan-row[data-plan="chronological"]'); await p.click('.sheet.bible-setup .segmented button:has-text("Day’s readings done")');
    await p.fill('#bible-start', '2026-11-10'); await p.click('#bible-add'); await p.waitForTimeout(500);
    const d = (await stored(p)).habits.find((x) => x.name === 'Daily Bible').bible;
    assert(d.plan === 'chronological' && d.mode === 'plan' && d.start === '2026-11-10', 'A11 other plan, mode and start date saved: ' + JSON.stringify(d));
    await ctx.close();
  }

  // ===== B. The habit row and the plan sheet (on time, mode "any") =====
  {
    const { ctx, p } = await open(browser, { data: seed() });
    assert(await row(p).locator('.bible-btn').count() === 1 && await row(p).locator('.habit-check').count() === 0, 'B1 a plan button instead of the circle');
    assert((await row(p).textContent()).includes('Bible in a year') && !(await row(p).textContent()).includes('behind'), 'B2 row names the plan; nothing about behind when on time');
    await openPlan(p);
    assert(await p.locator('.sheet.bible-plan').count() === 1, 'B3 the button opens the plan sheet');
    assert((await p.textContent('.bible-meta')).includes('Day 1 of 365') && /Ends Nov 17, 2027/.test(await p.textContent('.bible-meta')), 'B4 shows the day and the end date: ' + await p.textContent('.bible-meta'));
    assert(await p.locator('.bible-reading').count() === 3 && (await p.textContent('.bible-readings')).includes('Genesis 1') && (await p.textContent('.bible-readings')).includes('Genesis 3'), 'B5 the day’s readings, one row per chapter (Genesis 1, 2, 3)');
    assert(await p.locator('.bible-reading .habit-check').count() === 3, 'B6 each row has the same check marker as habits on Today');
    assert(await p.locator('.bible-tag, .sheet.bible-plan .tag').count() === 0, 'B7 no behind tag when on time');
    await p.locator('.bible-reading .habit-check').first().click(); await p.waitForTimeout(400);
    let s = await stored(p);
    assert(s.logs.hb?.[TODAY] === 1 && JSON.stringify(s.bible.hb) === JSON.stringify({ 1: [TODAY, null, null] }), 'B8 ticking a chapter completes the habit (any reading) and records the day: ' + JSON.stringify(s.bible));
    assert(await p.locator('.bible-reading .habit-check.done').count() === 1, 'B9 the marker shows done');
    await p.locator('.bible-reading .habit-check').first().click(); await p.waitForTimeout(400);
    s = await stored(p);
    assert(!s.logs.hb?.[TODAY] && !s.bible.hb, 'B10 tapping again clears the tick and the habit');
    await closeSheet(p);
    // The other ways to "complete" it open the plan instead
    await p.evaluate(async () => (await import('./js/actions.js')).setHabitValue('hb', '2026-11-18', 1)); await p.waitForTimeout(500);
    assert(await p.locator('.sheet.bible-plan').count() === 1 && !(await stored(p)).logs.hb?.[TODAY], 'B11 a plan habit can’t be checked off directly: its plan opens');
    await ctx.close();
  }

  // ===== C. Behind by N, "Show me the next day’s readings", catching up (mode "day’s readings") =====
  {
    const { ctx, p } = await open(browser, { data: seed(bibleHabit({ bible: { plan: 'canonical', start: YEST, mode: 'plan' } })) });
    assert((await row(p).textContent()).includes('1 day behind'), 'C1 row says 1 day behind (missed Nov 17)');
    await openPlan(p);
    assert((await p.textContent('.sheet.bible-plan .tag')).includes('1 day behind'), 'C2 sheet tag: 1 day behind');
    assert((await p.textContent('.bible-meta')).includes('Day 1 of 365') && /Ends Nov 17, 2027 \(was Nov 16\)/.test(await p.textContent('.bible-meta')), 'C3 the end date moved out one day, with the old date: ' + await p.textContent('.bible-meta'));
    assert((await p.textContent('.bible-reading')).includes('Genesis 1'), 'C4 the missed day’s readings are still the ones shown');
    assert(/catch up/.test(await p.textContent('.bible-note')), 'C5 note about catching up');
    await tickAll(p);
    let s = await stored(p);
    assert(s.logs.hb?.[TODAY] === 1 && !s.logs.hb?.[YEST], 'C6 reading the missed day’s passages completes today; the missed day stays missed');
    assert((await p.textContent('.sheet.bible-plan .tag')).includes('1 day behind') && (await p.textContent('.bible-meta')).includes('Day 1 of 365') && await p.locator('.bible-reading .habit-check.done').count() === 3, 'C7 still 1 day behind; the day just read stays in view, ticked');
    assert(await p.locator('#bible-today').count() === 0 && await p.locator('#bible-tomorrow').count() === 1, 'C8 the “Show me the next day’s readings” button is offered');
    await p.click('#bible-tomorrow'); await p.waitForTimeout(300);
    assert((await p.textContent('.bible-meta')).includes('Day 2 of 365') && await p.locator('#bible-today').count() === 1 && /ahead/.test(await p.textContent('.sheet.bible-plan .bible-sheet .sec')), 'C9 it shows the next day (read ahead), with a way back');
    await p.click('#bible-today'); await p.waitForTimeout(300);
    assert((await p.textContent('.bible-meta')).includes('Day 1 of 365'), 'C10 back to the day in view');
    await p.click('#bible-tomorrow'); await p.waitForTimeout(300);
    await tickAll(p);
    s = await stored(p);
    assert(await p.locator('.sheet.bible-plan .tag').count() === 0 && /Ends Nov 16, 2027/.test(await p.textContent('.bible-meta')), 'C11 reading both days catches the plan up: no tag, end date back: ' + await p.textContent('.bible-meta'));
    assert(!s.logs.hb?.[YEST] && s.logs.hb?.[TODAY] === 1 && Object.keys(s.bible.hb).join() === '1,2', 'C12 the missed day is still missed; both plan days are recorded');
    await p.click('#bible-tomorrow'); await p.waitForTimeout(300);
    assert((await p.textContent('.bible-meta')).includes('Day 3 of 365'), 'C12b one more day ahead');
    await tickAll(p);
    assert((await p.textContent('.sheet.bible-plan .tag')).includes('1 day ahead') && /Ends Nov 15, 2027/.test(await p.textContent('.bible-meta')), 'C13 reading a whole next day moves the end date left one day: ' + await p.textContent('.bible-meta'));
    await closeSheet(p);
    assert((await row(p).textContent()).includes('Bible in a year') && await row(p).locator('.bible-btn.done').count() === 1, 'C14 the row shows the done state');
    await ctx.close();
  }

  // ===== D. Partial days and the two modes (Chronological has days with several readings) =====
  for (const mode of ['plan', 'any']) {
    const prog = { 1: [YEST], 2: [YEST], 3: [YEST] };
    const { ctx, p } = await open(browser, { data: seed(bibleHabit({ bible: { plan: 'chronological', start: '2026-11-15', mode } }), { bible: { hb: prog }, logs: { hb: { [YEST]: 1 } } }) });
    await openPlan(p);
    assert((await p.textContent('.bible-meta')).includes('Day 4 of 365') && await p.locator('.bible-reading').count() === 3, `D1 (${mode}) day 4 has three rows (Gen 10, Gen 11, Job 1)`);
    await p.locator('.bible-reading .habit-check').first().click(); await p.waitForTimeout(450);
    const doneAfterOne = !!(await stored(p)).logs.hb?.[TODAY];
    assert(doneAfterOne === (mode === 'any'), `D2 (${mode}) after one passage the habit is ${mode === 'any' ? 'done' : 'not done'}`);
    assert(await p.locator('.sheet.bible-plan .tag').count() === 0, `D3 (${mode}) a partial day does not change the end date`);
    await p.locator('.bible-reading .habit-check').nth(1).click(); await p.waitForTimeout(450);
    await p.locator('.bible-reading .habit-check').nth(2).click(); await p.waitForTimeout(450);
    assert((await stored(p)).logs.hb?.[TODAY] === 1, `D4 (${mode}) all rows: done`);
    // Un-tick one: back to the partial state for the mode
    await p.locator('.bible-reading .habit-check').first().click(); await p.waitForTimeout(450);
    assert(!!(await stored(p)).logs.hb?.[TODAY] === (mode === 'any'), `D5 (${mode}) un-ticking returns the habit to ${mode === 'any' ? 'done (one still ticked)' : 'not done'}`);
    assert((await stored(p)).logs.hb?.[YEST] === 1, `D6 (${mode}) other days' logs are not touched`);
    await ctx.close();
  }

  // ===== E. Plan settings, edit form (remove the plan), undo of delete =====
  {
    const { ctx, p } = await open(browser, { data: seed(bibleHabit(), { bible: { hb: { 1: [TODAY] } }, logs: { hb: { [TODAY]: 1 } } }), expandMc: true });
    await openPlan(p);
    await p.click('#bible-settings'); await p.waitForTimeout(450);
    assert(await p.locator('.sheet.bible-setup .sheet-title:has-text("Reading plan")').count() === 1 && await p.getAttribute('.bible-plan-row[data-plan="canonical"]', 'aria-checked') === 'true', 'E1 plan settings open with the current plan');
    await p.click('.bible-plan-row[data-plan="chronological"]'); await p.click('#bible-add'); await p.waitForTimeout(500);
    const b = (await stored(p)).habits.find((x) => x.id === 'hb').bible;
    assert(b.plan === 'chronological', 'E2 plan changed in the settings');
    await closeSheet(p);
    // Edit form: remove the plan
    await p.evaluate(async () => { const S = await import('./js/store.js'); (await import('./js/forms.js')).openHabitForm(S.getState().habits.find((x) => x.id === 'hb')); });
    await p.waitForTimeout(500);
    assert(await p.locator('#bible-form-settings').count() === 1, 'E3 the habit form has a Reading plan row');
    await p.click('#bible-form-remove'); await p.click('.sheet .btn.primary:has-text("Save")'); await p.waitForTimeout(600);
    const s = await stored(p);
    assert(!s.habits.find((x) => x.id === 'hb').bible && !s.bible.hb && s.bibleRuns.hb?.r0 && await row(p).locator('.habit-check').count() === 1, 'E4 plan removed: a plain habit again; the ticks are kept with the ended run (1.27.0, #101)');
    await ctx.close();
  }
  {
    const { ctx, p } = await open(browser, { data: seed(bibleHabit(), { bible: { hb: { 1: [TODAY] } }, logs: { hb: { [TODAY]: 1 } } }) });
    await p.evaluate(async () => (await import('./js/actions.js')).deleteHabit('hb')); await p.waitForTimeout(400);
    assert(!(await stored(p)).bible.hb, 'F1 deleting the habit removes its progress');
    await p.click('#toasts .toast-action'); await p.waitForTimeout(400);
    const s = await stored(p);
    assert(s.habits.some((x) => x.id === 'hb' && x.bible) && JSON.stringify(s.bible.hb) === JSON.stringify({ 1: [TODAY, TODAY, TODAY] }), 'F2 Undo brings back the habit with its plan and progress');
    await ctx.close();
  }

  // ===== G. Migration, import validation, sync records =====
  {
    const { ctx, p } = await open(browser, { data: seed() });
    const r = await p.evaluate(async (TODAY) => {
      const S = await import('./js/store.js');
      const sync = await import('./js/sync.js');
      const old = S.validateImport({ version: 10, settings: { onboarded: true }, tasks: [], habits: [{ id: 'a', name: 'Old' }], journal: { '2026-11-10': { mood: 4, note: 'kept' }, '2026-11-11': { mood: 3, note: '' } } });
      const good = { id: 'b', name: 'Bible', bible: { plan: 'chronological', start: '2026-12-01', mode: 'plan' } };
      const bad1 = { id: 'c', name: 'Bad plan', bible: { plan: 'nosuchplan', start: '2026-12-01', mode: 'any' } };
      const bad2 = { id: 'd', name: 'Bad date', bible: { plan: 'canonical', start: '2026-13-45', mode: 'any' } };
      const bad3 = { id: 'e', name: 'Odd mode', bible: { plan: 'canonical', start: '2026-12-01', mode: 'zzz' } };
      const imp = S.validateImport({ version: 11, settings: { onboarded: true }, tasks: [], habits: [good, bad1, bad2, bad3, { id: 'f', name: 'No plan' }],
        bible: { b: { 1: [TODAY], 2: ['nope', null], 400: [TODAY], x: [TODAY], 3: 'str' }, c: { 1: [TODAY] }, zz: { 1: [TODAY] } },
        sleep: { '2026-11-10': { rating: 4, asleep: '22:45', woke: '06:20', wakeups: 2 }, '2026-11-11': { rating: 9, asleep: '25:00' }, 'bad': { rating: 3 }, '2026-11-12': {} } });
      const d = imp.data;
      const flat = sync.flatten('p', { name: 'x', avatar: null }, d);
      const keys = [...flat.keys()].filter((k) => /\/(btick|sleep)\//.test(k));
      const pk = ['p/bible/b/1', 'p/bible/b/366', 'p/bible/b/x', 'p/sleep/2026-11-10', 'p/sleep/nope'].map((k) => sync.parseKey(k));
      const ok = sync.validateValue(pk[0], [TODAY, null], 11), badv = sync.validateValue(pk[0], ['x'], 11);
      const sl = sync.validateValue(pk[3], { rating: 5, asleep: '23:00' }, 11), slBad = sync.validateValue(pk[3], { rating: 8 }, 11);
      return {
        oldV: old.data.version, oldSleep: old.data.sleep, oldBible: old.data.bible, journal: old.data.journal,
        habits: Object.fromEntries(d.habits.map((x) => [x.id, x.bible || null])), bible: d.bible, runs: d.bibleRuns, sleep: d.sleep, keys, pk: pk.map((x) => x && x.kind + ':' + (x.day || x.date || '')), ok, badv, sl, slBad,
        exported: Object.keys(S.exportPayload().profiles[0].data),
      };
    }, TODAY);
    assert(r.oldV === 18 && JSON.stringify(r.oldSleep) === '{}' && JSON.stringify(r.oldBible) === '{}', 'G1 older (v10) data gets empty sleep and bible: ' + r.oldV);
    assert(r.journal['2026-11-10'].note === 'kept' && r.journal['2026-11-10'].mood === undefined && !r.journal['2026-11-11'], 'G2 old journal entries load (note kept, mood dropped; a mood-only entry has nothing left)');
    assert(r.habits.b.plan === 'chronological' && r.habits.b.mode === 'plan' && !r.habits.c && !r.habits.d && r.habits.e.mode === 'any' && !r.habits.f, 'G3 import keeps a valid plan; an unknown plan or bad date makes a plain habit; a bad mode becomes “any”: ' + JSON.stringify(r.habits));
    assert(JSON.stringify(r.bible) === JSON.stringify({ b: { 1: [TODAY, TODAY, TODAY] } }) && JSON.stringify(r.runs) === JSON.stringify({ c: { r0: { 1: { legacy: [TODAY] } } } }), 'G4 progress validated (bad days, bad values, unknown habits dropped; kept for a habit whose plan was invalid): ' + JSON.stringify(r.bible));
    assert(JSON.stringify(r.sleep) === JSON.stringify({ '2026-11-10': { rating: 4, asleep: '22:45', woke: '06:20', wakeups: 2 } }), 'G5 sleep entries validated: ' + JSON.stringify(r.sleep));
    assert(r.keys.includes('p/btick/b/r0/1') && r.keys.includes('p/sleep/2026-11-10'), 'G6 sync carries Bible progress and sleep records: ' + r.keys.join());
    assert(r.pk.join() === 'bible:1,null,null,sleep:2026-11-10,null' || r.pk.join() === 'bible:1,,,sleep:2026-11-10,', 'G7 record keys parse (bad day / date refused): ' + r.pk.join());
    assert(r.ok.ok && !r.badv.ok && r.sl.ok && !r.slBad.ok, 'G8 remote Bible/sleep values are validated');
    assert(r.exported.includes('bible') && r.exported.includes('sleep'), 'G9 export includes the new data');
    await ctx.close();
  }

  // ===== H. QA fixes: plan habits are check-off, workout link survives sync, mood-only records, ticks kept =====
  {
    const { ctx, p } = await open(browser, { data: seed(habit('hc', 'Bible count', { goal: { type: 'count', target: 3, unit: 'ch' }, target: '09:00', targets: ['09:00', '10:00', '11:00'] }), { settings: { onboarded: true, theme: 'light', weekStart: 1, timeFormat: '12', notifications: false, workoutHabit: { habitId: 'hc', types: ['cardio'] } } }), expandMc: true });
    const r = await p.evaluate(async (TODAY) => {
      const A = await import('./js/actions.js'); const S = await import('./js/store.js'); const L = await import('./js/logic.js'); const B = await import('./js/bibleLogic.js'); const Y = await import('./js/sync.js');
      A.saveBibleSettings('hc', { plan: 'canonical', start: TODAY, mode: 'any' });
      A.toggleBibleReading('hc', 1, 0, TODAY);
      const st = S.getState(); const hb = st.habits.find((x) => x.id === 'hc');
      const wl = String(st.settings.workoutHabit.filter((l) => l.habitId).length);
      // ticks kept when a plan day's stored array is longer than the plan's readings (switching plans back and forth)
      const kept = B.toggleReading({ 1: [TODAY, null, TODAY] }, 'canonical', 1, 0, TODAY);
      const early = B.planStatus({ plan: 'canonical', start: '2026-12-01', mode: 'any' }, {}, TODAY);
      const early1 = B.planStatus({ plan: 'canonical', start: '2026-12-01', mode: 'any' }, [0, 1, 2].reduce((q, i) => B.toggleReading(q, 'canonical', 1, i, TODAY), {}), TODAY);
      // sync: the workout link survives validation and normalize; a mood-only journal record becomes a tombstone
      const wh = Y.validateValue({ pid: 'p', kind: 'set', id: 'workoutHabit' }, { habitIds: ['hc', 'h2', 'bad id!'], filter: 'zzz' }, 11);
      const legacy = Y.validateValue({ pid: 'p', kind: 'set', id: 'workoutHabit' }, { habitId: 'h2', filter: 'cardio' }, 10);
      const mood = Y.validateValue({ pid: 'p', kind: 'journal', date: '2026-11-10' }, { mood: 4, note: '' }, 10);
      const moodNote = Y.validateValue({ pid: 'p', kind: 'journal', date: '2026-11-10' }, { mood: 4, note: 'hi' }, 10);
      const after = S.normalize({ version: 11, settings: { workoutHabit: wh.v }, habits: [{ id: 'h2', name: 'Water' }, { id: 'h3', name: 'Move' }], tasks: [] }).settings.workoutHabit;
      return { goal: hb.goal.type, targets: hb.targets, done: L.habitVal(st, hb, TODAY) >= L.habitTarget(hb), nogoal: L.isNoGoal({ ...hb, goal: { type: 'none' } }), wl, kept: kept[1], early: early.delta, early1: early1.delta, wh: wh.v, legacy: legacy.v, mood, moodNote: !!moodNote.v, after };
    }, TODAY);
    assert(r.goal === 'check' && r.targets === undefined && r.done && !r.nogoal, 'H1 a plan habit is always check-off (a count habit becomes one) and counts as done: ' + JSON.stringify([r.goal, r.targets, r.done, r.nogoal]));
    assert(r.wl === '0', 'H2 attaching a plan unlinks it from the workout link: ' + r.wl);
    assert(JSON.stringify(r.kept) === JSON.stringify([null, null, TODAY]), 'H3 un-ticking keeps the tail of a longer stored array: ' + JSON.stringify(r.kept));
    assert(r.early === 0 && r.early1 === -1, 'H4 before the start date: nothing behind; reading ahead is 1 ahead at once: ' + r.early + '/' + r.early1);
    assert(JSON.stringify(r.wh) === '{"habitIds":["hc","h2"],"types":["strength","bodyweight","cardio"]}' && JSON.stringify(r.legacy) === '[{"habitId":"h2","types":["cardio"]}]', 'H5 a remote workoutHabit record keeps its habit id and types (shape check only): ' + JSON.stringify(r.wh));
    assert(r.after[0].habitId === 'h2', 'H6 normalize() skips ids of habits that do not exist and keeps the first usable one: ' + JSON.stringify(r.after));
    assert(r.mood.ok && r.mood.v === null && r.moodNote, 'H7 a mood-only journal record from an older app is a tombstone (sync settles); one with a note is kept');
    await p.evaluate(async () => { const F = await import('./js/forms.js'); const S = await import('./js/store.js'); F.openHabitForm(S.getState().habits.find((x) => x.id === 'hc')); });
    await p.waitForTimeout(500);
    assert(await p.locator('.sheet .field[aria-label="Goal"]').isHidden(), 'H8 the habit form hides Goal while a plan is attached');
    await ctx.close();
  }

  // ===== I. Bible in 90 days: chosen in the setup sheet; a finished 90-day plan =====
  {
    const { ctx, p } = await open(browser, { data: base() });
    await p.evaluate(async () => (await import('./js/forms.js')).openHabitForm());
    await p.waitForTimeout(400);
    await p.fill('.sheet input[placeholder^="e.g. Drink water"]', 'Bible in ninety');
    await p.click('.sheet .btn.primary:has-text("Create habit")'); await p.waitForTimeout(900);
    await p.evaluate(async () => { const S = await import('./js/store.js'); const A = await import('./js/actions.js'); const D = await import('./js/dates.js'); A.bumpHabit(S.getState().habits[0].id, D.todayKey(), 1); }); await p.waitForTimeout(1400); // the plan is offered at the first check-off (1.32.0)
    await p.click('.bible-plan-row[data-plan="days90"]'); await p.click('#bible-add'); await p.waitForTimeout(500);
    const hb90 = (await stored(p)).habits.find((x) => x.name === 'Bible in ninety');
    assert(hb90?.bible?.plan === 'days90', 'I1 Bible in 90 days can be chosen and is saved: ' + JSON.stringify(hb90?.bible));
    await ctx.close();
  }
  {
    const prog = {}; for (let n = 1; n <= 90; n++) prog[n] = new Array(20).fill(YEST); // a day has at most 18 chapter rows; extra entries are ignored
    prog[200] = [YEST]; // a tick from a longer plan: kept, not shown
    const { ctx, p } = await open(browser, { data: seed(bibleHabit({ bible: { plan: 'days90', start: '2026-09-01', mode: 'plan' } }), { bible: { hb: prog }, logs: { hb: { [YEST]: 1 } } }) });
    // 1.27.0 (#101): finished yesterday, so today the habit is a plain check-off habit; the plan sheet still shows the finish day.
    assert(await row(p).locator('.bible-btn').count() === 0 && await row(p).locator('.habit-check').count() === 1, 'I1b the day after finishing: a plain circle');
    await p.evaluate(async (k) => (await import('./js/biblePlan.js')).openBiblePlan('hb', k), YEST); await p.waitForTimeout(450);
    const meta = await p.textContent('.bible-meta');
    assert(meta.includes('Bible in 90 days') && meta.includes('All 90 days read') && meta.includes('Plan complete'), 'I2 a finished 90-day plan shows as finished: ' + meta);
    assert(await p.locator('#bible-tomorrow').count() === 0 && await p.locator('.sheet.bible-plan .tag.warn').count() === 0 && !/91/.test(meta), 'I3 no day 91, no “Show me the next day’s readings”, nothing behind');
    assert(!!(await stored(p)).bible.hb[200], 'I4 a tick beyond the plan’s length is kept');
    await ctx.close();
  }

  await browser.close();
  finish('t65');
})();
} catch (e) { console.log('FAIL: t65 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
// ================= from t73.js =================
{ try {
// v1.25.3: tapping a passage in the Bible plan sheet on a future day jumps to today and ticks that passage there
// (habits can't be completed in the future); and (merged from t74, v1.25.4) a Bible plan that starts in the future. Phone size, fixed clock (Wed Nov 18 2026).
const { chromium, assert, habit, base, open, stored, go, finish, TODAY } = require('./h118.js');
const TOM = '2026-11-19';
const bibleHabit = () => habit('hb', 'Bible reading', { emoji: '📖', color: '#8b5cf6', bible: { plan: 'canonical', start: TODAY, mode: 'any' } });
const seed = () => base({ habits: [bibleHabit(), habit('h2', 'Water')] });

await (async () => {
  const browser = await chromium.launch();
  {
    const { ctx, p } = await open(browser, { data: seed() });
    await p.evaluate(async () => (await import('./js/ctx.js')).ctx.setDate('2026-11-19')); await p.waitForTimeout(400);
    await p.locator('li.habit-row[data-id="hb"] .bible-btn').click(); await p.waitForTimeout(450);
    const btn = p.locator('.sheet.bible-plan .bible-reading[data-idx="1"] .habit-check');
    assert(!(await btn.isDisabled()), 'A1 the passage circle can be tapped on a future day');
    assert(/read today/.test(await btn.getAttribute('aria-label')), 'A2 its label says it is read today');
    await btn.click(); await p.waitForTimeout(700);
    const date = await p.evaluate(async () => (await import('./js/ctx.js')).ctx.ui.date);
    assert(date === TODAY, 'A3 the Today tab jumped to today: ' + date);
    assert(await p.locator('.sheet.bible-plan').count() === 1, 'A4 the plan sheet is open again (one sheet)');
    assert(await p.getAttribute('.sheet.bible-plan .bible-reading[data-idx="1"] .habit-check', 'aria-pressed') === 'true', 'A5 the tapped passage is ticked');
    assert(await p.getAttribute('.sheet.bible-plan .bible-reading[data-idx="0"] .habit-check', 'aria-pressed') === 'false', 'A6 other passages untouched');
    const s = await stored(p);
    assert(JSON.stringify(s.bible.hb) === JSON.stringify({ 1: [null, TODAY] }) || (s.bible.hb[1] && s.bible.hb[1][1] === TODAY && !s.bible.hb[1][0]), 'A7 stored as read today: ' + JSON.stringify(s.bible.hb));
    assert(s.logs.hb && s.logs.hb[TODAY] >= 1 && !(s.logs.hb[TOM]), 'A8 the habit counts today (any reading), not tomorrow: ' + JSON.stringify(s.logs.hb));
    // An already-read passage stays read (no untick) when tapped on a future day.
    await p.click('.sheet.bible-plan #bible-done'); await p.waitForTimeout(450);
    await p.evaluate(async () => (await import('./js/ctx.js')).ctx.setDate('2026-11-19')); await p.waitForTimeout(400);
    await p.locator('li.habit-row[data-id="hb"] .bible-btn').click(); await p.waitForTimeout(450);
    await p.click('.sheet.bible-plan .bible-reading[data-idx="1"] .habit-check'); await p.waitForTimeout(700);
    assert(await p.getAttribute('.sheet.bible-plan .bible-reading[data-idx="1"] .habit-check', 'aria-pressed') === 'true', 'A9 tapping a read passage on a future day keeps it read');
    await ctx.close();
  }
  {
    // Opened on a future day from another tab: goes to the Today tab first, then opens the sheet.
    const { ctx, p } = await open(browser, { data: seed() });
    await go(p, '#habits');
    await p.evaluate(async () => (await import('./js/biblePlan.js')).openBiblePlan('hb', '2026-11-19')); await p.waitForTimeout(450);
    await p.click('.sheet.bible-plan .bible-reading[data-idx="0"] .habit-check'); await p.waitForTimeout(900);
    assert(['#today', '', '#'].includes(await p.evaluate(() => location.hash)), 'B1 on the Today tab: ' + await p.evaluate(() => location.hash));
    assert(await p.locator('.sheet.bible-plan').count() === 1 && await p.getAttribute('.sheet.bible-plan .bible-reading[data-idx="0"] .habit-check', 'aria-pressed') === 'true', 'B2 plan sheet open with the passage ticked');
    await ctx.close();
  }
  // ===== a Bible plan that starts in the future (was t74, v1.25.4): plain check-off until the start date, the plan button after; setup sheet order =====
  {
  const START = '2026-11-20';
  const seed = () => base({ habits: [habit('hb', 'Bible reading', { emoji: '📖', color: '#8b5cf6', bible: { plan: 'canonical', start: START, mode: 'any' } }), habit('h2', 'Water')] });
  const row = (p) => p.locator('li.habit-row[data-id="hb"]');
  const setDate = (p, k) => p.evaluate(async (d) => (await import('./js/ctx.js')).ctx.setDate(d), k).then(() => p.waitForTimeout(400));
  {
    const { ctx, p } = await open(browser, { data: seed(), expandMc: true });
    assert(await row(p).locator('.bible-btn').count() === 0 && await row(p).locator('.habit-check').count() === 1, 'C1 before the start date: a plain circle, no plan button');
    assert(!/Bible in a year|behind/.test(await row(p).textContent()), 'C2 no plan line under the name before the start');
    await row(p).locator('.habit-check').click(); await p.waitForTimeout(600);
    assert(await p.locator('.sheet.bible-plan').count() === 0, 'C3 tapping the circle opens no plan sheet');
    let s = await stored(p);
    assert(s.logs.hb?.[TODAY] === 1 && !s.bible.hb, 'C4 it is checked off like a normal habit (no plan ticks): ' + JSON.stringify(s.logs.hb));
    await row(p).locator('.habit-check').click(); await p.waitForTimeout(600);
    assert(!(await stored(p)).logs.hb?.[TODAY], 'C5 and unchecked again');
    await row(p).locator('.habit-check').click(); await p.waitForTimeout(600);
    await setDate(p, START);
    assert(await row(p).locator('.bible-btn').count() === 1, 'C6 from the start date: the plan button');
    await setDate(p, '2026-11-21');
    await row(p).locator('.bible-btn').click(); await p.waitForTimeout(450);
    await p.click('.sheet.bible-plan .bible-reading[data-idx="0"] .habit-check'); await p.waitForTimeout(700);
    assert((await p.textContent('#toasts')).includes('Your reading plan starts Nov 20'), 'C7 a future-day passage tap before the plan starts says when it starts');
    s = await stored(p);
    assert(!s.bible.hb && s.logs.hb[TODAY] === 1, 'C8 nothing ticked; today’s plain check is kept');
    await ctx.close();
  }
  {
    // Setup sheet order
    const { ctx, p } = await open(browser, { data: base() });
    await p.evaluate(async () => (await import('./js/biblePlan.js')).openBibleSetup({ name: 'Bible', onSave: () => {} })); await p.waitForTimeout(400);
    const order = await p.$$eval('.sheet.bible-setup .form > *', (els) => els.map((e) => e.matches('.bible-plans') ? 'plans' : e.querySelector('#bible-start') ? 'start' : e.querySelector('.segmented') ? 'mode' : 'other'));
    assert(order.filter((x) => x !== 'other').join() === 'mode,start,plans', 'D1 counts-as-done first, then start date, then the plans: ' + order.join());
    await ctx.close();
  }
  }
  await browser.close();
  finish('t73');
})();
} catch (e) { console.log('FAIL: t73 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
// ================= from t76.js =================
{ try {
// v1.27.0 (#101): Bible plan runs. Finish → Start a new plan; a plain habit from the day after finishing; End this plan (confirm, Undo,
// history kept, setup offered); Remove plan in the form; pick up vs start over (start-date shift); a finished run of the same plan starts
// fresh; old days' logs never change; Past plans; migration from schema 12; import validation; sync records (+ a Miniflare round trip).
// Phone size, fixed clock (Wed Nov 18 2026).
const { chromium, assert, habit, base, open, stored, go, finish, TODAY } = require('./h118.js');
const fs = require('fs');
const SERVER_DIR = require('path').resolve(__dirname, '..') + '/server';

const bib = (bible, o = {}) => habit('hb', 'Bible reading', { emoji: '📖', color: '#8b5cf6', bible, ...o });
const row = (p) => p.locator('li.habit-row[data-id="hb"]');
const setDate = (p, k) => p.evaluate(async (d) => (await import('./js/ctx.js')).ctx.setDate(d), k).then(() => p.waitForTimeout(400));
const A = (p, src, arg) => p.evaluate(async ([s0, a]) => { const m = await import('./js/actions.js'); const P = await import('./js/biblePlan.js'); const L = await import('./js/bibleLogic.js'); const S = await import('./js/store.js'); return new Function('A', 'P', 'L', 'S', 'arg', 'return (async () => {' + s0 + '})()')(m, P, L, S, a); }, [src, arg]);
/** Seed ticks in the page: plan days from..to complete, day n read on date(n). Stored at schema 12 (before runs), then reloaded. */
async function seedTicks(p, { plan, from, to, date, extra = {} }) {
  await p.evaluate(async ([plan, from, to, dateSrc, extra]) => {
    const L = await import('./js/bibleLogic.js'); const D = await import('./js/dates.js');
    const dateOf = new Function('n', 'D', 'return ' + dateSrc);
    const prog = {};
    for (let n = from; n <= to; n++) prog[n] = L.readingsOf(plan, n).map(() => dateOf(n, D));
    const raw = JSON.parse(localStorage.getItem('dailyTracker:data:p'));
    raw.version = 12; raw.bible = { hb: prog };
    raw.logs = { hb: Object.fromEntries([...new Set(Object.values(prog).map((x) => x[0]))].map((d) => [d, 1])) };
    for (const h of raw.habits) delete h.bible?.run; // as stored by 1.25 (no run ids)
    Object.assign(raw, extra);
    localStorage.setItem('dailyTracker:data:p', JSON.stringify(raw));
  }, [plan, from, to, date, extra]);
  await p.reload(); await p.waitForTimeout(700);
}
const clickText = (p, t) => p.locator(`.sheet button:has-text("${t}")`).last().click().then(() => p.waitForTimeout(500));

await (async () => {
  const browser = await chromium.launch();

  // ===== A. Finished plan → Start a new plan; plain habit from the day after; a finished run of the same plan starts fresh =====
  {
    const { ctx, p } = await open(browser, { data: base({ habits: [bib({ plan: 'days90', start: '2026-08-21', mode: 'any' }), habit('h2', 'Water')] }), expandMc: true });
    await seedTicks(p, { plan: 'days90', from: 1, to: 89, date: "D.addDays('2026-08-21', n - 1)" });
    let s = await stored(p);
    assert(s.version === 18 && s.habits[0].bible.run === 'r0' && Object.keys(s.bible.hb).length === 89, 'A1 schema 12 data migrates: the plan becomes run r0 with its ticks: ' + s.version + JSON.stringify(s.habits[0].bible));
    const logs0 = JSON.stringify(s.logs.hb);
    await row(p).locator('.bible-btn').click(); await p.waitForTimeout(450);
    const n = await p.locator('.sheet.bible-plan .bible-reading').count();
    for (let i = 0; i < n; i++) { await p.click(`.sheet.bible-plan .bible-reading[data-idx="${i}"] .habit-check`); await p.waitForTimeout(150); }
    await p.waitForTimeout(400);
    assert(await p.locator('#bible-new').count() === 1 && (await p.textContent('.sheet.bible-plan')).includes('Plan complete'), 'A2 the finished plan offers Start a new plan');
    s = await stored(p);
    assert(s.logs.hb[TODAY] === 1, 'A3 the finish day is logged');
    await p.click('#bible-done'); await p.waitForTimeout(400);
    assert(await row(p).locator('.bible-btn').count() === 1, 'A4 the finish day still shows the plan');
    await setDate(p, '2026-11-19');
    assert(await row(p).locator('.bible-btn').count() === 0 && await row(p).locator('.habit-check').count() === 1, 'A5 from the day after finishing: a plain check-off habit');
    await setDate(p, TODAY);
    await row(p).locator('.bible-btn').click(); await p.waitForTimeout(450);
    await p.click('#bible-new'); await p.waitForTimeout(500);
    assert(await p.locator('.sheet.bible-setup').count() === 1, 'A6 Start a new plan opens the setup sheet');
    await p.click('.bible-plan-row[data-plan="canonical"]'); await p.click('#bible-add'); await p.waitForTimeout(600);
    s = await stored(p);
    const hb = s.habits[0];
    assert(hb.bible.plan === 'canonical' && hb.bible.run !== 'r0' && !s.bible.hb, 'A7 a new run starts with no ticks: ' + JSON.stringify([hb.bible, s.bible.hb]));
    assert(hb.bibleHistory?.length === 1 && hb.bibleHistory[0].run === 'r0' && hb.bibleHistory[0].finished === true && hb.bibleHistory[0].end === TODAY && Object.keys(s.bibleRuns.hb.r0).length === 90, 'A8 the finished run is kept with its ticks: ' + JSON.stringify(hb.bibleHistory));
    assert(JSON.stringify({ ...s.logs.hb }) === JSON.stringify({ ...JSON.parse(logs0), [TODAY]: 1 }), 'A9 no logged day changed');
    assert(await row(p).locator('.bible-btn').count() === 1, 'A10 the new plan shows its plan button today');
    await p.click('#toasts .toast-action'); await p.waitForTimeout(500);
    s = await stored(p);
    assert(s.habits[0].bible.run === 'r0' && s.habits[0].bible.plan === 'days90' && !s.habits[0].bibleHistory && Object.keys(s.bible.hb).length === 90 && !s.bibleRuns.hb, 'A11 Undo brings the finished run back: ' + JSON.stringify(s.habits[0].bible));
    // Same plan again after finishing: no question, a fresh run.
    await A(p, "P.beginBiblePlan('hb', { plan: 'days90', start: '2026-11-18', mode: 'any' });"); await p.waitForTimeout(500);
    s = await stored(p);
    assert(await p.locator('.sheet.dialog').count() === 0 && s.habits[0].bible.plan === 'days90' && s.habits[0].bible.run !== 'r0' && !s.bible.hb && s.bibleRuns.hb.r0, 'A12 a finished run of the same plan is never picked up (fresh run, no question)');
    await ctx.close();
  }

  // ===== B. End this plan (confirm, setup offered, history kept), Past plans, Undo; old days stay as logged =====
  {
    const { ctx, p } = await open(browser, { data: base({ habits: [bib({ plan: 'canonical', start: '2026-11-10', mode: 'plan' }), habit('h2', 'Water')] }), expandMc: true });
    // Days 1–4 read on Nov 10–13, day 5 read today.
    await seedTicks(p, { plan: 'canonical', from: 1, to: 5, date: "n === 5 ? '2026-11-18' : D.addDays('2026-11-10', n - 1)" });
    await p.evaluate(() => { const raw = JSON.parse(localStorage.getItem('dailyTracker:data:p')); raw.habits[0].doneAt = { '2026-11-10': 1, '2026-11-18': 2 }; localStorage.setItem('dailyTracker:data:p', JSON.stringify(raw)); });
    await p.reload(); await p.waitForTimeout(700);
    const before = await stored(p);
    await row(p).locator('.bible-btn').click(); await p.waitForTimeout(450);
    await p.click('#bible-settings'); await p.waitForTimeout(450);
    assert(await p.locator('#bible-end').count() === 1 && await p.locator('.bible-past-row').count() === 0, 'B1 Plan settings of a running plan offers End this plan (no past plans yet)');
    await p.click('#bible-end'); await p.waitForTimeout(450);
    assert((await p.textContent('.sheet.dialog')).includes('End this plan?'), 'B2 ending asks first');
    await clickText(p, 'End plan'); await p.waitForTimeout(500);
    let s = await stored(p);
    assert(!s.habits[0].bible && s.habits[0].bibleHistory[0].run === 'r0' && s.habits[0].bibleHistory[0].finished === false && Object.keys(s.bibleRuns.hb.r0).length === 5 && !s.bible.hb, 'B3 the plan ends: the habit has no plan, the run and its ticks are kept: ' + JSON.stringify(s.habits[0].bibleHistory));
    assert(JSON.stringify(s.logs.hb) === JSON.stringify(before.logs.hb) && JSON.stringify(s.habits[0].doneAt) === JSON.stringify(before.habits[0].doneAt), 'B4 logs and completion times unchanged');
    assert(await p.locator('.sheet.bible-setup').count() === 1 && (await p.textContent('.sheet.bible-setup .sheet-title')).includes('Add a reading plan'), 'B5 the setup sheet is offered for a new plan');
    const past = await p.textContent('.sheet.bible-setup .bible-past');
    assert(past.includes('Bible in a year') && past.includes('Nov 10, 2026 – Nov 18, 2026') && past.includes('Ended at day 6 of 365'), 'B6 Past plans: plan, start – end, where it ended: ' + past);
    await p.click('#bible-skip'); await p.waitForTimeout(400);
    assert(await row(p).locator('.habit-check').count() === 1 && await row(p).locator('.bible-btn').count() === 0, 'B7 No thanks leaves a plain check-off habit');
    assert(await p.locator('#toasts .toast-action').count() === 1, 'B8 the end toast offers Undo');
    await p.click('#toasts .toast-action'); await p.waitForTimeout(500);
    s = await stored(p);
    assert(s.habits[0].bible?.run === 'r0' && !s.habits[0].bibleHistory && Object.keys(s.bible.hb).length === 5 && !s.bibleRuns.hb && JSON.stringify(s.logs.hb) === JSON.stringify(before.logs.hb), 'B9 Undo brings the plan back with its ticks');
    // End again (API), start a fresh plan: ticking and unticking today in the new run never clears the day the old run made done.
    await A(p, "A.endBiblePlan('hb'); A.startBiblePlan('hb', { plan: 'chronological', start: '2026-11-18', mode: 'any' });");
    await A(p, "A.toggleBibleReading('hb', 1, 0, '2026-11-18'); A.toggleBibleReading('hb', 1, 0, '2026-11-18');");
    s = await stored(p);
    assert(s.logs.hb[TODAY] === 1 && s.habits[0].doneAt?.[TODAY] === 2 && !s.bible.hb, 'B10 unticking in the new run keeps the day an old run made done: ' + JSON.stringify([s.logs.hb, s.habits[0].doneAt]));
    // Past plans in Plan settings of the new plan.
    await row(p).locator('.bible-btn').click(); await p.waitForTimeout(450);
    await p.click('#bible-settings'); await p.waitForTimeout(450);
    assert(await p.locator('.sheet.bible-setup .bible-past-row').count() === 1, 'B11 Plan settings lists Past plans');
    await ctx.close();
  }

  // ===== C. Remove plan in the habit form; pick up vs start over; the start-date shift =====
  {
    const { ctx, p } = await open(browser, { data: base({ habits: [bib({ plan: 'canonical', start: '2026-11-10', mode: 'any' }), habit('h2', 'Water')] }), expandMc: true });
    await seedTicks(p, { plan: 'canonical', from: 1, to: 5, date: "D.addDays('2026-11-10', n - 1)" });
    const logs0 = JSON.stringify((await stored(p)).logs.hb);
    await p.evaluate(async () => { const F = await import('./js/forms.js'); const S = await import('./js/store.js'); F.openHabitForm(S.getState().habits.find((x) => x.id === 'hb')); }); await p.waitForTimeout(500);
    await p.click('#bible-form-remove'); await p.waitForTimeout(200);
    assert((await p.textContent('.bible-form-row')).includes('Past plans'), 'C1 the form says the plan is kept in Past plans');
    await p.locator('.sheet .sheet-foot .btn.primary').last().click(); await p.waitForTimeout(600);
    let s = await stored(p);
    assert(!s.habits[0].bible && s.habits[0].bibleHistory?.[0]?.run === 'r0' && Object.keys(s.bibleRuns.hb.r0).length === 5 && !s.bible.hb && JSON.stringify(s.logs.hb) === logs0, 'C2 Remove plan ends the run (history and ticks kept, no loose ticks)');
    // Add the same plan again from the habit details: pick up or start over.
    await go(p, '#habit/hb');
    await p.click('#bible-add-plan'); await p.waitForTimeout(450);
    assert(await p.locator('.sheet.bible-setup .bible-past-row').count() === 1, 'C3 the setup sheet lists the past plan');
    await p.click('.bible-plan-row[data-plan="canonical"]'); await p.click('#bible-add'); await p.waitForTimeout(500);
    assert((await p.textContent('.sheet.dialog')).includes('Pick up where you left off (Day 6 of 365)') && (await p.textContent('.sheet.dialog')).includes('Start over'), 'C4 asks: pick up (Day 6 of 365) or start over');
    await clickText(p, 'Start over');
    s = await stored(p);
    const fresh = s.habits[0].bible;
    assert(fresh.plan === 'canonical' && fresh.run !== 'r0' && !s.bible.hb && s.habits[0].bibleHistory.length === 1 && s.bibleRuns.hb.r0, 'C5 Start over: a fresh run, the old one stays in history');
    // End the fresh one; start canonical again: the most recent canonical run is the fresh one (no ticks) → no question.
    await A(p, "A.endBiblePlan('hb'); await P.beginBiblePlan('hb', { plan: 'canonical', start: '2026-11-18', mode: 'any' });"); await p.waitForTimeout(400);
    s = await stored(p);
    assert(await p.locator('.sheet.dialog').count() === 0 && s.habits[0].bible.run !== 'r0' && s.habits[0].bibleHistory.length === 2, 'C6 only the most recent run of the plan counts (it had nothing to pick up)');
    // Pick up r0 directly (Undo of the start, end, then the question): start moves so day 6 is due on the chosen date.
    await A(p, "A.endBiblePlan('hb');");
    s = await stored(p);
    await A(p, "await P.beginBiblePlan('hb', { plan: 'chronological', start: '2026-11-18', mode: 'any' }); A.endBiblePlan('hb');"); // a different plan in between
    // Make r0 the most recent canonical run again: put its history entry last.
    await A(p, "S.update((s) => { const h = s.habits[0]; const r0 = h.bibleHistory.find((r) => r.run === 'r0'); h.bibleHistory = [...h.bibleHistory.filter((r) => r.run !== 'r0'), r0]; });");
    const pick = A(p, "return P.beginBiblePlan('hb', { plan: 'canonical', start: '2026-11-18', mode: 'any' }).then((b) => b);");
    await p.waitForTimeout(500);
    await clickText(p, 'Pick up where you left off');
    await pick;
    s = await stored(p);
    const b = s.habits[0].bible;
    assert(b.run === 'r0' && b.start === '2026-11-13' && b.from === '2026-11-18' && Object.keys(s.bible.hb).length === 5 && !s.habits[0].bibleHistory.some((r) => r.run === 'r0') && !s.bibleRuns.hb?.r0, 'C7 Pick up: the ticks come back, the start moves so day 6 is due today: ' + JSON.stringify(b));
    const st = await A(p, "const s = S.getState(); return L.planStatus(s.habits[0].bible, s.bible.hb, '2026-11-18');");
    assert(st.cursor === 6 && st.behind === 0 && st.scheduled === 6, 'C8 no "behind" from the gap: ' + JSON.stringify([st.cursor, st.scheduled, st.behind]));
    assert(JSON.stringify(s.logs.hb) === logs0, 'C9 logs unchanged by ending, starting and picking up');
    // Pick up on a later date: a plain habit until then.
    await A(p, "A.endBiblePlan('hb');");
    s = await stored(p);
    assert(s.habits[0].bibleHistory.find((r) => r.run === 'r0')?.start === '2026-11-10', 'C9b a picked-up run that ends again keeps its first start date in Past plans: ' + JSON.stringify(s.habits[0].bibleHistory));
    const pick2 = A(p, "return P.beginBiblePlan('hb', { plan: 'canonical', start: '2026-11-25', mode: 'any' });");
    await p.waitForTimeout(500); await clickText(p, 'Pick up where you left off'); await pick2;
    s = await stored(p);
    assert(s.habits[0].bible.start === '2026-11-20' && s.habits[0].bible.from === '2026-11-25' && s.habits[0].bible.firstStart === '2026-11-10', 'C10 a later pick-up date: start shifted, the plan comes back on that date: ' + JSON.stringify(s.habits[0].bible));
    await go(p, '#today');
    assert(await row(p).locator('.habit-check').count() === 1, 'C11 until then it is a plain check-off habit');
    await setDate(p, '2026-11-25');
    assert(await row(p).locator('.bible-btn').count() === 1, 'C12 the plan button is back on the pick-up date');
    await ctx.close();
  }

  // ===== D. Plan settings: a different plan while this one has ticks = a new run; with no ticks just a settings change =====
  {
    const { ctx, p } = await open(browser, { data: base({ habits: [bib({ plan: 'canonical', start: '2026-11-18', mode: 'any' })] }) });
    await A(p, "P.saveOrBegin('hb', { plan: 'chronological', start: '2026-11-18', mode: 'any' });");
    let s = await stored(p);
    assert(s.habits[0].bible.plan === 'chronological' && s.habits[0].bible.run === 'r0' && !s.habits[0].bibleHistory, 'D1 no ticks: just a settings change');
    await A(p, "A.toggleBibleReading('hb', 1, 0, '2026-11-18');");
    await A(p, "await P.saveOrBegin('hb', { plan: 'mcheyne', start: '2026-11-18', mode: 'any' });");
    s = await stored(p);
    assert(s.habits[0].bible.plan === 'mcheyne' && s.habits[0].bible.run !== 'r0' && !s.bible.hb && s.habits[0].bibleHistory[0].plan === 'chronological' && s.bibleRuns.hb.r0['1'][0] === TODAY && s.logs.hb[TODAY] === 1, 'D2 with ticks: the old run is kept, the new plan starts fresh; today stays logged');
    await ctx.close();
  }

  // ===== E. Migration from schema 12 (plan-less leftover ticks), import validation, sync records =====
  {
    const data = base({ habits: [bib({ plan: 'canonical', start: '2026-11-01', mode: 'any' }), habit('hn', 'Bible study')], bible: { hb: { 1: ['2026-11-02', null, null] }, hn: { 3: ['2026-11-03'], 4: { legacy: ['2026-11-04'] } } } });
    data.version = 12;
    const { ctx, p } = await open(browser, { data });
    let s = await stored(p);
    assert(s.version === 18 && s.habits[0].bible.run === 'r0' && JSON.stringify(s.bible.hb) === JSON.stringify({ 1: ['2026-11-02', null, null] }), 'E1 a plan habit keeps its ticks as run r0');
    assert(!s.bible.hn && JSON.stringify(s.bibleRuns.hn.r0) === JSON.stringify({ 3: ['2026-11-03'], 4: { legacy: ['2026-11-04'] } }) && JSON.stringify(s.habits[1].bibleHistory) === JSON.stringify([{ run: 'r0', plan: null, start: '2026-11-03', mode: 'any', end: '2026-11-04', finished: false }]), 'E2 a plan-less habit’s leftover ticks become an ended run listed as an earlier plan (not loose ticks): ' + JSON.stringify([s.bibleRuns, s.habits[1].bibleHistory]));
    await go(p, '#habit/hn'); await p.click('#bible-add-plan'); await p.waitForTimeout(450);
    const past = await p.textContent('.sheet.bible-setup .bible-past');
    assert(past.includes('Earlier plan') && past.includes('Nov 3, 2026 – Nov 4, 2026'), 'E2b Past plans shows it as “Earlier plan” with its dates: ' + past);
    await p.keyboard.press('Escape'); await p.waitForTimeout(400); await go(p, '#today');
    const idem = await A(p, "const st = JSON.parse(JSON.stringify(S.getState())); const a = S.normalize(st); return [JSON.stringify([a.bible, a.bibleRuns, a.habits]), JSON.stringify([S.normalize(a).bible, S.normalize(a).bibleRuns, S.normalize(a).habits])];");
    assert(idem[0] === idem[1], 'E3 normalize is idempotent');
    // Adding a plan to the plan-less habit offers its leftover ticks as a run to pick up (as 1.25 re-applied them).
    const pick = A(p, "return P.beginBiblePlan('hn', { plan: 'canonical', start: '2026-11-18', mode: 'any' });");
    await p.waitForTimeout(500);
    const dlg = await p.textContent('.sheet.dialog');
    assert(dlg.includes('Earlier readings (plan unknown) – pick up at day') && dlg.includes('plan isn’t known') && !dlg.includes('Pick up where you left off'), 'E4 leftover ticks from 1.25 can be picked up, called earlier ticks whose plan isn’t known: ' + dlg);
    await clickText(p, 'Earlier readings (plan unknown)'); await pick;
    s = await stored(p);
    assert(s.habits[1].bible.run === 'r0' && s.bible.hn['4'].length > 1 && s.bible.hn['4'].every((x) => x === '2026-11-04') && !s.bibleRuns.hn, 'E5 picked up: per-passage ticks expanded with the plan: ' + JSON.stringify(s.bible.hn));
    // Import validation.
    const r = await A(p, `
      const imp = S.validateImport({ version: 13, settings: { onboarded: true }, tasks: [], habits: [
        { id: 'a', name: 'Bible', bible: { plan: 'canonical', start: '2026-11-01', mode: 'any', run: 'rX' }, bibleHistory: [
          { run: 'r0', plan: 'days90', start: '2026-08-01', mode: 'plan', end: '2026-10-29', finished: true },
          { run: 'bad run!', plan: 'canonical', start: '2026-08-01', end: '2026-09-01' },
          { run: 'r1', plan: 'nosuch', start: '2026-08-01', end: '2026-09-01' },
          { run: 'r2', plan: 'canonical', start: 'x', end: '2026-09-01' },
          { run: 'rX', plan: 'canonical', start: '2026-08-01', end: '2026-09-01' },
          { run: 'r0', plan: 'canonical', start: '2026-08-01', end: '2026-09-01' },
          { run: 'r3', plan: 'chronological', start: '2026-09-01', mode: 'zzz', end: '2026-10-01', finished: 'yes' } ] },
        { id: 'b', name: 'Plain' } ],
        bible: { a: { 1: ['2026-11-02'] } },
        bibleRuns: { a: { r0: { 1: ['2026-08-01'], 999: ['2026-08-01'], 2: ['nope'] }, rX: { 2: ['2026-11-03'], 1: ['2026-11-09'] }, 'bad/run': { 1: ['2026-08-01'] } }, zz: { r0: { 1: ['2026-08-01'] } }, b: { r5: { 7: ['2026-10-10'] } } } });
      const d = imp.data;
      return { bHist: d.habits[1].bibleHistory, hist: d.habits[0].bibleHistory, bible: d.bible, runs: d.bibleRuns, b: d.habits[1].bibleHistory || null, exported: Object.keys(S.exportPayload().profiles[0].data) };`);
    assert(JSON.stringify(r.bHist) === JSON.stringify([{ run: 'r5', plan: null, start: '2026-10-10', mode: 'any', end: '2026-10-10', finished: false }]), 'E6b a run with ticks but no history entry is listed (plan unknown): ' + JSON.stringify(r.bHist));
    assert(JSON.stringify(r.hist.map((x) => x.run)) === '["r0","r3"]' && r.hist[1].mode === 'any' && r.hist[1].finished === false, 'E6 history validated (bad ids/plans/dates, the current run and duplicates dropped): ' + JSON.stringify(r.hist));
    assert(JSON.stringify(r.bible) === JSON.stringify({ a: { 1: ['2026-11-02'], 2: ['2026-11-03'] } }), 'E7 ticks stored under the current run id join the current run (its own days win): ' + JSON.stringify(r.bible));
    assert(JSON.stringify(r.runs) === JSON.stringify({ a: { r0: { 1: ['2026-08-01'] } }, b: { r5: { 7: ['2026-10-10'] } } }), 'E8 ended runs validated (bad days/values/run ids and unknown habits dropped, kept without history): ' + JSON.stringify(r.runs));
    assert(r.exported.includes('bibleRuns'), 'E9 export includes ended runs');
    // Sync records.
    const y = await p.evaluate(async () => {
      const Y = await import('./js/sync.js'); const S = await import('./js/store.js');
      const st = S.getState();
      const keys = [...Y.flatten('p', { name: 'x', avatar: null }, { ...st, bibleRuns: { hb: { rA: { 2: ['2026-11-05'] } } } }).keys()].filter((k) => /\/(bible|btick)\//.test(k));
      const pk = ['p/btick/hb/r0/1', 'p/btick/hb/rA/365', 'p/btick/hb/bad run/1', 'p/btick/hb/r0/400', 'p/bible/hb/3'].map((k) => Y.parseKey(k));
      return { keys, pk: pk.map((x) => x && [x.kind, x.id, x.run || '', x.day].join(':')), v: Y.validateValue(pk[0], ['2026-11-02', 'x'], 13), bad: Y.validateValue(pk[0], 'str', 13), old: Y.validateValue(pk[4], ['2026-11-02'], 11) };
    });
    assert(y.keys.includes('p/btick/hb/r0/1') && y.keys.includes('p/btick/hb/rA/2') && y.keys.includes('p/btick/hn/r0/4') && !y.keys.some((k) => k.includes('/bible/')), 'E10 ticks sync per run (btick/<habit>/<run>/<day>), never under the old key: ' + y.keys.join());
    assert(JSON.stringify(y.pk) === JSON.stringify(['btick:hb:r0:1', 'btick:hb:rA:365', null, null, 'bible:hb::3']), 'E11 record keys parse (bad run id / day refused): ' + JSON.stringify(y.pk));
    assert(y.v.ok && JSON.stringify(y.v.v) === '["2026-11-02",null]' && !y.bad.ok && JSON.stringify(y.old.v) === '{"legacy":["2026-11-02"]}', 'E12 tick values validated');
    await ctx.close();
  }

  // ===== H. QA round: logs kept per each old run's own rule; Undo never hides a run or reverts other edits; old-app habit records =====
  {
    const { ctx, p } = await open(browser, { data: base({ habits: [bib({ plan: 'canonical', start: '2026-11-18', mode: 'plan' }), habit('h2', 'Water')] }), expandMc: true });
    // Old run (plan mode): day 1 only partly read today, so it did not count today as done.
    await A(p, "A.toggleBibleReading('hb', 1, 0, '2026-11-18'); A.endBiblePlan('hb', { quiet: true }); A.startBiblePlan('hb', { plan: 'chronological', start: '2026-11-18', mode: 'any' }, { quiet: true }); A.toggleBibleReading('hb', 1, 0, '2026-11-18');");
    let s = await stored(p);
    assert(s.logs.hb?.[TODAY] === 1, 'H1 the new run (any reading) logs today');
    await A(p, "A.toggleBibleReading('hb', 1, 0, '2026-11-18');");
    s = await stored(p);
    assert(!s.logs.hb?.[TODAY], 'H2 unticking clears today: the old plan-mode run had only a partial day there (it never counted it as done)');
    // Undo of a start after ticking in the new run: that run stays listed in Past plans.
    await A(p, "A.startBiblePlan('hb', { plan: 'days90', start: '2026-11-18', mode: 'any' });");
    const newRun = (await stored(p)).habits[0].bible.run;
    await A(p, "A.toggleBibleReading('hb', 1, 0, '2026-11-18');");
    await p.click('#toasts .toast-action'); await p.waitForTimeout(500);
    s = await stored(p);
    const e = s.habits[0].bibleHistory.find((r) => r.run === newRun);
    assert(s.habits[0].bible.plan === 'chronological' && e && e.plan === 'days90' && s.bibleRuns.hb[newRun]['1'][0] === TODAY, 'H3 Undo of a start keeps the undone run’s ticks listed in Past plans: ' + JSON.stringify(e));
    // Undo after ending (as the habit form's Remove plan does with other edits saved): only the plan comes back.
    await A(p, "A.endBiblePlan('hb'); S.update((s) => { const h = s.habits[0]; h.name = 'Scripture'; h.goal = { type: 'count', target: 2, unit: 'ch' }; });");
    await p.click('#toasts .toast-action'); await p.waitForTimeout(500);
    s = await stored(p);
    assert(s.habits[0].bible?.plan === 'chronological' && s.habits[0].name === 'Scripture' && s.habits[0].goal.type === 'count' && s.habits[0].goal.target === 2, 'H4 Undo of ending brings the plan back without reverting other edits: ' + JSON.stringify([s.habits[0].name, s.habits[0].goal]));
    // A habit record from a 1.25 app (schema 12, knows only run r0) keeps this device's run and Past plans.
    const k = await p.evaluate(async () => {
      const Y = await import('./js/sync.js'); const S = await import('./js/store.js');
      const local = S.getState().habits[0];
      const v = Y.validateValue({ pid: 'p', kind: 'habit', id: 'hb' }, { ...local, name: 'Renamed on 1.25', bible: { plan: local.bible.plan, start: local.bible.start, mode: local.bible.mode }, bibleHistory: undefined }, 12).v;
      const other = Y.validateValue({ pid: 'p', kind: 'habit', id: 'hb' }, { ...local, bible: { plan: 'mcheyne', start: local.bible.start, mode: 'any' }, bibleHistory: undefined }, 12).v;
      return { local: local.bible.run, kept: Y.keepLocalRuns(local, v), other: Y.keepLocalRuns(local, other) };
    });
    assert(k.kept.name === 'Renamed on 1.25' && k.kept.bible.run === k.local && k.kept.bibleHistory.length >= 2, 'H5 an old app’s habit record keeps the local run and history: ' + JSON.stringify(k.kept.bible));
    assert(k.other.bible.run === 'r0' && k.other.bibleHistory.length >= 2, 'H6 a different plan from the old app: run r0, history still kept');
    await ctx.close();
  }

  // ===== F. Profiles stay isolated =====
  {
    const { ctx, p } = await open(browser, { data: base({ habits: [bib({ plan: 'canonical', start: '2026-11-18', mode: 'any' })] }) });
    await p.evaluate(() => { localStorage.setItem('dailyTracker:data:q', JSON.stringify({ version: 13, settings: { onboarded: true }, habits: [{ id: 'hb', name: 'Other', bible: { plan: 'days90', start: '2026-11-01', mode: 'any', run: 'rq' } }], bible: { hb: { 1: ['2026-11-01'] } } })); });
    const q0 = await p.evaluate(() => localStorage.getItem('dailyTracker:data:q'));
    await A(p, "A.toggleBibleReading('hb', 1, 0, '2026-11-18'); A.endBiblePlan('hb'); A.startBiblePlan('hb', { plan: 'days90', start: '2026-11-18', mode: 'any' });");
    assert(await p.evaluate(() => localStorage.getItem('dailyTracker:data:q')) === q0, 'F1 another profile’s data is untouched');
    await ctx.close();
  }
  await browser.close();

  // ===== G. Sync round trip (real Worker in Miniflare): runs and ticks reach the other device; old-key shadow entries are renamed =====
  if (!fs.existsSync(SERVER_DIR + '/node_modules/miniflare')) { console.log('FAIL: G needs `cd server && npm ci`'); process.exitCode = 1; }
  else await syncRoundTrip();
  finish('t76');
})();

async function syncRoundTrip() {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const APP = 'http://localhost:8080/', API = 'http://127.0.0.1:8806', RKEY = 'reg-key-for-sync-tests-1', PW = 'correct horse battery';
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8806, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const q of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(q).run();
  const browser = await chromium.launch();
  const pageErrs = [];
  const openApp = async (profiles) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', deviceScaleFactor: 1 });
    await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
    await ctx.addInitScript(([profs, api, rkey]) => {
      if (localStorage.getItem('dailyTracker:profiles')) return;
      localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: profs[0][0], profiles: profs.map(([id, name]) => ({ id, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } })) }));
      for (const [id, , d] of profs) localStorage.setItem('dailyTracker:data:' + id, JSON.stringify(d));
      localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
      localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ serverUrl: api, registerKey: rkey }));
    }, [profiles, API, RKEY]);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => pageErrs.push(e.message));
    await p.goto(APP); await p.waitForTimeout(500);
    return { ctx, p };
  };
  const data = (o = {}) => ({ version: 12, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: false, timeFormat: '24' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });
  const S = (p, fn) => p.evaluate(async (src) => { const m = await import('./js/sync.js'); return new Function('S', 'return (async () => {' + src + '})()')(m); }, fn);
  const prof = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:pa')));
  const act = (p, src) => p.evaluate(async (s0) => { const m = await import('./js/actions.js'); return new Function('A', 'return (async () => {' + s0 + '})()')(m); }, src);
  const shadowOf = (p) => p.evaluate(async () => (await import('./js/syncCrypto.js')).idb('shadow', 'readonly', (s) => s.get('pa')));
  const putShadow = (p, sh) => p.evaluate(async (x) => (await import('./js/syncCrypto.js')).idb('shadow', 'readwrite', (s) => s.put(x, 'pa')), sh);
  try {
    const d0 = '2026-11-02';
    const X = await openApp([['pa', 'Ann', data({ habits: [habit('hb', 'Bible reading', { bible: { plan: 'canonical', start: '2026-11-01', mode: 'any' } }), habit('hc', 'Bible C', { order: 2, bible: { plan: 'canonical', start: '2026-11-01', mode: 'any' } }), habit('hd', 'Bible D', { order: 3, bible: { plan: 'canonical', start: '2026-11-01', mode: 'any' } })], bible: { hb: { 1: [d0, d0, d0], 2: [d0] } }, logs: { hb: { [d0]: 1 } } })]]);
    await S(X.p, `await S.createAccount({ username: 'fam', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['pa']); await S.syncNow();`);
    const Y = await openApp([['pz', 'Zed', data()]]);
    await S(Y.p, `await S.signIn({ username: 'fam', password: '${PW}' });`);
    await S(Y.p, 'await S.syncNow();');
    await Y.p.evaluate(async () => (await import('./js/store.js')).switchProfile('pa')); await Y.p.waitForTimeout(300);
    let y = await prof(Y.p);
    assert(y && y.habits[0].bible.run === 'r0' && y.bible.hb['1'].length === 3, 'G1 the other device gets the plan (run r0) and its ticks');
    // X: end r0, start a new run and tick it; Y gets the run change without mixing ticks up.
    await act(X.p, "A.endBiblePlan('hb'); A.startBiblePlan('hb', { plan: 'days90', start: '2026-11-18', mode: 'any' }); A.toggleBibleReading('hb', 1, 0, '2026-11-18');");
    const runX = (await prof(X.p)).habits[0].bible.run;
    await S(X.p, 'await S.syncNow();'); await S(Y.p, 'await S.syncNow();');
    y = await prof(Y.p);
    assert(y.habits[0].bible.run === runX && y.habits[0].bible.plan === 'days90' && JSON.stringify(y.bible.hb) === JSON.stringify({ 1: ['2026-11-18', ...Array(y.bible.hb['1'].length - 1).fill(null)] }), 'G2 the new run and only its ticks are current on the other device: ' + JSON.stringify(y.bible.hb));
    assert(y.habits[0].bibleHistory?.[0]?.run === 'r0' && JSON.stringify(y.bibleRuns.hb.r0) === JSON.stringify({ 1: [d0, d0, d0], 2: [d0] }) && y.logs.hb[d0] === 1, 'G3 the ended run and its ticks arrive as Past plans; old logs kept');
    // Y picks r0 back up (Undo-free path via the action); X follows.
    await act(Y.p, "A.endBiblePlan('hb'); A.startBiblePlan('hb', { plan: 'canonical', start: '2026-11-18', mode: 'any' }, { resume: 'r0' });");
    await S(Y.p, 'await S.syncNow();'); await S(X.p, 'await S.syncNow();');
    const x = await prof(X.p);
    assert(x.habits[0].bible.run === 'r0' && JSON.stringify(x.bible.hb) === JSON.stringify({ 1: [d0, d0, d0], 2: [d0] }) && x.bibleRuns.hb[runX] && x.habits[0].bibleHistory.some((r) => r.run === runX), 'G4 a picked-up run syncs back with its ticks; the other run moves to Past plans: ' + JSON.stringify([x.habits[0].bible, x.habits[0].bibleHistory, x.bible, x.bibleRuns]));
    // A shadow from 1.25 (old key bible/<hid>/<day>) is renamed, not tombstoned or re-uploaded.
    const sh = await shadowOf(X.p);
    const k1 = 'pa/btick/hb/r0/1';
    const e1 = sh[k1];
    delete sh[k1]; sh['pa/bible/hb/1'] = e1;
    await putShadow(X.p, sh);
    await S(X.p, 'await S.syncNow();');
    const sh2 = await shadowOf(X.p);
    assert(!sh2['pa/bible/hb/1'] && sh2[k1] && sh2[k1][1] === e1[1] && sh2[k1][3] === 0, 'G5 an old-key shadow entry is renamed to run r0 (same time, nothing to upload): ' + JSON.stringify(sh2[k1]) + Object.keys(sh2).filter((k) => /bible|btick/.test(k)).join());
    await S(Y.p, 'await S.syncNow();');
    assert(JSON.stringify((await prof(Y.p)).bible.hb) === JSON.stringify({ 1: [d0, d0, d0], 2: [d0] }), 'G6 both devices agree: ' + JSON.stringify((await prof(Y.p)).bible));
    // A device that upgrades late (its shadow still holds the 1.25 habit, without a run id): the migration's `run: 'r0'` is not an edit.
    const lateShadow = async (P, hid) => {
      const sh = await shadowOf(P);
      const k = 'pa/habit/' + hid;
      sh[k] = [await P.evaluate(async (id) => { const v = JSON.parse(localStorage.getItem('dailyTracker:data:pa')).habits.find((x) => x.id === id); delete v.bible.run; return (await import('./js/sync.js')).hashOf(v); }, hid), sh[k][1] - 120000, sh[k][2], 0];
      await putShadow(P, sh);
    };
    await act(X.p, "A.startBiblePlan('hc', { plan: 'days90', start: '2026-11-18', mode: 'any' });");
    await S(X.p, 'await S.syncNow();');
    const runC = (await prof(X.p)).habits.find((x) => x.id === 'hc').bible.run;
    await lateShadow(Y.p, 'hc');
    await S(Y.p, 'await S.syncNow();'); await S(X.p, 'await S.syncNow();');
    const yc = (await prof(Y.p)).habits.find((x) => x.id === 'hc'), xc = (await prof(X.p)).habits.find((x) => x.id === 'hc');
    assert(runC !== 'r0' && yc.bible.run === runC && xc.bible.run === runC && xc.bibleHistory?.[0]?.run === 'r0', 'G8 a late-upgrading device takes the newer run change instead of overwriting it: ' + JSON.stringify([yc.bible, xc.bible]));
    // Reverse: an edit made on the other device (as a 1.25 device would) is not beaten by the first device to upgrade.
    await Y.p.evaluate(async () => (await import('./js/store.js')).update((s) => { s.habits.find((x) => x.id === 'hd').name = 'Renamed elsewhere'; }));
    await S(Y.p, 'await S.syncNow();');
    await lateShadow(X.p, 'hd');
    await S(X.p, 'await S.syncNow();'); await S(Y.p, 'await S.syncNow();');
    assert((await prof(X.p)).habits.find((x) => x.id === 'hd').name === 'Renamed elsewhere' && (await prof(Y.p)).habits.find((x) => x.id === 'hd').name === 'Renamed elsewhere', 'G9 the newer edit from the other device wins over the migration-only change');
    assert(!pageErrs.length, 'G7 no page errors: ' + pageErrs.join(' | '));
  } catch (e) { console.log('FAIL: G crashed ' + (e.stack || e)); process.exitCode = 1; }
  await browser.close();
  await mf.dispose();
}
} catch (e) { console.log('FAIL: t76 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
})();
