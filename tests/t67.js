// v1.24.0: workout records settings (#83), several habits checked off by a workout (#84) + migration of the old single habit,
// the first-run setup (#85), the calendar drawer easing (#86) and Profiles inside Account & sync (#87). Phone size.
const { chromium, assert, habit, base, open, stored, go, finish, errs, TODAY } = require('./h118.js');
const URL = 'http://127.0.0.1:8080/';
const lift = (id, date, lines) => ({ id, date, exerciseId: 'sq', lines, weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse(date) });
const run = (id, date, distance, time) => ({ id, date, exerciseId: 'run', lines: [], weightUnit: 'lb', time, distance, distanceUnit: 'mi', note: '', createdAt: Date.parse(date) });
const exercises = [{ id: 'sq', name: 'Squat', type: 'strength' }, { id: 'run', name: 'Run', type: 'cardio' }];
const wk = (extra = {}) => base({ exercises, ...extra });

(async () => {
  const browser = await chromium.launch();

  // ===== A. #83 records settings =====
  {
    const workouts = [
      lift('w1', '2026-11-01', [{ weight: 185, sets: 3, reps: 5 }]),
      lift('w2', '2026-11-05', [{ weight: 195, sets: 5, reps: 5 }]), // 5x5 (and 3x5) at 195
      lift('w3', '2026-11-09', [{ weight: 215, sets: 1, reps: 1 }]), // 1RM
      run('r1', '2026-11-02', 3.1, 1800), run('r2', '2026-11-06', 3.1, 1740), // a 5K, faster later
      run('r3', '2026-11-03', 3, 1620), run('r4', '2026-11-07', 3, 1560), // 3 mi, faster later
      run('r5', '2026-11-04', 3.2, 1800), run('r6', '2026-11-08', 3.5, 1800), // 30 min, farther later
    ];
    const { ctx, p } = await open(browser, { data: wk({ workouts }) });
    // The default is today's behaviour.
    const d = await p.evaluate(async () => {
      const S = await import('./js/store.js'); const W = await import('./js/workouts.js');
      const st = S.getState();
      const sq = W.computeRecords(st, 'sq'), rn = W.computeRecords(st, 'run');
      const kinds = (r) => [...r.records.entries()].map(([id, l]) => id + ':' + l.map((x) => x.kind).join('+')).sort().join(' ');
      return { prefs: st.settings.workoutRecords, sq: kinds(sq), rn: kinds(rn), bests: sq.summary.bests.map((b) => b.id), dist: Object.keys(rn.summary.distances).sort().join() };
    });
    assert(JSON.stringify(d.prefs.strength) === '["1rm","3x5"]' && d.prefs.distances.length === 3 && d.prefs.times.length === 0, 'A1 default = 1-rep max, 3×5, the miles distances (1.29.0), no times: ' + JSON.stringify(d.prefs));
    assert(d.bests.join() === '1rm,3x5' && !/5x5/.test(d.sq) && /w2:3x5/.test(d.sq) && /w3:1rm/.test(d.sq), 'A2 default strength records unchanged: ' + d.sq);
    assert(d.dist === '' && !/5k/.test(d.rn) && !/farthest|t1800/.test(d.rn), 'A3 default cardio records (miles defaults: no 5K): ' + d.rn);
    // Settings page
    await go(p, '#settings/workouts');
    const checked = await p.$$eval('#rec-strength .set-pick', (b) => b.map((x) => x.dataset.best + ':' + x.getAttribute('aria-checked')));
    assert(checked.join() === '1rm:true', 'A4 strength: a 1-rep max switch: ' + checked.join());
    await p.fill('#rec-sets', '5'); await p.fill('#rec-reps', '5'); await p.click('#rec-sets-add'); await p.waitForTimeout(300);
    await p.click('#rec-strength .rec-chip[data-best="3x5"] button'); await p.waitForTimeout(300);
    assert(JSON.stringify((await stored(p)).settings.workoutRecords.strength) === '["1rm","5x5"]', 'A5 adding 5×5 and removing 3×5 is saved');
    // Records shown follow the settings
    await go(p, '#exercise/sq');
    const t = await p.textContent('.section:has(.section-title:has-text("Records")) .stat-grid');
    assert(t.includes('1-rep max') && t.includes('5×5 max') && !t.includes('3×5 max'), 'A6 the exercise page shows only the chosen bests: ' + t.replace(/\s+/g, ' '));
    const r5 = await p.evaluate(async () => { const W = await import('./js/workouts.js'); const S = await import('./js/store.js'); return [...W.computeRecords(S.getState(), 'sq').records.values()].flat().map((x) => x.kind).sort().join(); });
    assert(r5.includes('5x5') && !r5.includes('3x5') && r5.includes('1rm'), 'A7 records (and 🏆) follow the settings: ' + r5);
    // Cardio: add a distance and a time
    await go(p, '#settings/workouts');
    await p.fill('#rec-dist', '3'); await p.click('#rec-dist-add'); await p.waitForTimeout(300);
    assert(await p.locator('#rec-dist-block .rec-chip:has-text("3 mi")').count() === 1, 'A8 an added distance shows as a chip');
    await p.fill('#rec-dist', '3'); await p.click('#rec-dist-add'); await p.waitForTimeout(300);
    assert(/already tracked/.test(await p.textContent('#rec-dist-block')), 'A9 a duplicate is refused with a message');
    await p.fill('#rec-dist', 'abc'); await p.click('#rec-dist-add'); await p.waitForTimeout(300);
    assert(/greater than 0/.test(await p.textContent('#rec-dist-block')), 'A10 a bad distance is refused');
    await p.fill('#rec-time', '30'); await p.click('#rec-time-add'); await p.waitForTimeout(300);
    assert(await p.locator('#rec-time-block .rec-chip:has-text("30 min")').count() === 1, 'A11 an added time shows as a chip');
    await p.click('#rec-dist-block .rec-chip[data-km] [aria-label="Stop tracking 2 mi"]'); await p.waitForTimeout(300);
    const w = (await stored(p)).settings.workoutRecords;
    assert(w.distances.length === 3 && w.times.length === 1 && w.times[0] === 1800 && !w.distances.some((k) => Math.abs(k - 3.218688) < 0.01), 'A12 3 distances (3 mi added, 2 mi removed), 1 time: ' + JSON.stringify(w));
    const c = await p.evaluate(async () => { const W = await import('./js/workouts.js'); const S = await import('./js/store.js'); const r = W.computeRecords(S.getState(), 'run'); return { kinds: [...r.records.values()].flat().map((x) => x.kind + '=' + x.value).sort().join(), farthest: Object.values(r.summary.farthest).map((f) => f.dist).join() }; });
    assert(/d4828=26:00/.test(c.kinds) && /t1800=3\.5 mi/.test(c.kinds) && !/5k/.test(c.kinds), 'A13 custom distance and time records are computed (fastest 3 mi, farthest in 30 min): ' + c.kinds);
    await go(p, '#exercise/run');
    const rt = await p.textContent('.dist-records');
    assert(rt.includes('3 mi') && !rt.includes('5K') && rt.includes('30 min') && rt.includes('3.5 mi'), 'A14 the cardio records card follows the settings: ' + rt.replace(/\s+/g, ' '));
    await ctx.close();
  }

  // ===== B. #89 one habit + workout types (fixes #84), and the migration of the old single habit =====
  {
    const habits = [habit('h1', 'Exercise', { order: 1 }), habit('h2', 'Move', { order: 2 }), habit('h3', 'Count', { order: 3, goal: { type: 'count', target: 3, unit: '' } }), habit('h4', 'Bible', { order: 4, bible: { plan: 'canonical', start: TODAY, mode: 'any' } })];
    const { ctx, p } = await open(browser, { data: wk({ habits, settings: { onboarded: true, theme: 'light', weekStart: 1, timeFormat: '12', notifications: false, workoutHabit: { habitId: 'h1', filter: 'any' } } }) });
    const wh = (await p.evaluate(async () => (await import('./js/store.js')).getState().settings.workoutHabit));
    assert(JSON.stringify(wh) === '[{"habitId":"h1","types":["strength","bodyweight","cardio"]}]', 'B1 the old single habit + filter becomes line 1: ' + JSON.stringify(wh));
    await go(p, '#settings/workouts');
    const boxes = await p.$$eval('#wh-habit-0 option', (b) => b.map((x) => x.value + ':' + x.selected));
    assert(boxes.join() === ':false,h1:true,h2:false', 'B2 the habit dropdown offers check-off habits (not count or plan habits): ' + boxes.join());
    await p.selectOption('#wh-habit-0', 'h2'); await p.waitForTimeout(300);
    assert((await stored(p)).settings.workoutHabit[0].habitId === 'h2', 'B3 picking another habit replaces the link');
    await p.selectOption('#wh-habit-0', 'h1'); await p.waitForTimeout(300);
    await p.evaluate(async () => { const A = await import('./js/actions.js'); A.saveWorkout({ date: '2026-11-18', exerciseId: 'run', lines: [], weightUnit: 'lb', time: 1200, distance: 2, distanceUnit: 'mi', note: '' }); });
    let s = await stored(p);
    assert(s.logs.h1?.['2026-11-18'] === 1 && s.autoHabit.h1?.['2026-11-18'] && !s.logs.h2?.['2026-11-18'], 'B4 logging a workout checks the one linked habit');
    // A day checked by hand stays when the link is cleared; the checks the workout made go.
    await p.evaluate(async () => (await import('./js/actions.js')).setHabitValue('h1', '2026-11-17', 1));
    await p.selectOption('#wh-habit-0', ''); await p.waitForTimeout(300);
    s = await stored(p);
    assert(!s.logs.h1?.['2026-11-18'] && s.logs.h1?.['2026-11-17'] === 1 && s.settings.workoutHabit[0].habitId === null, 'B5 clearing the link removes only the checks the workout made');
    await p.evaluate(async () => (await import('./js/actions.js')).setWorkoutLineHabit(0, 'h1'));
    await p.evaluate(async () => { const S = await import('./js/store.js'); (await import('./js/actions.js')).deleteWorkout(S.getState().workouts[0].id); });
    await p.evaluate(async () => (await import('./js/actions.js')).setArchived('h1', true));
    assert((await stored(p)).settings.workoutHabit[0].habitId === null, 'B7 archiving the linked habit clears the link');
    await ctx.close();
  }

  // ===== C. #85 first-run setup =====
  const fresh = async (flag) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
    if (flag) await ctx.addInitScript(() => localStorage.setItem('dailyTracker:firstRunTest', '1'));
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    await p.goto(URL); await p.waitForTimeout(800);
    return { ctx, p };
  };
  const deviceOnly = async (p) => { await p.click('#ob-device-only'); await p.waitForTimeout(500); await p.click('.sheet-root.open .btn.primary'); await p.waitForTimeout(700); };
  {
    const { ctx, p } = await fresh(false);
    await deviceOnly(p);
    assert(await p.locator('.ob-firstrun').count() === 0 && await p.locator('.onboarding').count() === 1, 'C1 browser automation skips the setup form unless the test flag is set (the welcome tour comes straight away)');
    await ctx.close();
  }
  {
    const { ctx, p } = await fresh(true);
    await deviceOnly(p);
    assert(await p.locator('.ob-firstrun').count() === 1 && await p.getAttribute('.ob-firstrun', 'data-step') === 'reminders', 'C2 with the flag, “Use without an account” leads to the setup form (habit reminders first)');
    await p.click('.ob-firstrun .segmented button:has-text("15 min")'); await p.click('#fr-next'); await p.waitForTimeout(250);
    assert(await p.getAttribute('.ob-firstrun', 'data-step') === 'workouts', 'C3 next step: workouts');
    await p.click('.ob-firstrun .segmented button:has-text("kg")'); await p.click('.ob-firstrun .segmented button:has-text("km")');
    await p.click('.ob-firstrun .set-pick[data-best="5x5"]'); await p.click('#fr-next'); await p.waitForTimeout(250);
    assert(await p.getAttribute('.ob-firstrun', 'data-step') === 'weather', 'C4 next step: weather (1.29.0)');
    await p.click('#fr-next'); await p.waitForTimeout(250);
    assert(await p.getAttribute('.ob-firstrun', 'data-step') === 'week', 'C4b then week start');
    await p.click('.ob-firstrun .segmented button:has-text("Sunday")'); await p.click('#fr-next'); await p.waitForTimeout(250);
    assert(await p.getAttribute('.ob-firstrun', 'data-step') === 'look' && await p.textContent('#fr-next') === 'Done', 'C5 last step: appearance, with Done');
    await p.click('.ob-firstrun .segmented button:has-text("Dark")'); await p.click('.ob-firstrun .swatch[aria-label="Teal"]');
    await p.click('#fr-next'); await p.waitForTimeout(700);
    assert(await p.locator('.ob-firstrun').count() === 0 && await p.locator('.onboarding').count() === 1, 'C6 Done leads on to the welcome tour');
    const ids = await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:profiles')).activeId);
    const s = await p.evaluate((i) => JSON.parse(localStorage.getItem('dailyTracker:data:' + i)), ids);
    assert(s.settings.habitWarnDefault === 15 && s.settings.weightUnit === 'kg' && s.settings.distanceUnit === 'km' && s.settings.workoutRecords.strength.includes('5x5') && s.settings.weekStart === 0 && s.settings.theme === 'dark' && s.settings.accent === 'teal', 'C7 the answers are saved as settings: ' + JSON.stringify({ w: s.settings.habitWarnDefault, u: s.settings.weightUnit, d: s.settings.distanceUnit, r: s.settings.workoutRecords.strength, ws: s.settings.weekStart, t: s.settings.theme, a: s.settings.accent }));
    await ctx.close();
  }
  {
    const { ctx, p } = await fresh(true);
    await deviceOnly(p);
    await p.click('#fr-skip-all'); await p.waitForTimeout(600);
    assert(await p.locator('.ob-firstrun').count() === 0 && await p.locator('.onboarding').count() === 1, 'C8 Skip all goes to the welcome tour');
    const ids = await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:profiles')).activeId);
    const st = await p.evaluate((i) => JSON.parse(localStorage.getItem('dailyTracker:data:' + i)) || {}, ids);
    assert(!st.settings || (st.settings.weightUnit !== 'kg' && st.settings.weekStart === 0), 'C9 nothing is changed when skipped, except weeks default to Sunday (1.32.0)');
    await ctx.close();
  }
  {
    const { ctx, p } = await fresh(true);
    await deviceOnly(p);
    for (let i = 0; i < 4; i++) { await p.click('#fr-skip-step'); await p.waitForTimeout(200); }
    assert(await p.getAttribute('.ob-firstrun', 'data-step') === 'look', 'C10 every step can be skipped on its own');
    await p.click('#fr-next'); await p.waitForTimeout(500);
    assert(await p.locator('.onboarding:not(.ob-firstrun)').count() === 1, 'C11 …and the last one finishes the form');
    await ctx.close();
  }
  {
    // Existing users never see it, even with the flag set.
    const { ctx, p } = await open(browser, { data: wk({ habits: [habit('h1', 'Water')] }) });
    await p.evaluate(() => localStorage.setItem('dailyTracker:firstRunTest', '1'));
    await p.reload(); await p.waitForTimeout(1500);
    assert(await p.locator('.ob-firstrun').count() === 0, 'C12 an existing (onboarded) profile never gets the form');
    const r = await p.evaluate(async () => { const F = await import('./js/firstRun.js'); const S = await import('./js/store.js'); let called = 0; F.runFirstSetup(() => { called++; }); const a = called; S.update((s) => { s.settings.onboarded = false; }); F.runFirstSetup(() => { called++; }); return { a, called, shown: !!document.querySelector('.ob-firstrun') }; });
    assert(r.a === 1 && r.called === 2 && !r.shown, 'C13 a profile that already has data is skipped even when not onboarded (a sign-in that downloaded profiles)');
    await ctx.close();
  }

  // ===== D. #86 the calendar drawer eases in and out, both ways =====
  {
    const { ctx, p } = await open(browser, { data: base({ habits: [habit('h1', 'Water')] }) });
    await p.evaluate(() => {
      window.__anims = [];
      const orig = Element.prototype.animate;
      Element.prototype.animate = function (kf, opts) { window.__anims.push({ cls: this.className, easing: opts && opts.easing, duration: opts && opts.duration }); return orig.call(this, kf, opts); };
    });
    await p.click('.cal-grab'); await p.waitForTimeout(700);
    const open1 = await p.evaluate(() => window.__anims.slice());
    assert(open1.length >= 1 && open1.every((a) => /cubic-bezier\(\.45, 0, \.2, 1\)/.test(a.easing)), 'D1 opening: the header animates with the ease-in-out curve: ' + JSON.stringify(open1));
    const css = await p.evaluate(() => getComputedStyle(document.querySelector('.cal-panel')).animationTimingFunction);
    assert(/cubic-bezier\(0\.45, 0, 0\.2, 1\)/.test(css), 'D2 the panel’s own fade uses the same curve: ' + css);
    await p.evaluate(() => { window.__anims.length = 0; });
    await p.click('.cal-grab'); await p.waitForTimeout(150);
    const closing = await p.evaluate(() => window.__anims.slice());
    assert(closing.length >= 2 && closing.every((a) => /cubic-bezier\(\.45, 0, \.2, 1\)/.test(a.easing)), 'D3 closing: the header and the panel both ease (not just opening): ' + JSON.stringify(closing));
    assert(await p.locator('.cal-panel[aria-hidden="true"]').count() <= 1, 'D4 the fading copy is cleaned up');
    await p.waitForTimeout(600);
    assert(await p.locator('.app-head [aria-hidden="true"].cal-panel').count() === 0, 'D5 no leftover copy of the calendar after the animation');
    await ctx.close();
  }

  // ===== E. #87 Profiles inside Account & sync =====
  {
    const { ctx, p } = await open(browser, { data: base() });
    await go(p, '#settings');
    const cats = await p.$$eval('.set-cat', (c) => c.map((x) => x.dataset.cat));
    assert(!cats.includes('profiles') && !cats.includes('account') && await p.locator('#set-home-account').count() === 1, 'E1 no Profiles or Account category on the Settings home (the avatar card opens them): ' + cats.join());
    await go(p, '#settings/account');
    assert(await p.locator('.acct-prof').count() >= 1 && await p.locator('#prof-add').count() === 1 && (await p.textContent('.view-settings')).includes('Keep at least one profile'), 'E2 Account & sync lists the profiles with Add profile and the delete note');
    assert(await p.locator('.acct-prof-del').count() === 1, 'E3 each profile has a Delete button (disabled for the last one)');
    await go(p, '#settings/profiles');
    assert(await p.locator('.acct-prof').count() === 0, 'E4 the old #settings/profiles address no longer shows a profiles page');
    await ctx.close();
  }

  await browser.close();
  finish('t67');
})();
