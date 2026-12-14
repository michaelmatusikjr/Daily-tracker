// Deleting part of a repeating series: where it stops, and that past days keep their check-offs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stopFrom, endFields, occursOn, rotationTurn } from '../../js/logic.js';

const T = '2027-03-10';
test('stopFrom never reaches into the past, and keeps a check-off made today', () => {
  assert.equal(stopFrom('2027-03-15', false, T), '2027-03-15');
  assert.equal(stopFrom('2027-03-01', false, T), T, 'a past day stops from today');
  assert.equal(stopFrom(T, false, T), T);
  assert.equal(stopFrom(T, true, T), '2027-03-11', 'today already done: it stays');
  assert.equal(stopFrom('2027-03-15', true, T), '2027-03-15');
});

test('endFields ends the series the day before and drops only later records', () => {
  const t = { date: '2027-03-01', recur: { type: 'daily' }, exceptions: ['2027-03-05', '2027-03-12'], doneDates: { '2027-03-09': true, '2027-03-11': true }, missedDates: { '2027-03-08': true }, doneAt: { '2027-03-09': 5, '2027-03-11': 6 } };
  const f = endFields(t, '2027-03-11');
  assert.deepEqual(f, { endsOn: '2027-03-10', exceptions: ['2027-03-05'], doneDates: { '2027-03-09': true }, missedDates: { '2027-03-08': true }, doneAt: { '2027-03-09': 5 } });
  const x = { ...t, ...f };
  assert.ok(occursOn(x, '2027-03-10') && !occursOn(x, '2027-03-11') && !occursOn(x, '2027-04-01'));
  assert.deepEqual(endFields({ date: '2027-03-01', recur: { type: 'daily' }, endsOn: '2027-03-04' }, '2027-03-11'), { endsOn: '2027-03-04' }, 'an earlier end stays');
  assert.deepEqual(endFields({ date: '2027-03-01', recur: { type: 'daily' } }, '2027-03-11'), { endsOn: '2027-03-10' }, 'household fields: only what the item has');
});

test('ending a rotation keeps the turns before it', () => {
  const t = { date: '2027-03-01', recur: { type: 'daily' } };
  const who = ['a', 'b', 'c'];
  const ended = { ...t, ...endFields(t, '2027-03-08') };
  for (let d = 1; d <= 7; d++) { const k = `2027-03-0${d}`; assert.equal(rotationTurn(ended, who, null, k), rotationTurn(t, who, null, k)); }
});
