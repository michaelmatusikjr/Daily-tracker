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

(async () => {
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
    assert(r.oldV === 16 && JSON.stringify(r.oldSleep) === '{}' && JSON.stringify(r.oldBible) === '{}', 'G1 older (v10) data gets empty sleep and bible: ' + r.oldV);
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
