// Merged suite (BACKLOG #111): t81 + t82 + t83 + t85 + t91. Workouts: data and logic, Workouts tab and PRs card, strength log form, PR celebration, History view. Each part below is the original file, run one after the other in this process.
(async () => {
// ================= from t81.js =================
{ try {
// v1.31.0 data and logic: #112 the workout link records a completion time, #117 no marathons, #118 failed lifts (records, prefill, normalize,
// schema 15), #115 the exercise order setting. Phone size, no sync server.
const { chromium, assert, habit, base, open, stored, go, finish, TODAY } = require('./h118.js');
const wo = (id, date, exerciseId, lines, extra = {}) => ({ id, date, exerciseId, lines, weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse(date) + (extra.n || 0), ...extra });
const ev = (p, fn, arg) => p.evaluate(fn, arg);

await (async () => {
  const browser = await chromium.launch();

  // ===== A. #112 a workout that checks the linked habit records when =====
  {
    const data = base({ version: 15, habits: [habit('h1', 'Workout')], exercises: [{ id: 'sq', name: 'Squat', type: 'strength' }],
      settings: { ...base().settings, workoutHabit: [{ habitId: 'h1', types: ['strength', 'bodyweight', 'cardio'] }] } });
    const { ctx, p } = await open(browser, { data });
    await ev(p, async (t) => { const A = await import('./js/actions.js'); A.saveWorkout({ date: t, exerciseId: 'sq', weightUnit: 'lb', lines: [{ weight: 100, sets: 3, reps: 5 }], time: null, distance: null, distanceUnit: 'mi', note: '' }); }, TODAY);
    await p.waitForTimeout(300);
    let st = await stored(p);
    assert(Number.isFinite(st.habits[0].doneAt?.[TODAY]) && st.habits[0].doneAt[TODAY] > 1.7e12, 'A2 the check has a completion time (doneAt): ' + st.habits[0].doneAt?.[TODAY]);
    await ev(p, async () => { const S = await import('./js/store.js'); const A = await import('./js/actions.js'); A.deleteWorkout(S.getState().workouts[0].id); });
    await p.waitForTimeout(300);
    st = await stored(p);
    assert(!st.logs.h1?.[TODAY] && !st.habits[0].doneAt, 'A3 removing the workout removes the check and its time');
    await ctx.close();
  }

  // ===== B. #118 failed lifts in the records =====
  {
    const { ctx, p } = await open(browser, { data: base({ version: 15, exercises: [{ id: 'sq', name: 'Squat', type: 'strength' }] }) });
    const r = await ev(p, async () => {
      const W = await import('./js/workouts.js'); const S = await import('./js/store.js');
      const w = (id, date, weight, sets, reps, repsDone) => ({ id, date, exerciseId: 'sq', lines: [{ weight, sets, reps }], weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse(date), ...(repsDone === undefined ? {} : { repsDone }) });
      const st = { ...S.getState(), exercises: [{ id: 'sq', name: 'Squat', type: 'strength' }], workouts: [w('a', '2026-11-02', 200, 3, 5), w('b', '2026-11-04', 215, 3, 5, 12), w('c', '2026-11-06', 225, 3, 5, 0), w('d', '2026-11-08', 205, 3, 5), w('e', '2026-11-10', 230, 3, 5, 14)] };
      const rec = W.computeRecords(st, 'sq');
      const kinds = (id) => (rec.records.get(id) || []).map((x) => x.kind).join('+');
      return {
        a: kinds('a'), b: kinds('b'), c: kinds('c'), d: kinds('d'), e: kinds('e'),
        best35: rec.summary.bests.find((x) => x.id === '3x5').best?.v, best1: rec.summary.bests.find((x) => x.id === '1rm').best?.v,
        failed: W.isFailed(st.workouts[1]), ok: W.isFailed(st.workouts[0]), summary: W.workoutSummary(st.workouts[1], st.exercises[0], st.settings),
        last: W.lastSuccessWeight(st, 'sq', 3, 5), ctx: W.setsRepsContext(st, 'sq', 3, 5), none: W.lastSuccessWeight(st, 'sq', 5, 5),
        latest1rm: rec.latest.get('1rm'),
      };
    });
    assert(r.b === '1rm' && !r.b.includes('3x5'), 'B1 a failed 215 with 12 of 15 reps is the 1RM record but no 3×5 record: ' + r.b);
    assert(r.c === '', 'B2 a lift with 0 reps completed counts for nothing: ' + r.c);
    assert(r.d === '3x5' && r.best35 === 205, 'B3 the failed 215 did not raise the 3×5 best: 205 beats the old 200: ' + r.d + ' / ' + r.best35);
    assert(r.e === '1rm' && r.best1 === 230, 'B4 a later failed 230 (14 of 15) is the new 1RM: ' + r.e + ' / ' + r.best1);
    assert(r.failed && !r.ok && /12 of 15 reps/.test(r.summary), 'B5 failed entries read "12 of 15 reps": ' + r.summary);
    assert(r.last === 205 && r.none === null, 'B6 the prefill weight is the last SUCCESSFUL 3×5 (205), none for 5×5: ' + r.last);
    assert(r.ctx.previous.weight === 230 && r.ctx.previous.failed && r.ctx.best === 205, 'B7 Previous = last attempt (230, failed), Best = best success (205): ' + JSON.stringify(r.ctx));
    assert(r.latest1rm === 'e' && r.a === '', 'B8 only the newest holder of a record is current: ' + r.latest1rm);
    await ctx.close();
  }

  // ===== C. normalize / import / schema 15 =====
  {
    const w = (id, extra) => ({ id, date: '2026-11-02', exerciseId: 'sq', lines: [{ weight: 100, sets: 3, reps: 5 }], weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: 1, ...extra });
    const data = base({ version: 14, exercises: [{ id: 'sq', name: 'Squat', type: 'strength' }, { id: 'x', name: 'Run', type: 'cardio' }],
      workouts: [w('ok'), w('f1', { repsDone: 12 }), w('f0', { repsDone: 0 }), w('big', { repsDone: 15 }), w('neg', { repsDone: -1 }), w('str', { repsDone: '9' }), w('frac', { repsDone: 2.5 })],
      settings: { ...base().settings, exerciseOrder: ['b', 'a', 'a', 7, '', 'c'], workoutRecords: { strength: ['1rm', '3x5'], distances: [1.609344, 3.218688, 16.09344, 21.0975, 42.195], times: [] } } });
    const { ctx, p } = await open(browser, { data });
    const st = await stored(p);
    const by = Object.fromEntries(st.workouts.map((x) => [x.id, x.repsDone]));
    assert(st.version === 22, 'C1 a schema 14 profile is upgraded to the current schema (20)');
    assert(by.f1 === 12 && by.f0 === 0 && by.ok === undefined && by.big === undefined && by.neg === undefined && by.str === undefined && by.frac === undefined, 'C2 repsDone is kept only as an integer below the planned reps: ' + JSON.stringify(by));
    assert(JSON.stringify(st.settings.exerciseOrder) === '["b","a","c"]', 'C3 exerciseOrder keeps unique ids in order: ' + JSON.stringify(st.settings.exerciseOrder));
    assert(st.settings.workoutRecords.distances.length === 3, 'C4 half marathon and marathon are dropped from the stored distances: ' + st.settings.workoutRecords.distances);
    assert(st.workouts.length === 7, 'C5 no workout was lost');
    const imp = await ev(p, async () => {
      const S = await import('./js/store.js');
      const n = S.normalizers.workout;
      const base = { id: 'i', date: '2026-11-02', exerciseId: 'sq', lines: [{ weight: 100, sets: 3, reps: 5 }], weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: 1 };
      return { keep: n({ ...base, repsDone: 7 }).repsDone, drop: n({ ...base, repsDone: 99 }).repsDone, old: n(base).repsDone, sv: S.SCHEMA_VERSION };
    });
    assert(imp.keep === 7 && imp.drop === undefined && imp.old === undefined && imp.sv === 22, 'C6 sync/import validation accepts repsDone (and ignores a bad one): ' + JSON.stringify(imp));
    await ctx.close();
  }

  // ===== D. #117 distances =====
  {
    const { ctx, p } = await open(browser, { data: base({ version: 15 }) });
    const d = await ev(p, async () => {
      const W = await import('./js/workouts.js');
      const old = { settings: { distanceUnit: 'mi', workoutRecords: { strength: ['1rm'], distances: [1.609344, 3.218688, 16.09344, 21.0975, 42.195], times: [] } } };
      const mine = { settings: { distanceUnit: 'km', workoutRecords: { strength: ['1rm'], distances: [3, 21.0975, 5], times: [] } } };
      return {
        std: W.STD_DISTANCES.map((x) => x.id).join(), mi: W.DEFAULT_RECORD_PREFS('mi').distances.length, km: W.DEFAULT_RECORD_PREFS('km').distances.length,
        old: W.recordPrefs(old).distances.length, oldRaw: W.recordPrefs(old, false).distances.length, mine: W.recordPrefs(mine).distances.join(),
        halfName: W.distanceName(21.0975, 'mi'),
      };
    });
    assert(d.std === '1mi,2mi,5k,10k,10mi', 'D1 the standard distances no longer include half marathon or marathon: ' + d.std);
    assert(d.mi === 3 && d.km === 2, 'D2 defaults: 3 distances in miles, 2 in km: ' + d.mi + '/' + d.km);
    assert(d.old === 3 && d.oldRaw === 3, 'D3 an old default list loses the two marathons on read (and is the new default): ' + d.old);
    assert(d.mine === '3,5', 'D4 a hand-made list keeps its other distances, only the marathons go: ' + d.mine);
    await ctx.close();
  }
  finish('t81');
  await browser.close();
})();
} catch (e) { console.log('FAIL: t81 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
// ================= from t82.js =================
{ try {
// v1.31.0: #114 Workouts tab (category tabs, tile grid), exercise screen (latest first, "Workout history", outline vs filled trophies),
// #115 Stats › Workouts › PRs card (tabs, columns, drag/keyboard reorder saved in the profile, no Recent records), chart + More stats (moved here from t80). Phone size.
const { chromium, assert, base, open, stored, go, finish } = require('./h118.js');
const wo = (id, date, exerciseId, lines, extra = {}) => ({ id, date, exerciseId, lines, weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse(date), ...extra });
const ex = [{ id: 'sq', name: 'Squat', type: 'strength' }, { id: 'dl', name: 'Deadlift', type: 'strength' }, { id: 'bp', name: 'Bench press', type: 'strength' }, { id: 'run', name: 'Run', type: 'cardio' }, { id: 'pu', name: 'Push-ups', type: 'bodyweight' }, { id: 'unused', name: 'Unused', type: 'cardio' }];
const lifts = [
  wo('a1', '2026-11-02', 'sq', [{ weight: 195, sets: 3, reps: 5 }]), wo('a2', '2026-11-09', 'sq', [{ weight: 205, sets: 3, reps: 5 }]), wo('a3', '2026-11-16', 'sq', [{ weight: 215, sets: 3, reps: 5 }]),
  wo('b1', '2026-11-05', 'dl', [{ weight: 275, sets: 1, reps: 5 }]), wo('b2', '2026-11-12', 'dl', [{ weight: 275, sets: 1, reps: 5 }]),
  wo('c1', '2026-11-10', 'bp', [{ weight: 135, sets: 3, reps: 8 }]), wo('c2', '2026-11-17', 'bp', [{ weight: 155, sets: 3, reps: 8 }]),
];
const run = [wo('r1', '2026-11-03', 'run', [], { distance: 1, time: 600 }), wo('r2', '2026-11-12', 'run', [], { distance: 1, time: 560 })];
const push = [wo('p1', '2026-11-04', 'pu', [{ weight: null, sets: 3, reps: 15 }]), wo('p2', '2026-11-17', 'pu', [{ weight: null, sets: 3, reps: 20 }])];
const tabsOf = (p, label) => p.$$eval(`[role=tablist][aria-label="${label}"] [role=tab]`, (t) => t.map((x) => x.textContent.trim()));

await (async () => {
  const browser = await chromium.launch();

  // ===== A. category tabs: only categories with entries =====
  {
    const { ctx, p } = await open(browser, { data: base({ version: 15, exercises: ex, workouts: [...lifts, ...run] }) });
    await go(p, '#workouts');
    assert((await tabsOf(p, 'Exercise category')).join() === 'All,Barbell,Cardio', 'A1 tabs: All + only the categories with entries (the implements, #135; no Bodyweight yet): ' + (await tabsOf(p, 'Exercise category')).join());
    assert(await p.locator('.filter-chip, .wo-filters, .ex-filter-row').count() === 0, 'A2 the filter pills are gone');
    const names = await p.$$eval('.ex-tile .ex-tile-name', (t) => t.map((x) => x.textContent));
    assert(names.join() === 'Bench press,Squat,Deadlift,Run', 'A3 tiles: every exercise with entries, most recently trained first (Unused is not shown; a tie goes by name): ' + names.join());
    assert(await p.locator('.ex-grid').evaluate((g) => getComputedStyle(g).gridTemplateColumns.split(' ').length) === 2, 'A4 a 2-column grid');
    const t = await p.locator('.ex-tile:has-text("Squat")').textContent();
    assert(/215 lbs · 3 × 5/.test(t) && /days? ago/.test(t) || /215 lbs · 3 × 5 · .*ago/.test(t), 'A5 a tile shows the last session: ' + t);
    assert(await p.locator('.ex-tile:has-text("Squat") .ex-tile-pr').count() === 1 && await p.locator('.ex-tile:has-text("Deadlift") .ex-tile-pr').count() === 0, 'A6 the trophy is on tiles whose newest session set a current PR (Squat yes, Deadlift no)');
    await p.click('[role=tab]:has-text("Cardio")'); await p.waitForTimeout(250);
    assert((await p.$$eval('.ex-tile-name', (t2) => t2.map((x) => x.textContent))).join() === 'Run', 'A7 the Cardio tab shows only its exercises');
    await p.click('[role=tab]:has-text("All")'); await p.waitForTimeout(250);
    await p.click('.ex-tile:has-text("Squat")'); await p.waitForTimeout(500);
    assert(await p.evaluate(() => location.hash) === '#exercise/sq', 'A8 a tile opens the exercise screen');
    await ctx.close();
  }
  {
    // A9 one category only: just All + that category; narrow screen: the tabs wrap into rows that each span the full width
    const { ctx, p } = await open(browser, { data: base({ version: 15, exercises: ex, workouts: lifts }), width: 320 });
    await go(p, '#workouts');
    assert((await tabsOf(p, 'Exercise category')).join() === 'All,Barbell', 'A9 one category: All + Barbell');
    await ctx.close();
    const full = await open(browser, { data: base({ version: 15, exercises: ex, workouts: [...lifts, ...run, ...push] }), width: 300 });
    await go(full.p, '#workouts');
    const r = await full.p.evaluate(() => {
      const bar = document.querySelector('.cat-tabs'); const bb = bar.getBoundingClientRect(); const cs = getComputedStyle(bar);
      const inner = bb.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const rows = {};
      for (const b of bar.querySelectorAll('[role=tab]')) { const r2 = b.getBoundingClientRect(); (rows[Math.round(r2.top)] ||= []).push(r2.width); }
      return { inner, rows: Object.values(rows).map((w) => w.reduce((a, c) => a + c, 0) + (w.length - 1) * parseFloat(cs.columnGap || 0)), counts: Object.values(rows).map((w) => w.length) };
    });
    assert(r.rows.length >= 2 && r.rows.every((w) => Math.abs(w - r.inner) < 3), 'A10 four tabs on a narrow phone wrap and every row fills the width: ' + JSON.stringify(r));
    await full.ctx.close();
  }

  // ===== B. exercise screen =====
  {
    const data = base({ version: 15, exercises: ex, workouts: [...lifts, ...run, ...push] });
    const { ctx, p } = await open(browser, { data });
    await go(p, '#exercise/sq');
    const order = await p.$$eval('.view-exercise > *', (k) => k.map((x) => x.className.split(' ')[0] + ':' + (x.querySelector('.section-title')?.textContent || '')));
    const iLatest = order.findIndex((x) => x.includes('Latest workout')), iRec = order.findIndex((x) => x.includes('Records')), iHist = order.findIndex((x) => x.includes('Workout history'));
    assert(iLatest >= 0 && iLatest < iRec && iRec < iHist, 'B1 latest workout first, then records, and the list is labelled "Workout history": ' + order.join(' | '));
    assert(/Mon, Nov 16/.test(await p.textContent('.latest-workout')), 'B2 the latest entry (Nov 16) is on top');
    assert(await p.locator('.wo-history .wo-entry').count() === 2 && !/Nov 16/.test(await p.textContent('.wo-history')), 'B3 the older sessions follow in the history');
    // 3×5: a1 First, a2 beaten, a3 current; 1RM a2 and a3
    assert(await p.locator('.latest-workout .pr-badge.current').count() === 1, 'B4 the newest session holds filled (current) trophies');
    assert(await p.locator('.wo-history .pr-badge.beaten').count() === 1 && await p.locator('.wo-history .pr-badge.current').count() === 0, 'B5 the record beaten later is an outline trophy: ' + await p.locator('.wo-history .pr-badge').count());
    assert(await p.locator('.pr-badge.beaten svg').count() === 1 && (await p.locator('.pr-badge.current').first().textContent()).includes('🏆'), 'B6 outline = SVG trophy, current = filled 🏆');
    assert(await p.locator('#start-btn').count() === 1 && await p.locator('#log-btn').count() === 1, 'B7 strength: Start and Log buttons');
    await go(p, '#exercise/run');
    assert(await p.locator('#start-btn').count() === 0 && await p.locator('#log-btn').count() === 1, 'B8 cardio: only Log');
    await go(p, '#exercise/pu');
    assert(await p.locator('#start-btn').count() === 1 && await p.locator('#log-btn').count() === 1, 'B9 bodyweight (now a strength implement, #135): Start and Log');
    await ctx.close();
  }

  // ===== C. Stats › Workouts › PRs =====
  {
    const data = base({ version: 15, exercises: ex, workouts: [...lifts, ...run, ...push], settings: { ...base().settings, workoutRecords: { strength: ['1rm', '3x5', '5x5'], distances: [1.609344, 16.09344], times: [] } } });
    const { ctx, p } = await open(browser, { data });
    await go(p, '#stats'); await p.click('#st-tab-workouts'); await p.waitForTimeout(400);
    assert((await p.textContent('#progress-card .progress-head')).includes('PRs') && !/Progress\b/.test(await p.textContent('#progress-card .progress-head')), 'C1 the card is called PRs');
    assert((await tabsOf(p, 'Record type')).join() === 'Barbell,Bodyweight,Cardio', 'C2 PRs tabs: one per category with data (Barbell, Bodyweight, Cardio): ' + (await tabsOf(p, 'Record type')).join());
    assert(await p.locator('#progress-card .pt-sort, #progress-card .segmented[aria-label="Sort exercises"]').count() === 0, 'C3 the Recent / A–Z control is gone');
    let heads = await p.$$eval('#progress-card .progress-table thead th', (t) => t.map((x) => x.textContent));
    assert(heads.join() === 'Exercise,Best 3×5,Best 5×5,1RM', 'C4 strength columns: Best N×M first, 1RM last: ' + heads.join());
    let rows = await p.$$eval('#progress-card tbody tr', (t) => t.map((x) => x.dataset.id));
    assert(rows.join() === 'bp,sq,dl', 'C5 default order: most recently trained first: ' + rows.join());
    // keyboard reorder: focus the grip of Squat and press ArrowUp
    await p.locator('tr[data-id=sq] .drag-handle').focus();
    await p.keyboard.press('ArrowUp'); await p.waitForTimeout(400);
    rows = await p.$$eval('#progress-card tbody tr', (t) => t.map((x) => x.dataset.id));
    assert(rows.join() === 'sq,bp,dl', 'C6 the keyboard moves a row up: ' + rows.join());
    let st = await stored(p);
    assert(st.settings.exerciseOrder.filter((id) => ['sq', 'bp', 'dl'].includes(id)).join() === 'sq,bp,dl', 'C7 the order is saved in the profile settings (so it syncs): ' + st.settings.exerciseOrder);
    // drag with the pointer: move Deadlift above Squat
    const h2 = await p.locator('tr[data-id=dl] .drag-handle').boundingBox();
    const t0 = await p.locator('tr[data-id=sq]').boundingBox();
    await p.mouse.move(h2.x + h2.width / 2, h2.y + h2.height / 2);
    await p.mouse.down();
    await p.mouse.move(h2.x + h2.width / 2, h2.y - 20, { steps: 4 });
    await p.mouse.move(h2.x + h2.width / 2, t0.y - 4, { steps: 8 });
    await p.mouse.up(); await p.waitForTimeout(500);
    rows = await p.$$eval('#progress-card tbody tr', (t) => t.map((x) => x.dataset.id));
    assert(rows.join() === 'dl,sq,bp', 'C8 dragging the grip reorders: ' + rows.join());
    await p.reload(); await p.waitForTimeout(700); await p.click('#st-tab-workouts').catch(() => {}); await p.waitForTimeout(400);
    rows = await p.$$eval('#progress-card tbody tr', (t) => t.map((x) => x.dataset.id));
    assert(rows.join() === 'dl,sq,bp', 'C9 the order survives a reload: ' + rows.join());
    assert(await p.locator('.drag-handle').first().evaluate((e) => getComputedStyle(e).touchAction) === 'none', 'C10 the grip has touch-action none (works on iPhone)');
    await p.click('tr[data-id=sq] a'); await p.waitForTimeout(500);
    assert(await p.evaluate(() => location.hash) === '#exercise/sq', 'C11 a row opens its exercise');
    await go(p, '#stats'); await p.click('#st-tab-workouts'); await p.waitForTimeout(300);
    await p.click('#progress-card [role=tab]:has-text("Cardio")'); await p.waitForTimeout(300);
    heads = await p.$$eval('#progress-card .progress-table thead th', (t) => t.map((x) => x.textContent));
    assert(heads.join() === 'Exercise,1 mi,10 mi', 'C12 cardio: a column per tracked distance: ' + heads.join());
    assert((await p.textContent('#progress-card tbody')).includes('9:20'), 'C13 cardio shows the best time (9:20 for 1 mi)');
    await p.click('#progress-card [role=tab]:has-text("Bodyweight")'); await p.waitForTimeout(300);
    heads = await p.$$eval('#progress-card .progress-table thead th', (t) => t.map((x) => x.textContent));
    assert(heads.length === 6 && /Longest hold/.test(heads.join()), 'C14 bodyweight: its existing bests: ' + heads.join());
    await p.click('#more-stats'); await p.waitForTimeout(300);
    assert(!/Recent records/.test(await p.textContent('.view-stats')), 'C15 the Recent records card is gone');
    await ctx.close();
  }
  {
    // C16 a category without data has no tab; no workouts → empty state
    const { ctx, p } = await open(browser, { data: base({ version: 15, exercises: ex, workouts: lifts }) });
    await go(p, '#stats'); await p.click('#st-tab-workouts'); await p.waitForTimeout(400);
    assert((await tabsOf(p, 'Record type')).join() === 'Barbell', 'C16 only Barbell has data → only that tab: ' + (await tabsOf(p, 'Record type')).join());
    await ctx.close();
  }
  // ===== D. Stats › Workouts: chart + table columns, More stats (moved from t80 in 1.31.0 cleanup) =====
  {
    const data = base({ version: 15, exercises: ex, workouts: [...lifts, ...run, ...push], settings: { ...base().settings, workoutRecords: { strength: ['1rm', '3x5', '4x6'], distances: [], times: [] } } });
    const { ctx, p } = await open(browser, { data });
    await go(p, '#stats'); await p.click('#st-tab-workouts'); await p.waitForTimeout(400);
    const heads = await p.$$eval('.progress-table thead th', (t) => t.map((x) => x.textContent));
    assert(heads.join('|') === 'Exercise|Best 3×5|Best 4×6|1RM', 'D1 table: a Best N×M column per tracked sets × reps, 1RM last (1.31.0): ' + heads.join('|'));
    assert(await p.locator('#wo-chart-card svg.line-chart').count() === 1 && await p.locator('#wo-more').count() === 0 && !/Cardio time/.test(await p.textContent('.view-stats')), 'D2 chart up front, the extras hidden');
    await p.click('#wo-chart-card .filter-chip:has-text("Deadlift")'); await p.waitForTimeout(300);
    assert(await p.locator('#wo-chart-card .filter-chip[aria-pressed=true]').textContent() === 'Deadlift', 'D3 the chart follows the exercise chips');
    await p.click('#more-stats'); await p.waitForTimeout(300);
    const more = await p.textContent('.view-stats');
    assert(await p.locator('#wo-more').count() === 1 && /Workout days/.test(more) && /Cardio distance/.test(more) && !/Recent records/.test(more), 'D4 More stats: workout days, cardio, type split (no Recent records card since 1.31.0)');
    assert((await p.locator('#more-stats').textContent()) === 'Fewer stats', 'D5 the button turns into Fewer stats');
    await ctx.close();
  }
  finish('t82');
  await browser.close();
})();
} catch (e) { console.log('FAIL: t82 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
// ================= from t83.js =================
{ try {
// v1.31.0 #118: the strength log form: sets × reps quick picks, weight prefilled from the last successful lift at that sets × reps, steps of 5
// (2.5 kg), "Completed all reps" / reps completed, saved as `repsDone`; failed entries and records. Phone size.
const { chromium, assert, base, open, stored, go, finish } = require('./h118.js');
const wo = (id, date, exerciseId, lines, extra = {}) => ({ id, date, exerciseId, lines, weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse(date), ...extra });
const ex = [{ id: 'sq', name: 'Squat', type: 'strength' }, { id: 'pu', name: 'Push-ups', type: 'bodyweight' }];
const hist = [
  wo('a', '2026-11-02', 'sq', [{ weight: 185, sets: 5, reps: 5 }]), wo('b', '2026-11-04', 'sq', [{ weight: 195, sets: 3, reps: 5 }]),
  wo('c', '2026-11-09', 'sq', [{ weight: 205, sets: 3, reps: 5 }]), wo('d', '2026-11-12', 'sq', [{ weight: 215, sets: 3, reps: 5 }], { repsDone: 12 }),
];
const val = (p, sel) => p.inputValue(sel);

await (async () => {
  const browser = await chromium.launch();
  {
    const { ctx, p } = await open(browser, { data: base({ version: 15, exercises: ex, workouts: hist }) });
    await go(p, '#exercise/sq');
    await p.click('#log-btn'); await p.waitForTimeout(500);
    const picks = await p.$$eval('.wk-pick', (b) => b.map((x) => x.textContent));
    assert(picks.includes('3×5') && picks.includes('5×5'), 'A1 quick picks from the tracked bests: ' + picks.join());
    assert(await val(p, '#wo-sets') === '3' && await val(p, '#wo-reps') === '5', 'A2 starts from the last workout (3 × 5)');
    assert(await val(p, '#wo-weight') === '205', 'A3 the weight is the last SUCCESSFUL 3×5 (205), not the failed 215: ' + await val(p, '#wo-weight'));
    assert((await p.textContent('.last-ok')).includes('205'), 'A4 the hint names it: ' + await p.textContent('.last-ok'));
    await p.click('.wk-pick:has-text("5×5")'); await p.waitForTimeout(200);
    assert(await val(p, '#wo-sets') === '5' && await val(p, '#wo-weight') === '185', 'A5 picking 5×5 loads the last successful 5×5 weight (185): ' + await val(p, '#wo-weight'));
    await p.click('.wk-pick:has-text("3×5")'); await p.waitForTimeout(200);
    await p.click('[aria-label="Increase Weight (lbs)"]'); await p.waitForTimeout(100);
    assert(await val(p, '#wo-weight') === '210', 'A6 + moves the weight by 5: ' + await val(p, '#wo-weight'));
    await p.fill('#wo-weight', '217'); await p.press('#wo-weight', 'Tab'); await p.waitForTimeout(150);
    assert(await val(p, '#wo-weight') === '215', 'A7 a typed 217 snaps to the 5-lb step: ' + await val(p, '#wo-weight'));
    await p.fill('#wo-weight', '212'); await p.click('[aria-label="Increase Weight (lbs)"]');
    assert(await val(p, '#wo-weight') === '215', 'A8 + from 212 goes to the next whole step (215)');
    await p.click('.wk-pick:has-text("5×5")'); await p.click('.wk-pick:has-text("3×5")'); await p.waitForTimeout(150);
    assert(await val(p, '#wo-weight') === '215', 'A9 a weight you chose yourself is not replaced when you change sets × reps');
    // fail: 3×5 = 15 reps, completed 11
    assert(await p.locator('#wo-done').count() === 0 && (await p.getAttribute('#wo-all', 'aria-checked')) === 'true', 'A10 "Completed all reps" is on by default, no reps stepper');
    await p.click('#wo-all'); await p.waitForTimeout(150);
    assert(await val(p, '#wo-done') === '14' && /14 of 15 reps/.test(await p.textContent('.wo-of')), 'A11 off: "Reps completed" starts at 14 of 15: ' + await p.textContent('.wo-of'));
    for (let i = 0; i < 3; i++) await p.click('[aria-label="Decrease Reps completed"]');
    assert(/11 of 15 reps/.test(await p.textContent('.wo-of')), 'A12 the stepper moves: ' + await p.textContent('.wo-of'));
    for (let i = 0; i < 6; i++) await p.click('[aria-label="Increase Reps completed"]');
    assert(await val(p, '#wo-done') === '14', 'A13 it cannot reach the full 15 (that is "completed all"): ' + await val(p, '#wo-done'));
    await p.fill('#wo-done', '11'); await p.dispatchEvent('#wo-done', 'input');
    await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(700);
    let st = await stored(p);
    const saved = st.workouts.find((w) => !['a', 'b', 'c', 'd'].includes(w.id));
    assert(saved && saved.repsDone === 11 && saved.lines[0].weight === 215 && saved.lines[0].sets === 3 && saved.lines[0].reps === 5, 'A14 saved with repsDone 11: ' + JSON.stringify(saved));
    assert(await p.locator('.takeover').count() === 0, 'A15 a failed lift that beats nothing is no PR (a failed 215 ties the 1RM of 215)');
    // shown in the latest-workout row
    assert((await p.textContent('.latest-workout')).includes('11 of 15 reps'), 'A16 the entry reads "11 of 15 reps"');
    // edit it: the form shows the switch off with 11; turn it on and save → repsDone removed
    await p.click('.latest-workout .wo-main'); await p.waitForTimeout(500);
    assert((await p.getAttribute('#wo-all', 'aria-checked')) === 'false' && await val(p, '#wo-done') === '11', 'A17 editing shows the failed state (11)');
    await p.click('#wo-all'); await p.waitForTimeout(150);
    await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(700);
    st = await stored(p);
    assert(st.workouts.find((w) => w.id === saved.id).repsDone === undefined, 'A18 marking it completed removes repsDone');
    await ctx.close();
  }
  {
    // B. a failed lift above the 1RM is the 1RM record; kg steps are 2.5; bodyweight keeps its form
    const { ctx, p } = await open(browser, { data: base({ version: 15, exercises: ex, workouts: [wo('a', '2026-11-02', 'sq', [{ weight: 100, sets: 3, reps: 5 }], { weightUnit: 'kg' }), wo('b', '2026-11-05', 'sq', [{ weight: 102.5, sets: 3, reps: 5 }], { weightUnit: 'kg' })], settings: { ...base().settings, weightUnit: 'kg' } }) });
    await go(p, '#exercise/sq'); await p.click('#log-btn'); await p.waitForTimeout(500);
    assert(await val(p, '#wo-weight') === '102.5', 'B1 kg: prefilled 102.5');
    await p.click('[aria-label="Increase Weight (kg)"]');
    assert(await val(p, '#wo-weight') === '105', 'B2 kg steps are 2.5: ' + await val(p, '#wo-weight'));
    await p.click('[aria-label="Increase Weight (kg)"]'); // 107.5
    await p.click('#wo-all'); // not all reps; 14 of 15
    await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(700);
    const tk = p.locator('.takeover');
    assert(await tk.count() === 1 && /1-rep max/.test(await tk.textContent()) && !/3×5/.test(await p.textContent('.takeover-msg')), 'B3 a failed 107.5 (14 of 15) is a new 1-rep max, not a 3×5: ' + (await p.textContent('.takeover-msg')));
    await ctx.close();
  }
  {
    const { ctx, p } = await open(browser, { data: base({ version: 15, exercises: ex, workouts: [wo('p', '2026-11-02', 'pu', [{ weight: null, sets: 3, reps: 10 }])] }) });
    await go(p, '#exercise/pu'); await p.click('#log-btn'); await p.waitForTimeout(500);
    assert(await p.locator('#wo-all, .wk-pick').count() === 0 && await p.locator('#wo-time').count() === 1, 'C1 bodyweight keeps its own form (no picks, no "completed all reps")');
    await ctx.close();
  }
  finish('t83');
  await browser.close();
})();
} catch (e) { console.log('FAIL: t83 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
// ================= from t85.js =================
{ try {
// v1.31.0 #116: the PR celebration: plates slam on the bar (strength), finish-line tape (cardio), a flipping counter (bodyweight), the PR stamp,
// old → new values, tap to dismiss, and a static card with Reduce Motion. Phone size.
const { chromium, assert, base, habit, open, stored, go, finish } = require('./h118.js');
const wo = (id, date, exerciseId, lines, extra = {}) => ({ id, date, exerciseId, lines, weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse(date), ...extra });
const ex = [{ id: 'dl', name: 'Deadlift', type: 'strength' }, { id: 'run', name: 'Run', type: 'cardio' }, { id: 'pu', name: 'Push-ups', type: 'bodyweight' }];
const hist = [
  wo('d1', '2026-11-02', 'dl', [{ weight: 300, sets: 1, reps: 5 }]), wo('d2', '2026-11-09', 'dl', [{ weight: 315, sets: 1, reps: 5 }]),
  wo('r1', '2026-11-02', 'run', [], { distance: 3.1, time: 1800 }), wo('r2', '2026-11-09', 'run', [], { distance: 3.1, time: 1780 }),
  wo('p1', '2026-11-02', 'pu', [{ weight: null, sets: 3, reps: 10 }]), wo('p2', '2026-11-04', 'pu', [{ weight: null, sets: 3, reps: 12 }]),
];
const settings = { ...base().settings, workoutRecords: { strength: ['1rm'], distances: [5], times: [] }, distanceUnit: 'km' };
const logLift = async (p, weight) => { await go(p, '#exercise/dl'); await p.click('#log-btn'); await p.waitForTimeout(450); await p.fill('#wo-weight', String(weight)); await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(500); };

await (async () => {
  const browser = await chromium.launch();
  {
    const { ctx, p } = await open(browser, { data: base({ version: 15, exercises: ex, workouts: hist, settings }), clock: false });
    // ===== A. strength =====
    await logLift(p, 335);
    const c = p.locator('.takeover .pr-celebration, .takeover-card.pr-celebration');
    assert(await c.count() === 1, 'A1 a new record plays the celebration instead of the plain trophy');
    assert(await p.locator('.takeover-card .barbell').count() === 1 && await p.getAttribute('.takeover-card .barbell-art', 'data-plates') === '45,45,45,10', 'A2 plates for 335 lbs on the bar (3 × 45 + 10 a side): ' + await p.getAttribute('.takeover-card .barbell-art', 'data-plates'));
    assert(await p.locator('.bb-plate.slam').count() === 4, 'A3 the plates slam on (staggered)');
    const delays = await p.$$eval('.bb-plate.slam', (g) => g.map((x) => x.style.getPropertyValue('--d')));
    assert(new Set(delays).size === 4, 'A4 each plate has its own delay: ' + delays.join());
    assert(await p.locator('.pr-stamp').count() === 1 && (await p.textContent('.pr-stamp')) === 'PR', 'A5 the PR stamp');
    const t = (await p.textContent('.takeover-card')).replace(/\s+/g, ' ');
    assert(/New 1-rep max: Deadlift 335 lbs/.test(t) && /315 lbs\s*→\s*335 lbs/.test(t), 'A6 the record is named with old → new: ' + t);
    await p.waitForTimeout(3200);
    assert(await p.locator('.takeover').count() === 1, 'A7 it stays about 3 s or more (until tapped or ~6 s)');
    await p.mouse.click(10, 300); await p.waitForTimeout(600);
    assert(await p.locator('.takeover').count() === 0, 'A8 a tap dismisses it');
    const st = await stored(p);
    assert(st.workouts.length === hist.length + 1, 'A9 the workout itself was saved');
    // ===== B. cardio =====
    await go(p, '#exercise/run'); await p.click('#log-btn'); await p.waitForTimeout(450);
    await p.fill('#wo-time', '28:00'); await p.fill('#wo-dist', '5'); await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(600);
    assert(await p.locator('.takeover-card .pr-tape').count() === 1 && /Fastest 5K/.test(await p.textContent('.takeover-msg')), 'B1 cardio: finish-line tape: ' + await p.textContent('.takeover-msg'));
    assert(/28:00/.test(await p.textContent('.pr-time')) && /29:40\s*→\s*28:00/.test((await p.textContent('.pr-list-lines')).replace(/\s+/g, ' ')), 'B2 time and old → new');
    await p.keyboard.press('Escape'); await p.waitForTimeout(500);
    await ctx.close();
  }
  {
    // D. bodyweight record, and Reduce Motion
    const { ctx, p } = await open(browser, { data: base({ version: 15, exercises: ex, workouts: hist, settings }), clock: false });
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await go(p, '#exercise/pu'); await p.click('#log-btn'); await p.waitForTimeout(450);
    await p.fill('[data-f=reps] input', '20'); await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(600);
    assert(await p.locator('.takeover-card.pr-celebration.static').count() === 1, 'D1 Reduce Motion: a static card');
    assert(await p.locator('.pr-flip.flat').count() === 1 && (await p.textContent('.pr-flip-new')) === '60', 'D2 bodyweight: the new count (3 × 20 = 60 reps in a day): ' + await p.textContent('.pr-flip'));
    const anim = await p.$eval('.pr-stamp', (e) => getComputedStyle(e).animationName);
    assert(anim === 'none', 'D3 no animation with Reduce Motion: ' + anim);
    await ctx.close();
  }
  {
    // E. motion on: the flip counter animates old → new and the stamp has an animation
    const { ctx, p } = await open(browser, { data: base({ version: 15, exercises: ex, workouts: hist, settings }), clock: false });
    await go(p, '#exercise/pu'); await p.click('#log-btn'); await p.waitForTimeout(450);
    await p.fill('[data-f=reps] input', '20'); await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(500);
    const info = await p.evaluate(() => ({ stamp: getComputedStyle(document.querySelector('.pr-stamp')).animationName, old: document.querySelector('.pr-flip-old')?.textContent, nw: document.querySelector('.pr-flip-new')?.textContent }));
    assert(info.stamp === 'stampIn' && info.old === '36' && info.nw === '60', 'E1 flip counter old 36 → new 60 with the stamp animating: ' + JSON.stringify(info));
    await ctx.close();
  }
  {
    // F. a habit switched from X/week to No goal keeps its stored schedule but Today ignores it (#120)
    const nog = { ...habit('hn', 'Walk dog', { order: 1 }), schedule: { type: 'perWeek', times: 3 }, goal: { type: 'none' } };
    const wk = { ...habit('hw', 'Gym', { order: 2 }), schedule: { type: 'perWeek', times: 3 } };
    const { ctx, p } = await open(browser, { data: base({ version: 15, habits: [nog, wk] }) });
    await go(p, '#today');
    const rows = await p.$$eval('.habit-row', (e) => e.map((x) => `${x.dataset.id}:${x.classList.contains('weekly')}:${/left this week/.test(x.textContent)}`));
    assert(rows.join() === 'hn:false:false,hw:true:true' || rows.slice().sort().join() === 'hn:false:false,hw:true:true', 'F1 no-goal habit: no "left this week", no .weekly (a real X/week habit still has both): ' + rows.join());
    assert((await stored(p)).habits.find((x) => x.id === 'hn').schedule.type === 'perWeek', 'F2 the stored schedule is kept');
    await ctx.close();
  }
  finish('t85');
  await browser.close();
})();
} catch (e) { console.log('FAIL: t85 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
// ================= from t91.js =================
{ try {
// v1.35.0 #147: Workouts tab Exercises / History switch: remembered choice, month headings, lazy loading beyond 30,
// date-range chips + Custom sheet, category filter, count line, empty state, PR badges and the row menu as in the exercise history. Phone size.
const { chromium, assert, base, open, go, hold, finish } = require('./h118.js');
const wo = (id, date, exerciseId, lines, extra = {}) => ({ id, date, exerciseId, lines, weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse(date) + Number(String(id).replace(/\D/g, '') || 0), ...extra });
const ex = [{ id: 'sq', name: 'Squat', type: 'strength', implement: 'barbell', archived: false, createdAt: 1 }, { id: 'run', name: 'Run', type: 'cardio', archived: false, createdAt: 1 }];
// Today is 2026-11-18. 70 squats: every 2 days going back from Nov 17, plus 3 runs and a time-logged squat.
const days = (n) => { const d = new Date(2026, 10, 17 - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const sq = Array.from({ length: 70 }, (_, i) => wo('s' + i, days(i * 2), 'sq', [{ weight: 100 + (69 - i), sets: 3, reps: 5 }]));
const runs = [wo('r1', '2026-11-16', 'run', [], { distance: 3, time: 1500 }), wo('r2', '2026-10-02', 'run', [], { distance: 5, time: 2400 }), wo('r3', '2026-01-05', 'run', [], { distance: 2, time: 900 })];
const all = [...sq, ...runs];
/** Swipe a workout card left past the delete threshold (#169). */
const swipeDel = async (p, sel) => {
  await p.evaluate((sel) => {
    const el = document.querySelector(sel), r = el.getBoundingClientRect();
    const x0 = r.right - 20, y0 = r.top + r.height / 2;
    const mk = (x, y) => new Touch({ identifier: 9, target: el, clientX: x, clientY: y });
    const fire = (t, x, y, l = true) => el.dispatchEvent(new TouchEvent(t, { bubbles: true, cancelable: true, touches: l ? [mk(x, y)] : [], changedTouches: [mk(x, y)] }));
    fire('touchstart', x0, y0); for (let i = 1; i <= 5; i++) fire('touchmove', x0 - 60 * i, y0); fire('touchend', x0 - 300, y0, false);
  }, sel);
  await p.waitForTimeout(400);
};

const txt = (p, sel) => p.textContent(sel).then((t) => t.replace(/\s+/g, ' ').trim());
const rows = (p) => p.locator('.wo-history-list .wo-entry').count();

await (async () => {
  const browser = await chromium.launch();
  {
    const { ctx, p } = await open(browser, { data: base({ version: 17, exercises: ex, workouts: all }) });
    await go(p, '#workouts');
    assert(await p.locator('.wo-switch').count() === 1 && await p.locator('.ex-tile').count() === 2 && await p.locator('.wo-history-list').count() === 0, 'A1 the Workouts tab opens on Exercises (the tiles) with the switch on top');
    await p.click('.wo-switch button:has-text("History")'); await p.waitForTimeout(500);
    assert(await p.locator('.ex-grid').count() === 0 && await p.locator('.wo-history-list').count() === 1, 'A2 History replaces the tiles');
    await p.reload(); await p.waitForTimeout(800);
    assert(await p.locator('.wo-history-list').count() === 1 && (await p.getAttribute('.wo-switch button:has-text("History")', 'aria-checked')) === 'true', 'A3 the choice is remembered on this device (survives a reload)');
    assert(await txt(p, '.wo-count') === '73 workouts', 'A4 the count line: ' + await txt(p, '.wo-count'));
    // ===== B. order, month headings, lazy loading =====
    assert(await rows(p) === 30, 'B1 the first 30 entries are rendered: ' + await rows(p));
    const heads = await p.$$eval('.wo-month', (e) => e.map((x) => x.textContent));
    assert(heads[0] === 'Nov 2026' && heads[1] === 'Oct 2026' && heads.every((x) => /^[A-Z][a-z]{2} \d{4}$/.test(x)), 'B2 month headings with short month names: ' + heads.join());
    assert((await p.evaluate(() => getComputedStyle(document.querySelector('.wo-month')).position)) === 'sticky', 'B3 the headings are sticky');
    const ids = await p.$$eval('.wo-history-list .wo-entry', (e) => e.map((x) => x.dataset.id));
    assert(ids[0] === 's0' && ids[1] === 'r1' && ids[2] === 's1', 'B4 newest first (Nov 17, Nov 16, Nov 15): ' + ids.slice(0, 3).join());
    assert(await txt(p, '.wo-history-list .wo-entry .wo-title') === 'Squat🏆' || (await txt(p, '.wo-history-list .wo-entry .wo-title')).startsWith('Squat'), 'B5 rows show the exercise name (showName)');
    await p.evaluate(() => document.querySelector('.wo-sentinel').scrollIntoView());
    await p.waitForTimeout(500);
    assert(await rows(p) === 60, 'B6 scrolling to the end loads the next 30 (60): ' + await rows(p));
    const keep = await p.evaluate(() => { window.__mark = document.querySelector('.wo-history-list .wo-entry'); return true; });
    await p.evaluate(() => document.querySelector('.wo-sentinel').scrollIntoView()); await p.waitForTimeout(500);
    assert(await rows(p) === 73 && await p.evaluate(() => window.__mark === document.querySelector('.wo-history-list .wo-entry')) && await p.locator('.wo-sentinel:not([hidden])').count() === 0, 'B7 the rest loads (73) without re-rendering what was there; the sentinel goes');
    // a month group continues across batches (one heading per month)
    const heads2 = await p.$$eval('.wo-month', (e) => e.map((x) => x.textContent));
    assert(new Set(heads2).size === heads2.length, 'B8 a month is not repeated across batches: ' + heads2.join());
    // ===== C. PR badges, row tap, menu =====
    assert(await p.locator('.wo-history-list .pr-badge').count() > 0, 'C1 PR badges show as in the exercise history');
    await p.click('.wo-history-list .wo-entry >> nth=0 >> .wo-main'); await p.waitForTimeout(500);
    assert((await p.textContent('.sheet-title')) === 'Edit workout', 'C2 tapping a row opens it for editing');
    await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    await hold(p, '.wo-history-list .wo-entry:first-child .wo-main'); await p.waitForTimeout(400);
    assert(await p.locator('.sheet').count() >= 1 && /Edit|Delete/.test(await txt(p, '.sheet')), 'C3 long-press opens the workout menu');
    await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    // ===== D. ranges =====
    await go(p, '#workouts');
    await p.click('.wo-range[data-range="30"]'); await p.waitForTimeout(400);
    const n30 = await rows(p);
    assert(n30 === 16 && await txt(p, '.wo-count') === `${n30} workouts in range` && (await p.getAttribute('.wo-range[data-range="30"]', 'aria-pressed')) === 'true', 'D1 30 days (15 squats + the Nov 16 run): ' + n30 + ' ' + await txt(p, '.wo-count'));
    await p.click('.wo-range[data-range="90"]'); await p.waitForTimeout(400);
    const n90 = await rows(p);
    assert(n90 === 30 && await txt(p, '.wo-count') === '47 workouts in range', 'D2 90 days: 47 in range, 30 shown first: ' + n90 + ' ' + await txt(p, '.wo-count'));
    await p.click('.wo-range[data-range="year"]'); await p.waitForTimeout(400);
    assert(await txt(p, '.wo-count') === '73 workouts in range', 'D3 this year: ' + await txt(p, '.wo-count'));
    await p.click('.wo-range[data-range="custom"]'); await p.waitForTimeout(450);
    assert((await p.textContent('.sheet-title')) === 'Custom range' && await p.locator('#wo-from').count() === 1 && await p.locator('#wo-to').count() === 1, 'D4 Custom opens a sheet with From / To');
    await p.fill('#wo-from', '2026-11-10'); await p.fill('#wo-to', '2026-11-01');
    await p.click('#wo-range-apply'); await p.waitForTimeout(200);
    assert(/after the end date/.test(await txt(p, '.sheet .form-error')), 'D5 From after To is refused');
    await p.fill('#wo-from', '2026-11-01'); await p.fill('#wo-to', '2026-11-10');
    await p.click('#wo-range-apply'); await p.waitForTimeout(500);
    const cids = await p.$$eval('.wo-history-list .wo-entry', (e) => e.map((x) => x.dataset.id));
    assert(await txt(p, '.wo-count') === `${cids.length} workouts in range` && cids.length === 5 && cids.every((id) => id.startsWith('s')) && (await txt(p, '.wo-range[data-range="custom"]')).includes('Nov 1') && (await txt(p, '.wo-range[data-range="custom"]')).includes('Nov 10'), 'D6 custom Nov 1–Nov 10: five squats, the chip shows the dates: ' + cids.join() + ' ' + await txt(p, '.wo-range[data-range="custom"]'));
    // ===== E. category filter + empty state =====
    await p.click('.wo-range[data-range="all"]'); await p.waitForTimeout(400);
    await p.click('.cat-tabs button:has-text("Cardio")'); await p.waitForTimeout(400);
    assert(await rows(p) === 3 && await txt(p, '.wo-count') === '3 workouts' && await p.locator('.wo-history-list .wo-entry .wo-title:has-text("Run")').count() === 3, 'E1 the category tab filters History (Cardio: 3 runs)');
    await p.click('.wo-range[data-range="30"]'); await p.waitForTimeout(400);
    assert(await rows(p) === 1 && await txt(p, '.wo-count') === '1 workout in range', 'E2 category + range combine, singular count: ' + await txt(p, '.wo-count'));
    await p.click('.wo-range[data-range="custom"]'); await p.waitForTimeout(400);
    await p.fill('#wo-from', '2026-06-01'); await p.fill('#wo-to', '2026-06-30'); await p.click('#wo-range-apply'); await p.waitForTimeout(500);
    assert(await p.locator('.wo-history-list').count() === 0 && /No workouts in this range/.test(await txt(p, '.wo-history-panel')) && await txt(p, '.wo-count') === '0 workouts in range', 'E3 an empty range shows the empty state');
    // after a re-render (a delete elsewhere) the filters are kept
    await p.click('.wo-range[data-range="all"]'); await p.waitForTimeout(300);
    await swipeDel(p, '.wo-history-list .wo-entry'); await p.waitForTimeout(500);
    assert(await rows(p) === 2 && await txt(p, '.wo-count') === '2 workouts', 'E4 deleting (with Undo) re-renders with the same filter: ' + await rows(p));
    await p.click('.wo-switch button:has-text("Exercises")'); await p.waitForTimeout(400);
    assert(await p.locator('.ex-tile').count() >= 1 && await p.locator('.wo-history-list').count() === 0, 'E5 back to Exercises: the tiles');
    await ctx.close();
  }
  finish('t91');
  await browser.close();
})();
} catch (e) { console.log('FAIL: t91 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
})();
