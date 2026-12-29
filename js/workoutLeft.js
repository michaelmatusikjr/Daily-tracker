// A workout left running, pure: when it counts as left, and the day it belongs to (docs/logic-rules.md › A workout left running).
import { addDays, fmt, fmtTime, toKey } from './dates.js';
import { clockOf } from './finish.js';

export const LEFT_MS = 2 * 3600000;
const NIGHT = 5; // up to 5 AM it is still the evening before
const evening = 17;

export const lastTap = (a) => a.tappedAt || Math.max(a.startedAt, a.stepStart || 0, a.pausedAt || 0);
export const isLeft = (a, now = Date.now()) => now - lastTap(a) >= LEFT_MS;
const startDay = (a) => a.day || toKey(new Date(a.startedAt));
/** The day a workout that ended at `at` is logged on: one that ran past midnight stays on the day it began. */
export function dayFor(a, at) {
  const d = new Date(at), k = toKey(d), s = startDay(a);
  return k === addDays(s, 1) && d.getHours() < NIGHT ? s : k;
}

const date = (k) => fmt(k, { weekday: 'short', month: 'short', day: 'numeric' });
/** "earlier today", "yesterday", "last night" or the date. */
function dayWords(at, now) {
  const d = new Date(at), k = toKey(d), today = toKey(new Date(now)), h = d.getHours();
  if ((k === today && h < NIGHT && new Date(now).getHours() >= NIGHT) || (k === addDays(today, -1) && h >= evening)) return 'last night';
  return k === today ? 'earlier today' : k === addDays(today, -1) ? 'yesterday' : date(k);
}
/** What the question says: when it started, and the last tap as an answer. */
export function leftWords(a, now, format) {
  const tap = lastTap(a), began = a.began || a.startedAt, day = dayWords(tap, now);
  return {
    started: `started ${dayWords(began, now)} at ${fmtTime(clockOf(began), format)}`,
    yes: `Yes, ${/^[a-z]/.test(day) ? '' : 'on '}${day}`,
    tap: `${date(toKey(new Date(tap)))}, ${fmtTime(clockOf(tap), format)}, your last tap`,
  };
}
