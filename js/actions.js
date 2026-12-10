// State mutations used by views and forms (with undo where it matters).
import { WORKOUT_TYPES, MAX_WORKOUT_LINES, update, getState, uid, getActiveProfile, normSleepEntry, normBible, normBibleDay, getExternal, JOURNAL_STORE_MAX } from './store.js';
import { toggleReading, doneDates as bibleDoneDates, expandLegacyTicks, planOn, finishedOn, cursorDay, planLength, pickUpStart, oldRunDates, expandRun } from './bibleLogic.js';
import { planById } from './biblePlans.js';
import { deleteFiles, copyFiles } from './attachments.js';
import { ctx } from './ctx.js';
import { toast, haptic, choose, confirmDialog } from './ui.js';
import { takeover } from './takeover.js';
import { prepareGhost } from './motion.js';
import { isRecurring, isTaskDone, habitTarget, habitVal, dayProgress, isNoGoal } from './logic.js';
import { todayKey, fmtDateShort, addDays } from './dates.js';
import { syncHabitLink, computeRecords, exerciseById, convWeight, lineUnit, IMPLEMENT_IDS } from './workouts.js';
import { celebratePR } from './prCelebration.js';
import { hold, goneToast } from './freshGate.js';

// 2.1 (#172 item 17): while the app is updating after an open / resume, edits are held and run after the sync against the
// fresh state. `held` returns the held action's promise, or null when the action should run now.
const taskThere = (id) => () => getState().tasks.some((x) => x.id === id);
const habitThere = (id) => () => getState().habits.some((x) => x.id === id);
function held(key, there, fn, what) {
  return hold(key, () => { if (there && !there()) { goneToast(what); return undefined; } return fn(); });
}

function celebrateIfDone(k, before, undo = null) {
  const after = dayProgress(getState(), k);
  if (before.pct < 1 && after.pct === 1 && after.total > 0) {
    const message = k === todayKey() ? 'Everything done for today. Nice work!' : 'Everything done for that day';
    // The takeover replaces any toast, so an Undo that toast offered moves onto it.
    setTimeout(() => takeover({ emoji: '🎉', message, confetti: true, ...(undo ? { action: 'Undo', onAction: undo } : {}) }), 50);
    haptic([20, 40, 20]);
    return true;
  }
  return false;
}

/** Explicitly set a task occurrence's completion (used by toggle and by undo). */
export function setTaskDone(id, k, value) {
  const g = held(`task:${id}:${k}`, taskThere(id), () => setTaskDone(id, k, value), 'This task'); if (g) return g;
  update((s) => {
    const x = s.tasks.find((y) => y.id === id);
    if (!x) return;
    // completedAt / doneAt record when it was completed (for the Completed history).
    if (isRecurring(x)) {
      if (value) { x.doneDates[k] = true; x.doneAt = { ...(x.doneAt || {}), [k]: Date.now() }; }
      else { delete x.doneDates[k]; if (x.doneAt) { delete x.doneAt[k]; if (!Object.keys(x.doneAt).length) delete x.doneAt; } }
    } else {
      x.done = !!value;
      if (value) x.completedAt = Date.now(); else { delete x.completedAt; delete x.doneOn; }
    }
    if (value) clearFlag(x, 'missedDates', isRecurring(x) ? k : null); // done wins over "missed"
    x.updatedAt = Date.now();
  });
}

/** Remove date k (or every date when k is null) from a { date: true } map, dropping it when empty. */
function clearFlag(obj, field, k) {
  if (!obj?.[field]) return;
  if (k === null) delete obj[field];
  else { delete obj[field][k]; if (!Object.keys(obj[field]).length) delete obj[field]; }
}

// ---------- Missed ----------
/** Mark a task or habit as missed (or not) for day k, with Undo. Hides it from Today; it still counts as not done. */
export function setMissed(kind, id, k, on, { silent = false } = {}) {
  if (k > todayKey()) return;
  const field = kind === 'task' ? 'missedDates' : 'missed';
  const list = kind === 'task' ? 'tasks' : 'habits';
  const item = getState()[list].find((x) => x.id === id);
  if (!item) return;
  const g = held(`${kind}:${id}:${k}`, kind === 'task' ? taskThere(id) : habitThere(id), () => setMissed(kind, id, k, on, { silent }), kind === 'task' ? 'This task' : 'This habit'); if (g) return g;
  update((s) => {
    const x = s[list].find((y) => y.id === id);
    if (!x) return;
    if (on) x[field] = { ...(x[field] || {}), [k]: true };
    else clearFlag(x, field, k);
    x.updatedAt = Date.now();
  });
  if (silent) return;
  const name = kind === 'task' ? `“${item.title}”` : item.name;
  toast(on ? `Marked ${name} as missed` : `${name} is back on the list`, {
    action: 'Undo', onAction: () => setMissed(kind, id, k, !on, { silent: true }),
  });
}

// ---------- Tasks ----------
export function toggleTask(id, k) {
  const st = getState();
  const t = st.tasks.find((x) => x.id === id);
  if (!t) return;
  { // held: the wanted state, not a flip (another device may have ticked it meanwhile)
    const want = !isTaskDone(t, k);
    const g = held(`task:${id}:${k}`, taskThere(id), () => { const x = getState().tasks.find((y) => y.id === id); if (x && isTaskDone(x, k) !== want) toggleTask(id, k); }, 'This task');
    if (g) return g;
  }
  const was = isTaskDone(t, k);
  if (was && t.earlyOf && !isRecurring(t)) { giveBackEarly(t); return; }
  if (was && t.lateOf && !isRecurring(t)) { giveBackLate(t); return; }
  // Finished after its day (#73): it counts on the day it is finished, not on its own day.
  if (!was && !isRecurring(t) && t.done && t.doneOn && k !== t.doneOn) { toast(`“${t.title}” was finished on ${fmtDateShort(t.doneOn)}`); return; }
  if (k < todayKey()) {
    // Past day, completed on time: un-checking is undoable, and re-checking the same day in this session restores the
    // original completion instead of counting it as late (history is never rewritten by an un-check + re-check).
    if (was) { uncheckPastDay(t, k); return; }
    const mark = removedOnTime.get(id + '|' + k);
    if (mark) { removedOnTime.delete(id + '|' + k); restoreCompletion(id, k, mark); haptic(12); return; }
    completeTaskLate(t, k); return;
  }
  const before = dayProgress(st, k);
  if (!was) ctx.anim.add('t-' + id); else ctx.anim.add('u-' + id);
  setTaskDone(id, k, !was);
  haptic(was ? 5 : 12);
  if (was) return;
  celebrateIfDone(k, before);
}

/** Completions un-checked on a past day: `id|day` -> the removed completion (this session only). */
const removedOnTime = new Map();
const snapCompletion = (t, k) => JSON.parse(JSON.stringify(isRecurring(t)
  ? { rec: true, done: !!t.doneDates?.[k], at: t.doneAt?.[k] }
  : { rec: false, done: t.done, at: t.completedAt, missed: t.missedDates, doneOn: t.doneOn })) ;
/** Put a snapshot from snapCompletion back exactly. */
function restoreCompletion(id, k, snap) {
  update((s) => {
    const x = s.tasks.find((y) => y.id === id);
    if (!x) return;
    if (snap.rec) {
      if (snap.done) x.doneDates[k] = true; else delete x.doneDates[k];
      if (snap.at !== undefined) x.doneAt = { ...(x.doneAt || {}), [k]: snap.at };
      else if (x.doneAt) { delete x.doneAt[k]; if (!Object.keys(x.doneAt).length) delete x.doneAt; }
    } else {
      x.done = !!snap.done;
      for (const [f, v] of [['completedAt', snap.at], ['missedDates', snap.missed], ['doneOn', snap.doneOn]]) { if (v === undefined) delete x[f]; else x[f] = v; }
    }
    x.updatedAt = Date.now();
  });
}
function uncheckPastDay(t, k) {
  const snap = snapCompletion(t, k), key = t.id + '|' + k;
  ctx.anim.add('u-' + t.id);
  setTaskDone(t.id, k, false);
  removedOnTime.set(key, snap);
  haptic(5);
  toast(`“${t.title}” is not done for ${fmtDateShort(k)}`, { action: 'Undo', onAction: () => { removedOnTime.delete(key); restoreCompletion(t.id, k, snap); } });
}

/**
 * Finish a task from an earlier day (#73): it is completed on the day it is actually finished (today), keeping its due date.
 * One-off: marked done with `doneOn` = today, so its own day still shows it as not done and today counts it
 * (Undo restores every touched field exactly). Repeating: the occurrence stays not done on its day, and a done
 * one-off copy dated today (`lateOf` = the occurrence) carries today's completion; un-checking or deleting the copy removes it.
 */
