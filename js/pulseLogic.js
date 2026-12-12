// Stats numbers for one period, each compared with the one before.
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

// ---------- household (2.7.0) ----------

export const HH_PERIODS = [
  { value: 'week', label: 'This week' }, { value: 'month', label: 'This month' },
  { value: 'year', label: 'This year' }, { value: 'custom', label: 'Custom' },
];

export function hhRange(id, weekStart, today, custom = {}) {
  if (id === 'month') return { id, from: monthStart(today), to: today };
  if (id === 'year') return { id, from: today.slice(0, 4) + '-01-01', to: today };
  if (id === 'custom') {
    let from = custom.from || monthStart(today), to = custom.to || today;
    if (from > to) [from, to] = [to, from];
    if (to > today) to = today;
    if (from > to) from = to;
    return { id, from, to };
  }
  return { id: 'week', from: startOfWeek(today, weekStart), to: today };
}

// Done for someone else: another person's turn or one-person task, checked off for them (`by`), or an accepted request (did row).
export function pitchedRows(hist = [], did = []) {
  const out = [];
  for (const r of hist) {
    if (r.by && r.by !== r.aid) out.push({ doer: r.by, for: r.aid, id: r.id, title: r.title, k: r.k, at: r.at, req: false });
    else if (r.cov && r.cov !== r.aid && (!r.turn || r.turn === r.aid)) out.push({ doer: r.aid, for: r.cov, id: r.id, title: r.title, k: r.k, at: r.at, req: false, ho: true });
    else if (r.turn && r.turn !== r.aid) out.push({ doer: r.aid, for: r.turn, id: r.id, title: r.title, k: r.k, at: r.at, req: false });
    else if (r.help?.length && !r.help.includes(r.aid)) {
      // One row per assignee; the extra ones are the same check-off (`dup`), so the doer's own count goes up once.
      r.help.forEach((f, i) => out.push({ doer: r.aid, for: f, id: r.id, title: r.title, k: r.k, at: r.at, req: false, ...(r.help.length > 1 ? (i ? { dup: true } : { grp: r.help }) : {}) }));
    }
  }
  for (const d of did) if (d.by && d.for && d.by !== d.for) out.push({ doer: d.by, for: d.for, id: d.task, title: d.title || '', k: d.day, at: d.at || 0, req: true, ...(d.ho ? { ho: true } : {}) });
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

export function taskTotals(hist, r) {
  const m = new Map();
  for (const x of hist) {
    if (x.deleted || x.k < r.from || x.k > r.to) continue;
    const t = m.get(x.id) || { id: x.id, title: x.title, total: 0, by: {} };
    const a = doerOf(x);
    t.total++; t.by[a] = (t.by[a] || 0) + 1;
    m.set(x.id, t);
  }
  return [...m.values()].sort((a, b) => b.total - a.total || a.title.localeCompare(b.title));
}

export function taskDetail(hist, did, id, r) {
  const own = hist.filter((x) => x.id === id && x.k >= r.from && x.k <= r.to);
  const by = {};
  for (const x of own) { const a = doerOf(x); by[a] = (by[a] || 0) + 1; }
  const cov = new Map();
  for (const x of inRange(pitchedRows(own, did.filter((d) => d.task === id)), r)) {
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
    const t = m.get(x.id) || { id: x.id, title: x.title, list: [] };
    if (!t.title && x.title) t.title = x.title;
    t.list.push(x);
    m.set(x.id, t);
  }
  for (const t of m.values()) t.list.sort((a, b) => b.k.localeCompare(a.k) || b.at - a.at);
  return [...m.values()].sort((a, b) => b.list[0].k.localeCompare(a.list[0].k) || b.list[0].at - a.list[0].at || (a.title || '').localeCompare(b.title || ''));
}
