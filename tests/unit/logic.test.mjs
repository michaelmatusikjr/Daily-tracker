// Node unit tests for the pure modules (no browser): `node --test tests/unit/*.test.mjs` runs in about a second.
// Use these while working on recurrence, streaks, dates or workout records; run the browser suites at the end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { occursOn, isTaskDone, streaks, completionRate, dayProgress, habitDone, habitStart, weekCount, totalCompletions, noGoalStats, daysThisYear, sleepSheetStep, sortAnytime } from '../../js/logic.js';
import { addDays, diffDays, daysInMonth, startOfWeek, fmtSpan, fmtDuration, toKey, timeToMin } from '../../js/dates.js';

const task = (o = {}) => ({ id: 't', title: 'T', date: '2026-11-02', time: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], ...o });
const habit = (o = {}) => ({ id: 'h', name: 'H', goal: { type: 'check', target: 1 }, schedule: { type: 'daily', days: [] }, archived: false, order: 1, createdAt: '2026-11-02', ...o });
const state = (o = {}) => ({ settings: { weekStart: 1 }, tasks: [], habits: [], logs: {}, ...o });

// ---------- dates ----------
test('dates: adding days crosses months, years and DST without drifting', () => {
  assert.equal(addDays('2026-11-30', 1), '2026-12-01');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-08', 1), '2026-03-09'); // US DST start
  assert.equal(addDays('2026-11-01', 1), '2026-11-02'); // US DST end
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(diffDays('2026-11-02', '2026-11-09'), 7);
  assert.equal(diffDays('2026-03-07', '2026-03-09'), 2);
});
test('dates: month lengths, week starts, keys', () => {
  assert.equal(daysInMonth(2028, 1), 29);
  assert.equal(daysInMonth(2026, 1), 28);
  assert.equal(startOfWeek('2026-11-18', 1), '2026-11-16'); // Wed → Mon
  assert.equal(startOfWeek('2026-11-18', 0), '2026-11-15'); // Wed → Sun
  assert.equal(startOfWeek('2026-11-16', 1), '2026-11-16');
  assert.equal(toKey(new Date(2026, 0, 5, 23, 59)), '2026-01-05'); // local date, never UTC
  assert.equal(timeToMin('07:30'), 450);
});
test('dates: time-left and duration wording', () => {
  assert.deepEqual([1, 5, 30, 60, 90, 120].map(fmtSpan), ['1 minute', '5 minutes', '30 minutes', '1 hour', '1 hour 30 minutes', '2 hours']);
  assert.equal(fmtDuration(0), '');
  assert.equal(fmtDuration(45), '45m');
  assert.equal(fmtDuration(60), '1h');
  assert.equal(fmtDuration(95), '1h 35m');
});

// ---------- task recurrence ----------
test('tasks: one-off occurs only on its date', () => {
  const t = task();
  assert.equal(occursOn(t, '2026-11-02'), true);
  assert.equal(occursOn(t, '2026-11-03'), false);
  assert.equal(occursOn(t, '2026-11-01'), false);
});
test('tasks: daily, weekdays, weekly, interval', () => {
  assert.equal(occursOn(task({ recur: { type: 'daily' } }), '2026-11-20'), true);
  const wd = task({ recur: { type: 'weekdays' } });
  assert.equal(occursOn(wd, '2026-11-20'), true); // Fri
  assert.equal(occursOn(wd, '2026-11-21'), false); // Sat
  const wk = task({ recur: { type: 'weekly', days: [1, 3] } }); // Mon, Wed
  assert.equal(occursOn(wk, '2026-11-16'), true);
  assert.equal(occursOn(wk, '2026-11-17'), false);
  assert.equal(occursOn(wk, '2026-11-18'), true);
  const wk0 = task({ recur: { type: 'weekly', days: [] } }); // no days picked: the start date's weekday (Mon)
  assert.equal(occursOn(wk0, '2026-11-09'), true);
  assert.equal(occursOn(wk0, '2026-11-10'), false);
  const iv = task({ recur: { type: 'interval', interval: 3 } });
  assert.equal(occursOn(iv, '2026-11-05'), true);
  assert.equal(occursOn(iv, '2026-11-06'), false);
});
test('tasks: monthly on the 31st falls on the last day of shorter months', () => {
  const t = task({ date: '2026-01-31', recur: { type: 'monthly' } });
  assert.equal(occursOn(t, '2026-02-28'), true);
  assert.equal(occursOn(t, '2026-04-30'), true);
  assert.equal(occursOn(t, '2026-04-29'), false);
  assert.equal(occursOn(t, '2026-05-31'), true);
});
test('tasks: skipped days, cleared history and late finishes', () => {
  const t = task({ recur: { type: 'daily' }, exceptions: ['2026-11-05'], clearedBefore: '2026-11-04' });
  assert.equal(occursOn(t, '2026-11-03'), false);
  assert.equal(occursOn(t, '2026-11-05'), false);
  assert.equal(occursOn(t, '2026-11-06'), true);
  const late = task({ done: true, doneOn: '2026-11-04' }); // a one-off finished late lives on the day it was finished
  assert.equal(occursOn(late, '2026-11-02'), false);
  assert.equal(occursOn(late, '2026-11-04'), true);
  assert.equal(isTaskDone(late, '2026-11-04'), true);
  const rec = task({ recur: { type: 'daily' }, doneDates: { '2026-11-03': true } });
  assert.equal(isTaskDone(rec, '2026-11-03'), true);
  assert.equal(isTaskDone(rec, '2026-11-04'), false);
});