function completeTaskLate(t, k) {
  const today = todayKey();
  const before = dayProgress(getState(), today);
  ctx.anim.add('t-' + t.id);
  let undo;
  if (isRecurring(t)) {
    if (getState().tasks.some((y) => y.lateOf && y.lateOf.id === t.id && y.lateOf.date === k)) { toast(`“${t.title}” was already finished late for ${fmtDateShort(k)}`); return; }
    const copyId = `late-${t.id}-${k}`; // the same on every device: two devices finishing it late write one record
    const copy = JSON.parse(JSON.stringify(t));
    for (const f of ['attachments', 'doneAt', 'missedDates', 'fixedDay', 'todayOrder', 'reminderAt', 'clearedBefore', 'earlyOf', 'lateOf', 'doneOn']) delete copy[f];
    Object.assign(copy, { id: copyId, reminder: null, lateOf: { id: t.id, date: k }, date: today, recur: { type: 'none', days: [], interval: 2 }, exceptions: [], doneDates: {}, done: true, completedAt: Date.now(), createdAt: Date.now(), updatedAt: Date.now(), order: (t.order || 0) + 0.5 });
    update((s) => { if (!s.tasks.some((y) => y.id === copyId)) s.tasks.push(copy); });
    undo = () => update((s) => { s.tasks = s.tasks.filter((y) => y.id !== copyId); });
  } else {
    const prev = JSON.parse(JSON.stringify({ done: t.done, doneOn: t.doneOn, completedAt: t.completedAt, missedDates: t.missedDates, updatedAt: t.updatedAt }));
    update((s) => {
      const x = s.tasks.find((y) => y.id === t.id);
      if (!x) return;
      x.done = true; x.doneOn = today; x.completedAt = Date.now(); x.updatedAt = Date.now();
      delete x.missedDates; // done wins over "missed"
    });
    undo = () => update((s) => {
      const x = s.tasks.find((y) => y.id === t.id);
      if (!x) return;
      for (const f of ['doneOn', 'completedAt', 'missedDates', 'updatedAt']) { if (prev[f] === undefined) delete x[f]; else x[f] = prev[f]; }
      x.done = !!prev.done;
    });
  }
  haptic(12);
  if (!celebrateIfDone(today, before, undo)) toast(`Done today: “${t.title}” (was due ${fmtDateShort(k)})`, { action: 'Undo', onAction: undo });
}

/** Un-checking a repeating task's late-finished copy: remove it (the occurrence was never marked done), with Undo. */
function giveBackLate(copy) {
  const snap = JSON.parse(JSON.stringify(copy));
  update((s) => { s.tasks = s.tasks.filter((y) => y.id !== copy.id); });
  haptic(5);
  toast(`“${copy.title}” is not done for ${fmtDateShort(copy.lateOf.date)}`, { action: 'Undo', onAction: () => update((s) => { if (!s.tasks.some((y) => y.id === snap.id)) s.tasks.push(snap); }) });
}

/**
 * Complete a not-yet-due task ahead of time (Today's "Future tasks"): it counts as completed today.
 * One-off: marked done and moved to today (Undo restores its date and state exactly).
 * Repeating: the scheduled occurrence `k` is consumed with an exception (so it never shows on its day,
 * and the push server's rules skip it), and a completed one-off copy dated today carries the "done today".
 * Tasks have no streaks or stats, so nothing else is touched.
 */
export function completeTaskEarly(id, k) {
  const st = getState();
  const t = st.tasks.find((x) => x.id === id);
  const today = todayKey();
  if (!t || k <= today) return;
  { const g = held(`task:${id}:${k}`, taskThere(id), () => completeTaskEarly(id, k), 'This task'); if (g) return g; }
  const before = dayProgress(st, today);
  ctx.anim.add('t-' + id);
  let undo;
  if (isRecurring(t)) {
    const copyId = `early-${id}-${k}`; // deterministic: two devices completing the same occurrence early write one record
    const copy = JSON.parse(JSON.stringify(t));
    // Photos stay with the series; the copy is just the record of today's completion.
    for (const f of ['attachments', 'doneAt', 'missedDates', 'fixedDay', 'todayOrder', 'reminderAt']) delete copy[f];
    Object.assign(copy, { id: copyId, reminder: null, earlyOf: { id, date: k }, date: today, recur: { type: 'none', days: [], interval: 2 }, exceptions: [], doneDates: {}, done: true, completedAt: Date.now(), createdAt: Date.now(), updatedAt: Date.now(), order: (t.order || 0) + 0.5 });
    update((s) => {
      const x = s.tasks.find((y) => y.id === id);
      if (!x) return;
      if (!x.exceptions.includes(k)) x.exceptions.push(k);
      x.updatedAt = Date.now();
      if (!s.tasks.some((y) => y.id === copyId)) s.tasks.push(copy);
    });
    undo = () => update((s) => {
      s.tasks = s.tasks.filter((y) => y.id !== copyId);
      const x = s.tasks.find((y) => y.id === id);
      if (x) { x.exceptions = x.exceptions.filter((d) => d !== k); x.updatedAt = Date.now(); }
    });
  } else {
    const prev = { date: t.date, done: t.done, completedAt: t.completedAt };
    update((s) => {
      const x = s.tasks.find((y) => y.id === id);
      if (!x) return;
      x.date = today; x.done = true; x.completedAt = Date.now(); x.updatedAt = Date.now();
    });
    undo = () => update((s) => {
      const x = s.tasks.find((y) => y.id === id);
      if (!x) return;
      x.date = prev.date; x.done = prev.done; x.updatedAt = Date.now();
      if (prev.completedAt) x.completedAt = prev.completedAt; else delete x.completedAt;
    });
  }
  haptic(12);
  if (!celebrateIfDone(today, before, undo)) toast(`Done early: “${t.title}” counts as completed today`, { action: 'Undo', onAction: undo });
}

/** Un-checking a repeating task's "done early" copy: remove the copy and put the occurrence back on its day. */
function giveBackEarly(copy) {
  const snap = JSON.parse(JSON.stringify(copy));
  const { id: seriesId, date } = copy.earlyOf;
  update((s) => {
    s.tasks = s.tasks.filter((y) => y.id !== copy.id);
    const x = s.tasks.find((y) => y.id === seriesId);
    if (x) { x.exceptions = x.exceptions.filter((d) => d !== date); x.updatedAt = Date.now(); }
  });
  haptic(5);
  toast(`“${copy.title}” is back on ${fmtDateShort(date)}`, { action: 'Undo', onAction: () => update((s) => {
    if (!s.tasks.some((y) => y.id === snap.id)) s.tasks.push(snap);
    const x = s.tasks.find((y) => y.id === seriesId);
    if (x && !x.exceptions.includes(date)) { x.exceptions.push(date); x.updatedAt = Date.now(); }
  }) });
}

export function moveToToday(ids) {
  { const g = held(`today:${ids.join(',')}`, () => ids.some((id) => taskThere(id)()), () => moveToToday(ids.filter((id) => taskThere(id)())), 'This task'); if (g) return g; }
  const today = todayKey();
  const prev = new Map();
  update((s) => {
    for (const t of s.tasks) if (ids.includes(t.id)) { prev.set(t.id, t.date); t.date = today; t.updatedAt = Date.now(); }
  });
  toast(ids.length === 1 ? 'Moved to today' : `Moved ${ids.length} tasks to today`, {
    action: 'Undo',
    onAction: () => update((s) => { for (const t of s.tasks) if (prev.has(t.id)) t.date = prev.get(t.id); }),
  });
}

/** Save a task (new or edited). Returns its id. */
export function saveTask(data) {
  let id = data.id;
  update((s) => {
    const existing = data.id && s.tasks.find((t) => t.id === data.id);
    if (existing) {
      if ('date' in data && data.date !== existing.date) delete existing.doneOn; // finished late from a day that is no longer its due date
      // Becoming a repeating task: a late-finished one-off's day-finished marker (and the done it carried) no longer applies.
      if (data.recur && data.recur.type && data.recur.type !== 'none' && (existing.recur?.type || 'none') === 'none') {
        if (existing.doneOn) { delete existing.doneOn; existing.done = false; delete existing.completedAt; }
      }
      Object.assign(existing, data, { updatedAt: Date.now() });
      if ('attachments' in data && !data.attachments?.length) delete existing.attachments;
    } else {
      const maxOrder = s.tasks.reduce((m, t) => Math.max(m, t.order || 0), 0);
      id = uid();
      ctx.anim.add('new-' + id);
      s.tasks.push({
        notes: '', time: null, duration: null, category: null, reminder: null, reminderAt: null,
        recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [],
        createdAt: Date.now(), ...data, id, order: maxOrder + 1,
      });
      if (!data.attachments?.length) delete s.tasks[s.tasks.length - 1].attachments;
    }
  });
  return id;
}

