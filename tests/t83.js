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

(async () => {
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
