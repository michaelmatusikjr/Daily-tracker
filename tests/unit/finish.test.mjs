// When a late task was done (js/finish.js) and a workout left running (js/workoutLeft.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { finishedOf, finishIn, refinishIn, whenChoices, whenWords } from '../../js/finish.js';
import { dayFor, isLeft, lastTap, leftWords } from '../../js/workoutLeft.js';
import { lateFrom } from '../../js/logic.js';

const at = (k, hh, mm = 0) => new Date(`${k}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`).getTime();
const T = '2026-12-29', Y = '2026-12-28', M = '2026-12-26';
const task = (o = {}) => ({ id: 't', title: 'Trash', date: Y, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, ...o });
const daily = (o = {}) => task({ date: M, recur: { type: 'daily', days: [], interval: 2 }, ...o });

test('the answers name the days, and the due day only where it is none of the others', () => {
  const ids = (due) => whenChoices(due, at(T, 14, 6), '12').map((c) => c.id);
  assert.deepEqual([ids(Y), ids(M), ids(null)], [['now', 'yesterday', 'other'], ['now', 'yesterday', 'due', 'other'], ['now', 'yesterday', 'other']]);
  assert.equal(whenChoices(Y, at(T, 14, 6), '12')[1].small, 'Mon, Dec 28, the day it was due');
  assert.equal(whenWords({ day: T, at: at(T, 14, 6) }, T, '12'), 'today, 2:06 PM');
  assert.equal(whenWords({ day: Y, at: null }, T, '12'), 'yesterday');
});
test('a one-time task done yesterday, on its day, is on time; done today it is late', () => {
  const s = { tasks: [task()] };
  finishIn(s, 't', Y, { day: Y, at: null }, 5);
  assert.ok(s.tasks[0].done && !s.tasks[0].doneOn && !('completedAt' in s.tasks[0]));
  refinishIn(s, 't', Y, { day: T, at: at(T, 9) }, 6);
  assert.deepEqual([s.tasks[0].doneOn, lateFrom(s.tasks[0], T), finishedOf(s.tasks[0], T).when.at], [T, Y, at(T, 9)]);
});
test('a repeating task done late leaves a copy on the day it was done; put back to its day, the copy goes', () => {
  const s = { tasks: [daily()] };
  finishIn(s, 't', Y, { day: T, at: at(T, 9) }, 5);
  assert.deepEqual(s.tasks.map((t) => [t.id, t.date]), [['t', M], [`late-t-${Y}`, T]]);
  assert.equal(refinishIn(s, `late-t-${Y}`, T, { day: Y, at: at(Y, 21) }, 6), 't');
  assert.deepEqual([s.tasks.length, s.tasks[0].doneDates, s.tasks[0].doneAt], [1, { [Y]: true }, { [Y]: at(Y, 21) }]);
});
test('a workout is left after 2 hours with no tap, and past midnight it stays on the evening it began', () => {
  const a = { startedAt: at(Y, 23, 30), stepStart: at(T, 0, 20), day: Y, began: at(Y, 23, 30), tappedAt: at(T, 0, 20) };
  assert.deepEqual([isLeft(a, at(T, 2, 19)), isLeft(a, at(T, 2, 20)), lastTap({ ...a, tappedAt: undefined })], [false, true, at(T, 0, 20)]);
  assert.deepEqual([dayFor(a, at(T, 0, 20)), dayFor(a, at(T, 8)), dayFor({ startedAt: at(Y, 21) }, at(Y, 22))], [Y, T, Y]);
  const w = leftWords({ ...a, began: at(Y, 21), tappedAt: at(Y, 21, 5) }, at(T, 8), '12');
  assert.deepEqual(w, { started: 'started last night at 9 PM', yes: 'Yes, last night', tap: 'Mon, Dec 28, 9:05 PM, your last tap' });
  assert.equal(leftWords({ ...a, tappedAt: at(M, 12) }, at(T, 8), '12').yes, 'Yes, on Sat, Dec 26');
  assert.equal(leftWords({ ...a, tappedAt: at(T, 9) }, at(T, 12), '12').yes, 'Yes, earlier today');
});
