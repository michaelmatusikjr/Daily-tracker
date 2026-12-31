// Hand-offs: who answers first, and one week's count over the two people who share it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askKey, buildAsks, buildFasks, buildHoffs, buildWk, faskKey, normAnswer, wkKey, isAskKey, askPlanted, resolve } from '../../js/askRules.js';
import { applyAccepted, copyFields, keepSwaps, linkWeeks, wkRow } from '../../js/lendPlan.js';
import { weekFields, daysSoFar } from '../../js/weekShare.js';
import { ownWeek, tasksOn, weekWarn, taskWeek } from '../../js/logic.js';
import { normTask } from '../../js/store/normalize.js';
import { coverOf, takers, turnOf } from '../../js/turns.js';

const id = (c) => c.repeat(22);
const O = id('o'), M = id('m'), N = id('n'), P = id('p'), R = id('r');
const members = new Set([O, M, N, P]), owners = new Set([O]);
const T = (d, h = 12) => new Date(`2026-12-${String(d).padStart(2, '0')}T${h}:00:00`).getTime();
const D = (d) => `2026-12-${String(d).padStart(2, '0')}`; // Dec 13, 2026 is a Sunday: the week is 13 to 19
const head = { to: N, from: M, src: 't', start: D(14), exp: D(17), at: 1, author: M, t: 100 };
const ans = (aid, a, t, day = D(15), x = {}) => ({ aid, author: aid, a, t, day, h: 100, ...x });

test('a member’s no goes to the owners, who pick someone (the same person too) or send it back', () => {
  const no = ans(N, 'decline', 110);
  let r = resolve(head, [no], owners, D(15));
  assert.deepEqual([r.state, r.no], ['open', { by: N, day: D(15) }]);
  assert.equal(resolve(head, [no], owners, D(18)).state, 'open', 'the owners get three days from the no');
  assert.equal(resolve(head, [no], owners, D(19)).state, 'expired');
  assert.equal(resolve({ ...head, end: D(16) }, [no], owners, D(17)).state, 'expired', 'never past a cover’s end');
  r = resolve(head, [no, ans(O, 'assign', 120, D(18), { to: P })], owners, D(18));
  assert.deepEqual([r.state, r.by, r.to], ['approved', O, P]);
  assert.equal(resolve(head, [no, ans(O, 'assign', 120, D(15), { to: N })], owners, D(15)).to, N);
  assert.deepEqual([resolve(head, [no, ans(O, 'decline', 120)], owners, D(15)).state, resolve(head, [no, ans(M, 'cancel', 120)], owners, D(15)).state], ['declined', 'cancelled']);
  assert.equal(resolve(head, [ans(N, 'accept', 110)], owners, D(15)).state, 'accepted', 'a yes needs no owner');
  assert.equal(resolve({ ...head, to: O }, [ans(O, 'decline', 110)], owners, D(15)).state, 'declined', 'an owner’s no is the answer');
  assert.equal(normAnswer({ a: 'assign', day: D(15), at: 1, h: 1 }), null, 'assign names someone');
});
test('buildAsks: an owner can’t assign it to the giver or an outsider; the new person has it', () => {
  const v = { to: N, from: M, src: 't', start: D(14), exp: D(17), at: 1, task: { title: 'x' } };
  const rows = (to) => [{ k: askKey.ask(M, R), v, t: 100, author: M }, { k: askKey.ans(M, R, N), v: { a: 'decline', day: D(15), at: 1, h: 100 }, t: 110, author: N }, { k: askKey.ans(M, R, O), v: { a: 'assign', to, day: D(15), at: 1, h: 100 }, t: 120, author: O }];
  const get = (to) => buildAsks(rows(to), members, owners, D(15), 200).asks.get(R);
  assert.deepEqual([get(P).state, get(P).to, get(P).asked], ['approved', P, N]);
  assert.equal(get(M).state, 'open');
  assert.equal(get(id('x')).state, 'open');
});

