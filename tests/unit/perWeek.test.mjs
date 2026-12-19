// Times-a-week tasks (js/logic.js taskWeek and friends): shown daily until the week's count is met, Sunday weeks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { occursOn, tasksOn, taskWeek, ownWeek, weekWarn, weekText, weekHiddenDays, catchUpDay, catchUpText, dayProgress, recurrenceLabel, futureTasks, pastWeeks, weekLines, memberWeek } from '../../js/logic.js';
import { normTask } from '../../js/store/normalize.js';
import { setWeekStartDay } from '../../js/dates.js';

// 2026-12-13 is a Sunday: the week runs Dec 13 to Dec 19.
const task = (o = {}) => ({ id: 't', title: 'Walk Bella', date: '2026-12-13', time: null, recur: { type: 'perWeek', times: 4, days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], ...o });
const doneOn = (...days) => Object.fromEntries(days.map((d) => [d, true]));
const state = (tasks) => ({ settings: {}, tasks, habits: [], logs: {} });

test('shows every day until the count is met, then comes back next Sunday', () => {
  const t = task({ doneDates: doneOn('2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16') });
  assert.equal(occursOn(t, '2026-12-17'), true);
  const shown = (k) => tasksOn(state([t]), k).length === 1;
  assert.deepEqual(['2026-12-13', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'].map(shown), [true, true, false, false, false, true]);
  assert.deepEqual(weekHiddenDays(t, '2026-12-12', '2026-12-21', (d) => !!t.doneDates[d]), ['2026-12-17', '2026-12-18', '2026-12-19']);
  const w = ownWeek(t, '2026-12-16');
  assert.equal(weekText(w), '4 of 4 this week');
  assert.equal(w.met, true);
});

test('a day counts once and the count is per week', () => {
  const t = task({ doneDates: doneOn('2026-12-12', '2026-12-14') }); // Dec 12 is last week (and before the start)
  const w = ownWeek(t, '2026-12-15');
  assert.deepEqual([w.count, w.left, w.days], [1, 3, 5]);
  assert.equal(ownWeek(task({ recur: { type: 'daily' } }), '2026-12-15'), null);
});

test('catch-up warning when the days left only just cover (or can’t cover) the count', () => {
  const t = task();
  assert.equal(weekWarn(ownWeek(t, '2026-12-15')), null); // 5 days for 4
  assert.deepEqual(weekWarn(ownWeek(t, '2026-12-16')), { level: 'warn', text: 'Needed every day to reach 4' });
  const one = task({ doneDates: doneOn('2026-12-13') });
  assert.deepEqual(weekWarn(ownWeek(one, '2026-12-18')), { level: 'urgent', text: 'Can’t reach 4 this week' });
  const three = task({ doneDates: doneOn('2026-12-13', '2026-12-14', '2026-12-15') });
  assert.deepEqual(weekWarn(ownWeek(three, '2026-12-19')), { level: 'warn', text: 'Last day to reach it this week' });
  // Done today: no warning on that row.
  assert.equal(weekWarn(ownWeek(task({ doneDates: doneOn('2026-12-16') }), '2026-12-16')), null);
  // Starting midweek: only the days from its start count.
  assert.equal(ownWeek(task({ date: '2026-12-17', recur: { type: 'perWeek', times: 3 } }), '2026-12-17').catchUp, true);
});

test('catchUpDay: the first day the warning would show', () => {
  const t = task({ doneDates: doneOn('2026-12-13') });
  const cu = catchUpDay(t, '2026-12-14', (d) => !!t.doneDates[d]);
  assert.equal(cu.date, '2026-12-17');
  assert.deepEqual(catchUpText(t.title, cu.w), { title: 'Catch up: Walk Bella', body: '1 of 4 this week. Needed every day to reach 4.' });
  const met = task({ doneDates: doneOn('2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16') });
  assert.equal(catchUpDay(met, '2026-12-17', (d) => !!met.doneDates[d]), null);
});

test('day ring, upcoming list, label and normalizing', () => {
  const t = task({ doneDates: doneOn('2026-12-14') });
  assert.equal(dayProgress(state([t]), '2026-12-15').total, 0);
  assert.equal(dayProgress(state([t]), '2026-12-14').total, 1);
  assert.equal(futureTasks(state([t]), '2026-12-15').soon.length, 0);
  assert.equal(recurrenceLabel(t, []), '4× a week');
  assert.equal(normTask(t, 0).recur.times, 4);
  assert.equal(normTask({ ...t, recur: { type: 'perWeek', times: 9 } }, 0).recur.times, 3);
  assert.equal(normTask({ ...t, recur: { type: 'daily', times: 4 } }, 0).recur.times, undefined);
});

test('week history: this week and the weeks before', () => {
  const t = task({ date: '2026-11-29', doneDates: doneOn('2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-06', '2026-12-14') });
  const done = (d) => !!t.doneDates[d];
  assert.deepEqual(pastWeeks(t, '2026-12-15', done), [1, 4]);
  assert.deepEqual(weekLines(t, '2026-12-15', done), ['1 of 4 this week', 'Weeks before: 1 · 4 of 4']);
  assert.deepEqual(weekLines(t, '2026-12-01', done), ['4 of 4 this week']);
});

test('household: Anyone shares one count, Everyone counts each person on their own', () => {
  const t = task({ recur: { type: 'perWeek', times: 2, days: [], interval: 2 } });
  const by = { a: ['2026-12-13'], b: ['2026-12-14'] }; // A did Sunday, B did Monday
  const anyDay = (d) => by.a.includes(d) || by.b.includes(d);
  const per = (aid) => (d) => (aid ? by[aid].includes(d) : by.a.includes(d) && by.b.includes(d));
  // Anyone: Sunday and Monday make 2 of 2, so it's gone for everyone on Tuesday.
  const any = memberWeek(t, '2026-12-15', ['a', 'b'], 'a', false, () => anyDay);
  assert.equal(any.count, 2); assert.equal(any.hidden, true);
  // Everyone, seen by A: only A's own Sunday counts.
  const mine = memberWeek(t, '2026-12-15', ['a', 'b'], 'a', true, per);
  assert.equal(mine.count, 1); assert.equal(mine.hidden, false);
  // Everyone, seen by an owner outside the group: each has 1 of 2, not 0 for "nobody did it on the same day".
  const out = memberWeek(t, '2026-12-15', ['a', 'b'], 'o', true, per);
  assert.equal(out.count, 1); assert.equal(out.hidden, false);
  // Once A has met it but B hasn't, the owner still sees it, at B's count.
  by.a.push('2026-12-15');
  const half = memberWeek(t, '2026-12-16', ['a', 'b'], 'o', true, per);
  assert.equal(half.count, 1); assert.equal(half.hidden, false);
  assert.equal(memberWeek(t, '2026-12-16', ['a', 'b'], 'a', true, per).hidden, true);
  // Both met: hidden for the owner too.
  by.b.push('2026-12-16');
  assert.equal(memberWeek(t, '2026-12-17', ['a', 'b'], 'o', true, per).hidden, true);
  // Not a times-a-week task: no week.
  assert.equal(memberWeek(task({ recur: { type: 'daily', days: [], interval: 2 } }), '2026-12-15', ['a'], 'a', false, () => anyDay), null);
});

test('Monday weeks: the same check-offs regroup, nothing stored changes', () => {
  // Done Sun Dec 13 and Mon to Wed Dec 14-16. Sunday weeks: 4 this week. Monday weeks (Dec 14-20): Sunday is last week's.
  const t = task({ date: '2026-12-01', doneDates: doneOn('2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16') });
  const before = JSON.stringify(t);
  assert.equal(ownWeek(t, '2026-12-17').count, 4);
  setWeekStartDay(1);
  try {
    const w = ownWeek(t, '2026-12-17');
    assert.deepEqual([w.count, w.left, w.days], [3, 1, 4]);
    assert.deepEqual(pastWeeks(t, '2026-12-17', (d) => !!t.doneDates[d]).slice(0, 1), [1], 'Sunday Dec 13 counts in the week of Dec 7');
    assert.equal(tasksOn(state([t]), '2026-12-17').length, 1, 'still shown: not met yet');
    assert.equal(ownWeek(t, '2026-12-17', 0).count, 4, 'an explicit start wins (the server passes the household one)');
  } finally { setWeekStartDay(0); }
  assert.equal(JSON.stringify(t), before);
});
