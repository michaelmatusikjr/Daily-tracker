// v1.31.0 data and logic: #112 the workout link records a completion time, #117 no marathons, #118 failed lifts (records, prefill, normalize,
// schema 15), #115 the exercise order setting. Phone size, no sync server.
const { chromium, assert, habit, base, open, stored, go, finish, TODAY } = require('./h118.js');
const wo = (id, date, exerciseId, lines, extra = {}) => ({ id, date, exerciseId, lines, weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse(date) + (extra.n || 0), ...extra });
const ev = (p, fn, arg) => p.evaluate(fn, arg);

(async () => {
  const browser = await chromium.launch();

  // ===== A. #112 a workout that checks the linked habit records when =====
  {
    const data = base({ version: 15, habits: [habit('h1', 'Workout')], exercises: [{ id: 'sq', name: 'Squat', type: 'strength' }],
      settings: { ...base().settings, workoutHabit: [{ habitId: 'h1', types: ['strength', 'bodyweight', 'cardio'] }] } });
    const { ctx, p } = await open(browser, { data });
    await ev(p, async (t) => { const A = await import('./js/actions.js'); A.saveWorkout({ date: t, exerciseId: 'sq', weightUnit: 'lb', lines: [{ weight: 100, sets: 3, reps: 5 }], time: null, distance: null, distanceUnit: 'mi', note: '' }); }, TODAY);
    await p.waitForTimeout(300);
    let st = await stored(p);
    assert(st.logs.h1?.[TODAY] === 1 && st.autoHabit.h1?.[TODAY] === true, 'A1 the workout checked the linked habit');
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
    assert(st.version === 16, 'C1 a schema 14 profile is upgraded to the current schema (16)');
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
    assert(imp.keep === 7 && imp.drop === undefined && imp.old === undefined && imp.sv === 16, 'C6 sync/import validation accepts repsDone (and ignores a bad one): ' + JSON.stringify(imp));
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
