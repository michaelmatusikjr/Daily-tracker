// Merged suite (BACKLOG #111): t84 + t90. The active workout: start flow, step review, set times. Each part below is the original file, run one after the other in this process.
(async () => {
// ================= from t84.js =================
{ try {
// v1.31.0 #119: Start vs Log, the start target (Previous / Best), the full-screen workout (timer, wake lock, barbell + plates, bar toggle,
// warm-up walk-through with ONE Next button (#145), review by swipe), the Pause banner, persistence across a reload, Complete → prefilled log form. Phone size.
const { chromium, assert, base, open, stored, go, swipe, finish } = require('./h118.js');
const wo = (id, date, exerciseId, lines, extra = {}) => ({ id, date, exerciseId, lines, weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse(date), ...extra });
const ex = [{ id: 'sq', name: 'Squat', type: 'strength' }, { id: 'dl', name: 'Deadlift', type: 'strength' }, { id: 'run', name: 'Run', type: 'cardio' }, { id: 'pu', name: 'Push-ups', type: 'bodyweight' }];
const hist = [
  wo('a', '2026-11-04', 'sq', [{ weight: 225, sets: 3, reps: 5 }]), wo('b', '2026-11-09', 'sq', [{ weight: 235, sets: 3, reps: 5 }]),
  wo('c', '2026-11-12', 'sq', [{ weight: 245, sets: 3, reps: 5 }], { repsDone: 13 }),
  wo('d', '2026-11-10', 'dl', [{ weight: 315, sets: 1, reps: 5 }]), wo('r', '2026-11-11', 'run', [], { distance: 1, time: 600 }),
];
const txt = (p, sel) => p.textContent(sel).then((t) => t.replace(/\s+/g, ' ').trim());
const split = async (p) => (await txt(p, '.aw-split .aw-clocklab')) + ' · ' + (await txt(p, '.aw-split .aw-clocknum'));
const pos = async (p) => (await txt(p, '.aw-set .aw-lab')) + ' ' + (await txt(p, '.aw-setnum')) + ' ' + (await txt(p, '.aw-set .aw-of'));
// Walks the steps with the one Next button (a second of fake time each) up to `n` steps or the last one.
const weights = async (p, n = 8) => { const out = []; for (let i = 0; i < n; i++) { out.push((await pos(p)) + '=' + (await txt(p, '.aw-weight b')) + 'x' + (await txt(p, '.aw-reps b'))); if (await p.locator('#aw-next').isDisabled() || i === n - 1) break; await p.clock.runFor(1000); await p.click('#aw-next'); await p.waitForTimeout(100); } return out; };
const stubWakeLock = (p) => p.evaluate(() => {
  window.__wl = { n: 0, rel: 0, cbs: [] };
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => { window.__wl.n++; return { release() { window.__wl.rel++; }, addEventListener(t, f) { window.__wl.cbs.push(f); } }; } } });
});

await (async () => {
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
    await p.click('.arc-btn[data-add="workout"]'); await p.waitForTimeout(450);
    assert(await p.locator('#choose-start').count() === 1, 'A3 Today + › Workout offers the same choice');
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
    await p.evaluate(() => { const old = window.__wl.cbs.at(-1); document.dispatchEvent(new Event('visibilitychange')); old(); }); await p.waitForTimeout(200);
    assert(await p.evaluate(() => window.__wl.n) === 3, 'B3b also when the old lock says it was released only after the app is back');
    await p.clock.runFor(4000);
    assert(await txt(p, '.aw-timer') === '0:04', 'B4 the timer counts up from 0:00: ' + await txt(p, '.aw-timer'));
    const w = await weights(p, 6);
    assert(w.join() === 'Warm-up set 1 of 5=45x5,Warm-up set 2 of 5=45x5,Warm-up set 3 of 5=95x5,Warm-up set 4 of 5=135x4,Warm-up set 5 of 5=185x2,Work set 1 of 3=235x5', 'B5 (#145) one Next button walks the warm-ups to the first work set (squat 235): ' + w.join());
    assert(await p.locator('.aw-arrow, .aw-pips, .aw-counter').count() === 0 && await txt(p, '#aw-next') === 'Next set', 'B5b no arrow pair, pips or −/+ counter: one Next button');
    assert(await p.locator('.aw-skip').count() === 0, 'B5c there is no Skip to work sets button (user, 2026-12-21)');
    await swipe(p, '.aw-panel', 120); await p.waitForTimeout(100);
    assert(await pos(p) === 'Warm-up set 5 of 5' && await txt(p, '.aw-weight b') === '185' && /^Warm-up 5 took 0:01, rest 0:00\s*Back to current$/.test(await txt(p, '.aw-review')) && await txt(p, '#aw-next') === 'Next', 'B6 swipe right reviews the previous step with its time: ' + await txt(p, '.aw-review'));
    await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(100);
    assert(await pos(p) === 'Warm-up set 4 of 5' && /took 0:01/.test(await txt(p, '.aw-review')), 'B7 ArrowLeft goes back further');
    await p.click('#aw-next'); await p.click('#aw-next'); await p.waitForTimeout(100);
    assert(await pos(p) === 'Work set 1 of 3' && await p.locator('.aw-review').isHidden() && (await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:active:p')))).times.length === 5, 'B8 Next steps forward to the current step; nothing was recorded again');
    await swipe(p, '.aw-panel', 120); await p.click('.aw-review-back'); await p.waitForTimeout(100);
    assert(await pos(p) === 'Work set 1 of 3' && await p.locator('.aw-review').isHidden(), 'B9 Back to current');
    assert(await p.getAttribute('.barbell-art', 'data-plates') === '45,45,5' && await p.locator('.barbell .bb-plate:not(.out)').count() === 3 && (await p.$$eval('.bb-plate:not(.out) text', (t) => t.map((x) => x.textContent))).join() === '45,45,5', 'B9b 235 = 45,45,5 a side, numbered plates: ' + await p.getAttribute('.barbell-art', 'data-plates') + ' ' + await p.locator('.barbell .bb-plate:not(.out)').count() + ' ' + (await p.$$eval('.bb-plate text', (t) => t.map((x) => x.textContent))).join());
    // bar toggle: the work set stays the same one; finished warm-ups keep their own weight
    await p.dispatchEvent('.aw-stage', 'contextmenu'); await p.waitForTimeout(300); await p.click('.aw-barpick [data-bar="35"]'); await p.waitForTimeout(300);
    assert(JSON.parse(await p.evaluate(() => localStorage.getItem('dailyTracker:active:p'))).bar === 35 && (await stored(p)).settings.barLight === false && await p.getAttribute('.barbell-art', 'data-plates') === '45,45,10' && await pos(p) === 'Work set 1 of 3', 'B12 the 35-lb bar: 235 needs 100 a side (45,45,10), still Set 1');
    await swipe(p, '.aw-panel', 120);
    assert(await txt(p, '.aw-weight b') === '185', 'B13 a warm-up already done keeps its own weight after the bar changed: ' + await txt(p, '.aw-weight b'));
    await p.click('.aw-review-back'); await p.clock.runFor(2000);
    await p.click('#aw-next'); await p.waitForTimeout(100);
    assert(await pos(p) === 'Work set 2 of 3' && await p.getAttribute('.aw-set', 'class').then((c) => /work/.test(c)), 'B10 Next moves to Set 2');
    // ===== C. pause, banner, reload =====
    await p.click('.aw-leave'); await p.waitForTimeout(400);
    assert(await p.locator('.aw').count() === 0 && (await txt(p, '#aw-banner')) === 'Return to active Squat workout', 'C1 Pause returns to the app with the banner');
    await go(p, '#habits');
    assert(await p.locator('#aw-banner').count() === 1, 'C2 the banner stays on every screen');
    const bpos = await p.evaluate(() => { const b = document.getElementById('aw-banner'); return { pos: getComputedStyle(b).position, bg: getComputedStyle(b).backgroundColor }; });
    assert(bpos.pos === 'sticky', 'C3 the banner is sticky');
    await p.clock.runFor(60000);
    await p.reload(); await p.waitForTimeout(800);
    assert(await p.locator('.aw').count() === 1 && await p.locator('#aw-banner').count() === 0, 'C4 the active workout survives a reload and reopens by itself (#137)');
    await p.click('.aw-leave'); await p.waitForTimeout(400);
    assert(await p.locator('#aw-banner').count() === 1, 'C4b paused again: the banner is back');
    const act = await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:active:p')));
    assert(act.exerciseId === 'sq' && act.weight === 235 && act.bar === 35 && act.sets === 3 && act.reps === 5 && act.cur === 6 && act.view === 6 && act.times.length === 6 && !('idx' in act), 'C5 it is stored per profile with the step and the times: ' + JSON.stringify(act));
    await p.click('#aw-banner'); await p.waitForTimeout(500);
    assert(await p.locator('.aw').count() === 1 && /^[01]:\d\d$|^\d+:\d\d$/.test(await txt(p, '.aw-timer')), 'C6 the banner reopens the screen: timer ' + await txt(p, '.aw-timer'));
    assert(JSON.parse(await p.evaluate(() => localStorage.getItem('dailyTracker:active:p'))).bar === 35, 'C7 the bar choice is kept');
    // ===== D. complete =====
    await p.click('.aw-complete'); await p.waitForTimeout(400);
    assert((await p.textContent('.sheet-title')) === 'Finish workout' && await txt(p, '.fin-q') === 'Did you finish all 15 reps?' && await p.locator('.sheet input, .sheet .fin-dot').count() === 0, 'D1 Complete asks one question and nothing else');
    assert(/^Squat · 3×5 at 235 lbs · /.test(await txt(p, '.fin-sum')), 'D2 the sheet names the workout: ' + await txt(p, '.fin-sum'));
    await p.click('#fin-yes'); await p.waitForTimeout(700);
    const st = await stored(p);
    const saved = st.workouts.find((x) => !hist.some((o) => o.id === x.id));
    assert(st.workouts.length === hist.length + 1 && saved.lines[0].weight === 235 && saved.lines[0].sets === 3 && saved.lines[0].reps === 5 && !('repsDone' in saved) && await p.evaluate(() => localStorage.getItem('dailyTracker:active:p')) === null && await p.locator('#aw-banner').count() === 0 && await p.locator('.sheet').count() === 0, 'D3 Yes saves it at once, all reps done, and ends the active workout: ' + JSON.stringify(saved && saved.lines));
    // ===== E. discard, deadlift rules, other types =====
    await go(p, '#exercise/dl'); await p.click('#start-btn'); await p.waitForTimeout(450);
    await p.fill('#st-weight', '315'); await p.press('#st-weight', 'Tab'); await p.click('#start-go'); await p.waitForTimeout(600);
    const dl = await weights(p);
    assert(dl.join() === 'Warm-up set 1 of 5=135x5,Warm-up set 2 of 5=135x5,Warm-up set 3 of 5=185x5,Warm-up set 4 of 5=225x4,Warm-up set 5 of 5=275x2,Work set 1 of 1=315x5' && await p.locator('#aw-next').isDisabled() && await txt(p, '#aw-next') === 'Last set', 'E1 deadlift 315: 135, 135, 185, 225, 275, and the last set disables Next ("Last set"): ' + dl.join());
    await p.click('.aw-x'); await p.waitForTimeout(400);
    await p.click('.sheet .btn.danger'); await p.waitForTimeout(500);
    assert(await p.locator('.aw').count() === 0 && await p.locator('#aw-banner').count() === 0 && st.workouts.length === hist.length + 1, 'E2 discarding ends it without logging');
    // work 50 on a 45 bar → only two bar sets
    await go(p, '#exercise/sq'); await p.click('#start-btn'); await p.waitForTimeout(450);
    await p.fill('#st-weight', '50'); await p.press('#st-weight', 'Tab'); await p.click('#start-go'); await p.waitForTimeout(600);
    assert(await pos(p) === 'Warm-up set 1 of 2', 'E3 work 50 on the 45 bar: just two bar sets: ' + await pos(p));
    await p.click('.aw-leave'); await p.waitForTimeout(300);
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
} catch (e) { console.log('FAIL: t84 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
// ================= from t90.js =================
{ try {
// v1.35.0 #145 + #146: the active workout's one-button step flow and review, the split line under the timer, set times recorded per step
// and saved with the workout (`setTimes`), older active-state shape, normalize / import / schema 18 migration. Phone size.
const { chromium, assert, base, open, stored, go, swipe, finish } = require('./h118.js');
const wo = (id, date, exerciseId, lines, extra = {}) => ({ id, date, exerciseId, lines, weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse(date), ...extra });
const ex = [{ id: 'sq', name: 'Squat', type: 'strength', implement: 'barbell', archived: false, createdAt: 1 }];
const hist = [wo('a', '2026-11-04', 'sq', [{ weight: 225, sets: 3, reps: 5 }])];
const txt = (p, sel) => p.textContent(sel).then((t) => t.replace(/\s+/g, ' ').trim());
const split = async (p) => (await txt(p, '.aw-split .aw-clocklab')) + ' · ' + (await txt(p, '.aw-split .aw-clocknum'));
const pos = async (p) => (await txt(p, '.aw-set .aw-lab')) + ' ' + (await txt(p, '.aw-setnum')) + ' ' + (await txt(p, '.aw-set .aw-of'));
const active = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:active:p')));

await (async () => {
  const browser = await chromium.launch();
  {
    const { ctx, p } = await open(browser, { data: base({ version: 17, exercises: ex, workouts: hist }) });
    // ===== A. older active state (idx / workSet) loads =====
    await p.evaluate(() => localStorage.setItem('dailyTracker:active:p', JSON.stringify({ exerciseId: 'sq', sets: 3, reps: 5, weight: 225, bar: 45, startedAt: Date.now() - 60000, idx: 5, workSet: 2 })));
    await p.reload(); await p.waitForTimeout(900);
    assert(await p.locator('.aw').count() === 1 && await pos(p) === 'Work set 2 of 3', 'A1 idx 5 / workSet 2 opens on Set 2: ' + await pos(p));
    let a = await active(p);
    assert(a.cur === 6 && a.view === 6 && Number.isFinite(a.stepStart) && Array.isArray(a.times) && a.times.length === 0 && !('idx' in a) && !('workSet' in a), 'A2 it is upgraded in place (cur 6, stepStart, no times): ' + JSON.stringify(a));
    // an older workout's step in progress is not timed; recorded times then sit before `cur` with an offset (no misaligned review)
    await p.evaluate(() => localStorage.setItem('dailyTracker:active:p', JSON.stringify({ exerciseId: 'sq', sets: 3, reps: 5, weight: 225, bar: 45, startedAt: Date.now() - 60000, idx: 5, workSet: 1 })));
    await p.reload(); await p.waitForTimeout(900);
    assert(await pos(p) === 'Work set 1 of 3' && (await active(p)).untimed === true, 'A2b an older workout is marked untimed');
    await p.click('#aw-next'); await p.waitForTimeout(100);
    a = await active(p);
    assert(await pos(p) === 'Work set 2 of 3' && a.times.length === 0 && !('untimed' in a), 'A2c leaving the untimed step records nothing');
    await p.clock.runFor(4000); await p.click('#aw-next'); await p.waitForTimeout(100);
    a = await active(p);
    assert(a.cur === 7 && a.times.length === 1 && a.times[0].w === false, 'A2d the next step is timed: cur 7, one time');
    await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(100);
    assert(await pos(p) === 'Work set 2 of 3' && /^Set 2 took 0:0[4-6]/.test(await txt(p, '.aw-review-text')), 'A2e review reads the time of the right step despite fewer times than steps: ' + await txt(p, '.aw-review-text'));
    await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(100);
    assert(await pos(p) === 'Work set 1 of 3' && !/took/.test(await txt(p, '.aw-review-text')), 'A2f the untimed step has no time shown');
    await p.click('.aw-leave'); await p.waitForTimeout(300);
    // strict validation: bad new fields are dropped, never thrown
    const bad = await p.evaluate(async () => {
      const m = await import('./js/activeWorkout.js');
      localStorage.setItem('dailyTracker:active:p', JSON.stringify({ exerciseId: 'sq', sets: 3, reps: 5, weight: 225, bar: 45, startedAt: Date.now(), idx: 1, workSet: 1, cur: 'x', view: -3, stepStart: 'now', times: [{ w: true, wt: 45, r: 5, s: 30 }, { w: 'y', wt: 1, r: 1, s: 1 }, { w: false, wt: 225, r: 5, s: -4 }, { w: false, wt: 225, r: 5, s: 99999 }, null, 7, { w: true, wt: 45, r: 5, skip: true }] }));
      const g = m.getActive();
      localStorage.setItem('dailyTracker:active:p', JSON.stringify({ exerciseId: 'sq', sets: 3, reps: 5, weight: 225, bar: 45, startedAt: Date.now(), cur: 2, view: 9, times: 'oops' }));
      const g2 = m.getActive();
      return { g: g && { cur: g.cur, view: g.view, stepStart: g.stepStart, times: g.times }, g2: g2 && { cur: g2.cur, view: g2.view, times: g2.times } };
    });
    assert(bad.g && bad.g.cur === undefined && bad.g.view === undefined && bad.g.stepStart === undefined && JSON.stringify(bad.g.times) === JSON.stringify([{ w: true, wt: 45, r: 5, s: 30 }, { w: true, wt: 45, r: 5, skip: true }]), 'A3 bad cur / view / stepStart / times entries are dropped: ' + JSON.stringify(bad.g));
    assert(bad.g2 && bad.g2.cur === 2 && bad.g2.view === 2 && bad.g2.times.length === 0, 'A4 a view past cur is pulled back, times that is not a list becomes empty: ' + JSON.stringify(bad.g2));
    await p.evaluate(() => localStorage.removeItem('dailyTracker:active:p'));
    await ctx.close();
  }
  {
    // ===== B. steps, times, split line, review, complete =====
    const { ctx, p } = await open(browser, { data: base({ version: 17, exercises: ex, workouts: hist }) });
    await go(p, '#exercise/sq'); await p.click('#start-btn'); await p.waitForTimeout(450);
    await p.fill('#st-weight', '225'); await p.press('#st-weight', 'Tab'); await p.click('#start-go'); await p.waitForTimeout(700);
    assert(await pos(p) === 'Warm-up set 1 of 5' && await split(p) === 'Warm-up 1 · 0:00', 'B1 starts on warm-up 1 with the split line: ' + await split(p));
    assert(await txt(p, '.aw-board .aw-set') === 'Warm-up set 1 of 5' && await txt(p, '.aw-line .sr-only') === '5 reps at 45 lbs' && await txt(p, '.aw-reps b') === '5' && await txt(p, '.aw-weight b') === '45' && await p.locator('.aw-line .aw-times svg').count() === 1 && await p.locator('.aw-cell').count() === 0 && (await p.getAttribute('.aw-board', 'aria-live')) === 'polite', 'B2 the set card: a header and "5 × 45", read out as "5 reps at 45 lbs", announced politely');
    const cols = await p.evaluate(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(); const mid = (q) => { const b = r(q); return b.top + b.height / 2; }; const fs = (q) => getComputedStyle(document.querySelector(q)).fontSize; return { t: fs('.aw-timer'), s: fs('.aw-split .aw-clocknum'), nh: Math.round(r('#aw-next').height), ph: Math.round(r('.aw-pause').height), pw: Math.round(r('.aw-pause').width), side: Math.abs(r('.aw-pause').top - r('#aw-next').top) < 2 && r('.aw-pause').right <= r('#aw-next').left, x: Math.abs(mid('.aw-times svg') - mid('.aw-reps b')), x2: Math.abs(mid('.aw-times svg') - mid('.aw-weight b')), bg: getComputedStyle(document.querySelector('.aw-board')).backgroundColor, acc: getComputedStyle(document.getElementById('aw-next')).backgroundColor }; });
    assert(cols.t === '54px' && cols.s === '54px' && cols.nh === 111 && cols.ph === 111 && cols.pw === 111 && cols.side && cols.x <= 2 && cols.x2 <= 2 && cols.bg !== 'rgba(0, 0, 0, 0)' && cols.bg !== cols.acc, 'B3 both timers 54px, Next 111px tall with a 111px Pause beside it, the × centered on the numbers, the set card in its own (triad) color: ' + JSON.stringify(cols));
    await p.setViewportSize({ width: 390, height: 763 }); await p.waitForTimeout(100); // an iPhone 13 screen less its notch and home bar
    const fit = await p.evaluate(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(); return { foot: Math.round(r('.aw-foot').bottom), art: Math.round(r('.aw-stage .barbell').height), h: innerHeight }; });
    assert(fit.foot <= fit.h && fit.art >= 60, 'B3b everything fits a phone screen; the barbell picture shrinks to make room: ' + JSON.stringify(fit));
    await p.setViewportSize({ width: 390, height: 844 });
    await p.clock.runFor(32000);
    assert(await split(p) === 'Warm-up 1 · 0:32' && await txt(p, '.aw-timer') === '0:32', 'B4 the split line ticks with the timer: ' + await split(p));
    await p.click('#aw-next'); await p.waitForTimeout(100);
    assert(await pos(p) === 'Warm-up set 2 of 5' && await split(p) === 'Warm-up 2 · 0:00' && (await active(p)).times.length === 1 && Math.abs((await active(p)).times[0].s - 32) <= 2, 'B5 Next records ~32 s for warm-up 1 and restarts the step clock: ' + JSON.stringify((await active(p)).times));
    await p.clock.runFor(10000);
    await swipe(p, '.aw-board', 120); await p.waitForTimeout(100);
    assert(await pos(p) === 'Warm-up set 1 of 5' && /^Warm-up 1 took 0:3[2-4], rest 0:\d\d\s*Back to current$/.test(await txt(p, '.aw-review')), 'B6 swipe right on the readout reviews warm-up 1: ' + await txt(p, '.aw-review'));
    await p.clock.runFor(5000);
    assert(await split(p) === 'Warm-up 2 · 0:15' && (await active(p)).cur === 1, 'B7 the split line is always the current step (also while reviewing)');
    await swipe(p, '.aw-stage', -120); await p.waitForTimeout(100);
    assert(await pos(p) === 'Warm-up set 2 of 5' && await p.locator('.aw-review').isHidden() && (await active(p)).times.length === 1, 'B8 swipe left on the stage steps forward to the current step without recording');
    for (let i = 0; i < 4; i++) { await p.clock.runFor(1000); await p.click('#aw-next'); await p.waitForTimeout(80); }
    assert(await pos(p) === 'Work set 1 of 3' && await p.getAttribute('.aw-split', 'class') === 'aw-split work' && await split(p) === 'Set 1 · 0:00', 'B9 the work set shows its number and the accent split line');
    await p.clock.runFor(70000); await p.click('#aw-next'); await p.waitForTimeout(100);
    await p.clock.runFor(15000);
    assert(await pos(p) === 'Work set 2 of 3' && await split(p) === 'Set 2 · 0:15', 'B10 Set 2: ' + await split(p));
    assert(await p.locator('.aw-rest').count() === 0 && (await p.getAttribute('.aw-leave', 'aria-label')) === 'Return to app without pausing', 'B10b no last-rest line after Next');
    // Pause stops both timers, also while the app is away; Resume carries on where they stood
    await p.click('.aw-pause'); await p.waitForTimeout(100);
    const t0 = await txt(p, '.aw-timer');
    assert(await p.locator('.aw.paused').count() === 1 && await txt(p, '.aw-pause') === 'Resume' && (await p.getAttribute('.aw-pause', 'aria-label')) === 'Resume workout' && (await p.getAttribute('.aw-leave', 'aria-label')) === 'Return to app' && Number.isFinite((await active(p)).pausedAt), 'B10c Pause: the screen shows paused, Resume, plain Return to app');
    await p.clock.runFor(30000);
    assert(await txt(p, '.aw-timer') === t0 && await split(p) === 'Set 2 · 0:15', 'B10d paused timers stand still: ' + await txt(p, '.aw-timer') + ' ' + await split(p));
    await p.click('.aw-leave'); await p.waitForTimeout(300);
    assert(await txt(p, '#aw-banner') === 'Return to paused Squat workout', 'B10e the banner says paused: ' + await txt(p, '#aw-banner'));
    await p.clock.runFor(10000); await p.click('#aw-banner'); await p.waitForTimeout(400);
    assert(await txt(p, '.aw-timer') === t0 && await p.locator('.aw.paused').count() === 1, 'B10f still paused when reopened');
    await p.click('.aw-pause'); await p.clock.runFor(5000); await p.waitForTimeout(100);
    assert(await split(p) === 'Set 2 · 0:20' && await p.locator('.aw.paused').count() === 0 && !('pausedAt' in await active(p)), 'B10g Resume: the timers carry on from where they stood: ' + await split(p));
    // Return to app without pausing keeps timing; the times survive a reload
    await p.click('.aw-leave'); await p.waitForTimeout(300);
    await p.clock.runFor(20000);
    await p.reload(); await p.waitForTimeout(900);
    assert(await pos(p) === 'Work set 2 of 3' && (await active(p)).times.length === 6, 'B11 after pause + reload: same step, six times kept');
    await p.click('.aw-complete'); await p.waitForTimeout(400);
    assert(await p.locator('.fin-dot').count() === 0, 'B12 the dots wait until No');
    await p.click('#fin-no'); await p.waitForTimeout(150);
    assert(await p.locator('.fin-row').count() === 3 && await p.locator('.fin-dot').count() === 15 && await p.locator('.fin-dot.missed').count() === 5 && await txt(p, '.fin-count') === '10 of 15 reps', 'B12b No: a dot per rep, the set not started already empty: ' + await txt(p, '.fin-count'));
    await p.click('.fin-row:nth-child(1) .fin-dot:nth-child(3)'); await p.waitForTimeout(80);
    assert(await txt(p, '.fin-count') === '3 of 15 reps' && await p.locator('.fin-dot.missed').count() === 12, 'B12c tapping a rep keeps it and every rep before it; the rest are missed');
    await p.click('.fin-row:nth-child(2) .fin-dot:nth-child(4)'); await p.waitForTimeout(80);
    assert(await txt(p, '.fin-count') === '9 of 15 reps' && await p.locator('.fin-dot.missed').count() === 6, 'B12d tapping a later rep fills up to it again: ' + await txt(p, '.fin-count'));
    await p.click('#fin-save'); await p.waitForTimeout(700);
    const st = await stored(p);
    const w = st.workouts.find((x) => x.id !== 'a');
    assert(w && st.version === 29 && w.repsDone === 9 && Array.isArray(w.setTimes) && w.setTimes.length === 7, 'B13 saved with setTimes (5 warm-ups, 2 sets, the one in progress included): ' + JSON.stringify(w && w.setTimes));
    assert(Math.abs(w.setTimes[0].s - 32) <= 2 && w.setTimes[0].w === true && w.setTimes[0].wt === 45 && w.setTimes[5].w === false && w.setTimes[5].wt === 225 && w.setTimes[5].r === 5 && Math.abs(w.setTimes[5].s - 70) <= 3 && w.setTimes[6].s >= 35 && w.setTimes[6].s < 70, 'B14 times and weights (the paused 40 s not counted): ' + JSON.stringify(w.setTimes));
    assert(await p.evaluate(() => localStorage.getItem('dailyTracker:active:p')) === null, 'B15 the active workout is cleared');
    // history row
    await go(p, '#exercise/sq');
    await p.click('.wo-entry:not([data-id="a"]) .wo-main'); await p.waitForTimeout(500);
    const det = await p.evaluate(() => ({ heads: [...document.querySelectorAll('.wd-head')].map((e) => e.textContent), warm: document.querySelectorAll('.wd-set.warm').length, work: [...document.querySelectorAll('.wd-tl')].at(-1)?.children.length, rest: document.querySelectorAll('.wd-rest').length, sets: [...document.querySelectorAll('.wd-set.work .wd-what')].map((e) => e.textContent) }));
    assert(det.heads.join() === 'Warm-up sets,Work sets' && det.warm === 5 && det.rest === 2 && det.work === 4 && /^Set 1 · 5 × 225 lbs$/.test(det.sets[0]) && /^Set 2 · 4 of 5 × 225 lbs$/.test(det.sets[1]), 'B16 tapping the row shows its details: warm-ups, a rest before each work set, short reps: ' + JSON.stringify(det));
    await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    // editing keeps setTimes; a hand-logged workout has none
    await p.click('.wo-entry:not([data-id="a"]) .wo-main', { button: 'right' }); await p.waitForTimeout(300); await p.click('.sheet.action-menu .menu-item:has-text("Edit")'); await p.waitForTimeout(500);
    await p.fill('#wo-weight', '230'); await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(600);
    const st2 = await stored(p);
    assert(st2.workouts.find((x) => x.id === w.id).setTimes.length === 7 && st2.workouts.find((x) => x.id === w.id).lines[0].weight === 230 && !('setTimes' in st2.workouts.find((x) => x.id === 'a')), 'B17 editing keeps setTimes; the hand-logged entry has none');
    await ctx.close();
  }
  {
    // ===== C. warm-ups walked with Next, bar change, add warm-ups =====
    const dex = [{ id: 'sq', name: 'Squat', type: 'strength', implement: 'barbell', archived: false, createdAt: 1 }, { id: 'db', name: 'Curl', type: 'strength', implement: 'dumbbell', archived: false, createdAt: 1 }];
    const { ctx, p } = await open(browser, { data: base({ version: 17, exercises: dex, workouts: hist }) });
    await go(p, '#exercise/sq'); await p.click('#start-btn'); await p.waitForTimeout(450);
    await p.fill('#st-weight', '235'); await p.press('#st-weight', 'Tab'); await p.click('#start-go'); await p.waitForTimeout(700);
    await p.clock.runFor(5000);
    for (let i = 0; i < 7; i++) { await p.clock.runFor(1000); await p.click('#aw-next'); await p.waitForTimeout(60); }
    let a = await active(p);
    await p.dispatchEvent('.aw-stage', 'contextmenu'); await p.waitForTimeout(300); await p.click('.aw-barpick [data-bar="35"]'); await p.waitForTimeout(300);
    a = await active(p);
    assert(await pos(p) === 'Work set 3 of 3' && a.cur === 7 && a.bar === 35, 'C3 a bar change keeps the same work set: ' + JSON.stringify([a.cur, await pos(p)]));
    await p.click('.aw-complete'); await p.waitForTimeout(400); await p.click('#fin-yes'); await p.waitForTimeout(700);
    const w = (await stored(p)).workouts.find((x) => x.id !== 'a');
    assert(w.setTimes.length === 8 && w.setTimes.filter((t) => t.w && Number.isInteger(t.s)).length === 5 && w.setTimes.filter((t) => !t.w && Number.isInteger(t.s)).length === 3, 'C4 all five warm-ups and three sets timed: ' + JSON.stringify(w.setTimes));
    await go(p, '#exercise/sq');
    await p.click('.wo-entry:not([data-id="a"]) .wo-main'); await p.waitForTimeout(500);
    const times = await p.$$eval('.wd-sheet .wd-time', (e) => e.map((x) => x.textContent));
    assert(times.length === 11 && times.every((t) => /^\d:\d\d$/.test(t)) && await p.locator('.wd-sheet .wd-rest').count() === 3, 'C5 details: five warm-ups, three rests and three work sets, all timed: ' + times.join('|'));
    await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    // Settings › Workouts › Barbell: one bar for every lift
    await go(p, '#settings/workouts'); await p.waitForTimeout(300);
    await p.click('[aria-label="Bar weight"] button:has-text("35")'); await p.waitForTimeout(300);
    assert((await stored(p)).settings.barLight === true, 'C5b the Barbell setting picks the 35 lb bar for every lift');
    await go(p, '#exercise/sq'); await p.click('#start-btn'); await p.waitForTimeout(450);
    await p.fill('#st-weight', '135'); await p.press('#st-weight', 'Tab'); await p.click('#start-go'); await p.waitForTimeout(700);
    assert((await active(p)).bar === 35 && await p.locator('.aw-bars').count() === 0 && await p.locator('.aw-stage.closeup .barbell-art.close').count() === 1, 'C5c a new workout starts on that bar; no bar buttons on the screen, the barbell close-up instead');
    for (let i = 0; i < 8 && !(await pos(p)).startsWith('Work set'); i++) { await p.click('#aw-next'); await p.waitForTimeout(80); }
    await p.waitForTimeout(400);
    const art = await p.evaluate(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(); const n = document.querySelector('.bb-plate:not(.out) .bb-num'); const nb = n ? n.getBoundingClientRect() : null; return { artBottom: Math.round(r('.aw-stage .barbell').bottom), clocksTop: Math.round(r('.aw-clocks').top), cardBottom: Math.round(r('.aw-board').bottom), num: nb ? Math.round(nb.height) : 0, numTop: nb ? Math.round(nb.top) : 0, numBottom: nb ? Math.round(nb.bottom) : 0, glass: document.querySelectorAll('.aw-stage .aw-glass').length, clip: getComputedStyle(document.querySelector('.aw-stage .barbell')).overflow }; });
    assert(Math.abs(art.artBottom - art.clocksTop) <= 2 && art.clip === 'hidden' && art.num >= 28 && art.numTop > art.cardBottom && art.numBottom < art.clocksTop && art.glass === 2, 'C5d the barbell stops at the timers (nothing below them), the plate numbers are big and sit between the set card and the timers, two frosted-glass edges: ' + JSON.stringify(art));
    await p.click('.aw-x'); await p.waitForTimeout(300); await p.click('.sheet .btn.danger'); await p.waitForTimeout(400);
    // dumbbell: Add warm-up sets while no set is done
    await go(p, '#exercise/db'); await p.click('#start-btn'); await p.waitForTimeout(450);
    await p.fill('#st-weight', '50'); await p.press('#st-weight', 'Tab'); await p.click('#start-go'); await p.waitForTimeout(700);
    assert(await pos(p) === 'Work set 1 of 3' && await p.locator('#aw-addwarm:not([hidden])').count() === 1, 'C6 dumbbell: work sets, "Add warm-up sets" available');
    await p.click('#aw-addwarm'); await p.waitForTimeout(200);
    assert(await pos(p) === 'Warm-up set 1 of 2' && await p.locator('#aw-addwarm:not([hidden])').count() === 0, 'C7 adding warm-ups starts at warm-up 1');
    await p.click('.aw-x'); await p.waitForTimeout(300); await p.click('.sheet .btn.danger'); await p.waitForTimeout(400);
    await ctx.close();
  }
  {
    // ===== D. normalize / import / migration =====
    const { ctx, p } = await open(browser, { data: base({ version: 17, exercises: ex, workouts: [wo('a', '2026-11-04', 'sq', [{ weight: 225, sets: 3, reps: 5 }], { setTimes: [{ w: true, wt: 45, r: 5, s: 40 }, { w: false, wt: 225, r: 5, s: 70 }] })] }) });
    assert((await stored(p)).version === 29 && (await stored(p)).workouts[0].setTimes.length === 2, 'D1 schema 17 data migrates to 18 and keeps setTimes');
    const r = await p.evaluate(async () => {
      const S = await import('./js/store.js');
      const good = { w: true, wt: 45, r: 5, s: 40 };
      const many = Array.from({ length: 70 }, () => good);
      const mk = (setTimes) => S.migrate({ version: 17, settings: {}, exercises: [{ id: 'sq', name: 'Squat', type: 'strength', implement: 'barbell' }], workouts: [{ id: 'x', date: '2026-11-04', exerciseId: 'sq', lines: [{ weight: 225, sets: 3, reps: 5 }], setTimes }] }).workouts[0];
      return {
        v: S.SCHEMA_VERSION,
        bad: mk([good, { w: 'x', wt: 1, r: 1, s: 1 }, { w: true, wt: -1, r: 1, s: 1 }, { w: true, wt: 45, r: 1.5, s: 1 }, { w: true, wt: 45, r: 5, s: 86401 }, { w: true, wt: 45, r: 5, s: 1.2 }, { w: true, wt: 45, r: 5, skip: true }, { w: false, wt: 45, r: 5, skip: true }, { w: true, wt: 45, r: 5, skip: true, s: 4 }, { w: true, wt: 1e308, r: 5, s: 4 }, { w: true, wt: 10001, r: 5, s: 4 }, 'x', null]),
        none: 'setTimes' in mk([{ w: 1 }, 5]) || 'setTimes' in mk('nope') || 'setTimes' in mk([]),
        cap: mk(many).setTimes.length,
        ok: mk([good]).setTimes,
      };
    });
    assert(r.v === 29, 'D2 SCHEMA_VERSION is 20');
    assert(JSON.stringify(r.bad.setTimes) === JSON.stringify([{ w: true, wt: 45, r: 5, s: 40 }, { w: true, wt: 45, r: 5, skip: true }]), 'D3 invalid setTimes entries are dropped: ' + JSON.stringify(r.bad.setTimes));
    assert(r.none === false && r.cap === 60 && JSON.stringify(r.ok) === JSON.stringify([{ w: true, wt: 45, r: 5, s: 40 }]), 'D4 the field is omitted when empty, capped at 60: ' + JSON.stringify(r));
    // export → import round trip keeps it
    const rt = await p.evaluate(async () => {
      const S = await import('./js/store.js');
      const v = S.validateImport(JSON.parse(JSON.stringify({ app: 'daily-tracker', version: 18, activeId: 'p', profiles: [{ id: 'p', name: 'Mick', avatar: { type: 'emoji', emoji: '', color: '#6366f1' }, data: JSON.parse(localStorage.getItem('dailyTracker:data:p')) }] })));
      return v.profiles[0].data.workouts[0].setTimes;
    });
    assert(rt && rt.length === 2 && rt[1].s === 70, 'D5 import validation carries setTimes: ' + JSON.stringify(rt));
    await ctx.close();
  }
  finish('t90');
  await browser.close();
})();
} catch (e) { console.log('FAIL: t90 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
})();
