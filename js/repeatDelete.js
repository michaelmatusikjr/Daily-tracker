// Repeating tasks: deleting one day, the rest or the whole series (own and household); moving and restoring household days.
import { choose, toast } from './ui.js';
import { todayKey, fmtDateShort, fmt } from './dates.js';
import { isRecurring, stopFrom, endFields, removedDays } from './logic.js';
import { SCHEMA_VERSION, uid } from './store.js';
import { movableDay, moveOneValue, movedText, undoMoveValue } from './moveOne.js';
import { ctx } from './ctx.js';
import { refused } from './freshGate.js';
import * as HH from './household.js';
import * as F from './family.js';
import { cutAt, halfOn } from './taskEdit.js';

const day = (k) => fmt(k, { weekday: 'short', month: 'short', day: 'numeric' }); // "Mon, Dec 14"
export function askRepeat(name, k, note, today = todayKey()) {
  return choose('Delete repeating task', `“${name}” repeats. Which ones would you like to delete? ${note}`, [
    { value: 'one', label: `Just ${day(k)}`, style: 'secondary' },
    { value: 'after', label: `${k < today ? `Today, ${day(today)},` : day(k)} and every one after`, style: 'secondary' },
    { value: 'all', label: 'The whole series', style: 'danger' },
    { value: null, label: 'Cancel', style: 'ghost' },
  ]);
}

/** Delete from a household row or form. Repeating tasks ask first; habits and one-off tasks go as before. */
export async function deleteFamily(e) {
  if (e.kind !== 'task' || !isRecurring(e.item)) return F.deleteItem(e);
  { const g = refused(); if (g) return g.then(() => false); }
  const live = F.itemById(e.id);
  if (!live) return false;
  const name = live.item.title, k = e.date || todayKey();
  const choice = await askRepeat(name, k, 'Past check-offs stay in the household’s history.');
  if (!choice) return false;
  const cur = F.itemById(e.id); // it may have changed while the question was open
  if (!cur) return false;
  const all = F.halvesOf(e.id).map((x) => F.itemById(x.id)); // changed from some day on, it is still one task to them
  if (choice === 'one') return patch(all.find((x) => x.item === halfOn(all.map((y) => y.item), k)), { exceptions: [...new Set([...(halfOn(all.map((y) => y.item), k).exceptions || []), k])].sort().slice(-200) }, `Removed “${name}” from ${fmtDateShort(k)}`);
  const start = choice === 'after' ? stopFrom(k, all.some((x) => F.doneDays(x.id).includes(todayKey()))) : null, { gone, cut } = cutAt(all.map((x) => x.item), start);
  if (!cut.length && gone.length === 1 && gone[0] === cur.item) return F.deleteItem({ ...e, ...cur });
  if (!F.isOwner()) return false;
  const ops = [], undo = [];
  try {
    for (const x of all) {
      const { space, key, value } = F.placeOf(x), end = cut.includes(x.item);
      if (!end && !gone.includes(x.item)) continue;
      ops.push({ space, k: key, v: end ? { ...value, ...endFields(x.item, start) } : null }); undo.push({ space, k: key, v: value });
    }
    await HH.famWrite(ops);
  } catch (err) { toast(err.message || 'That couldn’t be changed.', { force: true }); return false; }
  for (const x of gone) for (const fn of F.deleteHooks) { try { fn(x.id); } catch { } }
  ctx.rerender();
  toast(start ? `Deleted “${name}” from ${fmtDateShort(start)} on` : `Deleted “${name}” for the family`, { action: 'Undo', onAction: async () => { await HH.famWrite(undo).catch(() => {}); ctx.rerender(); } });
  return true;
}

/** Owners only, as deleting is. */
export async function restoreFamily(id, k) {
  { const g = refused(); if (g) return g.then(() => false); }
  const cur = F.itemById(id);
  if (!cur || cur.kind !== 'task') return false;
  const { days, endedFrom } = removedDays(cur.item);
  if (k === 'end') return endedFrom ? patch(cur, { endsOn: undefined }, `“${cur.item.title}” repeats again from ${fmtDateShort(endedFrom)} on`) : false;
  if (!days.includes(k)) return false;
  return patch(cur, { exceptions: (cur.item.exceptions || []).filter((d) => d !== k) }, `Brought back “${cur.item.title}” on ${fmtDateShort(k)}`);
}

// Not once anyone did their part: that check-off would be lost.
export const canMoveFamilyDay = (e) => e?.kind === 'task' && F.isOwner() && !e.done && !e.doneBy?.length && movableDay(e.item, e.date || todayKey(), todayKey());
export async function moveFamilyDay(e, date) {
  { const g = refused(); if (g) return g.then(() => false); }
  const k = e.date || todayKey(), day0 = F.entryById(e.id, k), cur = F.itemById(e.id);
  if (!cur || !date || date === k) return false;
  if (!day0 || !canMoveFamilyDay({ ...day0, date: k })) { toast('This one was just changed, so it wasn’t moved.', { force: true }); return false; }
  let at;
  try { at = F.placeOf(cur); } catch (err) { toast(err.message, { force: true }); return false; }
  const copyId = uid(), moved = moveOneValue(at.value, { k, date, copyId, turn: day0.turn || null, now: Date.now(), today: todayKey() });
  if (!moved) { toast('Too many days of this task are moved already to keep everyone’s turns. Hand this one off instead.', { force: true }); return false; }
  const { rest, copy } = moved;
  const copyKey = cur.mode === 'only' ? HH.famKey.onlyItem(F.model().hid, copyId) : HH.famKey.item(copyId);
  const a = HH.famNorm(at.key, rest, SCHEMA_VERSION), b = HH.famNorm(copyKey, copy, SCHEMA_VERSION);
  if (!a.ok || !b.ok) { toast('That couldn’t be changed.', { force: true }); return false; }
  // One write: the day never goes missing or shows twice.
  try { await HH.famWrite([{ space: at.space, k: at.key, v: a.v }, { space: at.space, k: copyKey, v: b.v }]); } catch { toast('That couldn’t be changed.', { force: true }); return false; }
  ctx.rerender();
  toast(movedText(cur.item.title, k, date, todayKey()), { action: 'Undo', onAction: async () => {
    const live = F.itemById(e.id), ops = [{ space: at.space, k: copyKey, v: null }];
    try { if (live) { const p = F.placeOf(live); ops.unshift({ space: p.space, k: p.key, v: undoMoveValue(p.value, { before: at.value, after: a.v, k }) }); } await HH.famWrite(ops); } catch { toast('Couldn’t undo the move', { force: true }); }
    ctx.rerender();
  } });
  return true;
}

async function patch(e, fields, msg) {
  if (!F.isOwner()) return false;
  let at;
  try { at = F.placeOf(e); } catch (err) { toast(err.message, { force: true }); return false; }
  const { space, key, value } = at;
  const next = { ...value, ...fields };
  for (const f of Object.keys(fields)) if (next[f] === undefined) delete next[f];
  const n = HH.famNorm(key, next, SCHEMA_VERSION);
  if (!n.ok) { toast('That couldn’t be changed.', { force: true }); return false; }
  try { await HH.famWrite([{ space, k: key, v: n.v }]); } catch { toast('That couldn’t be changed.', { force: true }); return false; }
  ctx.rerender();
  toast(msg, { action: 'Undo', onAction: async () => { await HH.famWrite([{ space, k: key, v: value }]).catch(() => {}); ctx.rerender(); } });
  return true;
}
