// v1.31.0 #119: Start vs Log, the start target (Previous / Best), the full-screen workout (timer, wake lock, barbell + plates, bar toggle,
// warm-up walk-through with swipe, skip, work-set counter), the Pause banner, persistence across a reload, Complete → prefilled log form. Phone size.
const { chromium, assert, base, open, stored, go, swipe, finish } = require('./h118.js');
const wo = (id, date, exerciseId, lines, extra = {}) => ({ id, date, exerciseId, lines, weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse(date), ...extra });
const ex = [{ id: 'sq', name: 'Squat', type: 'strength' }, { id: 'dl', name: 'Deadlift', type: 'strength' }, { id: 'run', name: 'Run', type: 'cardio' }, { id: 'pu', name: 'Push-ups', type: 'bodyweight' }];
const hist = [
  wo('a', '2026-11-04', 'sq', [{ weight: 225, sets: 3, reps: 5 }]), wo('b', '2026-11-09', 'sq', [{ weight: 235, sets: 3, reps: 5 }]),
  wo('c', '2026-11-12', 'sq', [{ weight: 245, sets: 3, reps: 5 }], { repsDone: 13 }),
  wo('d', '2026-11-10', 'dl', [{ weight: 315, sets: 1, reps: 5 }]), wo('r', '2026-11-11', 'run', [], { distance: 1, time: 600 }),
];
const txt = (p, sel) => p.textContent(sel).then((t) => t.replace(/\s+/g, ' ').trim());
const weights = async (p) => { const out = []; for (let i = 0; i < 8; i++) { const ph = await txt(p, '.aw-phase'); out.push(ph + '=' + (await txt(p, '.aw-weight b')) + 'x' + (await txt(p, '.aw-reps')).replace(/\D/g, '')); if (await p.locator('.aw-arrow >> nth=1').isDisabled()) break; await swipe(p, '.aw-card', -120); } return out; };
const stubWakeLock = (p) => p.evaluate(() => {
  window.__wl = { n: 0, rel: 0, cbs: [] };
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => { window.__wl.n++; return { release() { window.__wl.rel++; }, addEventListener(t, f) { window.__wl.cbs.push(f); } }; } } });
});

