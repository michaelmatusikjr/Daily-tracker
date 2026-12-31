import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hhRange, pitchedRows, inRange, pitchedSummary, taskTotals, taskDetail, personPitch, pitchedByTask, hhDoneBy } from '../../js/pulseLogic.js';

const hist = [
  { id: 'bins', k: '2026-11-16', at: 1, aid: 'a', title: 'Bins', turn: 'b' }, // a did b's turn
  { id: 'bins', k: '2026-11-17', at: 2, aid: 'b', title: 'Bins', turn: 'b' }, // b's own turn
  { id: 'dish', k: '2026-11-17', at: 3, aid: 'c', title: 'Dishes', by: 'a' }, // a checked it off for c
  { id: 'dish', k: '2026-10-01', at: 4, aid: 'c', title: 'Dishes' }, // outside this month
  { id: 'gone', k: '2026-11-17', at: 5, aid: 'a', title: 'Old', deleted: true },
];
const did = [{ by: 'c', for: 'a', task: 't9', day: '2026-11-18', at: 6, title: 'Mow' }, { by: 'c', for: 'c', task: 'x', day: '2026-11-18', title: 'Self' }];

test('ranges: week, month, year and custom stay up to today and in order', () => {
  assert.deepEqual(hhRange('week', 1, '2026-11-18'), { id: 'week', from: '2026-11-16', to: '2026-11-18' });
  assert.equal(hhRange('month', 1, '2026-11-18').from, '2026-11-01');
  assert.equal(hhRange('year', 1, '2026-11-18').from, '2026-01-01');
  assert.deepEqual(hhRange('custom', 1, '2026-11-18', { from: '2026-12-20', to: '2026-11-02' }), { id: 'custom', from: '2026-11-02', to: '2026-11-18' });
  assert.equal(hhRange('nope', 1, '2026-11-18').id, 'week');
  assert.deepEqual(hhRange('lweek', 1, '2026-11-18'), { id: 'lweek', from: '2026-11-09', to: '2026-11-15' });
});

test('pitched in: another turn, checked off for someone, or an accepted request; never for yourself', () => {
  const rows = pitchedRows(hist, did);
  assert.deepEqual(rows.map((x) => `${x.doer}>${x.for}:${x.id}`), ['a>b:bins', 'a>c:dish', 'c>a:t9']);
  const r = hhRange('week', 1, '2026-11-18');
  const { per, grid } = pitchedSummary(inRange(rows, r));
  assert.equal(per.get('a').length, 2);
  assert.deepEqual(grid, { a: { b: 1, c: 1 }, c: { a: 1 } });
  assert.deepEqual(personPitch(rows, 'a'), { did: 2, got: 1 });
});

test('pitched in leaves out a deleted task', () => {
  const gone = [{ id: 'x', k: '2026-11-17', at: 1, aid: 'b', by: 'a', title: '', deleted: true }];
  assert.deepEqual(pitchedRows(gone, []), []);
});

test('shared tasks: who did each, and who covered whose turns', () => {
  const r = hhRange('month', 1, '2026-11-18');
  const t = taskTotals(hist, r);
  assert.deepEqual(t.map((x) => [x.id, x.total, x.by]), [['bins', 2, { a: 1, b: 1 }], ['dish', 1, { a: 1 }]]);
  const d = taskDetail(hist, did, 'bins', r);
  assert.deepEqual(d.by, { a: 1, b: 1 });
  assert.deepEqual(d.covered, [{ for: 'b', doers: [['a', 1]] }]);
  assert.equal(taskTotals(hist, hhRange('year', 1, '2026-11-18')).find((x) => x.id === 'dish').total, 2);
});

test('pitched in by task: each task once, with a count and every time, newest first', () => {
  const rows = [...pitchedRows(hist, did), { doer: 'a', for: 'c', id: 'dish', title: 'Dishes', k: '2026-11-10', at: 9 }, { doer: 'a', for: 'b', id: 'late', title: 'Latest', k: '2026-11-19', at: 1 }];
  const g = pitchedByTask(rows, 'a', 'did');
  assert.deepEqual(g.map((t) => [t.id, t.list.length]), [['late', 1], ['dish', 2], ['bins', 1]]);
  assert.ok(g[1].list[0].k > g[1].list[1].k);
  assert.deepEqual(pitchedByTask(rows, 'a', 'got').map((t) => t.id), ['t9']);
});

