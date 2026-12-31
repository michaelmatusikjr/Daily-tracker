// Guide › progress numbers, pure: ranges that zoom from a year to a day, and what each range holds.
import { habitCounts, goalHabits } from '../statsLogic.js';
import { workoutDays, firstDay } from '../pulseLogic.js';
import { activeHabits, habitAt, isNoGoal, isWeekly, isScheduled, habitDone, habitVal, habitStart, habitPaused, isHabitMissed, lateToday, dayOver } from '../logic.js';
import { addDays, addMonths, diffDays, monthStart, startOfWeek } from '../dates.js';

const min = (a, b) => (a < b ? a : b), max = (a, b) => (a > b ? a : b);
const day = (k) => ({ k: 'day', from: k, to: k });
export const monthOf = (k) => { const from = monthStart(k); return { k: 'month', from, to: addDays(addMonths(from, 1), -1) }; };
export const rangeOf = (id, today) => {
  if (id === 'month') return monthOf(today);
  if (id === 'year') return { k: 'year', from: today.slice(0, 4) + '-01-01', to: today.slice(0, 4) + '-12-31' };
  const from = startOfWeek(today);
  return { k: 'week', from, to: addDays(from, 6) };
};

export const customOf = (from, to) => (from === to ? day(from) : { k: 'custom', from, to });
export function pastRange(id, today, first) {
  if (id === 'lweek') { const from = addDays(startOfWeek(today), -7); return { k: 'week', from, to: addDays(from, 6) }; }
  if (id === 'lmonth') return monthOf(addDays(monthStart(today), -1));
  if (id === 'lyear') { const y = Number(today.slice(0, 4)) - 1; return { k: 'year', from: `${y}-01-01`, to: `${y}-12-31` }; }
  return customOf(id === 'd30' ? addDays(today, -29) : first, today);
}

/** Whichever unit gives a handful of bars. */
function customParts(r) {
  const n = diffDays(r.from, r.to) + 1, unit = n <= 10 ? 'day' : n <= 42 ? 'week' : n <= 370 ? 'month' : 'year', out = [];
  const whole = (k) => {
    if (unit === 'month') return monthOf(k);
    if (unit === 'year') return { k: 'year', from: k.slice(0, 4) + '-01-01', to: k.slice(0, 4) + '-12-31' };
    if (unit === 'week') { const from = startOfWeek(k); return { k: 'week', from, to: addDays(from, 6) }; }
    return day(k);
  };
  for (let k = r.from; k <= r.to;) {
    const w = whole(k), from = max(w.from, r.from), to = min(w.to, r.to);
    out.push({ ...(from === w.from && to === w.to ? w : customOf(from, to)), unit });
    k = addDays(to, 1);
  }
  return out;
}

/** One step in: a year's months, a month's weeks (cut at the month's ends, so they add up to it), a week's days. */
export function partsOf(r) {
  if (r.k === 'custom') return customParts(r);
  const out = [];
  for (let k = r.from; k <= r.to;) {
    const p = r.k === 'year' ? monthOf(k) : r.k === 'month' ? { k: 'week', from: k, to: min(addDays(startOfWeek(k), 6), r.to) } : day(k);
    out.push(p);
    k = addDays(p.to, 1);
  }
  return out;
}

/** The range before, cut to the same days so far while this one is still running. Null when it is older than the data. */
export function before(r, today, first) {
  const running = r.to >= today, n = diffDays(r.from, min(r.to, today));
  let from, to;
  if (r.k === 'year' || r.k === 'month') {
    const last = addDays(r.from, -1);
    from = addMonths(r.from, r.k === 'year' ? -12 : -1);
    to = running ? min(addDays(from, n), last) : last;
  } else if (r.k === 'custom') { to = addDays(r.from, -1); from = addDays(to, -n); } else { const d = r.k === 'week' ? 7 : 1; from = addDays(r.from, -d); to = addDays(from, n); }
  if (to < first) return null;
  return { from, to, vs: r.k === 'custom' ? `the ${n + 1} days before` : r.k === 'day' ? 'the day before' : running ? `last ${r.k}` : `the ${r.k} before` };
}

const nights = (st, r) => Object.keys(st.sleep || {}).filter((k) => k >= r.from && k <= r.to && sleepHas(st.sleep[k])).sort();
const sleepHas = (e) => !!e && [e.rating, e.asleep, e.woke, e.wakeups].some((v) => v !== null && v !== undefined);
const mins = (e) => { if (!e.asleep || !e.woke) return null; const [a, b] = [e.asleep, e.woke].map((t) => t.split(':').reduce((h, m) => h * 60 + Number(m), 0)); return b > a ? b - a : b - a + 1440; };
const avg = (l) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : null);
/** Hours when most nights have both times, else the rating, so the chart never mixes the two. */
export const sleepByTime = (st) => { const l = Object.values(st.sleep || {}).filter(sleepHas); return l.filter((e) => mins(e) !== null).length * 2 > l.length; };
export const hasSleep = (st) => Object.values(st.sleep || {}).some(sleepHas);

