// v1.25.0: #89 workout check-off fixed (one habit + a multi-select of workout types; migration of 1.24.0's habitIds/filter),
// #90 no-goal habits in the Stats tab. Phone size.
const { chromium, assert, habit, base, open, stored, go, finish, TODAY } = require('./h118.js');
const run = (id, date) => ({ id, date, exerciseId: 'run', lines: [], weightUnit: 'lb', time: 1200, distance: 2, distanceUnit: 'mi', note: '', createdAt: Date.parse(date) });
const lift = (id, date) => ({ id, date, exerciseId: 'sq', lines: [{ weight: 100, sets: 3, reps: 5 }], weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse(date) });
const pushup = (id, date) => ({ id, date, exerciseId: 'pu', lines: [{ weight: 0, sets: 3, reps: 10 }], weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse(date) });
const exercises = [{ id: 'sq', name: 'Squat', type: 'strength' }, { id: 'run', name: 'Run', type: 'cardio' }, { id: 'pu', name: 'Push-up', type: 'bodyweight' }];
const wk = (extra = {}) => base({ exercises, ...extra });
const settings = (wh) => ({ onboarded: true, theme: 'light', weekStart: 1, timeFormat: '12', notifications: false, workoutHabit: wh });
const hx = () => [habit('h1', 'Exercise', { order: 1 }), habit('h2', 'Move', { order: 2 }), habit('h3', 'Count', { order: 3, goal: { type: 'count', target: 3, unit: '' } })];

