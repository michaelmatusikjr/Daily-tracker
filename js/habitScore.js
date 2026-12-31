// Habit scores, pure (docs/logic-rules.md › Habit scores).
import { addDays, diffDays, nowMin, startOfWeek, todayKey } from './dates.js';
import { habitAt, habitOff, weekOff } from './habitRules.js';
import { habitPaused, weekPaused } from './habitPause.js';
import { dayOver, habitDone, habitStart, habitTarget, habitVal, habitWeekStart, isDailyHabit, isHabitMissed, isNoGoal, isScheduled, weekCount } from './logic.js';

const live = (state, h) => (h.was && state.habits?.find((x) => x.id === h.id)) || h;
const weekDays = (ws) => [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(ws, i));
export const yearStart = (today) => today.slice(0, 4) + '-01-01';
export const daysThisYear = (today) => diffDays(yearStart(today), today) + 1;
export const isWeekly = (h) => h?.schedule?.type === 'perWeek' && !isNoGoal(h);
export const dayCounts = (h, k) => { const r = habitAt(h, k); return !isNoGoal(r) && !isWeekly(r) && isScheduled(r, k); };

export function weekStatus(state, h, ws, today = todayKey()) {
  const r = habitAt(h, addDays(ws, 6));
  const target = isWeekly(r) ? Math.max(1, r.schedule.times || 1) : 0;
  const count = weekCount(state, h, ws), met = target > 0 && count >= target;
  return { ws, target, done: Math.min(count, target), left: Math.max(0, target - count), met, counted: !!weekScore(state, h, ws, today)?.counted };
}
/** Null: no weekly goal on its first day. counted: met, or over. */
export function weekScore(state, h, ws, today = todayKey()) {
  const days = weekDays(ws).filter((k) => isWeekly(habitAt(h, k)));
  if (days[0] !== ws || habitStart(state, h) > ws) return null;
  const r = habitAt(h, days[days.length - 1]), whole = days.length === 7;
  const met = days.filter((k) => habitDone(state, h, k)).length >= Math.max(1, r.schedule.times || 1);
  return { met, whole, counted: met || (whole && addDays(ws, 6) < today && !weekOff(h, ws) && !weekPaused(h, ws)) };
}

export function score(state, h, from, to, today = todayKey(), now = nowMin()) {
  h = live(state, h);
  const start = habitStart(state, h), a = from > start ? from : start, b = to < today ? to : today;
  let done = 0, days = 0, met = 0, weeks = 0;
  for (let k = a; k <= b; k = addDays(k, 1)) {
    if (!dayCounts(h, k) || habitOff(h, k)) continue;
    const d = habitDone(state, h, k);
    if (!d && habitPaused(h, k)) continue;
    if (k === today && !d && !dayOver(state, h, today, now)) continue;
    days++;
    if (d) done++;
  }
  if (a <= b && [h, ...(h.was || [])].some(isWeekly)) for (let w = startOfWeek(a); w <= b; w = addDays(w, 7)) {
    if (w < from) continue; // a week belongs where it starts, so months add up to their year
    const s = weekScore(state, h, w, today);
    if (!s?.counted) continue;
    weeks++;
    if (s.met) met++;
  }
  return { done: done + met, total: days + weeks, days, weeks: { hit: met, counted: weeks } };
}
/** The last `days` days, or all of them. rate: null when nothing counts. */
export function habitScore(state, h, days = null, today = todayKey(), now = nowMin()) {
  const s = score(state, h, days ? addDays(today, -(days - 1)) : '', today, today, now);
  return { ...s, rate: s.total ? s.done / s.total : null };
}
export const completionRate = (state, h, days = null, today = todayKey(), now = nowMin()) => habitScore(state, h, days, today, now).rate;

