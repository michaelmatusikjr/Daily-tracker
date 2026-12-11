// Stats "Pulse" (2.5.4): the period switch and the numbers it drives.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { periodRange, pulse, PERIODS } from '../../js/pulseLogic.js';

const habit = (o = {}) => ({ id: 'h', name: 'H', goal: { type: 'check', target: 1 }, schedule: { type: 'daily', days: [] }, archived: false, order: 1, createdAt: '2026-01-01', ...o });
const task = (o = {}) => ({ id: 't', title: 'T', date: '2026-12-07', time: null, recur: { type: 'daily', days: [], interval: 1 }, done: false, doneDates: {}, exceptions: [], ...o });
const state = (o = {}) => ({ settings: { weekStart: 1 }, tasks: [], habits: [], logs: {}, workouts: [], ...o });
const TODAY = '2026-12-11'; // a Friday

test('pulse: each period and the stretch it is compared with', () => {
  const st = state();
  assert.deepEqual(PERIODS.map((p) => p.value), ['week', 'month', 'year', 'd14', 'd30']);
  const w = periodRange('week', st, TODAY);
  assert.deepEqual([w.from, w.to, w.prev.from, w.prev.to, w.vs], ['2026-12-07', TODAY, '2026-11-30', '2026-12-04', 'last week']);
  assert.equal(periodRange('week', state({ settings: { weekStart: 0 } }), TODAY).from, '2026-12-06');
  const m = periodRange('month', st, TODAY);
  assert.deepEqual([m.from, m.prev.from, m.prev.to], ['2026-12-01', '2026-11-01', '2026-11-11']);
  const m31 = periodRange('month', st, '2026-03-31'); // February has no 31st: stop at its last day
  assert.deepEqual([m31.prev.from, m31.prev.to], ['2026-02-01', '2026-02-28']);
  const y = periodRange('year', st, TODAY);
  assert.deepEqual([y.from, y.prev.from, y.prev.to], ['2026-01-01', '2025-01-01', '2025-12-11']);
  const d14 = periodRange('d14', st, TODAY);
  assert.deepEqual([d14.from, d14.prev.from, d14.prev.to], ['2026-11-28', '2026-11-14', '2026-11-27']);
  assert.equal(periodRange('d30', st, TODAY).from, '2026-11-12');
  assert.equal(periodRange('nonsense', st, TODAY).id, 'week');
});

test('pulse: habit rate vs before, no-goal totals, tasks done on the day, workout days', () => {
  const logs = { h: {}, n: { '2026-12-08': 2, '2026-12-10': 1, '2026-12-01': 5 } };
  for (const k of ['2026-12-07', '2026-12-08', '2026-12-09']) logs.h[k] = 1; // 3 of 4 past days this week (today not done yet)
  for (const k of ['2026-11-30', '2026-12-01']) logs.h[k] = 1; // 2 of 5 the same days last week
  const st = state({
    habits: [habit(), habit({ id: 'n', name: 'Mood', goal: { type: 'none' } })], logs,
    tasks: [task({ doneDates: { '2026-12-07': true, '2026-12-08': true, '2026-12-11': true } })],
    workouts: [{ id: 'a', date: '2026-12-08' }, { id: 'b', date: '2026-12-08' }, { id: 'c', date: '2026-12-02' }],
  });
  const p = pulse(st, periodRange('week', st, TODAY), TODAY);
  assert.equal(p.habits.rate, 3 / 4);
  assert.equal(p.habits.prev, 2 / 5);
  assert.equal(p.habits.rows.length, 1, 'no-goal habits have no rate');
  assert.deepEqual(p.habits.series, [1, 1, 1, 0], 'one point a day up to yesterday');
  assert.deepEqual(p.noGoal.map((x) => [x.hb.id, x.n, x.days]), [['n', 3, 2]]);
  assert.deepEqual([p.tasks.done, p.tasks.due, p.tasks.missed], [3, 5, 2], "today counts once it's done");
  assert.deepEqual([p.workouts.days, p.workouts.prev], [1, 1], 'two workouts on one day are one day');
});
