// Whose turn a day is (via family.js).
import { rotationTurn } from './logic.js';

/** Take turns: the completion record's turn (history never changes), a swapped day, else the rotation. */
export function turnOf(m, it, k) {
  if (it.mode !== 'rotate' || !it.rot) return null;
  const rec = m.done.get(it.id)?.get(k)?.any;
  if (rec?.turn && it.who.includes(rec.turn)) return rec.turn;
  const sw = it.rot.swaps?.[k];
  return sw && it.who.includes(sw) ? sw : turnIn(it, k, it.rot);
}
/** Take turns: whose turn a handed-off day was (record first, then the swap), else null. */
export function coverOf(m, it, k) {
  if (it.mode !== 'rotate' || !it.rot) return null;
  const rec = m.done.get(it.id)?.get(k)?.any;
  if (rec?.cov) return rec.cov;
  const sw = it.rot.swaps?.[k];
  if (!sw || turnOf(m, it, k) !== sw) return null;
  const base = turnIn(it, k, it.rot);
  return base && base !== sw ? base : null;
}
/** `prev` rotations answer for days before `rot.from`; people who left pass their turn on. */
function turnIn(it, k, rot) {
  let from = rot.from, order = it.order || it.who;
  if (k < rot.from) {
    const seg = [...(rot.prev || [])].reverse().find((x) => x.from <= k);
    if (!seg) return null;
    from = seg.from; order = seg.who;
  }
  const p = rotationTurn(it.fields, order, { from }, k);
  if (!p || it.who.includes(p)) return p;
  const at = order.indexOf(p);
  for (let j = 1; j <= order.length; j++) { const q = order[(at + j) % order.length]; if (it.who.includes(q)) return q; }
  return null;
}
