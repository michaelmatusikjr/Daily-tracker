// One week's count for a times-a-week task of this person's own while part of the week is handed off (docs/sync/households-asks.md).
import { getState, update } from './store.js';
import { addDays, todayKey } from './dates.js';
import { isPerWeek } from './logic.js';
import { isYes, wkKey } from './askRules.js';
import { weeksOf, wkDays } from './lendPlan.js';

const doneDays = (t) => Object.keys(t.doneDates || {}).filter((d) => t.doneDates[d]);
const uniq = (list) => [...new Set(list)].sort();
/** The days it was done in the weeks a..b touches, by anyone. */
export function daysSoFar(t, a, b = null) {
  const days = new Set(weeksOf(a, b || a));
  return uniq([...doneDays(t), ...(t.alsoDone || [])]).filter((d) => days.has(d));
}
/** Days done on the copy made by request `id`, or on a copy passed on from it. */
export function copyDays(m, id, depth = 0) {
  const out = (m.did || []).filter((x) => x.task === id).map((x) => x.day);
  if (depth < 4) for (const x of m.asks.values()) if (x.src === id && isYes(x.state)) out.push(...copyDays(m, x.id, depth + 1));
  return out;
}
/** What `t` should hold: alsoDone, the days someone else did it, and lentDays, the days someone else has it. */
export function weekFields(m, t) {
  const covers = [...m.asks.values()].filter((x) => x.src === t.id && x.from === m.me && x.end && x.made && isYes(x.state));
  const got = m.asks.get(t.id), mine = got && got.to === m.me && isYes(got.state) ? got : null;
  const inCover = (d) => covers.some((x) => d >= x.start && d <= x.end), theirs = new Set(mine ? weeksOf(mine.start, mine.end || mine.start) : []);
  const isMine = (d) => !!mine && d >= mine.start && (!mine.end || d <= mine.end);
  // Days no known hand-off explains stay: their request is gone after a while, the week's history isn't.
  const also = uniq([...(t.alsoDone || []).filter((d) => !inCover(d) && !theirs.has(d)),
    ...(mine ? wkDays(m, mine.id, mine.from).filter((d) => theirs.has(d)) : []), ...covers.flatMap((x) => copyDays(m, x.id).filter((d) => d >= x.start && d <= x.end))]);
  const lent = uniq([...(t.lentDays || []).filter((d) => !inCover(d) && !theirs.has(d)),
    ...(mine?.end ? [...theirs].filter((d) => !isMine(d)) : []), ...covers.flatMap((x) => weeksOf(x.start, x.end).filter((d) => d >= x.start && d <= x.end))]);
  return { also, lent };
}
/** Brings this person's own tasks up to date and → the rows that tell the others their days. */
export function planWeeks(m) {
  const rows = {}, today = todayKey(), changes = new Map();
  for (const t of getState().tasks) {
    if (!isPerWeek(t)) continue;
    const { also, lent } = weekFields(m, t);
    if (!t.archived && (also.join() !== (t.alsoDone || []).join() || lent.join() !== (t.lentDays || []).join())) changes.set(t.id, { also, lent });
    for (const x of m.asks.values()) {
      if (x.src !== t.id || x.from !== m.me || x.old || !(x.state === 'open' || isYes(x.state))) continue;
      const wide = weeksOf(x.start, x.end || x.start), theirs = new Set(copyDays(m, x.id));
      if (addDays(wide[wide.length - 1], 7) < today) continue;
      const days = uniq([...doneDays(t), ...also]).filter((d) => wide.includes(d) && !theirs.has(d));
      if (days.join() !== wkDays(m, x.id, m.me).join()) rows[wkKey(m.me, x.id)] = { days, at: Date.now() };
    }
  }
  if (changes.size) update((s) => {
    for (const t of s.tasks) {
      const c = changes.get(t.id);
      if (!c) continue;
      if (c.also.length) t.alsoDone = c.also; else delete t.alsoDone;
      if (c.lent.length) t.lentDays = c.lent; else delete t.lentDays;
    }
  });
  return rows;
}
