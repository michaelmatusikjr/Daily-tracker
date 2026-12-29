// One day of a repeating task moved (js/moveOne.js): own and household tasks, and whose turn stays whose.
import test from 'node:test';
import assert from 'node:assert/strict';
import { movableDay, moveOneIn, undoMoveIn, moveOneValue, undoMoveValue, movedText } from '../../js/moveOne.js';
import { occursOn, isRecurring } from '../../js/logic.js';
import { turnOf } from '../../js/turns.js';
import { addDays } from '../../js/dates.js';

const T = '2026-12-23', D = (n) => addDays(T, n), clone = (x) => JSON.parse(JSON.stringify(x)); // a Wednesday
const task = (o = {}) => ({ id: 't', title: 'Trash', notes: 'Blue bin', date: D(-10), time: '19:00', reminder: 10, emoji: '🗑️', recur: { type: 'daily', days: [], interval: 2 }, done: false, doneDates: { [D(-1)]: true }, doneAt: { [D(-1)]: 5 }, missedDates: { [D(-2)]: true }, exceptions: [D(-3)], order: 2, todayOrder: 4, createdAt: 1, ...o });

test('the repeat keeps its rule, the day is skipped once, and the copy happens once', () => {
  const s = { tasks: [task({ endsOn: D(20) }), task({ id: 'other' })] }, was = clone(s);
  assert.equal(moveOneIn(s, 't', T, D(3), 'new', 99), true);
  const [t, other, copy] = s.tasks;
  assert.deepEqual([t.recur, t.date, t.endsOn, t.doneDates, t.missedDates], [was.tasks[0].recur, was.tasks[0].date, D(20), was.tasks[0].doneDates, was.tasks[0].missedDates]);
  assert.deepEqual(t.exceptions, [D(-3), T]);
  assert.deepEqual([occursOn(t, D(-1)), occursOn(t, T), occursOn(t, D(1)), occursOn(t, D(3))], [true, false, true, true]);
  assert.equal(isRecurring(copy), false);
  assert.deepEqual([copy.id, copy.date, copy.title, copy.notes, copy.time, copy.reminder, copy.emoji], ['new', D(3), 'Trash', 'Blue bin', '19:00', 10, '🗑️']);
  assert.deepEqual([copy.done, copy.doneDates, copy.exceptions], [false, {}, []]);
  for (const f of ['doneAt', 'missedDates', 'todayOrder', 'endsOn']) assert.ok(!(f in copy), f);
  assert.deepEqual([occursOn(copy, D(3)), occursOn(copy, D(4))], [true, false]);
  assert.deepEqual(other, was.tasks[1], 'nothing else changes');
  undoMoveIn(s, 't', T, 'new', 100);
  assert.deepEqual(s.tasks.map(({ updatedAt, ...x }) => x), was.tasks, 'one Undo puts back both');
});
test('Undo keeps what changed meanwhile', () => {
  const s = { tasks: [task()] };
  moveOneIn(s, 't', T, D(1), 'new', 1);
  s.tasks[0].title = 'Trash and glass'; s.tasks[0].exceptions.push(D(5)); s.tasks.push(task({ id: 'later' }));
  undoMoveIn(s, 't', T, 'new', 2);
  assert.deepEqual([s.tasks[0].title, s.tasks[0].exceptions, s.tasks.map((x) => x.id)], ['Trash and glass', [D(-3), D(5)], ['t', 'later']]);
});
test('which days can move', () => {
  const can = (o, k = T) => movableDay(task(o), k, T);
  assert.deepEqual([can({}), can({}, D(4)), can({ recur: { type: 'weekly', days: [2] } }, D(-1)), can({ recur: { type: 'weekly', days: [1] }, doneDates: {} }, D(-2))], [true, true, false, true], 'today, a day ahead, not one that is done, one still open from Monday');
  assert.deepEqual([can({}, D(-4)), can({}, D(-3)), can({ recur: { type: 'none' }, date: T }), can({ recur: { type: 'perWeek', times: 3 } }), can({ doneDates: { [T]: true } }), can({ archived: true })], [false, false, false, false, false, false]);
});
test('what the message says', () => {
  assert.equal(movedText('Trash', D(-1), T, T), 'Moved “Trash” from Dec 22 to today');
  assert.equal(movedText('Trash', T, D(1), T), 'Moved “Trash” from Dec 23 to tomorrow');
  assert.equal(movedText('Trash', T, D(2), T), 'Moved “Trash” from Dec 23 to Dec 25');
});

