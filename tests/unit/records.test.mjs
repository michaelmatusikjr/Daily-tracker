// Workout records, time parsing and record toasts in Node (moved from the browser suites t12 and t14).
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { computeRecords, readTime, recordToast } from '../../js/workouts.js';
import { validateImport } from '../../js/store/normalize.js';

const W = (id, date, ex, o = {}) => ({ id, date, exerciseId: ex, lines: [], weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', createdAt: Number(id.replace(/\D/g, '')) || 1, ...o });
const L = (weight, sets, reps) => ({ weight, sets, reps });
const EX = [{ id: 'sq', name: 'Squat', type: 'strength' }, { id: 'pu', name: 'Push-ups', type: 'bodyweight' }, { id: 'run', name: 'Run', type: 'cardio' }];
const rec = (workouts, exId, settings = {}) => {
  const state = { settings: { weightUnit: 'lb', distanceUnit: 'mi', weekStart: 1, workoutRecords: { strength: ['1rm', '3x5'], distances: [1.609344, 3.218688, 5, 10, 16.09344, 21.0975, 42.195, 7], times: [] }, ...settings }, exercises: EX, workouts };
  const r = computeRecords(state, exId);
  return { records: Object.fromEntries([...r.records].map(([k, v]) => [k, v.map((x) => `${x.title}: ${x.value}`)])), summary: r.summary };
};
// Fri Nov 13 2026, 10:00 local: "this week / month so far" counts from here.
const atNow = (fn) => { mock.timers.enable({ apis: ['Date'], now: new Date(2026, 10, 13, 10, 0).getTime() }); try { return fn(); } finally { mock.timers.reset(); } };

test('strength: 3×5 across entries of one day, 1RM, ties and first entries', () => {
  let r = rec([W('w1', '2026-11-01', 'sq', { lines: [L(225, 2, 5)] }), W('w2', '2026-11-01', 'sq', { lines: [L(225, 1, 5)] })], 'sq');
  assert.equal(r.summary.threeByFive?.v, 225, 'S1 225 2×5 + 225 1×5 on one day = 3×5');
  r = rec([W('w1', '2026-11-01', 'sq', { lines: [L(225, 2, 5), L(225, 1, 4)] })], 'sq');
  assert.ok(r.summary.threeByFive === null && !r.summary.oneRm, 'S2 2×5 + 1×4 is not 3×5, and sets of 5 or 4 are no 1-rep max');
  r = rec([W('w1', '2026-11-01', 'sq', { lines: [L(200, 3, 8)] }), W('w2', '2026-11-02', 'sq', { lines: [L(210, 5, 5)] })], 'sq');
  assert.ok(r.summary.threeByFive?.v === 210 && r.records.w2.includes('New 3×5 max: 210 lbs'), 'S3 3×8 and 5×5 count');
  r = rec([W('w1', '2026-11-01', 'sq', { lines: [L(225, 3, 5)] }), W('w2', '2026-11-02', 'sq', { lines: [L(135, 3, 20)] })], 'sq');
  assert.ok(!r.records.w2 && !r.records.w1, 'S4 lighter with more reps, and the first entry, are not records');
  r = rec([W('w1', '2026-11-01', 'sq', { lines: [L(225, 3, 5)] }), W('w2', '2026-11-03', 'sq', { lines: [L(235, 2, 5)] }), W('w3', '2026-11-03', 'sq', { lines: [L(235, 1, 5)] }), W('w4', '2026-11-05', 'sq', { lines: [L(275, 1, 1)] })], 'sq');
  assert.ok(!r.records.w2, 'S5 a heavier 2×5 is no 1-rep max (3.7.0: only sets of exactly 1 rep)');
  assert.equal(r.records.w3?.join(), 'New 3×5 max: 235 lbs', 'S5 the entry completing the 3rd set gets the 3×5 record');
  assert.ok(r.records.w4?.join() === 'First 1-rep max: 275 lbs' && r.summary.oneRm.v === 275 && r.summary.threeByFive.v === 235, 'S6 single heavy rep = 1RM only');
  r = rec([W('w1', '2026-11-01', 'sq', { lines: [L(100, 3, 5)], weightUnit: 'kg' }), W('w2', '2026-11-02', 'sq', { lines: [L(220.5, 3, 5)] })], 'sq');
  assert.ok(!r.records.w2, 'S8 100 kg vs 220.5 lb is a tie');
});

test('strength: 1-rep max is the heaviest set of exactly 1 rep (random histories)', () => {
  for (let t = 0; t < 200; t++) {
    const ws = [];
    for (let i = 0; i < 12; i++) ws.push(W('w' + (i + 1), `2026-10-${String(1 + (i % 9)).padStart(2, '0')}`, 'sq', { lines: [L(95 + 10 * Math.floor(Math.random() * 15), 1 + Math.floor(Math.random() * 4), 1 + Math.floor(Math.random() * 8))] }));
    const x = rec(ws, 'sq');
    const singles = ws.flatMap((w) => w.lines).filter((l) => l.reps === 1).map((l) => l.weight);
    assert.equal(x.summary.oneRm?.v ?? null, singles.length ? Math.max(...singles) : null, JSON.stringify(ws));
  }
});

test('strength: mixed units group by the raw weight; first 3×5; record order', () => {
  let r = rec([W('w0', '2026-10-01', 'sq', { lines: [L(50, 1, 5)], weightUnit: 'kg' }), W('w1', '2026-11-01', 'sq', { lines: [L(101.25, 2, 5), L(101.5, 1, 5)], weightUnit: 'kg' })], 'sq', { weightUnit: 'kg' });
  assert.equal(r.summary.threeByFive, null, 'P4a 101.25 kg and 101.5 kg sets do not combine');
  r = rec([W('w0', '2026-10-01', 'sq', { lines: [L(100, 1, 5)] }), W('w1', '2026-11-01', 'sq', { lines: [L(225, 2, 5)] }), W('w2', '2026-11-01', 'sq', { lines: [L(102.06, 1, 5)], weightUnit: 'kg' })], 'sq');
  assert.equal(r.summary.threeByFive?.v, 225, 'P4a 225 lb and 102.06 kg combine');
  assert.equal(r.records.w2?.[0], 'First 3×5: 225 lbs', 'P4b first 3×5 after earlier entries is a record');
  r = rec([W('w1', '2026-11-01', 'sq', { lines: [L(225, 3, 5), L(240, 1, 1)] }), W('w2', '2026-11-02', 'sq', { lines: [L(235, 3, 5), L(250, 1, 1)] })], 'sq');
  assert.equal(r.records.w2?.join('|'), 'New 3×5 max: 235 lbs|New 1-rep max: 250 lbs', 'P2 3×5 before 1RM');
  r = rec([W('w1', '2025-12-01', 'pu', { lines: [L(null, 1, 10)] }), W('w2', '2026-11-02', 'pu', { lines: [L(null, 1, 20)], time: 30 }), W('w3', '2026-11-03', 'pu', { lines: [L(null, 1, 30)], time: 40 })], 'pu');
  assert.equal(r.records.w3?.join('|'), 'Most reps in a year: 50|Most reps in a month: 50|Most reps in a week: 50|Most reps in a day: 30|Longest hold: 0:40', 'P2 bodyweight order');
});

test('records: converted equal weights and distances are ties, not records', () => {
  const st = (unit, ws, du = 'mi') => ({ settings: { weightUnit: unit, distanceUnit: du }, exercises: [{ id: 'e', name: 'Sq', type: 'strength' }, { id: 'c', name: 'Run', type: 'cardio' }], workouts: ws });
  const w = (id, date, weight, u) => ({ id, date, exerciseId: 'e', lines: [{ weight, sets: 3, reps: 5 }], weightUnit: u, time: null, distance: null, distanceUnit: 'mi', createdAt: 1 });
  const run = (id, date, d, u, t) => ({ id, date, exerciseId: 'c', lines: [], weightUnit: 'lb', time: t, distance: d, distanceUnit: u, createdAt: 1 });
  assert.equal(computeRecords(st('lb', [w('a', '2026-11-01', 100, 'kg'), w('b', '2026-11-02', 220.5, 'lb')]), 'e').records.size, 0);
  assert.equal(computeRecords(st('kg', [w('a', '2026-11-01', 225, 'lb'), w('b', '2026-11-02', 102, 'kg')]), 'e').records.size, 0);
  assert.equal(computeRecords(st('lb', [w('a', '2026-11-01', 100, 'kg'), w('b', '2026-11-02', 225, 'lb')]), 'e').records.size, 1, 'a real heavier lift');
  assert.equal(computeRecords(st('mi', [run('a', '2026-11-01', 5, 'km', 1800), run('b', '2026-11-02', 3.11, 'mi', 1800)]), 'c').records.size, 0, '5 km vs 3.11 mi');
});

test('bodyweight: day, week, month, year, hold, current periods, week start', () => {
  const bw = [
    W('w1', '2026-10-26', 'pu', { lines: [L(null, 3, 15)] }),
    W('w2', '2026-10-27', 'pu', { lines: [L(null, 2, 20)] }),
    W('w3', '2026-11-02', 'pu', { lines: [L(null, 5, 10)] }),
    W('w4', '2026-11-03', 'pu', { lines: [L(20, 2, 25)] }),
    W('w5', '2026-11-10', 'pu', { lines: [L(null, 1, 30)], time: 45 }),
    W('w6', '2026-11-12', 'pu', { lines: [L(null, 1, 10)], time: 60 }),
  ];
  const r = atNow(() => rec(bw, 'pu'));
  assert.ok(r.records.w3?.includes('Most reps in a day: 50'), 'B1 most reps in a day');
  assert.ok(!(r.records.w4 || []).some((x) => x.startsWith('Most reps in a day')), 'B1 an equal day is a tie');
  assert.ok(r.records.w4?.includes('Most reps in a week: 100'), 'B2 calendar week');
  assert.ok(!(r.records.w3 || []).some((x) => x.includes('month')) && (r.records.w4 || []).includes('Most reps in a month: 100'), 'B3 month needs a previous month');
  assert.ok(!Object.values(r.records).flat().some((x) => x.includes('year')), 'B4 no year record without a previous year');
  assert.ok(r.records.w6?.includes('Longest hold: 1:00') && !r.records.w5?.some((x) => x.startsWith('Longest')), 'B5 longest hold');
  assert.ok(r.summary.current.week === 40 && r.summary.current.month === 140 && r.summary.week.v === 100, 'B6 current periods');
  const rs = atNow(() => rec(bw, 'pu', { weekStart: 0 }));
  assert.ok(rs.summary.week.v === 100 && rs.summary.current.week === 40, 'B7 week follows the week start');
});

test('cardio: standard distances within 2%, unit conversion, no pro-rating', () => {
  const r = rec([
    W('w1', '2026-11-01', 'run', { distance: 5, distanceUnit: 'km', time: 25 * 60 }),
    W('w2', '2026-11-03', 'run', { distance: 5.05, distanceUnit: 'km', time: 24 * 60 + 50 }),
    W('w3', '2026-11-05', 'run', { distance: 5.2, distanceUnit: 'km', time: 23 * 60 }),
    W('w4', '2026-11-07', 'run', { distance: 3.1, distanceUnit: 'mi', time: 24 * 60 + 30 }),
    W('w5', '2026-11-08', 'run', { distance: 1, distanceUnit: 'mi', time: 7 * 60 }),
    W('w6', '2026-11-09', 'run', { distance: 8, distanceUnit: 'mi', time: 70 * 60 }),
  ], 'run');
  assert.ok(r.records.w2?.join() === 'Fastest 5K: 24:50' && !r.records.w3 && r.records.w4?.join() === 'Fastest 5K: 24:30', 'C1');
  assert.ok(!r.records.w5 && !r.records.w6 && r.summary.distances['1mi'].time === 420 && !r.summary.distances['10k'], 'C2 first at a distance is no record; only qualifying distances');
});

test('record toast names every record', () => {
  const a = { kind: '3x5', title: 'New 3×5 max', value: '235 lbs' }, b = { kind: '1rm', title: 'New 1-rep max', value: '235 lbs' }, c = { kind: '1rm', title: 'New 1-rep max', value: '245 lbs' };
  assert.equal(recordToast([a], 'Squat'), '🏆 New 3×5 max: Squat 235 lbs');
  assert.equal(recordToast([a, b], 'Squat'), '🏆 New 3×5 max & 1-rep max: Squat 235 lbs');
  assert.equal(recordToast([a, c], 'Squat'), '🏆 New 3×5 max: Squat 235 lbs · 1-rep max 245 lbs');
  assert.equal(recordToast([a, b, c], 'Squat'), '🏆 New 3×5 max: Squat 235 lbs +2 more');
});

test('time parsing: m:ss or h:mm by size, units, decimals, limits, ambiguity', () => {
  const t = (s, type = 'cardio', flip = false) => { const x = readTime(s, type, flip); return x.error ? 'ERR' : x.sec; };
  assert.deepEqual([t('25:30'), t('6:00'), t('1:15'), t('5:59')], [1530, 360, 4500, 21540], 'cardio a:bb is m:ss when a ≥ 6, h:mm when a ≤ 5');
  assert.deepEqual([t('1:02:03'), t('25m30s'), t('1h15m'), t('45s'), t('45'), t('45', 'strength')], [3723, 1530, 4500, 45, 2700, 45]);
  assert.equal(t('1:30', 'strength'), 90);
  assert.deepEqual([t('6:30', 'cardio', true), t('1:15', 'cardio', true)], [23400, 75], 'flipping an ambiguous reading');
  assert.deepEqual([t('1,000'), t('2,5'), t('25:00:00')], ['ERR', 150, 'ERR']);
  const x = readTime('6:30', 'cardio');
  assert.ok(x.ambiguous && x.text === '6 min 30 s' && x.altText === '6 h 30 min' && !readTime('25:30', 'cardio').ambiguous);
});

test('import: exercise types are case-insensitive; old bodyweight → strength + Bodyweight; unknown → cardio with a distance, else strength', () => {
  const types = (exercises, workouts = []) => validateImport({ version: 4, tasks: [], habits: [], exercises, workouts }).data.exercises.map((e) => e.type + ':' + (e.implement || '-'));
  assert.deepEqual(types([{ id: 'a', name: 'A', type: 'bodyweight' }, { id: 'b', name: 'B', type: 'yoga' }]), ['strength:bodyweight', 'strength:barbell']);
  assert.deepEqual(types([{ id: 'a', name: 'A', type: 'Bodyweight' }, { id: 'b', name: 'B', type: 'CARDIO' }, { id: 'c', name: 'C', type: 'running' }, { id: 'd', name: 'D', type: 'yoga' }],
    [{ id: 'x', date: '2026-11-01', exerciseId: 'c', lines: [], distance: 3, distanceUnit: 'mi', time: 1500 }, { id: 'y', date: '2026-11-01', exerciseId: 'd', lines: [{ weight: null, sets: 1, reps: 5 }] }]),
  ['strength:bodyweight', 'cardio:-', 'cardio:-', 'strength:barbell']);
});
