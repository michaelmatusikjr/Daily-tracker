// Pure domain logic: recurrence, completion, streaks, stats.
import { addDays, diffDays, dow, daysInMonth, startOfWeek, weekStartDay, todayKey, timeToMin, nowMin, fmtSpan, fmtTime, fmtDateShort } from './dates.js';
import { habitAt, habitOff, habitOn, weekOff } from './habitRules.js';
export { habitAt, habitOn } from './habitRules.js';

// ---------- Tasks ----------
export const isRecurring = (t) => (t.recur?.type || 'none') !== 'none';

export function occursOn(t, k) {
  if (k < t.date) return false;
  // Moved to the family (archived): its past stays, it no longer shows from that day on.
  if (t.archived && (!t.archivedOn || k >= t.archivedOn)) return false;
  // A one-off finished late lives only on the day it was finished.
  if (t.done && t.doneOn && !isRecurring(t)) return k === t.doneOn;
  if (t.endsOn && k > t.endsOn) return false; // a cover someone took on for a while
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
    case 'perWeek': return true;
    default: return k === t.date;
  }
}

export const isTaskDone = (t, k) => (isRecurring(t) ? !!t.doneDates?.[k] : !!t.done && (!t.doneOn || k === t.doneOn));
export const lateFrom = (t, k) => {
  if (t.lateOf && k === t.date) return t.lateOf.date;
  return !isRecurring(t) && t.done && t.doneOn && k === t.doneOn ? t.date : null;
};
export const isTaskMissed = (t, k) => !!t.missedDates?.[k] && !isTaskDone(t, k);

/** Never before today, so past check-offs stay, and one made today too. */
export function stopFrom(k, doneToday, today = todayKey()) {
  const start = k > today ? k : today;
  return start === today && doneToday ? addDays(today, 1) : start;
}

export function endFields(t, start) {
  const end = addDays(start, -1);
  const out = { endsOn: t.endsOn && t.endsOn < end ? t.endsOn : end };
  if (Array.isArray(t.exceptions)) out.exceptions = t.exceptions.filter((d) => d < start);
  for (const f of ['doneDates', 'missedDates', 'doneAt']) if (t[f]) out[f] = Object.fromEntries(Object.entries(t[f]).filter(([d]) => d < start));
  return out;
}

export function removedDays(t) {
  if (!isRecurring(t)) return { days: [], endedFrom: null };
  const open = { ...t, exceptions: [], endsOn: null };
  const days = [...new Set(t.exceptions || [])].filter((k) => (!t.endsOn || k <= t.endsOn) && occursOn(open, k)).sort();
  return { days, endedFrom: t.endsOn ? addDays(t.endsOn, 1) : null };
}

// ---------- Rotation ("Take turns") ----------
const ROT_MAX_SCAN = 5000;
/** Occurrences in [from, k): skipped days don't count, missed turns do. */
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
export function rotationTurn(t, who, rot, k) {
  if (!Array.isArray(who) || !who.length) return null;
  const i = occurrenceIndex(t, rot?.from || t.date, k);
  return i < 0 ? null : who[i % who.length];
}

export const FUTURE_DAYS = 14;

export function futureTasks(state, today = todayKey()) {
  const out = [];
  for (const t of state.tasks) {
    if (t.fixedDay || t.archived || isRecurring(t) || t.date <= today || t.done || t.missedDates?.[t.date]) continue;
    out.push({ t, date: t.date });
  }
  out.sort((a, b) => a.date.localeCompare(b.date) || (a.t.time || '99').localeCompare(b.t.time || '99') || (a.t.order || 0) - (b.t.order || 0));
  const edge = addDays(today, FUTURE_DAYS);
  return { soon: out.filter((x) => x.date <= edge), later: out.filter((x) => x.date > edge) };
}

export function tasksOn(state, k, ws = weekStartDay()) {
  const late = new Set();
  for (const y of state.tasks) if (y.lateOf && y.done && !y.archived && y.lateOf.date === k) late.add(y.lateOf.id);
  return state.tasks.filter((t) => occursOn(t, k) && !(late.size && isRecurring(t) && late.has(t.id)) && !ownWeek(t, k, ws)?.hidden);
}

