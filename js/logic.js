// Pure domain logic: recurrence, completion, streaks, stats.
import { addDays, diffDays, dow, daysInMonth, startOfWeek, todayKey, timeToMin, fmtSpan, fmtTime } from './dates.js';

// ---------- Tasks ----------
export const isRecurring = (t) => (t.recur?.type || 'none') !== 'none';

export function occursOn(t, k) {
  if (k < t.date) return false;
  // Moved to the family (archived, with the day it was): its past stays in the history, it no longer shows from that day on.
  if (t.archived && (!t.archivedOn || k >= t.archivedOn)) return false;
  // A one-off finished late (#73, #154) lives only on the day it was finished: it no longer shows (as not done) on its due day or any earlier one.
  if (t.done && t.doneOn && !isRecurring(t)) return k === t.doneOn;
  if (t.clearedBefore && k < t.clearedBefore) return false; // history cleared (Settings › Storage): those days no longer exist
  if (t.exceptions?.includes(k)) return false;
  const r = t.recur || { type: 'none' };
  switch (r.type) {
    case 'daily': return true;
    case 'weekdays': { const d = dow(k); return d > 0 && d < 6; }
    case 'weekly': {
      const days = r.days?.length ? r.days : [dow(t.date)];
      return days.includes(dow(k));
    }
    case 'monthly': {
      const startDay = Number(t.date.slice(8, 10));
      const [y, m, d] = k.split('-').map(Number);
      return d === Math.min(startDay, daysInMonth(y, m - 1));
    }
    case 'interval': {
      const n = Math.max(1, r.interval || 1);
      return diffDays(t.date, k) % n === 0;
    }
    default: return k === t.date;
  }
}

export const isTaskDone = (t, k) => (isRecurring(t) ? !!t.doneDates?.[k] : !!t.done && (!t.doneOn || k === t.doneOn));
/** The due date a task was finished late from, when `t` counts as completed on day k instead (#73); else null. */
export const lateFrom = (t, k) => {
  if (t.lateOf && k === t.date) return t.lateOf.date; // a repeating task's occurrence finished late: this done copy is today's record
  return !isRecurring(t) && t.done && t.doneOn && k === t.doneOn ? t.date : null;
};
/** Marked "missed" for day k (and not done: done always wins). Only hides it from Today's lists. */
export const isTaskMissed = (t, k) => !!t.missedDates?.[k] && !isTaskDone(t, k);

// ---------- Rotation ("Take turns", #171 item 9) ----------
const ROT_MAX_SCAN = 5000;
/**
 * The number of occurrences of task `t` on the days `from` (inclusive) up to `k` (exclusive): the Nth occurrence's turn is N mod people.
 * Counts only days the task occurs on (a skipped day, `exceptions`, isn't an occurrence); a missed turn is still counted, so it never
 * shifts the order. -1 when k is before `from`. Scans at most ROT_MAX_SCAN days back from k.
 */
export function occurrenceIndex(t, from, k) {
  const start = from > t.date ? from : t.date;
  if (k < start) return -1;
  const type = t.recur?.type || 'none';
  if (type === 'none') return 0;
  let n = 0;
  const lo = diffDays(start, k) > ROT_MAX_SCAN ? addDays(k, -ROT_MAX_SCAN) : start;
  for (let d = lo; d < k; d = addDays(d, 1)) if (occursOn(t, d)) n++;
  return n;
}
/**
 * Whose turn the occurrence on day `k` is: an account id from `who` (the turn order), or null (before the rotation started).
 * `rot` = { from: 'YYYY-MM-DD' (the start of the rotation: the task's start or the day it was last edited), swaps: { [date]: aid } }.
 * An owner's per-day "Give this day to…" (`swaps`) wins when that person is in `who`.
 */
export function rotationTurn(t, who, rot, k) {
  if (!Array.isArray(who) || !who.length) return null;
  const sw = rot?.swaps?.[k];
  if (sw && who.includes(sw)) return sw;
  const i = occurrenceIndex(t, rot?.from || t.date, k);
  return i < 0 ? null : who[i % who.length];
}

