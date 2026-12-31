// State mutations used by views and forms (rules: docs/logic-rules.md › Task completion).
import { WORKOUT_TYPES, MAX_WORKOUT_LINES, update, getState, uid, normSleepEntry, normBible, normBibleDay, getExternal } from './store.js';
import { toggleReading, doneDates as bibleDoneDates, expandLegacyTicks, planOn, finishedOn, cursorDay, planLength, pickUpStart, oldRunDates, expandRun } from './bibleLogic.js';
import { planById } from './biblePlans.js';
import { ctx } from './ctx.js';
import { toast, haptic, confirmDialog } from './ui.js';
import { takeover } from './takeover.js';
import { prepareGhost } from './motion.js';
import { isRecurring, isPerWeek, isTaskDone, isTaskMissed, habitStart, habitTarget, habitVal, habitFirstDay, isNoGoal, stopFrom, endFields } from './logic.js';
import { COUNT_MAX, archiveIn, habitAt, ruleChanged, rulesBefore } from './habitRules.js';
import { todayKey, fmtDateShort, addDays } from './dates.js';
import { syncHabitLink, computeRecords, exerciseById, convWeight, lineUnit, IMPLEMENT_IDS } from './workouts.js';
import { celebratePR } from './prCelebration.js';
import { dayCount } from './dayCount.js';
import { movableDay, moveOneIn, undoMoveIn, movedText } from './moveOne.js';
import { cutAt, editTask, halfOn, halvesOf, nextOn } from './taskEdit.js';
import { finishIn, finishedOf, nowWhen, refinishIn, whenWords } from './finish.js';
import { askWhen, pickWhen } from './askWhen.js';
import { onFamilyDone, model as famModel } from './family.js';
import { theirHabit } from './extGuard.js';
import { refused } from './freshGate.js'; // view only while the app updates after an open / resume

function celebrateIfDone(k, before, undo = null) {
  const after = dayCount(getState(), k);
  if (before.pct < 1 && after.pct === 1 && after.total > 0) {
    const message = k === todayKey() ? 'Everything done for today. Nice work!' : 'Everything done for that day';
    // The takeover replaces any toast, so its Undo moves onto it.
    ctx.afterCheer(() => takeover({ emoji: '🎉', message, confetti: true, ...(undo ? { action: 'Undo', onAction: undo } : {}) }));
    haptic([20, 40, 20]);
    return true;
  }
  return false;
}
// A household item can be the day's last one too.
onFamilyDone((e, forAid) => {
  const me = famModel()?.me, whose = getExternal()?.aid || me;
  if (e.mine && e.date === todayKey() && (forAid || me) === whose) celebrateIfDone(e.date, { pct: 0 });
});

export function setTaskDone(id, k, value) {
  const g = refused(); if (g) return g;
  update((s) => {
    const x = s.tasks.find((y) => y.id === id);
    if (!x) return;
    if (isRecurring(x)) {
      if (value) { x.doneDates[k] = true; x.doneAt = { ...(x.doneAt || {}), [k]: Date.now() }; }
      else { delete x.doneDates[k]; if (x.doneAt) { delete x.doneAt[k]; if (!Object.keys(x.doneAt).length) delete x.doneAt; } }
    } else {
      x.done = !!value;
      if (value) x.completedAt = Date.now(); else { delete x.completedAt; delete x.doneOn; }
    }
    if (value) clearFlag(x, 'missedDates', isRecurring(x) ? k : null);
    x.updatedAt = Date.now();
  });
}

function clearFlag(obj, field, k) {
  if (!obj?.[field]) return;
  if (k === null) delete obj[field];
  else { delete obj[field][k]; if (!Object.keys(obj[field]).length) delete obj[field]; }
}

// ---------- Missed ----------
export function setMissed(kind, id, k, on, { silent = false } = {}) {
  if (k > todayKey()) return;
  const field = kind === 'task' ? 'missedDates' : 'missed';
  const list = kind === 'task' ? 'tasks' : 'habits';
  const item = getState()[list].find((x) => x.id === id);
  if (!item || (kind === 'habit' && theirHabit())) return;
  const g = refused(); if (g) return g;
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
  { const g = refused(); if (g) return g; }
  const was = isTaskDone(t, k);
  if (was && t.earlyOf && !isRecurring(t)) { giveBackEarly(t); return; }
  if (was && t.lateOf && !isRecurring(t)) { giveBackLate(t); return; }
  if (!was && !isRecurring(t) && t.done && t.doneOn && k !== t.doneOn) { toast(`“${t.title}” was finished on ${fmtDateShort(t.doneOn)}`); return; }
  if (k < todayKey()) {
    // Past day, completed on time: re-checking in this session restores the original completion (never rewritten as late).
    if (was) { uncheckPastDay(t, k); return; }
    const mark = removedOnTime.get(id + '|' + k);
    if (mark) { removedOnTime.delete(id + '|' + k); restoreCompletion(id, k, mark); haptic(12); return; }
    askWhen(t.title, isPerWeek(t) ? null : k).then((when) => { if (when) finishTask(id, k, when); }); return;
  }
  const before = dayCount(st, k);
  if (!was) ctx.anim.add('t-' + id); else ctx.anim.add('u-' + id);
  if (!was) noteMissed(t, k);
  setTaskDone(id, k, !was);
  haptic(was ? 5 : 12);
  if (was || celebrateIfDone(k, before)) return;
  doneToast(t.title, nowWhen(), { change: () => changeDone(id, k), undo: () => undoDone(id, k) });
}
const missedWas = new Map(); // the missed mark a check-off took away
const noteMissed = (t, k) => { if (isTaskMissed(t, k)) missedWas.set(t.id + '|' + k, isRecurring(t) ? { [k]: true } : { ...t.missedDates }); else missedWas.delete(t.id + '|' + k); };
/** Undo of a check-off: a task marked missed before is marked missed again. */
export function undoDone(id, k) {
  const find = (s) => s.tasks.find((y) => y.id === id), was = missedWas.get(id + '|' + k), t = find(getState());
  if (!t || !isTaskDone(t, k)) return;
  toggleTask(id, k);
  if (!was || !find(getState()) || isTaskDone(find(getState()), k)) return;
  missedWas.delete(id + '|' + k);
  update((s) => { const x = find(s); x.missedDates = { ...(x.missedDates || {}), ...was }; x.updatedAt = Date.now(); });
}

