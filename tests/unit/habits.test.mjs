// Habit warnings, Future tasks, workout-habit links and Bible ticks in Node (moved from t3, t37, t69, t81 and t104).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { missedDaysRun, missedWeeksRun, habitMissWarning, habitWeekStart, futureTasks, weekCount } from '../../js/logic.js';
import { toKey, setWeekStartDay } from '../../js/dates.js';
import { normalize } from '../../js/store/normalize.js';
import { defaultState } from '../../js/store/schema.js';
import { toggleReading } from '../../js/bibleLogic.js';
import { computeRecords, isFailed, workoutSummary, lastSuccessWeight, setsRepsContext } from '../../js/workouts.js';

const NOWD = new Date();
const T = toKey(NOWD);
const day = (n) => toKey(new Date(NOWD.getFullYear(), NOWD.getMonth(), NOWD.getDate() + n));

test('weekly count follows the week start', () => {
  const h = { id: 'h', schedule: { type: 'perWeek', times: 2 }, goal: { type: 'check' }, createdAt: '2026-11-01' };
  const st = { settings: {}, logs: { h: { '2026-11-08': 1, '2026-11-09': 1 } } };
  const at = (ws) => { setWeekStartDay(ws); try { return weekCount(st, h, '2026-11-10'); } finally { setWeekStartDay(0); } };
  assert.deepEqual([at(0), at(1)], [2, 1], '3 weekCount respects week start');
});

test('missed days in a row and the Future tasks window', () => {
  const st = (h, logs = {}) => ({ habits: [h], logs: { [h.id]: logs }, tasks: [], settings: {} });
  const hb = (o = {}) => ({ id: 'h', name: 'H', schedule: { type: 'daily', days: [] }, goal: { type: 'check', target: 1 }, createdAt: day(-10), archived: false, ...o });
  const run = (o, logs) => missedDaysRun(st(hb(o), logs), hb(o), T);
  assert.ok(run({}, { [day(-1)]: 1 }) === 0 && run({}, { [T]: 1 }) === 0, 'L1 done yesterday / done today: 0 missed');
  assert.equal(run({}, { [day(-3)]: 1 }), 2, 'L2 done 3 days ago: 2 missed days');
  assert.equal(missedDaysRun(st(hb({ missed: { [day(-1)]: true, [day(-2)]: true } }), { [day(-3)]: 1 }), hb(), T), 2, 'L3 days marked missed count');
  assert.ok(run({ createdAt: day(-1) }) === 1 && run({ createdAt: day(-2) }) === 2, 'L4 days before creation not counted');
  assert.ok(run({ archived: true }) === 0 && run({ schedule: { type: 'perWeek', times: 3 } }) === 0 && run({ schedule: { type: 'days', days: [1, 2, 3] } }) === 0, 'L5 archived / perWeek / some-days habits: 0');
  assert.ok(run({ schedule: { type: 'days', days: [0, 1, 2, 3, 4, 5, 6] } }) > 0, 'L6 a habit with all seven days picked counts as daily');
  const t = (id, date, o = {}) => ({ id, title: id, date, recur: { type: 'none' }, done: false, doneDates: {}, exceptions: [], order: 1, ...o });
  const f = futureTasks({ tasks: [t('a', day(1)), t('b', day(14)), t('c', day(15)), t('d', day(0)), t('e', day(-1)), t('fx', day(2), { fixedDay: true }), t('dn', day(2), { done: true })] }, T);
  assert.equal(f.soon.map((x) => x.t.id).join(), 'a,b', 'L7 future window: soon');
  assert.equal(f.later.map((x) => x.t.id).join(), 'c', 'L7 future window: later');
});

test('missed weeks and the habit warning text', () => {
  const wk = (o = {}) => ({ id: 'w', name: 'W', schedule: { type: 'perWeek', times: 2 }, goal: { type: 'check', target: 1 }, createdAt: day(-60), archived: false, ...o });
  const dl = (o = {}) => ({ id: 'h', name: 'H', schedule: { type: 'daily', days: [] }, goal: { type: 'check', target: 1 }, createdAt: day(-60), archived: false, ...o });
  const st = (h, logs = {}) => ({ habits: [h], logs: { [h.id]: logs }, tasks: [], settings: { weekStart: 1 } });
  const ws = habitWeekStart(st(wk()), T);
  const prev = (n, i) => { const [y, m, dd] = ws.split('-').map(Number); return toKey(new Date(y, m - 1, dd - 7 * n + i)); };
  const two = (n) => ({ [prev(n, 0)]: 1, [prev(n, 1)]: 1 }); // the goal (2 a week) met in the week n weeks ago
  const mw = (h, logs) => missedWeeksRun(st(h, logs), h, T);
  assert.ok(mw(wk({ createdAt: day(-70) })) >= 8, 'L1 a weekly habit with no logs: many weeks missed'); // 70 days: 8 whole weeks on any weekday
  assert.equal(mw(wk(), two(1)), 0, 'L2 last week met: 0');
  assert.ok(mw(wk(), two(2)) === 1 && mw(wk(), two(4)) === 3, 'L3 consecutive missed weeks counted');
  assert.ok(mw(wk(), { [prev(1, 0)]: 1 }) >= 1 && mw(wk(), { ...two(3), [prev(0, 0)]: 1, [prev(0, 1)]: 1 }) === 0, 'L4 a partly met week is a miss; meeting this week\'s goal clears it');
  assert.ok(mw(wk({ createdAt: T })) === 0 && mw(wk({ archived: true })) === 0 && mw(wk({ goal: { type: 'none' } })) === 0 && mw(dl()) === 0, 'L5 new / archived / no-goal / daily habits: 0');
  const W = (n) => habitMissWarning(st(wk(), two(n)), wk(), T);
  assert.deepEqual([W(2)?.level, W(2)?.text], ['warn', 'Missed last week\'s goal'], 'L6 one week');
  assert.deepEqual([W(4)?.level, W(4)?.text], ['urgent', 'Missed goal 3 weeks in a row'], 'L7 several weeks');
  assert.equal(W(1), null, 'L8 no warning when last week was met');
  const d1 = habitMissWarning(st(dl(), Object.fromEntries([-2, -3, -4].map((i) => [day(i), 1]))), dl(), T);
  const d2 = habitMissWarning(st(dl(), { [day(-3)]: 1 }), dl(), T);
  assert.deepEqual([d1?.level, d1?.text, d2?.level, d2?.text], ['warn', 'Missed yesterday', 'urgent', 'Missed 2 days'], 'L9 daily: amber "Missed yesterday", red "Missed N days"');
  assert.ok(habitMissWarning(st(dl(), { [day(-1)]: 1 }), dl(), T) === null && habitMissWarning(st(dl({ createdAt: day(-1) })), dl({ createdAt: day(-1) }), T) === null, 'L10 done yesterday / created yesterday: no warning');
});