(async () => {
  const browser = await chromium.launch();
  {
    const { ctx, p } = await open(browser, { data: base({ version: 15, exercises: ex, workouts: hist }) }); // schema 15: migrated on load
    // ===== A. start or log =====
    await go(p, '#workouts');
    await p.click('.fab'); await p.waitForTimeout(350);
    assert(await p.locator('#choose-start').count() === 1 && await p.locator('#choose-log').count() === 1, 'A1 the Workouts + offers Start a workout or Log a workout');
    await p.click('#choose-log'); await p.waitForTimeout(450);
    assert((await p.textContent('.sheet-title')) === 'Log workout', 'A2 Log opens the log form');
    await p.keyboard.press('Escape'); await p.waitForTimeout(350);
    await go(p, '#today'); await p.click('.fab'); await p.waitForTimeout(350);
    await p.click('button[role=radio]:has-text("Workout")'); await p.waitForTimeout(450);
    assert(await p.locator('#choose-start').count() === 1, 'A3 quick add › Workout offers the same choice');
    await p.click('#choose-start'); await p.waitForTimeout(450);
    const names = await p.$$eval('.start-body .ex-chip', (b) => b.map((x) => x.textContent));
    assert(names.slice().sort().join() === 'Deadlift,New exercise,Push-ups,Squat', 'A4 quick-add Start lists the strength exercises of every implement (Push-ups is the Bodyweight implement since #135; no cardio) and New exercise: ' + names.join());
    await p.click('.start-body .ex-chip:has-text("Squat")'); await p.waitForTimeout(300);
    assert(await p.inputValue('#st-sets') === '3' && await p.inputValue('#st-reps') === '5' && await p.inputValue('#st-weight') === '235', 'A5 target: last sets × reps, weight of the last SUCCESSFUL one (235, not the failed 245)');
    let info = await txt(p, '.start-info');
    assert(/Previous\s*245 lbs \(missed reps\)/.test(info) && /Best\s*235 lbs/.test(info), 'A6 Previous (last attempt) and Best (best success): ' + info);
    await p.click('.wk-pick >> nth=1'); await p.waitForTimeout(200);
    info = await txt(p, '.start-info');
    assert(/Previous\s*—/.test(info) && /Best\s*—/.test(info), 'A7 a sets × reps never done shows dashes: ' + info);
    await p.keyboard.press('Escape'); await p.waitForTimeout(350);
    // ===== B. the screen =====
    await go(p, '#exercise/sq');
    await stubWakeLock(p);
    await p.click('#start-btn'); await p.waitForTimeout(450);
    await p.fill('#st-weight', '235'); await p.press('#st-weight', 'Tab');
    await p.click('#start-go'); await p.waitForTimeout(700);
    assert(await p.locator('.aw').count() === 1 && await p.locator('body.aw-open').count() === 1, 'B1 the full-screen workout opens');
    assert(await p.evaluate(() => window.__wl.n) === 1, 'B2 the screen is kept on (wake lock requested)');
    await p.evaluate(() => { window.__wl.cbs.forEach((f) => f()); document.dispatchEvent(new Event('visibilitychange')); }); await p.waitForTimeout(200);
    assert(await p.evaluate(() => window.__wl.n) === 2, 'B3 the lock is re-acquired when the app comes back');
    await p.clock.runFor(4000);
    assert(await txt(p, '.aw-timer') === '0:04', 'B4 the timer counts up from 0:00: ' + await txt(p, '.aw-timer'));
    const w = await weights(p);
    assert(w.join() === 'Warm-up 1 of 5=45x5,Warm-up 2 of 5=45x5,Warm-up 3 of 5=95x5,Warm-up 4 of 5=135x4,Warm-up 5 of 5=185x2,Work set 1 of 3=235x5', 'B5 (#136: bigger plates) swiping walks through the warm-ups to the work set (squat 235): ' + w.join());
    await swipe(p, '.aw-card', 120); await p.waitForTimeout(100);
    assert(await txt(p, '.aw-phase') === 'Warm-up 5 of 5', 'B6 swipe right goes back');
    await swipe(p, '.aw-card', 120); await swipe(p, '.aw-card', 120);
    // plates for each weight: 95 → 25 a side; 140 → 45+2.5; 235 → 45,45,5
    await p.click('.aw-skip'); await p.waitForTimeout(500);
    assert(await txt(p, '.aw-phase') === 'Work set 1 of 3' && await p.getAttribute('.barbell-art', 'data-plates') === '45,45,5' && await p.locator('.aw-skip').isHidden(), 'B8 Skip to work sets: 235 = 45,45,5 a side: ' + await p.getAttribute('.barbell-art', 'data-plates'));
    assert(await p.locator('.barbell .bb-plate:not(.out)').count() === 3 && (await p.$$eval('.bb-plate text', (t) => t.map((x) => x.textContent))).join() === '45,45,5', 'B9 the plates are numbered');
    const plus = '[aria-label="One more set done"]', minus = '[aria-label="Fewer sets done"]';
    await p.click(plus); await p.click(plus); await p.click(plus);
    assert(await txt(p, '.aw-phase') === 'Work set 3 of 3', 'B10 + counts sets, up to the target: ' + await txt(p, '.aw-phase'));
    await p.click(minus); await p.click(minus); await p.click(minus); await p.click(minus);
    assert(await txt(p, '.aw-phase') === 'Work set 1 of 3', 'B11 − stops at 1');
    // bar toggle
    await p.click('.aw-bars button:has-text("35")'); await p.waitForTimeout(300);
    assert((await p.getAttribute('.aw-bars button:has-text("35")', 'aria-checked')) === 'true' && await p.getAttribute('.barbell-art', 'data-plates') === '45,45,10', 'B12 the 35-lb bar: 235 needs 100 a side (45,45,10)');
    await p.click('.aw-arrow >> nth=0'); await p.waitForTimeout(150);
    assert(await txt(p, '.aw-weight b') === '175', 'B13 the warm-ups follow the bar: last warm-up 175 on a 35 bar: ' + await txt(p, '.aw-weight b'));
    // ===== C. pause, banner, reload =====
    await p.click('.aw-pause'); await p.waitForTimeout(400);
    assert(await p.locator('.aw').count() === 0 && (await txt(p, '#aw-banner')) === 'Return to active Squat workout', 'C1 Pause returns to the app with the banner');
    await go(p, '#habits');
    assert(await p.locator('#aw-banner').count() === 1, 'C2 the banner stays on every screen');
    const pos = await p.evaluate(() => { const b = document.getElementById('aw-banner'); return { pos: getComputedStyle(b).position, bg: getComputedStyle(b).backgroundColor }; });
    assert(pos.pos === 'sticky', 'C3 the banner is sticky');
    await p.clock.runFor(60000);
    await p.reload(); await p.waitForTimeout(800);
    assert(await p.locator('.aw').count() === 1 && await p.locator('#aw-banner').count() === 0, 'C4 the active workout survives a reload and reopens by itself (#137)');
    await p.click('.aw-pause'); await p.waitForTimeout(400);
    assert(await p.locator('#aw-banner').count() === 1, 'C4b paused again: the banner is back');
    const act = await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:active:p')));
    assert(act.exerciseId === 'sq' && act.weight === 235 && act.bar === 35 && act.sets === 3 && act.reps === 5, 'C5 it is stored per profile: ' + JSON.stringify(act));
    await p.click('#aw-banner'); await p.waitForTimeout(500);
    assert(await p.locator('.aw').count() === 1 && /^[01]:\d\d$|^\d+:\d\d$/.test(await txt(p, '.aw-timer')), 'C6 the banner reopens the screen: timer ' + await txt(p, '.aw-timer'));
    assert((await p.getAttribute('.aw-bars button:has-text("35")', 'aria-checked')) === 'true', 'C7 the bar choice is kept');
    // ===== D. complete =====
    await p.click('.aw-complete'); await p.waitForTimeout(600);
    assert(await p.locator('.aw').count() === 0 && (await p.textContent('.sheet-title')) === 'Log workout', 'D1 Complete opens the log form');
    assert(await p.inputValue('#wo-sets') === '3' && await p.inputValue('#wo-reps') === '5' && await p.inputValue('#wo-weight') === '235', 'D2 prefilled with sets, reps and weight');
    await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(700);
    const st = await stored(p);
    assert(st.workouts.length === hist.length + 1 && await p.evaluate(() => localStorage.getItem('dailyTracker:active:p')) === null && await p.locator('#aw-banner').count() === 0, 'D3 saving logs it and ends the active workout');
    // ===== E. discard, deadlift rules, other types =====
    await go(p, '#exercise/dl'); await p.click('#start-btn'); await p.waitForTimeout(450);
    await p.fill('#st-weight', '315'); await p.press('#st-weight', 'Tab'); await p.click('#start-go'); await p.waitForTimeout(600);
    const dl = await weights(p);
    assert(dl.join() === 'Warm-up 1 of 5=135x5,Warm-up 2 of 5=135x5,Warm-up 3 of 5=185x5,Warm-up 4 of 5=225x4,Warm-up 5 of 5=275x2,Work set 1 of 1=315x5', 'E1 deadlift 315: 135, 135, 185, 225, 275: ' + dl.join());
    await p.click('.aw-x'); await p.waitForTimeout(400);
    await p.click('.sheet .btn.danger'); await p.waitForTimeout(500);
    assert(await p.locator('.aw').count() === 0 && await p.locator('#aw-banner').count() === 0 && st.workouts.length === hist.length + 1, 'E2 discarding ends it without logging');
    // work 50 on a 45 bar → only two bar sets
    await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('dailyTracker:bar:')).forEach((k) => localStorage.removeItem(k)));
    await go(p, '#exercise/sq'); await p.click('#start-btn'); await p.waitForTimeout(450);
    await p.fill('#st-weight', '50'); await p.press('#st-weight', 'Tab'); await p.click('#start-go'); await p.waitForTimeout(600);
    assert(await txt(p, '.aw-phase') === 'Warm-up 1 of 2', 'E3 work 50 on the 45 bar: just two bar sets: ' + await txt(p, '.aw-phase'));
    await p.click('.aw-pause'); await p.waitForTimeout(300);
    await go(p, '#exercise/run');
    assert(await p.locator('#start-btn').count() === 0, 'E4 cardio has no Start');
    await ctx.close();
  }
  {
    // F. a wake lock that arrives after the screen was closed is released at once (QA F4)
    const { ctx, p } = await open(browser, { data: base({ version: 15, exercises: ex, workouts: hist }) });
    await p.evaluate(() => {
      window.__wl = { n: 0, rel: 0 };
      Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: () => new Promise((res) => setTimeout(() => { window.__wl.n++; res({ release() { window.__wl.rel++; }, addEventListener() {} }); }, 700)) } });
    });
    await go(p, '#exercise/sq'); await p.click('#start-btn'); await p.waitForTimeout(450);
    await p.click('#start-go'); await p.waitForTimeout(300);
    await p.click('.aw-x'); await p.waitForTimeout(300); await p.click('.sheet .btn.danger'); await p.waitForTimeout(1200);
    const wl = await p.evaluate(() => window.__wl);
    assert(wl.n === 1 && wl.rel === 1, 'F1 a lock granted after close is released: ' + JSON.stringify(wl));
    await ctx.close();
  }
  finish('t84');
  await browser.close();
})();