const removedOnTime = new Map();
const snapCompletion = (t, k) => JSON.parse(JSON.stringify(isRecurring(t)
  ? { rec: true, done: !!t.doneDates?.[k], at: t.doneAt?.[k] }
  : { rec: false, done: t.done, at: t.completedAt, missed: t.missedDates, doneOn: t.doneOn })) ;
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

/** Copies of the tasks a finish touches (`id` and what `run` adds), put back by the returned undo. */
function undoable(id, run) {
  const st = getState(), was = new Map(st.tasks.map((t) => [t.id, t])), t = was.get(id);
  const ids = new Set([id, t?.lateOf?.id].filter(Boolean)), before = [...ids].map((x) => was.get(x)).filter(Boolean).map((x) => JSON.parse(JSON.stringify(x)));
  update(run);
  const added = getState().tasks.filter((x) => !was.has(x.id)).map((x) => x.id);
  return () => update((s) => {
    s.tasks = s.tasks.filter((x) => !added.includes(x.id));
    for (const x of before) { const i = s.tasks.findIndex((y) => y.id === x.id); if (i < 0) s.tasks.push(x); else s.tasks[i] = x; }
  });
}
const saidDone = (title, when) => (document.body.classList.contains('guide-on') ? `Done: ${title}${when.day === todayKey() ? '' : `, ${whenWords(when, todayKey(), getState().settings.timeFormat)}`}`
  : `Done ${whenWords(when, todayKey(), getState().settings.timeFormat)}`);
/** The message after a check-off: when it was done, Change and Undo. Household ones use it, too (whoDid.js). */
export const doneToast = (title, when, { change, undo }) => toast(saidDone(title, when), { more: change && { label: 'Change', run: change }, action: 'Undo', onAction: undo });

/** Task due on `k` finished `when` ({ day, at }), said so with Change and Undo. */
export function finishTask(id, k, when) {
  const t = getState().tasks.find((x) => x.id === id), today = todayKey();
  if (!t) return;
  { const g = refused(); if (g) return g; }
  if (isRecurring(t) && getState().tasks.some((y) => y.lateOf && y.lateOf.id === id && y.lateOf.date === k)) { toast(`“${t.title}” was already finished late for ${fmtDateShort(k)}`); return; }
  const before = dayCount(getState(), today);
  ctx.anim.add('t-' + id);
  noteMissed(t, k);
  const undo = undoable(id, (s) => finishIn(s, id, k, when, Date.now()));
  haptic(12);
  if (when.day === today && celebrateIfDone(today, before, undo)) return;
  const at = isRecurring(t) && !isPerWeek(t) && when.day > k ? `late-${id}-${k}` : id;
  doneToast(t.title, when, { change: () => changeDone(at, at === id && isPerWeek(t) ? when.day : k), undo });
}
/** Asks for another day and time for a task that is done, shown on day `k`. */
export async function changeDone(id, k) {
  const t = getState().tasks.find((x) => x.id === id), was = t && finishedOf(t, k);
  if (!was) return;
  { const g = refused(); if (g) return g; }
  const when = await pickWhen(t.title, was.when);
  if (!when || !getState().tasks.some((x) => x.id === id)) return;
  let now = id;
  const undo = undoable(id, (s) => { now = refinishIn(s, id, k, when, Date.now()); });
  doneToast(t.title, when, { change: () => changeDone(now, isRecurring(t) && isPerWeek(t) ? when.day : k), undo });
}

function giveBackLate(copy) {
  const snap = JSON.parse(JSON.stringify(copy));
  update((s) => { s.tasks = s.tasks.filter((y) => y.id !== copy.id); });
  haptic(5);
  toast(`“${copy.title}” is not done for ${fmtDateShort(copy.lateOf.date)}`, { action: 'Undo', onAction: () => update((s) => { if (!s.tasks.some((y) => y.id === snap.id)) s.tasks.push(snap); }) });
}

/** Complete a not-yet-due task ahead of time; it counts as completed today (docs/logic-rules.md). */
export function completeTaskEarly(id, k) {
  const st = getState();
  const t = st.tasks.find((x) => x.id === id);
  const today = todayKey();
  // A repeating task is done on its own days (user, 2026-12-21); `earlyOf` copies made before stay undoable.
  if (!t || k <= today || isRecurring(t)) return;
  { const g = refused(); if (g) return g; }
  const before = dayCount(st, today);
  ctx.anim.add('t-' + id);
  const prev = { date: t.date, done: t.done, completedAt: t.completedAt };
  update((s) => {
    const x = s.tasks.find((y) => y.id === id);
    if (!x) return;
    x.date = today; x.done = true; x.completedAt = Date.now(); x.updatedAt = Date.now();
  });
  const undo = () => update((s) => {
    const x = s.tasks.find((y) => y.id === id);
    if (!x) return;
    x.date = prev.date; x.done = prev.done; x.updatedAt = Date.now();
    if (prev.completedAt) x.completedAt = prev.completedAt; else delete x.completedAt;
  });
  haptic(12);
  if (!celebrateIfDone(today, before, undo)) toast(`Done early: “${t.title}” counts as completed today`, { action: 'Undo', onAction: undo });
}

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
  { const g = refused(); if (g) return g; }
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

