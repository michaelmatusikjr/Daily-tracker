// Stats "Pulse" (2.5.4): one period drives every number, each compared with the stretch before.
import { activeHabits, isNoGoal, tasksOn, isTaskDone, dayProgress } from './logic.js';
import { habitCounts, goalHabits } from './statsLogic.js';
import { todayKey, addDays, addMonths, diffDays, monthStart, startOfWeek } from './dates.js';

export const PERIODS = [
  { value: 'week', label: 'This week' }, { value: 'month', label: 'This month' }, { value: 'year', label: 'This year' },
  { value: 'd14', label: 'Last 14 days' }, { value: 'd30', label: 'Last 30 days' },
];
const PREV = { week: 'last week', month: 'last month', year: 'last year', d14: 'the 14 days before', d30: 'the 30 days before' };

/** { from, to, prev: { from, to }, vs }. Calendar periods compare with the same days so far of the one before. */
export function periodRange(id, st, today = todayKey()) {
  const min = (a, b) => (a < b ? a : b);
  let from, pFrom, pTo;
  if (id === 'week' || !PREV[id]) { from = startOfWeek(today, st.settings.weekStart); pFrom = addDays(from, -7); pTo = addDays(today, -7); id = 'week'; } else if (id === 'month') {
    from = monthStart(today); pFrom = addMonths(from, -1); pTo = min(addDays(pFrom, diffDays(from, today)), addDays(from, -1));
  } else if (id === 'year') {
    from = today.slice(0, 4) + '-01-01'; pFrom = `${Number(today.slice(0, 4)) - 1}-01-01`; pTo = min(addDays(pFrom, diffDays(from, today)), addDays(from, -1));
  } else {
    const n = id === 'd14' ? 14 : 30;
    from = addDays(today, -(n - 1)); pTo = addDays(from, -1); pFrom = addDays(from, -n);
  }
  return { id, from, to: today, prev: { from: pFrom, to: pTo }, vs: PREV[id] };
}

function taskCounts(st, from, to, today) {
  let done = 0, due = 0, missed = 0;
  for (let k = from; k <= to && k <= today; k = addDays(k, 1)) {
    for (const t of tasksOn(st, k)) {
      const d = isTaskDone(t, k);
      if (d) done++;
      else if (k === today) continue; // today isn't over
      else missed++;
      due++;
    }
  }
  return { done, due, missed, rate: due ? done / due : null };
}

const workoutDays = (st, from, to) => new Set((st.workouts || []).filter((w) => w.date >= from && w.date <= to).map((w) => w.date)).size;
const rate = (c) => (c.total ? c.done / c.total : null);
const add = (a, c) => ({ done: a.done + c.done, total: a.total + c.total });

/** Habit share per day up to yesterday (a week a point past 62 days). */
function habitSeries(st, from, to, today) {
  const pts = [];
  if (to >= today) to = addDays(today, -1);
  const step = diffDays(from, to) > 62 ? 7 : 1;
  for (let k = from; k <= to; k = addDays(k, step)) {
    let done = 0, total = 0;
    for (let j = 0; j < step && addDays(k, j) <= to; j++) { const p = dayProgress(st, addDays(k, j)).habits; done += p.done; total += p.total; }
    if (total) pts.push(done / total);
  }
  return pts;
}

/** Everything the Pulse page shows for one period. */
export function pulse(st, r, today = todayKey()) {
  const rows = goalHabits(st).map((hb) => {
    const c = habitCounts(st, hb, r.from, r.to, today), p = habitCounts(st, hb, r.prev.from, r.prev.to, today);
    return { hb, rate: rate(c), prev: rate(p), c };
  });
  const now = rows.reduce((a, x) => add(a, x.c), { done: 0, total: 0 });
  const before = goalHabits(st).reduce((a, hb) => add(a, habitCounts(st, hb, r.prev.from, r.prev.to, today)), { done: 0, total: 0 });
  const noGoal = activeHabits(st).filter(isNoGoal).map((hb) => {
    let n = 0, days = 0;
    for (const [k, v] of Object.entries(st.logs[hb.id] || {})) if (k >= r.from && k <= r.to && v > 0) { n += v; days++; }
    return { hb, n, days };
  });
  const tasks = taskCounts(st, r.from, r.to, today);
  return {
    habits: { rate: rate(now), prev: rate(before), rows, series: habitSeries(st, r.from, r.to, today) },
    noGoal,
    tasks: { ...tasks, prev: taskCounts(st, r.prev.from, r.prev.to, today).done },
    workouts: { days: workoutDays(st, r.from, r.to), prev: workoutDays(st, r.prev.from, r.prev.to) },
  };
}
