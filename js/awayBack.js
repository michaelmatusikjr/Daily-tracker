// Coming back from being away: skipped tasks return (docs/logic-rules.md › Away).
import { getState, update, getExternal } from './store.js';
import * as HH from './household.js';
import * as F from './family.js';
import * as S from './sync.js';
import { addDays, diffDays, todayKey } from './dates.js';
import { halvesOf } from './taskEdit.js';
import { pauseIn } from './habitPause.js';

export async function theirs(aid) {
  if (getExternal()?.aid === aid) return { tasks: getState().tasks, habits: getState().habits, pid: getExternal().pid };
  await S.syncNow().catch(() => false); // the stored copy is written back whole, so it must be fresh
  const p = (await HH.tabProfiles().catch(() => [])).find((x) => x.aid === aid);
  return p ? { tasks: p.data.tasks || [], habits: p.data.habits || [], pid: p.pid } : { tasks: [], habits: [], pid: null };
}
export async function editTasks(aid, pid, fn) {
  if (aid === F.model()?.me && !getExternal() || getExternal()?.aid === aid) { update(fn); return; }
  if (!pid) throw new Error('not loaded');
  let found = false;
  await HH.editProfileData(aid, pid, (s) => { found = true; fn(s); });
  if (!found) throw new Error('not saved');
}

// `d`: days from the start
export function toUndo(list, start) {
  const out = new Map();
  for (const { id, k, days } of list) {
    const key = `${id} ${k}`, had = out.get(key) || { id, k, d: [] };
    had.d = [...new Set([...had.d, ...days.map((d) => diffDays(start, d))])].filter((n) => n >= 0).sort((x, y) => x - y);
    out.set(key, had);
  }
  return [...out.values()].filter((x) => x.d.length);
}

/** a, b: still away, on other days: only what falls outside them comes back. */
export async function comeBack(aid, row, { a = null, b = null, pid = null } = {}) {
  const m = F.model(), today = todayKey(), ops = [], ids = new Set(), left = [];
  for (const [id, days] of m.done) for (const [d, e] of days) if (d >= today && e.off.has(aid)) { ops.push({ space: 'done', k: HH.famKey.everyDone(id, d, aid), v: null }); ids.add(F.seriesOf(id)); }
  const away = (d) => a && d >= a && d <= b, mine = [];
  for (const { id, k, d } of row?.undo || []) {
    const days = d.map((n) => addDays(row.start, n)), stay = days.filter(away), gone = days.filter((x) => !away(x) && (k === 'move' || x >= today));
    if (stay.length) left.push({ id, k, days: stay });
    if (k === 'own' || k === 'move') { mine.push({ id, k, stay, gone }); continue; }
    // Changed meanwhile, the days ahead are on the part of it that goes on.
    for (const x of gone.length && m.role === 'owner' ? F.halvesOf(id) : []) {
      const { space, key, value } = F.placeOf(F.itemById(x.id)), was = JSON.stringify([value.rot?.swaps, value.exceptions]);
      if (k === 'rot') for (const g of gone) delete value.rot?.swaps?.[g];
      else { value.exceptions = (value.exceptions || []).filter((g) => !gone.includes(g)); if (!value.exceptions.length) delete value.exceptions; }
      if (JSON.stringify([value.rot?.swaps, value.exceptions]) === was) continue;
      ops.push({ space, k: key, v: value }); ids.add(F.seriesOf(id));
    }
  }
  if (ops.length) await HH.famWrite(ops);
  if (mine.length) {
    const self = aid === m.me, to = pid || (self ? null : (await theirs(aid)).pid);
    if (self || to) await editTasks(aid, to, (s) => {
      for (const { id, k, stay, gone } of mine) {
        const t = s.tasks.find((x) => x.id === id);
        if (!t) continue;
        if (k === 'own') { if (!gone.length) continue; for (const y of halvesOf(s.tasks, t)) y.exceptions = (y.exceptions || []).filter((x) => !gone.includes(x)); } else {
          if (t.done || t.date !== addDays(row.end, 1)) continue; // moved again since
          t.date = stay.length ? addDays(b, 1) : gone[0] > today ? gone[0] : today;
        }
        t.updatedAt = Date.now();
        if (gone.length) ids.add(id);
      }
    });
  }
  return { back: a ? 0 : ids.size, left };
}

/** Ends every other pause; returns how many. */
export async function pauseHabits(aid, pid, ids = new Set(), a = null, b = null) {
  const today = todayKey();
  let back = 0;
  await editTasks(aid, pid, (s) => {
    for (const x of s.habits || []) if (pauseIn(x, ids.has(x.id), a, b, today)) { x.updatedAt = Date.now(); if (!ids.has(x.id)) back++; }
  });
  return back;
}
