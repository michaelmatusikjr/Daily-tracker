// Yearly and 2nd or last Tuesday repeats (js/repeats.js), and what the reminder server gets (js/serverRepeat.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fitNth, isLast, nthOf, ordinal } from '../../js/repeats.js';
import { carryDay, lapsed, nextDue, occursOn, recurrenceLabel } from '../../js/logic.js';
import { serverRepeat } from '../../js/serverRepeat.js';
import { editTask, nextText, startFields } from '../../js/taskEdit.js';
import { normTask } from '../../js/store/normalize.js';
import { nextFire, occursOn as serverOccurs } from '../../server/src/recur.js';
import { addDays } from '../../js/dates.js';

const t = (date, recur, o = {}) => ({ id: 't', title: 'x', date, recur: { days: [], interval: 2, ...recur }, doneDates: {}, exceptions: [], ...o });
const days = (x, a, b) => { const out = []; for (let k = a; k <= b; k = addDays(k, 1)) if (occursOn(x, k)) out.push(k); return out; };
const second = t('2027-01-12', { type: 'nthDay', nth: 2 }), last = t('2027-01-29', { type: 'nthDay', nth: -1 }), leap = t('2024-02-29', { type: 'yearly' });

test('the 2nd Tuesday and the last Friday', () => {
  assert.deepEqual(days(second, '2027-01-01', '2027-05-31'), ['2027-01-12', '2027-02-09', '2027-03-09', '2027-04-13', '2027-05-11']);
  assert.deepEqual(days(last, '2027-01-01', '2027-05-31'), ['2027-01-29', '2027-02-26', '2027-03-26', '2027-04-30', '2027-05-28']);
  assert.deepEqual([recurrenceLabel(second, []), recurrenceLabel(last, [])], ['Monthly on the 2nd Tuesday', 'Monthly on the last Friday']);
  assert.equal(days(last, '2027-01-01', '2036-12-31').length, 120, 'one a month, every month');
});
test('once a year; Feb 29 falls on Feb 28 in other years', () => {
  assert.deepEqual(days(leap, '2024-01-01', '2028-12-31'), ['2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29']);
  assert.deepEqual(days(t('2026-02-28', { type: 'yearly' }), '2026-01-01', '2028-12-31'), ['2026-02-28', '2027-02-28', '2028-02-28']);
  assert.equal(recurrenceLabel(leap, []), 'Every year on Feb 29');
});
test('which choices a date has', () => {
  assert.deepEqual([nthOf('2027-01-26'), isLast('2027-01-26'), isLast('2027-01-24')], [4, true, false]);
  assert.deepEqual([fitNth('2027-01-12', 4), fitNth('2027-01-26', -1), fitNth('2027-01-26', 4), fitNth('2027-01-31', 2), fitNth('2027-01-12', -1)], [2, -1, 4, -1, 2]);
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 31].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '31st']);
});
test('late until the next one, like every other repeat', () => {
  const y = t('2026-03-01', { type: 'yearly' });
  assert.equal(nextDue(y, '2026-03-01'), '2027-03-01'); assert.equal(carryDay(y, '2026-12-30'), '2026-03-01'); assert.ok(!lapsed(y, '2026-03-01', '2026-12-30') && lapsed(y, '2026-03-01', '2027-03-01'));
  assert.equal(carryDay(second, '2027-02-08'), '2027-01-12');
});
test('changed from some day on, they keep their day', () => {
  assert.deepEqual(startFields(second, '2027-03-01'), { date: '2027-03-09' });
  assert.deepEqual(startFields(t('2025-06-03', { type: 'yearly' }), '2027-01-01'), { date: '2027-06-03' });
  assert.deepEqual(startFields(leap, '2026-06-01'), { clearedBefore: '2026-06-01' }, 'Feb 29 stays the 29th');
  const s = { tasks: [t('2026-10-13', { type: 'monthly' }, { title: 'Bill', doneDates: { '2026-10-13': true } })] };
  editTask(s, 't', { date: '2026-10-13', recur: { type: 'nthDay', nth: 2, days: [], interval: 2 } }, { today: '2026-12-30', now: 1, newId: 'n', keep: true });
  assert.deepEqual(s.tasks.map((x) => [x.id, x.date, x.recur.type]), [['t', '2027-01-12', 'nthDay'], ['n', '2026-10-13', 'monthly']]);
});
test('stored data', () => {
  assert.deepEqual(normTask(second, 0).recur, { type: 'nthDay', days: [], interval: 2, nth: 2 });
  assert.equal(normTask(t('2027-01-12', { type: 'nthDay', nth: 9 }), 0).recur.nth, 2); assert.equal('nth' in normTask(leap, 0).recur, false);
});
test('the server fires on the same days', () => {
  for (const [x, today] of [[second, '2026-12-30'], [second, '2027-06-08'], [last, '2027-03-31'], [leap, '2026-12-30'], [t('2026-12-31', { type: 'yearly' }), '2026-12-31'], [t('2027-01-12', { type: 'nthDay', nth: 2 }, { endsOn: '2027-04-13' }), '2027-01-01']]) {
    const r = serverRepeat(x, today), rule = { recur: r.recur, exceptions: r.skip, until: r.until };
    for (let k = addDays(today, -1); k <= addDays(today, 700); k = addDays(k, 1)) assert.equal(serverOccurs(rule, k), occursOn(x, k), `${x.recur.type} ${k}`);
    assert.ok(r.skip.length <= 100 && ['weekly', 'monthly'].includes(r.recur.type));
  }
  assert.deepEqual(serverRepeat(second, '2027-06-08'), serverRepeat(second, '2027-06-20'), 'the same all month, so it isn’t sent again');
  const w = serverRepeat(second, '2027-01-13');
  assert.equal(nextFire({ time: '09:00', recur: w.recur, exceptions: w.skip, skipDates: ['2027-01-12'], until: w.until }, 'America/Chicago', Date.parse('2027-01-12T12:00:00Z')).date, '2027-02-09');
});
test('the other repeats are sent as before', () => {
  assert.deepEqual(serverRepeat(t('2026-12-01', { type: 'interval', interval: 3 }), '2026-12-30'), { recur: { type: 'interval', start: '2026-12-01', interval: 3 }, skip: [], until: null });
  assert.deepEqual(serverRepeat(t('2026-12-01', { type: 'perWeek', times: 3 }), '2026-12-30').recur, { type: 'daily', start: '2026-12-01' });
  assert.equal(serverRepeat(t('2026-12-01', { type: 'none' }), '2026-12-30'), null);
});
test('the form’s next days', () => {
  assert.equal(nextText({ date: '2027-01-12', recur: second.recur }, '2027-01-05'), 'Next: Tue, Feb 9 · Tue, Mar 9 · Tue, Apr 13');
  assert.equal(nextText({ date: '2024-02-29', recur: leap.recur }, '2027-01-05'), 'Next: Feb 28, 2027 · Feb 29, 2028 · Feb 28, 2029');
  assert.equal(nextText({ date: '2027-01-12', recur: { type: 'daily' }, endsOn: '2027-01-13' }, '2027-01-05'), 'Next: Wed, Jan 13');
});
