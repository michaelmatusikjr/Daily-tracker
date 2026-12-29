// Household history (via family.js).
import { turnOf, coverOf } from './turns.js';
import { model, anyRec, single, writerOf, taskName, doneBy, isHousehold } from './family.js';

export function history() {
  const m = model();
  if (!m) return null;
  const owner = m.role === 'owner';
  const nameOf = (aid) => m.people.get(aid)?.name || 'Someone';
  const out = [];
  for (const [id, days] of m.done) {
    const it = m.items.get(id);
    if (it && !owner && !it.who.includes(m.me) && !isHousehold(it)) continue;
    const skip = new Set(it?.fields.exceptions || []); // a removed day drops its check-off
    for (const [k, e] of days) {
      if (skip.has(k)) continue;
      const add = (aid, at, turn = null, cov = null) => out.push({ id, k, at: Number.isFinite(at) ? at : 0, aid, name: nameOf(aid), title: it ? taskName(it.kind, it.fields) : '', kind: it?.kind || null, deleted: !it, ...(turn ? { turn, turnName: nameOf(turn) } : {}), ...(cov ? { cov } : {}) });
      if (it) {
        for (const aid of doneBy(m, it, k)) {
          add(aid, it.mode === 'only' ? e.only?.at : single(it) ? anyRec(it, e)?.at : e.per[aid]?.at, it.mode === 'rotate' ? turnOf(m, it, k) : null, coverOf(m, it, k));
          if (it.mode === 'anyone' && it.who.length && !it.who.includes(aid)) out[out.length - 1].help = [...it.who];
          const by = writerOf(m, it, e, aid);
          if (by !== aid) out[out.length - 1].by = by; // an owner did it for them
        }
        continue;
      }
      // Item gone: the records say who did it; an `any` record wins over `only`, and has their own one beside it.
      let first = null;
      if (e.any) { const aid = first = e.any.by && m.people.has(e.any.by) && m.owners.has(e.any.author) ? e.any.by : e.any.author; if (owner || aid === m.me) add(aid, e.any.at, e.any.turn || null, e.any.cov || null); }
      if (e.only && !e.any) { const who = e.only.target || e.only.author; if (owner || who === m.me) add(who, e.only.at); }
      for (const [aid, r] of Object.entries(e.per)) if (r.n > 0 && aid !== first && (owner || aid === m.me)) add(aid, r.at);
    }
  }
  return out.sort((a, b) => b.at - a.at || (a.title || '').localeCompare(b.title || ''));
}

