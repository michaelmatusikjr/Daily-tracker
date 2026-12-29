// Stats numbers for one period, each compared with the one before.
import { habitAt, habitsSince, isNoGoal, tasksOn, isTaskDone, isTaskMissed, lateFrom, dayProgress, isRecurring, isPerWeek } from './logic.js';
import { habitCounts, goalHabits } from './statsLogic.js';
import { todayKey, toKey, addDays, addMonths, diffDays, monthStart, startOfWeek, weekStartDay, nowMin } from './dates.js';

export const PERIODS = [
  { value: 'week', label: 'This week' }, { value: 'lweek', label: 'Last week' }, { value: 'month', label: 'This month' }, { value: 'year', label: 'This year' },
  { value: 'd14', label: 'Last 14 days' }, { value: 'd30', label: 'Last 30 days' }, { value: 'all', label: 'All time' }, { value: 'custom', label: 'Custom…' },
];
const PREV = { week: 'last week', month: 'last month', year: 'last year', d14: 'the 14 days before', d30: 'the 30 days before' };

/** { from, to, prev: { from, to }, vs }. Calendar periods compare with the same days so far of the one before. */
export function periodRange(id, st, today = todayKey(), custom = {}) {
  const min = (a, b) => (a < b ? a : b);
  let from, pFrom, pTo;
  if (id === 'all') return { id, from: firstDay(st, today), to: today, prev: null, vs: null };
  if (id === 'lweek') return lastWeek(weekStartDay(), today);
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

/** Every check-off: { id, title, k (the day it shows on), due, day (the day it was checked off), at }. Late ones count on the day they were finished. */
export function completions(st) {
  const out = [];
  for (const t of st.tasks || []) {
    if (!isRecurring(t)) {
      if (!t.done) continue;
      const at = Number.isFinite(t.completedAt) ? t.completedAt : 0;
      out.push({ id: t.id, title: t.title, k: t.doneOn || t.date, due: t.date, day: at ? toKey(new Date(at)) : t.doneOn || t.date, at });
    } else {
      for (const k of Object.keys(t.doneDates || {})) {
        if (!t.doneDates[k] || (t.clearedBefore && k < t.clearedBefore)) continue;
        const at = Number.isFinite(t.doneAt?.[k]) ? t.doneAt[k] : 0;
        out.push({ id: t.id, title: t.title, k, due: k, day: at ? toKey(new Date(at)) : k, at });
      }
    }
  }
  return out;
}

const newest = (a, b) => (b.day || b.k).localeCompare(a.day || a.k) || (b.at || 0) - (a.at || 0) || String(a.title).localeCompare(String(b.title));

/** `onTime`: done on the day they were due, `done` counts late ones, too. `lists`: the tasks behind each number, newest first. */
export function taskCounts(st, from, to, today, lists = false) {
  let done = 0, onTime = 0, due = 0, missed = 0, open = 0;
  const did = [], onDay = [], miss = [], left = [];
  for (let k = from; k <= to && k <= today; k = addDays(k, 1)) {
    for (const t of tasksOn(st, k)) {
      const d = isTaskDone(t, k), over = k !== today || isTaskMissed(t, k), late = d && !!lateFrom(t, k);
      if (!d && over && isPerWeek(t)) continue; // a times-a-week task only counts the days it's done
      if (d) { done++; if (!late) onTime++; } else if (!over) { open++; if (lists) left.push({ id: t.id, title: t.title, k, at: 0 }); continue; } else missed++; // today isn't over: counted apart, unless marked missed
      due++;
      if (!lists) continue;
      const x = { id: t.id, title: t.title, k, at: (isRecurring(t) ? t.doneAt?.[k] : t.completedAt) || 0 };
      (d ? did : miss).push(x);
      if (d && !late) onDay.push(x);
    }
  }
  const out = { done, onTime, due, missed, open, rate: due ? onTime / due : null };
  if (lists) {
    const all = completions(st).filter((x) => x.day >= from && x.day <= to);
    out.lists = { all: all.sort(newest), done: did.sort(newest), day: onDay.sort(newest), missed: miss.sort(newest), open: left };
  }
  return out;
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
  const tasks = taskCounts(st, r.from, r.to, today, true);
  const p = r.prev;
  return {
    habits: { rate: rate(sum), done: sum.done, total: sum.total, prev: p ? rate(before) : undefined, rows, series: habitSeries(st, r.from, r.to, today) },
    noGoal,
    tasks: { ...tasks, prev: p ? taskCounts(st, p.from, p.to, today).done : undefined },
    workouts: { days: workoutDays(st, r.from, r.to), prev: p ? workoutDays(st, p.from, p.to) : undefined },
  };
}

// ---------- household ----------

export const HH_PERIODS = [
  { value: 'week', label: 'This week' }, { value: 'lweek', label: 'Last week' }, { value: 'month', label: 'This month' },
  { value: 'year', label: 'This year' }, { value: 'custom', label: 'Custom…' },
];

export function hhRange(id, weekStart, today, custom = {}) {
  if (id === 'month') return { id, from: monthStart(today), to: today };
  if (id === 'year') return { id, from: today.slice(0, 4) + '-01-01', to: today };
  if (id === 'lweek') { const { from, to } = lastWeek(weekStart, today); return { id, from, to }; }
  if (id === 'custom') return { id, ...customRange(custom, today) };
  return { id: 'week', from: startOfWeek(today, weekStart), to: today };
}

export const partOf = (x) => x.sid || x.id;
// Done for someone else: another person's turn or one-person task, checked off for them (`by`), or an accepted request (did row).
export function pitchedRows(hist = [], did = []) {
  const out = [];
  for (const r of hist) {
    if (r.deleted) continue; // a deleted task leaves Stats, as in taskTotals; the History page keeps it
    if (r.by && r.by !== r.aid) out.push({ doer: r.by, for: r.aid, id: r.id, sid: r.sid, title: r.title, k: r.k, at: r.at, req: false });
    else if (r.cov && r.cov !== r.aid && (!r.turn || r.turn === r.aid)) out.push({ doer: r.aid, for: r.cov, id: r.id, sid: r.sid, title: r.title, k: r.k, at: r.at, req: false, ho: true });
    else if (r.turn && r.turn !== r.aid) out.push({ doer: r.aid, for: r.turn, id: r.id, sid: r.sid, title: r.title, k: r.k, at: r.at, req: false });
    else if (r.help?.length && !r.help.includes(r.aid)) {
      // One row per assignee; the extra ones are the same check-off (`dup`), so the doer's own count goes up once.
      r.help.forEach((f, i) => out.push({ doer: r.aid, for: f, id: r.id, sid: r.sid, title: r.title, k: r.k, at: r.at, req: false, ...(r.help.length > 1 ? (i ? { dup: true } : { grp: r.help }) : {}) }));
    }
  }
  for (const d of did) if (d.by && d.for && d.by !== d.for) out.push({ doer: d.by, for: d.for, id: d.task, sid: d.sid, title: d.title || '', k: d.day, at: d.at || 0, req: true, ...(d.ho ? { ho: true } : {}) });
  return out;
}

export const inRange = (rows, r) => rows.filter((x) => x.k >= r.from && x.k <= r.to);

export function pitchedSummary(rows) {
  const per = new Map(), grid = {};
  for (const x of rows) {
    if (!per.has(x.doer)) per.set(x.doer, []);
    if (!x.dup) per.get(x.doer).push(x);
    (grid[x.doer] ||= {})[x.for] = (grid[x.doer][x.for] || 0) + 1;
  }
  for (const list of per.values()) list.sort((a, b) => b.k.localeCompare(a.k) || b.at - a.at);
  return { per, grid };
}

const doerOf = (r) => (r.by && r.by !== r.aid ? r.by : r.aid);

export function hhDoneBy(hist = [], aid, from, to) {
  return hist.filter((x) => !x.deleted && x.k >= from && x.k <= to && doerOf(x) === aid)
    .map((x) => ({ id: x.id, title: x.title, k: x.k, at: x.at || 0, hh: true }))
    .sort((a, b) => b.k.localeCompare(a.k) || b.at - a.at);
}

export function taskTotals(hist, r) {
  const m = new Map();
  for (const x of hist) {
    if (x.deleted || x.k < r.from || x.k > r.to) continue;
    const id = partOf(x), t = m.get(id) || { id, title: x.title, total: 0, by: {} };
    const a = doerOf(x);
    t.total++; t.by[a] = (t.by[a] || 0) + 1;
    m.set(id, t);
  }
  return [...m.values()].sort((a, b) => b.total - a.total || a.title.localeCompare(b.title));
}

export function taskDetail(hist, did, id, r) {
  const own = hist.filter((x) => partOf(x) === id && x.k >= r.from && x.k <= r.to);
  const by = {};
  for (const x of own) { const a = doerOf(x); by[a] = (by[a] || 0) + 1; }
  const cov = new Map();
  for (const x of inRange(pitchedRows(own, did.filter((d) => (d.sid || d.task) === id)), r)) {
    const c = cov.get(x.for) || {};
    c[x.doer] = (c[x.doer] || 0) + 1;
    cov.set(x.for, c);
  }
  return { by, covered: [...cov].map(([f, c]) => ({ for: f, doers: Object.entries(c).sort((a, b) => b[1] - a[1]) })) };
}

export function personPitch(rows, aid) {
  let did = 0, got = 0;
  for (const x of rows) { if (x.doer === aid && !x.dup) did++; if (x.for === aid) got++; }
  return { did, got };
}


/** One person's pitched-in rows by task, `dir` 'did' (they did others') or 'got' (others did theirs); most first. */
export function pitchedByTask(rows, aid, dir) {
  const m = new Map();
  for (const x of rows) {
    if ((dir === 'did' ? x.doer : x.for) !== aid) continue;
    const id = partOf(x), t = m.get(id) || { id, title: x.title, list: [] };
    if (!t.title && x.title) t.title = x.title;
    t.list.push(x);
    m.set(id, t);
  }
  for (const t of m.values()) t.list.sort((a, b) => b.k.localeCompare(a.k) || b.at - a.at);
  return [...m.values()].sort((a, b) => b.list[0].k.localeCompare(a.list[0].k) || b.list[0].at - a.list[0].at || (a.title || '').localeCompare(b.title || ''));
}
