import test from 'node:test';
import assert from 'node:assert/strict';
import { byDay, familyAhead, nextDay, onList, ownAhead, waitsFor } from '../../js/guide/aheadLogic.js';
import { futureTasks } from '../../js/logic.js';

const T = '2026-12-24'; // a Thursday
const task = (id, o = {}) => ({ id, title: id, date: T, time: null, recur: { type: 'none' }, done: false, doneDates: {}, exceptions: [], order: 1, ...o });
const rep = (id, recur, o = {}) => task(id, { recur, date: '2026-12-01', ...o });

test('what is open today, one-time tasks ahead, all of them, and one row per repeating task', () => {
  const st = { settings: {}, tasks: [task('today'), task('past', { date: '2026-12-20' }), task('ticked', { done: true }), task('missed', { missedDates: { [T]: true } }), task('soon', { date: '2026-12-25' }), task('far', { date: '2028-03-01' }), task('done', { date: '2026-12-26', done: true }),
    rep('daily', { type: 'daily' }, { doneDates: { [T]: true } }), rep('weekly', { type: 'weekly', days: [4] }, { doneDates: { [T]: true } }), rep('open', { type: 'daily' }), rep('monthly', { type: 'monthly' }, { date: '2026-12-05', doneDates: { '2026-12-05': true } }), rep('leftover', { type: 'monthly' }, { date: '2026-12-10' }), rep('gone', { type: 'daily' }, { endsOn: T, doneDates: { [T]: true } }), rep('filed', { type: 'daily' }, { archived: true })] };
  assert.deepEqual(Object.fromEntries(ownAhead(st, T).map((x) => [x.t.id, x.k])), { today: T, past: '2026-12-20', open: T, leftover: '2026-12-10', soon: '2026-12-25', far: '2028-03-01', daily: '2026-12-25', weekly: '2026-12-31', monthly: '2027-01-05' });
});
test('a skipped, finished or missed next time moves on to the one after', () => {
  const st = { settings: {}, tasks: [rep('a', { type: 'daily' }, { exceptions: ['2026-12-25'], doneDates: { [T]: true, '2026-12-26': true }, missedDates: { '2026-12-27': true } })] };
  assert.equal(ownAhead(st, T)[0].k, '2026-12-28');
});
test('a turn is the next one of the people the list is about', () => {
  const t = rep('trash', { type: 'daily' }), turn = (k) => (Number(k.slice(-2)) % 3 === 0 ? 'me' : 'max');
  const entryOn = (id, k) => ({ id, mode: 'rotate', who: ['me', 'max'], turn: turn(k), mine: turn(k) === 'me', done: false });
  const next = (whose) => familyAhead([{ id: 'trash', fields: t }], T, whose, 'me', entryOn).map((x) => x.k).join();
  assert.equal(next('mine'), '2026-12-27'); assert.equal(next('theirs'), '2026-12-25'); assert.equal(next('both'), '2026-12-25');
});
test('what is only yours is not on the household’s list; what is shared is on both', () => {
  const e = (who, mine) => ({ mode: 'anyone', who, mine, done: false });
  assert.equal(onList(e(['me'], true), 'theirs', 'me'), false);
  assert.equal(onList(e(['me', 'max'], true), 'theirs', 'me') && onList(e(['me', 'max'], true), 'mine', 'me'), true);
  assert.equal(onList(e(['max'], false), 'mine', 'me'), false);
});
test('items this person can’t see are left out, and never loop', () => {
  assert.deepEqual(familyAhead([{ id: 'x', fields: rep('x', { type: 'daily' }) }], T, 'both', 'me', () => null), []);
  assert.equal(nextDay(task('x'), T, () => true), null);
});
test('by day, then time, then name', () => {
  assert.equal(byDay([{ k: 'b', label: '1' }, { k: 'a', label: 'z' }, { k: 'a', label: 'y', time: '09:00' }, { k: 'a', label: 'c' }]).map((x) => x.label).join(''), 'ycz1');
});
test('household tasks still open today come first; an Everyone one only for those who haven’t done it', () => {
  const t = rep('dishes', { type: 'daily' }), base = { id: 'dishes', mode: 'everyone', who: ['me', 'max'], mine: true };
  const entryOn = (id, k) => ({ ...base, done: false, doneBy: [], date: k }), now = (doneBy, o = {}) => [{ ...base, done: doneBy.includes('me'), doneBy, date: T, ...o }];
  const next = (whose, list) => familyAhead([{ id: 'dishes', fields: t }], T, whose, 'me', entryOn, list).map((x) => x.k).join();
  assert.deepEqual(['mine', 'theirs', 'both'].map((w) => next(w, now(['me']))), ['2026-12-25', T, T]);
  assert.deepEqual(['mine', 'theirs', 'both'].map((w) => next(w, now(['max']))), [T, '2026-12-25', T]);
  assert.equal(next('both', now(['me', 'max'])), '2026-12-25');
  assert.equal(next('mine', now([], { mode: 'anyone', date: '2026-12-23' })), '2026-12-23', 'left over from an earlier day');
  assert.deepEqual(waitsFor(now(['max'])[0]), ['me']);
});
test('a task that must be done on its day is listed, too', () => {
  const st = { settings: {}, tasks: [task('dentist', { date: '2026-12-31', fixedDay: true })] };
  assert.deepEqual(ownAhead(st, T).map((x) => [x.t.id, x.k]), [['dentist', '2026-12-31']]);
  assert.equal(futureTasks(st, T).soon.length, 0, 'Today’s list of what can be done early leaves it out');
});
