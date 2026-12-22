// The day's count with household items, and what is late (logic.js addEntries, lateState).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addEntries, lateState } from '../../js/logic.js';

const own = (done, total) => ({ total, done, pct: total ? done / total : 0, habits: { total: 1, done: 1, pct: 1 } });
const task = (done, x = {}) => ({ kind: 'task', item: { recur: { type: 'none' } }, done, ...x });
const habit = (done, x) => ({ kind: 'habit', item: { goal: { type: 'check' }, schedule: { type: 'daily' }, ...x }, done });

test('household items that are yours count with your own', () => {
  const p = addEntries(own(4, 4), [task(false), task(true), habit(false)]);
  assert.deepEqual([p.done, p.total], [5, 7]);
  assert.ok(p.pct < 1);
  assert.deepEqual(p.habits, { total: 1, done: 1, pct: 1 });
});
test('a day with only household items has a bar, and an empty day has none', () => {
  assert.equal(addEntries(own(0, 0), [task(true)]).pct, 1);
  assert.equal(addEntries(own(0, 0), []).pct, 0);
});
test('times-a-week, weekly and no-goal items never hold a day back', () => {
  const p = addEntries(own(1, 1), [task(false, { week: { left: 2 } }), habit(false, { schedule: { type: 'perWeek', times: 3 } }), habit(false, { goal: { type: 'none' } })]);
  assert.deepEqual([p.done, p.total], [1, 1]);
  assert.deepEqual([addEntries(own(1, 1), [task(true, { week: { left: 2 } })]).total], [2]);
});

const T = '2026-12-22', Y = '2026-12-21';
const at = (e, time, k, now = 600) => lateState(e, time, k, T, now);
test('late once its time has passed today, never when done, untimed or in the future', () => {
  assert.equal(at(task(false), '08:00', T), 'late');
  assert.equal(at(habit(false), '08:00', T), 'late');
  assert.equal(at(task(false), '10:00', T), null);
  assert.equal(at(task(false), '18:00', T), null);
  assert.equal(at(task(false), null, T), null);
  assert.equal(at(task(true), '08:00', T), null);
  assert.equal(at(task(false), '08:00', '2026-12-23'), null);
  assert.equal(at(task(false, { week: { left: 1 } }), '08:00', T), null);
});
test('an earlier day: late while it can still be done, missed once the next one is due', () => {
  const daily = { id: 'd', date: '2026-12-01', recur: { type: 'daily' }, doneDates: {}, exceptions: [] };
  const weekly = { ...daily, date: Y, recur: { type: 'weekly', days: [1], interval: 2 } };
  assert.equal(at({ kind: 'task', item: daily }, '08:00', Y), 'missed');
  assert.equal(at({ kind: 'task', item: weekly }, null, Y), 'late');
  assert.equal(at(habit(false), '08:00', Y), null);
});
