// Stats numbers for one period, each compared with the one before.
import { habitAt, habitsSince, isNoGoal, dayProgress } from './logic.js';
import { habitCounts, goalHabits } from './statsLogic.js';
import { todayKey, addDays, addMonths, diffDays, monthStart, startOfWeek, weekStartDay, nowMin } from './dates.js';

export const PERIODS = [
  { value: 'week', label: 'This week' }, { value: 'lweek', label: 'Last week' }, { value: 'month', label: 'This month' }, { value: 'lmonth', label: 'Last month' },
  { value: 'year', label: 'This year' }, { value: 'lyear', label: 'Last year' },
  { value: 'd14', label: 'Last 14 days' }, { value: 'd30', label: 'Last 30 days' }, { value: 'all', label: 'All time' }, { value: 'custom', label: 'Custom…' },
];
const PREV = { week: 'last week', month: 'last month', year: 'last year', d14: 'the 14 days before', d30: 'the 30 days before' };

/** { from, to, prev: { from, to }, vs }. Calendar periods compare with the same days so far of the one before. */
export function periodRange(id, st, today = todayKey(), custom = {}) {
  const min = (a, b) => (a < b ? a : b);
  let from, pFrom, pTo;
  if (id === 'all') return { id, from: firstDay(st, today), to: today, prev: null, vs: null };
  if (id === 'lweek') return lastWeek(weekStartDay(), today);
  if (id === 'lmonth') { const m = monthStart(today), f = addMonths(m, -1); return { id, from: f, to: addDays(m, -1), prev: { from: addMonths(f, -1), to: addDays(f, -1) }, vs: 'the month before' }; }
  if (id === 'lyear') { const y = Number(today.slice(0, 4)), whole = (n) => ({ from: `${n}-01-01`, to: `${n}-12-31` }); return { id, ...whole(y - 1), prev: whole(y - 2), vs: 'the year before' }; }
  if (id === 'custom') {
    const c = customRange(custom, today), n = diffDays(c.from, c.to) + 1;
    return { id, ...c, prev: { from: addDays(c.from, -n), to: addDays(c.from, -1) }, vs: n === 1 ? 'the day before' : `the ${n} days before` };
  }
  if (id === 'week' || !PREV[id]) { from = startOfWeek(today); pFrom = addDays(from, -7); pTo = addDays(today, -7); id = 'week'; } else if (id === 'month') {
    from = monthStart(today); pFrom = addMonths(from, -1); pTo = min(addDays(pFrom, diffDays(from, today)), addDays(from, -1));
  } else if (id === 'year') {
    from = today.slice(0, 4) + '-01-01'; pFrom = `${Number(today.slice(0, 4)) - 1}-01-01`; pTo = min(addDays(pFrom, diffDays(from, today)), addDays(from, -1));
  } else {
    const n = id === 'd14' ? 14 : 30;
    from = addDays(today, -(n - 1)); pTo = addDays(from, -1); pFrom = addDays(from, -n);
  }
  return { id, from, to: today, prev: { from: pFrom, to: pTo }, vs: PREV[id] };
}

function lastWeek(weekStart, today) {
  const from = addDays(startOfWeek(today, weekStart), -7);
  return { id: 'lweek', from, to: addDays(from, 6), prev: { from: addDays(from, -7), to: addDays(from, -1) }, vs: 'the week before' };
}

// Missing ends default to this month so far.
export function customRange(c = {}, today = todayKey()) {
  let from = c.from || monthStart(today), to = c.to || today;
  if (from > to) [from, to] = [to, from];
  if (to > today) to = today;
  if (from > to) from = to;
  return { from, to };
}

// Range calendar taps: a third tap starts over.
export function tapPick(sel, k) {
  if (!sel || !sel.pending) return { from: k, to: k, pending: true };
  return { ...(sel.from <= k ? { from: sel.from, to: k } : { from: k, to: sel.from }), pending: false };
}

export const dragPick = (a, b) => ({ from: a < b ? a : b, to: a < b ? b : a, pending: false });

/** The earliest day with anything in it: All time starts there. */
export function firstDay(st, today = todayKey()) {
  let min = today;
  const see = (k) => { if (typeof k === 'string' && k.length === 10 && k < min) min = k; };
  for (const hb of st.habits || []) see(hb.createdAt);
  for (const l of Object.values(st.logs || {})) for (const k of Object.keys(l || {})) see(k);
  for (const t of st.tasks || []) { see(t.date); for (const k of Object.keys(t.doneDates || {})) see(k); }
  for (const w of st.workouts || []) see(w.date);
  return min;
}

export const workoutDays = (st, from, to) => new Set((st.workouts || []).filter((w) => w.date >= from && w.date <= to).map((w) => w.date)).size;
const rate = (c) => (c.total ? c.done / c.total : null);
const add = (a, c) => ({ done: a.done + c.done, total: a.total + c.total });

/** Habit share per day up to yesterday (a week a point past 62 days). */
function habitSeries(st, from, to, today) {
  const pts = [];
  if (to >= today) to = addDays(today, -1);
  const span = diffDays(from, to), step = span > 730 ? 30 : span > 62 ? 7 : 1;
  for (let k = from; k <= to; k = addDays(k, step)) {
    let done = 0, total = 0;
    for (let j = 0; j < step && addDays(k, j) <= to; j++) { const p = dayProgress(st, addDays(k, j)).habits; done += p.done; total += p.total; }
    if (total) pts.push(done / total);
  }
  return pts;
}

export function pulse(st, r, today = todayKey(), now = nowMin()) {
  const rows = goalHabits(st, r.from).map((hb) => {
    const c = habitCounts(st, hb, r.from, r.to, today, now), p = r.prev ? habitCounts(st, hb, r.prev.from, r.prev.to, today) : { total: 0 };
    return { hb, rate: rate(c), prev: r.prev ? rate(p) : undefined, c };
  }).filter((x) => x.c.total || !(x.hb.archived || isNoGoal(x.hb)));
  const sum = rows.reduce((a, x) => add(a, x.c), { done: 0, total: 0 });
  const before = r.prev ? goalHabits(st, r.prev.from).reduce((a, hb) => add(a, habitCounts(st, hb, r.prev.from, r.prev.to, today)), { done: 0, total: 0 }) : { done: 0, total: 0 };
  const noGoal = habitsSince(st, r.from).filter(isNoGoal).map((hb) => {
    let n = 0, days = 0;
    for (const [k, v] of Object.entries(st.logs[hb.id] || {})) if (k >= r.from && k <= r.to && v > 0 && isNoGoal(habitAt(hb, k))) { n += v; days++; }
    return { hb, n, days };
  }).filter((x) => x.days || !(x.hb.archived || rows.some((y) => y.hb === x.hb)));
  const p = r.prev;
  return {
    habits: { rate: rate(sum), done: sum.done, total: sum.total, prev: p ? rate(before) : undefined, rows, series: habitSeries(st, r.from, r.to, today) },
    noGoal,
    workouts: { days: workoutDays(st, r.from, r.to), prev: p ? workoutDays(st, p.from, p.to) : undefined },
  };
}
