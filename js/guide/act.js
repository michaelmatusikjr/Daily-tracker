// What the Guide tab's buttons do: the app's own actions, each with a way back.
import { toast } from '../ui.js';
import { ctx } from '../ctx.js';
import { getState } from '../store.js';
import * as F from '../family.js';
import { finishTask, toggleTask, bumpHabit, setMissed } from '../actions.js';
import { habitVal, habitTarget, isHabitMissed } from '../logic.js';
import { planOn } from '../bibleLogic.js';
import { todayKey } from '../dates.js';
import { sendThanks, dismissThanks } from '../thanks.js';
import { TYPED, openCounterPad } from '../counterPad.js';
import { askWho, checkOff, doTheirShare } from '../whoDid.js';
import { nudgeTile } from './cheer.js';

const undoToast = (msg, undo) => toast(msg, { action: 'Undo', onAction: undo });

/** The big button's words: a counted habit goes up by one, a reading plan opens. */
export function doneLabel(x) {
  if (x.own && x.kind === 'habit' && planOn(x.item, x.k, getState().bible[x.id])) return 'Open the reading plan';
  if (x.target > TYPED && (x.own || x.e.mine)) return `${x.n.toLocaleString('en-US')} of ${x.target.toLocaleString('en-US')}`;
  return x.target > 1 && (x.own || x.e.mine) ? `Add one (${x.n} of ${x.target})` : x.own || x.e.mine ? 'Done' : 'I did it';
}
export const asksWhen = (x) => x.kind === 'task' && !!x.from;
export async function markDone(x, when = null) {
  if (!x.own) return famDone(x.e, x.e.mine && x.target > 1 ? x.e.n + 1 : x.e.target, x.title, when);
  // Both say so themselves, with Change and Undo.
  if (x.kind === 'task') { if (when) finishTask(x.id, x.k, when); else toggleTask(x.id, x.k); return; }
  const st = getState();
  if (planOn(x.item, x.k, st.bible[x.id])) { ctx.openBiblePlan?.(x.id, x.k); return; }
  if (x.target > TYPED) { openCounterPad(x.id, x.k, null); return; }
  const was = habitVal(st, x.item, x.k), missed = isHabitMissed(st, x.item, x.k);
  bumpHabit(x.id, x.k, 1);
  const n = habitVal(getState(), x.item, x.k);
  if (n > was && n < habitTarget(x.item)) nudgeTile(x.title);
  if (n > was) undoToast(n >= habitTarget(x.item) ? `Done: ${x.title}` : `${x.title}: ${n} of ${habitTarget(x.item)}`, () => { bumpHabit(x.id, x.k, -1); if (missed) setMissed('habit', x.id, x.k, true, { silent: true }); });
}
async function famDone(e, n, title, when) {
  if (e.kind === 'habit' && e.target > TYPED) { F.tap(e); return; }
  if (await checkOff(e, n, title, when) && n < e.target) nudgeTile(title);
}
/** aid: whose card it is on. */
export function finishPick(x, aid = null) {
  if (askWho(x.e, aid).length) return { label: 'Mark complete', icon: 'check', to: { id: 'whoDid', itemId: x.id, k: x.k, aid } };
  return F.canTick(x.e) ? { label: doneLabel(x), icon: 'check', ...(asksWhen(x) ? { to: { id: 'when', key: x.key } } : { run: () => markDone(x) }) } : null;
}
export const doneForThem = (x, aid) => (x.e.mode === 'everyone' ? doTheirShare(x.e, aid, x.title) : markDone(x));
export async function logOne(hb) {
  const k = todayKey(), was = habitVal(getState(), hb, k);
  bumpHabit(hb.id, k, 1);
  const n = habitVal(getState(), hb, k);
  if (n > was) nudgeTile(hb.name);
  if (n > was) undoToast(`${hb.name}: ${n} today`, () => bumpHabit(hb.id, k, -1));
}
export async function thank(p, message) {
  const r = await sendThanks([p], message);
  toast(r.sent ? `Thanks sent to ${p.name}.` : 'Couldn’t send your thanks. Try again later.', { force: true });
  ctx.rerender();
}
export function noThanks(p) { dismissThanks([p.key]); ctx.rerender(); }
export function putAway(n) { dismissThanks([`got:${n.tag}`]); ctx.rerender(); }
