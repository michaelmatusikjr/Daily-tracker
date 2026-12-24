// Deleting a repeating task: only this one, this and every later one, or the whole series (own and household tasks); restoring household days.
import { choose, toast } from './ui.js';
import { todayKey, fmtDateShort, fmt } from './dates.js';
import { isRecurring, stopFrom, endFields, removedDays } from './logic.js';
import { SCHEMA_VERSION } from './store.js';
import { ctx } from './ctx.js';
import { refused } from './freshGate.js';
import * as HH from './household.js';
import * as F from './family.js';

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
  if (choice === 'all') return F.deleteItem({ ...e, ...cur });
  if (choice === 'one') return patch(cur, { exceptions: [...new Set([...(cur.item.exceptions || []), k])].sort().slice(-200) }, `Removed “${name}” from ${fmtDateShort(k)}`);
  const start = stopFrom(k, F.doneDays(e.id).includes(todayKey()));
  if (start <= cur.item.date) return F.deleteItem({ ...e, ...cur });
  return patch(cur, endFields(cur.item, start), `Deleted “${name}” from ${fmtDateShort(start)} on`);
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