/** Photos of a deleted task are removed once Undo is no longer possible (unless it came back). */
function deleteFilesLater(taskId, ids) {
  if (!ids.length) return;
  const pid = getActiveProfile()?.id;
  setTimeout(() => {
    // Only the own profile's data says whether the task came back: never judge it by another person's open profile.
    if (getExternal() || getActiveProfile()?.id !== pid) return; // the startup clean-up catches them later
    if (getState().tasks.some((x) => x.id === taskId)) return; // restored with Undo
    deleteFiles(ids).catch(() => { /* startup clean-up will catch it */ });
  }, 8000);
}

/** Delete a task. For recurring tasks ask: this day only vs the whole series. Returns true if deleted. */
export async function deleteTask(id, k) {
  const st = getState();
  const t = st.tasks.find((x) => x.id === id);
  if (!t) return false;
  { const g = held(`task:${id}`, taskThere(id), () => deleteTask(id, k), 'This task'); if (g) return g.then((r) => !!r); }
  // Another person's photos live in their account, not on this device: only they can delete a task that has photos.
  if (getExternal() && (t.attachments || []).length) { toast('This task has photos, so only its owner can delete it.', { force: true }); return false; }
  if (isRecurring(t)) {
    const choice = await choose('Delete repeating task', `“${t.title}” repeats. What would you like to delete?`, [
      { value: 'one', label: 'This day only', style: 'secondary' },
      { value: 'all', label: 'Whole series', style: 'danger' },
      { value: null, label: 'Cancel', style: 'ghost' },
    ]);
    if (!choice) return false;
    if (choice === 'one') { skipTaskDay(id, k, 'Removed from this day'); return true; }
  }
  const snapshot = JSON.parse(JSON.stringify(t));
  const index = st.tasks.indexOf(t);
  const ghost = prepareGhost(document.querySelector(`li.task[data-id="${CSS.escape(id)}"]`));
  // Deleting a "done early" copy gives the occurrence back to its series (Undo consumes it again).
  const early = !isRecurring(t) && t.earlyOf ? t.earlyOf : null;
  const setException = (s, on) => {
    const x = early && s.tasks.find((y) => y.id === early.id);
    if (!x) return;
    x.exceptions = x.exceptions.filter((d) => d !== early.date);
    if (on) x.exceptions.push(early.date);
    x.updatedAt = Date.now();
  };
  update((s) => { s.tasks = s.tasks.filter((x) => x.id !== id); setException(s, false); });
  ghost.play();
  deleteFilesLater(id, (t.attachments || []).map((a) => a.id));
  toast(`Deleted “${t.title}”`, {
    action: 'Undo',
    // Re-insert only this task (never a whole old state: remote edits may have arrived meanwhile).
    onAction: () => update((s) => { if (!s.tasks.some((x) => x.id === snapshot.id)) s.tasks.splice(Math.min(index, s.tasks.length), 0, snapshot); setException(s, true); }),
  });
  return true;
}

/**
 * Delete a task that was archived by a move to the family (Settings › Storage › Archived tasks, 1.47.0), with Undo. It leaves the
 * list like any deleted task (so the deletion syncs the same way) and its photos go after the Undo window (deleteFilesLater).
 */
export async function deleteArchivedTask(id) {
  const st = getState();
  const t = st.tasks.find((x) => x.id === id && x.archived);
  if (!t || getExternal()) return false;
  if (t.done || Object.keys(t.doneDates || {}).length) {
    if (!(await confirmDialog(`Delete “${t.title}”?`, 'Its past check-offs will be removed from your history.', { ok: 'Delete', danger: true }))) return false;
    if (!getState().tasks.some((x) => x.id === id && x.archived)) return false;
  }
  const snapshot = JSON.parse(JSON.stringify(t));
  const index = st.tasks.indexOf(t);
  update((s) => { s.tasks = s.tasks.filter((x) => x.id !== id); });
  deleteFilesLater(id, (t.attachments || []).map((a) => a.id));
  toast(`Deleted “${t.title}”`, {
    action: 'Undo',
    onAction: () => update((s) => { if (!s.tasks.some((x) => x.id === snapshot.id)) s.tasks.splice(Math.min(index, s.tasks.length), 0, snapshot); }),
  });
  return true;
}

/** Skip one occurrence of a repeating task (an exception), with Undo. */
export function skipTaskDay(id, k, msg = `Skipped ${fmtDateShort(k)}`) {
  const t = getState().tasks.find((x) => x.id === id);
  if (!t) return;
  { const g = held(`task:${id}:${k}`, taskThere(id), () => skipTaskDay(id, k, msg), 'This task'); if (g) return g; }
  const wasDone = !!t.doneDates?.[k];
  update((s) => {
    const x = s.tasks.find((y) => y.id === id);
    if (!x.exceptions.includes(k)) x.exceptions.push(k);
    x.updatedAt = Date.now();
    delete x.doneDates[k];
  });
  toast(msg, {
    action: 'Undo',
    onAction: () => update((s) => {
      const x = s.tasks.find((y) => y.id === id);
      if (!x) return;
      x.exceptions = x.exceptions.filter((d) => d !== k);
      if (wasDone) x.doneDates[k] = true;
    }),
  });
}

/** Move a one-off task to another day, with Undo. */
export function moveTask(id, date) {
  const t = getState().tasks.find((x) => x.id === id);
  if (!t || !date || t.date === date) return;
  { const g = held(`task:${id}`, taskThere(id), () => moveTask(id, date), 'This task'); if (g) return g; }
  const prev = t.date, prevOn = t.doneOn;
  update((s) => { const x = s.tasks.find((y) => y.id === id); if (x) { x.date = date; delete x.doneOn; x.updatedAt = Date.now(); } });
  const label = date === todayKey() ? 'today' : date === addDays(todayKey(), 1) ? 'tomorrow' : fmtDateShort(date);
  toast(`Moved “${t.title}” to ${label}`, {
    action: 'Undo',
    onAction: () => update((s) => { const x = s.tasks.find((y) => y.id === id); if (x) { x.date = prev; if (prevOn) x.doneOn = prevOn; } }),
  });
}

/** Copy a task (not its completion), placed right after the original, with Undo. */
export function duplicateTask(id) {
  const t = getState().tasks.find((x) => x.id === id);
  if (!t) return;
  { const g = held(`dup:${id}`, taskThere(id), () => duplicateTask(id), 'This task'); if (g) return g; }
  const copy = { ...JSON.parse(JSON.stringify(t)), id: uid(), done: false, doneDates: {}, createdAt: Date.now(), updatedAt: Date.now(), order: (t.order || 0) + 0.5 };
  delete copy.missedDates; // a copy starts clean, not missed
  delete copy.completedAt; delete copy.doneAt;
  delete copy.attachments; // photos are copied under new ids below
  update((s) => { s.tasks.push(copy); });
  if (t.attachments?.length) {
    const pid = getActiveProfile()?.id;
    copyFiles(t.attachments, copy.id, pid).then((list) => {
      if (list.length) update((s) => { const x = s.tasks.find((y) => y.id === copy.id); if (x) x.attachments = list; });
    }).catch(() => toast('The copy was made, but its photos couldn’t be copied.', { force: true }));
  }
}

export function reorderTasks(ids) {
  update((s) => {
    ids.forEach((id, i) => { const t = s.tasks.find((x) => x.id === id); if (t) t.order = i; });
  });
}

/**
 * Reorder Today's Anytime list, which mixes tasks and habits. Writes `todayOrder` on every item in
 * the new order, in one update; `order` (used by the Habits tab) is left alone.
 */
