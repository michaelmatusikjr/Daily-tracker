// Guide › progress numbers (js/guide/progressLogic.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rangeOf, pastRange, customOf, monthOf, partsOf, before, measure, change, headline, records, pitchTasks, sleepByTime } from '../../js/guide/progressLogic.js';
import { setWeekStartDay, addDays } from '../../js/dates.js';

setWeekStartDay(0);
const T = '2026-12-23'; // a Wednesday
const task = (id, o = {}) => ({ id, title: id, date: '2026-12-01', recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], ...o });
const state = (o = {}) => ({ settings: {}, tasks: [], habits: [], logs: {}, workouts: [], exercises: [], sleep: {}, ...o });
const D = (st, o = {}) => ({ st, today: T, hist: [], rows: [], me: 'a', ...o });
const habit = (id, o = {}) => ({ id, name: id, schedule: { type: 'daily' }, goal: { type: 'check' }, createdAt: '2026-12-13', archived: false, ...o });
const wk = rangeOf('week', T);

test('ranges and their parts fit together exactly', () => {
  assert.deepEqual(wk, { k: 'week', from: '2026-12-20', to: '2026-12-26' });
  assert.equal(partsOf(rangeOf('year', T)).length, 12);
  for (const r of [rangeOf('year', T), monthOf('2026-02-10'), monthOf(T), wk]) {
    const p = partsOf(r);
    assert.equal(p[0].from, r.from); assert.equal(p.at(-1).to, r.to);
    p.slice(1).forEach((x, i) => assert.equal(x.from, addDays(p[i].to, 1)));
  }
  assert.deepEqual(partsOf(monthOf(T)).map((p) => p.from.slice(8) + '-' + p.to.slice(8)), ['01-05', '06-12', '13-19', '20-26', '27-31']);
});
test('the range before: same days so far while running, whole when over, none before the data', () => {
  assert.deepEqual(before(wk, T, '2026-01-01'), { from: '2026-12-13', to: '2026-12-16', vs: 'last week' });
  assert.deepEqual(before(monthOf(T), T, '2026-01-01'), { from: '2026-11-01', to: '2026-11-23', vs: 'last month' });
  assert.deepEqual(before(monthOf('2026-03-05'), T, '2026-01-01'), { from: '2026-02-01', to: '2026-02-28', vs: 'the month before' });
  assert.equal(before(rangeOf('year', T), T, '2026-01-01'), null);
});
test('other periods, and picked days split into a handful of parts', () => {
  assert.deepEqual(pastRange('lweek', T), { k: 'week', from: '2026-12-13', to: '2026-12-19' });
  assert.deepEqual(pastRange('lmonth', T), { k: 'month', from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(pastRange('lyear', T), { k: 'year', from: '2025-01-01', to: '2025-12-31' });
  assert.deepEqual(pastRange('all', T, '2024-03-05'), { k: 'custom', from: '2024-03-05', to: T });
  assert.deepEqual(customOf(T, T), { k: 'day', from: T, to: T });
  for (const [r, unit, max] of [[customOf('2026-12-20', T), 'day', 10], [pastRange('d30', T), 'week', 7], [customOf('2026-02-11', T), 'month', 13], [pastRange('all', T, '2024-03-05'), 'year', 3]]) {
    const p = partsOf(r);
    assert.ok(p.every((x) => x.unit === unit) && p.length <= max, unit);
    assert.equal(p[0].from, r.from); assert.equal(p.at(-1).to, r.to);
    p.slice(1).forEach((x, i) => assert.equal(x.from, addDays(p[i].to, 1)));
  }
  assert.deepEqual(partsOf(customOf('2026-02-11', T)).slice(0, 2), [{ k: 'custom', from: '2026-02-11', to: '2026-02-28', unit: 'month' }, { k: 'month', from: '2026-03-01', to: '2026-03-31', unit: 'month' }]);
  assert.deepEqual(before(customOf('2026-12-01', '2026-12-10'), T, '2026-01-01'), { from: '2026-11-21', to: '2026-11-30', vs: 'the 10 days before' });
});
test('habits: rate, today only once done, one day shows what is still open', () => {
  const st = state({ habits: [habit('read'), habit('water', { goal: { type: 'none' } })], logs: { read: { '2026-12-20': 1, '2026-12-21': 1, '2026-12-13': 1 }, water: { '2026-12-21': 3, '2026-12-23': 2 } } });
  const w = measure(D(st), 'habits', wk);
  assert.deepEqual([w.done, w.total], [2, 3]); // Dec 22 missed, Dec 23 still open
  assert.deepEqual(measure(D(st), 'habits', { k: 'day', from: T, to: T }), { v: 0, done: 0, total: 1 });
  assert.equal(measure(D(st), 'habits', { k: 'day', from: T, to: T, part: true }), null, 'today’s bar waits, as the chart’s own number does');
  assert.equal(measure(D(st), 'habits', { k: 'day', from: '2026-12-22', to: '2026-12-22', part: true }).v, 0);
  assert.equal(measure(D(st), 'habits', { k: 'day', from: '2026-12-25', to: '2026-12-25' }), null);
  assert.equal(measure(D(st), 'habits', wk, 'water').v, 5);
  assert.equal(change(D(st), 'habits', wk).by, 67 - 25);
  assert.deepEqual(records(D(st), 'habits', wk, 'read').map((x) => [x.k.slice(8), x.done, x.open]), [['23', false, true], ['22', false, false], ['21', true, false], ['20', true, false]]);
});
test('a weekly habit counts on the days it was logged', () => {
  const st = state({ habits: [habit('gym', { schedule: { type: 'perWeek', times: 2 } })], logs: { gym: { '2026-12-14': 1, '2026-12-16': 1, '2026-12-21': 1 } } });
  assert.equal(measure(D(st), 'habits', { k: 'day', from: '2026-12-22', to: '2026-12-22' }), null);
  assert.equal(measure(D(st), 'habits', { k: 'day', from: '2026-12-21', to: '2026-12-21' }).v, 1);
  assert.deepEqual(records(D(st), 'habits', { k: 'week', from: '2026-12-13', to: '2026-12-19' }).map((x) => x.k), ['2026-12-16', '2026-12-14']);
});
test('tasks: the number and its records agree, household ones included; missed and open apart', () => {
  const st = state({ tasks: [task('a', { date: '2026-12-21', done: true, doneOn: '2026-12-21', completedAt: 5 }), task('b', { date: '2026-12-22', recur: { type: 'daily', days: [], interval: 2 }, doneDates: { '2026-12-22': true } }), task('c', { date: T })] });
  const hist = [{ id: 'h', title: 'Dishes', k: '2026-12-22', at: 9, aid: 'a' }, { id: 'h', title: 'Dishes', k: '2026-12-21', at: 9, aid: 'b' }, { id: 'x', title: '', k: '2026-12-21', aid: 'a', deleted: true }];
  const d = D(st, { hist }), m = measure(d, 'tasks', wk);
  assert.deepEqual([m.v, m.missed, m.open], [3, 0, 2]);
  assert.equal(records(d, 'tasks', wk).length, m.v);
  assert.equal(records(d, 'tasks', wk, null, 'open').length, 2);
  assert.equal(measure(d, 'house', wk).v, 2);
  assert.equal(measure(d, 'house', wk, 'b').v, 1);
  assert.equal(records(d, 'house', wk).length, 2);
});
test('pitched in: a task shared by several counts once in the total and once per person helped', () => {
  const rows = [{ doer: 'a', for: 'b', id: '1', k: '2026-12-21', at: 2 }, { doer: 'a', for: 'c', id: '1', k: '2026-12-21', at: 2, dup: true }, { doer: 'b', for: 'a', id: '2', k: '2026-12-22', at: 1 }, { doer: 'b', for: 'a', id: '2', k: '2026-12-01', at: 1 }];
  const d = D(state(), { rows });
  assert.deepEqual(measure(d, 'pitch', wk), { v: 2, mine: 1 });
  const t = pitchTasks(rows, 'a');
  assert.deepEqual(t.map((x) => [x.id, x.did, x.got]), [['2', 0, 2], ['1', 1, 0]]);
  assert.deepEqual(t[1].pairs.map((l) => l.map((x) => x.for)), [['b'], ['c']]);
  assert.deepEqual(pitchTasks(rows, 'c').map((x) => [x.id, x.did, x.got]), [['1', 0, 1]]);
});
test('pitched in by task: one entry per task with both directions, most often first, times newest first', () => {
  const row = (doer, f, id, k) => ({ doer, for: f, id, title: id, k, at: 1 });
  const rows = [row('a', 'b', 'dogs', '2026-12-20'), row('b', 'a', 'dogs', '2026-12-21'), row('a', 'b', 'dogs', '2026-12-22'), row('b', 'c', 'dogs', '2026-12-22'), row('c', 'a', 'trash', '2026-12-22')];
  const t = pitchTasks(rows, 'a');
  assert.deepEqual(t.map((x) => [x.title, x.did, x.got]), [['dogs', 2, 1], ['trash', 0, 1]]);
  assert.deepEqual(t[0].pairs.map((l) => [l[0].doer, l[0].for, l.map((x) => x.k)]), [['a', 'b', ['2026-12-22', '2026-12-20']], ['b', 'a', ['2026-12-21']]]);
});
test('sleep: hours when most nights have them, else the rating; empty nights are left out', () => {
  const st = state({ sleep: { '2026-12-20': { rating: 4, asleep: '23:00', woke: '06:30', wakeups: null }, '2026-12-21': { rating: 2, asleep: '00:30', woke: '06:30', wakeups: 1 }, '2026-12-22': { rating: null, asleep: null, woke: null, wakeups: null, skipped: true } } });
  assert.equal(sleepByTime(st), true);
  assert.deepEqual(measure(D(st), 'sleep', wk), { v: 405, rating: 3, time: 405 });
  assert.equal(records(D(st), 'sleep', wk).length, 2);
  const rated = state({ sleep: { '2026-12-20': { rating: 4 }, '2026-12-21': { rating: 5 } } });
  assert.equal(measure(D(rated), 'sleep', wk).v, 4.5);
});
test('workouts count days, not entries', () => {
  const st = state({ workouts: [{ id: '1', exerciseId: 'x', date: '2026-12-21' }, { id: '2', exerciseId: 'y', date: '2026-12-21' }, { id: '3', exerciseId: 'x', date: '2026-12-22' }] });
  assert.equal(measure(D(st), 'work', wk).v, 2); assert.equal(measure(D(st), 'work', wk, 'y').v, 1);
  assert.equal(records(D(st), 'work', wk).length, 3);
});
test('headline names what moved and stays quiet otherwise', () => {
  const logs = { read: Object.fromEntries(['13', '20', '21', '22'].map((d) => [`2026-12-${d}`, 1])) };
  assert.equal(headline(D(state({ habits: [habit('read')], logs })), wk, ['habits', 'tasks']), 'Habits are up');
  assert.equal(headline(D(state()), wk, ['tasks']), 'Your week so far');
});

test('habits: a late one counts against this week and reads Late in today’s list', () => {
  const st = state({ habits: [habit('read', { createdAt: T }), habit('walk', { createdAt: T, target: '09:00' })], logs: { read: { [T]: 1 } } });
  const d = D(st, { now: 10 * 60 }), w = measure(d, 'habits', wk);
  assert.deepEqual([w.done, w.total, w.v], [1, 2, 0.5]);
  assert.deepEqual(measure({ ...d, now: 8 * 60 }, 'habits', wk), { v: 1, done: 1, total: 1 });
  const today = records(d, 'habits', { k: 'day', from: T, to: T });
  assert.deepEqual(today.map((x) => [x.hb.id, x.done, x.late]), [['read', true, false], ['walk', false, true]]);
});
