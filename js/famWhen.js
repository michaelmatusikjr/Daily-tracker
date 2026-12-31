// When a household task was checked off, and changing it (via family.js).
import * as HH from './household.js';
import { toast } from './ui.js';
import { toKey } from './dates.js';
import { ctx } from './ctx.js';
import { refused } from './freshGate.js';
import { anyRec, canUntick, doneBy, doneValue, model, single, stamp } from './family.js';

const { famKey } = HH;
/** `aid`'s record of `e`: the shared one, or their own beside it when two people finished it. */
function recordOf(e, aid) {
  const m = model(), it = m?.items.get(e.id), d = it && m.done.get(e.id)?.get(e.date);
  if (!d) return null;
  if (it.mode === 'only') return d.only;
  return single(it) && (doneBy(m, it, e.date)[0] === aid || !d.per[aid]) ? anyRec(it, d) : d.per[aid];
}
/** When `aid`'s check-off of `e` was done: { day, at }, or null. */
export const whenOf = (e, aid) => { const r = recordOf(e, aid); return r ? { day: r.d || toKey(new Date(r.at)), at: r.nt ? null : r.at } : null; };
export function canChangeWhen(e, aid) {
  const r = e.kind === 'task' && recordOf(e, aid), m = model();
  if (!r || m.role === 'owner') return !!r;
  return aid === m.me && (r === m.done.get(e.id)?.get(e.date)?.per[aid] || canUntick(e));
}
/** Another day or time for a check-off; who did it stays. */
export async function setWhen(e, aid, when) {
  { const g = refused(); if (g) return g; }
  const m = model(), r = m && canChangeWhen(e, aid) && recordOf(e, aid);
  if (!r) return false;
  const d = m.done.get(e.id).get(e.date), own = d.per[aid], at = e.week ? when.day : e.date, ops = [];
  const put = (space, key, rec) => {
    const v = { ...doneValue(rec), ...stamp(when) };
    if (when.at) delete v.nt;
    ops.push({ space, k: key(at), v });
    if (at !== e.date) ops.push({ space, k: key(e.date), v: null });
  };
  if (r === d.only) put(r.target === m.me ? 'own' : r.target, (k) => famKey.onlyDone(m.hid, e.id, k), r);
  else if (r === d.any) put('done', (k) => famKey.anyDone(e.id, k), r);
  if (own) put('done', (k) => famKey.everyDone(e.id, k, aid), own);
  try { await HH.famWrite(ops); } catch (err) { toast(err.message || 'That couldn’t be saved.', { force: true }); return false; }
  ctx.rerender();
  return true;
}
