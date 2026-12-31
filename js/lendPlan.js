// Hand-offs in the model: a yes not written yet, one week’s count.
import { addDays, startOfWeek, toKey } from './dates.js';
import { endFields, isPerWeek, isRecurring, occursOn, stopFrom } from './logic.js';
import { handAt, latestHalf, seriesOf, startFields } from './taskEdit.js';
import { turnOf } from './turns.js';

export const maxKey = (a, b) => (a > b ? a : b);
export function weeksOf(a, b = a) {
  const out = [], end = addDays(startOfWeek(b), 6);
  for (let d = startOfWeek(a); d <= end && out.length < 120; d = addDays(d, 1)) out.push(d);
  return out;
}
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
export function copyFields(f, id, days, one, end = null) {
  const first = days[0], last = isPerWeek(f) && end ? end : days[days.length - 1];
  const { exceptions, alsoDone: _a, lentDays: _l, clearedBefore: _c, id: _i, endsOn: _e, series: _s, coverOf, ...rest } = f;
  if (one && !isPerWeek(f)) return { ...rest, date: first, recur: { type: 'none', days: [], interval: 2 }, coverOf: coverOf || id };
  const ex = (exceptions || []).filter((d) => d >= first && d <= last);
  return { ...rest, date: first, endsOn: f.endsOn && f.endsOn < last ? f.endsOn : last, coverOf: coverOf || id, ...(ex.length ? { exceptions: ex } : {}) };
}

/** The part of the chore request `x` is about now: it may have changed since. */
export function askedPart(m, x) {
  const it = m.items.get(x.item) || null, root = it ? seriesOf(it.fields) : x.task?.series || x.item;
  const parts = [...m.items.values()].filter((y) => y.kind === 'task' && isRecurring(y.fields) && seriesOf(y.fields) === root);
  if (!parts.length) return it;
  return (x.how === 'one' && parts.find((y) => occursOn(y.fields, x.start))) || parts.find((y) => y.fields === latestHalf(parts.map((z) => z.fields)));
}
/** From now on, from `day`: null: nothing left to give; start null: it has no days before. */
function yesFrom(m, it, from, to, day) {
  const f = it.fields, e = m.done.get(it.id)?.get(day);
  if (it.mode === 'rotate' || !isRecurring(f)) return { start: null };
  const others = e ? [e.only?.target, e.any && (e.any.by || e.any.author), ...Object.keys(e.per)].filter((a) => a && a !== to) : []; // done by `to` since the yes: theirs
  const did = it.mode === 'everyone' ? others.includes(from) : others.length > 0;
  return f.endsOn && f.endsOn < stopFrom(day, did, day) ? null : { start: handAt(f, f, day, did) };
}

export function cameTrue(m, x) {
  const it = askedPart(m, x);
  if (m.items.has(x.id) || !it) return true; // no chore at all: deleted, or still on its way
  if (it.mode !== 'rotate' || x.how === 'all') return it.who.includes(x.to);
  for (let d = x.start; d <= (x.end || x.start); d = addDays(d, 1)) if (turnOf(m, it, d) === x.to) return true;
  return false;
}

/** In the order they were accepted. */
export const acceptedOf = (m) => [...m.fasks.values()].filter((x) => x.state === 'accepted').sort((a, b) => a.okAt - b.okAt || (a.id < b.id ? -1 : 1));
/** The result must be what famHandOff.js applyHandOff saves, or things would move twice.
 * raw: items as stored; due: requests still to write (item, start); virtual: not stored yet. */
export function applyAccepted(m) {
  const raw = new Map(), due = new Map(), virtual = new Set();
  const set = (it) => { const was = m.items.get(it.id); if (was && !raw.has(it.id)) raw.set(it.id, was); m.items.set(it.id, it); };
  for (const x of acceptedOf(m)) {
    const it = askedPart(m, x), from = x.author, to = x.to, a = maxKey(x.start, toKey(new Date(x.okAt)));
    const mine = !it && x.task && to === m.me ? { id: x.item, kind: 'task', mode: 'only', who: [from], fields: { ...x.task, id: x.item }, loc: from, author: from, also: null, hh: false, followers: null, rev: 0 } : null;
    const src = it || mine;
    if (!src || src.kind !== 'task' || !holds(src, from, x.how)) continue;
    const saved = x.how !== 'all' && src.mode !== 'rotate' && m.items.has(x.id);
    if (saved && !it) continue;
    if (x.how === 'all') {
      const yes = src.who.includes(to) ? null : yesFrom(m, src, from, to, a), start = yes?.start;
      if (!yes) continue;
      const swap = (list) => list.filter((p) => m.people.has(p)).map((p) => (p === from ? to : p));
      const rot = src.mode === 'rotate' ? { rot: nextRot(src, a, swap(src.order || src.who)), order: swap(src.order || src.who) } : {};
      let fields = src.fields;
      if (start) {
        const root = seriesOf(fields), days = m.done.get(src.id), before = [...(days || [])].filter(([d]) => d < start);
        fields = { ...fields, ...startFields(fields, start) };
        if (!('clearedBefore' in startFields(src.fields, start))) delete fields.clearedBefore;
        if (it && !m.items.has(x.id)) { m.items.set(x.id, { ...src, id: x.id, fields: { ...src.fields, ...endFields(src.fields, start), id: x.id, series: root }, rev: 0 }); virtual.add(x.id); }
        if (it && before.length) { m.done.set(x.id, new Map([...(m.done.get(x.id) || []), ...before])); for (const [d] of before) days.delete(d); }
      }
      set({ ...src, fields, who: swap(src.who), ...rot, ...(src.mode === 'only' ? { loc: to === m.me ? 'own' : to } : {}) });
      due.set(x.id, { item: src.id, start });
      continue;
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
      if (!saved) m.items.set(x.id, { ...src, id: x.id, mode: 'anyone', who: [to], fields: { ...copyFields(src.fields, src.id, days, x.how === 'one', x.end || null), id: x.id }, loc: 'items', also: null, hh: false, rev: 0 });
    }
    due.set(x.id, { item: src.id });
  }
  return { raw, due, virtual };
}
/** A given turn can't be passed on for good. */
export const holds = (it, aid, how) => it.who.includes(aid) || (it.mode === 'rotate' && how !== 'all');
/** Given turns stay, except to someone who stopped taking turns. */
export function keepSwaps(swaps, day, was, now) {
  const kept = Object.entries(swaps || {}).filter(([d, a]) => d >= day && (now.includes(a) || !was.includes(a)));
  return kept.length ? { swaps: Object.fromEntries(kept) } : {};
}
export function nextRot(it, day, order) {
  const prev = [...(it.rot.prev || []), { from: it.rot.from, who: it.order || it.who }].filter((x) => x.from < day).slice(-6);
  return { from: day, ...(prev.length ? { prev } : {}), ...keepSwaps(it.rot.swaps, day, it.who, order) };
}

export const giverOf = (m, id) => m.fasks.get(id)?.author || m.hoffs.get(id)?.[0]?.from || null;
/** The giver's days for `id`: the latest row by the giver or an owner. */
export const wkDays = (m, id, from) => m.wk?.get(id)?.find((x) => x.w === from || m.owners.has(x.w))?.days || [];
/** Later than the row it replaces, or with differing clocks it would be rewritten forever. */
export const wkRow = (m, id, days) => ({ days, at: Math.max(Date.now(), (m.wk?.get(id)?.[0]?.at || 0) + 1) });
export const itemDays = (m, id) => [...(m.done.get(id)?.keys() || [])].filter((d) => dayDone(m, id, d));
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
