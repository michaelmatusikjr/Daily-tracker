// Guide › upcoming tasks, pure: what is still open today, every one-time task ahead, and a repeating task's next time only.
import { carriedTasks, futureTasks, isRecurring, isTaskDone, missedOn, occursOn, overdueTasks, ownWeek, tasksOn } from '../logic.js';
import { addDays } from '../dates.js';

const SCAN = 400, YEARLY = 1500; // days; a yearly one can skip a year

export function nextDay(t, today, ok) {
  if (!isRecurring(t)) return t.date > today && ok(t.date) ? t.date : null;
  for (let d = t.date > today ? t.date : addDays(today, 1), i = 0; i < (t.recur.type === 'yearly' ? YEARLY : SCAN); d = addDays(d, 1), i++) if (occursOn(t, d) && ok(d)) return d;
  return null;
}
// The same rules as Today.
const ownOpen = (st, today) => [...overdueTasks(st, today).map((t) => ({ t, k: t.date })), ...carriedTasks(st, today),
  ...tasksOn(st, today).filter((t) => !isTaskDone(t, today) && !missedOn(t, today, today)).map((t) => ({ t, k: today }))];
export function ownAhead(st, today) {
  const open = ownOpen(st, today).filter((x, i, all) => all.findIndex((y) => y.t.id === x.t.id) === i), listed = new Set(open.map((x) => x.t.id));
  const { soon, later } = futureTasks(st, today, true);
  const repeats = st.tasks.filter((t) => isRecurring(t) && !t.archived && !listed.has(t.id)).map((t) => ({ t, k: nextDay(t, today, (d) => !isTaskDone(t, d) && !t.missedDates?.[d] && !ownWeek(t, d)?.hidden) }));
  return [...open, ...[...soon, ...later].map((x) => ({ t: x.t, k: x.date })), ...repeats.filter((x) => x.k)];
}
/** `whose`: 'mine', 'theirs' (anyone but me) or 'both'. */
export function onList(e, whose, me) {
  if (e.done) return false;
  if (whose === 'mine') return e.mine;
  if (whose === 'both') return true;
  return e.mode === 'rotate' ? e.turn !== me : e.who.some((a) => a !== me);
}
export const waitsFor = (e) => (e.mode === 'rotate' ? [e.turn] : e.mode === 'everyone' ? e.who.filter((a) => !e.doneBy?.includes(a)) : e.who);
function openOn(e, whose, me) {
  if (e.mode !== 'everyone') return onList(e, whose, me);
  const left = waitsFor(e);
  return whose === 'mine' ? left.includes(me) : whose === 'both' ? left.length > 0 : left.some((a) => a !== me);
}
/** `entryOn`: null when this person can't see it. `now`: the entries on today's list, left-over ones too. */
export function familyAhead(items, today, whose, me, entryOn, now = []) {
  return items.map(({ id, fields }) => {
    const open = now.find((e) => e.id === id && openOn(e, whose, me));
    if (open) return { e: open, k: open.date };
    const k = nextDay(fields, today, (d) => { const e = entryOn(id, d); return !!e && onList(e, whose, me); });
    return k ? { e: entryOn(id, k), k } : null;
  }).filter(Boolean);
}
export const byDay = (rows) => [...rows].sort((a, b) => a.k.localeCompare(b.k) || (a.time || '99').localeCompare(b.time || '99') || a.label.localeCompare(b.label));
