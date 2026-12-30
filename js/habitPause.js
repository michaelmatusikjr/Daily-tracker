// Habits paused while away: `paused`, each { from, to } with `to` the day it is back (docs/logic-rules.md › Away).
import { addDays } from './dates.js';

export const habitPaused = (h, k) => !!h.paused?.some((r) => k >= r.from && k < r.to);
export const weekPaused = (h, ws) => !!h.paused?.length && [0, 1, 2, 3, 4, 5, 6].some((i) => habitPaused(h, addDays(ws, i)));
export function pausedFrom(h, from) {
  const out = [];
  for (const r of h.paused || []) for (let k = r.from > from ? r.from : from; k < r.to; k = addDays(k, 1)) out.push(k);
  return out;
}
/** The last day of the pause day `k` is in, else null. */
export const pausedTill = (h, k) => { const r = h.paused?.find((x) => k >= x.from && k < x.to); return r ? addDays(r.to, -1) : null; };
/** Pauses it on days a to b (`on`), or ends what is left of a pause from today on. True when that changed something. */
export function pauseIn(h, on, a, b, today) {
  const had = JSON.stringify(h.paused || []);
  const list = (h.paused || []).filter((r) => r.from < today).map((r) => ({ from: r.from, to: r.to > today ? today : r.to }));
  if (on) {
    const from = a > today ? a : today, last = list[list.length - 1];
    if (last?.to === from) last.to = addDays(b, 1); else list.push({ from, to: addDays(b, 1) });
  }
  if (JSON.stringify(list) === had) return false;
  h.paused = list.slice(-40); // kept when empty (sync/heal.js)
  return true;
}