test('workout habit links: normalize cleans types and picks a usable habit', () => {
  const n = (wh) => JSON.stringify(normalize({ version: 11, settings: { workoutHabit: wh }, habits: [{ id: 'h1', name: 'A' }, { id: 'h3', name: 'C', goal: { type: 'count', target: 2, unit: '' } }], tasks: [] }).settings.workoutHabit);
  assert.equal(n({ habitId: 'h1', types: ['cardio', 'strength', 'bogus'] }), '[{"habitId":"h1","types":["strength","cardio"]}]', 'A8 unknown types dropped');
  assert.equal(n({ habitId: 'h1', types: [] }), '[{"habitId":"h1","types":["strength","bodyweight","cardio"]}]', 'A8 no types = all three');
  assert.equal(n({ habitId: 'gone', types: ['cardio'] }), '[{"habitId":null,"types":["cardio"]}]', 'A8 a missing habit is dropped');
  assert.equal(n({ habitIds: ['h3', 'h1'], filter: 'bodyweight' }), '[{"habitId":"h1","types":["bodyweight"]}]', 'A8 the first usable old habit (not a count habit)');
  assert.equal(n(null), '[]', 'A8 none');
});

test('Bible ticks beyond the plan day are kept', () => {
  const kept = toggleReading({ 1: ['2026-11-02', null, '2026-11-02', '2026-11-03'] }, 'canonical', 1, 1, '2026-11-04')[1];
  assert.ok(kept.length === 4 && kept[3] === '2026-11-03', 'F11');
});

test('failed lifts: records, summary, prefill and context', () => {
  const w = (id, date, weight, sets, reps, repsDone) => ({ id, date, exerciseId: 'sq', lines: [{ weight, sets, reps }], weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse(date), ...(repsDone === undefined ? {} : { repsDone }) });
  const st = { ...defaultState(), exercises: [{ id: 'sq', name: 'Squat', type: 'strength' }],
    workouts: [w('a', '2026-11-02', 200, 3, 5), w('b', '2026-11-04', 215, 3, 5, 12), w('c', '2026-11-06', 225, 3, 5, 0), w('d', '2026-11-08', 205, 3, 5), w('e', '2026-11-10', 230, 3, 5, 14), w('f', '2026-11-12', 240, 1, 3, 1)] };
  const rec = computeRecords(st, 'sq');
  const kinds = (id) => (rec.records.get(id) || []).map((x) => x.kind).join('+');
  assert.equal(kinds('b'), '', 'B1 a failed 215 with 12 of 15 reps is no record (not a single, not a full 3×5)');
  assert.equal(kinds('c'), '', 'B2 a lift with 0 reps completed counts for nothing');
  assert.ok(kinds('d') === '3x5' && rec.summary.bests.find((x) => x.id === '3x5').best?.v === 205, 'B3 the failed 215 did not raise the 3×5 best');
  assert.ok(kinds('e') === '' && kinds('f') === '1rm' && rec.summary.bests.find((x) => x.id === '1rm').best?.v === 240, 'B4 only a failed attempt with exactly 1 rep done is a 1RM');
  assert.ok(isFailed(st.workouts[1]) && !isFailed(st.workouts[0]) && /12 of 15 reps/.test(workoutSummary(st.workouts[1], st.exercises[0], st.settings)), 'B5 failed entries read "12 of 15 reps"');
  assert.ok(lastSuccessWeight(st, 'sq', 3, 5) === 205 && lastSuccessWeight(st, 'sq', 5, 5) === null, 'B6 the prefill weight is the last successful 3×5');
  const c = setsRepsContext(st, 'sq', 3, 5);
  assert.ok(c.previous.weight === 230 && c.previous.failed && c.best === 205, 'B7 Previous = last attempt, Best = best success');
  assert.ok(rec.latest.get('1rm') === 'f' && kinds('a') === '', 'B8 only the newest holder of a record is current');
});

test('weeks always start on Sunday: a saved or synced Monday is replaced', () => {
  for (const ws of [1, 0, undefined, 'x']) assert.equal(normalize({ version: 11, settings: { weekStart: ws }, habits: [], tasks: [] }).settings.weekStart, 0);
  assert.equal(defaultState().settings.weekStart, 0);
  assert.equal(habitWeekStart({ settings: {} }, '2026-12-16'), '2026-12-13');
});
