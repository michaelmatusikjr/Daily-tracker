// Guide: other people's own days, for owners, from this phone's copy, and which of their tasks and habits you follow.
import { ctx } from '../ctx.js';
import { normalize } from '../store.js';
import * as F from '../family.js';
import * as HH from '../household.js';
import * as W from '../watch.js';

const GAP_MS = 1000;
let have = new Map(), at = 0, timer = 0;

/** Not in the middle of a card opening: that would cut its animation short. */
function show() {
  if (document.querySelector('.gd-flood:not(.over)')) setTimeout(show, 60); else if (document.querySelector('.gd')) ctx.rerender();
}
async function load() {
  timer = 0; at = Date.now();
  let changed = false;
  const next = new Map();
  for (const p of await HH.tabProfiles().catch(() => [])) {
    const key = `${p.aid}/${p.pid}`, sig = JSON.stringify(p.data), was = have.get(key);
    if (was?.sig === sig) { next.set(key, was); continue; }
    try { next.set(key, { aid: p.aid, pid: p.pid, sig, st: normalize(JSON.parse(sig)) }); changed = true; } catch { /* unreadable: left out */ }
  }
  changed ||= next.size !== have.size;
  have = next;
  if (changed) show();
}
/** The copies as last read: [{ aid, pid, st }]. Each call has them read again soon; the page repaints only when something changed. */
export function theirDays() {
  if (!F.isOwner()) return [];
  timer ||= setTimeout(load, Math.max(0, at + GAP_MS - Date.now()));
  return [...have.values()];
}
/** Whether you follow this item of theirs: on its own, or as one of all their tasks or habits. */
export function followsTheir(aid, pid, kind, item) {
  return !!W.personBy(W.personWatch(aid))[kind] || !!W.itemWatch(`${pid}/${kind}/${item.lateOf?.id || item.id}`);
}
