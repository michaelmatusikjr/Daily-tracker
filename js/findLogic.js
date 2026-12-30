// Finding things by name, pure.
import { carriedTasks, isPerWeek, isRecurring, isTaskDone, lastOccurrence, missedOn, occursOn, perWeekTimes, scheduleLabel } from './logic.js';
import { nextDay } from './guide/aheadLogic.js';
import { latestHalf, seriesOf } from './taskEdit.js';
import { addDays, fmt, fmtDateShort, weekdayLabels } from './dates.js';

const plain = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').replace(/[’‘]/g, "'").toLowerCase();
const wordsOf = (q) => plain(q).split(/\s+/).filter(Boolean);
/** 3: starts a word of the name. 2: in the name. 1: some of it only in the notes. 0: not here. */
export function rank(q, name, notes = '') {
  const words = wordsOf(q), n = plain(name), all = `${n}\n${plain(notes)}`;
  if (!words.length || !words.every((w) => all.includes(w))) return 0;
  if (!words.every((w) => n.includes(w))) return 1;
  return words.every((w) => ` ${n}`.includes(` ${w}`)) ? 3 : 2;
}
export function noteText(q, name, notes) {
  const text = String(notes).replace(/\s+/g, ' ').trim(), low = plain(text), w = wordsOf(q).find((x) => !plain(name).includes(x) && low.includes(x));
  const at = Math.max(0, low.indexOf(w)), from = at < 24 ? 0 : text.lastIndexOf(' ', at - 12) + 1, cut = text.slice(from, from + 60);
  return `Note: ${from ? '…' : ''}${cut}${from + 60 < text.length ? '…' : ''}`;
}
const far = (k, today) => k < addDays(today, -300) || k > addDays(today, 330);
const short = (k, today) => (far(k, today) ? fmt(k, { month: 'short', day: 'numeric', year: 'numeric' }) : fmtDateShort(k));
const day = (k, today) => (far(k, today) ? short(k, today) : fmt(k, { weekday: 'short', month: 'short', day: 'numeric' }));

/** `late`: the open day it is still due from. `last`: the day it was last done. `k`: the day its card opens on. */
export function taskWords(t, { late = null, last = null, today }) {
  if (!isRecurring(t)) {
    if (t.done) return { small: `Done ${short(last || t.doneOn || t.date, today)}`, over: true, k: t.doneOn || t.date };
    if (t.missedDates?.[t.date]) return { small: `Missed ${short(t.date, today)}`, over: true, k: t.date };
    return { small: t.date < today ? `Late, from ${short(t.date, today)}` : t.date === today ? 'Today' : day(t.date, today), warn: t.date < today, over: false, k: t.date };
  }
  const open = occursOn(t, today) && !isTaskDone(t, today) && !missedOn(t, today, today), next = late || (open ? today : nextDay(t, today, (k) => !isTaskDone(t, k)));
  const when = late ? `Late, from ${short(late, today)}` : !next ? 'Ended' : isPerWeek(t) ? `${perWeekTimes(t)} times a week` : next === today ? 'Today' : `Next ${day(next, today)}`;
  return { small: [when, last && `last done ${short(last, today)}`].filter(Boolean).join(' · '), warn: !!late, over: !next, k: next || lastOccurrence(t, t.endsOn || today) || t.date };
}
const row = (q, kind, id, title, notes, item, w) => {
  const r = rank(q, title, notes);
  return r && { kind, id, title, item, r, ...w(), ...(r === 1 ? { note: noteText(q, title, notes) } : {}) };
};
const habitWords = (hb) => ({ small: [scheduleLabel(hb, weekdayLabels('short')), hb.archived && 'archived'].filter(Boolean).join(' · '), k: hb.archived ? '1' : '0' });

/** Your own. A repeat that was changed along the way is one row. `lastOf(t)`: the day it was last done, or null. */
export function ownRows(st, q, today, lastOf) {
  const ids = new Set(st.tasks.map((t) => t.id)), series = new Map(), carried = new Map(carriedTasks(st, today).map((x) => [x.t.id, x.k])), out = [];
  for (const t of st.tasks) {
    if (t.archived || (t.lateOf && ids.has(t.lateOf.id))) continue;
    const key = isRecurring(t) ? seriesOf(t) : `one:${t.id}`;
    series.set(key, [...(series.get(key) || []), t]);
  }
  for (const parts of series.values()) {
    const now = latestHalf(parts), t = parts.find((x) => carried.has(x.id)) || now;
    out.push(row(q, 'task', t.id, now.title, now.notes, now, () => taskWords(t, { late: carried.get(t.id), last: isRecurring(t) ? lastOf(t) : null, today })));
  }
  for (const hb of st.habits) out.push(row(q, 'habit', hb.id, hb.name, '', hb, () => habitWords(hb)));
  return out.filter(Boolean);
}
/** items: `days`: when it was done; `who`: the one person it is for; `late`: { id, k }, an open day carried over, and its part. */
export function familyRows(items, q, today) {
  return items.map((x) => {
    const f = x.item, more = (w) => ({ ...w, small: `${w.small} · ${x.whose}`, who: x.who });
    if (x.kind === 'habit') return row(q, 'family', x.id, f.name, '', f, () => ({ ...more(habitWords(f)), habit: true }));
    const t = isRecurring(f) ? { ...f, doneDates: Object.fromEntries(x.days.map((k) => [k, true])) } : { ...f, done: x.days.length > 0 };
    return row(q, 'family', x.late?.id || x.id, f.title, f.notes, f, () => more(taskWords(t, { late: x.late?.k || null, last: x.last, today })));
  }).filter(Boolean);
}
export const GROUPS = ['Tasks', 'Habits', 'Finished'];
export function sortRows(rows) {
  const at = (x) => (x.kind === 'habit' || x.habit ? 1 : x.over ? 2 : 0);
  return rows.map((x) => ({ ...x, group: GROUPS[at(x)] })).sort((a, b) => at(a) - at(b) || b.r - a.r || (at(a) === 2 ? b.k.localeCompare(a.k) : a.k.localeCompare(b.k)) || a.title.localeCompare(b.title));
}
