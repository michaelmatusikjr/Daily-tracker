// Household hand-offs in the model: a yes not written yet, and one week's count.
import { addDays, startOfWeek, toKey } from './dates.js';
import { isPerWeek, isRecurring, occursOn } from './logic.js';
import { turnOf } from './turns.js';

export const maxKey = (a, b) => (a > b ? a : b);
/** All days of the weeks a..b touches. */
export function weeksOf(a, b = a) {
  const out = [], end = addDays(startOfWeek(b), 6);
  for (let d = startOfWeek(a); d <= end && out.length < 120; d = addDays(d, 1)) out.push(d);
  return out;
}
/** A repeating task that is one person's alone: `from`'s days go to a copy. */
export const loneOf = (mode, who, fields, from) => mode !== 'rotate' && who.length === 1 && who[0] === from && isRecurring(fields);
/** `from`'s days in a..b: their turns, or the days the task happens; never one that's done. */
export function daysIn(m, it, from, a, b, n = 999) {
  const out = [];
  for (let d = a, i = 0; i < 400 && d <= b && out.length < n; d = addDays(d, 1), i++) {
    if (!occursOn(it.fields, d) || dayDone(m, it.id, d)) continue;
    if (it.mode !== 'rotate' || turnOf(m, it, d) === from) out.push(d);
  }
  return out;
}
const dayDone = (m, id, d) => { const e = m.done.get(id)?.get(d); return !!e && !!(e.any || e.only || Object.keys(e.per).length); };
/** The copy's fields for `days`; a times-a-week copy lasts to `end`. */
export function copyFields(f, id, days, one, end = null) {
  const first = days[0], last = isPerWeek(f) && end ? end : days[days.length - 1];
  const { exceptions, alsoDone: _a, lentDays: _l, clearedBefore: _c, id: _i, endsOn: _e, coverOf, ...rest } = f;
  if (one && !isPerWeek(f)) return { ...rest, date: first, recur: { type: 'none', days: [], interval: 2 } };
  const ex = (exceptions || []).filter((d) => d >= first && d <= last);
  return { ...rest, date: first, endsOn: f.endsOn && f.endsOn < last ? f.endsOn : last, coverOf: coverOf || id, ...(ex.length ? { exceptions: ex } : {}) };
}

/** In the order they were accepted, for showing and for writing. */
export const acceptedOf = (m) => [...m.fasks.values()].filter((x) => x.state === 'accepted').sort((a, b) => a.okAt - b.okAt || (a.id < b.id ? -1 : 1));
/**
 * Shows each accepted request as done until an owner's phone has written it: the result must be what
 * famHandOff.js applyHandOff saves, or things would move twice. → { raw: the items as stored, due: requests still to write, virtual: copies not stored yet }.
 */
