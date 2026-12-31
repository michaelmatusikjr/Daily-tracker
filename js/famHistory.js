// Household history (via family.js).
import { turnOf, coverOf } from './turns.js';
import { model, anyRec, doerOf, single, writerOf, taskName, doneBy, isHousehold, personOf, seriesOf } from './family.js';

export function history() {
  const m = model();
  if (!m) return null;
  const owner = m.role === 'owner';
  const out = [], nameOf = (aid) => personOf(aid)?.name || 'Someone';
  for (const [id, days] of m.done) {
    const it = m.items.get(id);
    const was = it ? null : m.names?.get(id); // its name, when this phone still had the item
    const own = it && !owner && !it.who.includes(m.me) && !isHousehold(it); // only the turns they were given
    if (own && it.mode !== 'rotate') continue;
    const skip = new Set(it?.fields.exceptions || []); // a removed day drops its check-off
    for (const [k, e] of days) {
      if (skip.has(k) || (own && turnOf(m, it, k) !== m.me)) continue;
      const add = (aid, r, turn = null, cov = null) => out.push({ id, k, at: Number.isFinite(r?.at) ? r.at : 0, ...(r?.d ? { day: r.d } : {}), aid, name: nameOf(aid), title: it ? taskName(it.kind, it.fields) : was?.title || '', kind: it?.kind || was?.kind || null, deleted: !it, ...(was ? { item: { title: was.title, emoji: was.emoji, color: was.color } } : {}), ...(it && seriesOf(id) !== id ? { sid: seriesOf(id) } : {}), ...(turn ? { turn, turnName: nameOf(turn) } : {}), ...(cov ? { cov } : {}) });
      if (it) {
        // Everyone's own part, also of someone who isn't on it any more.
        for (const aid of it.mode === 'everyone' ? [...doneBy(m, it, k), ...Object.keys(e.per).filter((a) => !it.who.includes(a) && e.per[a].n > 0)] : doneBy(m, it, k)) {
          add(aid, it.mode === 'only' ? e.only : e.per[aid] || (single(it) ? anyRec(it, e) : null), it.mode === 'rotate' ? turnOf(m, it, k) : null, coverOf(m, it, k));
          if (it.mode === 'anyone' && it.who.length && !it.who.includes(aid)) out[out.length - 1].help = [...it.who];
          const by = writerOf(m, it, e, aid);
          if (by !== aid) out[out.length - 1].by = by; // an owner did it for them
        }
        continue;
      }
      // Item gone: the records say who did it; an `any` record wins over `only`, and has their own one beside it.
      let first = null;
      if (e.any) { const aid = first = doerOf(m, e, e.any); if (owner || aid === m.me) add(aid, e.any, e.any.turn || null, e.any.cov || null); }
      if (e.only && !e.any) { const who = e.only.did || e.only.target || e.only.author; if (owner || who === m.me) add(who, e.only); }
      for (const [aid, r] of Object.entries(e.per)) if (r.n > 0 && aid !== first && (owner || aid === m.me)) add(aid, r);
    }
  }
  return out.sort((a, b) => b.at - a.at || (a.title || '').localeCompare(b.title || ''));
}

