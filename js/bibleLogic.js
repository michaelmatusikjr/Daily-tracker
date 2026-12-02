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
/** The calendar day a finished plan was finished (the day its last plan day was completed), or null while it isn't finished (#101). */
export function finishedOn(prog, planId) {
  const len = planLength(planId);
  let last = null;
  for (let n = 1; n <= len; n++) { const d = completedOn(prog, planId, n); if (!d) return null; if (!last || d > last) last = d; }
  return last;
}
/**
 * A plan habit is a plain habit before its plan's start date (or `from`, the day a picked-up plan comes back, #101) and from the day
 * after its plan was finished (#101); in between the plan button replaces its circle. `prog` = the current run's ticks.
 */
export const planOn = (hb, k, prog = null) => {
  if (!hb?.bible || k < (hb.bible.from || hb.bible.start)) return false;
  if (!prog) return true;
  const fin = finishedOn(prog, hb.bible.plan);
  return !fin || k <= fin;
};

// ---------- Plan runs (#101) ----------
// Each plan a habit has run is a run: the current one is `habit.bible` ({ plan, start, mode, run }) with its ticks in `state.bible[hid]`;
// ended ones are listed in `habit.bibleHistory` ({ run, plan, start, mode, end, finished }) with their ticks in `state.bibleRuns[hid][run]`.
/** Pick up an ended run on `chosen`: the start date moves so that its first unread plan day (`cursor`) is due on `chosen`. */
export const pickUpStart = (cursor, chosen) => addDays(chosen, -(Math.max(1, cursor) - 1));
/** Where an ended run stood: { cursor, len, finished } (cursor = the first unread plan day). */
export function runSummary(planId, prog) {
  const len = planLength(planId);
  const cursor = cursorDay(prog || {}, planId);
  return { cursor: Math.min(cursor, len), len, finished: cursor > len };
}
/** A run's ticks with 1.24 per-passage ticks (`{ legacy }`, kept while no plan was known) expanded with plan `planId`. */
export function expandRun(days, planId) {
  const out = {};
  for (const [n, v] of Object.entries(days || {})) {
    const arr = Array.isArray(v) ? v : Array.isArray(v?.legacy) ? expandLegacyTicks(planId, Number(n), v.legacy) : null;
    if (arr && arr.some(Boolean)) out[n] = arr.map((x) => x || null);
  }
  return out;
}
/**
 * Starting plan `planId` on habit `hb` (#101): the ended run to offer picking up, as { run, cursor, len, unknown }, or null for a fresh run.
 * Only the most recent run of that plan counts, and only when it isn't finished and has ticks. The habit's current run (being ended
 * now) is the most recent of all. With no run of that plan, the most recent run whose plan isn't known (1.24–1.25 leftover ticks) is
 * offered (`unknown: true`: its ticks are read with `planId`).
 */
export function resumeCandidate(hb, runs, planId) {
  if (!hb) return null;
  if (hb.bible?.plan === planId) return null;
  const hist = hb.bibleHistory || [];
  const same = hist.filter((r) => r.plan === planId);
  const pick = (run, unknown = false) => {
    const prog = expandRun(runs?.[run], planId);
    if (!Object.keys(prog).length) return null;
    const sum = runSummary(planId, prog);
    return sum.finished ? null : { run, cursor: sum.cursor, len: sum.len, unknown };
  };
  if (same.length) { const last = same[same.length - 1]; return last.finished ? null : pick(last.run); }
  const unk = hist.filter((r) => r.plan === null || r.plan === undefined);
  for (let i = unk.length - 1; i >= 0; i--) { const c = pick(unk[i].run, true); if (c) return c; }
  if (hb.bible?.run !== 'r0' && !hist.some((r) => r.run === 'r0')) return pick('r0', true);
  return null;
}
/**
 * The calendar days the habit's ended runs counted as done (each by its own plan and mode); for a run whose plan isn't known (or that
 * has no history entry) every day it has a tick on. Syncing the log for the current run never clears these (#101).
 */
export function oldRunDates(runs, history = []) {
  const out = new Set();
  const meta = new Map((history || []).map((r) => [r.run, r]));
  for (const [run, days] of Object.entries(runs || {})) {
    const m = meta.get(run);
    if (m && m.plan && planById(m.plan)) { for (const d of doneDates(expandRun(days, m.plan), m.plan, m.mode)) out.add(d); continue; }
    for (const v of Object.values(days || {})) for (const d of Array.isArray(v) ? v : Array.isArray(v?.legacy) ? v.legacy : []) if (d) out.add(d);
  }
  return out;
}

/** "1 day behind" / "3 days behind" / "" when on time. */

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

/** Detects a habit name that looks like Bible reading ("Bible reading", "Read the Bible", "Bible study", "Scripture", "Time in the Word"…). */
export function looksLikeBibleReading(name) {
  const s = String(name || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!/\b(bible|scriptures?|the word)\b/.test(s)) return false;
  if (/\b(school|class|club|app|store|memor\w*)\b/.test(s)) return false;
  return true;
}

export const PLAN_CHOICES = PLANS.map((p) => ({ id: p.id, name: p.name, description: p.description }));
