// Repeating tasks carry to later days until the next one is due, then count as missed (js/logic.js carriedTasks, lapsed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leftDay, carriedTasks, lapsed, missedOn, nextDue, futureTasks } from '../../js/logic.js';

// 2026-12-14 is a Monday.
const task = (o = {}) => ({ id: 't', title: 'Trash out', date: '2026-12-14', time: null, recur: { type: 'weekly', days: [1, 4], interval: 2 }, done: false, doneDates: {}, exceptions: [], ...o });
const state = (tasks) => ({ settings: {}, tasks, habits: [], logs: {} });
const carried = (tasks, today) => carriedTasks(state(tasks), today).map(({ t, k }) => `${t.id}@${k}`);

test('an open Monday carries Tue and Wed, and is missed once Thursday is due', () => {
  const t = task();
  assert.deepEqual(carried([t], '2026-12-15'), ['t@2026-12-14']);
  assert.deepEqual(carried([t], '2026-12-16'), ['t@2026-12-14']);
  assert.deepEqual(carried([t], '2026-12-17'), []);
  assert.equal(nextDue(t, '2026-12-14'), '2026-12-17');
  assert.equal(lapsed(t, '2026-12-14', '2026-12-16'), false);
  assert.equal(lapsed(t, '2026-12-14', '2026-12-17'), true);
  assert.equal(missedOn(t, '2026-12-14', '2026-12-17'), true);
  // Thursday open over the weekend, missed on Monday
  assert.deepEqual(carried([t], '2026-12-20'), ['t@2026-12-17']);
  assert.equal(lapsed(t, '2026-12-17', '2026-12-21'), true);
});

test('a one-time task is left until it is marked missed, however old; a repeating one as it carries', () => {
  const t = task({ recur: { type: 'none' } });
  assert.deepEqual(['2026-12-13', '2026-12-14', '2026-12-15', '2028-12-15'].map((d) => leftDay(t, d)), [null, null, '2026-12-14', '2026-12-14']);
  assert.equal(leftDay({ ...t, missedDates: { '2026-12-14': true } }, '2026-12-15'), null);
  assert.deepEqual(['2026-12-15', '2026-12-17'].map((d) => leftDay(task(), d)), ['2026-12-14', null]);
});
test('a daily task never carries: the next one is due the next day', () => {
  const t = task({ recur: { type: 'daily', days: [], interval: 2 } });
  assert.deepEqual(carried([t], '2026-12-16'), []);
  assert.equal(lapsed(t, '2026-12-15', '2026-12-16'), true);
});

test('done, marked missed, finished late, times a week, one-offs and moved tasks never carry', () => {
  const today = '2026-12-15';
  const tasks = [
    task({ id: 'done', doneDates: { '2026-12-14': true } }),
    task({ id: 'miss', missedDates: { '2026-12-14': true } }),
    task({ id: 'late' }),
    { ...task({ id: 'late-copy' }), recur: { type: 'none', days: [], interval: 2 }, date: today, done: true, lateOf: { id: 'late', date: '2026-12-14' } },
    task({ id: 'pw', recur: { type: 'perWeek', times: 3, days: [], interval: 2 } }),
    task({ id: 'one', recur: { type: 'none', days: [], interval: 2 } }),
    task({ id: 'arch', archived: true }),
    task({ id: 'open' }),
  ];
  assert.deepEqual(carried(tasks, today), ['open@2026-12-14']);
  assert.equal(lapsed(tasks[0], '2026-12-14', '2026-12-20'), false);
});

test('a skipped day, a day handed to someone or the end of a cover still ends the carry', () => {
  // The next Thursday was skipped: Monday is still missed on Thursday.
  const skip = task({ exceptions: ['2026-12-17'] });
  assert.deepEqual(carried([skip], '2026-12-17'), []);
  assert.equal(lapsed(skip, '2026-12-14', '2026-12-17'), true);
  // A cover that ended Monday: its last day carries until the task's next day, then it's missed.
  const cover = task({ endsOn: '2026-12-14', forWho: 'x', handedOff: true });
  assert.deepEqual(carried([cover], '2026-12-16'), ['t@2026-12-14']);
  assert.equal(lapsed(cover, '2026-12-14', '2026-12-17'), true);
  // Today a day the task itself skips is not "due": nothing carries onto it from before.
  assert.equal(lapsed(task(), '2026-12-14', '2026-12-14'), false);
});

test('only one-off tasks are offered early in Future tasks', () => {
  const one = task({ id: 'one', recur: { type: 'none', days: [], interval: 2 }, date: '2026-12-18' });
  const fixed = { ...one, id: 'fixed', fixedDay: true };
  const rep = task({ id: 'rep', date: '2026-12-14' });
  const { soon } = futureTasks(state([one, fixed, rep]), '2026-12-15');
  assert.deepEqual(soon.map((x) => x.t.id), ['one']);
});