/** `past`: false: a changed repeat leaves the days before today as they were. */
export function saveTask(data, { past = null } = {}) {
  let id = data.id;
  update((s) => {
    const existing = data.id && s.tasks.find((t) => t.id === data.id);
    if (existing) {
      editTask(s, data.id, data, { today: todayKey(), now: Date.now(), newId: uid(), keep: past === false });
    } else {
      const maxOrder = s.tasks.reduce((m, t) => Math.max(m, t.order || 0), 0);
      id = uid();
      ctx.anim.add('new-' + id);
      s.tasks.push({
        notes: '', time: null, duration: null, category: null, reminder: null, reminderAt: null,
        recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [],
        createdAt: Date.now(), ...data, id, order: maxOrder + 1,
      });
      if (!data.endsOn) delete s.tasks[s.tasks.length - 1].endsOn;
    }
  });
  return id;
}

export async function deleteTask(id, k) {
  const st = getState();
  const t = st.tasks.find((x) => x.id === id);
  if (!t) return false;
  { const g = refused(); if (g) return g.then((r) => !!r); }
  if (isRecurring(t)) {
    const { askRepeat } = await import('./repeatDelete.js');
    const choice = await askRepeat(t.title, k, 'Your past check-offs stay unless you delete the whole series.');
    if (!choice || !getState().tasks.some((x) => x.id === id)) return false;
    // A repeat changed from some day on is one task to him: its parts go together.
    const all = halvesOf(getState().tasks, getState().tasks.find((x) => x.id === id));
    if (choice === 'one') { skipTaskDay(halfOn(all, k).id, k, `Removed from ${fmtDateShort(k)}`); return true; }
    const start = choice === 'after' ? stopFrom(k, all.some((x) => isTaskDone(x, todayKey()))) : null, { gone, cut } = cutAt(all, start);
    if (cut.length || gone.length !== 1 || gone[0].id !== id) return endSeries(t.title, start, gone, cut);
  }
  const snapshot = JSON.parse(JSON.stringify(t));
  const index = st.tasks.indexOf(t);
  const ghost = prepareGhost(document.querySelector(`li.task[data-id="${CSS.escape(id)}"]`));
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
  toast(`Deleted “${t.title}”`, {
    action: 'Undo',
    // Re-insert only this task (never a whole old state: remote edits may have arrived meanwhile).
    onAction: () => update((s) => { if (!s.tasks.some((x) => x.id === snapshot.id)) s.tasks.splice(Math.min(index, s.tasks.length), 0, snapshot); setException(s, true); }),
  });
  return true;
}

/** Takes `gone` out and ends `cut` the day before `start`. */
function endSeries(title, start, gone, cut) {
  const FIELDS = ['endsOn', 'exceptions', 'doneDates', 'missedDates', 'doneAt'], ids = new Set(gone.map((t) => t.id));
  const took = JSON.parse(JSON.stringify(gone)), prev = JSON.parse(JSON.stringify(cut));
  update((s) => {
    s.tasks = s.tasks.filter((x) => !ids.has(x.id));
    for (const { id } of prev) {
      const x = s.tasks.find((y) => y.id === id);
      Object.assign(x, endFields(x, start), { updatedAt: Date.now() });
      for (const f of ['missedDates', 'doneAt']) if (x[f] && !Object.keys(x[f]).length) delete x[f];
    }
  });
  toast(start ? `Deleted “${title}” from ${start === todayKey() ? 'today' : fmtDateShort(start)} on` : `Deleted “${title}”`, {
    action: 'Undo',
    onAction: () => update((s) => {
      for (const p of prev) { const x = s.tasks.find((y) => y.id === p.id); if (x) for (const f of FIELDS) { if (p[f] === undefined) delete x[f]; else x[f] = p[f]; } }
      for (const t of took) if (!s.tasks.some((x) => x.id === t.id)) s.tasks.push(t);
    }),
  });
  return true;
}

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
  toast(`Deleted “${t.title}”`, {
    action: 'Undo',
    onAction: () => update((s) => { if (!s.tasks.some((x) => x.id === snapshot.id)) s.tasks.splice(Math.min(index, s.tasks.length), 0, snapshot); }),
  });
  return true;
}

