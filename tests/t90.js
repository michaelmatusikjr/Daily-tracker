// v1.35.0 #145 + #146: the active workout's one-button step flow and review, the split line under the timer, set times recorded per step
// and saved with the workout (`setTimes`), older active-state shape, normalize / import / schema 18 migration. Phone size.
const { chromium, assert, base, open, stored, go, swipe, finish } = require('./h118.js');
const wo = (id, date, exerciseId, lines, extra = {}) => ({ id, date, exerciseId, lines, weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse(date), ...extra });
const ex = [{ id: 'sq', name: 'Squat', type: 'strength', implement: 'barbell', archived: false, createdAt: 1 }];
const hist = [wo('a', '2026-11-04', 'sq', [{ weight: 225, sets: 3, reps: 5 }])];
const txt = (p, sel) => p.textContent(sel).then((t) => t.replace(/\s+/g, ' ').trim());
const pos = async (p) => (await txt(p, '.aw-set .aw-lab')) + ' ' + (await txt(p, '.aw-setnum')) + ' ' + (await txt(p, '.aw-set .aw-of'));
const active = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:active:p')));

(async () => {
  const browser = await chromium.launch();
  {
    const { ctx, p } = await open(browser, { data: base({ version: 17, exercises: ex, workouts: hist }) });
    // ===== A. older active state (idx / workSet) loads =====
    await p.evaluate(() => localStorage.setItem('dailyTracker:active:p', JSON.stringify({ exerciseId: 'sq', sets: 3, reps: 5, weight: 225, bar: 45, startedAt: Date.now() - 60000, idx: 5, workSet: 2 })));
    await p.reload(); await p.waitForTimeout(900);
    assert(await p.locator('.aw').count() === 1 && await pos(p) === 'SET 2 of 3', 'A1 idx 5 / workSet 2 opens on Set 2: ' + await pos(p));
    let a = await active(p);
    assert(a.cur === 6 && a.view === 6 && Number.isFinite(a.stepStart) && Array.isArray(a.times) && a.times.length === 0 && !('idx' in a) && !('workSet' in a), 'A2 it is upgraded in place (cur 6, stepStart, no times): ' + JSON.stringify(a));
    // an older workout's step in progress is not timed; recorded times then sit before `cur` with an offset (no misaligned review)
    await p.evaluate(() => localStorage.setItem('dailyTracker:active:p', JSON.stringify({ exerciseId: 'sq', sets: 3, reps: 5, weight: 225, bar: 45, startedAt: Date.now() - 60000, idx: 5, workSet: 1 })));
    await p.reload(); await p.waitForTimeout(900);
    assert(await pos(p) === 'SET 1 of 3' && (await active(p)).untimed === true, 'A2b an older workout is marked untimed');
    await p.click('#aw-next'); await p.waitForTimeout(100);
    a = await active(p);
    assert(await pos(p) === 'SET 2 of 3' && a.times.length === 0 && !('untimed' in a), 'A2c leaving the untimed step records nothing');
    await p.clock.runFor(4000); await p.click('#aw-next'); await p.waitForTimeout(100);
    a = await active(p);
    assert(a.cur === 7 && a.times.length === 1 && a.times[0].w === false, 'A2d the next step is timed: cur 7, one time');
    await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(100);
    assert(await pos(p) === 'SET 2 of 3' && /^Set 2 took 0:0[4-6]/.test(await txt(p, '.aw-review-text')), 'A2e review reads the time of the right step despite fewer times than steps: ' + await txt(p, '.aw-review-text'));
    await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(100);
    assert(await pos(p) === 'SET 1 of 3' && !/took/.test(await txt(p, '.aw-review-text')), 'A2f the untimed step has no time shown');
    await p.click('.aw-pause'); await p.waitForTimeout(300);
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
    assert(await pos(p) === 'WARM-UP 1 of 5' && await txt(p, '.aw-split') === 'Warm-up 1 · 0:00', 'B1 starts on warm-up 1 with the split line: ' + await txt(p, '.aw-split'));
    assert(await p.locator('.aw-cell').count() === 3 && await p.locator('.aw-card').count() === 0 && (await p.getAttribute('.aw-board', 'aria-live')) === 'polite', 'B2 a three-column readout (no card), announced politely');
    const cols = await p.evaluate(() => { const b = document.querySelector('.aw-board'); const n = document.getElementById('aw-next'); return { fs: getComputedStyle(document.querySelector('.aw-w b')).fontSize, nh: Math.round(n.getBoundingClientRect().height), nw: Math.round(n.getBoundingClientRect().width), bw: Math.round(b.getBoundingClientRect().width), r: getComputedStyle(n).borderRadius }; });
    assert(cols.fs === '52px' && cols.nh === 74 && cols.nw === cols.bw && cols.r === '20px', 'B3 weight 52px, Next button 74px tall and as wide as the readout: ' + JSON.stringify(cols));
    await p.clock.runFor(32000);
    assert(await txt(p, '.aw-split') === 'Warm-up 1 · 0:32' && await txt(p, '.aw-timer') === '0:32', 'B4 the split line ticks with the timer: ' + await txt(p, '.aw-split'));
    await p.click('#aw-next'); await p.waitForTimeout(100);
    assert(await pos(p) === 'WARM-UP 2 of 5' && await txt(p, '.aw-split') === 'Warm-up 2 · 0:00' && (await active(p)).times.length === 1 && Math.abs((await active(p)).times[0].s - 32) <= 2, 'B5 Next records ~32 s for warm-up 1 and restarts the step clock: ' + JSON.stringify((await active(p)).times));
    await p.clock.runFor(10000);
    await swipe(p, '.aw-board', 120); await p.waitForTimeout(100);
    assert(await pos(p) === 'WARM-UP 1 of 5' && /^Warm-up 1 took 0:3[2-4]\s*Back to current$/.test(await txt(p, '.aw-review')), 'B6 swipe right on the readout reviews warm-up 1: ' + await txt(p, '.aw-review'));
    await p.clock.runFor(5000);
    assert(await txt(p, '.aw-split') === 'Warm-up 2 · 0:15' && (await active(p)).cur === 1, 'B7 the split line is always the current step (also while reviewing)');
    await swipe(p, '.aw-stage', -120); await p.waitForTimeout(100);
    assert(await pos(p) === 'WARM-UP 2 of 5' && await p.locator('.aw-review').isHidden() && (await active(p)).times.length === 1, 'B8 swipe left on the stage steps forward to the current step without recording');
    for (let i = 0; i < 4; i++) { await p.clock.runFor(1000); await p.click('#aw-next'); await p.waitForTimeout(80); }
    assert(await pos(p) === 'SET 1 of 3' && await p.getAttribute('.aw-split', 'class') === 'aw-split work' && await txt(p, '.aw-split') === 'Set 1 · 0:00', 'B9 the work set shows its number and the accent split line');
    await p.clock.runFor(70000); await p.click('#aw-next'); await p.waitForTimeout(100);
    await p.clock.runFor(15000);
    assert(await pos(p) === 'SET 2 of 3' && await txt(p, '.aw-split') === 'Set 2 · 0:15', 'B10 Set 2: ' + await txt(p, '.aw-split'));
    // Pause keeps timing; the times survive a reload
    await p.click('.aw-pause'); await p.waitForTimeout(300);
    await p.clock.runFor(20000);
    await p.reload(); await p.waitForTimeout(900);
    assert(await pos(p) === 'SET 2 of 3' && (await active(p)).times.length === 6, 'B11 after pause + reload: same step, six times kept');
    await p.click('.aw-complete'); await p.waitForTimeout(600);
    assert((await p.textContent('.sheet-title')) === 'Log workout' && await p.inputValue('#wo-weight') === '225', 'B12 Complete opens the prefilled form');
    await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(700);
    const st = await stored(p);
    const w = st.workouts.find((x) => x.id !== 'a');
    assert(w && st.version === 18 && Array.isArray(w.setTimes) && w.setTimes.length === 7, 'B13 saved with setTimes (5 warm-ups, 2 sets, the one in progress included): ' + JSON.stringify(w && w.setTimes));
    assert(Math.abs(w.setTimes[0].s - 32) <= 2 && w.setTimes[0].w === true && w.setTimes[0].wt === 45 && w.setTimes[5].w === false && w.setTimes[5].wt === 225 && w.setTimes[5].r === 5 && Math.abs(w.setTimes[5].s - 70) <= 3 && w.setTimes[6].s >= 35, 'B14 times and weights: ' + JSON.stringify(w.setTimes));
    assert(await p.evaluate(() => localStorage.getItem('dailyTracker:active:p')) === null, 'B15 the active workout is cleared');
    // history row
    await go(p, '#exercise/sq');
    const line = await p.evaluate(() => [...document.querySelectorAll('.wo-times')].map((e) => e.textContent));
    assert(line.length === 1 && /^Warm-ups 0:3\d · 0:\d\d · 0:\d\d · 0:\d\d · 0:\d\d · Sets 1:\d\d · 0:\d\d · Total \d:\d\d$/.test(line[0]), 'B16 the history row shows the times and the total: ' + line.join('|'));
    // editing keeps setTimes; a hand-logged workout has none
    await p.click('.wo-entry:not([data-id="a"]) .wo-main'); await p.waitForTimeout(500);
    await p.fill('#wo-weight', '230'); await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(600);
    const st2 = await stored(p);
    assert(st2.workouts.find((x) => x.id === w.id).setTimes.length === 7 && st2.workouts.find((x) => x.id === w.id).lines[0].weight === 230 && !('setTimes' in st2.workouts.find((x) => x.id === 'a')), 'B17 editing keeps setTimes; the hand-logged entry has none');
    await ctx.close();
  }
  {
    // ===== C. complete at once, skip, bar change, add warm-ups =====
    const dex = [{ id: 'sq', name: 'Squat', type: 'strength', implement: 'barbell', archived: false, createdAt: 1 }, { id: 'db', name: 'Curl', type: 'strength', implement: 'dumbbell', archived: false, createdAt: 1 }];
    const { ctx, p } = await open(browser, { data: base({ version: 17, exercises: dex, workouts: hist }) });
    await go(p, '#exercise/sq'); await p.click('#start-btn'); await p.waitForTimeout(450);
    await p.fill('#st-weight', '235'); await p.press('#st-weight', 'Tab'); await p.click('#start-go'); await p.waitForTimeout(700);
    await p.clock.runFor(5000);
    await p.click('.aw-skip'); await p.waitForTimeout(200);
    let a = await active(p);
    assert(await pos(p) === 'SET 1 of 3' && a.times.length === 5 && a.times.every((t) => t.skip) && a.cur === 5, 'C1 skip: five skipped warm-ups, now Set 1');
    await p.click('#aw-next'); await p.click('#aw-next'); await p.waitForTimeout(100);
    assert(await txt(p, '#aw-next') === 'Last set' && await p.locator('#aw-next').isDisabled(), 'C2 the last work set disables Next as "Last set"');
    await p.click('.aw-bars button:has-text("35")'); await p.waitForTimeout(250);
    a = await active(p);
    assert(await pos(p) === 'SET 3 of 3' && a.cur === 7 && a.bar === 35, 'C3 a bar change keeps the same work set: ' + JSON.stringify([a.cur, await pos(p)]));
    await p.click('.aw-complete'); await p.waitForTimeout(600);
    await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(700);
    const w = (await stored(p)).workouts.find((x) => x.id !== 'a');
    assert(w.setTimes.length === 8 && w.setTimes.filter((t) => t.skip).length === 5 && w.setTimes.filter((t) => !t.w && Number.isInteger(t.s)).length === 3, 'C4 skipped warm-ups are kept as skipped, all three sets timed: ' + JSON.stringify(w.setTimes));
    await go(p, '#exercise/sq');
    const line = await p.evaluate(() => [...document.querySelectorAll('.wo-times')].map((e) => e.textContent));
    assert(line.length === 1 && /^Sets \d:\d\d · \d:\d\d · \d:\d\d · Total \d:\d\d$/.test(line[0]) && !/Warm-ups/.test(line[0]), 'C5 skipped warm-ups are not shown in the history line: ' + line.join('|'));
    // dumbbell: Add warm-up sets while no set is done
    await go(p, '#exercise/db'); await p.click('#start-btn'); await p.waitForTimeout(450);
    await p.fill('#st-weight', '50'); await p.press('#st-weight', 'Tab'); await p.click('#start-go'); await p.waitForTimeout(700);
    assert(await pos(p) === 'SET 1 of 3' && await p.locator('#aw-addwarm:not([hidden])').count() === 1, 'C6 dumbbell: work sets, "Add warm-up sets" available');
    await p.click('#aw-addwarm'); await p.waitForTimeout(200);
    assert(await pos(p) === 'WARM-UP 1 of 2' && await p.locator('#aw-addwarm:not([hidden])').count() === 0, 'C7 adding warm-ups starts at warm-up 1');
    await p.click('.aw-x'); await p.waitForTimeout(300); await p.click('.sheet .btn.danger'); await p.waitForTimeout(400);
    await ctx.close();
  }
  {
    // ===== D. normalize / import / migration =====
    const { ctx, p } = await open(browser, { data: base({ version: 17, exercises: ex, workouts: [wo('a', '2026-11-04', 'sq', [{ weight: 225, sets: 3, reps: 5 }], { setTimes: [{ w: true, wt: 45, r: 5, s: 40 }, { w: false, wt: 225, r: 5, s: 70 }] })] }) });
    assert((await stored(p)).version === 18 && (await stored(p)).workouts[0].setTimes.length === 2, 'D1 schema 17 data migrates to 18 and keeps setTimes');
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
    assert(r.v === 18, 'D2 SCHEMA_VERSION is 18');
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
