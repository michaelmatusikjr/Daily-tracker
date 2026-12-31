// Being away and handed-off turns (js/awayPlan.js, js/turns.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('handed off: a swapped day was the turn of the person who gave it up', async () => {
  const { coverOf } = await import('../../js/turns.js');
  const it = { id: 'bins', mode: 'rotate', who: ['a', 'b'], order: ['a', 'b'], fields: { date: '2026-11-16', recur: { type: 'daily' } }, rot: { from: '2026-11-16', swaps: { '2026-11-16': 'b' } } };
  const m = { done: new Map() };
  assert.equal(coverOf(m, it, '2026-11-16'), 'a', 'the swapped day was a’s turn');
  assert.equal(coverOf(m, it, '2026-11-17'), null, 'no swap, no hand-off');
  m.done.set('bins', new Map([['2026-11-16', { any: { cov: 'a' } }]]));
  assert.equal(coverOf(m, it, '2026-11-16'), 'a', 'the record wins');
});

test('I’m away: one-time tasks move, repeating ones skip, take-turns days for owners or an owner’s help', async () => {
  const { awayRows, pickFor, nextTurn } = await import('../../js/awayPlan.js');
  const { turnOf } = await import('../../js/turns.js');
  const rot = { id: 'bins', kind: 'task', mode: 'rotate', who: ['a', 'b'], order: ['a', 'b'], fields: { title: 'Bins', date: '2026-11-16', recur: { type: 'daily' } }, rot: { from: '2026-11-16' } };
  const m = { items: new Map([['bins', rot]]), done: new Map() };
  const tasks = [
    { id: 'book', title: 'Book', date: '2026-11-18', recur: { type: 'none' } },
    { id: 'walk', title: 'Walk', date: '2026-11-01', recur: { type: 'daily' }, exceptions: [] },
    { id: 'old', title: 'Old', date: '2026-11-01', recur: { type: 'none' } },
  ];
  const base = { tasks, m, me: 'a', start: '2026-11-16', end: '2026-11-19', others: [{ aid: 'b' }], canHand: () => true, turnOf };
  const mem = awayRows({ ...base, owner: false });
  assert.deepEqual(mem.map((r) => [r.id, r.def, r.days.length]), [['book', 'move', 1], ['walk', 'skip', 4], ['bins', 'ask', 2]]);
  assert.deepEqual(mem[1].opts, ['skip', 'give:b', 'ask', 'leave']);
  const own = awayRows({ ...base, owner: true });
  assert.deepEqual(own[2].opts, ['skip', 'give:b', 'leave']);
  assert.equal(pickFor(own[0], 'grab'), 'grab');
  assert.equal(pickFor(mem[2], 'grab'), 'ask', 'a choice the row doesn’t have keeps its default');
  assert.equal(nextTurn(rot, 'b'), 'a');
  const { restChoices, takeChoice } = await import('../../js/awayPlan.js');
  // A turn can go to someone who doesn't take turns, and they can be away, too.
  m.people = new Map(['a', 'b', 'c'].map((x) => [x, {}]));
  assert.deepEqual(awayRows({ ...base, owner: true, others: [{ aid: 'b' }, { aid: 'c' }] })[2].opts, ['skip', 'give:b', 'give:c', 'leave']);
  const lent = { ...m, items: new Map([['bins', { ...rot, rot: { ...rot.rot, swaps: { '2026-11-16': 'c' } } }]]) };
  const guest = awayRows({ ...base, tasks: [], m: lent, me: 'c', owner: true, others: [{ aid: 'a' }] });
  assert.deepEqual([guest[0].days, guest[0].opts, guest[0].def], [['2026-11-16'], ['give:a', 'leave'], 'leave']);
  assert.ok(!mem.some((r) => r.opts.includes('grab')), 'a member’s hand-offs always go through an owner');
  assert.ok([...mem, ...own].every((r) => r.opts.includes('leave')), 'every task can stay with the person');
  assert.deepEqual(restChoices(own), ['grab', 'give:b', 'skip']);
  assert.deepEqual(restChoices(mem), ['give:b', 'ask', 'skip']);
  const g = takeChoice(own, 'grab');
  assert.deepEqual([g.done.map((r) => r.id), g.left.map((r) => r.id)], [['book', 'walk'], ['bins']], 'a task that can’t take the answer is asked about again');
  assert.deepEqual(takeChoice(own, 'skip').done.map((r) => r.pick), ['move', 'skip', 'skip']);
});
