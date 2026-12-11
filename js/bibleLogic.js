// Bible reading-plan habit maths, pure (rules and the "behind" formula: docs/logic-rules.md › Bible reading plan).
// `prog` = { [plan day]: [date|null per row] }: the day each reading was ticked.
import { PLANS, planById, expandRows, rowCount } from './biblePlans.js';
import { addDays, diffDays } from './dates.js';

/** The longest plan (365): the cap for stored plan days, so switching plans never drops ticks. */
export const PLAN_DAYS = Math.max(...PLANS.map((p) => p.days.length));
export const planLength = (planId) => { const p = planById(planId); return p ? p.days.length : PLAN_DAYS; };

export function passagesOf(planId, n) {
  const plan = planById(planId);
  return (plan && plan.days[n - 1]) || [];
}
export function readingsOf(planId, n) {
  return expandRows(passagesOf(planId, n));
}
/** Pre-1.25 per-passage ticks → per-row ticks; ticks beyond the plan's rows are kept (never cut). */
export function expandLegacyTicks(planId, n, ticks) {
  const src = passagesOf(planId, n);
  const out = [];
  src.forEach((r, i) => { const t = (ticks && ticks[i]) || null; for (let j = 0; j < rowCount(r); j++) out.push(t); });
  for (let i = src.length; i < (ticks || []).length; i++) out.push(ticks[i] || null);
  return out;
}
export function dayTicks(prog, planId, n) {
  const count = readingsOf(planId, n).length;
  const t = (prog && prog[n]) || [];
  return Array.from({ length: count }, (_, i) => t[i] || null);
}
export function isDayComplete(prog, planId, n) {
  const t = dayTicks(prog, planId, n);
  return t.length > 0 && t.every(Boolean);
}
export function completedOn(prog, planId, n) {
  if (!isDayComplete(prog, planId, n)) return null;
  return dayTicks(prog, planId, n).reduce((a, b) => (b > a ? b : a));
}
export function cursorDay(prog, planId) {
  const len = planLength(planId);
  for (let n = 1; n <= len; n++) if (!isDayComplete(prog, planId, n)) return n;
  return len + 1;
}
export const scheduledDay = (start, k) => diffDays(start, k) + 1;

export function doneOn(prog, planId, mode, k) {
  for (const n of Object.keys(prog || {})) {
    const day = Number(n);
    if (mode === 'plan' ? completedOn(prog, planId, day) === k : (prog[n] || []).includes(k)) return true;
  }
  return false;
}
export function doneDates(prog, planId, mode) {
  const out = new Set();
  for (const n of Object.keys(prog || {})) {
    const day = Number(n);
    if (mode === 'plan') { const d = completedOn(prog, planId, day); if (d) out.add(d); }
    else for (const d of prog[n] || []) if (d) out.add(d);
  }
  return out;
}

export function planStatus(bible, prog, k) {
  const cursor = cursorDay(prog, bible.plan);
  const len = planLength(bible.plan);
  const completed = Math.min(len, cursor - 1);
  const finished = cursor > len;
  const notStarted = k < bible.start;
  const scheduled = Math.max(1, scheduledDay(bible.start, k));
  const done = doneOn(prog, bible.plan, bible.mode, k);
  const dayRead = done && bible.mode === 'plan' ? true : doneOn(prog, bible.plan, 'plan', k);
  const delta = finished ? 0 : notStarted ? -completed : scheduled - completed - (dayRead ? 0 : 1);
  const onTimeEnd = addDays(bible.start, len - 1);
  return {
    cursor, completed, finished, scheduled, done, delta,
    behind: Math.max(0, delta), ahead: Math.max(0, -delta),
    notStarted,
    onTimeEnd, endDate: finished ? onTimeEnd : addDays(onTimeEnd, delta),
  };
}
export function finishedOn(prog, planId) {
  const len = planLength(planId);
  let last = null;
  for (let n = 1; n <= len; n++) { const d = completedOn(prog, planId, n); if (!d) return null; if (!last || d > last) last = d; }
  return last;
}
export const planOn = (hb, k, prog = null) => {
  if (!hb?.bible || k < (hb.bible.from || hb.bible.start)) return false;
  if (!prog) return true;
  const fin = finishedOn(prog, hb.bible.plan);
  return !fin || k <= fin;
};

// ---------- Plan runs ----------
export const pickUpStart = (cursor, chosen) => addDays(chosen, -(Math.max(1, cursor) - 1));
export function runSummary(planId, prog) {
  const len = planLength(planId);
  const cursor = cursorDay(prog || {}, planId);
  return { cursor: Math.min(cursor, len), len, finished: cursor > len };
}
export function expandRun(days, planId) {
  const out = {};
  for (const [n, v] of Object.entries(days || {})) {
    const arr = Array.isArray(v) ? v : Array.isArray(v?.legacy) ? expandLegacyTicks(planId, Number(n), v.legacy) : null;
    if (arr && arr.some(Boolean)) out[n] = arr.map((x) => x || null);
  }
  return out;
}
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


export const behindText = (n) => (n > 0 ? `${n} day${n === 1 ? '' : 's'} behind` : '');
export const aheadText = (n) => (n > 0 ? `${n} day${n === 1 ? '' : 's'} ahead` : '');

export function toggleReading(prog, planId, n, idx, k) {
  const count = readingsOf(planId, n).length;
  if (idx < 0 || idx >= count) return prog;
  // Pad, never cut: switching plans and back must not lose ticks.
  const t = ((prog && prog[n]) || []).map((x) => x || null);
  while (t.length < count) t.push(null);
  t[idx] = t[idx] ? null : k;
  const next = { ...prog };
  if (t.some(Boolean)) next[n] = t; else delete next[n];
  return next;
}

export function looksLikeBibleReading(name) {
  const s = String(name || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!/\b(bible|scriptures?|the word)\b/.test(s)) return false;
  if (/\b(school|class|club|app|store|memor\w*)\b/.test(s)) return false;
  return true;
}

export const PLAN_CHOICES = PLANS.map((p) => ({ id: p.id, name: p.name, description: p.description }));
