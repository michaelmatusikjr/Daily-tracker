// Past days keep the goal and days a habit had (js/habitRules.js), archived days, the first week, the first day.
import test from 'node:test';
import assert from 'node:assert/strict';
import { archiveIn, habitAt, rulesBefore } from '../../js/habitRules.js';
import { activeHabits, bestStreak, completionRate, habitDone, habitFirstDay, habitScore, habitShownTime, isScheduled, lateToday, streaks, totalCompletions, weekScore } from '../../js/logic.js';
import { goalHabits, habitCounts } from '../../js/statsLogic.js';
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
  assert.deepEqual(habitCounts(s, every, D(-28), T, T, 0), { done: 12, total: 12, days: 12, weeks: { hit: 0, counted: 0 } });
});
test('changed twice in a day keeps the first; changed back leaves nothing', () => {
  const g = (target) => ({ goal: { type: 'count', target, unit: 'glasses' } });
  const twice = change(change(hb(), g(10)), g(12));
  assert.equal(twice.was.length, 1); assert.equal(twice.was[0].goal.target, 8);
  assert.equal(rulesBefore(twice, { ...twice, ...g(8) }, T), undefined);
});
const daily = { schedule: { type: 'daily', days: [] } }, perWeek = (times) => ({ schedule: { type: 'perWeek', times, days: [] } }), check = { goal: { type: 'check', target: 1 } };
test('daily to 3 times a week: the days before keep their score, the streak starts over, the old best stays', () => {
  const l = logs(1, -28, -1); for (const i of [-23, -16, -9, -4]) delete l[D(i)]; // 24 of 28
  const h = hb({ ...check, createdAt: D(-28) }), wk = change(h, perWeek(3)), s = st(wk, l);
  assert.deepEqual(habitCounts(st(h, l), h, D(-28), D(-1), T, 0), { done: 24, total: 28, days: 28, weeks: { hit: 0, counted: 0 } });
  assert.deepEqual(habitCounts(s, wk, D(-28), T, T, 0), { done: 24, total: 28, days: 28, weeks: { hit: 0, counted: 0 } });
  assert.deepEqual(streaks(s, wk, T), { current: 0, best: 0, unit: 'week', before: { best: 6, unit: 'day' } });
  assert.deepEqual(bestStreak(streaks(s, wk, T)), { best: 6, unit: 'day', before: null });
  // Three weeks on: this week was daily until Wednesday, so it isn't judged; the two after it are.
  for (const i of [4, 6, 8, 11, 12]) l[D(i)] = 1;
  assert.deepEqual([D(-3), D(4), D(11)].map((w) => weekScore(s, wk, w, D(18))), [null, { met: true, whole: true, counted: true }, { met: false, whole: true, counted: true }]);
  assert.deepEqual(habitCounts(s, wk, D(-28), D(18), D(18), 0), { done: 25, total: 30, days: 28, weeks: { hit: 1, counted: 2 } });
  assert.deepEqual([streaks(s, wk, D(10)).current, streaks(s, wk, D(18)).current, bestStreak(streaks(s, wk, D(18)))], [1, 0, { best: 1, unit: 'week', before: null }], 'by then it is another year');
});
test('3 times a week to daily: 0 days in a row, the best stays in weeks, old weeks count as weeks', () => {
  const l = {}; for (let w = -59; w < 0; w += 7) for (const i of [0, 2, 4]) if (w + i < -3) l[D(w + i)] = 1; // weeks from Sun Oct 25
  const h = hb({ ...check, createdAt: D(-59), ...perWeek(3) }), d = change(h, daily), s = st(d, { ...l, [D(-3)]: 1, [D(-1)]: 1 });
  assert.equal(streaks(st(h, l), h, T).current, 8);
  assert.deepEqual(streaks(s, d, T), { current: 0, best: 0, unit: 'day', before: { best: 8, unit: 'week' } });
  assert.deepEqual(habitCounts(s, d, D(-59), T, T, 0), { done: 8, total: 8, days: 0, weeks: { hit: 8, counted: 8 } });
  assert.deepEqual(habitCounts(st(d, { ...l, [D(-3)]: 1, [D(-2)]: 1, [D(-1)]: 1 }), d, D(-59), T, T, 0).weeks, { hit: 9, counted: 9 }, 'met before the change');
  assert.equal(streaks(st(d, { ...l, [T]: 1 }), d, T).current, 1, 'counts again from the change on');
  assert.deepEqual(habitCounts(s, d, D(-59), D(2), D(3), 0), { done: 8, total: 11, days: 3, weeks: { hit: 8, counted: 8 } });
});
test('no goal from today on: the days before still count, and so does their best streak', () => {
  const l = logs(8, -59, 0), n = change(hb(), { goal: { type: 'none', target: 1, unit: '' } }), s = st(n, l);
  assert.deepEqual(habitCounts(s, n, D(-3), T, T, 0), { done: 3, total: 3, days: 3, weeks: { hit: 0, counted: 0 } });
  assert.deepEqual([goalHabits(s, D(-3)).length, goalHabits(s, T).length, goalHabits(s).length], [1, 0, 0]);
  assert.deepEqual([streaks(s, n, T).current, streaks(s, n, T).best, totalCompletions(s, n), completionRate(s, n, 30, T, 0)], [0, 59, 59, 1]);
  const again = { ...n, was: [...n.was, { to: D(5), goal: { type: 'none', target: 1, unit: '' }, schedule: { type: 'daily', days: [] } }], goal: hb().goal };
  assert.equal(streaks(st(again, { ...l, ...logs(8, 5, 6) }), again, D(6)).current, 2, 'days with nothing recorded end the row');
});
test('an archived habit counts up to the day it was archived, and its time off breaks no goal', () => {
  const h = hb({ goal: { type: 'check', target: 1 } });
  archiveIn(h, true, D(-10));
  assert.deepEqual([activeHabits({ habits: [h] }, D(-11)).length, activeHabits({ habits: [h] }, D(-10)).length, activeHabits({ habits: [h] }).length], [1, 0, 0]);
  archiveIn(h, false, D(-3));
  assert.deepEqual(h.off, [{ from: D(-10), to: D(-3) }]);
  const s = st(h, { ...logs(1, -20, -11), ...logs(1, -3, -1) });
  assert.deepEqual(habitCounts(s, h, D(-20), D(-1), T), { done: 13, total: 13, days: 13, weeks: { hit: 0, counted: 0 } });
  assert.equal(streaks(s, h, T).current, 3);
  archiveIn(h, true, T); archiveIn(h, false, T);
  assert.deepEqual(h.off, [{ from: D(-10), to: D(-3) }], 'back the same day');
  assert.equal(activeHabits({ habits: [{ ...hb(), archived: true }] }, D(-11)).length, 0, 'archived before 4.30: the day isn’t known');
});
test('a weekly habit made partway through a week: that week isn’t judged', () => {
  const h = hb({ goal: { type: 'check', target: 1 }, createdAt: D(-5), schedule: { type: 'perWeek', times: 3, days: [] } }); // a Friday
  assert.deepEqual(habitScore(st(h, { [D(-5)]: 1 }), h, null, T).weeks, { hit: 0, counted: 0 });
  const full = { ...h, createdAt: D(-10) }; // a Sunday
  assert.deepEqual(habitScore(st(full, { [D(-10)]: 1 }), full, null, T), { done: 0, total: 1, days: 0, weeks: { hit: 0, counted: 1 }, rate: 0 });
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
test('on Jan 1 the best this year is the streak still going; a broken one from last year is not', () => {
  const J = '2027-01-01', N = (n) => addDays(J, n), l = {};
  for (let i = -40; i < 0; i++) l[N(i)] = 1;
  const day = hb({ goal: { type: 'check' }, createdAt: N(-40) }), wk = hb({ goal: { type: 'check' }, createdAt: N(-61), schedule: { type: 'perWeek', times: 4 } });
  const got = (h, x, k) => { const s = streaks(st(h, x), h, k); return [s.current, s.best]; };
  assert.deepEqual(got(day, l, J), [40, 40]);
  const wl = {}; for (let i = -61; i < 0; i++) if (new Date(`${N(i)}T12:00`).getDay() > 2 && N(i) < '2026-12-27') wl[N(i)] = 1;
  const w = got(wk, wl, J); assert.ok(w[0] > 0 && w[0] === w[1], `weeks: ${w}`);
  const { [N(-1)]: _, ...broken } = l; assert.deepEqual(got(day, broken, J), [0, 0]);
});