export function skipTaskDay(id, k, msg = `Skipped ${fmtDateShort(k)}`) {
  const t = getState().tasks.find((x) => x.id === id);
  if (!t) return;
  { const g = refused(); if (g) return g; }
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

/** One day of a repeating task goes to another day; the repeat itself stays as it is. */
export function moveOneDay(id, k, date) {
  const t = getState().tasks.find((x) => x.id === id);
  if (!t || !date || date === k || !movableDay(t, k, todayKey())) return;
  { const g = refused(); if (g) return g; }
  const copyId = uid();
  update((s) => { moveOneIn(s, id, k, date, copyId, Date.now()); });
  toast(movedText(t.title, k, date, todayKey()), { action: 'Undo', onAction: () => update((s) => { undoMoveIn(s, id, k, copyId, Date.now()); }) });
}

export function moveTask(id, date) {
  const t = getState().tasks.find((x) => x.id === id);
  if (!t || !date || t.date === date) return;
  { const g = refused(); if (g) return g; }
  const prev = t.date, prevOn = t.doneOn;
  update((s) => { const x = s.tasks.find((y) => y.id === id); if (x) { x.date = date; delete x.doneOn; x.updatedAt = Date.now(); } });
  const label = date === todayKey() ? 'today' : date === addDays(todayKey(), 1) ? 'tomorrow' : fmtDateShort(date);
  toast(`Moved “${t.title}” to ${label}`, {
    action: 'Undo',
    onAction: () => update((s) => { const x = s.tasks.find((y) => y.id === id); if (x) { x.date = prev; if (prevOn) x.doneOn = prevOn; } }),
  });
}

export function duplicateTask(id) {
  const t = getState().tasks.find((x) => x.id === id);
  if (!t) return;
  { const g = refused(); if (g) return g; }
  const copy = { ...JSON.parse(JSON.stringify(t)), id: uid(), done: false, doneDates: {}, createdAt: Date.now(), updatedAt: Date.now(), order: (t.order || 0) + 0.5 };
  // The copy starts fresh: nothing of the first one's own days, and no days before today.
  for (const f of ['missedDates', 'completedAt', 'doneAt', 'doneOn', 'lateOf', 'earlyOf', 'alsoDone', 'lentDays', 'clearedBefore', 'series', 'coverOf']) delete copy[f];
  copy.exceptions = [];
  const today = todayKey(), again = isRecurring(copy) && copy.date < today;
  if (again) copy.clearedBefore = today;
  const ended = again && copy.endsOn < today; // e.g. the part before a changed repeat: its copy would never show
  if (ended) delete copy.endsOn;
  update((s) => { s.tasks.push(copy); });
  if (ended) toast(`The copy starts ${fmtDateShort(nextOn(copy, today))}`);
}

export function reorderTasks(ids) {
  update((s) => {
    ids.forEach((id, i) => { const t = s.tasks.find((x) => x.id === id); if (t) t.order = i; });
  });
}

/** `hhIds`: every household item id this person can see; their places live in settings.hhAnyOrder (their own, synced to their devices only). */
export function reorderToday(ids, hhIds = null) {
  const hh = new Set(hhIds || []);
  const write = (map) => update((s) => {
    for (const x of [...s.tasks, ...s.habits]) {
      if (!(x.id in map)) continue;
      if (map[x.id] === null) delete x.todayOrder; else x.todayOrder = map[x.id];
    }
    if (hhIds) {
      const ord = {};
      for (const [id, n] of Object.entries(map)) if (hh.has(id)) ord[id] = n;
      if (Object.keys(ord).length) s.settings.hhAnyOrder = ord; else delete s.settings.hhAnyOrder;
    }
  });
  const st = getState();
  const hhOrd = st.settings.hhAnyOrder || {};
  const all = [...st.tasks, ...st.habits, ...[...hh].map((id) => ({ id, todayOrder: hhOrd[id] }))];
  const known = new Set(all.map((x) => x.id));
  const visible = ids.filter((id, i) => known.has(id) && ids.indexOf(id) === i);
  const vis = new Set(visible);
  // `todayOrder` is global but each day shows a subset: merge into the global sequence (docs/logic-rules.md).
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
function futureHabitToast() { haptic(); toast('Habits can only be completed today or on past days.'); }
export function setHabitValue(id, k, v, { silentUndo = false } = {}) {
  if (k > todayKey()) { futureHabitToast(); return; }
  const st = getState();
  const before = dayCount(st, k);
  const cur = st.habits.find((x) => x.id === id), h = cur && habitAt(cur, k);
  if (!h || theirHabit()) return;
  { const g = refused(); if (g) return g; }
  if (planOn(h, k, st.bible[id]) && !silentUndo) { ctx.openBiblePlan?.(id, k); return; }
  const prev = habitVal(st, h, k);
  const value = Math.max(0, Math.min(COUNT_MAX, v));
  if (isNoGoal(h)) {
    update((s) => {
      s.logs[id] = s.logs[id] || {};
      if (value > 0) s.logs[id][k] = value; else delete s.logs[id][k];
    });
    haptic(value > prev ? 10 : 6);
    return;
  }
  const wasDone = prev >= habitTarget(h);
  // Before update(): its render clears ctx.anim (1.20.0 item 63).
  if (wasDone && value < habitTarget(h)) ctx.anim.add('u-' + id);
  update((s) => {
    s.logs[id] = s.logs[id] || {};
    if (value > 0) s.logs[id][k] = value; else delete s.logs[id][k];
    if (s.autoHabit[id]) { delete s.autoHabit[id][k]; if (!Object.keys(s.autoHabit[id]).length) delete s.autoHabit[id]; }
    const hx = s.habits.find((x) => x.id === id);
    if (value >= habitTarget(h)) clearFlag(hx, 'missed', k);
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
  const hb = st.habits.find((x) => x.id === id), h = hb && habitAt(hb, k);
  if (!h || theirHabit()) return;
  const cur = habitVal(st, h, k);
  { const g = refused(); if (g) return g; }
  if (h.goal.type === 'check') {
    setHabitValue(id, k, cur >= 1 ? 0 : 1);
  } else {
    if (delta < 0 && cur === 0) return;
    setHabitValue(id, k, cur + delta);
  }
}

export function resetHabitDay(id, k) {
  const st = getState();
  const hb = st.habits.find((x) => x.id === id);
  if (!hb || theirHabit()) return;
  if (planOn(hb, k, st.bible[id])) { ctx.openBiblePlan?.(id, k); return; }
  { const g = refused(); if (g) return g; }
  const prev = habitVal(st, hb, k);
  if (!prev) return;
  setHabitValue(id, k, 0);
  toast(`Reset ${hb.name} for ${k === todayKey() ? 'today' : fmtDateShort(k)}`, { action: 'Undo', onAction: () => setHabitValue(id, k, prev, { silentUndo: true }) });
}

export function toggleHabitDay(id, k) {
  const st = getState();
  const hb = st.habits.find((x) => x.id === id), h = hb && habitAt(hb, k);
  if (!h || theirHabit()) return;
  if (isNoGoal(h)) { bumpHabit(id, k, 1); return; }
  { const g = refused(); if (g) return g; }
  setHabitValue(id, k, habitVal(st, h, k) >= habitTarget(h) ? 0 : habitTarget(h));
}

function keepRules(s, x, old, past = false) {
  const today = todayKey(), was = !ruleChanged(old, x) ? old.was : past || habitStart(s, x) >= today ? undefined : rulesBefore(old, x, today);
  if (was || ruleChanged(old, x)) x.was = was || []; // [], not absent: sync/heal.js
}
export const tellFirstDay = (hb) => { if (hb.createdAt > todayKey()) setTimeout(() => toast(`“${hb.name}” starts tomorrow, since its time has passed today.`, { duration: 6000 }), 60); };
/** `past`: a new goal or new days count for the days before today, too. */
export function saveHabit(data, { past = false } = {}) {
  let id = data.id;
  update((s) => {
    const existing = id && s.habits.find((x) => x.id === id);
    if (existing) {
      const old = { ...existing };
      if (existing.bible && data.bible === undefined) archiveRun(s, existing, todayKey());
      Object.assign(existing, data, { updatedAt: Date.now() });
      keepRules(s, existing, old, past);
      if (data.warn === undefined) delete existing.warn;
      if (data.targets === undefined) delete existing.targets;
      if (data.bible === undefined) delete existing.bible;
    } else {
      id = uid();
      if (data.warn === undefined) delete data.warn;
      if (data.targets === undefined) delete data.targets;
      const maxOrder = s.habits.reduce((m, x) => Math.max(m, x.order || 0), 0);
      s.habits.push({ archived: false, createdAt: habitFirstDay(data), ...data, id, order: maxOrder + 1 });
    }
  });
  const st = getState();
  const hb = st.habits.find((x) => x.id === id);
  if (!data.id && hb) tellFirstDay(hb);
  if (linkedIds(st.settings).includes(id) && (hb?.goal.type !== 'check' || hb?.bible)) {
    const why = hb?.bible ? 'has a reading plan' : hb?.goal.type === 'none' ? 'has no goal now' : 'is counted now';
    update((s) => unlinkWorkoutHabit(s, id));
    setTimeout(() => linkOff(id, `“${hb.name}” ${why}, so its workout link is off.`), 60);
  }
  return id;
}

function clearAutoChecks(s, hid) {
  const auto = s.autoHabit[hid];
  if (!auto) return;
  const hb = s.habits.find((x) => x.id === hid);
  for (const d of Object.keys(auto)) {
    if (s.logs[hid]) delete s.logs[hid][d];
    if (hb?.doneAt) delete hb.doneAt[d];
  }
  if (hb?.doneAt && !Object.keys(hb.doneAt).length) delete hb.doneAt;
  delete s.autoHabit[hid];
}

const linesOf = (s) => (Array.isArray(s.settings.workoutHabit) ? s.settings.workoutHabit : []);
const linkedIds = (settings) => (Array.isArray(settings.workoutHabit) ? settings.workoutHabit : []).map((l) => l.habitId).filter(Boolean);

export function editWorkoutLines(edit) {
  let gone = [];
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
    gone = before.filter((l) => l.habitId && !seen.has(l.habitId)).map((l) => l.habitId);
    s.settings.workoutHabit = next;
    const had = new Set(before.map((l) => l.habitId).filter(Boolean));
    if (next.some((l) => l.habitId && !had.has(l.habitId))) for (const d of new Set(s.workouts.map((w) => w.date))) syncHabitLink(s, d);
  });
  for (const id of gone) linkOff(id, 'Link off.');
}
/** The days workouts checked off stay, still marked as theirs: linked again, each counts once. */
function linkOff(id, text) {
  const auto = Object.keys(getState().autoHabit[id] || {}), n = auto.length;
  if (!n) { if (text !== 'Link off.') toast(text, { duration: 6000 }); return; }
  toast(`${text} Your ${n === 1 ? 'day is' : `${n} days are`} kept.`, { duration: 6000, action: 'Remove them', onAction: () => {
    const st = getState(), hb = st.habits.find((x) => x.id === id);
    if (!hb) return;
    const days = Object.keys(st.autoHabit[id] || {}).map((d) => ({ d, log: st.logs[id]?.[d] ?? null, doneAt: hb.doneAt?.[d] ?? null }));
    update((s) => clearAutoChecks(s, id));
    toast(`${days.length === 1 ? '1 day' : `${days.length} days`} removed`, { action: 'Undo', onAction: () => update((s) => {
      const x = s.habits.find((y) => y.id === id);
      if (!x) return;
      s.logs[id] = s.logs[id] || {};
      for (const { d, log, doneAt } of days) {
        if (log === null || s.logs[id][d] >= 1) continue;
        s.logs[id][d] = log;
        s.autoHabit[id] = { ...(s.autoHabit[id] || {}), [d]: true };
        if (doneAt !== null) x.doneAt = { ...(x.doneAt || {}), [d]: doneAt };
      }
    }) });
  } });
}
export const addWorkoutLine = () => editWorkoutLines((ls) => [...ls, { habitId: null, types: [...WORKOUT_TYPES] }]);
export const removeWorkoutLine = (i) => editWorkoutLines((ls) => ls.filter((_, n) => n !== i));
export const setWorkoutLineHabit = (i, habitId) => editWorkoutLines((ls) => ls.map((l, n) => (n === i ? { ...l, habitId: habitId || null } : habitId && l.habitId === habitId ? { ...l, habitId: null } : l)));
/** Habit details' "Linked to workouts" switch: on fills an empty link line (or adds one) for every workout type. */
export const linkHabitToWorkouts = (habitId, on) => editWorkoutLines((ls) => {
  if (!on) return ls.filter((l) => l.habitId !== habitId);
  if (ls.some((l) => l.habitId === habitId)) return ls;
  const i = ls.findIndex((l) => !l.habitId);
  return i >= 0 ? ls.map((l, n) => (n === i ? { ...l, habitId } : l)) : [...ls, { habitId, types: [...WORKOUT_TYPES] }];
});
export const setWorkoutLineTypes = (i, types) => editWorkoutLines((ls) => ls.map((l, n) => (n === i ? { ...l, types } : l)));

export function resyncExerciseDates(s, exerciseId) {
  const dates = [...new Set(s.workouts.filter((w) => w.exerciseId === exerciseId).map((w) => w.date))];
  dates.forEach((d) => syncHabitLink(s, d));
}

function unlinkWorkoutHabit(s, id) {
  s.settings.workoutHabit = linesOf(s).map((l) => (l.habitId === id ? { ...l, habitId: null } : l));
}

/** Undo of an unlink: the habit back on its own line (`line`, at `i`), unless it was linked again meanwhile. */
function relinkWorkoutHabit(s, id, line, i) {
  const ls = linesOf(s).map((l) => ({ ...l }));
  if (!line || ls.some((l) => l.habitId === id)) return;
  if (ls[i] && !ls[i].habitId) ls[i] = line; else if (ls.length < MAX_WORKOUT_LINES) ls.splice(i, 0, line); else return;
  s.settings.workoutHabit = ls;
  syncHabitLink(s, todayKey());
}

export function setArchived(id, archived) {
  { const g = refused(); if (g) return g; }
  const at = linesOf(getState()).findIndex((l) => l.habitId === id), line = at < 0 ? null : JSON.parse(JSON.stringify(linesOf(getState())[at]));
  const off = getState().habits.find((y) => y.id === id)?.off;
  update((s) => { const x = s.habits.find((y) => y.id === id); if (x) { archiveIn(x, archived, todayKey()); x.updatedAt = Date.now(); } if (archived) unlinkWorkoutHabit(s, id); });
  toast(archived ? 'Habit archived' : 'Habit restored', {
    action: 'Undo',
    onAction: () => update((s) => { const x = s.habits.find((y) => y.id === id); if (!x) return; x.archived = !archived; x.off = off || []; if (archived) relinkWorkoutHabit(s, id, line, at); }),
  });
}

/** A habit and all that hangs on it, out of the state. */
export function dropHabit(s, id) { s.habits = s.habits.filter((x) => x.id !== id); for (const f of ['logs', 'autoHabit', 'bible', 'bibleRuns']) delete s[f][id]; unlinkWorkoutHabit(s, id); }
export function deleteHabit(id) {
  const st = getState();
  const habit = st.habits.find((x) => x.id === id);
  if (!habit) return;
  { const g = refused(); if (g) return g; }
  const snap = JSON.parse(JSON.stringify(habit));
  const logs = st.logs[id] ? { ...st.logs[id] } : null;
  const auto = st.autoHabit[id] ? { ...st.autoHabit[id] } : null;
  const bible = st.bible[id] ? JSON.parse(JSON.stringify(st.bible[id])) : null;
  const at = linesOf(st).findIndex((l) => l.habitId === id), line = at < 0 ? null : JSON.parse(JSON.stringify(linesOf(st)[at]));
  const runs = st.bibleRuns?.[id] ? JSON.parse(JSON.stringify(st.bibleRuns[id])) : null;
  const ghost = prepareGhost(document.querySelector(`li[data-id="${CSS.escape(id)}"]`));
  update((s) => dropHabit(s, id));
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
      relinkWorkoutHabit(s, id, line, at);
    }),
  });
}

