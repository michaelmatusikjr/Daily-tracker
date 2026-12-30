// A task's repeat for the reminder server.
// It knows no yearly or "2nd Tuesday" one: those go as a monthly or weekly repeat less the days that don't fit.
import { addDays, dow } from './dates.js';
import { isPerWeek, occursOn } from './logic.js';

const KNOWN = new Set(['daily', 'weekdays', 'weekly', 'monthly', 'interval']);
const AHEAD = 760; // counted from the month, so the rule isn't new, and sent again, every day

/** { recur, skip, until } or null when it doesn't repeat. Times a week is daily, less the days it's hidden. */
export function serverRepeat(t, today) {
  const r = t.recur || {}, type = isPerWeek(t) ? 'daily' : r.type, start = t.date;
  if (type === 'yearly' || type === 'nthDay') {
    const recur = type === 'yearly' ? { type: 'monthly', start } : { type: 'weekly', start, days: [dow(start)] };
    const near = addDays(`${today.slice(0, 7)}-01`, -1), from = start > near ? start : near, until = addDays(from, AHEAD), skip = [];
    for (let k = from; k <= until; k = addDays(k, 1)) if (occursOn({ date: start, recur }, k) && !occursOn({ date: start, recur: r }, k)) skip.push(k);
    return { recur, skip, until: t.endsOn && t.endsOn < until ? t.endsOn : until };
  }
  if (!KNOWN.has(type)) return null;
  return { recur: { type, start, ...(type === 'weekly' ? { days: [...(r.days || [])] } : {}), ...(type === 'interval' ? { interval: Math.max(1, r.interval || 1) } : {}) }, skip: [], until: t.endsOn || null };
}
