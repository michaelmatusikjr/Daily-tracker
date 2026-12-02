// Stats tab logic (#103): the Overview tiles, the habit insights, the 12-week grids and "Sleep vs your day".
// Pure functions over the state; reuses the rules in logic.js (schedules, weekly habits, streaks).
import {
  activeHabits, isNoGoal, isWeekly, isScheduled, habitDone, habitStart, habitVal, streaks, totalCompletions, weekStatus,
  habitWeekStart, dayProgress, isDailyHabit,
} from './logic.js';
import { todayKey, addDays, dow, diffDays } from './dates.js';

/** Habits that have a goal (no-goal habits have nothing to complete, so they never count in rates). */
export const goalHabits = (st) => activeHabits(st).filter((hb) => !isNoGoal(hb));

/**
 * Done / total for one habit over the days from..to (never before it existed or past today).
 * Daily-style habits count each scheduled day (today only once it's done); a count habit counts only when fully complete.
 * A weekly habit counts once per week (a week counts once it has ended or its target is met).
 */
export function habitCounts(st, hb, from, to, today = todayKey()) {
  if (isNoGoal(hb)) return { done: 0, total: 0 };
  const start = habitStart(st, hb);
  const a = from > start ? from : start;
  const b = to < today ? to : today;
  if (a > b) return { done: 0, total: 0 };
  let done = 0, total = 0;
  if (isWeekly(hb)) {
    for (let w = habitWeekStart(st, a); w <= b; w = addDays(w, 7)) {
      const s = weekStatus(st, hb, w, today);
      if (!s.counted) continue;
      total++;
      if (s.met) done++;
    }
    return { done, total };
  }
  for (let k = a; k <= b; k = addDays(k, 1)) {
    if (!isScheduled(hb, k)) continue;
    const d = habitDone(st, hb, k);
    if (k === today && !d) continue; // today is still in progress
    total++;
    if (d) done++;
  }
  return { done, total };
}

const ratio = (c) => (c.total ? c.done / c.total : null);

/** Habit completion over the last `days` days across every goal habit: { done, total, pct } (pct null when nothing counted). */
export function habitOverview(st, days = 30, today = todayKey()) {
  let done = 0, total = 0;
  for (const hb of goalHabits(st)) {
    const c = habitCounts(st, hb, addDays(today, -(days - 1)), today, today);
    done += c.done; total += c.total;
  }
  return { done, total, pct: total ? done / total : null };
}

/** Distinct days with a workout in the last `days` days. */
export function workoutDaysIn(st, days = 30, today = todayKey()) {
  const from = addDays(today, -(days - 1));
  return new Set(st.workouts.filter((w) => w.date >= from && w.date <= today).map((w) => w.date)).size;
}

/** Days with a journal entry that holds a note. */
export const journalDays = (st) => Object.keys(st.journal).filter((k) => st.journal[k]?.note).sort();

/**
 * Journal tile: days journaled in the last 30 days, out of 30 (or out of the days since the first journal day when that is fewer).
 * null (tile hidden) when there is no entry in the last 30 days.
 */
export function journalOverview(st, today = todayKey()) {
  const all = journalDays(st);
  const from = addDays(today, -29);
  const n = all.filter((k) => k >= from && k <= today).length;
  if (!n) return null;
  const sinceFirst = diffDays(all[0] < from ? from : all[0], today) + 1;
  return { n, of: Math.min(30, sinceFirst) };
}

// ---------- 12-week grid ----------
/** 12 weeks (oldest first, ending with the current week) of day cells: { k, state } with state done | miss | off | future | before. */
export function habitGrid(st, hb, today = todayKey(), weeks = 12) {
  const start = habitStart(st, hb);
  const thisWeek = habitWeekStart(st, today);
  const out = [];
  for (let wi = weeks - 1; wi >= 0; wi--) {
    const ws = addDays(thisWeek, -7 * wi);
    const days = [];
    for (let i = 0; i < 7; i++) {
      const k = addDays(ws, i);
      let state;
      if (k > today) state = 'future';
      else if (k < start) state = 'before';
      else if (habitDone(st, hb, k)) state = 'done';
      else if (isWeekly(hb) || !isScheduled(hb, k) || k === today) state = 'off';
      else state = 'miss';
      days.push({ k, state });
    }
    out.push(days);
  }
  return out;
}

