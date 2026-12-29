// Stats tab logic (#103): pure functions over the state, reusing logic.js.
import {
  activeHabits, habitOn, habitsSince, isNoGoal, isWeekly, isScheduled, habitDone, isHabitMissed, habitStart, habitVal, streaks, totalCompletions, weekStatus,
  habitWeekStart, dayProgress, dayCounts, isDailyHabit, dayOver,
} from './logic.js';
import { todayKey, addDays, dow, diffDays, nowMin } from './dates.js';

/** No-goal habits never count in rates. `from`: archived ones that still counted then, too. */
export const goalHabits = (st, from = null) => (from ? habitsSince(st, from) : activeHabits(st)).filter((hb) => !isNoGoal(hb));

/** Never before the habit existed or past today; today counts only once done, late or marked missed; a weekly habit counts once per week. */
export function habitCounts(st, hb, from, to, today = todayKey(), now = nowMin()) {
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
    if (!dayCounts(st, hb, k) || (hb.off && !habitOn(hb, k))) continue;
    const d = habitDone(st, hb, k);
    if (k === today && !d && !dayOver(st, hb, today, now)) continue; // still in progress
    total++;
    if (d) done++;
  }
  return { done, total };
}

const ratio = (c) => (c.total ? c.done / c.total : null);

// ---------- Insights (the carousel) ----------
const WEEKDAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
const pct = (x) => Math.round(x * 100) + '%';
const unitWord = (s) => (s.unit === 'week' ? 'week' : 'day');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** Insights as [{ id, icon, title, text, hb }] (hb: the habit it is about, if it is one), most useful first. */
export function habitInsights(st, today = todayKey(), now = nowMin()) {
  const out = [];
  const habits = goalHabits(st);
  if (!habits.length) return out;
  const add = (id, icon, title, text, hb = null) => out.push({ id, icon, title, text, hb: hb && hb.id });
  const from30 = addDays(today, -29), prevFrom = addDays(today, -59), prevTo = addDays(today, -30);
  const rows = habits.map((hb) => ({ hb, c30: habitCounts(st, hb, from30, today, today, now), prev: habitCounts(st, hb, prevFrom, prevTo, today), sk: streaks(st, hb, today) }));

  for (const r of rows) {
    if (r.sk.current >= 3 && !isWeekly(r.hb) && isDailyHabit(r.hb) && isScheduled(r.hb, today) && !habitDone(st, r.hb, today) && !isHabitMissed(st, r.hb, today)) {
      add('risk', '⚠️', 'Streak at risk', `${r.hb.name}: your ${r.sk.current}-day streak ends tonight unless you do it today.`, r.hb);
      break;
    }
  }
  for (const r of rows) {
    const gap = r.sk.best - r.sk.current;
    if (r.sk.current >= 3 && gap >= 1 && gap <= 2) {
      add('record', '🏅', 'Near a record', `${r.hb.name}: ${plural(gap, unitWord(r.sk))} more beats your best streak this year, ${r.sk.best}.`, r.hb);
      break;
    }
  }
  for (const r of rows) {
    const tot = totalCompletions(st, r.hb, today.slice(0, 4) + '-01-01');
    if ([10, 25, 50, 100, 250, 500, 1000].includes(tot) && habitVal(st, r.hb, today) >= 1) { add('milestone', '🎉', 'Milestone', `${r.hb.name}: ${tot} check-ins this year.`, r.hb); break; }
    if ([7, 14, 30, 60, 100, 200, 365].includes(r.sk.current)) { add('milestone', '🎉', 'Milestone', `${r.hb.name}: a ${r.sk.current}-${unitWord(r.sk)} streak.`, r.hb); break; }
  }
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
  const enough = (r, c) => c.total >= (isWeekly(r.hb) ? 2 : 7);
  const solid = rows.filter((r) => enough(r, r.c30));
  if (solid.length) {
    const top = solid.reduce((a, b) => (ratio(b.c30) > ratio(a.c30) ? b : a));
    if (ratio(top.c30) >= 0.5) add('consistent', '🎯', 'Most consistent', `${top.hb.name} leads the last 30 days at ${pct(ratio(top.c30))}.`, top.hb);
  }
  const moves = rows.filter((r) => enough(r, r.c30) && enough(r, r.prev)).map((r) => ({ r, d: ratio(r.c30) - ratio(r.prev) }));
  const slip = moves.filter((m) => m.d <= -0.2).sort((a, b) => a.d - b.d)[0];
  if (slip) add('slipping', '📉', 'Slipping', `${slip.r.hb.name} is down to ${pct(ratio(slip.r.c30))} from ${pct(ratio(slip.r.prev))} the 30 days before.`, slip.r.hb);
  const up = moves.filter((m) => m.d >= 0.2).sort((a, b) => b.d - a.d)[0];
  if (up) add('improved', '📈', 'Most improved', `${up.r.hb.name} is up to ${pct(ratio(up.r.c30))} from ${pct(ratio(up.r.prev))} the 30 days before.`, up.r.hb);
  let perfect = 0;
  for (let k = from30; k < today; k = addDays(k, 1)) { const p = dayProgress(st, k).habits; if (p.total && p.done === p.total) perfect++; }
  if (perfect >= 1) add('perfect', '✨', 'Perfect days', `${plural(perfect, 'day')} in the last 30 with every habit done.`);
  const daily = rows.filter((r) => !isWeekly(r.hb) && r.c30.done >= 8);
  let pair = null;
  for (let i = 0; i < daily.length; i++) for (let j = i + 1; j < daily.length; j++) {
    let both = 0;
    for (let k = from30; k <= today; k = addDays(k, 1)) if (habitDone(st, daily[i].hb, k) && habitDone(st, daily[j].hb, k)) both++;
    const share = both / Math.min(daily[i].c30.done, daily[j].c30.done);
    if (share >= 0.8 && (!pair || share > pair.share)) pair = { a: daily[i].hb, b: daily[j].hb, both, share };
  }
  if (pair) add('pair', '🤝', 'Habit pair', `${pair.a.name} and ${pair.b.name} go together: ${pair.both} days in the last 30 you did both.`);
  for (const r of rows) {
    if (!isWeekly(r.hb)) continue;
    const s = weekStatus(st, r.hb, habitWeekStart(st, today), today);
    if (s.met) continue;
    const left = 7 - diffDays(habitWeekStart(st, today), today);
    if (left > 0) { add('pace', '🗓️', 'Weekly goal', `${r.hb.name}: ${s.done} of ${s.target} this week, ${plural(left, 'day')} left${s.left > left ? ' (not enough days left to reach it)' : ''}.`, r.hb); break; }
  }
  return out;
}

// ---------- Sleep vs your day ----------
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