export function totalCompletions(state, h, from = '') {
  h = live(state, h);
  const logs = state.logs[h.id] || {};
  let n = 0;
  for (const k in logs) { const r = habitAt(h, k); if (k >= from && !isNoGoal(r) && logs[k] >= habitTarget(r)) n++; }
  return n;
}

/** best: this year, a run that is still going included. `before`: the best in the other unit, { best, unit } or null. */
export function streaks(state, h, today = todayKey()) {
  h = live(state, h);
  const start = habitStart(state, h), ys = yearStart(today), best = { day: 0, week: 0 }, end = isWeekly(h) ? 'week' : 'day';
  let run = 0, unit = null;
  const into = (u) => { if (unit !== u) { unit = u; run = 0; } };
  const up = (last) => { run++; if (last >= ys) best[unit] = Math.max(best[unit], run); };
  for (let k = start; k <= today; k = addDays(k, 1)) {
    const r = habitAt(h, k);
    if (isNoGoal(r)) { if (!habitVal(state, h, k)) run = 0; continue; }
    if (isWeekly(r)) {
      into('week');
      const ws = startOfWeek(k), s = k === ws || k === start ? weekScore(state, h, ws, today) : null;
      if (s?.met) up(addDays(ws, 6)); else if (s?.whole && addDays(ws, 6) < today && !weekPaused(h, ws)) run = 0;
      continue;
    }
    into('day');
    if (habitOff(h, k)) { run = 0; continue; }
    if (!isScheduled(r, k)) continue;
    if (habitDone(state, h, k)) up(k); else if (habitPaused(h, k)) continue; else if (k !== today || isHabitMissed(state, h, k)) run = 0;
  }
  const other = end === 'day' ? 'week' : 'day';
  return { current: isNoGoal(h) ? 0 : run, best: isNoGoal(h) ? best[end] : Math.max(best[end], run), unit: end, before: best[other] ? { best: best[other], unit: other } : null };
}
export const bestStreak = (s) => (!s.best && s.before ? { ...s.before, before: null } : { best: s.best, unit: s.unit, before: s.before });

/** Daily habits only; today counts once over. */
export function missedDaysRun(state, h, today = todayKey()) {
  if (h.archived || isNoGoal(h) || !isDailyHabit(h) || habitDone(state, h, today) || habitPaused(h, today)) return 0;
  const start = habitStart(state, h);
  let n = 0;
  for (let k = addDays(today, -1); k >= start && n < 3650; k = addDays(k, -1)) {
    const r = habitAt(h, k);
    if (habitDone(state, h, k) || habitOff(h, k) || isNoGoal(r) || !isDailyHabit(r) || habitPaused(h, k)) break;
    n++;
  }
  return n;
}

/** Whole weeks in a row, ending last week, an X-per-week goal was missed; meeting this week's goal clears it. */
export function missedWeeksRun(state, h, today = todayKey()) {
  if (h.archived || !isWeekly(h)) return 0;
  const thisWeek = habitWeekStart(state, today);
  if (weekStatus(state, h, thisWeek, today).met) return 0;
  let n = 0;
  for (let w = addDays(thisWeek, -7); n < 520; w = addDays(w, -7)) {
    const s = weekScore(state, h, w, today);
    if (!s?.counted || s.met) break;
    n++;
  }
  return n;
}

export function habitMissWarning(state, h, today = todayKey()) {
  if (h.schedule?.type === 'perWeek') {
    const n = missedWeeksRun(state, h, today);
    if (!n) return null;
    return n === 1 ? { level: 'warn', n, text: "Missed last week's goal" } : { level: 'urgent', n, text: `Missed goal ${n} weeks in a row` };
  }
  const n = missedDaysRun(state, h, today);
  if (!n || (n === 1 && habitStart(state, h) >= addDays(today, -1))) return null; // a habit made yesterday isn't "missed" yet
  return n === 1 ? { level: 'warn', n, text: 'Missed yesterday' } : { level: 'urgent', n, text: `Missed ${n} days` };
}
