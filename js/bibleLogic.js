// Bible reading-plan habit maths (#75): pure functions, no DOM. Progress is `prog`: { [planDay 1 to the plan's length]: [date|null per reading] },
// the calendar day each passage was ticked (null = not read). A plan day is complete when every one of its passages is ticked.
//
// The plan is "behind" by how far the end date has moved. Reading one plan day per calendar day ends the plan on
// start + (plan length - 1) days. With C = whole days read from the start (the first unfinished plan day is C + 1) and S = the plan
// day scheduled for the calendar day k (day 1 on the start date), the end date is start + (length - 1) + delta, where
//   delta = S - C - (a whole plan day was finished on k ? 0 : 1)
// (today's own reading is still to come until a whole day is read). delta > 0: that many days behind; < 0: ahead.
import { PLANS, planById, expandRows, rowCount } from './biblePlans.js';
import { addDays, diffDays } from './dates.js';

/** The longest plan (365): the cap for stored plan days, so switching plans never drops ticks. A plan's own length is planLength(). */
export const PLAN_DAYS = Math.max(...PLANS.map((p) => p.days.length));
/** How many days the plan has (365, or 90 for Bible in 90 days); the longest plan's length for an unknown plan. */
export const planLength = (planId) => { const p = planById(planId); return p ? p.days.length : PLAN_DAYS; };

/** The passages of plan day n as written in the plan ("Gen 1–3"). */
export function passagesOf(planId, n) {
  const plan = planById(planId);
  return (plan && plan.days[n - 1]) || [];
}
/** The rows of plan day n (#92): one per chapter ("Genesis 1", "Genesis 2", ...), a verse-range reading stays one row. Ticks are stored per row. */
export function readingsOf(planId, n) {
  return expandRows(passagesOf(planId, n));
}
/**
 * Before v1.25.0 (schema 12) ticks were stored per passage ("Gen 1–3" = one tick). Turn such an array into per-row ticks:
 * a ticked passage ticks all its chapters, an unticked one none. Ticks beyond the plan's passages are kept after the rows (never cut).
 */
export function expandLegacyTicks(planId, n, ticks) {
  const src = passagesOf(planId, n);
  const out = [];
  src.forEach((r, i) => { const t = (ticks && ticks[i]) || null; for (let j = 0; j < rowCount(r); j++) out.push(t); });
  for (let i = src.length; i < (ticks || []).length; i++) out.push(ticks[i] || null);
  return out;
}
/** The ticks of plan day n as an array with one entry per row. */
export function dayTicks(prog, planId, n) {
  const count = readingsOf(planId, n).length;
  const t = (prog && prog[n]) || [];
  return Array.from({ length: count }, (_, i) => t[i] || null);
}
export function isDayComplete(prog, planId, n) {
  const t = dayTicks(prog, planId, n);
  return t.length > 0 && t.every(Boolean);
}
/** The calendar day a complete plan day was finished (its latest tick), or null when it isn't complete. */
export function completedOn(prog, planId, n) {
  if (!isDayComplete(prog, planId, n)) return null;
  return dayTicks(prog, planId, n).reduce((a, b) => (b > a ? b : a));
}
/** The first plan day that isn't complete (366 once all are). */
export function cursorDay(prog, planId) {
  const len = planLength(planId);
  for (let n = 1; n <= len; n++) if (!isDayComplete(prog, planId, n)) return n;
  return len + 1;
}
/** The plan day scheduled for calendar day k (day 1 on the start date; 0 or less before it). */
export const scheduledDay = (start, k) => diffDays(start, k) + 1;

/** Does the habit count as done on calendar day k? mode 'any': any passage ticked that day; 'plan': a whole plan day finished that day. */
export function doneOn(prog, planId, mode, k) {
  for (const n of Object.keys(prog || {})) {
    const day = Number(n);
    if (mode === 'plan' ? completedOn(prog, planId, day) === k : (prog[n] || []).includes(k)) return true;
  }
  return false;
}
/** Every calendar day the habit counts as done on (to keep the habit's log in step with the ticks). */
export function doneDates(prog, planId, mode) {
  const out = new Set();
  for (const n of Object.keys(prog || {})) {
    const day = Number(n);
    if (mode === 'plan') { const d = completedOn(prog, planId, day); if (d) out.add(d); }
    else for (const d of prog[n] || []) if (d) out.add(d);
  }
  return out;
}

/** Where the plan stands on calendar day k. */
export function planStatus(bible, prog, k) {
  const cursor = cursorDay(prog, bible.plan);
  const len = planLength(bible.plan);
  const completed = Math.min(len, cursor - 1);
  const finished = cursor > len;
  const notStarted = k < bible.start;
  const scheduled = Math.max(1, scheduledDay(bible.start, k));
  const done = doneOn(prog, bible.plan, bible.mode, k);
  // The plan counts today's reading as done only when a whole plan day was finished today (a partial day, even in "any reading" mode, is not yet).
  const dayRead = done && bible.mode === 'plan' ? true : doneOn(prog, bible.plan, 'plan', k);
  // Before the start date nothing is due: reading ahead is simply "days ahead" (no 0-then-1 jump).
  const delta = finished ? 0 : notStarted ? -completed : scheduled - completed - (dayRead ? 0 : 1);
  const onTimeEnd = addDays(bible.start, len - 1);
  return {
    cursor, completed, finished, scheduled, done, delta,
    behind: Math.max(0, delta), ahead: Math.max(0, -delta),
    notStarted,
    onTimeEnd, endDate: finished ? onTimeEnd : addDays(onTimeEnd, delta),
  };
}
/** "1 day behind" / "3 days behind" / "" when on time. */
/** A plan habit is a plain habit before its plan's start date; from then on the plan button replaces its circle. */
export const planOn = (hb, k) => !!hb?.bible && k >= hb.bible.start;

export const behindText = (n) => (n > 0 ? `${n} day${n === 1 ? '' : 's'} behind` : '');
export const aheadText = (n) => (n > 0 ? `${n} day${n === 1 ? '' : 's'} ahead` : '');

/** New progress after tapping a passage on plan day n, as seen on calendar day k: ticks it (stamped k), or clears the tick. */
export function toggleReading(prog, planId, n, idx, k) {
  const count = readingsOf(planId, n).length;
  if (idx < 0 || idx >= count) return prog;
  // Keep what is stored (pad to the reading count, never cut): switching plans and back must not lose ticks.
  const t = ((prog && prog[n]) || []).map((x) => x || null);
  while (t.length < count) t.push(null);
  t[idx] = t[idx] ? null : k;
  const next = { ...prog };
  if (t.some(Boolean)) next[n] = t; else delete next[n];
  return next;
}

/** Detects a habit name that looks like Bible reading ("Bible reading", "Read the Bible", "Bible study"…). */
export function looksLikeBibleReading(name) {
  const s = String(name || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!/\bbible\b/.test(s)) return false;
  if (/\b(school|class|club|app|store|memor\w*)\b/.test(s)) return false;
  return true;
}

export const PLAN_CHOICES = PLANS.map((p) => ({ id: p.id, name: p.name, description: p.description }));