// ---------- Insights (the carousel) ----------
const WEEKDAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
const pct = (x) => Math.round(x * 100) + '%';
const unitWord = (s) => (s.unit === 'week' ? 'week' : 'day');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/**
 * The approved habit insights (streak at risk, near a record, milestones, best/worst day, most consistent, slipping, most improved,
 * perfect days, habit pairs, weekly-goal pace) as [{ id, icon, title, text }], most useful first. Only those with enough data.
 */
export function habitInsights(st, today = todayKey()) {
  const out = [];
  const habits = goalHabits(st);
  if (!habits.length) return out;
  const add = (id, icon, title, text) => out.push({ id, icon, title, text });
  const from30 = addDays(today, -29), prevFrom = addDays(today, -59), prevTo = addDays(today, -30);
  const rows = habits.map((hb) => ({ hb, c30: habitCounts(st, hb, from30, today, today), prev: habitCounts(st, hb, prevFrom, prevTo, today), sk: streaks(st, hb, today) }));

  // Streak at risk: a streak of 3+ and not done yet today.
  for (const r of rows) {
    if (r.sk.current >= 3 && !isWeekly(r.hb) && isDailyHabit(r.hb) && isScheduled(r.hb, today) && !habitDone(st, r.hb, today)) {
      add('risk', '⚠️', 'Streak at risk', `${r.hb.name}: your ${r.sk.current}-day streak ends tonight unless you do it today.`);
      break;
    }
  }
  // Near a record: 1–2 away from beating the best streak.
  for (const r of rows) {
    const gap = r.sk.best - r.sk.current;
    if (r.sk.current >= 3 && gap >= 1 && gap <= 2) {
      add('record', '🏅', 'Near a record', `${r.hb.name}: ${plural(gap, unitWord(r.sk))} more beats your best streak of ${r.sk.best}.`);
      break;
    }
  }
  // Milestones: a round number of check-ins or a streak reached right now.
  for (const r of rows) {
    const tot = totalCompletions(st, r.hb);
    if ([10, 25, 50, 100, 250, 500, 1000].includes(tot) && habitVal(st, r.hb, today) >= 1) { add('milestone', '🎉', 'Milestone', `${r.hb.name}: ${tot} check-ins in total.`); break; }
    if ([7, 14, 30, 60, 100, 200, 365].includes(r.sk.current)) { add('milestone', '🎉', 'Milestone', `${r.hb.name}: a ${r.sk.current}-${unitWord(r.sk)} streak.`); break; }
  }
  // Best and worst weekday over the last 30 days (daily-style habits, days before today).
  const per = Array.from({ length: 7 }, () => ({ done: 0, total: 0, days: 0 }));
  for (let k = from30; k < today; k = addDays(k, 1)) {
    const p = dayProgress(st, k).habits;
    if (!p.total) continue;
    const w = per[dow(k)];
    w.done += p.done; w.total += p.total; w.days++;
  }
  const wd = per.map((w, i) => ({ i, days: w.days, r: w.total ? w.done / w.total : null })).filter((w) => w.r !== null && w.days >= 2);
  if (wd.length >= 3) {
    const best = wd.reduce((a, b) => (b.r > a.r ? b : a));
    const worst = wd.reduce((a, b) => (b.r < a.r ? b : a));
    if (best.r - worst.r >= 0.1) {
      add('best-day', '☀️', 'Best day', `${WEEKDAYS[best.i]} are your best day: ${pct(best.r)} of habits done.`);
      add('worst-day', '🌧️', 'Toughest day', `${WEEKDAYS[worst.i]} are your toughest: ${pct(worst.r)} of habits done.`);
    }
  }
  // Most consistent habit (30 days).
  const enough = (r, c) => c.total >= (isWeekly(r.hb) ? 2 : 7);
  const solid = rows.filter((r) => enough(r, r.c30));
  if (solid.length) {
    const top = solid.reduce((a, b) => (ratio(b.c30) > ratio(a.c30) ? b : a));
    if (ratio(top.c30) >= 0.5) add('consistent', '🎯', 'Most consistent', `${top.hb.name} leads the last 30 days at ${pct(ratio(top.c30))}.`);
  }
  // Slipping / most improved vs the 30 days before.
  const moves = rows.filter((r) => enough(r, r.c30) && enough(r, r.prev)).map((r) => ({ r, d: ratio(r.c30) - ratio(r.prev) }));
  const slip = moves.filter((m) => m.d <= -0.2).sort((a, b) => a.d - b.d)[0];
  if (slip) add('slipping', '📉', 'Slipping', `${slip.r.hb.name} is down to ${pct(ratio(slip.r.c30))} from ${pct(ratio(slip.r.prev))} the 30 days before.`);
  const up = moves.filter((m) => m.d >= 0.2).sort((a, b) => b.d - a.d)[0];
  if (up) add('improved', '📈', 'Most improved', `${up.r.hb.name} is up to ${pct(ratio(up.r.c30))} from ${pct(ratio(up.r.prev))} the 30 days before.`);
  // Perfect days: every habit due that day was done.
  let perfect = 0;
  for (let k = from30; k < today; k = addDays(k, 1)) { const p = dayProgress(st, k).habits; if (p.total && p.done === p.total) perfect++; }
  if (perfect >= 1) add('perfect', '✨', 'Perfect days', `${plural(perfect, 'day')} in the last 30 with every habit done.`);
  // Habit pairs: two daily habits that are done together on most days.
  const daily = rows.filter((r) => !isWeekly(r.hb) && r.c30.done >= 8);
  let pair = null;
  for (let i = 0; i < daily.length; i++) for (let j = i + 1; j < daily.length; j++) {
    let both = 0;
    for (let k = from30; k <= today; k = addDays(k, 1)) if (habitDone(st, daily[i].hb, k) && habitDone(st, daily[j].hb, k)) both++;
    const share = both / Math.min(daily[i].c30.done, daily[j].c30.done);
    if (share >= 0.8 && (!pair || share > pair.share)) pair = { a: daily[i].hb, b: daily[j].hb, both, share };
  }
  if (pair) add('pair', '🤝', 'Habit pair', `${pair.a.name} and ${pair.b.name} go together: ${pair.both} days in the last 30 you did both.`);
  // Weekly-goal pace: a weekly habit not met yet this week.
  for (const r of rows) {
    if (!isWeekly(r.hb)) continue;
    const s = weekStatus(st, r.hb, habitWeekStart(st, today), today);
    if (s.met) continue;
    const left = 7 - diffDays(habitWeekStart(st, today), today);
    if (left > 0) { add('pace', '🗓️', 'Weekly goal', `${r.hb.name}: ${s.done} of ${s.target} this week, ${plural(left, 'day')} left${s.left > left ? ' (not enough days left to reach it)' : ''}.`); break; }
  }
  return out;
}

// ---------- Sleep vs your day ----------
/** Habit completion on days after a 4★+ night vs other rated nights (days before today with habits due). */
export function sleepVsDay(st, today = todayKey()) {
  const good = [], other = [];
  for (const k of Object.keys(st.sleep || {})) {
    const r = st.sleep[k]?.rating;
    if (!r || k >= today) continue;
    const p = dayProgress(st, k).habits;
    if (!p.total) continue;
    (r >= 4 ? good : other).push(p.pct);
  }
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  if (good.length < 3 || other.length < 3) return { enough: false, good: good.length, other: other.length };
  const g = avg(good), o = avg(other);
  return { enough: true, good: g, other: o, diff: Math.round((g - o) * 100) };
}
