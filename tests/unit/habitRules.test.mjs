// Past days keep the goal and days a habit had (js/habitRules.js), archived days, the first week, the first day.
import test from 'node:test';
import assert from 'node:assert/strict';
import { archiveIn, habitAt, rulesBefore } from '../../js/habitRules.js';
import { activeHabits, completionRate, habitDone, habitFirstDay, habitShownTime, isScheduled, lateToday, streaks, totalCompletions, weeklyRate, weekStatus } from '../../js/logic.js';
import { habitCounts } from '../../js/statsLogic.js';
import { normHabit } from '../../js/store/normalize.js';
import { addDays } from '../../js/dates.js';

const T = '2026-12-23', D = (n) => addDays(T, n); // a Wednesday; weeks start on Sunday (Dec 20)
const hb = (o = {}) => ({ id: 'h', name: 'Water', goal: { type: 'count', target: 8, unit: 'glasses' }, schedule: { type: 'daily', days: [] }, archived: false, order: 1, createdAt: D(-59), ...o });
const logs = (n, from, to, step = 1) => { const o = {}; for (let i = from; i <= to; i += step) o[D(i)] = n; return o; };
const st = (h, l) => ({ habits: [h], logs: { h: l }, tasks: [], settings: {} });
const change = (h, next) => { const x = { ...h, ...next }, was = rulesBefore(h, x, T); if (was) x.was = was; return x; };

