// Finding by name (js/findLogic.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { familyRows, noteText, ownRows, rank, sortRows } from '../../js/findLogic.js';
import { addDays } from '../../js/dates.js';

const T = '2026-12-30', D = (n) => addDays(T, n);
const task = (id, title, o = {}) => ({ id, title, notes: '', date: T, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, ...o });
const daily = { type: 'daily', days: [], interval: 2 }, every = (interval) => ({ type: 'interval', days: [], interval });
const hb = (id, name, o = {}) => ({ id, name, emoji: '💧', schedule: { type: 'daily', days: [] }, goal: { type: 'check' }, archived: false, ...o });
const find = (st, q, last = () => null) => sortRows(ownRows({ habits: [], ...st }, q, T, last));

test('what matches', () => {
  assert.deepEqual([rank('wat', 'Pay the water bill'), rank('ater', 'Water'), rank('water', 'Call', 'the wáter heater'), rank('x', 'y'), rank('  ', 'y')], [3, 2, 1, 0, 0]);
  assert.deepEqual([rank('bill water', 'Pay the water bill'), rank('pay heater', 'Pay the bill', 'water heater'), rank("mom's", 'Mom’s birthday'), rank('CAFÉ', 'cafe run')], [3, 1, 3, 3]);
  assert.equal(noteText('water', 'Call', 'Ask about the water heater'), 'Note: Ask about the water heater');
  const long = noteText('drain', 'Call', `${'word '.repeat(30)}the slow drain in the kitchen ${'more '.repeat(20)}`); assert.ok(/^Note: ….*drain.*…$/.test(long) && long.length < 75, long);
});
test('each thing once, with where it stands', () => {
  const st = { tasks: [task('a', 'Water plants', { date: D(-24), recur: every(4), doneDates: { [D(-4)]: true } }), task('b', 'Water bill', { date: D(6) }), task('c', 'Old water filter', { date: D(-3) }),
    task('d', 'Water heater', { date: D(-232), done: true }), task('e', 'Call', { notes: 'about the water', date: D(1) }), task('f', 'Water gone', { archived: true, archivedOn: D(-1) }),
    task('g', 'Water softener', { date: D(-40), endsOn: D(-20), recur: daily })], habits: [hb('h', 'Drink water'), hb('i', 'Water walk', { archived: true })] };
  assert.deepEqual(find(st, 'water', (t) => (t.id === 'a' ? D(-4) : null)).map((x) => [x.id, x.group, x.small]), [
    ['c', 'Tasks', 'Late, from Dec 27'], ['a', 'Tasks', 'Today · last done Dec 26'], ['b', 'Tasks', 'Tue, Jan 5'], ['e', 'Tasks', 'Thu, Dec 31'],
    ['h', 'Habits', 'Every day'], ['i', 'Habits', 'Every day · archived'], ['g', 'Finished', 'Ended'], ['d', 'Finished', 'Done May 12']]);
  assert.equal(find(st, 'water').find((x) => x.id === 'e').note, 'Note: about the water'); assert.equal(find(st, 'water').find((x) => x.id === 'g').k, D(-20), 'its card opens on a day it had');
  assert.deepEqual(find(st, 'zzz'), []);
});
test('a repeat changed along the way is one row; a late copy is not a second one', () => {
  const st = { tasks: [task('n', 'Trash', { date: D(-50), endsOn: D(-11), recur: daily, series: 't' }), task('t', 'Trash', { date: D(-10), recur: every(7) }), task('late-t-x', 'Trash', { date: D(-2), done: true, lateOf: { id: 't', date: D(-3) } })] };
  assert.deepEqual(find(st, 'trash', () => D(-2)).map((x) => [x.id, x.small]), [['t', 'Next Sun, Jan 3 · last done Dec 28']]);
});
test('late, done and met', () => {
  const m = task('m', 'Pay', { date: '2026-11-28', recur: { type: 'monthly', days: [], interval: 2 } });
  assert.equal(find({ tasks: [m] }, 'pay')[0].small, 'Late, from Dec 28');
  assert.equal(find({ tasks: [{ ...m, doneDates: { '2026-12-28': true } }] }, 'pay')[0].small, 'Next Thu, Jan 28');
  assert.equal(find({ tasks: [task('w', 'Pay', { date: D(-9), recur: { type: 'perWeek', days: [], times: 3 } })] }, 'pay')[0].small, '3 times a week');
  assert.equal(find({ tasks: [task('y', 'Pay', { date: '2026-03-01', recur: { type: 'yearly', days: [], interval: 2 }, doneDates: { '2026-03-01': true } })] }, 'pay')[0].small, 'Next Mon, Mar 1');
  assert.equal(find({ tasks: [task('o', 'Pay', { date: '2024-03-01', done: true })] }, 'pay')[0].small, 'Done Mar 1, 2024');
});
test('household rows say whose', () => {
  const rows = sortRows(familyRows([{ id: 'f', kind: 'task', item: task('f', 'Water filter', { date: D(3) }), whose: 'Alex', who: 'x', days: [], last: null }, { id: 'g', kind: 'task', item: task('g', 'Water tank', { date: D(-9), recur: every(3) }), whose: 'Anyone', who: null, days: [D(-3)], last: D(-3) },
    { id: 'j', kind: 'task', item: task('j', 'Water sold', { date: D(-9) }), whose: 'You', who: 'me', days: [D(-9)], last: D(-8) }, { id: 'k', kind: 'habit', item: hb('k', 'Water walk'), whose: 'Alex', days: [] }], 'water', T));
  assert.deepEqual(rows.map((x) => [x.id, x.group, x.small]), [['g', 'Tasks', 'Today · last done Dec 27 · Anyone'], ['f', 'Tasks', 'Sat, Jan 2 · Alex'], ['k', 'Habits', 'Every day · Alex'], ['j', 'Finished', 'Done Dec 22 · You']]);
});
test('late rows go by Today: an older part, a marked missed one, a yearly one', () => {
  const y = (id, title, o) => task(id, title, { recur: { type: 'yearly', days: [], interval: 2 }, ...o }), made = +new Date(T + 'T12:00');
  const st = { tasks: [task('o', 'Trash', { date: D(-29), recur: { type: 'weekly', days: [2] }, endsOn: D(-1), doneDates: { [D(-8)]: true, [D(-15)]: true, [D(-22)]: true, [D(-29)]: true }, series: 's' }),
    task('n', 'Trash out', { date: T, recur: { type: 'nthDay', days: [2], interval: 2, nth: 4 }, series: 's' }), task('m', 'Trash bags', { date: D(-5), missedDates: { [D(-5)]: true } }),
    y('a', 'Trash day', { date: '2015-01-15', createdAt: made }), y('b', 'Trash late', { date: '2015-12-20', createdAt: made - 40 * 864e5 }), y('c', 'Trash far', { date: '2028-06-01' }), y('e', 'Trash skip', { date: '2025-03-10', createdAt: made, exceptions: ['2027-03-10'] })] };
  assert.deepEqual(Object.fromEntries(find(st, 'trash').map((x) => [x.id, x.small])), { o: 'Late, from Dec 29', m: 'Missed Dec 25', a: 'Next Fri, Jan 15', b: 'Late, from Dec 20', c: 'Next Jun 1, 2028', e: 'Next Mar 10, 2028' });
});