const value = (o = {}) => { const { done, doneDates, doneAt, missedDates, todayOrder, ...f } = task({ exceptions: [] }); return { kind: 'task', mode: 'anyone', who: ['a', 'b'], hh: true, followers: ['a'], ...f, ...o }; };
test('a shared household task: same people, once, and the rest untouched', () => {
  for (const o of [{}, { mode: 'everyone', hh: undefined }, { mode: 'only', who: undefined, hh: undefined }, { also: ['c'] }]) {
    const v = clone(value(o)), was = clone(v), { rest, copy } = moveOneValue(v, { k: T, date: D(2), copyId: 'new', now: 7, today: T });
    assert.deepEqual(v, was, 'the stored value itself is not changed: Undo writes it back');
    assert.deepEqual(rest, { ...was, exceptions: [T] });
    const { exceptions, ...clean } = was;
    assert.deepEqual(undoMoveValue(rest, { before: was, after: rest, k: T }), clean, 'Undo leaves no trace');
    assert.deepEqual(undoMoveValue({ ...rest, title: 'New', exceptions: [T, D(4)] }, { before: was, after: rest, k: T }), { ...was, title: 'New', exceptions: [D(4)] }, 'an edit made meanwhile stays');
    assert.deepEqual([copy.mode, copy.who, copy.also, copy.hh, copy.followers], [was.mode, was.who, was.also, was.hh, was.followers]);
    assert.deepEqual([copy.id, copy.date, copy.recur.type, copy.exceptions, copy.title, copy.time], ['new', D(2), 'none', undefined, 'Trash', '19:00']);
  }
});
test('taking turns: the copy stays with whose day it was, and nobody else’s day changes', () => {
  const it = (v) => ({ id: v.id, mode: v.mode, who: ['a', 'b', 'c'], order: v.who, rot: v.rot, fields: v });
  const m = { done: new Map() }, days = Array.from({ length: 25 }, (_, i) => D(i - 10));
  const turns = (v) => days.map((k) => (occursOn(v, k) ? turnOf(m, it(v), k) : '-'));
  const base = value({ mode: 'rotate', who: ['a', 'b', 'c'], rot: { from: D(-10), swaps: { [D(-2)]: 'c', [D(6)]: 'a' } } });
  const move = (v, k, id) => { const turn = turnOf(m, it(v), k), r = moveOneValue(v, { k, date: D(9), copyId: id, turn, now: 1, today: T }); return r && { ...r, turn }; };
  const before = turns(base), one = move(base, T, 'n1');
  assert.deepEqual(turns(one.rest), before.map((x, i) => (days[i] === T ? '-' : x)));
  assert.deepEqual([one.copy.mode, one.copy.who, [...one.copy.also].sort()], ['anyone', [one.turn], ['a', 'b', 'c'].filter((x) => x !== one.turn)]);
  assert.ok(!('rot' in one.copy));
  // More days moved, later and earlier than the first
  const two = move(one.rest, D(5), 'n2'), three = move(two.rest, D(2), 'n3'), four = move(three.rest, D(1), 'n4');
  assert.deepEqual(turns(four.rest), before.map((x, i) => ([T, D(1), D(2), D(5)].includes(days[i]) ? '-' : x)));
  assert.deepEqual(undoMoveValue(one.rest, { before: base, after: one.rest, k: T }).rot, base.rot);
  // Many days: the turns of today and every day ahead stay, or the move is refused
  for (const order of [[5, 6, 7, 8, 9, 10, 11, 12], [12, 11, 10, 9, 8, 7, 6, 5], [1, 3, 5, 7, 9, 11, 13, 14]]) {
    let v = base, n = 0;
    for (const d of order) { const r = move(v, D(d), 'x' + d); if (r) { v = r.rest; n++; } }
    const gone = new Set(v.exceptions);
    assert.ok(n >= 6 && turns(v).every((x, i) => days[i] < D(-1) || x === (gone.has(days[i]) ? '-' : before[i])), order.join());
  }
  // A swapped day goes to the person who has it now
  assert.equal(move(base, D(6), 'n5').turn, 'a');
  const own = move({ ...base, hh: undefined }, T, 'n6').copy;
  assert.deepEqual([own.who.length, own.also], [1, undefined], 'not a household item: nobody new sees it');
});