export function reorderToday(ids) {
  const write = (map) => update((s) => {
    for (const x of [...s.tasks, ...s.habits]) {
      if (!(x.id in map)) continue;
      if (map[x.id] === null) delete x.todayOrder; else x.todayOrder = map[x.id];
    }
  });
  const st = getState();
  const all = [...st.tasks, ...st.habits];
  const known = new Set(all.map((x) => x.id));
  const visible = ids.filter((id, i) => known.has(id) && ids.indexOf(id) === i);
  const vis = new Set(visible);
  // `todayOrder` is one global number per item, but each day shows a different subset. So merge the
  // dragged day's order into the existing global sequence instead of renumbering only the visible
  // items (which would make other days' orders collide). Visible items that already had a rank
  // reuse their slots in that sequence, in their new order; any others follow the last slot.
  const seq = all.filter((x) => Number.isFinite(x.todayOrder))
    .sort((a, b) => a.todayOrder - b.todayOrder || (a.order || 0) - (b.order || 0)).map((x) => x.id);
  const slots = seq.map((id, i) => (vis.has(id) ? i : -1)).filter((i) => i >= 0);
  const out = seq.filter((id) => !vis.has(id));
  const placed = [];
  slots.forEach((slot, n) => { if (n < visible.length) placed.push([slot, visible[n]]); });
  const rest = visible.slice(slots.length);
  const merged = [];
  let o = 0;
  for (let i = 0; i < seq.length; i++) {
    const hit = placed.find(([slot]) => slot === i);
    if (hit) merged.push(hit[1]);
    else if (!vis.has(seq[i])) merged.push(out[o++]);
    if (i === (slots.length ? slots[slots.length - 1] : -1)) merged.push(...rest);
  }
  if (!slots.length) merged.push(...rest);
  const next = {};
  merged.forEach((id, i) => { next[id] = i; });
  write(next);
}

// ---------- Habits ----------
/** Habits (unlike tasks) can't be done ahead of time: say so instead of silently ignoring the tap. */
function futureHabitToast() { haptic(); toast('Habits can only be completed today or on past days.'); }
export function setHabitValue(id, k, v, { silentUndo = false } = {}) {
  if (k > todayKey()) { futureHabitToast(); return; } // can't complete habits in the future
  const st = getState();
  const before = dayProgress(st, k);
  const h = st.habits.find((x) => x.id === id);
  if (!h) return;
  { const g = held(`habit:${id}:${k}`, habitThere(id), () => setHabitValue(id, k, v, { silentUndo }), 'This habit'); if (g) return g; }
  if (planOn(h, k, st.bible[id]) && !silentUndo) { ctx.openBiblePlan?.(id, k); return; } // a plan habit is completed by reading its passages (a plain check before its start date)
  const prev = habitVal(st, h, k);
  const value = Math.max(0, Math.min(9999, v));
  if (isNoGoal(h)) { // no goal (#47): just the day's count; nothing to complete, celebrate or clear
    update((s) => {
      s.logs[id] = s.logs[id] || {};
      if (value > 0) s.logs[id][k] = value; else delete s.logs[id][k];
    });
    haptic(value > prev ? 10 : 6);
    return;
  }
  const wasDone = prev >= habitTarget(h);
  // Before update(): its render clears ctx.anim, so an add made after it would never animate (1.20.0 item 63).
  if (wasDone && value < habitTarget(h)) ctx.anim.add('u-' + id);
  update((s) => {
    s.logs[id] = s.logs[id] || {};
    if (value > 0) s.logs[id][k] = value; else delete s.logs[id][k];
    // A manual change takes over from the workout link for that day.
    if (s.autoHabit[id]) { delete s.autoHabit[id][k]; if (!Object.keys(s.autoHabit[id]).length) delete s.autoHabit[id]; }
    const hx = s.habits.find((x) => x.id === id);
    if (value >= habitTarget(h)) clearFlag(hx, 'missed', k); // done wins over "missed"
    // When the day was completed (optional, shown in the notification View sheet; since 1.14).
    if (hx) {
      if (value >= habitTarget(h)) { if (!wasDone || !hx.doneAt?.[k]) hx.doneAt = { ...(hx.doneAt || {}), [k]: Date.now() }; }
      else if (hx.doneAt?.[k]) { delete hx.doneAt[k]; if (!Object.keys(hx.doneAt).length) delete hx.doneAt; }
    }
  });
  const nowDone = value >= habitTarget(h);
  if (nowDone && !wasDone) {
    ctx.anim.add('h-' + id); haptic(15);
    if (!silentUndo) celebrateIfDone(k, before);
    if (!silentUndo) offerBiblePlan(id);
  }
  else haptic(6);
}

/**
 * A Bible-like habit asks about a reading plan the first time it is completed (#124), once: the flag is cleared whatever the answer
 * (yes, skip or close). A habit that has a plan by then just loses the flag.
 */
function offerBiblePlan(id) {
  const hb = getState().habits.find((x) => x.id === id);
  if (!hb?.planOffer) return;
  update((s) => { const x = s.habits.find((y) => y.id === id); if (x) delete x.planOffer; });
  if (hb.bible) return;
  setTimeout(() => import('./biblePlan.js').then((m) => m.openBibleSetup({ name: hb.name, onSave: (b) => saveBibleSettings(id, b) })), 700);
}

export function bumpHabit(id, k, delta) {
  if (k > todayKey()) { futureHabitToast(); return; }
  const st = getState();
  const h = st.habits.find((x) => x.id === id);
  if (!h) return;
  const cur = habitVal(st, h, k);
  if (h.goal.type === 'check') { // held: the wanted state, not a flip
    const want = cur >= 1 ? 0 : 1;
    const g = held(`habit:${id}:${k}`, habitThere(id), () => { const st2 = getState(); const x = st2.habits.find((y) => y.id === id); if (x && (habitVal(st2, x, k) >= 1 ? 1 : 0) !== want) bumpHabit(id, k, delta); }, 'This habit');
    if (g) return g;
  } else { const g = held(null, habitThere(id), () => bumpHabit(id, k, delta), 'This habit'); if (g) return g; } // each "one more" counts
  if (h.goal.type === 'check') {
    setHabitValue(id, k, cur >= 1 ? 0 : 1);
  } else {
    if (delta < 0 && cur === 0) return;
    setHabitValue(id, k, cur + delta);
  }
}

/** Clear a habit's value for one day, with Undo. */
export function resetHabitDay(id, k) {
  const st = getState();
  const hb = st.habits.find((x) => x.id === id);
  if (!hb) return;
  if (planOn(hb, k, st.bible[id])) { ctx.openBiblePlan?.(id, k); return; }
  { const g = held(`habit:${id}:${k}`, habitThere(id), () => resetHabitDay(id, k), 'This habit'); if (g) return g; }
  const prev = habitVal(st, hb, k);
  if (!prev) return;
  setHabitValue(id, k, 0);
  toast(`Reset ${hb.name} for ${k === todayKey() ? 'today' : fmtDateShort(k)}`, { action: 'Undo', onAction: () => setHabitValue(id, k, prev, { silentUndo: true }) });
}

/** Toggle a day fully done / not done (used by the week dots and calendars). */
export function toggleHabitDay(id, k) {
  const st = getState();
  const h = st.habits.find((x) => x.id === id);
  if (!h) return;
  if (isNoGoal(h)) { bumpHabit(id, k, 1); return; } // no goal: a tap adds one
  { // held: the wanted state, not a flip
    const want = habitVal(st, h, k) >= habitTarget(h);
    const g = held(`habit:${id}:${k}`, habitThere(id), () => { const st2 = getState(); const x = st2.habits.find((y) => y.id === id); if (x && (habitVal(st2, x, k) >= habitTarget(x)) === want) toggleHabitDay(id, k); }, 'This habit');
    if (g) return g;
  }
  setHabitValue(id, k, habitVal(st, h, k) >= habitTarget(h) ? 0 : habitTarget(h));
}

export function saveHabit(data) {
  let id = data.id;
  update((s) => {
    const existing = id && s.habits.find((x) => x.id === id);
    if (existing) {
      // Plan removed (#101): the run ends and goes to the habit's past plans with its ticks (never loose ticks a new plan would re-use).
      if (existing.bible && data.bible === undefined) archiveRun(s, existing, todayKey());
      Object.assign(existing, data, { updatedAt: Date.now() });
      if (data.warn === undefined) delete existing.warn; // "follow the default"
      if (data.targets === undefined) delete existing.targets; // one time for the whole habit
      if (data.bible === undefined) delete existing.bible; // plan removed: back to a plain habit
    } else {
      id = uid();
      if (data.warn === undefined) delete data.warn;
      if (data.targets === undefined) delete data.targets;
      const maxOrder = s.habits.reduce((m, x) => Math.max(m, x.order || 0), 0);
      s.habits.push({ archived: false, createdAt: todayKey(), ...data, id, order: maxOrder + 1 });
    }
  });
  // The workout link only works with check-off habits.
  const st = getState();
  const hb = st.habits.find((x) => x.id === id);
  if (linkedIds(st.settings).includes(id) && (hb?.goal.type !== 'check' || hb?.bible)) {
    const why = hb?.bible ? 'has a reading plan' : 'is now a count habit';
    update((s) => { clearAutoChecks(s, id); unlinkWorkoutHabit(s, id); });
    setTimeout(() => toast(`Workout link removed: “${hb.name}” ${why}`, { duration: 6000 }), 60);
  }
  return id;
}