const week = (o = {}) => normTask({ id: 't', title: 'Dishes', date: D(1), recur: { type: 'perWeek', times: 4 }, ...o }, 0);
test('own task: the count goes along, comes back, and an undone tick goes away', () => {
  const x = { id: R, src: 't', from: M, to: N, author: M, state: 'accepted', made: true, start: D(15), end: D(16) };
  const wk = buildWk([{ k: wkKey(M, R), v: { days: [D(13)], at: 5 }, author: M }], members, 10).wk;
  const m = (did) => ({ me: M, owners, asks: new Map([[R, x]]), did, wk });
  // Nina's copy, Tuesday and Wednesday.
  const copy = week({ id: R, clearedBefore: D(15), endsOn: D(16) }), f = weekFields({ ...m([]), me: N }, copy);
  assert.deepEqual(f, { also: [D(13)], lent: [D(13), D(14), D(17), D(18), D(19)] });
  const theirs = { ...copy, alsoDone: f.also, lentDays: f.lent, doneDates: { [D(15)]: true } };
  assert.equal(ownWeek(theirs, D(16)).count, 2);
  assert.equal(weekWarn(ownWeek(theirs, D(16))), null, 'the days after it still count as days left');
  // Max gets it back on Thursday.
  const did = [{ by: N, task: R, day: D(15), for: M }, { by: N, task: R, day: D(16), for: M }];
  const mine = week({ doneDates: { [D(13)]: true }, exceptions: [D(15), D(16)] });
  const back = weekFields(m(did), mine);
  assert.deepEqual(back.also, [D(15), D(16)]);
  const now = { ...mine, alsoDone: back.also, lentDays: back.lent };
  assert.equal(ownWeek(now, D(17)).count, 3);
  assert.equal(tasksOn({ tasks: [now] }, D(17)).length, 1, 'one to go');
  assert.equal(tasksOn({ tasks: [{ ...now, doneDates: { ...now.doneDates, [D(17)]: true } }] }, D(18)).length, 0, 'met together: gone for the week');
  assert.equal(ownWeek(now, D(20)).count, 0, 'a new week starts at nothing');
  assert.deepEqual(weekFields(m(did.slice(0, 1)), now).also, [D(15)], 'an undone tick goes away');
  assert.deepEqual(weekFields({ ...m([]), asks: new Map() }, now).also, [D(15), D(16)], 'history stays when the request is gone');
  assert.deepEqual(daysSoFar(now, D(17)), [D(13), D(15), D(16)]);
});
test('a copy passed on again still counts for the first person', () => {
  const Q = id('q');
  const asks = new Map([[R, { id: R, src: 't', from: M, to: N, state: 'accepted', made: true, start: D(15), end: D(17) }], [Q, { id: Q, src: R, from: N, to: P, state: 'accepted', made: true, start: D(16), end: D(16) }]]);
  const m = { me: M, owners, asks, wk: new Map(), did: [{ task: Q, day: D(16) }, { task: R, day: D(15) }] };
  assert.deepEqual(weekFields(m, week()).also, [D(15), D(16)]);
});
test('week rows: only their writer’s; the giver or an owner counts', () => {
  assert.ok(isAskKey(wkKey(M, R)) && askPlanted(wkKey(M, R), N) && !askPlanted(wkKey(M, R), M));
  assert.equal(buildWk([{ k: wkKey(M, R), v: { days: [], at: 5 }, author: N }], members, 10).wk.size, 0);
});

// ---------- household items ----------
const per = (rows) => new Map(rows.map((d) => [d, { any: { n: 1 }, only: null, per: {} }]));
function model({ me = N, item, ask, answers = [], done = {}, wk = new Map(), items = null }) {
  const v = { item: 'i', to: N, how: 'while', start: D(15), end: D(16), exp: D(16), at: T(14), title: 'Dishes', task: week(), ...ask };
  const rows = [{ k: faskKey.ask(M, R), v, t: 100, author: M }, ...answers.map(([aid, a, x]) => ({ k: faskKey.ans(M, R, aid), v: { a, at: T(14), h: 100, ...x }, t: 110, author: aid }))];
  const { fasks } = buildFasks(rows, members, owners, D(14), T(14));
  const m = { me, owners, people: members, items: items || new Map(item ? [[item.id, item]] : []), done: new Map(Object.entries(done).map(([k, d]) => [k, per(d)])), fasks, asks: new Map(), wk, hoffs: buildHoffs([], new Map(), fasks, members, owners, T(14)).hoffs };
  Object.assign(m, applyAccepted(m)); linkWeeks(m);
  return m;
}
const item = (x = {}) => ({ id: 'i', kind: 'task', mode: 'only', who: [M], fields: week({ id: 'i' }), loc: M, also: null, hh: false, ...x });