// ---------- Times a week (tasks) ----------
export const isPerWeek = (t) => t?.recur?.type === 'perWeek';
export const perWeekTimes = (t) => Math.min(6, Math.max(1, t.recur?.times || 1));
// Hand-offs: alsoDone = days the other person did it (count here); lentDays = days they have it.
const weekDone = (t, d, done) => (d >= t.date && !!done(d)) || !!t.alsoDone?.includes(d);
// hidden: count met and k isn't a done day. catchUp: days left only just cover the ticks still needed.
export function taskWeek(t, k, done, wsDay = weekStartDay()) {
  if (!isPerWeek(t)) return null;
  const ws = startOfWeek(k, wsDay), end = addDays(ws, 6), times = perWeekTimes(t), doneK = !!done(k);
  let count = 0, days = 0;
  for (let d = ws; d <= end; d = addDays(d, 1)) if (weekDone(t, d, done)) count++;
  for (let d = doneK || t.alsoDone?.includes(k) ? addDays(k, 1) : k; d <= end; d = addDays(d, 1)) if (occursOn(t, d) || t.lentDays?.includes(d)) days++;
  const left = Math.max(0, times - count);
  return { times, count: Math.min(count, times), left, days, met: !left, hidden: !left && !doneK, catchUp: left > 0 && !doneK && left >= days };
}
export const perWeekEnd = (k) => addDays(startOfWeek(k), 6);
export function lastOccurrence(t, end) {
  const r = { date: t.date, recur: t.recur, endsOn: end };
  for (let k = end, i = 0; k >= t.date && i < 800; k = addDays(k, -1), i++) if (occursOn(r, k)) return k;
  return null;
}
export const ownWeek = (t, k, ws) => taskWeek(t, k, (d) => !!t.doneDates?.[d], ws);
// Everyone counts each person's own days: someone outside the group sees whoever is furthest behind.
export function memberWeek(t, k, group, who, everyone, doneFor) {
  const ws = (everyone && !group.includes(who) ? group : [group.includes(who) ? who : null]).map((a) => taskWeek(t, k, doneFor(a))).filter(Boolean);
  if (!ws.length) return null;
  const low = ws.reduce((a, b) => (b.count < a.count || (b.count === a.count && b.catchUp && !a.catchUp) ? b : a));
  return { ...low, hidden: ws.every((w) => w.hidden) };
}
export function weekWarn(w) {
  if (!w?.catchUp) return null;
  if (w.left > w.days) return { level: 'urgent', text: `Can’t reach ${w.times} this week` };
  return { level: 'warn', text: w.days === 1 ? 'Last day to reach it this week' : `Needed every day to reach ${w.times}` };
}
export const weekText = (w) => `${w.count} of ${w.times} this week`;
export function pastWeeks(t, k, done, n = 4) {
  const out = [];
  for (let ws = addDays(startOfWeek(k), -7); out.length < n && addDays(ws, 6) >= (t.clearedBefore || t.date); ws = addDays(ws, -7)) {
    let c = 0;
    for (let d = ws; d <= addDays(ws, 6); d = addDays(d, 1)) if (weekDone(t, d, done)) c++;
    out.push(Math.min(c, perWeekTimes(t)));
  }
  return out;
}
export function weekLines(t, k, done) {
  const w = taskWeek(t, k, done), past = pastWeeks(t, k, done);
  return [weekText(w), past.length ? `Weeks before: ${past.join(' · ')} of ${w.times}` : null].filter(Boolean);
}
export function weekHiddenDays(t, from, to, done) {
  const out = [];
  if (isPerWeek(t)) for (let d = from; d <= to; d = addDays(d, 1)) if (taskWeek(t, d, done).hidden) out.push(d);
  return out;
}
// First day this week the catch-up warning shows if nothing more is done.
export function catchUpDay(t, today, done) {
  if (!isPerWeek(t) || t.archived) return null;
  const end = addDays(startOfWeek(today), 6);
  for (let d = today; d <= end; d = addDays(d, 1)) {
    const w = taskWeek(t, d, done);
    if (w.met) return null;
    if (w.catchUp && occursOn(t, d)) return { date: d, w };
  }
  return null;
}
export const CATCH_UP_TIME = '08:00';
export const catchUpText = (name, w) => ({ title: `Catch up: ${name}`.slice(0, 120), body: `${weekText(w)}. ${weekWarn(w).text}.` });

