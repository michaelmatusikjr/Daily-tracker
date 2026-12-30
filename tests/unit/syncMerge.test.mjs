// Counts tapped on two devices, and habit fields an older app drops (js/sync/merge.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeCounts, withBase } from '../../js/sync/merge.js';
import { healHabit, healed } from '../../js/sync/heal.js';
import { hashOf } from '../../js/store/hash.js';
import { addDays, todayKey } from '../../js/dates.js';

const T = todayKey(), K = `p/log/h/${T}`, now = Date.now();
const nextT = (e) => Math.max(now, (e ? e[1] : 0) + 1);
const hb = (o = {}) => ({ id: 'h', name: 'Water', goal: { type: 'none', target: 1 }, schedule: { type: 'daily', days: [] }, archived: false, createdAt: addDays(T, -9), ...o });
const rec = (v, o = {}) => ({ k: K, p: { pid: 'p', kind: 'log', id: 'h', date: T }, v, t: 50, dev: 'other', ...o });
/** This device had 3 synced and has `mine` now; the other one sent `theirs`. */
const merge = (mine, theirs, h = hb(), base = 3) => {
  const e = withBase(K, [hashOf(mine), 100, 'me', 1], [hashOf(base), 10, 'x', 0], mine);
  return mergeCounts([rec(theirs)], { habits: [h], logs: { h: mine ? { [T]: mine } : {} } }, { [K]: e }, 'me', nextT)[0];
};

test('taps on both devices add up, and the sum is sent', () => {
  const r = merge(5, 4);
  assert.deepEqual([r.v, r.base, r.dev], [6, 4, 'me']);
  assert.ok(r.t > 100);
  assert.equal(merge(2, 5).v, 4, 'one taken off here, two added there');
  assert.equal(merge(0, 3, hb(), 3).v, null, 'back to nothing');
});
test('a goal is not passed by adding “all done” twice', () => {
  const goal = hb({ goal: { type: 'count', target: 8 } });
  assert.equal(merge(8, 8, goal, 0).v, 8);
  assert.equal(merge(5, 6, goal, 3).v, 8);
  assert.equal(merge(9, 5, goal, 3).v, 9, 'what one device had past the goal stays');
});
test('left alone: check-off habits, this device’s own record, nothing pending, and an edit from before 4.30', () => {
  const one = merge(1, 1, hb({ goal: { type: 'check', target: 1 } }), 0);
  assert.equal(one.base, undefined);
  const data = { habits: [hb()], logs: { h: { [T]: 5 } } }, run = (sh, r = rec(4)) => mergeCounts([r], data, sh, 'me', nextT)[0];
  assert.equal(run({ [K]: [hashOf(5), 100, 'me', 1, 3] }, rec(4, { dev: 'me' })).base, undefined);
  assert.equal(run({ [K]: [hashOf(5), 100, 'me', 0] }).base, undefined);
  assert.equal(run({ [K]: [hashOf(5), 100, 'me', 1] }).base, undefined);
});
test('the count an edit started from is kept until it is sent', () => {
  const first = withBase(K, [hashOf(4), 1, 'me', 1], [hashOf(3), 0, 'x', 0], 4);
  assert.deepEqual([first[4], withBase(K, [hashOf(5), 2, 'me', 1], first, 5)[4], withBase(K, [hashOf(1), 1, 'me', 1], undefined, 1)[4]], [3, 3, 0]);
  assert.equal(withBase('p/task/a', ['h', 1, 'me', 1], ['g', 0, 'x', 0]).length, 4);
});
test('a habit from an older app keeps its old goals and archived days', () => {
  const was = [{ to: addDays(T, -5), goal: { type: 'count', target: 4 }, schedule: { type: 'daily', days: [] } }], local = hb({ goal: { type: 'count', target: 8 }, was, off: [] });
  const plain = ({ was: _w, off: _o, ...x }) => x;
  const same = healHabit(local, { ...plain(local), name: 'Glasses' }, now);
  assert.deepEqual([same.name, same.was, same.off], ['Glasses', was, []]);
  const goal = healHabit(local, { ...plain(local), goal: { type: 'count', target: 10 } }, now);
  assert.deepEqual(goal.was.map((r) => [r.to, r.goal.target]), [[addDays(T, -5), 4], [T, 8]], 'its new goal counts from that day on');
  const off = healHabit(local, { ...plain(local), archived: true }, now);
  assert.deepEqual(off.off, [{ from: T }]);
  assert.deepEqual(healHabit(off, { ...plain(off), archived: false }, now + 86400000).off, [{ from: T, to: addDays(T, 1) }]);
  assert.ok(healed({ p: { kind: 'habit' }, v: plain(local) }, same) && !healed({ p: { kind: 'habit' }, v: local }, local));
});
test('nothing is made up for a habit that has neither, nor put back over a newer app’s choice', () => {
  assert.deepEqual(healHabit(hb(), hb({ name: 'x' }), now), hb({ name: 'x' }));
  const redone = hb({ goal: { type: 'count', target: 10 }, was: [], off: [] });
  assert.deepEqual(healHabit(hb({ goal: { type: 'count', target: 8 }, was: [{ to: T }] }), redone, now), redone);
});