test('household requests: the person asked says yes or no; after a no the owners decide', () => {
  const st = (answers, x) => { const f = model({ item: item(), answers, ...x }).fasks.get(R); return [f.state, f.to]; };
  assert.deepEqual(st([[N, 'accept']]), ['accepted', N]);
  assert.deepEqual(st([[P, 'accept']]), ['open', N], 'nobody else can say yes');
  assert.deepEqual(st([[N, 'decline']]), ['open', N]);
  assert.deepEqual(st([[N, 'decline'], [O, 'decline']]), ['declined', N]);
  assert.deepEqual(st([[N, 'decline'], [O, 'approve', { to: P }]]), ['approved', P]);
  assert.deepEqual(st([[N, 'accept'], [O, 'approve']]), ['approved', N], 'the owner’s phone wrote it');
});
test('a yes shows at once: a copy for those days, the rest stays, one week’s count', () => {
  const wk = buildWk([{ k: wkKey(M, R), v: { days: [D(13)], at: 5 }, author: M }], members, 10).wk;
  // Nina's phone doesn't have the item, only the request.
  const n = model({ answers: [[N, 'accept']], wk, done: { [R]: [D(15)] } });
  const c = n.items.get(R);
  assert.deepEqual([c.who, c.mode, c.fields.date, c.fields.endsOn, c.fields.coverOf], [[N], 'anyone', D(15), D(16), 'i']);
  assert.equal(taskWeek(c.fields, D(16), (d) => d === D(15)).count, 2);
  // Max's phone has the item.
  const m = model({ me: M, item: item({ loc: 'own' }), answers: [[N, 'accept']], wk, done: { i: [D(13)], [R]: [D(15), D(16)] } });
  const f = m.items.get('i').fields;
  assert.deepEqual(f.exceptions, [D(15), D(16)]);
  assert.equal(taskWeek(f, D(17), (d) => d === D(13)).count, 3);
  assert.ok(m.due.has(R) && !m.raw.get('i').fields.exceptions?.length, 'still to be written');
  // Written by an owner's phone: nothing more to do, the same result.
  const saved = new Map([['i', item({ fields: { ...week({ id: 'i' }), exceptions: [D(15), D(16)] } })], [R, item({ id: R, mode: 'anyone', who: [N], fields: { ...copyFields(week({ id: 'i' }), 'i', [D(15), D(16)], false, D(16)), id: R } })]]);
  const w = model({ me: O, items: saved, answers: [[N, 'accept']] });
  assert.equal(w.due.size, 0);
});
test('a yes for good, and for a turn', () => {
  const all = model({ me: O, item: item(), ask: { how: 'all', end: undefined }, answers: [[N, 'accept']] });
  assert.deepEqual([all.items.get('i').who, all.items.get('i').loc], [[N], N]);
  const rot = item({ mode: 'rotate', who: [M, N, O], order: [M, N, O], loc: 'items', rot: { from: D(14) }, fields: normTask({ id: 'i', title: 'Bins', date: D(14), recur: { type: 'daily' } }, 0) });
  const t = model({ me: P, item: rot, ask: { how: 'one', start: D(17), end: undefined, exp: D(17) }, answers: [[N, 'accept']] });
  assert.deepEqual([D(17), D(18), D(20)].map((d) => turnOf(t, t.items.get('i'), d)), [N, N, M], 'only that turn moves');
  assert.equal(model({ item: rot, ask: { how: 'one', start: D(18), end: undefined, exp: D(18) }, answers: [[N, 'accept']] }).due.size, 0, 'not Max’s turn: nothing to do');
});

test('cut off between the two saves: still to finish, not two lists', () => {
  const items = new Map([['i', item()], [R, item({ id: R, mode: 'anyone', who: [N], loc: 'items', fields: { ...copyFields(week({ id: 'i' }), 'i', [D(15), D(16)], false, D(16)), id: R } })]]);
  const m = model({ me: O, items, answers: [[N, 'accept']] });
  assert.ok(m.due.has(R) && !m.virtual.has(R));
  assert.deepEqual(m.items.get('i').fields.exceptions, [D(15), D(16)]);
});
test('household requests: a cancel after a no counts while the owners can still decide', () => {
  const ask = { how: 'all', end: undefined, exp: D(17) };
  const f = (list) => { const rows = [{ k: faskKey.ask(M, R), v: { item: 'i', to: N, start: D(14), at: T(14), title: 'x', ...ask }, t: 100, author: M }, ...list.map(([aid, a, d], i) => ({ k: faskKey.ans(M, R, aid), v: { a, at: T(d), h: 100 }, t: 110 + i, author: aid }))]; return buildFasks(rows, members, owners, D(19), T(19)).fasks.get(R).state; };
  assert.equal(f([[N, 'decline', 17]]), 'open');
  assert.equal(f([[N, 'decline', 17], [M, 'cancel', 19]]), 'cancelled');
  assert.equal(f([[N, 'accept', 18]]), 'expired', 'a yes after the last day doesn’t count');
});
test('a week row always replaces the one it follows, whatever the clocks say', () => {
  const m = { wk: new Map([[R, [{ w: O, days: [], at: 9e15 }]]]), owners };
  assert.ok(wkRow(m, R, [D(13)]).at > 9e15);
});

test('a turn given to someone who doesn’t take turns', () => {
  const it = (swaps) => item({ mode: 'rotate', who: [M, N], order: [M, N], loc: 'items', rot: { from: D(14), swaps }, fields: normTask({ id: 'i', title: 'Feed', date: D(14), recur: { type: 'daily' } }, 0) });
  const m = model({ me: O, item: it({ [D(16)]: P, [D(18)]: 'left' }) }), x = m.items.get('i');
  assert.deepEqual([14, 15, 16, 17, 18].map((d) => turnOf(m, x, D(d))), [M, N, P, N, M], 'the turns carry on; someone who left the household has none');
  assert.equal(coverOf(m, x, D(16)), M);
  assert.deepEqual([takers(x, D(16), m), takers(x, D(17), m)], [[M, N, P], [M, N]]);
  const sw = { [D(14)]: P, [D(16)]: P, [D(17)]: M, [D(18)]: N };
  assert.deepEqual(keepSwaps(sw, D(15), [M, N], [N, O]), { swaps: { [D(16)]: P, [D(18)]: N } }, 'M stopped taking turns');
  const all = model({ me: O, item: it({ [D(17)]: P }), ask: { how: 'all', end: undefined }, answers: [[O, 'decline']] });
  assert.equal(turnOf(all, all.items.get('i'), D(17)), P);
});