export function splitTasks(tasks) {
  const timed = tasks.filter((t) => t.time).sort((a, b) => a.time.localeCompare(b.time) || a.order - b.order);
  const anytime = tasks.filter((t) => !t.time).sort((a, b) => a.order - b.order);
  return { timed, anytime };
}

const ANY_RANK = { task: 1, habit: 2, family: 3, other: 4 };
const anyPos = (x) => (x.kind === 'task' || x.kind === 'habit' ? x.item.todayOrder : x.pos);
export function sortAnytime(items) {
  const rank = (x) => (Number.isFinite(anyPos(x)) ? 0 : ANY_RANK[x.kind] || 2);
  return [...items].sort((a, b) => rank(a) - rank(b)
    || (rank(a) === 0 ? anyPos(a) - anyPos(b) : 0)
    || (rank(a) <= 2 ? (a.item.order || 0) - (b.item.order || 0) : 0));
}

export function warnTitle(hb, left) {
  const n = hb.name;
  const lower = n.length > 1 && n[1] === n[1].toUpperCase() && n[1] !== n[1].toLowerCase() ? n : n.charAt(0).toLowerCase() + n.slice(1);
  return `${fmtSpan(left)} left to ${lower}`;
}

export function shortSpan(min) {
  if (min >= 1440 && min % 1440 === 0) { const d = min / 1440; return `${d} day${d === 1 ? '' : 's'}`; }
  const h = Math.floor(min / 60), m = min % 60;
  return [h ? `${h} hr` : '', m || !h ? `${m} min` : ''].filter(Boolean).join(' ');
}

