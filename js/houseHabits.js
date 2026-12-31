// A person's household habits next to their own, in the shape the habit numbers read.
import { addDays, toKey } from './dates.js';
import { habitStart } from './logic.js';

/** The day habit `it` starts for `aid`: the stored one, or the habit's own but none before they joined the household. */
export function habitFrom(m, it, aid) {
  const day = it.fields.createdAt, joined = m.people?.get(aid)?.joined;
  return it.since?.[aid] || (joined > day ? joined : day);
}
/** The own habit that `it` was before it was shared; it is archived that day. */
const sharedFrom = (st, it) => st.habits.find((h) => h.archived && !h.off?.some((r) => !r.to) && h.name === it.fields.name && h.updatedAt && toKey(new Date(h.updatedAt)) === it.fields.createdAt);

/** `st` with the household habits `aid` is on, their check-offs as logs. Days they sit out are paused. */
export function withHouseHabits(st, m, aid) {
  if (!m || !aid) return st;
  const habits = [], logs = {};
  for (const it of m.items.values()) {
    if (it.kind !== 'habit' || !it.who.includes(aid)) continue;
    const was = sharedFrom(st, it), first = was ? habitStart(st, was) : habitFrom(m, it, aid), log = { ...(was && st.logs[was.id]) }, out = [...(was?.paused || []), ...(was?.off || [])];
    for (const [k, e] of m.done.get(it.id) || []) {
      const r = it.mode === 'only' ? e.only : it.mode === 'everyone' ? e.per[aid] : e.any || (it.also || it.who.length === 1 ? e.only : null);
      if (r?.n > 0) { if (k >= first || it.mode === 'everyone' || (r.by || r.author) === aid) log[k] = r.n; } else if (e.off?.has(aid)) out.push({ from: k, to: addDays(k, 1) });
    }
    habits.push({ ...it.fields, id: it.id, createdAt: first, archived: false, order: 1e6 + (it.fields.order || 0), hh: true, ...(out.length ? { paused: [...(it.fields.paused || []), ...out] } : {}) });
    logs[it.id] = log;
  }
  return habits.length ? { ...st, habits: [...st.habits, ...habits], logs: { ...st.logs, ...logs } } : st;
}