/** Remove the checks the workout link made for a habit (manual checks stay). */
function clearAutoChecks(s, hid) {
  const auto = s.autoHabit[hid];
  if (!auto) return;
  const hb = s.habits.find((x) => x.id === hid);
  for (const d of Object.keys(auto)) {
    if (s.logs[hid]) delete s.logs[hid][d];
    if (hb?.doneAt) delete hb.doneAt[d]; // no stale "Completed at" time once the check is gone
  }
  if (hb?.doneAt && !Object.keys(hb.doneAt).length) delete hb.doneAt;
  delete s.autoHabit[hid];
}

const linesOf = (s) => (Array.isArray(s.settings.workoutHabit) ? s.settings.workoutHabit : []);
const linkedIds = (settings) => (Array.isArray(settings.workoutHabit) ? settings.workoutHabit : []).map((l) => l.habitId).filter(Boolean);

/**
 * Change the workout → habit links (#106): `edit(lines)` returns the new list of lines `{ habitId, types }` (a habit on one line only,
 * a line needs at least one type). Taking a habit off the links removes only the checks a workout made (manual checks stay).
 */
export function editWorkoutLines(edit) {
  let undo = null;
  update((s) => {
    const before = linesOf(s).map((l) => ({ ...l, types: [...l.types] }));
    const seen = new Set();
    const next = [];
    for (const l of (edit(before) || []).slice(0, MAX_WORKOUT_LINES)) {
      const habitId = l.habitId && !seen.has(l.habitId) ? l.habitId : null;
      if (habitId) seen.add(habitId);
      const t = WORKOUT_TYPES.filter((x) => (l.types || []).includes(x));
      next.push({ habitId, types: t.length ? t : [...WORKOUT_TYPES] });
    }
    // Habits that leave the links lose the checks a workout made: remember them for Undo.
    const gone = before.filter((l) => l.habitId && !seen.has(l.habitId)).map((l) => l.habitId);
    const days = gone.flatMap((hid) => {
      const hb = s.habits.find((x) => x.id === hid);
      return Object.keys(s.autoHabit[hid] || {}).map((d) => ({ hid, d, log: s.logs[hid]?.[d] ?? null, doneAt: hb?.doneAt?.[d] ?? null }));
    });
    for (const hid of gone) clearAutoChecks(s, hid);
    if (days.length) undo = { before, days };
    s.settings.workoutHabit = next;
    // A habit that is linked again gets the checks of its past workouts back.
    const had = new Set(before.map((l) => l.habitId).filter(Boolean));
    if (next.some((l) => l.habitId && !had.has(l.habitId))) for (const d of new Set(s.workouts.map((w) => w.date))) syncHabitLink(s, d);
  });
  if (undo) {
    toast('Workout link removed', {
      action: 'Undo',
      onAction: () => update((s) => {
        s.settings.workoutHabit = undo.before.slice(0, MAX_WORKOUT_LINES);
        for (const { hid, d, log, doneAt } of undo.days) {
          const hb = s.habits.find((x) => x.id === hid);
          if (!hb) continue;
          s.logs[hid] = s.logs[hid] || {};
          if (log !== null && !(s.logs[hid][d] >= 1)) s.logs[hid][d] = log;
          s.autoHabit[hid] = { ...(s.autoHabit[hid] || {}), [d]: true };
          if (doneAt !== null && !hb.doneAt?.[d]) hb.doneAt = { ...(hb.doneAt || {}), [d]: doneAt };
        }
      }),
    });
  }
}
/** A new empty line below the others. */
export const addWorkoutLine = () => editWorkoutLines((ls) => [...ls, { habitId: null, types: [...WORKOUT_TYPES] }]);
export const removeWorkoutLine = (i) => editWorkoutLines((ls) => ls.filter((_, n) => n !== i));
/** Choose the habit of line `i` (null = none). A habit used on another line moves here (it is on one line only). */
export const setWorkoutLineHabit = (i, habitId) => editWorkoutLines((ls) => ls.map((l, n) => (n === i ? { ...l, habitId: habitId || null } : habitId && l.habitId === habitId ? { ...l, habitId: null } : l)));
export const setWorkoutLineTypes = (i, types) => editWorkoutLines((ls) => ls.map((l, n) => (n === i ? { ...l, types } : l)));

/** After an exercise's type changes, a type-filtered habit link may need re-checking on its dates. */
export function resyncExerciseDates(s, exerciseId) {
  const dates = [...new Set(s.workouts.filter((w) => w.exerciseId === exerciseId).map((w) => w.date))];
  dates.forEach((d) => syncHabitLink(s, d));
}

function unlinkWorkoutHabit(s, id) {
  s.settings.workoutHabit = linesOf(s).map((l) => (l.habitId === id ? { ...l, habitId: null } : l));
}

export function setArchived(id, archived) {
  { const g = held(`habit:${id}`, habitThere(id), () => setArchived(id, archived), 'This habit'); if (g) return g; }
  update((s) => { const x = s.habits.find((y) => y.id === id); if (x) { x.archived = archived; x.updatedAt = Date.now(); } if (archived) unlinkWorkoutHabit(s, id); });
  toast(archived ? 'Habit archived' : 'Habit restored', {
    action: 'Undo',
    onAction: () => update((s) => { const x = s.habits.find((y) => y.id === id); if (x) x.archived = !archived; }),
  });
}

export function deleteHabit(id) {
  const st = getState();
  const habit = st.habits.find((x) => x.id === id);
  if (!habit) return;
  { const g = held(`habit:${id}`, habitThere(id), () => deleteHabit(id), 'This habit'); if (g) return g; }
  const snap = JSON.parse(JSON.stringify(habit));
  const logs = st.logs[id] ? { ...st.logs[id] } : null;
  const auto = st.autoHabit[id] ? { ...st.autoHabit[id] } : null;
  const bible = st.bible[id] ? JSON.parse(JSON.stringify(st.bible[id])) : null;
  const runs = st.bibleRuns?.[id] ? JSON.parse(JSON.stringify(st.bibleRuns[id])) : null;
  const ghost = prepareGhost(document.querySelector(`li[data-id="${CSS.escape(id)}"]`));
  update((s) => { s.habits = s.habits.filter((x) => x.id !== id); delete s.logs[id]; delete s.autoHabit[id]; delete s.bible[id]; delete s.bibleRuns[id]; unlinkWorkoutHabit(s, id); });
  ghost.play();
  toast(`Deleted “${habit.name}”`, {
    action: 'Undo',
    // Per item: keep any days logged meanwhile (e.g. synced from another device).
    onAction: () => update((s) => {
      if (!s.habits.some((x) => x.id === id)) s.habits.push(snap);
      if (logs) s.logs[id] = { ...logs, ...(s.logs[id] || {}) };
      if (auto) s.autoHabit[id] = { ...auto, ...(s.autoHabit[id] || {}) };
      if (bible) s.bible[id] = { ...bible, ...(s.bible[id] || {}) };
      if (runs) s.bibleRuns[id] = { ...runs, ...(s.bibleRuns[id] || {}) };
    }),
  });
}

export function reorderHabits(ids) {
  update((s) => { ids.forEach((id, i) => { const x = s.habits.find((y) => y.id === id); if (x) x.order = i; }); });
}

// ---------- Journal ----------
/** The entry for day k ({note, updatedAt}) or null. */
const journalEntry = (k) => getState().journal[k] || null;
function putJournal(k, entry) {
  update((s) => { if (entry) s.journal[k] = entry; else delete s.journal[k]; });
}

/** Save the journal entry for day k. An empty note removes the entry (with Undo if one existed). */
export function saveJournal(k, { note }) {
  { const g = held(`journal:${k}`, null, () => saveJournal(k, { note }), null); if (g) return g; }
  const prev = journalEntry(k) ? { ...journalEntry(k) } : null;
  const n = String(note || '').slice(0, JOURNAL_STORE_MAX);
  const empty = !n.trim();
  if (empty && !prev) return;
  const next = empty ? null : { note: n, updatedAt: Date.now() };
  putJournal(k, next);
  if (empty) toast('Journal entry deleted', { action: 'Undo', onAction: () => putJournal(k, prev) });
}

/** Delete the entry for day k, with Undo. */
export function deleteJournal(k) {
  { const g = held(`journal:${k}`, null, () => deleteJournal(k), null); if (g) return g; }
  const prev = journalEntry(k) ? { ...journalEntry(k) } : null;
  if (!prev) return;
  putJournal(k, null);
  toast(`Deleted journal entry for ${fmtDateShort(k)}`, { action: 'Undo', onAction: () => putJournal(k, prev) });
}