export function clockText(time, fmt) {
  if (!time) return '';
  if (fmt === '24') return fmtTime(time, fmt);
  const [h, m] = time.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

export function reminderText({ kind, name, profile = '', lead = 0, left = 0, time = '', fmt }) {
  const pre = profile ? `${profile} · ` : '';
  const at = clockText(time, fmt);
  if (kind === 'habit') return { title: `${pre}${shortSpan(left)} left`, body: `${name} – complete by ${at}` };
  if (kind === 'anytime') return { title: `${pre}Today`, body: `${name} – due today` };
  return { title: `${pre}${lead ? `in ${shortSpan(lead)}` : 'Now'}`, body: `${name} – ${at}` };
}

export function dailyReminders(state, profile = '') {
  const sl = state.settings?.sleep;
  const pre = profile ? `${profile} · ` : '';
  const out = [];
  if (sl?.on && sl.sleepReminder?.on) out.push({ id: 'sr', time: sl.sleepReminder.time, title: `${pre}How did you sleep?`, body: 'Record last night’s sleep.', done: (s, k) => !!s.sleep?.[k] });
  return out;
}

export function taskDefaultReminder(state, time) {
  const td = state.settings?.taskDefaults;
  if (!td?.on) return { reminder: null, reminderAt: null };
  // Anytime tasks get no default reminder: the noon notice covers them.
  return time ? { reminder: 0, reminderAt: null } : { reminder: null, reminderAt: null };
}

export function habitWarnMinutes(state, h) {
  if (!h.target || isNoGoal(h)) return 0;
  const w = Number.isInteger(h.warn) ? h.warn : (state.settings?.habitWarnDefault ?? 30);
  return w > 0 ? w : 0;
}
export function habitWarnAt(state, h) {
  const w = habitWarnMinutes(state, h);
  if (!w) return null;
  const at = timeToMin(h.target) - w;
  return at >= 0 ? at : null;
}

/** Count habits may have one time per instance (`targets`, ascending; `target` = the first); absent: one time for all. */
export const habitEach = (h) => !!(h.target && h.goal?.type === 'count' && habitTarget(h) > 1 && Array.isArray(h.targets) && h.targets.length === habitTarget(h));

/** Late until it is done. */
export const habitShownTime = (h, count) => (!h.target ? null : habitEach(h) ? h.targets[Math.max(0, Math.min(count, h.targets.length - 1))] : h.target);
const lastTime = (h) => (habitEach(h) ? h.targets[h.targets.length - 1] : h.target);

/** One warning per time while the count is below `need`; instances sharing a time merge into the largest need. */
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

// Carry-over of repeating tasks (docs/logic-rules.md).
const CARRY_SCAN = 400;
const carries = (t) => isRecurring(t) && !isPerWeek(t) && !t.archived;
const ruleOf = (t) => ({ date: t.date, recur: t.recur });
export function nextDue(t, k) {
  const r = ruleOf(t);
  for (let d = addDays(k, 1), i = 0; i < CARRY_SCAN; d = addDays(d, 1), i++) if (occursOn(r, d)) return d;
  return null;
}
// Computed, never stored: a daily task would otherwise write a missed mark every day.
export function lapsed(t, k, today = todayKey()) {
  if (!carries(t) || k >= today || isTaskDone(t, k) || !occursOn(t, k)) return false;
  const n = nextDue(t, k);
  return !!n && n <= today;
}
export const missedOn = (t, k, today = todayKey()) => isTaskMissed(t, k) || lapsed(t, k, today);
export function carryDay(t, today = todayKey()) {
  if (!carries(t)) return null;
  const r = ruleOf(t);
  for (let d = addDays(today, -1), i = 0; d >= t.date && i < CARRY_SCAN; d = addDays(d, -1), i++) {
    if (occursOn(r, d)) return nextDue(t, d) > today && occursOn(t, d) ? d : null;
  }
  return null;
}
export function carriedTasks(state, today = todayKey()) {
  const late = new Set(state.tasks.filter((y) => y.lateOf).map((y) => y.lateOf.id + '|' + y.lateOf.date));
  const out = [];
  for (const t of state.tasks) {
    const k = carryDay(t, today);
    if (!k || isTaskDone(t, k) || t.missedDates?.[k] || late.has(t.id + '|' + k)) continue;
    out.push({ t, k });
  }
  return out.sort((a, b) => a.k.localeCompare(b.k) || (a.t.order || 0) - (b.t.order || 0));
}

export function recurrenceLabel(t, dayNames) {
  const base = recurBase(t, dayNames);
  return base && t.endsOn ? `${base}, until ${fmtDateShort(t.endsOn)}` : base;
}
function recurBase(t, dayNames) {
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
    case 'perWeek': return `${perWeekTimes(t)}× a week`;
    default: return '';
  }
}


export function taskEndTime(t) {
  if (!t.time) return null;
  return timeToMin(t.time) + (t.duration || 0);
}

// ---------- Habits ----------
const byOrder = (a, b) => a.order - b.order;
/** `k`: those you had that day, with that day's goal. */
export const activeHabits = (state, k = null) => state.habits.filter((h) => (k ? habitOn(h, k) : !h.archived)).sort(byOrder).map((h) => (k ? habitAt(h, k) : h));
const live = (state, h) => (h.was && state.habits?.find((x) => x.id === h.id)) || h;
export const habitsSince = (state, from) => state.habits.filter((h) => !h.archived || h.off?.some((r) => !r.to && r.from > from)).sort(byOrder);
export const habitTarget = (h) => (h.goal?.type === 'count' && !h.bible ? Math.max(1, h.goal.target || 1) : 1);
export const habitVal = (state, h, k) => state.logs[h.id]?.[k] || 0;
/** A "no goal" habit only records: no target, streak, "missed" or completion. */
export const isNoGoal = (h) => h?.goal?.type === 'none' && !h.bible; // a plan habit is always check-off
export function habitDone(state, h, k) { const r = habitAt(h, k); return !isNoGoal(r) && habitVal(state, h, k) >= habitTarget(r); }
export const isHabitMissed = (state, h, k) => !isNoGoal(habitAt(h, k)) && !!h.missed?.[k] && !habitDone(state, h, k);