export function reorderHabits(ids) {
  update((s) => { ids.forEach((id, i) => { const x = s.habits.find((y) => y.id === id); if (x) x.order = i; }); });
}

// ---------- Sleep (#53) ----------
export function saveSleep(k, { rating = null, asleep = null, woke = null, wakeups = null } = {}) {
  { const g = refused(); if (g) return g; }
  const prev = getState().sleep[k] ? { ...getState().sleep[k] } : null;
  const entry = normSleepEntry({ rating, asleep, woke, wakeups, updatedAt: Date.now() });
  if (!entry && !prev) return;
  update((s) => { if (entry) s.sleep[k] = entry; else delete s.sleep[k]; });
  if (!entry) toast('Sleep entry deleted', { action: 'Undo', onAction: () => update((s) => { s.sleep[k] = prev; }) });
}
export function skipSleepToday(k) {
  { const g = refused(); if (g) return g; }
  if (getState().sleep[k]) return;
  update((s) => { s.sleep[k] = { rating: null, asleep: null, woke: null, wakeups: null, skipped: true, updatedAt: Date.now() }; });
}
export function deleteSleep(k) {
  { const g = refused(); if (g) return g; }
  const prev = getState().sleep[k] ? { ...getState().sleep[k] } : null;
  if (!prev) return;
  update((s) => { delete s.sleep[k]; });
  toast(`Deleted sleep entry for ${fmtDateShort(k)}`, { action: 'Undo', onAction: () => update((s) => { s.sleep[k] = prev; }) });
}

