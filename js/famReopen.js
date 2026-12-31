// Marking a household task incomplete, also one that someone else did.
import * as HH from './household.js';
import { ctx } from './ctx.js';
import { choose, toast } from './ui.js';
import { refused } from './freshGate.js';
import * as F from './family.js';

const { famKey } = HH;
const live = (e) => F.entryById(e.id, e.date) || e;
/** Owners: anyone's check-off. Members: their own. */
export function canReopen(e) {
  if (!e || e.kind !== 'task' || !e.date || !F.doersOf(e).length) return false;
  if (F.isOwner()) return true;
  return e.mode === 'everyone' ? e.doneBy.includes(F.model()?.me) : F.canTick(e) && F.canUntick(e);
}
/** The day's records, one write each. `aid` null: all of them. */
function recordsOf(m, e, aid) {
  const d = m.done.get(e.id)?.get(e.date), out = [];
  if (!d) return out;
  const put = (space, k, r) => { if (r?.n > 0) out.push({ space, k, v: F.doneValue(r) }); };
  if (!aid) {
    put(d.only?.target === m.me ? 'own' : d.only?.target, famKey.onlyDone(m.hid, e.id, e.date), d.only);
    put('done', famKey.anyDone(e.id, e.date), d.any);
  }
  for (const [a, r] of Object.entries(d.per)) if (!aid || a === aid) put('done', famKey.everyDone(e.id, e.date, a), r);
  return out;
}
async function write(ops) {
  if (refused()) return false;
  try { await HH.famWrite(ops); } catch (err) { toast(err.message || 'That couldn’t be saved.', { force: true }); return false; }
  ctx.rerender();
  return true;
}
/** Everyone does it: asks whose, when more than one is done. */
export async function reopen(e0) {
  const e = live(e0), m = F.model();
  if (!m || !canReopen(e)) return false;
  if (m.role !== 'owner') return F.setCount(e, 0);
  let aid = null;
  if (e.mode === 'everyone') {
    const done = F.doersOf(e).map((d) => d.aid);
    aid = done.length < 2 ? done[0] : await choose('Whose is incomplete?', e.item.title, done.map((a) => ({ value: a, label: F.personOf(a)?.me ? 'Mine' : F.personOf(a)?.name || 'Someone' })));
    if (!aid) return false;
  }
  const was = recordsOf(m, e, aid);
  if (!was.length || !(await write(was.map((o) => ({ ...o, v: null }))))) return false;
  toast(`“${e.item.title}” is marked incomplete.`, { force: true, action: 'Undo', onAction: () => write(was) });
  return true;
}
