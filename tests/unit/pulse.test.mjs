// Stats "Pulse" (2.5.4): the period switch and the numbers it drives.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { periodRange, pulse, PERIODS, firstDay, customRange, tapPick, dragPick } from '../../js/pulseLogic.js';
import { completionRate, lateState, score, streaks } from '../../js/logic.js';
import { setWeekStartDay } from '../../js/dates.js';

const habit = (o = {}) => ({ id: 'h', name: 'H', goal: { type: 'check', target: 1 }, schedule: { type: 'daily', days: [] }, archived: false, order: 1, createdAt: '2026-01-01', ...o });
const task = (o = {}) => ({ id: 't', title: 'T', date: '2026-12-07', time: null, recur: { type: 'daily', days: [], interval: 1 }, done: false, doneDates: {}, exceptions: [], ...o });
const state = (o = {}) => ({ settings: {}, tasks: [], habits: [], logs: {}, workouts: [], ...o });
// Monday weeks unless a check says Sunday.
setWeekStartDay(1);
const onSunday = (fn) => { setWeekStartDay(0); try { return fn(); } finally { setWeekStartDay(1); } };
const TODAY = '2026-12-11'; // a Friday

test('pulse: each period and the stretch it is compared with', () => {
  const st = state();
  assert.deepEqual(PERIODS.map((p) => p.value), ['week', 'lweek', 'month', 'lmonth', 'year', 'lyear', 'd14', 'd30', 'all', 'custom']);
  const w = periodRange('week', st, TODAY);
  assert.deepEqual([w.from, w.to, w.prev.from, w.prev.to, w.vs], ['2026-12-07', TODAY, '2026-11-30', '2026-12-04', 'last week']);
  assert.equal(onSunday(() => periodRange('week', state(), TODAY)).from, '2026-12-06');
  const m = periodRange('month', st, TODAY);
  assert.deepEqual([m.from, m.prev.from, m.prev.to], ['2026-12-01', '2026-11-01', '2026-11-11']);
  const m31 = periodRange('month', st, '2026-03-31'); // February has no 31st: stop at its last day
  assert.deepEqual([m31.prev.from, m31.prev.to], ['2026-02-01', '2026-02-28']);
  const y = periodRange('year', st, TODAY);
  assert.deepEqual([y.from, y.prev.from, y.prev.to], ['2026-01-01', '2025-01-01', '2025-12-11']);
  const lm = periodRange('lmonth', st, '2027-01-01'), ly = periodRange('lyear', st, '2027-01-01'), feb = periodRange('lmonth', st, '2026-03-31');
  assert.deepEqual([lm.id, lm.from, lm.to, lm.prev, lm.vs], ['lmonth', '2026-12-01', '2026-12-31', { from: '2026-11-01', to: '2026-11-30' }, 'the month before']);
  assert.deepEqual([feb.from, feb.to, feb.prev], ['2026-02-01', '2026-02-28', { from: '2026-01-01', to: '2026-01-31' }]);
  assert.deepEqual([ly.id, ly.from, ly.to, ly.prev, ly.vs], ['lyear', '2026-01-01', '2026-12-31', { from: '2025-01-01', to: '2025-12-31' }, 'the year before']);
  const d14 = periodRange('d14', st, TODAY);
  assert.deepEqual([d14.from, d14.prev.from, d14.prev.to], ['2026-11-28', '2026-11-14', '2026-11-27']);
  assert.equal(periodRange('d30', st, TODAY).from, '2026-11-12');
  assert.equal(periodRange('nonsense', st, TODAY).id, 'week');
});