/** The habits with something to show on one day. A weekly habit has no fixed day: it shows on the days it was logged. */
const dueHabits = (st, k, it) => activeHabits(st, k).filter((hb) => !isNoGoal(hb) && (it === null || hb.id === it) && habitStart(st, hb) <= k && (isWeekly(hb) ? habitVal(st, hb, k) > 0 : isScheduled(hb, k)) && (!habitPaused(hb, k) || habitVal(st, hb, k) > 0));

/**
 * The number for one area and range; `it`: one habit or exercise. Null: nothing to count.
 * `r.part`: a bar, where today waits as in the chart's own number. d: { st, today, now (minutes) }
 */
export function measure(d, area, r, it = null) {
  const { st, today } = d, to = min(r.to, today);
  if (r.from > today) return null;
  if (area === 'habits') {
    const only = it !== null && st.habits.find((hb) => hb.id === it);
    if (only && isNoGoal(only) && !habitCounts(st, only, r.from, to, today, d.now).total) {
      const l = Object.entries(st.logs[it] || {}).filter(([k, v]) => k >= r.from && k <= to && v > 0);
      return { v: l.reduce((n, [, v]) => n + v, 0), logged: true };
    }
    let done = 0, total = 0;
    if (r.from === r.to) for (const hb of dueHabits(st, r.from, it)) { const x = habitDone(st, hb, r.from); if (r.part && r.from === today && !x && !dayOver(st, hb, today, d.now)) continue; if (x || !isWeekly(hb)) total++; if (x) done++; }
    else for (const hb of goalHabits(st, r.from)) if (it === null || hb.id === it) { const c = habitCounts(st, hb, r.from, to, today, d.now); done += c.done; total += c.total; }
    return total ? { v: done / total, done, total } : null;
  }
  if (area === 'work') return { v: it === null ? workoutDays(st, r.from, to) : new Set(st.workouts.filter((w) => w.exerciseId === it && w.date >= r.from && w.date <= to).map((w) => w.date)).size };
  if (area === 'sleep') {
    const l = nights(st, { from: r.from, to }).map((k) => st.sleep[k]), rating = avg(l.map((e) => e.rating).filter((x) => x > 0)), time = avg(l.map(mins).filter((m) => m !== null));
    const v = sleepByTime(st) ? time : rating;
    return v === null ? null : { v, rating, time };
  }
  return null;
}

export function change(d, area, r, it = null) {
  const p = before(r, d.today, firstDay(d.st, d.today)), a = p && measure(d, area, r, it), b = a && measure(d, area, p, it);
  if (!a || !b) return null;
  const unit = area === 'habits' && !a.logged ? 'point' : area === 'sleep' ? (sleepByTime(d.st) ? 'min' : 'rating') : '';
  const by = unit === 'point' ? Math.round(a.v * 100) - Math.round(b.v * 100) : unit === 'rating' ? Math.round(a.v * 10) / 10 - Math.round(b.v * 10) / 10 : Math.round(a.v) - Math.round(b.v);
  return { by: Math.round(by * 10) / 10, unit, vs: p.vs };
}

export function records(d, area, r, it = null) {
  const { st, today } = d, to = min(r.to, today);
  if (area === 'habits') {
    const out = [], hb = it !== null && st.habits.find((x) => x.id === it);
    const first = hb ? max(r.from, habitStart(st, hb)) : r.from;
    for (let k = to; k >= first; k = addDays(k, -1)) for (const x of [...dueHabits(st, k, it), ...(hb ? [habitAt(hb, k)].filter((y) => isNoGoal(y) && habitVal(st, y, k) > 0) : [])]) out.push({ k, hb: x, n: habitVal(st, x, k), done: isNoGoal(x) || habitDone(st, x, k), open: k === today && !isHabitMissed(st, x, k), late: k === today && lateToday(st, x, today, d.now) });
    return out;
  }
  if (area === 'work') return st.workouts.filter((w) => w.date >= r.from && w.date <= to && (it === null || w.exerciseId === it)).map((w) => ({ k: w.date, w })).sort((a, b) => b.k.localeCompare(a.k));
  if (area === 'sleep') return nights(st, { from: r.from, to }).reverse().map((k) => ({ k, rating: st.sleep[k].rating || null, time: mins(st.sleep[k]) }));
  return [];
}