/** Window (days after today) for Today's "Future tasks"; later ones sit behind an expander. */
export const FUTURE_DAYS = 14;

/**
 * Tasks that can be done ahead of time: scheduled after `today`, not "Must be done on this day"
 * (fixedDay), not done or missed. One-offs list on their date; repeating tasks only their next
 * occurrence after today. Returns { soon, later } of { t, date }, sorted by date, time, order;
 * `soon` is tomorrow..today+FUTURE_DAYS.
 */
export function futureTasks(state, today = todayKey()) {
  const out = [];
  for (const t of state.tasks) {
    if (t.fixedDay || t.archived) continue;
    let date = null;
    if (!isRecurring(t)) {
      if (t.date > today) date = t.date;
    } else {
      for (let i = 1; i <= 800; i++) { const k = addDays(today, i); if (occursOn(t, k) && !isTaskDone(t, k) && !t.missedDates?.[k]) { date = k; break; } }
    }
    if (!date || isTaskDone(t, date) || t.missedDates?.[date]) continue;
    out.push({ t, date });
  }
  out.sort((a, b) => a.date.localeCompare(b.date) || (a.t.time || '99').localeCompare(b.t.time || '99') || (a.t.order || 0) - (b.t.order || 0));
  const edge = addDays(today, FUTURE_DAYS);
  return { soon: out.filter((x) => x.date <= edge), later: out.filter((x) => x.date > edge) };
}

/**
 * Tasks on day k. A repeating task's occurrence that was finished late (#73) is hidden on its own day (#154): a done
 * copy with `lateOf` = { id, date: k } carries the completion on the day it was finished instead.
 */
export function tasksOn(state, k) {
  const late = new Set();
  for (const y of state.tasks) if (y.lateOf && y.done && !y.archived && y.lateOf.date === k) late.add(y.lateOf.id);
  return state.tasks.filter((t) => occursOn(t, k) && !(late.size && isRecurring(t) && late.has(t.id)));
}

export function splitTasks(tasks) {
  const timed = tasks.filter((t) => t.time).sort((a, b) => a.time.localeCompare(b.time) || a.order - b.order);
  const anytime = tasks.filter((t) => !t.time).sort((a, b) => a.order - b.order);
  return { timed, anytime };
}

/**
 * Today's Anytime list holds tasks and habits together. Items the user has dragged there carry a
 * `todayOrder` (separate from `order`, which the Habits tab and old task ordering keep using);
 * items without one follow after them: tasks by `order`, then habits by `order`.
 * `items` are { kind: 'task'|'habit', item }.
 */
export function sortAnytime(items) {
  const rank = (x) => (Number.isFinite(x.item.todayOrder) ? 0 : x.kind === 'task' ? 1 : 2);
  return [...items].sort((a, b) => rank(a) - rank(b)
    || (rank(a) === 0 ? a.item.todayOrder - b.item.todayOrder : 0)
    || (a.item.order || 0) - (b.item.order || 0));
}

/** "30 minutes left to floss" (first letter lowercased unless the name starts like an acronym). */
export function warnTitle(hb, left) {
  const n = hb.name;
  const lower = n.length > 1 && n[1] === n[1].toUpperCase() && n[1] !== n[1].toLowerCase() ? n : n.charAt(0).toLowerCase() + n.slice(1);
  return `${fmtSpan(left)} left to ${lower}`;
}

/** Short span for notification titles: "15 min", "1 hr", "1 hr 30 min", "2 days". */
export function shortSpan(min) {
  if (min >= 1440 && min % 1440 === 0) { const d = min / 1440; return `${d} day${d === 1 ? '' : 's'}`; }
  const h = Math.floor(min / 60), m = min % 60;
  return [h ? `${h} hr` : '', m || !h ? `${m} min` : ''].filter(Boolean).join(' ');
}