// ---------- Bible reading plan habit (#75) ----------
/** Only the days `touched` change; a day an ended run ticked is never cleared (#101). */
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
const bibleTickDates = (prog) => new Set(Object.values(prog).filter(Array.isArray).flat().filter(Boolean));

export function toggleBibleReading(hid, n, idx, k) {
  if (k > todayKey()) { futureHabitToast(); return; }
  const st = getState();
  const hb = st.habits.find((x) => x.id === hid);
  if (!hb?.bible || theirHabit()) return;
  const before = dayCount(st, k);
  { const g = refused(); if (g) return g; }
  const wasDone = habitVal(st, hb, k) >= 1;
  const prog = st.bible[hid] || {};
  const next = toggleReading(prog, hb.bible.plan, n, idx, k);
  if (next === prog) return;
  const touched = [...(Array.isArray(prog[n]) ? prog[n] : []), ...(next[n] || [])].filter(Boolean);
  update((s) => {
    if (Object.keys(next).length) s.bible[hid] = next; else delete s.bible[hid];
    syncBibleLog(s, hid, touched);
  });
  const nowDone = habitVal(getState(), hb, k) >= 1;
  if (nowDone && !wasDone) { ctx.anim.add('h-' + hid); haptic(15); celebrateIfDone(k, before); } else haptic(6);
}