(async () => {
  const browser = await chromium.launch();

  // ===== A. migration from both old shapes =====
  {
    // 1.24.0: several habits + a filter -> the first habit, filter -> types, one toast; the dropped habit keeps its checks as ordinary checks
    const data = wk({ habits: hx(), settings: settings({ habitIds: ['h1', 'h2'], filter: 'cardio' }),
      logs: { h1: { '2026-11-18': 1 }, h2: { '2026-11-18': 1 } }, autoHabit: { h1: { '2026-11-18': true }, h2: { '2026-11-18': true } } });
    const { ctx, p } = await open(browser, { data });
    await p.waitForTimeout(900);
    let s = await stored(p);
    assert(JSON.stringify(s.settings.workoutHabit) === '{"habitId":"h1","types":["cardio"]}', 'A1 habitIds+filter -> first habit + types: ' + JSON.stringify(s.settings.workoutHabit));
    assert(s.logs.h2['2026-11-18'] === 1 && !s.autoHabit.h2 && s.autoHabit.h1['2026-11-18'], 'A2 the dropped habit keeps its checks (as ordinary ones); the kept one keeps its auto marks');
    assert((await p.textContent('#toasts')).includes('check off one habit'), 'A3 one toast explains it');
    // Stored back in the new shape, and normalizing again changes nothing (idempotent).
    const again = await p.evaluate(async () => { const S = await import('./js/store.js'); const st = S.getState(); return JSON.stringify(S.normalize(JSON.parse(JSON.stringify(st))).settings.workoutHabit); });
    assert(again === '{"habitId":"h1","types":["cardio"]}', 'A4 normalize is idempotent: ' + again);
    await p.reload(); await p.waitForTimeout(900);
    assert(!(await p.textContent('#toasts')).includes('check off one habit'), 'A5 the toast is shown once');
    await ctx.close();
  }
  {
    // a single old habit + filter, a missing/invalid habit, an empty selection
    const { ctx, p } = await open(browser, { data: wk({ habits: hx(), settings: settings({ habitIds: ['h2'], filter: 'any' }) }) });
    assert(JSON.stringify((await stored(p)).settings.workoutHabit) === '{"habitId":"h2","types":["strength","bodyweight","cardio"]}', 'A6 one old habit + any -> all three types');
    await p.waitForTimeout(700);
    assert(!(await p.textContent('#toasts')).includes('check off one habit'), 'A7 no toast when only one habit was linked');
    const r = await p.evaluate(async () => {
      const S = await import('./js/store.js');
      const n = (wh) => JSON.stringify(S.normalize({ version: 11, settings: { workoutHabit: wh }, habits: [{ id: 'h1', name: 'A' }, { id: 'h3', name: 'C', goal: { type: 'count', target: 2, unit: '' } }], tasks: [] }).settings.workoutHabit);
      return [n({ habitId: 'h1', types: ['cardio', 'strength', 'bogus'] }), n({ habitId: 'h1', types: [] }), n({ habitId: 'gone', types: ['cardio'] }), n({ habitIds: ['h3', 'h1'], filter: 'bodyweight' }), n(null)];
    });
    assert(r[0] === '{"habitId":"h1","types":["strength","cardio"]}' && r[1] === '{"habitId":"h1","types":["strength","bodyweight","cardio"]}' && r[2] === '{"habitId":null,"types":["cardio"]}'
      && r[3] === '{"habitId":"h1","types":["bodyweight"]}' && r[4] === '{"habitId":null,"types":["strength","bodyweight","cardio"]}', 'A8 normalize cleans types, drops unusable habits, picks the first usable old one: ' + r.join(' '));
    await ctx.close();
  }

  // ===== B. the types decide which workouts check the habit; Settings layout =====
  {
    const { ctx, p } = await open(browser, { data: wk({ habits: hx(), settings: settings({ habitId: null, types: ['strength', 'bodyweight', 'cardio'] }) }) });
    await go(p, '#settings/workouts');
    assert(await p.locator('#wh-types').count() === 0, 'B1 the types only appear once a habit is picked');
    await p.click('#wh-block .set-pick[data-habit="h1"]'); await p.waitForTimeout(300);
    const boxes = await p.$$eval('#wh-block .set-pick[data-type]', (b) => b.map((x) => x.dataset.type + ':' + x.getAttribute('aria-checked')));
    assert(boxes.join() === 'strength:true,bodyweight:true,cardio:true', 'B2 three type checkboxes, all ticked = any workout: ' + boxes.join());
    const radios = await p.$$eval('#wh-block .set-pick[data-habit]', (b) => b.map((x) => x.dataset.habit + ':' + x.getAttribute('role')));
    assert(radios.join() === ':radio,h1:radio,h2:radio', 'B3 one habit (radio list with None; no count habit): ' + radios.join());
    // any: all three kinds check it
    await p.evaluate(async ([a, b, c]) => { const A = await import('./js/actions.js'); A.saveWorkout(a); A.saveWorkout(b); A.saveWorkout(c); },
      [{ ...lift('x', '2026-11-10'), id: undefined }, { ...pushup('y', '2026-11-11'), id: undefined }, { ...run('z', '2026-11-12'), id: undefined }]);
    let s = await stored(p);
    assert(['2026-11-10', '2026-11-11', '2026-11-12'].every((d) => s.logs.h1?.[d] === 1), 'B4 any workout checks the habit');
    // untick strength and bodyweight -> cardio only
    await p.click('#wh-block .set-pick[data-type="strength"]'); await p.waitForTimeout(250);
    await p.click('#wh-block .set-pick[data-type="bodyweight"]'); await p.waitForTimeout(250);
    s = await stored(p);
    assert(JSON.stringify(s.settings.workoutHabit.types) === '["cardio"]', 'B5 types multi-select stored: ' + JSON.stringify(s.settings.workoutHabit));
    await p.click('#wh-block .set-pick[data-type="cardio"]'); await p.waitForTimeout(250);
    assert(JSON.stringify((await stored(p)).settings.workoutHabit.types) === '["cardio"]', 'B6 the last ticked type cannot be un-ticked');
    await p.evaluate(async ([a, b, c]) => { const A = await import('./js/actions.js'); A.saveWorkout(a); A.saveWorkout(b); A.saveWorkout(c); },
      [{ ...lift('x', '2026-11-13'), id: undefined }, { ...pushup('y', '2026-11-14'), id: undefined }, { ...run('z', '2026-11-15'), id: undefined }]);
    s = await stored(p);
    assert(!s.logs.h1?.['2026-11-13'] && !s.logs.h1?.['2026-11-14'] && s.logs.h1?.['2026-11-15'] === 1, 'B7 cardio only: strength and bodyweight do not check it, cardio does');
    // strength + bodyweight ticked, cardio not
    await p.click('#wh-block .set-pick[data-type="strength"]'); await p.waitForTimeout(250);
    await p.click('#wh-block .set-pick[data-type="bodyweight"]'); await p.waitForTimeout(250);
    await p.click('#wh-block .set-pick[data-type="cardio"]'); await p.waitForTimeout(250);
    await p.evaluate(async ([a, b, c]) => { const A = await import('./js/actions.js'); A.saveWorkout(a); A.saveWorkout(b); A.saveWorkout(c); },
      [{ ...lift('x', '2026-11-16'), id: undefined }, { ...pushup('y', '2026-11-17'), id: undefined }, { ...run('z', '2026-11-18'), id: undefined }]);
    s = await stored(p);
    assert(JSON.stringify(s.settings.workoutHabit.types) === '["strength","bodyweight"]' && s.logs.h1?.['2026-11-16'] === 1 && s.logs.h1?.['2026-11-17'] === 1 && !s.logs.h1?.['2026-11-18'], 'B8 two types ticked: both check it, cardio does not');
    await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/t69-settings.png', fullPage: false });
    await ctx.close();
  }

  // ===== C. clearing or changing the link removes only the checks a workout made =====
  {
    const data = wk({ habits: hx(), settings: settings({ habitId: 'h1', types: ['strength', 'bodyweight', 'cardio'] }), workouts: [run('r', '2026-11-18')],
      logs: { h1: { '2026-11-18': 1, '2026-11-17': 1 } }, autoHabit: { h1: { '2026-11-18': true } } });
    const { ctx, p } = await open(browser, { data });
    await go(p, '#settings/workouts');
    await p.click('#wh-block .set-pick[data-habit="h2"]'); await p.waitForTimeout(300);
    let s = await stored(p);
    assert(s.settings.workoutHabit.habitId === 'h2' && !s.logs.h1['2026-11-18'] && s.logs.h1['2026-11-17'] === 1 && !s.autoHabit.h1, 'C1 changing the habit removes only the old habit’s workout checks');
    await p.evaluate(async () => { const A = await import('./js/actions.js'); A.setWorkoutHabit('h1'); A.saveWorkout({ date: '2026-11-16', exerciseId: 'run', lines: [], weightUnit: 'lb', time: 600, distance: 1, distanceUnit: 'mi', note: '' }); });
    s = await stored(p);
    assert(s.logs.h1['2026-11-16'] === 1 && s.autoHabit.h1['2026-11-16'], 'C2 the new link checks on a new workout');
    await p.click('#wh-block .set-pick[data-habit=""]'); await p.waitForTimeout(300);
    s = await stored(p);
    assert(s.settings.workoutHabit.habitId === null && !s.logs.h1['2026-11-16'] && s.logs.h1['2026-11-17'] === 1, 'C3 clearing the link removes only the checks a workout made');
    assert(await p.locator('#wh-types').count() === 0, 'C4 the types hide when no habit is linked');
    await ctx.close();
  }

  // ===== D. sync validation + import accept both shapes =====
  {
    const { ctx, p } = await open(browser, { data: wk({ habits: hx() }) });
    const r = await p.evaluate(async () => {
      const Y = await import('./js/sync.js'); const S = await import('./js/store.js');
      const v = (x) => JSON.stringify(Y.validateValue({ pid: 'p', kind: 'set', id: 'workoutHabit' }, x, 11).v);
      const bad = Y.validateValue({ pid: 'p', kind: 'set', id: 'workoutHabit' }, 'nope', 11);
      const imp = (wh) => { const o = S.validateImport({ version: 11, settings: { onboarded: true, workoutHabit: wh }, tasks: [], habits: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] }); return JSON.stringify(o.data.settings.workoutHabit); };
      return { nw: v({ habitId: 'hc', types: ['cardio', 'x'] }), old: v({ habitIds: ['hc', 'h2', 'bad id!'], filter: 'strength' }), older: v({ habitId: 'h2', filter: 'cardio' }), junk: v({ habitId: 5, types: 7 }), bad: bad.ok,
        impNew: imp({ habitId: 'a', types: ['bodyweight'] }), impOld: imp({ habitIds: ['b', 'a'], filter: 'cardio' }) };
    });
    assert(r.nw === '{"habitId":"hc","types":["cardio"]}', 'D1 sync validation: the new shape: ' + r.nw);
    assert(r.old === '{"habitIds":["hc","h2"],"types":["strength"]}' && r.older === '{"habitId":"h2","types":["cardio"]}', 'D2 sync validation: both old shapes convert: ' + r.old + ' ' + r.older);
    assert(r.junk === '{"habitId":null,"types":["strength","bodyweight","cardio"]}' && r.bad === false, 'D3 junk falls back safely; a non-object is rejected: ' + r.junk);
    assert(r.impNew === '{"habitId":"a","types":["bodyweight"]}' && r.impOld === '{"habitId":"b","types":["cardio"]}', 'D4 import accepts both shapes: ' + r.impNew + ' ' + r.impOld);
    await ctx.close();
  }

  // ===== E. #90 no-goal habits in Stats =====
  {
    const ng = habit('hn', 'Water', { order: 1, goal: { type: 'none' } });
    const d = (n) => { const dt = new Date(2026, 10, 18); dt.setDate(dt.getDate() - n); return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`; };
    // logged: today(2), yesterday(1), 2 days ago(3) -> run 3, then a gap, then 10,9,8,7 days ago (4) -> longest 4
    const logs = { hn: { [d(0)]: 2, [d(1)]: 1, [d(2)]: 3, [d(10)]: 1, [d(9)]: 1, [d(8)]: 1, [d(7)]: 1 } };
    const { ctx, p } = await open(browser, { data: base({ habits: [ng], logs }) });
    await go(p, '#habits'); await p.click('[role=tab]:has-text("Stats")'); await p.waitForTimeout(300);
    const txt = await p.textContent('#nogoal-stats');
    assert(txt.includes('Water') && txt.includes('10 total') && txt.includes('7 days logged') && txt.includes('run 3') && txt.includes('longest run 4'), 'E1 no-goal habit in Stats with days, total and runs: ' + txt);
    assert(!txt.includes('%') && !(await p.textContent('.habit-stats')).includes('Habit check-ins'), 'E2 no completion percentage');
    const r = await p.evaluate(async () => { const L = await import('./js/logic.js'); const S = await import('./js/store.js'); const st = S.getState(); const hb = st.habits[0];
      const k = (n) => { const dt = new Date(); dt.setDate(dt.getDate() - n); return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`; };
      st.logs.hn = { [k(1)]: 1, [k(2)]: 1 }; const y = L.noGoalStats(st, hb); st.logs.hn = { [k(3)]: 1 }; const old = L.noGoalStats(st, hb); st.logs.hn = {}; return { y, old, none: L.noGoalStats(st, hb) }; });
    assert(r.y.current === 2 && r.old.current === 0 && r.old.best === 1 && r.none.days === 0 && r.none.best === 0, 'E3 today in progress does not break the run; an older run is not current: ' + JSON.stringify(r));
    await ctx.close();
    // with goal habits too: both sections
    const { ctx: c2, p: p2 } = await open(browser, { data: base({ habits: [ng, habit('hg', 'Read', { order: 2 })], logs: {} }) });
    await go(p2, '#habits'); await p2.click('[role=tab]:has-text("Stats")'); await p2.waitForTimeout(300);
    assert(await p2.locator('#nogoal-stats').count() === 1 && (await p2.textContent('.habit-stats')).includes('Habits · last 30 days'), 'E4 both sections show when there are goal and no-goal habits');
    await c2.close();
  }

  // ===== F. #92 one row per chapter + migration of per-passage ticks =====
  {
    const bh = (id, name, bible) => habit(id, name, bible ? { bible } : {});
    const plan = { plan: 'canonical', start: '2026-11-01', mode: 'plan' };
    const data = base({ habits: [bh('hb', 'Bible reading', plan), bh('hn', 'Bible study', null)], settings: { onboarded: true, theme: 'light', weekStart: 1, timeFormat: '12', notifications: false },
      // schema 11: day 1 = Gen 1-3 as ONE tick; day 3 has an unticked entry
      bible: { hb: { 1: ['2026-11-02'], 3: [null, null] }, hn: { 5: ['2026-11-03'] } }, logs: { hb: { '2026-11-02': 1 } } });
    data.version = 11;
    const { ctx, p } = await open(browser, { data });
    let s = await stored(p);
    assert(s.version === 13 && JSON.stringify(s.bible.hb[1]) === '["2026-11-02","2026-11-02","2026-11-02"]', 'F1 a ticked old passage ticks all its chapters: ' + JSON.stringify(s.bible.hb));
    assert(!s.bible.hb[3] && JSON.stringify(s.bibleRuns.hn.r0[5]) === '{"legacy":["2026-11-03"]}', 'F2 unticked stays unticked (dropped); a habit with no plan keeps its per-passage ticks marked as such (1.26.0: as ended run r0)');
    assert(s.logs.hb['2026-11-02'] === 1, 'F3 the log is kept');
    const idem = await p.evaluate(async () => { const S = await import('./js/store.js'); const st = JSON.parse(JSON.stringify(S.getState())); return [JSON.stringify(S.normalize(st).bible), JSON.stringify(S.normalize(S.normalize(st)).bible)]; });
    assert(idem[0] === idem[1] && JSON.stringify(JSON.parse(idem[0]).hb[1]) === '["2026-11-02","2026-11-02","2026-11-02"]', 'F4 normalize is idempotent (ticks not expanded twice)');
    await p.evaluate(async () => (await import('./js/actions.js')).toggleBibleReading('hb', 2, 0, '2026-11-18'));
    await p.evaluate(async () => { const B = await import('./js/biblePlan.js'); B.openBiblePlan('hb', '2026-11-18'); });
    await p.waitForTimeout(400);
    const rows = await p.$$eval('.bible-reading .bible-ref', (r) => r.map((x) => x.textContent));
    assert(rows.includes('Genesis 4') && rows.includes('Genesis 5') && rows.includes('Genesis 6'), 'F6 Gen 4–6 shows as three rows: ' + rows.join('|'));
    assert(await p.locator('.bible-reading .habit-check').count() === rows.length, 'F7 each row has its own check marker');
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    const r = await p.evaluate(async () => {
      const Y = await import('./js/sync.js'); const S = await import('./js/store.js');
      const pk = { pid: 'p', kind: 'bible', id: 'hb', day: '4' };
      const old = Y.validateValue(pk, ['2026-11-05'], 11), nw = Y.validateValue(pk, [null, '2026-11-05', null], 12);
      const st = JSON.parse(JSON.stringify(S.getState()));
      st.bible.hb[4] = old.v; st.bible.hb[7] = nw.v;
      const n = S.normalize(st);
      return { old: old.v, nw: nw.v, d4: n.bible.hb[4], d7: n.bible.hb[7], again: JSON.stringify(S.normalize(n).bible) === JSON.stringify(n.bible) };
    });
    assert(JSON.stringify(r.old) === '{"legacy":["2026-11-05"]}' && JSON.stringify(r.nw) === '[null,"2026-11-05",null]', 'F8 sync validation: old record marked legacy, new kept: ' + JSON.stringify([r.old, r.nw]));
    assert(r.d4.length === 3 && r.d4.every((x) => x === '2026-11-05') && JSON.stringify(r.d7) === '[null,"2026-11-05",null]' && r.again, 'F9 normalize expands the legacy record once and leaves the new one: ' + JSON.stringify([r.d4, r.d7]));
    const imp = await p.evaluate(async () => { const S = await import('./js/store.js');
      const o = S.validateImport({ version: 11, settings: { onboarded: true }, tasks: [], habits: [{ id: 'hb', name: 'Bible', bible: { plan: 'canonical', start: '2026-11-01', mode: 'any' } }], bible: { hb: { 1: ['2026-11-02'] } } });
      return o.data.bible.hb[1]; });
    assert(imp.length === 3 && imp.every((x) => x === '2026-11-02'), 'F10 a v11 backup import expands the ticks: ' + JSON.stringify(imp));
    const kept = await p.evaluate(async () => { const B = await import('./js/bibleLogic.js'); return B.toggleReading({ 1: ['2026-11-02', null, '2026-11-02', '2026-11-03'] }, 'canonical', 1, 1, '2026-11-04')[1]; });
    assert(kept.length === 4 && kept[3] === '2026-11-03', 'F11 ticks beyond the plan day are kept');
    await ctx.close();
  }

  // ===== G. #91 add a plan to an existing Bible-looking habit =====
  {
    const data = base({ habits: [habit('hn', 'Bible reading', { goal: { type: 'count', target: 3, unit: '' } }), habit('hx', 'Water')], logs: { hn: { '2026-11-10': 2 } } });
    const { ctx, p } = await open(browser, { data });
    await go(p, '#habit/hx');
    assert(await p.locator('#bible-add-plan').count() === 0, 'G1 no Add-a-plan button on an ordinary habit');
    await go(p, '#habit/hn');
    assert(await p.locator('#bible-add-plan').count() === 1, 'G2 details of a Bible-looking habit without a plan offer Add a reading plan');
    await p.click('#bible-add-plan'); await p.waitForTimeout(400);
    await p.click('.bible-plan-row[data-plan="canonical"]'); await p.waitForTimeout(100);
    await p.locator('.sheet .btn.primary').last().click(); await p.waitForTimeout(400);
    let s = await stored(p);
    const hb = s.habits.find((x) => x.id === 'hn');
    assert(hb.bible?.plan === 'canonical' && hb.goal.type === 'check' && s.logs.hn['2026-11-10'] === 2, 'G3 the plan is added, the goal becomes check-off, the logs stay: ' + JSON.stringify([hb.bible, hb.goal]));
    assert(await p.locator('#bible-add-plan').count() === 0, 'G4 the button is gone once there is a plan');
    await ctx.close();
    const o2 = await open(browser, { data: base({ habits: [habit('hn', 'Daily Bible', {})] }) });
    await go(o2.p, '#habit/hn');
    await o2.p.click('[aria-label="Edit habit"]'); await o2.p.waitForTimeout(400);
    assert(await o2.p.locator('#bible-form-add').count() === 1, 'G5 the edit form offers Add a reading plan');
    await o2.p.click('#bible-form-add'); await o2.p.waitForTimeout(400);
    await o2.p.click('.bible-plan-row[data-plan="canonical"]'); await o2.p.waitForTimeout(100);
    await o2.p.locator('.sheet .btn.primary').last().click(); await o2.p.waitForTimeout(400);
    assert(await o2.p.locator('#bible-form-settings').count() === 1, 'G6 after adding, the form shows Plan settings');
    await o2.p.locator('.sheet-foot .btn.primary').last().click(); await o2.p.waitForTimeout(400);
    s = await stored(o2.p);
    assert(s.habits[0].bible?.plan === 'canonical', 'G7 saving the form keeps the new plan');
    await o2.ctx.close();
  }

  // ===== H. QA fixes: F1 per-passage ticks of a plan-less habit, F3 Undo / form Cancel, F5 list-shaped sync record =====
  {
    const data1 = base({ habits: [habit('hn', 'Bible reading', {})], settings: { onboarded: true, theme: 'light', weekStart: 1, timeFormat: '12', notifications: false },
      bible: { hn: { 1: ['2026-11-01'] } }, logs: { hn: { '2026-11-01': 1, '2026-11-05': 1 } } });
    data1.version = 11;
    const { ctx, p } = await open(browser, { data: data1 });
    let s = await stored(p);
    assert(JSON.stringify(s.bibleRuns.hn.r0[1]) === '{"legacy":["2026-11-01"]}', 'H1 a plan-less habit keeps its old ticks marked as per-passage (1.26.0: as ended run r0): ' + JSON.stringify(s.bibleRuns));
    await p.evaluate(async () => (await import('./js/actions.js')).addBiblePlan('hn', { plan: 'canonical', start: '2026-11-01', mode: 'any' }, { resume: 'r0' })); // 1.26.0: picking the old ticks up (t75 E4)
    s = await stored(p);
    assert(JSON.stringify(s.bible.hn[1]) === '["2026-11-01","2026-11-01","2026-11-01"]' && s.logs.hn['2026-11-01'] === 1, 'H2 adding a plan later expands the old ticks and keeps the day logged: ' + JSON.stringify([s.bible.hn, s.logs.hn]));
    assert(s.logs.hn['2026-11-05'] === 1, 'H3 other history days are kept');
    await p.click('.toast-action'); await p.waitForTimeout(300);
    s = await stored(p);
    assert(!s.habits[0].bible && s.logs.hn['2026-11-01'] === 1 && s.logs.hn['2026-11-05'] === 1 && JSON.stringify(s.bibleRuns.hn.r0[1]) === '{"legacy":["2026-11-01"]}', 'H4 Undo takes the plan off again and restores the ticks and logs: ' + JSON.stringify([s.habits[0].bible, s.bibleRuns.hn]));
    await ctx.close();
    // Cancel leaves the habit alone; archived habits offer nothing
    const o2 = await open(browser, { data: base({ habits: [habit('hn', 'Daily Bible', { goal: { type: 'count', target: 3, unit: '' } }), habit('ha', 'Bible study', { archived: true })] }) });
    await go(o2.p, '#habit/hn');
    await o2.p.click('[aria-label="Edit habit"]'); await o2.p.waitForTimeout(400);
    await o2.p.click('#bible-form-add'); await o2.p.waitForTimeout(400);
    await o2.p.click('.bible-plan-row[data-plan="canonical"]'); await o2.p.waitForTimeout(100);
    await o2.p.locator('.sheet .btn.primary').last().click(); await o2.p.waitForTimeout(400);
    s = await stored(o2.p);
    assert(!s.habits.find((x) => x.id === 'hn').bible, 'H5 in the edit form the plan is not saved until Save');
    await o2.p.keyboard.press('Escape'); await o2.p.waitForTimeout(400);
    s = await stored(o2.p);
    assert(!s.habits.find((x) => x.id === 'hn').bible && s.habits.find((x) => x.id === 'hn').goal.type === 'count', 'H6 Cancel leaves the habit as it was');
    await o2.p.evaluate(async () => { const F = await import('./js/forms.js'); const S = await import('./js/store.js'); F.openHabitForm(S.getState().habits.find((x) => x.id === 'ha')); });
    await o2.p.waitForTimeout(400);
    assert(await o2.p.locator('#bible-form-add').count() === 0, 'H7 an archived habit is not offered a plan in the form');
    await o2.ctx.close();
    // F5: a list-shaped record from a 1.24.0 device keeps the first habit that exists
    const o3 = await open(browser, { data: wk({ habits: hx() }) });
    const r = await o3.p.evaluate(async () => {
      const Y = await import('./js/sync.js'); const S = await import('./js/store.js');
      const v = Y.validateValue({ pid: 'p', kind: 'set', id: 'workoutHabit' }, { habitIds: ['gone', 'h3', 'h2'], filter: 'cardio' }, 11).v;
      const st = JSON.parse(JSON.stringify(S.getState())); st.settings.workoutHabit = v;
      return { v, after: S.normalize(st).settings.workoutHabit };
    });
    assert(Array.isArray(r.v.habitIds) && r.after.habitId === 'h2' && JSON.stringify(r.after.types) === '["cardio"]', 'H8 a list-shaped sync record resolves to the first usable habit (not a missing or count habit): ' + JSON.stringify(r));
    await o3.ctx.close();
  }

  await browser.close();
  finish('t69');
})();
