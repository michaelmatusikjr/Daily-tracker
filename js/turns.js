// Whose turn a day is; who may have done a task (via family.js, whoDid.js).
import { rotationTurn } from './logic.js';

/** Take turns: the completion record's turn (history never changes), a swapped day, else the rotation. */
export function turnOf(m, it, k) {
  if (it.mode !== 'rotate' || !it.rot) return null;
  const rec = m.done.get(it.id)?.get(k)?.any;
  if (rec?.turn && (it.who.includes(rec.turn) || known(m, rec.turn))) return rec.turn;
  const sw = it.rot.swaps?.[k];
  return sw && (it.who.includes(sw) || m.people?.has(sw)) ? sw : turnIn(m, it, k);
}
/** Also anyone given a turn from `day` on. */
export const takers = (it, day, m) => (it.mode !== 'rotate' ? it.who : [...new Set([...it.who, ...Object.entries(it.rot?.swaps || {}).filter(([d, a]) => d >= day && m.people.has(a)).map(([, a]) => a)])]);
/** Take turns: whose turn a handed-off day was (record first, then the swap), else null. */
export function coverOf(m, it, k) {
  if (it.mode !== 'rotate' || !it.rot) return null;
  const rec = m.done.get(it.id)?.get(k)?.any;
  if (rec?.cov) return rec.cov;
  const sw = it.rot.swaps?.[k];
  if (!sw || turnOf(m, it, k) !== sw) return null;
  const base = turnIn(m, it, k);
  return base && base !== sw ? base : null;
}
const known = (m, aid) => !!(m.people?.has(aid) || m.past?.has(aid));
/** `prev` rotations answer for days before `rot.from`, with the people they had; from then on people who left pass their turn on. */
function turnIn(m, it, k) {
  const rot = it.rot, before = k < rot.from;
  let from = rot.from, order = it.order || it.who;
  if (before) {
    const seg = [...(rot.prev || [])].reverse().find((x) => x.from <= k);
    if (!seg) return null;
    from = seg.from; order = seg.who;
  }
  const p = rotationTurn(it.fields, order, { from }, k);
  if (!p || it.who.includes(p) || (before && known(m, p))) return p;
  const at = order.indexOf(p);
  for (let j = 1; j <= order.length; j++) { const q = order[(at + j) % order.length]; if (it.who.includes(q)) return q; }
  return null;
}
/**
 * Who may have done open entry `e`, the person asking first: the choices after "Mark complete". Empty: nothing to ask.
 * me: the owner asking. helpers: people it lets help. aid: whose card it is (their share when everyone does it); '*': the household's.
 */
export function whoMay(e, me, helpers = [], aid = null) {
  const each = e.mode === 'everyone', open = e.who.filter((a) => !e.doneBy.includes(a));
  if (!aid && e.mine && (each ? open.includes(me) : e.mode === 'rotate' || e.who.length === 1)) return []; // the asker's own
  if (each && aid && aid !== '*') return !open.includes(aid) ? [] : aid === me ? [me] : [me, aid];
  if (each) return [...open.filter((a) => a === me), ...open.filter((a) => a !== me)];
  return e.done ? [] : [...new Set([me, ...(e.turn ? [e.turn] : []), ...e.who, ...helpers])];
}