export function lastLogged(state, h, today = todayKey()) {
  const logs = state.logs[h.id] || {};
  let best = null;
  for (const k in logs) if (logs[k] > 0 && k <= today && (!best || k > best)) best = k;
  return best ? { date: best, count: logs[best] } : null;
}

/** days, total, best: this year only. */
export function noGoalStats(state, h, today = todayKey()) {
  const logs = state.logs[h.id] || {};
  const ys = yearStart(today);
  const days = Object.keys(logs).filter((k) => logs[k] > 0 && k <= today).sort();
  let total = 0, n = 0, best = 0, run = 0, prev = null;
  for (const k of days) {
    run = prev && addDays(prev, 1) === k ? run + 1 : 1;
    if (k >= ys) { total += logs[k]; n++; if (run > best) best = run; }
    prev = k;
  }
  const current = prev && (prev === today || addDays(prev, 1) === today) ? run : 0;
  return { days: n, total, current, best };
}

export const isDailyHabit = (h) => !h.schedule || h.schedule.type === 'daily' || (h.schedule.type === 'days' && new Set(h.schedule.days || []).size === 7);

/** Daily habits only; today counts once over. */
export function missedDaysRun(state, h, today = todayKey()) {
  if (h.archived || isNoGoal(h) || !isDailyHabit(h) || habitDone(state, h, today)) return 0;
  const start = habitStart(state, h);
  let n = 0;
  for (let k = addDays(today, -1); k >= start && n < 3650; k = addDays(k, -1)) {
    if (habitDone(state, h, k) || habitOff(h, k) || !isDailyHabit(habitAt(h, k))) break;
    n++;
  }
  return n;
}

