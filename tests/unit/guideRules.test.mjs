// Guide tab rules (js/guide/rules.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { orderItems, quietHabit, reviewCards, theirCards, stillOn, linkItem, thankNotes } from '../../js/guide/rules.js';
import { few } from '../../js/guide/few.js';

const it = (key, o = {}) => ({ key, k: '2026-12-23', time: null, late: false, from: false, ...o });
const keys = (l) => l.map((x) => x.key);

test('order: late, earlier days (oldest first), by time, any time in its own order', () => {
  assert.deepEqual(keys(orderItems([it('any1'), it('t9', { time: '09:00' }), it('mon', { from: true, k: '2026-12-21', time: '08:00' }), it('any2'), it('late', { late: true, time: '10:00' }), it('sun', { from: true, k: '2026-12-20' }), it('t7', { time: '07:00' })])),
    ['late', 'sun', 'mon', 't7', 't9', 'any1', 'any2']);
});
test('review: requests, my late and earlier items, thanks last; someone else’s only when its notification was tapped', () => {
  const p = { asks: [{ id: 'a' }], mine: [it('m1', { late: true }), it('m2'), it('m3', { from: true })], others: [it('o1', { late: true, act: true }), it('o2', { late: true, act: false }), it('o3', { act: true })], thanks: [{ key: 'z' }] };
  assert.deepEqual(keys(reviewCards(p)), ['ask:a', 'm1', 'm3', 'thx:z']);
  assert.deepEqual(keys(theirCards(p.others)), ['o1']); // late, and only when I can act
  assert.deepEqual(keys(theirCards([...p.others, ...p.others])), ['o1']); // shared by two people: once
  assert.deepEqual(keys(reviewCards({ ...p, focus: 'o1' })), ['o1', 'ask:a', 'm1', 'm3', 'thx:z']);
  assert.deepEqual(keys(reviewCards({ ...p, focus: 'm2' }))[0], 'm2'); // not due yet, but its notification was tapped
  assert.equal(reviewCards({ ...p, focus: 'gone' }).length, 4);
});
test('others at home: late and left-over tasks need an owner, late habits don’t', () => {
  const l = [it('t', { kind: 'task', late: true, act: true }), it('h', { kind: 'habit', late: true, act: true, time: '08:00' }), it('old', { kind: 'task', from: true, act: true }), it('today', { kind: 'task', act: true })];
  assert.deepEqual(keys(theirCards(l)), ['t', 'old']);
  assert.deepEqual(l.map(quietHabit).map((x) => x.late), [true, false, false, false]);
});
test('thank-you notes: from the history, newest first, once, until put away', () => {
  const e = (at, tag, title) => ({ at, tag, title, body: 'Thanks for Dishes', url: '' }), people = [{ aid: 'a', name: 'Max' }, { aid: 'b', name: 'Max: Jr' }];
  const log = { x1: e(50, 'thanks:1', 'Max: Lifesaver!'), x2: e(90, 'thanks:2', 'Max: Jr: Thank you!'), x3: e(91, 'thanks:2', 'Max: Jr: Thank you!'), x4: e(95, 'thanks-sent:3', 'You thanked Max'), x5: e(96, 'ask:4', 'Max accepted'), x6: e(5, 'thanks:5', 'Max: Old'), x7: e(60, 'thanks:6', 'Someone said thank you') };
  assert.deepEqual(thankNotes(log, people, [], 10).map((n) => [n.tag, n.from?.aid ?? null, n.text]), [['thanks:2', 'b', 'Thank you!'], ['thanks:6', null, 'Someone said thank you'], ['thanks:1', 'a', 'Lifesaver!']]);
  assert.deepEqual(thankNotes(log, people, ['thanks:2', 'thanks:6'], 10).map((n) => n.tag), ['thanks:1']);
  assert.deepEqual(thankNotes(undefined, people, [], 10), []);
  assert.deepEqual(keys(reviewCards({ thanks: [{ key: 'z' }], notes: [{ tag: 'thanks:1' }] })), ['thx:z', 'note:thanks:1']);
  assert.equal(reviewCards({ thanks: [{ key: 'z' }], notes: [{ tag: 'thanks:1' }], focus: 'note:thanks:1' })[0].key, 'note:thanks:1');
});
test('who still has it to do', () => {
  assert.equal(stillOn({ mode: 'rotate', turn: 'a', who: ['a', 'b'], doneBy: [], done: false }, 'b'), false);
  assert.equal(stillOn({ mode: 'everyone', who: ['a', 'b'], doneBy: ['a'], done: true }, 'b'), true);
  assert.equal(stillOn({ mode: 'everyone', who: ['a', 'b'], doneBy: ['a'], done: true }, 'a'), false);
  assert.equal(stillOn({ mode: 'anyone', who: ['a', 'b'], doneBy: ['a'], done: true }, 'b'), false);
});
test('notification links', () => {
  const T = '2026-12-23';
  assert.deepEqual(linkItem('#open/task/p1/t1/2026-12-22', T), { pid: 'p1', key: 'task:t1:2026-12-22' });
  assert.deepEqual(linkItem('#open/hhf/x%20y/today', T), { key: 'fam:x y:2026-12-23' });
  for (const bad of ['#open/journal/p1/sr/2026-12-22', '#open/hh/a/p/task/t/2026-12-22', '#open/task/p1/t1/soon', '#open/day/2026-12-22', '#today']) assert.equal(linkItem(bad, T), null);
});
test('few: six cards at most, the rest behind More, null once that part is gone', () => {
  const n = (k) => Array.from({ length: k }, (_, i) => ({ label: String(i) }));
  assert.equal(few({ id: 's' }, n(6)).length, 6);
  const first = few({ id: 's' }, n(12));
  assert.equal(first.length, 6);
  assert.deepEqual(first[5], { label: 'More', small: '7 left', to: { id: 's', from: 5 } });
  assert.deepEqual(few({ id: 's', from: 10 }, n(12)).map((x) => x.label), ['10', '11']);
  assert.equal(few({ id: 's', from: 5 }, n(5)), null);
  assert.deepEqual(few({ id: 's' }, []), []);
});
