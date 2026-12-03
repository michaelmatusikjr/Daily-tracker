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

(async () => {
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
