// What a habit asked for on a past day: `was`, the goals and days it had before, and `off`, the days it was archived (docs/logic-rules.md).
import { addDays } from './dates.js';

/** The most a day can hold, as a goal or a count. */
export const COUNT_MAX = 99999;
/** A typed whole number from `min` to `max`, else null. */
export const whole = (text, min, max) => { const n = /^\s*\d+\s*$/.test(text) ? Number(text) : NaN; return n >= min && n <= max ? n : null; };
const copy = (v) => JSON.parse(JSON.stringify(v));
const goalOf = (h) => (h.goal?.type === 'count' && !h.bible ? `count${Math.max(1, h.goal.target || 1)}` : h.bible ? 'check' : h.goal?.type || 'check');
const daysOf = (h) => {
  const s = h.schedule || {}, days = [...new Set(s.days || [])].sort();
  if (goalOf(h) === 'none') return '';
  return s.type === 'perWeek' ? `week${s.times || 1}` : s.type === 'days' && days.length < 7 ? days.join() : 'daily';
};
export const goalChanged = (a, b) => goalOf(a) !== goalOf(b);
export const daysChanged = (a, b) => daysOf(a) !== daysOf(b);
export const ruleChanged = (a, b) => goalChanged(a, b) || daysChanged(a, b);

/** The habit with the goal and days it had on day `k`; the habit itself where they are today's. */
export function habitAt(h, k) {
  const r = h.was?.find((x) => k < x.to);
  return r ? { ...h, goal: { ...r.goal, unit: h.goal?.unit || '' }, schedule: r.schedule, bible: r.goal.type === 'check' ? h.bible : undefined } : h;
}

/** `was` for a habit that `old` was until today and `next` is from today on. */
export function rulesBefore(old, next, today) {
  const was = (old.was || []).filter((r) => r.to <= today);
  if (ruleChanged(old, next) && was[was.length - 1]?.to !== today) was.push({ to: today, goal: copy(old.goal), schedule: copy(old.schedule) });
  const last = was[was.length - 1];
  if (last?.to === today && !ruleChanged(last, next)) was.pop(); // changed back the same day
  return was.length ? was.slice(-60) : undefined;
}

export const habitOff = (h, k) => !!h.off?.some((r) => k >= r.from && (r.to ? k < r.to : h.archived));
export const weekOff = (h, ws) => !!h.off?.length && [0, 1, 2, 3, 4, 5, 6].some((i) => habitOff(h, addDays(ws, i)));
/** `paused`: the days this person was away without it. A day it was done anyway counts as always. */
export const habitPaused = (h, k) => !!h.paused?.some((r) => k >= r.from && k < r.to);
export const weekPaused = (h, ws) => !!h.paused?.length && [0, 1, 2, 3, 4, 5, 6].some((i) => habitPaused(h, addDays(ws, i)));
/** One archived before 4.30 has no `off` and stays out of every day. */
export const habitOn = (h, k) => (!h.archived || !!h.off?.some((r) => !r.to)) && !habitOff(h, k);
export function archiveIn(h, on, today) {
  const off = (h.off || []).filter((r) => r.to), open = h.off?.find((r) => !r.to);
  if (on) off.push({ from: today }); else if (open && open.from < today) off.push({ from: open.from, to: today });
  h.archived = on;
  h.off = off; // kept when empty: a record without it is from an app before 4.30 (sync/merge.js)
}
