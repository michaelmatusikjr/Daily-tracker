// Saving an edited task, pure (docs/logic-rules.md › Repeat changed).
import { addDays, diffDays, dow, fmt, startOfWeek, todayKey } from './dates.js';
import { isPerWeek, isRecurring, isTaskDone, occursOn, perWeekTimes, stopFrom } from './logic.js';

const SCAN_DAYS = 3700;
const DATED = ['doneDates', 'missedDates', 'doneAt'], LISTS = ['exceptions', 'alsoDone', 'lentDays'];
const part = (t, keep) => {
  const out = {};
  for (const f of DATED) if (t[f]) out[f] = Object.fromEntries(Object.entries(t[f]).filter(([d]) => keep(d)));
  for (const f of LISTS) if (Array.isArray(t[f])) out[f] = t[f].filter(keep);
  for (const f of ['missedDates', 'doneAt']) if (out[f] && !Object.keys(out[f]).length) delete out[f];
  return out;
};

export function pastChanges(t, next, end) {
  const first = t.clearedBefore > t.date ? t.clearedBefore : t.date;
  if (!isRecurring(t) || first >= end) return false;
  const same = JSON.stringify([t.recur.type, isPerWeek(t) ? perWeekTimes(t) : 0]) === JSON.stringify([next.recur?.type, isPerWeek(next) ? perWeekTimes(next) : 0]);
  let lost = false, added = false;
  for (let d = diffDays(first, end) > SCAN_DAYS ? addDays(end, -SCAN_DAYS) : first; d < end; d = addDays(d, 1)) {
    const was = occursOn(t, d), is = occursOn(next, d);
    if (was && !is) lost = true;
    if (!was && is) added = true;
  }
  return lost || added || !same;
}

/** The day a changed repeat starts, or null. */
export function splitAt(t, next, today, doneToday) {
  if (!isRecurring(t)) return null;
  const start = isPerWeek(t) && isPerWeek(next) ? startOfWeek(today) : stopFrom(today, doneToday, today);
  if (next.endsOn && next.endsOn < start) return null;
  return pastChanges(t, next, start) ? start : null;
}
const endAt = (t, start) => { const end = addDays(start, -1); return t.endsOn && t.endsOn < end ? t.endsOn : end; };

const weekly = (t, next) => isPerWeek(t) && isPerWeek(next);
/** The day it starts for the new people; null: no past to keep. A week is judged whole. */
export function handAt(t, next, today, doneToday) {
  const start = weekly(t, next) ? startOfWeek(today) : stopFrom(today, doneToday, today);
  if (next.endsOn && next.endsOn < start) return null;
  for (let d = t.date; d < start; d = addDays(d, 1)) if (occursOn(t, d)) return start;
  return null;
}

/** docs/logic-rules.md › Parts of a series. */
export const seriesOf = (t) => t.series || t.id;
export const halvesOf = (tasks, t) => (isRecurring(t) ? tasks.filter((x) => x === t || (isRecurring(x) && !x.archived && !t.archived && seriesOf(x) === seriesOf(t))) : [t]);
export const latestHalf = (list) => list.reduce((a, b) => { const x = a.endsOn || '9999', y = b.endsOn || '9999'; return y > x || (y === x && b.date > a.date) ? b : a; });
export const halfOn = (list, k) => list.find((x) => occursOn(x, k)) || latestHalf(list);
/** `cut`: the parts that keep the days before `start`. */
export const cutAt = (list, start = null) => ({ gone: list.filter((x) => !start || x.date >= start), cut: list.filter((x) => start && x.date < start && !(x.endsOn && x.endsOn < start)) });

/** Fields that start a repeat on `start` and keep its rhythm (every 3 days, the 31st, the 2nd Tuesday). */
export function startFields(t, start) {
  if (t.date >= start) return {};
  const { type } = t.recur;
  if (['interval', 'monthly', 'nthDay', 'yearly'].includes(type)) {
    const first = nextOn({ date: t.date, recur: t.recur }, start);
    return ['monthly', 'yearly'].includes(type) && first.slice(8) !== t.date.slice(8) ? { clearedBefore: start } : { date: first };
  }
  return { date: start, ...(type === 'weekly' && !t.recur.days?.length ? { recur: { ...t.recur, days: [dow(t.date)] } } : {}) };
}

export function nextOn(t, from) {
  for (let d = from, i = 0; i < 400; d = addDays(d, 1), i++) if (occursOn(t, d)) return d;
  return from;
}

export function nextText(t, today = todayKey()) {
  const out = [];
  for (let k = t.date >= today ? addDays(t.date, 1) : today, i = 0; i < 4400 && out.length < 3 && !(t.endsOn && k > t.endsOn); k = addDays(k, 1), i++) if (occursOn(t, k)) out.push(k);
  const far = t.recur.type === 'yearly';
  return out.length ? `Next: ${out.map((k) => fmt(k, far ? { year: 'numeric', month: 'short', day: 'numeric' } : { weekday: 'short', month: 'short', day: 'numeric' })).join(' · ')}` : '';
}

export function editTask(s, id, data, { today, now, newId, keep = false }) {
  const x = s.tasks.find((t) => t.id === id);
  if (!x) return;
  const old = JSON.parse(JSON.stringify(x)), next = { ...old, ...data };
  const wasRepeat = isRecurring(old), repeats = isRecurring(next);
  const save = (fields = {}, drop = []) => {
    Object.assign(x, data, fields, { updatedAt: now });
    for (const f of drop) delete x[f];
    if (!x.endsOn) delete x.endsOn;
  };
  if (!wasRepeat && repeats && old.done) {
    // Finished, then made to repeat: that day stays done and the repeat goes on after it.
    const day = old.doneOn || old.date, bare = { ...next, done: false, doneDates: {}, exceptions: [] };
    const gone = ['doneOn', 'completedAt', 'lateOf', 'earlyOf', 'earlyFrom', 'missedDates', 'doneAt', 'clearedBefore', 'coverOf'];
    for (const f of gone) delete bare[f];
    const start = day >= today ? addDays(day, 1) : today;
    const carry = day === today && !old.lateOf && !old.earlyOf && occursOn(bare, day);
    if (!carry) s.tasks.push({ ...old, id: newId });
    save({ done: false, exceptions: [], doneDates: carry ? { [day]: true } : {} }, gone);
    if (carry && old.completedAt) x.doneAt = { [day]: old.completedAt };
    Object.assign(x, startFields(x, carry ? day : start));
    return;
  }
  const start = keep && wasRepeat ? splitAt(old, next, today, isTaskDone(old, today)) : null;
  if (!start) {
    if ('date' in data && data.date !== old.date) { delete x.doneOn; delete x.earlyFrom; }
    save({}, !wasRepeat && repeats ? ['coverOf'] : []);
    return;
  }
  const past = { ...old, ...part(old, (d) => d < start), id: newId, series: seriesOf(old), endsOn: endAt(old, start) };
  s.tasks.push(past);
  for (const y of s.tasks) for (const f of ['lateOf', 'earlyOf']) if (y[f]?.id === id && y[f].date < start) y[f] = { ...y[f], id: newId };
  save(part(old, (d) => d >= start));
  if (repeats) { delete x.clearedBefore; Object.assign(x, startFields(x, start)); return; }
  // No repeat now: the next one is left, unless a day was picked.
  if (x.date === old.date && x.date < start) x.date = nextOn({ ...old, endsOn: undefined }, start);
  x.doneDates = {}; x.exceptions = [];
  for (const f of ['doneAt', 'missedDates', 'clearedBefore', 'alsoDone', 'lentDays']) delete x[f];
}