// ---------- habits ----------
test('habits: counted goal, start date, weekly count', () => {
  const h = habit({ goal: { type: 'count', target: 3 } });
  const s = state({ habits: [h], logs: { h: { '2026-11-03': 2, '2026-11-04': 3, '2026-10-30': 1 } } });
  assert.equal(habitDone(s, h, '2026-11-03'), false);
  assert.equal(habitDone(s, h, '2026-11-04'), true);
  assert.equal(habitStart(s, h), '2026-10-30'); // an earlier log moves the start back
  assert.equal(weekCount(s, h, '2026-11-05'), 1);
});
test('habits: streaks skip unscheduled days and today never breaks them', () => {
  const h = habit({ schedule: { type: 'days', days: [1, 3, 5] } }); // Mon Wed Fri, from Mon Nov 2
  const logs = { h: { '2026-11-02': 1, '2026-11-04': 1, '2026-11-06': 1, '2026-11-09': 1 } };
  const s = state({ habits: [h], logs });
  assert.deepEqual(streaks(s, h, '2026-11-10'), { current: 4, best: 4, unit: 'day', before: null }); // Tue: not scheduled
  assert.deepEqual(streaks(s, h, '2026-11-11'), { current: 4, best: 4, unit: 'day', before: null }); // Wed, not done yet: today doesn't break it
  assert.deepEqual(streaks(s, h, '2026-11-13'), { current: 0, best: 4, unit: 'day', before: null }); // Wed missed
});
test('habits: X per week counts weeks that met the target', () => {
  const h = habit({ schedule: { type: 'perWeek', times: 2 } });
  const logs = { h: { '2026-11-02': 1, '2026-11-04': 1, '2026-11-10': 1, '2026-11-11': 1, '2026-11-16': 1 } };
  const s = state({ habits: [h], logs });
  assert.deepEqual(streaks(s, h, '2026-11-18'), { current: 1, best: 1, unit: 'week', before: null }); // the week it began partway through isn't judged; this week (1 of 2) isn't held against it
  assert.equal(completionRate(s, h, null, '2026-11-18'), 1); // one counted week, met; the current one not counted yet
});
test('habits: completion rate ignores today while still in progress', () => {
  const h = habit();
  const s = state({ habits: [h], logs: { h: { '2026-11-02': 1, '2026-11-03': 1, '2026-11-04': 0 } } });
  assert.equal(completionRate(s, h, null, '2026-11-04'), 1); // today not done yet: 2 of 2
  assert.equal(completionRate(s, h, null, '2026-11-05'), 2 / 3);
});
test('habits: no-goal habits have no streak or rate', () => {
  const h = habit({ goal: { type: 'none' } });
  const s = state({ habits: [h], logs: { h: { '2026-11-02': 4 } } });
  assert.equal(habitDone(s, h, '2026-11-02'), false);
  assert.deepEqual(streaks(s, h, '2026-11-03'), { current: 0, best: 0, unit: 'day', before: null });
  assert.equal(completionRate(s, h, null, '2026-11-03'), null);
});

