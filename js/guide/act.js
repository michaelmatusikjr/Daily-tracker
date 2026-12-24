// What the Guide tab's buttons do: the app's own actions, each with a way back.
import { toast } from '../ui.js';
import { ctx } from '../ctx.js';
import { getState } from '../store.js';
import * as F from '../family.js';
import { toggleTask, bumpHabit } from '../actions.js';
import { isTaskDone, habitVal, habitTarget } from '../logic.js';
import { planOn } from '../bibleLogic.js';
import { todayKey } from '../dates.js';
import { sendThanks, dismissThanks } from '../thanks.js';
import { nudgeTile } from './cheer.js';

const undoToast = (msg, undo) => toast(msg, { action: 'Undo', onAction: undo });

/** The big button's words: a counted habit goes up by one, a reading plan opens. */
export function doneLabel(x) {
  if (x.own && x.kind === 'habit' && planOn(x.item, x.k, getState().bible[x.id])) return 'Open the reading plan';
  return x.target > 1 && (x.own || x.e.mine) ? `Add one (${x.n} of ${x.target})` : x.own || x.e.mine ? 'Done' : 'I did it';
}
export async function markDone(x) {
  if (!x.own) return famDone(x.e, x.e.mine && x.target > 1 ? x.e.n + 1 : x.e.target, x.title);
  if (x.kind === 'task') {
    toggleTask(x.id, x.k);
    // A task from an earlier day brings its own Undo.
    const t = getState().tasks.find((y) => y.id === x.id);
    if (x.k === todayKey() && t && isTaskDone(t, x.k)) undoToast(`Done: ${x.title}`, () => toggleTask(x.id, x.k));
    return;
  }
  const st = getState();
  if (planOn(x.item, x.k, st.bible[x.id])) { ctx.openBiblePlan?.(x.id, x.k); return; }
  const was = habitVal(st, x.item, x.k);
  bumpHabit(x.id, x.k, 1);
  const n = habitVal(getState(), x.item, x.k);
  if (n > was && n < habitTarget(x.item)) nudgeTile(x.title);
  if (n > was) undoToast(n >= habitTarget(x.item) ? `Done: ${x.title}` : `${x.title}: ${n} of ${habitTarget(x.item)}`, () => bumpHabit(x.id, x.k, -1));
}
async function famDone(e, n, title) {
  const was = e.n;
  if (!(await F.setCount(e, n))) return;
  if (n < e.target) nudgeTile(title);
  undoToast(n >= e.target ? `Done: ${title}` : `${title}: ${n} of ${e.target}`, () => {
    const live = e.as ? [...Object.values(F.dayEntries(e.date, e.as)).flat()].find((y) => y.id === e.id) : F.entryById(e.id, e.date);
    if (live) F.setCount(live, was);
  });
}
/** An owner checks it off as that person. */
export function didIt(x, aid) {
  const e = F.dayEntries(x.k, aid).mine.find((y) => y.id === x.id);
  return e ? famDone(e, e.target, x.title) : null;
}
/** Done by you for them; on an Everyone item, their share. */
export async function doneForThem(x, aid) {
  if (x.e.mode !== 'everyone') return markDone(x);
  const was = F.everyoneRecord(x.e, aid);
  if (await F.setCountFor(x.e, aid, x.target)) undoToast(`Done: ${x.title}`, () => (was ? F.restoreFor(x.e, aid, was) : F.setCountFor(x.e, aid, 0)));
}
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