function archiveRun(s, x, k) {
  if (!x.bible) return null;
  const hid = x.id, cur = x.bible;
  const prog = s.bible[hid] || {};
  const fin = finishedOn(prog, cur.plan);
  const start = cur.firstStart || cur.start;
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

function planSnap(st, hid) {
  const hb = st.habits.find((x) => x.id === hid);
  return JSON.parse(JSON.stringify({
    fields: { bible: hb.bible, bibleHistory: hb.bibleHistory, goal: hb.goal, targets: hb.targets, was: hb.was },
    logs: st.logs[hid] || null, auto: st.autoHabit[hid] || null, wh: st.settings.workoutHabit, runs: st.bibleRuns?.[hid] || null,
  }));
}
/** Ticks are never dropped. */
function restorePlan(hid, snap, keys = ['bible', 'bibleHistory', 'goal', 'targets', 'was']) {
  update((s) => {
    const x = s.habits.find((y) => y.id === hid);
    if (!x) return;
    const runs = JSON.parse(JSON.stringify(s.bibleRuns?.[hid] || {}));
    const nowRun = x.bible?.run, snapRun = snap.fields.bible?.run, nowBible = x.bible ? { ...x.bible } : null;
    if (nowRun && s.bible[hid]) {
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
    for (const key of keys) { const v = snap.fields[key]; if (key === 'was' && !v && x.was) x.was = []; else if (v === undefined || v === null) delete x[key]; else x[key] = v; }
    if (nowRun && nowRun !== snapRun && runs[nowRun] && Object.keys(runs[nowRun]).length && !(x.bibleHistory || []).some((r) => r.run === nowRun)) {
      const nb = nowBible;
      x.bibleHistory = [...(x.bibleHistory || []), { run: nowRun, plan: nb.plan, start: nb.firstStart || nb.start, mode: nb.mode, end: todayKey() < nb.start ? nb.start : todayKey(), finished: !!finishedOn(runs[nowRun], nb.plan) }];
    }
    x.updatedAt = Date.now();
    s.bibleRuns = s.bibleRuns || {};
    if (Object.keys(runs).length) s.bibleRuns[hid] = runs; else delete s.bibleRuns[hid];
    if (cur && Object.keys(cur).length) s.bible[hid] = cur; else delete s.bible[hid];
    if (!keys.includes('goal')) return;
    if (snap.logs) s.logs[hid] = { ...snap.logs, ...(s.logs[hid] || {}) };
    if (snap.auto) s.autoHabit[hid] = { ...snap.auto, ...(s.autoHabit[hid] || {}) };
    const was = (Array.isArray(snap.wh) ? snap.wh : []).findIndex((l) => l.habitId === hid);
    const lns = linesOf(s);
    if (was >= 0 && !lns.some((l) => l.habitId === hid) && (lns[was] || lns.length < MAX_WORKOUT_LINES)) {
      s.settings.workoutHabit = lns[was] && !lns[was].habitId ? lns.map((l, n) => (n === was ? { ...snap.wh[was] } : l)) : [...lns, { ...snap.wh[was] }];
    }
  });
}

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
    const old = { ...x };
    archiveRun(s, x, k);
    const runs = s.bibleRuns?.[hid] || {};
    if (resume && (runs[resume] || (x.bibleHistory || []).some((r) => r.run === resume))) {
      const prog = {};
      for (const [n, v] of Object.entries(runs[resume] || {})) {
        const arr = Array.isArray(v) ? v : normBibleDay(expandLegacyTicks(nb.plan, Number(n), normBibleDay(v?.legacy) || []));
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
    x.goal = { type: 'check', target: 1, unit: '' }; delete x.targets;
    keepRules(s, x, old);
    unlinkWorkoutHabit(s, hid);
  });
  if (!quiet) {
    const name = planById(nb.plan)?.name || 'Reading plan';
    const msg = picked ? `Picked up ${name} at day ${picked}` : had ? `New reading plan: ${name}` : `Reading plan added to “${hb.name}”`;
    toast(msg, { action: 'Undo', onAction: () => restorePlan(hid, snap) });
  }
  return getState().habits.find((x) => x.id === hid)?.bible || null;
}

export function endBiblePlan(hid, { quiet = false } = {}) {
  const st = getState();
  const hb = st.habits.find((x) => x.id === hid);
  if (!hb?.bible) return false;
  const snap = planSnap(st, hid);
  const name = planById(hb.bible.plan)?.name || 'Reading plan';
  update((s) => { const x = s.habits.find((y) => y.id === hid); if (x) archiveRun(s, x, todayKey()); });
  // Undo puts back only the plan: other edits saved with it stay.
  if (!quiet) toast(`${name} ended. It’s kept in Past plans.`, { action: 'Undo', onAction: () => restorePlan(hid, snap, ['bible', 'bibleHistory']) });
  return true;
}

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
    const same = b.start === x.bible.start;
    x.bible = normBible({ ...b, run: x.bible.run, from: same ? x.bible.from : undefined, firstStart: same ? x.bible.firstStart : undefined }); x.updatedAt = Date.now();
    x.goal = { type: 'check', target: 1, unit: '' }; delete x.targets;
    unlinkWorkoutHabit(s, hid);
    syncBibleLog(s, hid, bibleTickDates(s.bible[hid] || {}));
  });
}