// ---------- Sleep (#53) ----------
/** Save the sleep entry for day k (the morning it is recorded). Every field is optional; an entry with nothing in it is removed. */
export function saveSleep(k, { rating = null, asleep = null, woke = null, wakeups = null } = {}) {
  { const g = held(`sleep:${k}`, null, () => saveSleep(k, { rating, asleep, woke, wakeups }), null); if (g) return g; }
  const prev = getState().sleep[k] ? { ...getState().sleep[k] } : null;
  const entry = normSleepEntry({ rating, asleep, woke, wakeups, updatedAt: Date.now() });
  if (!entry && !prev) return;
  update((s) => { if (entry) s.sleep[k] = entry; else delete s.sleep[k]; });
  if (!entry) toast('Sleep entry deleted', { action: 'Undo', onAction: () => update((s) => { s.sleep[k] = prev; }) });
}
/** "Skip today": nothing recorded and the check-in isn't asked again that day. Never overwrites a real entry. */
export function skipSleepToday(k) {
  { const g = held(`sleep:${k}`, null, () => skipSleepToday(k), null); if (g) return g; }
  if (getState().sleep[k]) return;
  update((s) => { s.sleep[k] = { rating: null, asleep: null, woke: null, wakeups: null, skipped: true, updatedAt: Date.now() }; });
}
export function deleteSleep(k) {
  { const g = held(`sleep:${k}`, null, () => deleteSleep(k), null); if (g) return g; }
  const prev = getState().sleep[k] ? { ...getState().sleep[k] } : null;
  if (!prev) return;
  update((s) => { delete s.sleep[k]; });
  toast(`Deleted sleep entry for ${fmtDateShort(k)}`, { action: 'Undo', onAction: () => update((s) => { s.sleep[k] = prev; }) });
}

// ---------- Bible reading plan habit (#75) ----------
/**
 * Keep the habit's log in step with the plan ticks on the calendar days `touched`: a day counts as done per the habit's mode (any
 * passage / the day's readings). Only those days change, so other logged days (from before the plan, or an earlier run) stay; a day
 * an ended run ticked is never cleared (#101).
 */
function syncBibleLog(s, hid, touched = []) {
  const hb = s.habits.find((x) => x.id === hid);
  if (!hb?.bible) return;
  const prog = s.bible[hid] || {};
  const done = bibleDoneDates(prog, hb.bible.plan, hb.bible.mode);
  const keep = oldRunDates(s.bibleRuns?.[hid], hb.bibleHistory);
  s.logs[hid] = s.logs[hid] || {};
  for (const d of new Set(touched)) {
    if (!d) continue;
    if (done.has(d)) {
      s.logs[hid][d] = 1;
      if (hb.missed?.[d]) { delete hb.missed[d]; if (!Object.keys(hb.missed).length) delete hb.missed; }
      if (!hb.doneAt?.[d]) hb.doneAt = { ...(hb.doneAt || {}), [d]: Date.now() };
    } else if (s.logs[hid][d] && !keep.has(d)) {
      delete s.logs[hid][d];
      if (hb.doneAt?.[d]) { delete hb.doneAt[d]; if (!Object.keys(hb.doneAt).length) delete hb.doneAt; }
    }
  }
}
const bibleTickDates = (prog) => new Set(Object.values(prog).filter(Array.isArray).flat().filter(Boolean)); // `{ legacy }` wrappers (no plan yet) are skipped

/** Tap a passage on plan day n (viewed on calendar day k): tick it (stamped k) or clear the tick. */
export function toggleBibleReading(hid, n, idx, k) {
  if (k > todayKey()) { futureHabitToast(); return; } // can't read ahead on a future day
  const st = getState();
  const hb = st.habits.find((x) => x.id === hid);
  if (!hb?.bible) return;
  const before = dayProgress(st, k);
  { // held: the wanted state (ticked or not), not a flip (QA M3)
    const ticked = () => !!getState().bible[hid]?.[n]?.[idx];
    const want = !ticked();
    const g = held(`bible:${hid}:${n}:${idx}:${k}`, habitThere(hid), () => { if (ticked() !== want) toggleBibleReading(hid, n, idx, k); }, 'This habit');
    if (g) return g;
  }
  const wasDone = habitVal(st, hb, k) >= 1;
  const prog = st.bible[hid] || {};
  const next = toggleReading(prog, hb.bible.plan, n, idx, k);
  if (next === prog) return;
  // Only the days this plan day's ticks are on can change (#101: other days, e.g. a picked-up run's old days, stay as logged).
  const touched = [...(Array.isArray(prog[n]) ? prog[n] : []), ...(next[n] || [])].filter(Boolean);
  update((s) => {
    if (Object.keys(next).length) s.bible[hid] = next; else delete s.bible[hid];
    syncBibleLog(s, hid, touched);
  });
  const nowDone = habitVal(getState(), hb, k) >= 1;
  if (nowDone && !wasDone) { ctx.anim.add('h-' + hid); haptic(15); celebrateIfDone(k, before); } else haptic(6);
}

/**
 * Move a habit's current plan run (if any) to its past plans (#101): the run's meta goes to `bibleHistory`, its ticks to
 * `bibleRuns[hid][run]`; the habit becomes a plain habit. Logs are not touched. Runs inside update().
 */
function archiveRun(s, x, k) {
  if (!x.bible) return null;
  const hid = x.id, cur = x.bible;
  const prog = s.bible[hid] || {};
  const fin = finishedOn(prog, cur.plan);
  const start = cur.firstStart || cur.start; // a picked-up run shows the day it first started
  const meta = { run: cur.run || 'r0', plan: cur.plan, start, mode: cur.mode, end: fin || (k < start ? start : k), finished: !!fin };
  x.bibleHistory = [...(x.bibleHistory || []).filter((r) => r.run !== meta.run), meta];
  if (Object.keys(prog).length) {
    s.bibleRuns = s.bibleRuns || {};
    s.bibleRuns[hid] = { ...(s.bibleRuns[hid] || {}), [meta.run]: { ...(s.bibleRuns[hid]?.[meta.run] || {}), ...prog } };
  }
  delete s.bible[hid];
  delete x.bible; x.updatedAt = Date.now();
  return meta;
}

/** What Undo needs to put a habit's plan back as it was (only the plan's own fields; other edits made meanwhile stay). */
function planSnap(st, hid) {
  const hb = st.habits.find((x) => x.id === hid);
  return JSON.parse(JSON.stringify({
    fields: { bible: hb.bible, bibleHistory: hb.bibleHistory, goal: hb.goal, targets: hb.targets },
    logs: st.logs[hid] || null, auto: st.autoHabit[hid] || null, wh: st.settings.workoutHabit, runs: st.bibleRuns?.[hid] || null,
  }));
}
/**
 * Undo a plan start/end. Ticks are never dropped: the current run's ticks go back to their run, then the run that was current before
 * comes back out of the ended runs (with every tick it has now).
 */
function restorePlan(hid, snap, keys = ['bible', 'bibleHistory', 'goal', 'targets']) {
  update((s) => {
    const x = s.habits.find((y) => y.id === hid);
    if (!x) return;
    const runs = JSON.parse(JSON.stringify(s.bibleRuns?.[hid] || {}));
    const nowRun = x.bible?.run, snapRun = snap.fields.bible?.run, nowBible = x.bible ? { ...x.bible } : null;
    if (nowRun && s.bible[hid]) {
      // A picked-up run goes back as it was stored (1.24 per-passage ticks stay unexpanded) unless a day was changed meanwhile.
      const was = snap.runs?.[nowRun] || {};
      const back = { ...(runs[nowRun] || {}) };
      for (const [n, v] of Object.entries(s.bible[hid])) {
        const same = was[n] && JSON.stringify(expandRun({ [n]: was[n] }, x.bible.plan)[n] || null) === JSON.stringify(v);
        back[n] = same ? was[n] : v;
      }
      runs[nowRun] = back;
    }
    let cur = null;
    if (snapRun && runs[snapRun]) { cur = runs[snapRun]; delete runs[snapRun]; }
    for (const key of keys) { const v = snap.fields[key]; if (v === undefined || v === null) delete x[key]; else x[key] = v; }
    // A run the Undo takes away that has ticks stays listed in Past plans (never an invisible run).
    if (nowRun && nowRun !== snapRun && runs[nowRun] && Object.keys(runs[nowRun]).length && !(x.bibleHistory || []).some((r) => r.run === nowRun)) {
      const nb = nowBible;
      x.bibleHistory = [...(x.bibleHistory || []), { run: nowRun, plan: nb.plan, start: nb.firstStart || nb.start, mode: nb.mode, end: todayKey() < nb.start ? nb.start : todayKey(), finished: !!finishedOn(runs[nowRun], nb.plan) }];
    }
    x.updatedAt = Date.now();
    s.bibleRuns = s.bibleRuns || {};
    if (Object.keys(runs).length) s.bibleRuns[hid] = runs; else delete s.bibleRuns[hid];
    if (cur && Object.keys(cur).length) s.bible[hid] = cur; else delete s.bible[hid];
    if (!keys.includes('goal')) return; // ending a plan changed nothing else
    if (snap.logs) s.logs[hid] = { ...snap.logs, ...(s.logs[hid] || {}) };
    if (snap.auto) s.autoHabit[hid] = { ...snap.auto, ...(s.autoHabit[hid] || {}) };
    // The habit's workout link line comes back (in its place when that line is still empty, else at the end) unless the habit is linked again.
    const was = (Array.isArray(snap.wh) ? snap.wh : []).findIndex((l) => l.habitId === hid);
    const lns = linesOf(s);
    if (was >= 0 && !lns.some((l) => l.habitId === hid) && (lns[was] || lns.length < MAX_WORKOUT_LINES)) {
      s.settings.workoutHabit = lns[was] && !lns[was].habitId ? lns.map((l, n) => (n === was ? { ...snap.wh[was] } : l)) : [...lns, { ...snap.wh[was] }];
    }
  });
}