/** Whole weeks in a row, ending last week, an X-per-week goal was missed; meeting this week's goal clears it. */
export function missedWeeksRun(state, h, today = todayKey()) {
  if (h.archived || h.schedule?.type !== 'perWeek' || isNoGoal(h)) return 0;
  const thisWeek = habitWeekStart(state, today);
  if (weekStatus(state, h, thisWeek, today).met) return 0;
  const start = habitStart(state, h);
  let n = 0;
  for (let w = addDays(thisWeek, -7); w >= start && n < 520; w = addDays(w, -7)) {
    if (weekStatus(state, h, w, today).met || weekOff(h, w) || !isWeekly(weekRule(h, w))) break;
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

export function isScheduled(h, k) {
  const r = habitAt(h, k);
  if (r !== h && isNoGoal(r)) return false;
  if (r.schedule?.type === 'days') return (r.schedule.days || []).includes(dow(k));
  return true;
}

export const habitWeekStart = (_state, k) => startOfWeek(k);

export function weekCount(state, h, k) {
  const ws = habitWeekStart(state, k);
  let c = 0;
  for (let i = 0; i < 7; i++) if (habitDone(state, h, addDays(ws, i))) c++;
  return c;
}

export function habitStart(state, h) {
  let s = h.createdAt || todayKey();
  const logs = state.logs[h.id];
  if (logs) for (const k in logs) if (logs[k] > 0 && k < s) s = k;
  return s;
}

export function habitFirstDay(h, today = todayKey(), now = nowMin()) {
  const last = isNoGoal(h) || h.bible ? null : lastTime(h);
  return last && timeToMin(last) < now ? addDays(today, 1) : today;
}

export function isDueOn(state, h, k) {
  h = habitAt(h, k);
  if (h.schedule?.type === 'perWeek') {
    return habitDone(state, h, k) || weekCount(state, h, k) < (h.schedule.times || 1);
  }
  return isScheduled(h, k);
}

// docs/logic-rules.md › Late and counts
export function lateToday(state, h, today = todayKey(), now = nowMin()) {
  if (isNoGoal(h) || habitDone(state, h, today)) return false;
  const time = lastTime(h);
  return !!time && timeToMin(time) < now;
}

export const dayOver = (state, h, today = todayKey(), now = nowMin()) => isHabitMissed(state, h, today) || lateToday(state, h, today, now);

export const yearStart = (today) => today.slice(0, 4) + '-01-01';
export const daysThisYear = (today) => diffDays(yearStart(today), today) + 1;

/** best: this year. */
export function streaks(state, h, today = todayKey()) {
  h = live(state, h);
  if (isNoGoal(h)) return { current: 0, best: 0, unit: 'day' };
  const start = habitStart(state, h);
  if (start > today) return { current: 0, best: 0, unit: h.schedule?.type === 'perWeek' ? 'week' : 'day' };
  const ys = yearStart(today);
  if (h.schedule?.type === 'perWeek') {
    const thisWeek = habitWeekStart(state, today);
    let run = 0, best = 0;
    for (let w = habitWeekStart(state, start); w <= thisWeek; w = addDays(w, 7)) {
      const { met, target } = weekStatus(state, h, w, today);
      if (!target || shortFirst(state, h, w)) continue;
      if (met) { run++; if (addDays(w, 6) >= ys) best = Math.max(best, run); }
      else if (w !== thisWeek) run = 0;
    }
    return { current: run, best, unit: 'week' };
  }
  let run = 0, best = 0;
  for (let k = start; k <= today; k = addDays(k, 1)) {
    if (habitOff(h, k)) { run = 0; continue; }
    if (!dayCounts(state, h, k)) continue;
    if (habitDone(state, h, k)) { run++; if (k >= ys && run > best) best = run; }
    else if (k !== today || isHabitMissed(state, h, k)) run = 0;
  }
  return { current: run, best, unit: 'day' };
}

// ---------- Weekly (X per week) habits: judged by their own weekly target ----------
export const isWeekly = (h) => h?.schedule?.type === 'perWeek' && !isNoGoal(h); // a no-goal habit keeps its old schedule but ignores it
/** A week is judged whole, by the goal it ended with. */
const weekRule = (h, ws) => habitAt(h, addDays(ws, 6));
const weekDays = (ws) => [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(ws, i));
/** In a week that had a weekly goal: the days it was done, and at the end of a short week the ones it lacked. */
export function dayCounts(state, h, k) {
  const r = habitAt(h, k);
  if (r === h || !isWeekly(r)) return isScheduled(h, k);
  if (habitDone(state, h, k)) return true;
  const ws = startOfWeek(k), days = weekDays(ws);
  if (!isWeekly(weekRule(h, ws))) return false;
  return days.filter((d) => d >= k && !habitDone(state, h, d)).length <= (r.schedule.times || 1) - weekCount(state, h, ws);
}

/** Isn't judged. */
const shortFirst = (state, h, ws) => { const s = habitStart(state, h); return s > ws && s <= addDays(ws, 6); };
/** counted: once it ended or its target is met. */
export function weekStatus(state, h, ws, today = todayKey()) {
  const r = weekRule(h, ws);
  const target = isWeekly(r) ? Math.max(1, r.schedule.times || 1) : weekDays(ws).filter((k) => k >= habitStart(state, h) && isScheduled(h, k)).length;
  const count = weekCount(state, h, ws);
  const met = target > 0 && count >= target;
  return { ws, target, done: Math.min(count, target), left: Math.max(0, target - count), met, counted: target > 0 && !shortFirst(state, h, ws) && (met || (addDays(ws, 6) < today && !weekOff(h, ws))) };
}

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

export function completionRate(state, h, days = null, today = todayKey(), now = nowMin()) {
  h = live(state, h);
  if (isNoGoal(h)) return null;
  const start = habitStart(state, h);
  if (start > today) return null;
  const from = days ? (addDays(today, -(days - 1)) > start ? addDays(today, -(days - 1)) : start) : start;
  if (isWeekly(h)) return weeklyRate(state, h, days, today).rate;
  let sched = 0, done = 0;
  for (let k = from; k <= today; k = addDays(k, 1)) {
    if (!dayCounts(state, h, k) || habitOff(h, k)) continue;
    const d = habitDone(state, h, k);
    if (k === today && !d && !dayOver(state, h, today, now)) continue;
    sched++;
    if (d) done++;
  }
  return sched ? done / sched : null;
}

export function totalCompletions(state, h, from = '') {
  if (isNoGoal(h)) return 0;
  const logs = state.logs[h.id] || {};
  let n = 0;
  for (const k in logs) if (k >= from && logs[k] >= habitTarget(habitAt(h, k))) n++;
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
  // A times-a-week task counts on the days it's done, never against a day.
  const tasks = tasksOn(state, k).filter((t) => !isPerWeek(t) || isTaskDone(t, k));
  const tDone = tasks.filter((t) => isTaskDone(t, k)).length;
  const habits = activeHabits(state, k).filter((h) => !isWeekly(h) && !isNoGoal(h) && habitStart(state, h) <= k && isDueOn(state, h, k));
  const hDone = habits.filter((h) => habitDone(state, h, k)).length;
  const total = tasks.length + habits.length;
  const done = tDone + hDone;
  return {
    total, done, pct: total ? done / total : 0,
    tasks: { total: tasks.length, done: tDone },
    habits: { total: habits.length, done: hDone, pct: habits.length ? hDone / habits.length : 0 },
  };
}

export function addEntries(own, mine) {
  const on = mine.filter((e) => (e.week ? e.done : e.kind !== 'habit' || !(isWeekly(e.item) || isNoGoal(e.item))));
  const total = own.total + on.length, done = own.done + on.filter((e) => e.done).length;
  return { ...own, total, done, pct: total ? done / total : 0 };
}
export function lateState({ kind, item, done = false, week = null }, time, k, today = todayKey(), now = nowMin()) {
  if (done || week || k > today) return null;
  if (k < today) return kind !== 'task' ? null : lapsed(item, k, today) ? 'missed' : 'late';
  return time && timeToMin(time) < now ? 'late' : null;
}

export function sleepSheetStep(open, want) {
  if (!open) return 'open';
  return open.k === want.k && open.ask && !want.ask ? 'replace' : 'keep';
}

/** The day card's rows for day k, as on Today; on today, carried tasks first (`earlier`: household ones). */
export function dayRows(k, st, fam = [], today = todayKey(), earlier = []) {
  const own = tasksOn(st, k).filter((t) => !missedOn(t, k, today)).map((t) => ({
    kind: 'task', item: t, id: t.id, title: t.title, time: t.time || null, done: isTaskDone(t, k), tag: null,
  }));
  const hhOrd = st.settings.hhAnyOrder || {};
  const tagOf = (e) => (e.mode === 'rotate' ? 'Your turn' : e.mode === 'anyone' ? 'Household' : null);
  const hh = fam.filter((e) => e.kind === 'task').map((e) => ({
    kind: 'family', item: e.item, e, id: e.id, title: e.item.title, time: e.item.time || null, done: e.done, pos: hhOrd[e.id], tag: tagOf(e),
  }));
  const early = k !== today ? [] : [
    ...[...overdueTasks(st, today).map((t) => ({ t, k: t.date })), ...carriedTasks(st, today)].map(({ t, k: due }) => ({ kind: 'task', item: t, id: t.id, title: t.title, due, done: false, tag: null })),
    ...earlier.filter((e) => e.kind === 'task' && !e.done).map((e) => ({ kind: 'family', item: e.item, e, id: e.id, title: e.item.title, due: e.date, done: false, tag: tagOf(e) })),
  ].sort((a, b) => a.due.localeCompare(b.due));
  const all = [...own, ...hh];
  const timed = all.filter((r) => r.time).sort((a, b) => a.time.localeCompare(b.time));
  const anytime = sortAnytime(all.filter((r) => !r.time));
  return { early, timed, open: anytime.filter((r) => !r.done), done: anytime.filter((r) => r.done), left: early.length + all.filter((r) => !r.done).length, total: early.length + all.length };
}