/** Clock text with minutes always shown in 12-hour mode: "6:00 PM" (24-hour: "18:00"). */
export function clockText(time, fmt) {
  if (!time) return '';
  if (fmt === '24') return fmtTime(time, fmt);
  const [h, m] = time.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/**
 * Notification wording (shared by local reminders and the push rules).
 * Title = [profile · ]timing; body = name + detail. Single-profile setups leave the profile off.
 *   task at its time      "Now"            body "Dentist – 6:00 PM"
 *   task with a lead      "in 15 min"      body "Dentist – 6:00 PM"
 *   anytime task          "Today"          body "Dentist – due today"
 *   habit running out     "30 min left"    body "Read Bible – complete by 12:00 PM"
 */
export function reminderText({ kind, name, profile = '', lead = 0, left = 0, time = '', fmt }) {
  const pre = profile ? `${profile} · ` : '';
  const at = clockText(time, fmt);
  if (kind === 'habit') return { title: `${pre}${shortSpan(left)} left`, body: `${name} – complete by ${at}` };
  if (kind === 'anytime') return { title: `${pre}Today`, body: `${name} – due today` };
  return { title: `${pre}${lead ? `in ${shortSpan(lead)}` : 'Now'}`, body: `${name} – ${at}` };
}

/**
 * The daily sleep / journal reminders (#53) a profile has on: [{ id: 'sr' | 'jr', time, title, body, done(state, k) }].
 * A reminder is skipped on days its entry already exists. The sleep one only exists while sleep tracking is on.
 */
export function dailyReminders(state, profile = '') {
  const sl = state.settings?.sleep;
  const pre = profile ? `${profile} · ` : '';
  const out = [];
  if (sl?.on && sl.sleepReminder?.on) out.push({ id: 'sr', time: sl.sleepReminder.time, title: `${pre}How did you sleep?`, body: 'Record last night’s sleep.', done: (s, k) => !!s.sleep?.[k] });
  if (sl?.journalReminder?.on) out.push({ id: 'jr', time: sl.journalReminder.time, title: `${pre}Journal`, body: 'Write a few words about your day.', done: (s, k) => !!s.journal?.[k]?.note });
  return out;
}

/** Reminder fields a NEW task gets from the profile's defaults (settings.taskDefaults). */
export function taskDefaultReminder(state, time) {
  const td = state.settings?.taskDefaults;
  if (!td?.on) return { reminder: null, reminderAt: null };
  return time ? { reminder: 0, reminderAt: null } : { reminder: null, reminderAt: td.anytimeReminderTime || '06:00' };
}

/** Minutes before the target to warn about a habit (0 = no warning): its own setting, else the profile default. */
export function habitWarnMinutes(state, h) {
  if (!h.target || isNoGoal(h)) return 0;
  const w = Number.isInteger(h.warn) ? h.warn : (state.settings?.habitWarnDefault ?? 30);
  return w > 0 ? w : 0;
}
/** When the warning fires, as minutes after midnight; null when none or it would fall before 00:00. */
export function habitWarnAt(state, h) {
  const w = habitWarnMinutes(state, h);
  if (!w) return null;
  const at = timeToMin(h.target) - w;
  return at >= 0 ? at : null;
}

/**
 * Count habits with a "complete by" time can have one time per instance (`targets`, length = goal target,
 * ascending; `target` is then the first of them). Absent = one "complete all by" time (`target`).
 */
export const habitEach = (h) => !!(h.target && h.goal?.type === 'count' && habitTarget(h) > 1 && Array.isArray(h.targets) && h.targets.length === habitTarget(h));

/**
 * The "complete by" time a habit row shows: for per-instance times, the earliest instance that is still
 * active. Instance i (1-based) is active until the count reaches i or its time passes. `now` = minutes
 * after midnight (null = nothing has passed yet, e.g. a future day; 1440 = a past day: all passed).
 * When every open instance's time has passed (or all are done) the last time shows.
 */
export function habitShownTime(h, count, now = null) {
  if (!h.target) return null;
  if (!habitEach(h)) return h.target;
  const ts = h.targets;
  for (let i = Math.max(0, count); i < ts.length; i++) if (now === null || timeToMin(ts[i]) >= now) return ts[i];
  return ts[ts.length - 1];
}

/**
 * Warnings for a habit: [{ time, need, idx, left, at }]. A warning fires `left` minutes before `time`
 * (`at` = minutes after midnight) only while the day's count is below `need`. One for a habit with a single
 * time (need = its goal target, idx null); with per-instance times one per instance (need = i, idx = i), where
 * instances sharing a time are merged into the one with the largest need. Warnings before 00:00 are dropped.
 */
export function habitWarns(state, h) {
  const w = habitWarnMinutes(state, h);
  if (!w) return [];
  let items;
  if (habitEach(h)) {
    const byTime = new Map();
    h.targets.forEach((t, i) => byTime.set(t, { time: t, need: i + 1, idx: i + 1 }));
    items = [...byTime.values()];
  } else items = [{ time: h.target, need: habitTarget(h), idx: null }];
  return items.map((x) => ({ ...x, left: w, at: timeToMin(x.time) - w })).filter((x) => x.at >= 0);
}

export function overdueTasks(state, today = todayKey()) {
  return state.tasks
    .filter((t) => !t.archived && !isRecurring(t) && !t.done && t.date < today && !t.missedDates?.[t.date])
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function recurrenceLabel(t, dayNames) {
  const r = t.recur || {};
  switch (r.type) {
    case 'daily': return 'Every day';
    case 'weekdays': return 'Weekdays';
    case 'weekly': {
      const days = r.days?.length ? r.days : [dow(t.date)];
      return 'Weekly · ' + [...days].sort().map((d) => dayNames[d]).join(', ');
    }
    case 'monthly': return `Monthly on day ${Number(t.date.slice(8))}`;
    case 'interval': return `Every ${r.interval} days`;
    default: return '';
  }
}

export function taskEndTime(t) {
  if (!t.time) return null;
  return timeToMin(t.time) + (t.duration || 0);
}

// ---------- Habits ----------
export const activeHabits = (state) => state.habits.filter((h) => !h.archived).sort((a, b) => a.order - b.order);

export const habitTarget = (h) => (h.goal?.type === 'count' && !h.bible ? Math.max(1, h.goal.target || 1) : 1);
export const habitVal = (state, h, k) => state.logs[h.id]?.[k] || 0;
/** A "no goal" habit (#47) only records when something happens: no target, streak, "missed" or completion. */
export const isNoGoal = (h) => h?.goal?.type === 'none' && !h.bible; // a plan habit is always check-off
export const habitDone = (state, h, k) => !isNoGoal(h) && habitVal(state, h, k) >= habitTarget(h);
export const isHabitMissed = (state, h, k) => !isNoGoal(h) && !!h.missed?.[k] && !habitDone(state, h, k);

/** Most recent day (up to `today`) a no-goal habit was logged, with its count: { date, count } or null. */
export function lastLogged(state, h, today = todayKey()) {
  const logs = state.logs[h.id] || {};
  let best = null;
  for (const k in logs) if (logs[k] > 0 && k <= today && (!best || k > best)) best = k;
  return best ? { date: best, count: logs[best] } : null;
}

/** A no-goal habit's numbers (#90): days logged, total logged, and the current/longest run of consecutive logged days (today still in progress never breaks the current run). */
export function noGoalStats(state, h, today = todayKey()) {
  const logs = state.logs[h.id] || {};
  const days = Object.keys(logs).filter((k) => logs[k] > 0 && k <= today).sort();
  let total = 0, best = 0, run = 0, prev = null;
  for (const k of days) {
    total += logs[k];
    run = prev && addDays(prev, 1) === k ? run + 1 : 1;
    if (run > best) best = run;
    prev = k;
  }
  // The run counts as current when it ends today or yesterday.
  const current = prev && (prev === today || addDays(prev, 1) === today) ? run : 0;
  return { days: days.length, total, current, best };
}

/** A habit scheduled every single day (the "Every day" schedule, or all seven weekdays picked). */
export const isDailyHabit = (h) => !h.schedule || h.schedule.type === 'daily' || (h.schedule.type === 'days' && new Set(h.schedule.days || []).size === 7);

/**
 * How many days in a row, ending yesterday, a daily habit was not done (days marked "missed" count as
 * not done). Today doesn't count until it's over, and done today clears it. Days before the habit
 * existed aren't counted. Archived and non-daily habits give 0.
 */
export function missedDaysRun(state, h, today = todayKey()) {
  if (h.archived || isNoGoal(h) || !isDailyHabit(h) || habitDone(state, h, today)) return 0;
  const start = habitStart(state, h);
  let n = 0;
  for (let k = addDays(today, -1); k >= start && n < 3650; k = addDays(k, -1)) {
    if (habitDone(state, h, k)) break;
    n++;
  }
  return n;
}

/**
 * How many whole weeks in a row, ending with last week, an X-per-week habit's goal was missed (#153).
 * Meeting this week's goal clears it; weeks that began before the habit existed aren't counted.
 * Archived, no-goal and non-weekly habits give 0.
 */
export function missedWeeksRun(state, h, today = todayKey()) {
  if (h.archived || h.schedule?.type !== 'perWeek' || isNoGoal(h)) return 0;
  const thisWeek = habitWeekStart(state, today);
  const times = Math.max(1, h.schedule.times || 1);
  if (weekCount(state, h, thisWeek) >= times) return 0;
  const start = habitStart(state, h);
  let n = 0;
  for (let w = addDays(thisWeek, -7); w >= start && n < 520; w = addDays(w, -7)) {
    if (weekCount(state, h, w) >= times) break;
    n++;
  }
  return n;
}

/** The warning Today shows on a habit (#152/#153): { level: 'warn' (amber, 1 missed) | 'urgent' (red, 2+), text } or null. */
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

/** Is the habit expected on that weekday (for day-based schedules)? perWeek: any day counts. */
export function isScheduled(h, k) {
  if (h.schedule?.type === 'days') return (h.schedule.days || []).includes(dow(k));
  return true;
}

/** Habit weeks follow the user's "week starts on" setting. */
export const habitWeekStart = (state, k) => startOfWeek(k, state.settings?.weekStart ?? 1);

export function weekCount(state, h, k) {
  const ws = habitWeekStart(state, k);
  let c = 0;
  for (let i = 0; i < 7; i++) if (habitDone(state, h, addDays(ws, i))) c++;
  return c;
}

/** First day the habit "exists": creation date or earliest log, whichever is earlier. */
export function habitStart(state, h) {
  let s = h.createdAt || todayKey();
  const logs = state.logs[h.id];
  if (logs) for (const k in logs) if (logs[k] > 0 && k < s) s = k;
  return s;
}

/** Should this habit appear as something to do on day k? */
export function isDueOn(state, h, k) {
  if (h.schedule?.type === 'perWeek') {
    return habitDone(state, h, k) || weekCount(state, h, k) < (h.schedule.times || 1);
  }
  return isScheduled(h, k);
}

/**
 * Streaks respect schedules: days the habit isn't scheduled never break a streak,
 * and today (still in progress) never breaks it either. perWeek habits count
 * consecutive weeks (per the week-start setting) where the weekly target was met.
 */
export function streaks(state, h, today = todayKey()) {
  if (isNoGoal(h)) return { current: 0, best: 0, unit: 'day' };
  const start = habitStart(state, h);
  if (start > today) return { current: 0, best: 0, unit: h.schedule?.type === 'perWeek' ? 'week' : 'day' };
  if (h.schedule?.type === 'perWeek') {
    const times = h.schedule.times || 1;
    const thisWeek = habitWeekStart(state, today);
    let run = 0, best = 0;
    for (let w = habitWeekStart(state, start); w <= thisWeek; w = addDays(w, 7)) {
      const met = weekCount(state, h, w) >= times;
      if (met) { run++; best = Math.max(best, run); }
      else if (w !== thisWeek) run = 0;
    }
    return { current: run, best, unit: 'week' };
  }
  let run = 0, best = 0;
  for (let k = start; k <= today; k = addDays(k, 1)) {
    if (!isScheduled(h, k)) continue;
    if (habitDone(state, h, k)) { run++; if (run > best) best = run; }
    else if (k !== today) run = 0;
  }
  return { current: run, best, unit: 'day' };
}

// ---------- Weekly (X per week) habits: judged by their own weekly target ----------
export const isWeekly = (h) => h?.schedule?.type === 'perWeek' && !isNoGoal(h); // a no-goal habit keeps its old schedule but ignores it

/**
 * One week of an X-per-week habit (ws = week start, per the week-start setting).
 * done is capped at the target (extra sessions add nothing). A week is "counted" once it has
 * ended, or as soon as its target is met; the current, unmet week isn't held against you.
 */
export function weekStatus(state, h, ws, today = todayKey()) {
  const target = Math.max(1, h.schedule?.times || 1);
  const count = weekCount(state, h, ws);
  const met = count >= target;
  return { ws, target, done: Math.min(count, target), left: Math.max(0, target - count), met, counted: met || addDays(ws, 6) < today };
}

/** Weeks hit / weeks counted for an X-per-week habit, over weeks overlapping [from, today]. */
export function weeklyRate(state, h, days = null, today = todayKey()) {
  const start = habitStart(state, h);
  if (start > today) return { hit: 0, counted: 0, rate: null };
  const from = days ? (addDays(today, -(days - 1)) > start ? addDays(today, -(days - 1)) : start) : start;
  let hit = 0, counted = 0;
  for (let w = habitWeekStart(state, from); w <= today; w = addDays(w, 7)) {
    const s = weekStatus(state, h, w, today);
    if (!s.counted) continue;
    counted++;
    if (s.met) hit++;
  }
  return { hit, counted, rate: counted ? hit / counted : null };
}

/** Completion rate over the last `days` days (or all time when null). Returns 0..1 or null. */
export function completionRate(state, h, days = null, today = todayKey()) {
  if (isNoGoal(h)) return null;
  const start = habitStart(state, h);
  if (start > today) return null;
  const from = days ? (addDays(today, -(days - 1)) > start ? addDays(today, -(days - 1)) : start) : start;
  // Weekly habits: weeks hit / weeks counted (see weekStatus), never per day.
  if (isWeekly(h)) return weeklyRate(state, h, days, today).rate;
  let sched = 0, done = 0;
  for (let k = from; k <= today; k = addDays(k, 1)) {
    if (!isScheduled(h, k)) continue;
    const d = habitDone(state, h, k);
    if (k === today && !d) continue; // today still in progress
    sched++;
    if (d) done++;
  }
  return sched ? done / sched : null;
}

export function totalCompletions(state, h) {
  if (isNoGoal(h)) return 0;
  const logs = state.logs[h.id] || {};
  let n = 0;
  for (const k in logs) if (logs[k] >= habitTarget(h)) n++;
  return n;
}

export function scheduleLabel(h, dayNames) {
  if (isNoGoal(h)) return 'No goal';
  const s = h.schedule || {};
  if (s.type === 'days') {
    const d = [...(s.days || [])].sort();
    if (d.length === 7) return 'Every day';
    if (d.join() === '1,2,3,4,5') return 'Weekdays';
    if (d.join() === '0,6') return 'Weekends';
    return d.map((i) => dayNames[i]).join(' ');
  }
  if (s.type === 'perWeek') return `${s.times}× per week`;
  return 'Every day';
}

// ---------- Day-level aggregates ----------
export function dayProgress(state, k) {
  const tasks = tasksOn(state, k);
  const tDone = tasks.filter((t) => isTaskDone(t, k)).length;
  // Weekly (X per week) habits are judged by their weekly target, never per day, and no-goal habits have nothing to complete: not in the day's numbers.
  const habits = activeHabits(state).filter((h) => !isWeekly(h) && !isNoGoal(h) && habitStart(state, h) <= k && isDueOn(state, h, k));
  const hDone = habits.filter((h) => habitDone(state, h, k)).length;
  const total = tasks.length + habits.length;
  const done = tDone + hDone;
  return {
    total, done, pct: total ? done / total : 0,
    tasks: { total: tasks.length, done: tDone },
    habits: { total: habits.length, done: hDone, pct: habits.length ? hDone / habits.length : 0 },
  };
}

