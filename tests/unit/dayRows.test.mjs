// The day card's rows: timed tasks by time, then anytime in Today's order; done and missed handled as on Today.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayRows } from '../../js/logic.js';

const day = '2026-12-21';
const task = (id, title, o = {}) => ({ id, title, date: day, time: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, ...o });
const fam = (id, title, o = {}, e = {}) => ({ id, kind: 'task', mode: 'everyone', item: { id, title, date: day, time: null, ...o }, done: false, ...e });
const titles = (rows) => rows.map((r) => r.title);

test('timed first by time across own and household; anytime in order; done anytime set apart', () => {
  const st = { tasks: [
    task('a', 'Pay the water bill', { order: 2 }),
    task('b', 'Pick up Maddie', { time: '15:15' }),
    task('c', 'Vitamins', { order: 1, done: true, doneOn: day }),
    task('d', 'Call about the fence', { order: 3 }),
    task('m', 'Missed one', { missedDates: { [day]: true } }),
  ], settings: { hhAnyOrder: {} } };
  const hh = [
    fam('f1', 'Feed the dogs (AM)', { time: '06:30' }, { done: true }),
    fam('f2', 'Take out the trash', {}, { mode: 'rotate' }),
    fam('f3', 'Unload the dishwasher', {}, { mode: 'anyone' }),
    { id: 'h1', kind: 'habit', mode: 'everyone', item: { id: 'h1', name: 'Read' }, done: false },
  ];
  const d = dayRows(day, st, hh, day);
  assert.deepEqual(titles(d.timed), ['Feed the dogs (AM)', 'Pick up Maddie']);
  assert.deepEqual(titles(d.open), ['Pay the water bill', 'Call about the fence', 'Take out the trash', 'Unload the dishwasher']);
  assert.deepEqual(titles(d.done), ['Vitamins']);
  assert.equal(d.total, 7);
  assert.equal(d.left, 5);
  assert.deepEqual(d.open.slice(2).map((r) => r.tag), ['Your turn', 'Household']);
});

test('a household task moved in Today keeps its place', () => {
  const st = { tasks: [task('a', 'Mine', { order: 1 })], settings: { hhAnyOrder: { f1: 0 } } };
  const d = dayRows(day, st, [fam('f1', 'Moved up')], day);
  assert.deepEqual(titles(d.open), ['Moved up', 'Mine']);
});

test('on today, tasks from earlier days come first with the day they were due; other days have none', () => {
  // 2026-12-21 is a Monday: last Friday's weekly chore carries over until next Friday.
  const weekly = task('w', 'Weekly chore', { date: '2026-12-14', recur: { type: 'weekly', days: [5], interval: 2 } }); // Fridays
  const st = { tasks: [task('o', 'Old one-off', { date: '2026-12-18' }), weekly, task('t', 'Today one')], settings: {} };
  const hhEarly = [fam('f9', 'Mow', { date: '2026-12-20' }, { date: '2026-12-20', mode: 'anyone' }), fam('f8', 'Done already', {}, { date: '2026-12-20', done: true })];
  const d = dayRows(day, st, [], day, hhEarly);
  assert.deepEqual(d.early.map((r) => [r.title, r.due, r.tag]), [['Old one-off', '2026-12-18', null], ['Weekly chore', '2026-12-18', null], ['Mow', '2026-12-20', 'Household']]);
  assert.deepEqual(titles(d.open), ['Today one']);
  assert.equal(d.total, 4);
  assert.equal(d.left, 4);
  assert.deepEqual(dayRows('2026-12-22', st, [], day, hhEarly).early, []);
});