test('pulse: habit rate vs before, no-goal totals, workout days', () => {
  const logs = { h: {}, n: { '2026-12-08': 2, '2026-12-10': 1, '2026-12-01': 5 } };
  for (const k of ['2026-12-07', '2026-12-08', '2026-12-09']) logs.h[k] = 1; // 3 of 4 past days this week (today not done yet)
  for (const k of ['2026-11-30', '2026-12-01']) logs.h[k] = 1; // 2 of 5 the same days last week
  const st = state({
    habits: [habit(), habit({ id: 'n', name: 'Mood', goal: { type: 'none' } })], logs,
    workouts: [{ id: 'a', date: '2026-12-08' }, { id: 'b', date: '2026-12-08' }, { id: 'c', date: '2026-12-02' }],
  });
  const p = pulse(st, periodRange('week', st, TODAY), TODAY);
  assert.equal(p.habits.rate, 3 / 4);
  assert.equal(p.habits.prev, 2 / 5);
  assert.equal(p.habits.rows.length, 1, 'no-goal habits have no rate');
  assert.deepEqual(p.habits.series, [1, 1, 1, 0], 'one point a day up to yesterday');
  assert.deepEqual(p.noGoal.map((x) => [x.hb.id, x.n, x.days]), [['n', 3, 2]]);
  assert.deepEqual([p.workouts.days, p.workouts.prev], [1, 1], 'two workouts on one day are one day');
});

test('pulse: All time starts at the first day with anything in it and compares with nothing', () => {
  const st = state({ habits: [habit({ createdAt: '2026-03-02' })], logs: { h: { '2026-03-05': 1 } }, tasks: [task({ date: '2025-11-20' })], workouts: [{ id: 'w', date: '2026-01-04' }] });
  assert.equal(firstDay(st, TODAY), '2025-11-20');
  assert.equal(firstDay(state(), TODAY), TODAY, 'nothing yet: starts today');
  const r = periodRange('all', st, TODAY);
  assert.deepEqual([r.id, r.from, r.to, r.prev, r.vs], ['all', '2025-11-20', TODAY, null, null]);
  const p = pulse(st, r, TODAY);
  assert.equal(p.habits.prev, undefined); assert.equal(p.workouts.prev, undefined);
  assert.equal(p.workouts.days, 1);
});

test('pulse: Last week is the whole week before this one, by the week-start setting', () => {
  const lw = periodRange('lweek', state(), TODAY); // Monday weeks: Dec 7 is this week's Monday
  assert.deepEqual([lw.id, lw.from, lw.to, lw.prev.from, lw.prev.to, lw.vs], ['lweek', '2026-11-30', '2026-12-06', '2026-11-23', '2026-11-29', 'the week before']);
  const sun = onSunday(() => periodRange('lweek', state(), TODAY));
  assert.deepEqual([sun.from, sun.to], ['2026-11-29', '2026-12-05']);
  const onMonday = periodRange('lweek', state(), '2026-12-07');
  assert.deepEqual([onMonday.from, onMonday.to], ['2026-11-30', '2026-12-06']);
  const newYear = periodRange('lweek', state(), '2027-01-02'); // across the year
  assert.deepEqual([newYear.from, newYear.to], ['2026-12-21', '2026-12-27']);
});

test('pulse: a custom range in either order, never past today, compared with as many days before', () => {
  const c = periodRange('custom', state(), TODAY, { from: '2026-12-05', to: '2026-12-01' });
  assert.deepEqual([c.id, c.from, c.to, c.prev.from, c.prev.to, c.vs], ['custom', '2026-12-01', '2026-12-05', '2026-11-26', '2026-11-30', 'the 5 days before']);
  const one = periodRange('custom', state(), TODAY, { from: '2026-12-03', to: '2026-12-03' });
  assert.deepEqual([one.from, one.to, one.prev.from, one.prev.to, one.vs], ['2026-12-03', '2026-12-03', '2026-12-02', '2026-12-02', 'the day before']);
  assert.deepEqual(customRange({ from: '2026-12-09', to: '2027-01-04' }, TODAY), { from: '2026-12-09', to: TODAY });
  assert.deepEqual(customRange({ from: '2027-01-04', to: '2027-02-01' }, TODAY), { from: TODAY, to: TODAY });
  assert.deepEqual(customRange({}, TODAY), { from: '2026-12-01', to: TODAY });
});

