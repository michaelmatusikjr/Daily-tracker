// Guide › upcoming tasks, pure: every one-time task ahead, and a repeating task's next time only.
import { futureTasks, isRecurring, isTaskDone, occursOn, ownWeek } from '../logic.js';
import { addDays } from '../dates.js';

const SCAN = 400; // days looked ahead for a repeating task's next time

/** The first day after today that `ok` accepts, or null. A one-time task has only its own day. */
export function nextDay(t, today, ok) {
  if (!isRecurring(t)) return t.date > today && ok(t.date) ? t.date : null;
  for (let d = addDays(today, 1), i = 0; i < SCAN; d = addDays(d, 1), i++) if (occursOn(t, d) && ok(d)) return d;
  return null;
}
/** One person's own tasks: [{ t, k }]. */
export function ownAhead(st, today) {
  const { soon, later } = futureTasks(st, today);
  const repeats = st.tasks.filter((t) => isRecurring(t) && !t.archived).map((t) => ({ t, k: nextDay(t, today, (d) => !isTaskDone(t, d) && !t.missedDates?.[d] && !ownWeek(t, d)?.hidden) }));
  return [...[...soon, ...later].map((x) => ({ t: x.t, k: x.date })), ...repeats.filter((x) => x.k)];
}
/** Whether a household entry is on the list of `whose`: 'mine', 'theirs' (anyone but me) or 'both'. */
export function onList(e, whose, me) {
  if (e.done) return false;
  if (whose === 'mine') return e.mine;
  if (whose === 'both') return true;
  return e.mode === 'rotate' ? e.turn !== me : e.who.some((a) => a !== me);
}
/** Household tasks: [{ e, k }]. `entryOn(id, day)`: that day's entry, or null when this person can't see it. */
export function familyAhead(items, today, whose, me, entryOn) {
  return items.map(({ id, fields }) => {
    const k = nextDay(fields, today, (d) => { const e = entryOn(id, d); return !!e && onList(e, whose, me); });
    return k ? { e: entryOn(id, k), k } : null;
  }).filter(Boolean);
}
/** By day, then time; without a time comes last on its day. rows: [{ k, time, label }]. */
export const byDay = (rows) => [...rows].sort((a, b) => a.k.localeCompare(b.k) || (a.time || '99').localeCompare(b.time || '99') || a.label.localeCompare(b.label));