test('a higher goal keeps the streak; without the old goal it is gone', () => {
  const l = logs(8, -59, -1), up = change(hb(), { goal: { type: 'count', target: 10, unit: 'glasses' } });
  assert.deepEqual(up.was, [{ to: T, goal: { type: 'count', target: 8, unit: 'glasses' }, schedule: { type: 'daily', days: [] } }]);
  const s = st(up, l);
  assert.deepEqual([streaks(s, up, T).current, completionRate(s, up, 30, T, 0), totalCompletions(s, up)], [59, 1, 59]);
  assert.ok(habitDone(s, up, D(-1)) && !habitDone(st(up, { [T]: 8 }), up, T), 'today asks for the new goal');
  const redone = { ...up, was: [] };
  assert.equal(streaks(st(redone, l), redone, T).current, 0);
  assert.equal(activeHabits(s, D(-1))[0].goal.target, 8, 'a past day’s list has that day’s goal');
  assert.equal(activeHabits(s)[0].goal.target, 10);
});
test('Mon/Wed/Fri to every day: the days that were off stay off', () => {
  const l = {}; for (let i = -28; i < 0; i++) if ([1, 3, 5].includes(new Date(`${D(i)}T12:00`).getDay())) l[D(i)] = 8;
  const every = change(hb({ createdAt: D(-28), schedule: { type: 'days', days: [1, 3, 5] } }), { schedule: { type: 'daily', days: [] } }), s = st(every, l);
  assert.equal(completionRate(s, every, null, T, 0), 1);
  assert.deepEqual([isScheduled(every, D(-1)), isScheduled(every, T)], [false, true]);
  assert.deepEqual(habitCounts(s, every, D(-28), T, T, 0), { done: 12, total: 12 });
});
test('changed twice in a day keeps the first; changed back leaves nothing', () => {
  const g = (target) => ({ goal: { type: 'count', target, unit: 'glasses' } });
  const twice = change(change(hb(), g(10)), g(12));
  assert.equal(twice.was.length, 1); assert.equal(twice.was[0].goal.target, 8);
  assert.equal(rulesBefore(twice, { ...twice, ...g(8) }, T), undefined);
});
test('daily to 3 times a week: old weeks by their days, this week by the new number', () => {
  const wk = change(hb({ goal: { type: 'check', target: 1 }, createdAt: D(-17) }), { schedule: { type: 'perWeek', times: 3, days: [] } });
  const s = st(wk, { ...logs(1, -17, -11), ...logs(1, -10, -6), [D(-2)]: 1 }); // Sun Dec 6 to 12: all; Dec 13 to 19: five of seven
  assert.deepEqual([D(-17), D(-10), D(-3)].map((w) => { const x = weekStatus(s, wk, w, T); return [x.done, x.target, x.met]; }), [[7, 7, true], [5, 7, false], [1, 3, false]]);
});
test('3 times a week to daily: days off in a week that met its goal are no miss', () => {
  const d = change(hb({ goal: { type: 'check', target: 1 }, createdAt: D(-17), schedule: { type: 'perWeek', times: 3, days: [] } }), { schedule: { type: 'daily', days: [] } });
  const met = { [D(-17)]: 1, [D(-15)]: 1, [D(-13)]: 1 };
  assert.equal(completionRate(st(d, { ...met, ...logs(1, -10, -8) }), d, null, T, 0), 1);
  assert.deepEqual(habitCounts(st(d, { ...met, [D(-10)]: 1, [D(-9)]: 1 }), d, D(-17), D(-4), T, 0), { done: 5, total: 6 }, 'one short: one miss');
});
test('an archived habit counts up to the day it was archived, and its time off breaks no goal', () => {
  const h = hb({ goal: { type: 'check', target: 1 } });
  archiveIn(h, true, D(-10));
  assert.deepEqual([activeHabits({ habits: [h] }, D(-11)).length, activeHabits({ habits: [h] }, D(-10)).length, activeHabits({ habits: [h] }).length], [1, 0, 0]);
  archiveIn(h, false, D(-3));
  assert.deepEqual(h.off, [{ from: D(-10), to: D(-3) }]);
  const s = st(h, { ...logs(1, -20, -11), ...logs(1, -3, -1) });
  assert.deepEqual(habitCounts(s, h, D(-20), D(-1), T), { done: 13, total: 13 });
  assert.equal(streaks(s, h, T).current, 3);
  archiveIn(h, true, T); archiveIn(h, false, T);
  assert.deepEqual(h.off, [{ from: D(-10), to: D(-3) }], 'back the same day');
  assert.equal(activeHabits({ habits: [{ ...hb(), archived: true }] }, D(-11)).length, 0, 'archived before 4.30: the day isn’t known');
});
test('a weekly habit made partway through a week: that week isn’t judged', () => {
  const h = hb({ goal: { type: 'check', target: 1 }, createdAt: D(-5), schedule: { type: 'perWeek', times: 3, days: [] } }); // a Friday
  assert.deepEqual(weeklyRate(st(h, { [D(-5)]: 1 }), h, null, T), { hit: 0, counted: 0, rate: null });
  const full = { ...h, createdAt: D(-10) }; // a Sunday
  assert.deepEqual(weeklyRate(st(full, { [D(-10)]: 1 }), full, null, T), { hit: 0, counted: 1, rate: 0 });
});
test('three times a day: the earliest one not done shows, and today counts only after the last', () => {
  const h = hb({ goal: { type: 'count', target: 3 }, target: '08:00', targets: ['08:00', '14:00', '20:00'] }), s = st(h, { [T]: 1 });
  assert.equal(habitShownTime(h, 1), '14:00');
  assert.deepEqual([lateToday(s, h, T, 16 * 60), lateToday(s, h, T, 21 * 60)], [false, true]);
});
test('a habit made after its time starts tomorrow', () => {
  assert.equal(habitFirstDay({ ...hb(), target: '08:00' }, T, 600), D(1));
  assert.equal(habitFirstDay({ ...hb(), target: '20:00' }, T, 600), T);
  assert.equal(habitFirstDay(hb(), T, 600), T);
});
test('stored: bad entries go, an empty list stays, none stays none', () => {
  assert.deepEqual(normHabit(hb({ was: [{ to: 'x' }, { to: D(-3), goal: { type: 'count', target: 4 }, schedule: { type: 'days', days: [] } }], off: [] }), 0).was, [{ to: D(-3), goal: { type: 'count', target: 4, unit: '' }, schedule: { type: 'daily', days: [] } }]);
  assert.deepEqual(normHabit(hb({ was: [], off: [] }), 0).was, []);
  assert.ok(!('was' in normHabit(hb(), 0)) && !('off' in normHabit(hb(), 0)));
  assert.equal(habitAt(hb(), T).id, 'h');
});
