// A shared task's past, on the own list and in the household, counts once.
import { toKey } from './dates.js';
import { isPerWeek, isRecurring, isTaskDone, lapsed } from './logic.js';
import { seriesOf } from './taskEdit.js';

const SHARE_MS = 60000;
const type = (t) => t.recur?.type || 'none';

/** Item id → { t: the own task, key: its series, cut: the day it was shared }. */
export function sharedTasks(st, m, named = false) {
  const out = new Map(), old = m ? st.tasks.filter((t) => t.archived && t.archivedOn && !t.passedTo) : [];
  for (const t of old) {
    let best = null, near = Infinity;
    for (const it of m.items.values()) {
      const f = it.fields, gap = t.updatedAt - f.createdAt;
      if (it.kind !== 'task' || out.has(it.id) || (named && f.title !== t.title)) continue;
      const same = f.title === t.title, soon = gap >= 0 && gap < SHARE_MS;
      if (!soon && !(same && f.date === t.date && type(f) === type(t) && Number.isFinite(f.createdAt) && toKey(new Date(f.createdAt)) === t.archivedOn)) continue;
      const rank = (same ? 0 : SHARE_MS) + (soon ? gap : SHARE_MS);
      if (rank < near) { best = it; near = rank; }
    }
    // Picked first: one shared from that day on has no past there, and mustn't be taken for another item.
    if (best && !(isRecurring(t) && best.fields.date >= t.archivedOn)) out.set(best.id, { t, key: seriesOf(best.fields), cut: t.archivedOn });
  }
  return out;
}
export const hiddenDay = (p, k, done) => k < p.cut && (isTaskDone(p.t, k) || (!done && lapsed({ ...p.t, archived: false }, k, p.cut)));

/** The own row stays, unless only the household's was done or is still open. */
export function countOnce(own, house, shared) {
  if (!shared.size) return;
  const byOwn = new Map([...shared.values()].map((p) => [p.t.id, p])), mine = new Map(), series = new Map([...shared.values()].map((p) => [seriesOf(p.t), p.key]));
  for (const r of own.rows) { const p = byOwn.get(r.id); if (!p && series.has(r.key)) r.key = series.get(r.key); if (p) { r.key = p.key; mine.set(`${p.key} ${r.k}`, r); } }
  const cut = new Map([...shared.values()].map((p) => [p.key, p])), drop = new Set();
  house.rows = house.rows.filter((r) => {
    const p = !r.gone && cut.get(r.key), r0 = p && mine.get(`${r.key} ${r.k}`);
    if (!p) return true;
    if (r.each && r.to !== r0?.to) return true; // another person's part
    if (!r0) return !(r.st === 'missed' && r.k < p.cut);
    if (r0.by.length || r.st === 'missed') return false;
    drop.add(r0);
    return true;
  });
  own.rows = own.rows.filter((r) => !drop.has(r));
  own.tracks = own.tracks.filter((x) => {
    const p = byOwn.get(x.t.id);
    if (!p || !isPerWeek(x.t)) return true;
    house.tracks.push({ ...x, key: p.key, each: false });
    return false;
  });
}

export function foldBack(own, st) {
  const back = new Map(st.tasks.filter((t) => !t.archived && t.title).map((t) => [t.id, { id: t.id, kind: 'task', fields: t }])), shared = sharedTasks(st, { items: back }, true);
  if (!shared.size) return own;
  const now = { rows: own.rows.filter((r) => shared.has(r.id)), tracks: own.tracks.filter((x) => shared.has(x.t.id)) }, was = { rows: own.rows.filter((r) => !shared.has(r.id)), tracks: own.tracks.filter((x) => !shared.has(x.t.id)) };
  countOnce(was, now, shared);
  for (const x of now.tracks) x.each = true;
  return { rows: [...was.rows, ...now.rows], tracks: [...was.tracks, ...now.tracks] };
}
export function dropTaken(rows) {
  const days = new Map();
  for (const r of rows) if (!r.gone && !r.hh && r.by.length) days.set(r.k, [...(days.get(r.k) || []), r]);
  return rows.filter((g) => {
    const r = g.gone && days.get(g.k)?.find((x) => (x.at ? x.at === g.at : x.title === g.title && x.by.includes(g.by[0])));
    if (r) r.by = g.by;
    return !r;
  });
}
