// 3.8.0 review release 2 (issues 1, 7, 13, 14, 15, 21): switches, sheets and heatmap layout need real rendering, so a browser.
const { chromium, assert, habit, base, open, stored, go, finish } = require('./h118.js');
const wo = (id, date, exerciseId, lines, extra = {}) => ({ id, date, exerciseId, lines, weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse(date), ...extra });
const ex = [
  { id: 'sq', name: 'Squat', type: 'strength', implement: 'barbell', archived: false, createdAt: 1 },
  { id: 'run', name: 'Run', type: 'cardio', archived: false, createdAt: 2 },
];
const linked = (s, id) => (s.settings.workoutHabit || []).some((l) => l.habitId === id);

(async () => {
  const browser = await chromium.launch();

  // ===== A: habit details (issues 1, 15) =====
  {
    const data = base({ habits: [habit('h1', 'Stretch', { createdAt: '2026-11-10' })], logs: { h1: { '2026-11-12': 1 } } });
    const { ctx, p } = await open(browser, { data, hash: '#habit/h1' });
    assert(await p.locator('#wo-link[role=switch]').count() === 1 && (await p.textContent('.wo-link-card')).includes('Linked to workouts'), 'A1 habit details has a "Linked to workouts" switch');
    await p.click('#wo-link'); await p.waitForTimeout(300);
    assert(linked(await stored(p), 'h1') && await p.getAttribute('#wo-link', 'aria-checked') === 'true', 'A2 turning it on links the habit to workouts');
    await p.click('#wo-link'); await p.waitForTimeout(300);
    assert(!linked(await stored(p), 'h1'), 'A3 turning it off removes the link');
    const pre = await p.locator('.mc-day.pre').count();
    assert(pre >= 9 && (await p.getAttribute('.mc-day.pre >> nth=0', 'aria-label')).includes('before this habit started'), 'A4 month days before the habit started are blank: ' + pre);
    assert((await p.textContent('.heatmap-card .section-head')).includes('1 completion') && !(await p.textContent('.heatmap-card')).includes('1 completions'), 'A5 heatmap reads "1 completion"');
    const fit = await p.evaluate(() => document.querySelector('.heatmap').getBoundingClientRect().right <= document.documentElement.clientWidth && !document.querySelector('.heatmap-scroll'));
    assert(fit && (await p.textContent('.heatmap-card .section-title')) === 'Past 6 months', 'A6 the heatmap fits the phone screen with no sideways scrolling');
    assert(await p.locator('.heatmap .hm.pre').count() > 100, 'A7 heatmap squares before the habit started are blank');
    await ctx.close();
  }
  {
    const { ctx, p } = await open(browser, { data: base() });
    await p.evaluate(async () => { const A = await import('./js/actions.js'); A.seedExamples(); }); await p.waitForTimeout(300);
    const s = await stored(p);
    const w = s.habits.find((x) => x.name === 'Workout');
    assert(w && linked(s, w.id), 'A8 the example Workout habit comes linked to workouts');
    await ctx.close();
  }

  // ===== B: exercise type picker (issue 13) and category chips (issue 21) =====
  {
    const { ctx, p } = await open(browser, { data: base({ exercises: ex, workouts: [wo('w1', '2026-11-16', 'sq', [{ weight: 135, sets: 3, reps: 5 }])] }) });
    await go(p, '#workouts');
    assert(await p.locator('.cat-chips').count() === 0, 'B1 one category: no category chips');
    await p.click('[aria-label="Manage exercises"]'); await p.waitForTimeout(350);
    await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(350);
    await p.fill('.sheet input[aria-label="Exercise name"]', 'Goblet squat'); await p.locator('.sheet input[aria-label="Exercise name"]').dispatchEvent('change'); await p.waitForTimeout(200);
    assert(await p.locator('.sheet .cat-pick[data-cat=kettlebell][aria-pressed=true]').count() === 1, 'B2 the equipment is picked from the name (Goblet squat: Kettlebell)');
    await p.click('.sheet .cat-pick[data-cat=cardio]'); await p.waitForTimeout(150);
    assert(await p.locator('.sheet .impl-picks').count() === 0, 'B3 Cardio hides the equipment choices');
    await p.keyboard.press('Escape'); await p.waitForTimeout(350);
    await ctx.close();
  }
  {
    const { ctx, p } = await open(browser, { data: base({ exercises: ex, workouts: [wo('w1', '2026-11-16', 'sq', [{ weight: 135, sets: 3, reps: 5 }]), wo('r1', '2026-11-17', 'run', [], { distance: 1, time: 600 })] }) });
    await go(p, '#workouts');
    const chips = await p.$$eval('.cat-chips .chip', (c) => c.map((x) => x.textContent.trim()));
    assert(chips.join() === 'All,Barbell,Cardio' && await p.getAttribute('.cat-chips .chip >> nth=0', 'aria-pressed') === 'true', 'B4 two categories: All, Barbell and Cardio chips: ' + chips.join());
    await p.click('.cat-chips .chip:has-text("Cardio")'); await p.waitForTimeout(250);
    assert((await p.$$eval('.ex-tile-name', (t) => t.map((x) => x.textContent))).join() === 'Run', 'B5 the Cardio chip shows only cardio');
    await ctx.close();
  }

  // ===== C: Complete workout (issue 14) =====
  {
    const { ctx, p } = await open(browser, { data: base({ exercises: ex, workouts: [wo('w1', '2026-11-16', 'sq', [{ weight: 45, sets: 2, reps: 5 }])] }) });
    await go(p, '#exercise/sq');
    await p.evaluate(() => { Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => ({ release() {}, addEventListener() {} }) } }); });
    await p.click('#start-btn'); await p.waitForTimeout(450);
    await p.click('#start-go'); await p.waitForTimeout(700);
    assert(await p.locator('.aw .aw-complete.early').count() === 1, 'C1 Complete workout starts small');
    await p.click('.aw-complete'); await p.waitForTimeout(300);
    assert((await p.textContent('.sheet-title')) === 'Finish workout' && /Did you finish all \d+ reps\?/.test(await p.textContent('.fin-q')), 'C2 Complete asks only whether all reps were done');
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    assert(await p.locator('.aw').count() === 1, 'C3 saying no keeps the workout going');
    for (let i = 0; i < 25 && await p.locator('.aw-complete.early').count(); i++) { await p.click('#aw-next'); await p.waitForTimeout(80); }
    assert(await p.locator('.aw-complete:not(.early)').count() === 1, 'C4 on the last set Complete workout is full size');
    await ctx.close();
  }

  await browser.close();
  finish('t127');
})();