/**
 * Start a reading plan on a habit (#101; also #91 "Add a reading plan"). A current run is ended first (kept in Past plans). With
 * `resume` = the id of an ended run, that run comes back with its ticks and its start date moved so its first unread day is due on the
 * chosen start date (`from` keeps the habit plain until then); else a fresh run starts. The habit becomes check-off and leaves the
 * workout link (as before). Logs are not rewritten: days logged by any run stay as they are. Undo puts everything back.
 */
export function startBiblePlan(hid, b, { resume = null, quiet = false } = {}) {
  const st = getState();
  const hb = st.habits.find((x) => x.id === hid);
  const nb = normBible({ plan: b?.plan, start: b?.start, mode: b?.mode });
  if (!hb || !nb) return null;
  const snap = planSnap(st, hid);
  const had = !!hb.bible;
  const k = todayKey();
  let picked = null;
  update((s) => {
    const x = s.habits.find((y) => y.id === hid);
    if (!x) return;
    archiveRun(s, x, k);
    const runs = s.bibleRuns?.[hid] || {};
    if (resume && (runs[resume] || (x.bibleHistory || []).some((r) => r.run === resume))) {
      const prog = {};
      for (const [n, v] of Object.entries(runs[resume] || {})) {
        const arr = Array.isArray(v) ? v : normBibleDay(expandLegacyTicks(nb.plan, Number(n), normBibleDay(v?.legacy) || [])); // 1.24 ticks kept without a plan
        if (arr) prog[n] = arr;
      }
      const cursor = Math.min(cursorDay(prog, nb.plan), planLength(nb.plan));
      const was = (x.bibleHistory || []).find((r) => r.run === resume);
      x.bible = normBible({ ...nb, run: resume, start: pickUpStart(cursor, nb.start), from: nb.start, firstStart: was?.start });
      x.bibleHistory = (x.bibleHistory || []).filter((r) => r.run !== resume);
      delete runs[resume];
      if (s.bibleRuns?.[hid] && !Object.keys(s.bibleRuns[hid]).length) delete s.bibleRuns[hid];
      if (Object.keys(prog).length) s.bible[hid] = prog;
      picked = cursor;
    } else {
      x.bible = normBible({ ...nb, run: 'r' + uid() });
    }
    if (!x.bibleHistory?.length) delete x.bibleHistory;
    x.updatedAt = Date.now();
    // A plan habit is a plain check-off habit and is never linked to workouts.
    x.goal = { type: 'check', target: 1, unit: '' }; delete x.targets;
    clearAutoChecks(s, hid); unlinkWorkoutHabit(s, hid);
  });
  if (!quiet) {
    const name = planById(nb.plan)?.name || 'Reading plan';
    const msg = picked ? `Picked up ${name} at day ${picked}` : had ? `New reading plan: ${name}` : `Reading plan added to “${hb.name}”`;
    toast(msg, { action: 'Undo', onAction: () => restorePlan(hid, snap) });
  }
  return getState().habits.find((x) => x.id === hid)?.bible || null;
}

/** End the habit's current plan (#101): it moves to Past plans with its ticks, the habit becomes a plain check-off habit. With Undo. */
export function endBiblePlan(hid, { quiet = false } = {}) {
  const st = getState();
  const hb = st.habits.find((x) => x.id === hid);
  if (!hb?.bible) return false;
  const snap = planSnap(st, hid);
  const name = planById(hb.bible.plan)?.name || 'Reading plan';
  update((s) => { const x = s.habits.find((y) => y.id === hid); if (x) archiveRun(s, x, todayKey()); });
  // Undo puts back only the plan (bible, bibleHistory): other edits saved with it (e.g. the habit form's goal) stay.
  if (!quiet) toast(`${name} ended. It’s kept in Past plans.`, { action: 'Undo', onAction: () => restorePlan(hid, snap, ['bible', 'bibleHistory']) });
  return true;
}

/**
 * Change the current plan's settings (plan, start date, what counts as done). The ticks stay; the log follows the new mode. A habit with
 * no plan starts one; a different plan while the current one has ticks starts a new run (the current one is kept in Past plans, #101).
 */
export function saveBibleSettings(hid, { plan, start, mode }) {
  const st = getState();
  const hb = st.habits.find((x) => x.id === hid);
  const b = normBible({ plan, start, mode });
  if (!hb || !b) return;
  if (!hb.bible) { startBiblePlan(hid, b, { quiet: true }); return; }
  if (b.plan !== hb.bible.plan && Object.keys(st.bible[hid] || {}).length) { startBiblePlan(hid, b); return; }
  update((s) => {
    const x = s.habits.find((y) => y.id === hid);
    if (!x?.bible) return;
    // Same run; a picked-up run keeps its "back from" day only while its start date is unchanged.
    const same = b.start === x.bible.start;
    x.bible = normBible({ ...b, run: x.bible.run, from: same ? x.bible.from : undefined, firstStart: same ? x.bible.firstStart : undefined }); x.updatedAt = Date.now();
    x.goal = { type: 'check', target: 1, unit: '' }; delete x.targets;
    clearAutoChecks(s, hid); unlinkWorkoutHabit(s, hid);
    syncBibleLog(s, hid, bibleTickDates(s.bible[hid] || {}));
  });
}

/** Add a reading plan to a habit that has none (#91): see startBiblePlan (it can be undone). */
export function addBiblePlan(hid, b, opts = {}) {
  return startBiblePlan(hid, b, opts);
}

// ---------- Weather settings ----------
export function setWeatherUnits(units) {
  update((s) => { s.settings.weather.units = units === 'C' ? 'C' : 'F'; });
}
/** Weather on Today on/off (#107). Turning it on for "My location" selects the current location (a chosen city is selected by addWeatherLocation). */
export function setWeatherOn(on, place = null) {
  update((s) => { s.settings.weather.on = !!on; if (on && place === 'current') s.settings.weather.selected = 'current'; });
}
export function selectWeatherLocation(id) {
  update((s) => {
    const w = s.settings.weather;
    w.selected = id !== 'current' && w.locations.some((l) => l.id === id) ? id : 'current';
  });
}
/** Save a location ({name, lat, lon}) and select it. Coordinates are rounded to 2 decimals (~1 km). Returns false when full. */
export function addWeatherLocation({ name, lat, lon }) {
  const r = (n) => Math.round(n * 100) / 100;
  let ok = true;
  update((s) => {
    const w = s.settings.weather;
    const same = w.locations.find((l) => l.lat === r(lat) && l.lon === r(lon));
    if (same) { w.selected = same.id; return; }
    if (w.locations.length >= 10) { ok = false; return; }
    const loc = { id: uid(), name: String(name || '').trim().slice(0, 80) || 'Saved location', lat: r(lat), lon: r(lon) };
    w.locations.push(loc);
    w.selected = loc.id;
  });
  return ok;
}
export function deleteWeatherLocation(id) {
  const w0 = getState().settings.weather;
  const idx = w0.locations.findIndex((l) => l.id === id);
  if (idx < 0) return;
  const loc = { ...w0.locations[idx] };
  const wasSelected = w0.selected === id;
  update((s) => {
    const w = s.settings.weather;
    w.locations = w.locations.filter((l) => l.id !== id);
    if (w.selected === id) w.selected = w.locations[0]?.id || 'none'; // never falls back to the device location on its own
  });
  toast(`Removed ${loc.name}`, {
    action: 'Undo',
    onAction: () => update((s) => {
      const w = s.settings.weather;
      if (w.locations.some((l) => l.id === id) || w.locations.length >= 10) return;
      w.locations.splice(Math.min(idx, w.locations.length), 0, loc);
      if (wasSelected) w.selected = id;
    }),
  });
}