export function addBiblePlan(hid, b, opts = {}) {
  return startBiblePlan(hid, b, opts);
}

// ---------- Examples ----------
export function seedExamples() {
  const examples = [
    { name: 'Drink water', emoji: '💧', color: '#0ea5e9', goal: { type: 'count', target: 8, unit: 'glasses' }, target: null, schedule: { type: 'daily', days: [], times: 3 } },
    { name: 'Morning prayer', emoji: '🙏', color: '#8b5cf6', goal: { type: 'check', target: 1, unit: '' }, target: '09:00', schedule: { type: 'daily', days: [], times: 3 } },
    { name: 'Read Bible', emoji: '📖', color: '#f59e0b', goal: { type: 'check', target: 1, unit: '' }, target: '21:00', schedule: { type: 'daily', days: [], times: 3 } },
    { name: 'Evening prayer', emoji: '🙏', color: '#6366f1', goal: { type: 'check', target: 1, unit: '' }, target: '23:59', schedule: { type: 'daily', days: [], times: 3 } },
    { name: 'Workout', emoji: '🏃', color: '#ef4444', goal: { type: 'check', target: 1, unit: '' }, target: null, schedule: { type: 'perWeek', days: [], times: 3 } },
  ];
  let bibleId = null, workoutId = null;
  update((s) => {
    let order = s.habits.reduce((m, x) => Math.max(m, x.order || 0), 0);
    for (const e of examples) {
      if (s.habits.some((x) => x.name === e.name)) continue;
      const id = uid();
      if (e.name === 'Read Bible') bibleId = id;
      if (e.name === 'Workout') workoutId = id;
      s.habits.push({ id, reminder: null, archived: false, createdAt: habitFirstDay(e), order: ++order, ...(e.name === 'Read Bible' ? { planOffer: true } : {}), ...e });
    }
  });
  // Review issue 1: the example Workout habit counts logged workouts, unless another habit already does.
  if (workoutId && !linkedIds(getState().settings).length) linkHabitToWorkouts(workoutId, true);
  return bibleId;
}

// ---------- Workouts ----------
/** Undo puts back only what the delete removed (re-found by id), so edits that arrived meanwhile are kept. */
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

export function newExerciseRecord(id, { name, type, implement }) {
  const base = { id, name: String(name).slice(0, 60) };
  const tail = { archived: false, createdAt: Date.now() };
  if (type === 'cardio') return { ...base, type: 'cardio', ...tail };
  const impl = type === 'bodyweight' ? 'bodyweight' : IMPLEMENT_IDS.includes(implement) ? implement : 'barbell';
  return { ...base, type: 'strength', implement: impl, ...tail };
}

export function createExercise(data) {
  const id = uid();
  update((s) => { s.exercises.push(newExerciseRecord(id, data)); });
  return id;
}

export function saveWorkout(data, { newExercise = null } = {}) {
  let id = data.id;
  // Records this entry already held don't celebrate again.
  const before = getState().workouts.find((w) => w.id === id);
  const had = before ? computeRecords(getState(), before.exerciseId).records.get(id) || [] : [];
  let exerciseId = data.exerciseId;
  const beforeSummary = exerciseById(getState(), exerciseId) ? computeRecords(getState(), exerciseId).summary : null;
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

export function setExerciseArchived(id, archived) {
  const ex = exerciseById(getState(), id);
  if (!ex) return;
  update((s) => { const e = s.exercises.find((x) => x.id === id); if (e) e.archived = archived; });
  toast(`${ex.name} ${archived ? 'archived' : 'restored'}`, {
    action: 'Undo', onAction: () => update((s) => { const e = s.exercises.find((x) => x.id === id); if (e) e.archived = !archived; }),
  });
}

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
