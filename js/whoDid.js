// Marking a household task complete: who did it, and the check-off with its Undo.
import { choose, toast } from './ui.js';
import * as F from './family.js';
import { whoMay } from './turns.js';
import { todayKey } from './dates.js';

const live = (e) => F.entryById(e.id, e.date) || e;
/** The people to choose from, or [] when there is nothing to ask. Owners only: a check-off for someone else counts only from an owner. */
export function askWho(e, aid = e.as || null) {
  const m = F.model();
  if (!m || m.role !== 'owner' || e.kind !== 'task' || !e.date || e.date > todayKey()) return [];
  const now = live(e);
  return whoMay(now, m.me, [...m.people.keys()].filter((a) => F.helps(now, a)), aid).filter((a) => m.people.has(a));
}
export const whoName = (aid) => { const p = F.personOf(aid); return p?.me ? 'Me' : p?.name || 'Someone'; };
const undoToast = (msg, undo) => toast(msg, { action: 'Undo', onAction: undo });

/** Sets the count, with Undo. */
export async function checkOff(e, n, title) {
  const was = e.n;
  if (!(await F.setCount(e, n))) return false;
  undoToast(n >= e.target ? `Done: ${title}` : `${title}: ${n} of ${e.target}`, () => {
    const now = e.as ? Object.values(F.dayEntries(e.date, e.as)).flat().find((y) => y.id === e.id) : F.entryById(e.id, e.date);
    if (now) F.setCount(now, was);
  });
  return true;
}
/** Another person's share of an Everyone item, done by you. */
export async function doTheirShare(e, aid, title) {
  const was = F.everyoneRecord(e, aid);
  if (!(await F.setCountFor(e, aid, e.target))) return false;
  undoToast(`Done: ${title}`, () => (was ? F.restoreFor(e, aid, was) : F.setCountFor(e, aid, 0)));
  return true;
}
/** `by` did it. aid: whose card it was marked on. */
export function completeAs(e, by, aid = e.as || null) {
  const me = F.model()?.me, title = e.kind === 'task' ? e.item.title : e.item.name;
  if (by === me) return e.mode === 'everyone' && aid && aid !== '*' && aid !== me ? doTheirShare(live(e), aid, title) : checkOff(live(e), e.target, title);
  const theirs = Object.values(F.dayEntries(e.date, by)).flat().find((y) => y.id === e.id);
  return theirs ? checkOff(theirs, e.target, title) : false;
}
/** Asks in a sheet. */
export async function openWhoDid(e, aid = e.as || null) {
  const by = await choose('Who did it?', e.item.title, askWho(e, aid).map((a) => ({ value: a, label: whoName(a) })));
  return by ? completeAs(e, by, aid) : false;
}