test('range calendar: two taps in either order, a third starts over; a drag in either direction', () => {
  let sel = tapPick(null, '2026-12-11'); // last Friday
  assert.deepEqual(sel, { from: '2026-12-11', to: '2026-12-11', pending: true });
  sel = tapPick(sel, '2026-12-07'); // then last Monday
  assert.deepEqual(sel, { from: '2026-12-07', to: '2026-12-11', pending: false });
  assert.deepEqual(tapPick(tapPick(null, '2026-12-07'), '2026-12-11'), sel, 'Monday then Friday gives the same range');
  assert.deepEqual(tapPick(sel, '2026-11-20'), { from: '2026-11-20', to: '2026-11-20', pending: true });
  assert.deepEqual(tapPick(tapPick(null, '2026-12-03'), '2026-12-03'), { from: '2026-12-03', to: '2026-12-03', pending: false });
  assert.deepEqual(dragPick('2026-12-11', '2026-11-28'), { from: '2026-11-28', to: '2026-12-11', pending: false });
  assert.deepEqual(dragPick('2026-11-28', '2026-12-11'), { from: '2026-11-28', to: '2026-12-11', pending: false });
});

test('pulse: a habit that is late today counts as not done, the rest of today waits', () => {
  const at = (h, m = 0) => h * 60 + m, week = periodRange('week', state(), TODAY);
  const num = (habits, logs, now) => { const h = pulse(state({ habits, logs }), week, TODAY, now).habits; return [h.done, h.total]; };
  const from = { createdAt: TODAY };
  const nine = habit({ ...from, target: '09:00' }), free = habit({ ...from, id: 'f' });
  assert.deepEqual(num([nine, free], {}, at(8, 59)), [0, 0], 'before its time nothing is due');
  assert.deepEqual(num([nine, free], {}, at(9, 1)), [0, 1], 'after it only the one with a time counts');
  assert.deepEqual(num([nine, free], { f: { [TODAY]: 1 } }, at(12)), [1, 2], 'one done and one late is 50%, not 100%');
  assert.deepEqual(num([nine], { h: { [TODAY]: 1 } }, at(12)), [1, 1], 'done late is done');
  const thrice = habit({ ...from, goal: { type: 'count', target: 3 }, target: '08:00', targets: ['08:00', '12:00', '18:00'] });
  assert.deepEqual(num([thrice], { h: { [TODAY]: 1 } }, at(13)), [0, 0], 'several times a day: not over before the last one');
  assert.deepEqual(num([thrice], { h: { [TODAY]: 2 } }, at(18, 1)), [0, 1]);
  const weekly = habit({ ...from, schedule: { type: 'perWeek', times: 3 }, target: '09:00' });
  assert.deepEqual(num([weekly], {}, at(23)), [0, 0], 'a weekly habit is judged by its week');
  assert.deepEqual(num([habit({ ...from, target: '09:00', schedule: { type: 'days', days: [1] } })], {}, at(23)), [0, 0], 'not on a day it is not for');
});

test('late today: the habit page and the streak', () => {
  const hb = habit({ createdAt: '2026-12-10', target: '09:00' }), st = state({ habits: [hb], logs: { h: { '2026-12-10': 1 } } });
  assert.equal(completionRate(st, hb, 30, TODAY, 8 * 60), 1);
  assert.equal(completionRate(st, hb, 30, TODAY, 10 * 60), 1 / 2, 'the same rule as Stats');
  assert.equal(streaks(st, hb, TODAY).current, 1, 'a streak only breaks when the day is over');
});

test('a week over New Year counts only in the month and year it starts in', () => {
  const hb = { id: 'w', name: 'Swim', schedule: { type: 'perWeek', days: [], times: 2 }, goal: { type: 'check' }, createdAt: '2026-11-01' };
  const st = { settings: {}, habits: [hb], logs: { w: { '2026-12-28': 1, '2026-12-29': 1 } } }, total = (a, b) => score(st, hb, a, b, '2027-01-08', 600).weeks;
  assert.deepEqual(total('2026-12-01', '2026-12-31'), { hit: 1, counted: 4 });
  assert.deepEqual(total('2027-01-01', '2027-01-08'), { hit: 0, counted: 0 });
});
test('a times-a-week habit is not late once its week is done', () => {
  assert.equal(lateState({ kind: 'habit', item: {}, left: 0 }, '08:00', '2026-12-31', '2026-12-31', 600), null);
  assert.equal(lateState({ kind: 'habit', item: {}, left: 1 }, '08:00', '2026-12-31', '2026-12-31', 600), 'late');
});
