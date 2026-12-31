// When a task was finished, pure (docs/logic-rules.md › Finished late).
import { addDays, fmt, fmtTime, pad, toKey } from './dates.js';
import { isPerWeek, isRecurring } from './logic.js';

// `when`: { day, at }; `at` null: time unknown.
export const nowWhen = (now = Date.now()) => ({ day: toKey(new Date(now)), at: now });
export const clockOf = (at) => { const d = new Date(at); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const sameDay = ({ day, at }) => !!at && toKey(new Date(at)) === day;
const dayShort = (k) => fmt(k, { weekday: 'short', month: 'short', day: 'numeric' });
export function whenWords({ day, at }, today, format, named = false) {
  const d = !named && day === today ? 'today' : !named && day === addDays(today, -1) ? 'yesterday' : dayShort(day);
  return at && sameDay({ day, at }) ? `${d}, ${fmtTime(clockOf(at), format)}` : d;
}

/** `due` null: it has no day of its own. `value` null: ask for the day and time. */
export function whenChoices(due, now, format) {
  const t = nowWhen(now), today = t.day, y = addDays(today, -1);
  return [
    { id: 'now', label: 'Just now', small: `Today, ${fmtTime(clockOf(now), format)}`, icon: 'check', value: t },
    { id: 'yesterday', label: 'Yesterday', small: dayShort(y) + (due === y ? ', the day it was due' : ''), icon: 'calendar', value: { day: y, at: null } },
    due && due < y && { id: 'due', label: 'The day it was due', small: dayShort(due), icon: 'calendar', value: { day: due, at: null } },
    { id: 'other', label: 'Another time', small: 'Pick the date and time', icon: 'clock', value: null },
  ].filter(Boolean);
}

const lateId = (id, due) => `late-${id}-${due}`; // two devices finishing it late write one record
const setAt = (x, at) => { if (at) x.completedAt = at; else delete x.completedAt; };
const setDay = (x, k, on, at) => {
  if (on) x.doneDates[k] = true; else delete x.doneDates[k];
  x.doneAt = { ...(x.doneAt || {}) };
  if (on && at) x.doneAt[k] = at; else delete x.doneAt[k];
  if (!Object.keys(x.doneAt).length) delete x.doneAt;
  if (on && x.missedDates) { delete x.missedDates[k]; if (!Object.keys(x.missedDates).length) delete x.missedDates; }
};
function lateCopy(t, due, when, now) {
  const copy = JSON.parse(JSON.stringify(t));
  for (const f of ['doneAt', 'missedDates', 'fixedDay', 'todayOrder', 'reminderAt', 'clearedBefore', 'earlyOf', 'doneOn', 'endsOn', 'series', 'alsoDone', 'lentDays']) delete copy[f];
  Object.assign(copy, { id: lateId(t.id, due), reminder: null, lateOf: { id: t.id, date: due }, date: when.day, recur: { type: 'none', days: [], interval: 2 }, exceptions: [], doneDates: {}, done: true, createdAt: now, updatedAt: now, order: (t.order || 0) + 0.5 });
  setAt(copy, when.at);
  return copy;
}

export function finishIn(s, id, due, when, now) {
  const t = s.tasks.find((x) => x.id === id);
  if (!t) return;
  if (!isRecurring(t)) {
    Object.assign(t, { done: true, updatedAt: now });
    setAt(t, when.at);
    if (when.day > t.date) t.doneOn = when.day; else delete t.doneOn;
    delete t.missedDates;
    return;
  }
  const late = !isPerWeek(t) && when.day > due;
  if (late) {
    s.tasks = s.tasks.filter((x) => x.id !== lateId(id, due));
    s.tasks.push(lateCopy(t, due, when, now));
    return;
  }
  setDay(t, isPerWeek(t) ? when.day : due, true, when.at);
  t.updatedAt = now;
}

/** The day a one-time task finished late is done on, whatever day it is shown on. */
export const tickDay = (t, k) => (!isRecurring(t) && t.done && t.doneOn ? t.doneOn : k);
export function finishedOf(t, k) {
  if (isRecurring(t)) return t.doneDates?.[k] ? { due: k, when: of(t.doneAt?.[k], k, false) } : null;
  return t.done ? { due: t.lateOf?.date || t.date, when: of(t.completedAt, t.doneOn || t.date, !!(t.doneOn || t.lateOf)) } : null;
}
/** `at` can be the next day in another time zone. */
const of = (at, day, exact) => { if (!Number.isFinite(at)) return { day, at: null }; const here = toKey(new Date(at)); return { day: !exact && here < day ? here : day, at }; };

/** Returns the id it is under now. */
export function refinishIn(s, id, k, when, now) {
  const t = s.tasks.find((x) => x.id === id);
  if (!t) return null;
  const from = t.lateOf && s.tasks.find((x) => x.id === t.lateOf.id && isRecurring(x));
  if (from) {
    const { date } = t.lateOf;
    s.tasks = s.tasks.filter((x) => x.id !== id);
    finishIn(s, from.id, date, when, now);
    return when.day > date ? lateId(from.id, date) : from.id;
  }
  if (t.lateOf || t.earlyOf) { t.date = when.day; setAt(t, when.at); t.updatedAt = now; return id; } // the repeat it came from is gone
  if (isRecurring(t)) setDay(t, k, false);
  finishIn(s, id, k, when, now);
  return isRecurring(t) && !isPerWeek(t) && when.day > k ? lateId(id, k) : id;
}

/** `earlyFrom`: the day it was due, when done early. */
export function reopenIn(t) {
  t.done = false;
  if (t.earlyFrom) t.date = t.earlyFrom;
  for (const f of ['completedAt', 'doneOn', 'earlyFrom']) delete t[f];
}

/** Takes a check-off back: { id, k, undo } — where the task is open again, and a way back — or null when it isn't done. */
export function unfinishIn(s, id, k, now) {
  const t = s.tasks.find((x) => x.id === id), was = t && finishedOf(t, k);
  if (!was) return null;
  const from = t.lateOf || (t.earlyOf && { ...t.earlyOf, early: true });
  if (from && !isRecurring(t)) {
    const part = (st) => st.tasks.find((x) => x.id === from.id);
    const skip = (st, on) => { const x = from.early && part(st); if (x) { x.exceptions = [...(x.exceptions || []).filter((d) => d !== from.date), ...(on ? [from.date] : [])]; x.updatedAt = now; } };
    if (part(s)) {
      const copy = JSON.parse(JSON.stringify(t));
      s.tasks = s.tasks.filter((x) => x.id !== id);
      skip(s, false);
      return { id: from.id, k: from.date, undo: (st) => { if (!st.tasks.some((x) => x.id === id)) st.tasks.push(copy); skip(st, true); } };
    }
  }
  const { date, earlyFrom } = t;
  if (isRecurring(t)) setDay(t, k, false); else reopenIn(t);
  t.updatedAt = now;
  if (earlyFrom) return { id, k: t.date, undo: (st) => { const x = st.tasks.find((y) => y.id === id); if (x) { Object.assign(x, { date, earlyFrom }); finishIn(st, id, date, was.when, now + 1); } } };
  return { id, k, undo: (st) => finishIn(st, id, isRecurring(t) ? k : t.date, was.when, now + 1) };
}
