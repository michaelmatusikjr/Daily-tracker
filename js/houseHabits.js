// Household habits
import { addDays, toKey } from './dates.js';
import { habitStart } from './logic.js';

export function habitFrom(m, it, aid) {
  const day = it.fields.createdAt, joined = m.people?.get(aid)?.joined;
  return it.since?.[aid] || (joined > day ? joined : day);
}
export const gapsOf = (it, aid) => it.gaps?.[aid] || [];
export const inGap = (it, aid, k) => gapsOf(it, aid).some((r) => k >= r.from && !(r.to && k >= r.to));
/** Someone put back keeps their first day; no `to`: still off. */
export function spansFor(it, people, first, today, didToday, own = null) {
  const since = { ...it?.since, ...own }, gaps = { ...it?.gaps };
  if (it) {
    for (const a of it.who) if (!people.includes(a)) {
      const from = didToday(a) ? addDays(today, 1) : today;
      if (since[a] >= from) delete gaps[a]; else gaps[a] = [...gapsOf(it, a).filter((r) => r.to), { from }].slice(-12);
    }
    for (const a of people) if (!it.who.includes(a)) {
      const open = gapsOf(it, a).find((r) => !r.to);
      if (!open) { since[a] = first; delete gaps[a]; continue; }
      gaps[a] = [...gapsOf(it, a).filter((r) => r.to), ...(open.from < today ? [{ from: open.from, to: first }] : [])];
      if (!gaps[a].length) delete gaps[a];
    }
  }
  for (const a of Object.keys(since)) if (!people.includes(a) && !gaps[a]) delete since[a];
  return { ...(Object.keys(since).length ? { since } : {}), ...(Object.keys(gaps).length ? { gaps } : {}) };
}
const openGap = (it, a) => gapsOf(it, a).some((r) => !r.to);
/** Kept for past days only. */
export const isOver = (it) => it.kind === 'habit' && it.who.length > 0 && it.who.every((a) => openGap(it, a));
/** What stays when `me` makes it their own; null: no one else ever did it. */
export function othersPast(it, me, today, ticksOf) {
  const { since = {}, gaps = {} } = spansFor(it, [], today, today, (a) => ticksOf(a).includes(today));
  delete since[me]; delete gaps[me];
  const who = Object.keys(gaps).filter((a) => openGap({ gaps }, a));
  return who.some((a) => ticksOf(a).length) ? { who, since, gaps } : null;
}
/** What `it` was before it was shared; without `sharedAs`, by name and day archived. */
export const sharedFrom = (st, it) => st.habits.find((h) => h.archived && !h.off?.some((r) => !r.to) && (h.sharedAs ? h.sharedAs === it.id : h.name === it.fields.name && h.updatedAt && toKey(new Date(h.updatedAt)) === it.fields.createdAt));
/** Its check-offs from before `carriedFrom`: later ones went along. */
export const oldLog = (st, was) => Object.fromEntries(Object.entries(st.logs[was.id] || {}).filter(([k]) => !was.carriedFrom || k < was.carriedFrom));
/** Whose it was on day `k`: people taken off, too. */
export function peopleThen(m, it, k) {
  if (it.kind !== 'habit' || it.mode !== 'everyone') return isOver(it) && it.who.every((a) => inGap(it, a, k)) ? [] : it.who;
  const did = (a) => m.done.get(it.id)?.get(k)?.per[a]?.n > 0, off = Object.keys(it.gaps || {}).filter((a) => !it.who.includes(a) && (m.people.has(a) || m.past?.has(a)));
  const then = [...it.who, ...off].filter((a) => !inGap(it, a, k) && (k >= toKey(new Date()) || !(k < it.since?.[a]) || did(a)));
  const here = (a) => !(k < habitFrom(m, it, a));
  return then.some(here) ? then.filter((a) => here(a) || did(a)) : then; // none had joined yet
}

/** Days they sit out are paused. */
export function withHouseHabits(st, m, aid) {
  if (!m || !aid) return st;
  const habits = [], logs = {};
  for (const it of m.items.values()) {
    const gaps = gapsOf(it, aid), gone = !it.who.includes(aid) || openGap(it, aid);
    if (it.kind !== 'habit' || (gone && !gaps.some((r) => !r.to))) continue;
    const was = sharedFrom(st, it), first = was ? habitStart(st, was) : habitFrom(m, it, aid), log = was ? oldLog(st, was) : {}, out = [...(was?.paused || []), ...(was?.off || [])];
    for (const [k, e] of m.done.get(it.id) || []) {
      if (inGap(it, aid, k)) continue;
      const r = it.mode === 'only' ? (gone && (e.only?.did || e.only?.target) !== aid ? null : e.only) : it.mode === 'everyone' ? e.per[aid] : e.any || (it.also || it.who.length === 1 ? e.only : null);
      if (r?.n > 0) { if (k >= first || it.mode === 'everyone' || (r.by || r.author) === aid) log[k] = r.n; } else if (e.off?.has(aid)) out.push({ from: k, to: addDays(k, 1) });
    }
    habits.push({ ...it.fields, id: it.id, createdAt: first, archived: gone, ...(gaps.length ? { off: gaps } : {}), order: 1e6 + (it.fields.order || 0), hh: true, ...(out.length ? { paused: [...(it.fields.paused || []), ...out] } : {}) });
    logs[it.id] = log;
  }
  return habits.length ? { ...st, habits: [...st.habits, ...habits], logs: { ...st.logs, ...logs } } : st;
}
