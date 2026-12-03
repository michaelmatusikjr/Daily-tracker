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

(async () => {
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