export function applyAccepted(m) {
  const raw = new Map(), due = new Set(), virtual = new Set();
  const set = (it) => { const was = m.items.get(it.id); if (was && !raw.has(it.id)) raw.set(it.id, was); m.items.set(it.id, it); };
  for (const x of acceptedOf(m)) {
    const it = m.items.get(x.item), from = x.author, to = x.to, a = maxKey(x.start, toKey(new Date(x.okAt)));
    const mine = !it && x.task && to === m.me ? { id: x.item, kind: 'task', mode: 'only', who: [from], fields: { ...x.task, id: x.item }, loc: from, author: from, also: null, hh: false, followers: null, rev: 0 } : null;
    const src = it || mine;
    if (!src || src.kind !== 'task' || !src.who.includes(from)) continue;
    const saved = x.how !== 'all' && src.mode !== 'rotate' && m.items.has(x.id); // the copy is stored, maybe not yet the days off the original
    if (saved && !it) continue;
    if (x.how === 'all') {
      if (src.who.includes(to)) continue;
      const swap = (list) => list.filter((p) => m.people.has(p)).map((p) => (p === from ? to : p)); // as saveItem stores it
      const rot = src.mode === 'rotate' ? { rot: nextRot(src, a, swap(src.order || src.who)), order: swap(src.order || src.who) } : {};
      set({ ...src, who: swap(src.who), ...rot, ...(src.mode === 'only' ? { loc: to === m.me ? 'own' : to } : {}) });
    } else if (src.mode === 'rotate') {
      if (!src.who.includes(to)) continue;
      const days = daysIn(m, src, from, a, x.end || x.start);
      if (!days.length) continue;
      set({ ...src, rot: { ...src.rot, swaps: { ...src.rot.swaps, ...Object.fromEntries(days.map((d) => [d, to])) } } });
    } else {
      const days = loneOf(src.mode, src.who, src.fields, from) ? daysIn(m, src, from, a, x.end || x.start) : [];
      if (!days.length) continue;
      if (it) set({ ...it, fields: { ...it.fields, exceptions: [...new Set([...(it.fields.exceptions || []), ...days])].sort() } });
      if (!saved) virtual.add(x.id);
      if (!saved) m.items.set(x.id, { ...src, id: x.id, mode: 'anyone', who: [to], fields: { ...copyFields(src.fields, x.item, days, x.how === 'one', x.end || null), id: x.id }, loc: 'items', also: null, hh: false, rev: 0 });
    }
    due.add(x.id);
  }
  return { raw, due, virtual };
}
/** Take turns with other people in it start over on `day`; days before keep their turns. */
export function nextRot(it, day, order) {
  const prev = [...(it.rot.prev || []), { from: it.rot.from, who: it.order || it.who }].filter((x) => x.from < day).slice(-6);
  const sw = Object.entries(it.rot.swaps || {}).filter(([d, a]) => d >= day && order.includes(a));
  return { from: day, ...(prev.length ? { prev } : {}), ...(sw.length ? { swaps: Object.fromEntries(sw) } : {}) };
}

/** Who handed off a household copy. */
export const giverOf = (m, id) => m.fasks.get(id)?.author || m.hoffs.get(id)?.[0]?.from || null;
/** The giver's days for `id`: the latest row by the giver or an owner. */
export const wkDays = (m, id, from) => m.wk?.get(id)?.find((x) => x.w === from || m.owners.has(x.w))?.days || [];
/** Always later than the row it replaces: phones' clocks differ, and a row that can't win would be written over and over. */
export const wkRow = (m, id, days) => ({ days, at: Math.max(Date.now(), (m.wk?.get(id)?.[0]?.at || 0) + 1) });
export const itemDays = (m, id) => [...(m.done.get(id)?.keys() || [])].filter((d) => dayDone(m, id, d));
/** A times-a-week task and its copies count each other's days (logic.js alsoDone, lentDays). */
export function linkWeeks(m) {
  const groups = new Map();
  for (const it of m.items.values()) if (it.fields.coverOf && isPerWeek(it.fields)) (groups.get(it.fields.coverOf) || groups.set(it.fields.coverOf, []).get(it.fields.coverOf)).push(it);
  for (const [id, copies] of groups) {
    const orig = m.items.get(id), root = orig && isPerWeek(orig.fields) ? itemDays(m, id) : [];
    const put = (it, also, lent) => { m.items.set(it.id, { ...it, fields: { ...it.fields, ...(also.length ? { alsoDone: also } : {}), ...(lent.length ? { lentDays: lent } : {}) } }); };
    const uniq = (list) => [...new Set(list)].sort();
    const span = (c) => { const { date, endsOn } = c.fields; return [date, endsOn || date]; };
    for (const c of copies) {
      const [a, b] = span(c), days = new Set(weeksOf(a, b)), giver = giverOf(m, c.id);
      const others = [...root, ...(giver ? wkDays(m, c.id, giver) : []), ...copies.filter((y) => y !== c).flatMap((y) => itemDays(m, y.id))];
      put(c, uniq(others.filter((d) => days.has(d))), [...days].filter((d) => d < a || d > b));
    }
    if (orig && isPerWeek(orig.fields)) put(orig, uniq(copies.flatMap((c) => itemDays(m, c.id))), uniq(copies.flatMap((c) => { const [a, b] = span(c); return weeksOf(a, b).filter((d) => d >= a && d <= b); })));
  }
}
