// A person's household habits next to their own, in the shape the habit numbers read.
import { addDays } from './dates.js';

/** `st` with the household habits `aid` is on, their check-offs as logs. Days they sit out are paused. */
export function withHouseHabits(st, m, aid) {
  if (!m || !aid) return st;
  const habits = [], logs = {};
  for (const it of m.items.values()) {
    if (it.kind !== 'habit' || !it.who.includes(aid)) continue;
    const log = {}, out = [];
    for (const [k, e] of m.done.get(it.id) || []) {
      const n = it.mode === 'only' ? e.only?.n : it.mode === 'everyone' ? e.per[aid]?.n : (e.any || (it.also || it.who.length === 1 ? e.only : null))?.n;
      if (n > 0) log[k] = n; else if (e.off?.has(aid)) out.push({ from: k, to: addDays(k, 1) });
    }
    habits.push({ ...it.fields, id: it.id, archived: false, order: 1e6 + (it.fields.order || 0), hh: true, ...(out.length ? { paused: [...(it.fields.paused || []), ...out] } : {}) });
    logs[it.id] = log;
  }
  return habits.length ? { ...st, habits: [...st.habits, ...habits], logs: { ...st.logs, ...logs } } : st;
}
