// Saving an edited task (js/taskEdit.js): a finished task made to repeat stays done on its day.
import test from 'node:test';
import assert from 'node:assert/strict';
import { editTask, startFields } from '../../js/taskEdit.js';
import { isTaskDone, occursOn, tasksOn } from '../../js/logic.js';
import { addDays } from '../../js/dates.js';

const T = '2026-12-23', D = (n) => addDays(T, n); // a Wednesday
const opts = { today: T, now: 99, newId: 'new' };
const once = (o = {}) => ({ id: 't', title: 'Trash', date: T, time: null, recur: { type: 'none', days: [], interval: 2 }, done: true, completedAt: 7, doneDates: {}, exceptions: [], ...o });
const every = (type, o = {}) => ({ type, days: [], interval: 2, ...o });
const shows = (s, k) => tasksOn(s, k).map((t) => `${t.id}${isTaskDone(t, k) ? ' done' : ''}`);
const edit = (t, data) => { const s = { tasks: [t] }; editTask(s, 't', data, opts); return s; };

test('done today, then every day: done today, back tomorrow', () => {
  const s = edit(once(), { recur: every('daily') });
  assert.equal(s.tasks.length, 1);
  assert.deepEqual([D(-1), T, D(1)].map((k) => shows(s, k)), [[], ['t done'], ['t']]);
  assert.equal(s.tasks[0].doneAt[T], 7, 'with the time it was finished');
  assert.ok(!('completedAt' in s.tasks[0]) && s.tasks[0].done === false);
});
test('a task due on Monday and finished today: today stays done, the days between are not missed', () => {
  const s = edit(once({ date: D(-2), doneOn: T }), { recur: every('daily') });
  assert.deepEqual([D(-2), D(-1), T, D(1)].map((k) => shows(s, k)), [[], [], ['t done'], ['t']]);
});
test('finished days ago, or on a day the repeat leaves out: the finished one stays where it is', () => {
  const old = edit(once({ date: D(-4) }), { recur: every('daily') });
  assert.deepEqual([D(-4), D(-3), T].map((k) => shows(old, k)), [['new done'], [], ['t']]);
  const fri = edit(once(), { recur: every('weekly', { days: [5] }) });
  assert.deepEqual([T, D(2), D(9)].map((k) => shows(fri, k)), [['new done'], ['t'], ['t']]);
  const late = edit(once({ lateOf: { id: 'series', date: D(-7) } }), { recur: every('daily') });
  assert.deepEqual([T, D(1)].map((k) => shows(late, k)), [['new done'], ['t']]);
  assert.ok(late.tasks.find((t) => t.id === 'new').lateOf && !late.tasks.find((t) => t.id === 't').lateOf);
});
test('any other edit saves as before', () => {
  const s = edit(once({ done: false, completedAt: undefined }), { title: 'Bins', recur: every('daily'), endsOn: null });
  assert.deepEqual([s.tasks.length, s.tasks[0].title, shows(s, T), 'endsOn' in s.tasks[0]], [1, 'Bins', ['t'], false]);
  const moved = edit(once({ date: D(-2), doneOn: T }), { date: D(1) });
  assert.ok(moved.tasks[0].done && !('doneOn' in moved.tasks[0]));
});
test('a repeat keeps its rhythm when it starts later', () => {
  assert.deepEqual(startFields({ date: D(-5), recur: every('interval', { interval: 3 }) }, T), { date: D(1) });
  assert.deepEqual(startFields({ date: '2026-01-31', recur: every('monthly') }, '2026-02-10'), { clearedBefore: '2026-02-10' });
  assert.deepEqual(startFields({ date: '2026-01-15', recur: every('monthly') }, '2026-02-10'), { date: '2026-02-15' });
  const w = startFields({ date: D(-7), recur: every('weekly') }, D(1));
  assert.deepEqual([w.date, w.recur.days], [D(1), [3]], 'weekly without days: the weekday it started on');
  assert.equal(occursOn({ date: w.date, recur: w.recur }, D(7)), true);
});

// A changed repeat (Mick, 2026-12-29: 2B): days before today stay, unless the box is ticked.
const tue = (o = {}) => once({ date: D(-29), recur: every('weekly', { days: [2] }), done: false, completedAt: undefined, doneDates: { [D(-22)]: true, [D(-15)]: true, [D(-8)]: true, [D(-1)]: true }, ...o });
const change = (t, data, keep = true) => { const s = { tasks: [t] }; editTask(s, 't', data, { ...opts, keep }); return s; };
const span = (s, a, b) => { const out = {}; for (let n = a; n <= b; n++) { const x = shows(s, D(n)); if (x.length) out[n] = x.join(); } return out; };
test('Tuesday to Thursday: done Tuesdays stay done, Thursdays start this week', () => {
  const s = change(tue(), { recur: every('weekly', { days: [4] }) });
  assert.deepEqual(span(s, -23, 9), { '-22': 'new done', '-15': 'new done', '-8': 'new done', '-1': 'new done', 1: 't', 8: 't' });
  assert.deepEqual([s.tasks.find((x) => x.id === 'new').endsOn, s.tasks.find((x) => x.id === 't').date], [D(-1), T]);
});
test('with the box ticked, or from anywhere but the form, the past changes with it', () => {
  const s = change(tue(), { recur: every('weekly', { days: [4] }) }, false);
  assert.equal(s.tasks.length, 1);
  assert.deepEqual(span(s, -14, -1), { '-13': 't', '-8': 't done', '-6': 't', '-1': 't done' }, 'what was checked off stays on its day');
  s.tasks[0].exceptions = [D(-1)];
  assert.deepEqual(span(s, -14, -1), { '-13': 't', '-8': 't done', '-6': 't' }, 'a skipped day stays gone');
});
test('done today, a new repeat starts tomorrow; a later start date keeps the past, too', () => {
  const day = once({ date: D(-5), recur: every('daily'), done: false, doneDates: { [D(-1)]: true, [T]: true } });
  assert.deepEqual(span(change(day, { recur: every('interval', { interval: 3 }) }), -2, 5), { '-2': 'new', '-1': 'new done', 0: 'new done', 1: 't', 4: 't' });
  assert.deepEqual(span(change(tue(), { date: D(20) }), -8, 13), { '-8': 'new done', '-1': 'new done' });
});
test('the repeat taken off: the past stays and one is left', () => {
  const s = change(tue(), { recur: every('none') });
  assert.deepEqual(span(s, -8, 20), { '-8': 'new done', '-1': 'new done', 6: 't' });
});
test('a late copy goes with the past it belongs to; a new title splits nothing', () => {
  const late = { ...once({ id: 'l', date: D(-7), lateOf: { id: 't', date: D(-8) } }) }, s = { tasks: [tue({ doneDates: {} }), late] };
  editTask(s, 't', { recur: every('weekly', { days: [4] }) }, { ...opts, keep: true });
  assert.equal(s.tasks.find((x) => x.id === 'l').lateOf.id, 'new');
  assert.equal(change(tue(), { title: 'Bins' }).tasks.length, 1);
});