// ---------- Examples ----------
export function seedExamples() {
  const today = todayKey();
  const examples = [
    { name: 'Drink water', emoji: '💧', color: '#0ea5e9', goal: { type: 'count', target: 8, unit: 'glasses' }, target: null, schedule: { type: 'daily', days: [], times: 3 } },
    { name: 'Morning prayer', emoji: '🙏', color: '#8b5cf6', goal: { type: 'check', target: 1, unit: '' }, target: '09:00', schedule: { type: 'daily', days: [], times: 3 } },
    { name: 'Read Bible', emoji: '📖', color: '#f59e0b', goal: { type: 'check', target: 1, unit: '' }, target: '21:00', schedule: { type: 'daily', days: [], times: 3 } },
    { name: 'Evening prayer', emoji: '🙏', color: '#6366f1', goal: { type: 'check', target: 1, unit: '' }, target: '23:59', schedule: { type: 'daily', days: [], times: 3 } },
    { name: 'Workout', emoji: '🏃', color: '#ef4444', goal: { type: 'check', target: 1, unit: '' }, target: null, schedule: { type: 'perWeek', days: [], times: 3 } },
  ];
  let bibleId = null;
  update((s) => {
    let order = s.habits.reduce((m, x) => Math.max(m, x.order || 0), 0);
    for (const e of examples) {
      if (s.habits.some((x) => x.name === e.name)) continue;
      const id = uid();
      if (e.name === 'Read Bible') bibleId = id;
      s.habits.push({ id, reminder: null, archived: false, createdAt: today, order: ++order, ...(e.name === 'Read Bible' ? { planOffer: true } : {}), ...e });
    }
  });
  return bibleId;
}

// ---------- Workouts ----------
/**
 * What a workout/exercise delete removes, for Undo: the deleted items themselves and the linked
 * habit's days they touched. Undo puts back only those (re-found by id), never a whole old list, so
 * edits that arrived meanwhile (another device via sync) are kept.
 */
function workoutSnapshot(s, { workoutIds = [], exerciseId = null } = {}) {
  const hids = linkedIds(s.settings);
  const workouts = s.workouts.filter((w) => workoutIds.includes(w.id));
  const dates = [...new Set(workouts.map((w) => w.date))];
  return JSON.parse(JSON.stringify({
    workouts, exercise: exerciseId ? s.exercises.find((e) => e.id === exerciseId) || null : null,
    days: hids.flatMap((hid) => dates.map((d) => ({ hid, d, log: s.logs[hid]?.[d] ?? null, auto: !!s.autoHabit[hid]?.[d] }))),
  }));
}
function restoreSnapshot(snap) {
  update((s) => {
    if (snap.exercise && !s.exercises.some((e) => e.id === snap.exercise.id)) s.exercises.push(snap.exercise);
    for (const w of snap.workouts) if (!s.workouts.some((x) => x.id === w.id)) s.workouts.push(w);
    for (const { hid, d, log, auto } of snap.days) {
      if (!s.habits.some((x) => x.id === hid)) continue;
      s.logs[hid] = s.logs[hid] || {};
      if (log !== null) s.logs[hid][d] = log;
      if (auto) s.autoHabit[hid] = { ...(s.autoHabit[hid] || {}), [d]: true };
    }
  });
}

/** A new exercise record (#135): cardio, or strength with an implement (Barbell when none is given; the old type 'bodyweight' = the Bodyweight implement). */
export function newExerciseRecord(id, { name, type, implement }) {
  const base = { id, name: String(name).slice(0, 60) };
  const tail = { archived: false, createdAt: Date.now() };
  if (type === 'cardio') return { ...base, type: 'cardio', ...tail };
  const impl = type === 'bodyweight' ? 'bodyweight' : IMPLEMENT_IDS.includes(implement) ? implement : 'barbell';
  return { ...base, type: 'strength', implement: impl, ...tail };
}

/** Create an exercise on its own (the Start sheet's "New exercise", #133) and return its id. */
export function createExercise(data) {
  const id = uid();
  update((s) => { s.exercises.push(newExerciseRecord(id, data)); });
  return id;
}

/**
 * Save a workout (new or edited). `newExercise` = { name, type, implement } creates the exercise first.
 * Shows a 🏆 takeover (no Undo) when it sets a personal record.
 */
export function saveWorkout(data, { newExercise = null } = {}) {
  let id = data.id;
  // Records this entry already held, so re-saving it (or changing only a note/date) doesn't celebrate again.
  const before = getState().workouts.find((w) => w.id === id);
  const had = before ? computeRecords(getState(), before.exerciseId).records.get(id) || [] : [];
  let exerciseId = data.exerciseId;
  const beforeSummary = exerciseById(getState(), exerciseId) ? computeRecords(getState(), exerciseId).summary : null; // the old values for the celebration
  let oldDate = null;
  update((s) => {
    if (newExercise) {
      exerciseId = uid();
      s.exercises.push(newExerciseRecord(exerciseId, newExercise));
    }
    const entry = { ...data, exerciseId };
    const existing = id && s.workouts.find((w) => w.id === id);
    if (existing) { oldDate = existing.date; Object.assign(existing, entry); if (!('repsDone' in entry)) delete existing.repsDone; if (!('setTimes' in entry)) delete existing.setTimes; } else {
      id = uid();
      s.workouts.push({ ...entry, id, createdAt: Date.now() });
    }
    syncHabitLink(s, entry.date);
    if (oldDate && oldDate !== entry.date) syncHabitLink(s, oldDate);
  });
  const st = getState();
  const w = st.workouts.find((x) => x.id === id);
  const ex = exerciseById(st, exerciseId);
  const labels = (computeRecords(st, exerciseId).records.get(id) || [])
    .filter((r) => !had.some((o) => o.kind === r.kind && o.value === r.value));
  if (labels.length) {
    ctx.anim.add('w-' + id);
    haptic([20, 40, 20]);
    // #116: plates slam on the bar (cardio: the finish tape; bodyweight: a rep counter), e.g. "New 3×5 max: Squat 235 lbs".
    const unit = st.settings.weightUnit;
    const weight = w.lines.reduce((m, l) => (l.weight > 0 ? Math.max(m, convWeight(l.weight, lineUnit(l, w), unit)) : m), 0);
    celebratePR({ ex, labels, before: beforeSummary, st, weight });
  }
  return id;
}

export function deleteWorkout(id) {
  const st = getState();
  const w = st.workouts.find((x) => x.id === id);
  if (!w) return;
  const ex = exerciseById(st, w.exerciseId);
  const snap = workoutSnapshot(st, { workoutIds: [id] });
  update((s) => { s.workouts = s.workouts.filter((x) => x.id !== id); syncHabitLink(s, w.date); });
  toast(`Deleted ${ex?.name || 'workout'}`, { action: 'Undo', onAction: () => restoreSnapshot(snap) });
}

/** Archive / unarchive an exercise, with Undo. */
export function setExerciseArchived(id, archived) {
  const ex = exerciseById(getState(), id);
  if (!ex) return;
  update((s) => { const e = s.exercises.find((x) => x.id === id); if (e) e.archived = archived; });
  toast(`${ex.name} ${archived ? 'archived' : 'restored'}`, {
    action: 'Undo', onAction: () => update((s) => { const e = s.exercises.find((x) => x.id === id); if (e) e.archived = !archived; }),
  });
}

/** Delete an exercise and all of its workouts (Undo restores both). */
export function deleteExercise(id) {
  const st = getState();
  const ex = exerciseById(st, id);
  if (!ex) return;
  const snap = workoutSnapshot(st, { workoutIds: st.workouts.filter((w) => w.exerciseId === id).map((w) => w.id), exerciseId: id });
  const dates = [...new Set(st.workouts.filter((w) => w.exerciseId === id).map((w) => w.date))];
  update((s) => {
    s.exercises = s.exercises.filter((e) => e.id !== id);
    s.workouts = s.workouts.filter((w) => w.exerciseId !== id);
    dates.forEach((d) => syncHabitLink(s, d));
  });
  toast(`Deleted ${ex.name}`, { action: 'Undo', onAction: () => restoreSnapshot(snap) });
}