test('handed off: a swapped turn counts for the person who took it, tagged; a hand-off request too', async () => {
  const { coverOf } = await import('../../js/turns.js');
  const it = { id: 'bins', mode: 'rotate', who: ['a', 'b'], order: ['a', 'b'], fields: { date: '2026-11-16', recur: { type: 'daily' } }, rot: { from: '2026-11-16', swaps: { '2026-11-16': 'b' } } };
  const m = { done: new Map() };
  assert.equal(coverOf(m, it, '2026-11-16'), 'a', 'the swapped day was a’s turn');
  assert.equal(coverOf(m, it, '2026-11-17'), null, 'no swap, no hand-off');
  m.done.set('bins', new Map([['2026-11-16', { any: { cov: 'a' } }]]));
  assert.equal(coverOf(m, it, '2026-11-16'), 'a', 'the record wins');
  const rows = pitchedRows([{ id: 'bins', k: '2026-11-16', at: 1, aid: 'b', title: 'Bins', turn: 'b', cov: 'a' }], [{ by: 'b', for: 'a', task: 't', day: '2026-11-16', at: 2, title: 'Mow', ho: true }]);
  assert.deepEqual(rows.map((x) => `${x.doer}>${x.for}:${!!x.ho}`), ['b>a:true', 'b>a:true']);
  assert.equal(pitchedRows([{ id: 'bins', k: '2026-11-16', aid: 'a', title: 'Bins', turn: 'b', cov: 'a' }])[0].ho, undefined, 'a doing the day they handed off is a plain pitch-in');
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

test('a helper doing one person’s task counts as pitching in for them', () => {
  const rows = pitchedRows([{ id: 'dogs', k: '2026-12-12', at: 1, aid: 'k', title: 'Feed the dogs', help: ['y'] }, { id: 'dogs', k: '2026-12-11', at: 1, aid: 'y', title: 'Feed the dogs' }]);
  assert.deepEqual(rows.map((x) => `${x.doer}>${x.for}`), ['k>y'], 'the assignee doing it is not a pitch-in');
  const two = pitchedRows([{ id: 'dish', k: '2026-12-12', at: 1, aid: 'k', title: 'Dishes', help: ['y', 'z'] }, { id: 'dish', k: '2026-12-11', at: 1, aid: 'z', title: 'Dishes', help: ['y', 'z'] }]);
  assert.deepEqual(two.map((x) => `${x.doer}>${x.for}`), ['k>y', 'k>z'], 'a shared task done by someone outside it counts for each of them');
  const { per, grid } = pitchedSummary(two);
  assert.equal(per.get('k').length, 1, 'but the doer pitched in once');
  assert.deepEqual(grid.k, { y: 1, z: 1 });
  assert.deepEqual(personPitch(two, 'k'), { did: 1, got: 0 });
  assert.deepEqual(personPitch(two, 'z'), { did: 0, got: 1 });
  assert.deepEqual(pitchedByTask(two, 'k', 'did')[0].list.map((x) => x.for), ['y', 'z']);
});

test('household tasks a person did count for them, also after un-checking and checking off again from their Today', () => {
  const laundry = (o) => ({ id: 'wash', k: '2026-12-13', title: 'Laundry', ...o });
  // An owner (d) checks off Mickey's (m) task from their own Today: it counts for the owner and is a pitch-in for Mickey.
  const fromOwner = [laundry({ at: 1, aid: 'd', help: ['m'] })];
  assert.deepEqual(hhDoneBy(fromOwner, 'd', '2026-12-13', '2026-12-19').map((x) => x.id), ['wash']);
  assert.deepEqual(hhDoneBy(fromOwner, 'm', '2026-12-13', '2026-12-19'), []);
  assert.deepEqual(personPitch(pitchedRows(fromOwner), 'm'), { did: 0, got: 1 });
  // Un-checked, then checked off again a day later from Mickey's Today: his own, on the task's day, not a pitch-in.
  const again = [laundry({ at: 2, aid: 'm' })];
  assert.deepEqual(hhDoneBy(again, 'm', '2026-12-13', '2026-12-19').map((x) => [x.id, x.k]), [['wash', '2026-12-13']]);
  assert.deepEqual(hhDoneBy(again, 'd', '2026-12-13', '2026-12-19'), []);
  assert.deepEqual(pitchedRows(again), []);
  // An owner's check-off written as someone else counts for the doer; a deleted task and other days drop out.
  assert.equal(hhDoneBy([laundry({ at: 3, aid: 'm', by: 'd' })], 'd', '2026-12-13', '2026-12-13').length, 1);
  assert.equal(hhDoneBy([laundry({ at: 3, aid: 'm', deleted: true })], 'm', '2026-12-13', '2026-12-13').length, 0);
  assert.equal(hhDoneBy(again, 'm', '2026-12-14', '2026-12-19').length, 0);
});