// ---------- day progress ----------
test('dayProgress: tasks and due daily habits; weekly and no-goal habits left out', () => {
  const s = state({
    tasks: [task({ id: 'a', date: '2026-11-18' }), task({ id: 'b', date: '2026-11-18', done: true }), task({ id: 'c', date: '2026-11-19' })],
    habits: [habit({ id: 'd' }), habit({ id: 'w', schedule: { type: 'perWeek', times: 3 } }), habit({ id: 'n', goal: { type: 'none' } }), habit({ id: 'z', archived: true })],
    logs: { d: { '2026-11-18': 1 } },
  });
  const p = dayProgress(s, '2026-11-18');
  assert.deepEqual(p.tasks, { total: 2, done: 1 });
  assert.equal(p.habits.total, 1);
  assert.equal(p.habits.done, 1);
  assert.equal(p.total, 3);
  assert.equal(p.done, 2);
});
test('habits: best streak, totals and rates are for this year', () => {
  const h = habit();
  const logs = { h: {} };
  for (const k of ['2025-12-01', '2025-12-02', '2025-12-03', '2025-12-04', '2025-12-05', '2025-12-30', '2025-12-31', '2026-01-01', '2026-01-05']) logs.h[k] = 1;
  const s = state({ habits: [h], logs });
  assert.equal(streaks(s, h, '2026-01-05').best, 3); // the Dec 30 run reaches into this year; the 5-day run in early December doesn't count
  assert.equal(streaks(s, h, '2026-01-05').current, 1);
  assert.equal(totalCompletions(s, h, '2026-01-01'), 2);
  assert.equal(daysThisYear('2026-01-05'), 5);
  assert.equal(completionRate(s, h, daysThisYear('2026-01-05'), '2026-01-05'), 2 / 5);
  const n = habit({ id: 'n', goal: { type: 'none' } });
  const ns = state({ habits: [n], logs: { n: { '2025-12-20': 3, '2025-12-21': 1, '2025-12-31': 2, '2026-01-01': 2 } } });
  assert.deepEqual(noGoalStats(ns, n, '2026-01-01'), { days: 1, total: 2, current: 2, best: 2 });
});

test('sleepSheetStep: never two sleep sheets at once', () => {
  const k = '2026-12-18';
  assert.equal(sleepSheetStep(null, { k, ask: true }), 'open');
  assert.equal(sleepSheetStep(null, { k, ask: false }), 'open');
  assert.equal(sleepSheetStep({ k, ask: true }, { k, ask: false }), 'replace', 'the reminder tap takes the morning prompt\'s place');
  assert.equal(sleepSheetStep({ k, ask: false }, { k, ask: true }), 'keep', 'the morning prompt never stacks on an open sheet');
  assert.equal(sleepSheetStep({ k, ask: false }, { k, ask: false }), 'keep', 'a second tap keeps the open sheet');
  assert.equal(sleepSheetStep({ k, ask: true }, { k, ask: true }), 'keep');
  assert.equal(sleepSheetStep({ k: '2026-12-17', ask: true }, { k, ask: false }), 'keep', 'another day\'s sheet is not closed under the user');
});

test('sortAnytime: household rows take their place from this person\'s order, else after their own items', () => {
  const own = (id, todayOrder, kind = 'task') => ({ kind, item: { id, order: 0, ...(todayOrder === undefined ? {} : { todayOrder }) } });
  const hh = (id, pos, kind = 'family') => ({ kind, item: { id }, pos });
  const ids = (xs) => sortAnytime(xs).map((x) => x.item.id).join(',');
  assert.equal(ids([hh('o', undefined, 'other'), hh('f'), own('h', undefined, 'habit'), own('t')]), 't,h,f,o');
  assert.equal(ids([own('a', 0), own('b', 2), hh('f', 1), hh('o', 3, 'other'), own('c')]), 'a,f,b,o,c');
  assert.equal(ids([hh('f2'), hh('f1')]), 'f2,f1'); // unordered household rows keep the order given
});
