// Marking a household task complete: who did it, and the check-off with its Undo.
import { choose, toast } from './ui.js';
import { doneToast } from './actions.js';
import { pickWhen } from './askWhen.js';
import * as F from './family.js';
import { whoMay } from './turns.js';
import { todayKey } from './dates.js';

const live = (e) => F.entryById(e.id, e.date) || e;
/** Owners only: a check-off for someone else counts only from an owner. */
export function askWho(e, aid = e.as || null) {
  const m = F.model();
  if (!m || m.role !== 'owner' || e.kind !== 'task' || !e.date || e.date > todayKey()) return [];
  const now = live(e);
  return whoMay(now, m.me, [...m.people.keys()].filter((a) => F.helps(now, a)), aid).filter((a) => m.people.has(a));
}
export const whoName = (aid) => { const p = F.personOf(aid); return p?.me ? 'Me' : p?.name || 'Someone'; };
function say(e, aid, n, title, when, undo) {
  if (e.kind !== 'task' || n < e.target) { toast(n >= e.target ? `Done: ${title}` : `${title}: ${n} of ${e.target}`, { action: 'Undo', onAction: undo }); return; }
  const at = e.week ? { ...e, date: when.day } : e;
  doneToast(title, when, { change: F.canChangeWhen(at, aid) && (() => changeWhen(at, aid)), undo: () => undo(at) });
}
export async function changeWhen(e, aid) {
  const was = F.whenOf(e, aid), when = was && await pickWhen(e.item.title, was);
  if (!when || !(await F.setWhen(e, aid, when))) return;
  const at = e.week ? { ...e, date: when.day } : e;
  doneToast(e.item.title, when, { change: () => changeWhen(at, aid), undo: () => F.setWhen(at, aid, was) });
}

export async function checkOff(e, n, title, when = null) {
  const was = e.n;
  when = when || await F.lateWhen(e, n);
  if (!when || !(await F.setCount(e, n, when))) return false;
  say(e, e.as || F.model().me, n, title, when, (at = e) => {
    const now = e.as ? Object.values(F.dayEntries(at.date, e.as)).flat().find((y) => y.id === e.id) : F.entryById(e.id, at.date);
    if (now) F.setCount(now, was);
  });
  return true;
}
export async function doTheirShare(e, aid, title, when = null) {
  const was = F.everyoneRecord(e, aid);
  when = when || await F.lateWhen(e, e.target, was?.n || 0);
  if (!when || !(await F.setCountFor(e, aid, e.target, { when }))) return false;
  say(e, aid, e.target, title, when, (at = e) => (was ? F.restoreFor(e, aid, was) : F.setCountFor(at, aid, 0)));
  return true;
}
/** `by` did it. aid: whose card it was marked on. */
export function completeAs(e, by, aid = e.as || null) {
  const me = F.model()?.me, title = e.kind === 'task' ? e.item.title : e.item.name;
  if (by === me) return e.mode === 'everyone' && aid && aid !== '*' && aid !== me ? doTheirShare(live(e), aid, title) : checkOff(live(e), e.target, title);
  const theirs = Object.values(F.dayEntries(e.date, by)).flat().find((y) => y.id === e.id);
  return theirs ? checkOff(theirs, e.target, title) : false;
}
export async function openWhoDid(e, aid = e.as || null) {
  const by = await choose('Who did it?', e.item.title, askWho(e, aid).map((a) => ({ value: a, label: whoName(a) })));
  return by ? completeAs(e, by, aid) : false;
}
