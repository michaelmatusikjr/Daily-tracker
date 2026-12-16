// End dates on repeating tasks: the last day it can show, and the last repeat on or before it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { occursOn, tasksOn, lastOccurrence, perWeekEnd, recurrenceLabel } from '../../js/logic.js';
import { normTask } from '../../js/store/normalize.js';

// 2026-12-14 is a Monday.
const task = (recur, o = {}) => ({ id: 't', title: 'Trash out', date: '2026-12-14', time: null, recur: { days: [], interval: 2, ...recur }, done: false, doneDates: {}, exceptions: [], ...o });

test('a Monday task ending on a Friday last shows the Monday before', () => {
  const t = task({ type: 'weekly', days: [1] }, { endsOn: '2026-12-25' });
  assert.equal(lastOccurrence(t, '2026-12-25'), '2026-12-21');
  assert.equal(occursOn(t, '2026-12-21'), true);
  assert.equal(occursOn(t, '2026-12-28'), false);
  assert.equal(tasksOn({ tasks: [t] }, '2026-12-28').length, 0);
  assert.equal(recurrenceLabel(t, ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']), 'Weekly · Mon, until Dec 25');
});

test('the end date itself counts when it is a repeat day', () => {
  assert.equal(lastOccurrence(task({ type: 'daily' }), '2026-12-20'), '2026-12-20');
  assert.equal(lastOccurrence(task({ type: 'interval', interval: 3 }), '2026-12-22'), '2026-12-20');
  assert.equal(lastOccurrence(task({ type: 'monthly' }), '2027-02-10'), '2027-01-14');
  assert.equal(lastOccurrence(task({ type: 'weekdays' }), '2026-12-20'), '2026-12-18');
});

test('no repeat day between the start and the end', () => {
  assert.equal(lastOccurrence(task({ type: 'weekly', days: [1] }, { date: '2026-12-15' }), '2026-12-18'), null);
  assert.equal(lastOccurrence(task({ type: 'daily' }), '2026-12-13'), null);
});

test('times a week: an end date runs to the Saturday of its week', () => {
  assert.equal(perWeekEnd('2026-12-16'), '2026-12-19');
  assert.equal(perWeekEnd('2026-12-13'), '2026-12-19');
  assert.equal(perWeekEnd('2026-12-19'), '2026-12-19');
  const t = task({ type: 'perWeek', times: 3 }, { endsOn: '2026-12-19' });
  assert.equal(occursOn(t, '2026-12-19'), true);
  assert.equal(occursOn(t, '2026-12-20'), false);
});

test('past check-offs stay when an end date is added', () => {
  const t = normTask(task({ type: 'daily' }, { endsOn: '2026-12-16', doneDates: { '2026-12-14': true, '2026-12-15': true } }), 0);
  assert.equal(t.endsOn, '2026-12-16');
  assert.deepEqual(Object.keys(t.doneDates), ['2026-12-14', '2026-12-15']);
  assert.equal(normTask(task({ type: 'none' }, { endsOn: '2026-12-16' }), 0).endsOn, undefined);
  assert.equal(normTask(task({ type: 'daily' }, { endsOn: null }), 0).endsOn, undefined);
});
