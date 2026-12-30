// Habits paused while away (js/habitPause.js): what they do to streaks, percentages, warnings, reminders and older apps.
import test from 'node:test';
import assert from 'node:assert/strict';
import { habitPaused, pauseIn, pausedFrom, pausedTill, weekPaused } from '../../js/habitPause.js';
import { habitScore, lateToday, missedDaysRun, missedWeeksRun, streaks, weekStatus } from '../../js/logic.js';
import { healHabit, healed } from '../../js/sync/heal.js';
import { normHabit } from '../../js/store/normalize.js';
import { awayHabits } from '../../js/awayPlan.js';
import { addDays } from '../../js/dates.js';

const T = '2026-12-23', D = (n) => addDays(T, n); // a Wednesday; weeks start on Sunday (Dec 20)
const hb = (o = {}) => ({ id: 'h', name: 'Read', goal: { type: 'check', target: 1 }, schedule: { type: 'daily', days: [] }, archived: false, order: 1, createdAt: D(-40), ...o });
const st = (h, list) => ({ habits: [h], logs: { h: Object.fromEntries(list.map((n) => [D(n), 1])) }, tasks: [], settings: {} });
const span = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const p = (a, b) => ({ paused: [{ from: D(a), to: D(b) }] });

test('a daily streak waits through a pause; a day done anyway counts', () => {
  const list = [...span(-20, -8), -5, ...span(-2, -1)], h = hb({ ...p(-7, -2), createdAt: D(-20) });
  assert.equal(streaks(st(h, list), h, T).current, 13 + 1 + 2);
  assert.equal(habitScore(st(h, list), h, 30, T, 0).rate, 1);
  assert.equal(streaks(st(hb({ createdAt: D(-20) }), list), hb({ createdAt: D(-20) }), T).current, 2, 'without a pause it breaks');
});
test('days before and after a pause still count when missed', () => {
  const h = hb({ ...p(-7, -2), createdAt: D(-20) }), s = st(h, [...span(-20, -9), -1]); // -8 and -2 missed
  assert.deepEqual([streaks(s, h, T).current, habitScore(s, h, null, T, 0).total, habitScore(s, h, null, T, 0).done], [1, 15, 13]);
});
test('missed in a row starts over after a pause, and is quiet during one', () => {
  const h = hb({ ...p(-4, 0), createdAt: D(-20) });
  const s = st(h, span(-20, -7)); assert.deepEqual([missedDaysRun(s, h, D(-5)), missedDaysRun(s, h, D(-2)), missedDaysRun(s, h, T), missedDaysRun(s, h, D(2))], [1, 0, 0, 2]);
});
test('times a week: a week with a pause counts only when it was met', () => {
  const h = hb({ schedule: { type: 'perWeek', times: 3, days: [] }, ...p(-9, -4), createdAt: D(-45) }); // Dec 14 to 18
  const before = [-17, -16, -15, -24, -23, -22];
  assert.ok(weekPaused(h, '2026-12-13'));
  const s = st(h, before); assert.deepEqual([streaks(s, h, T).current, missedWeeksRun(s, h, T), weekStatus(s, h, '2026-12-13', T).counted], [2, 0, false]);
  const met = st(h, [...before, -10, -9, -4]); assert.equal(streaks(met, h, T).current, 3);
});
test('today is not late while paused', () => {
  const h = hb({ target: '08:00', ...p(-1, 2) }), s = st(h, []);
  assert.equal(lateToday(s, h, T, 10 * 60), false); assert.equal(lateToday(s, hb({ target: '08:00' }), T, 10 * 60), true);
});
test('setting, changing and ending a pause', () => {
  const h = hb();
  assert.ok(pauseIn(h, true, D(0), D(4), T)); assert.deepEqual(h.paused, [{ from: T, to: D(5) }]);
  assert.equal(pauseIn(h, true, D(0), D(4), T), false, 'the same again changes nothing');
  assert.equal(pausedTill(h, D(2)), D(4)); assert.deepEqual(pausedFrom(h, D(3)), [D(3), D(4)]);
  assert.ok(pauseIn(h, true, D(0), D(6), D(2))); assert.deepEqual(h.paused, [{ from: T, to: D(7) }], 'longer: one pause, its past days kept');
  assert.ok(pauseIn(h, false, null, null, D(3))); assert.deepEqual(h.paused, [{ from: T, to: D(3) }], 'back early: the days so far stay paused');
  assert.ok(habitPaused(h, D(2)) && !habitPaused(h, D(3)));
  const g = hb(); pauseIn(g, true, D(2), D(4), T); pauseIn(g, false, null, null, T); assert.deepEqual(g.paused, [], 'called off before it began: nothing left, and that is kept');
});
test('an app before 4.32 drops the pause: it is put back', () => {
  const local = hb(p(-3, 3)), v = { ...hb(), name: 'Read more' };
  const out = healHabit(local, v, Date.parse(`${T}T12:00`));
  assert.deepEqual([out.name, out.paused], ['Read more', local.paused]); assert.ok(healed({ p: { kind: 'habit' }, v }, out));
  assert.deepEqual(healHabit(local, { ...hb(), paused: [] }, Date.now()).paused, [], 'ended on another device: it stays ended');
});
test('stored data: only whole, valid spans are kept', () => {
  const n = normHabit(hb({ paused: [{ from: D(0), to: D(3) }, { from: D(5), to: D(5) }, { from: 'x', to: D(9) }, null] }), 0);
  assert.deepEqual(n.paused, [{ from: D(0), to: D(3) }]); assert.equal('paused' in normHabit(hb(), 0), false);
});
test('which habits a trip asks about', () => {
  const list = [hb({ id: 'a' }), hb({ id: 'b', schedule: { type: 'days', days: [1] } }), hb({ id: 'c', goal: { type: 'none' } }), hb({ id: 'd', archived: true }), hb({ id: 'e', schedule: { type: 'perWeek', times: 2, days: [] } })];
  assert.deepEqual(awayHabits(list, D(0), D(2)).map((x) => [x.id, x.pause]), [['a', true], ['e', true]], 'Wednesday to Friday: the Monday one has nothing to pause');
  assert.deepEqual(awayHabits([hb({ id: 'a', ...p(0, 3) }), hb({ id: 'b' })], D(0), D(2), true).map((x) => x.pause), [true, false], 'while away: as they are');
});
