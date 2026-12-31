// Press-and-hold and right-click menus.
import { h, openSheet, closeAllSheets, onItemMenu, confirmDialog } from './ui.js';
import { icon } from './icons.js';
import { getState } from './store.js';
import { ctx } from './ctx.js';
import { externalOpen } from './extGuard.js';
import { isRecurring, isTaskDone, habitVal, habitTarget, lapsed, habitAt, habitOn } from './logic.js';
import { movableDay } from './moveOne.js';
import { tickDay } from './finish.js';
import { todayKey, addDays, fmtDateShort, fmtDateLong } from './dates.js';
import {
  toggleTask, deleteTask, moveTask, moveOneDay, duplicateTask, skipTaskDay,
  bumpHabit, toggleHabitDay, resetHabitDay, setArchived, deleteHabit,
  deleteWorkout, setExerciseArchived, setMissed,
} from './actions.js';
import { openTaskForm, openHabitForm } from './forms.js';
import { openWorkoutForm } from './workoutForm.js';
import { habitTitle } from './habitIcon.js';
import { exerciseById, workoutSummary, detailSteps, fmtClock, trimNum, weightLabel, convWeight } from './workouts.js';
import { openExerciseEditor, confirmDeleteExercise } from './views/workouts.js';
import { askedOut, canHandOff, openHandOff } from './asks.js';

/**
 * Show a menu. items: [{ label, icon, run, danger }] (falsy entries are skipped; danger items go last).
 * Touch → bottom sheet; mouse/keyboard on wide screens → popover anchored to the item.
 */
export function showMenu(title, items, { mode = 'touch', anchor = null, x = 0, y = 0, keepOthers = false } = {}) {
  const list = items.filter(Boolean);
  const ordered = [...list.filter((i) => !i.danger), ...list.filter((i) => i.danger)];
  let at = null;
  if (mode !== 'touch' && matchMedia('(min-width: 600px)').matches) {
    const r = anchor?.getBoundingClientRect();
    at = mode === 'mouse' && (x || y) ? { x, y, top: y } : r ? { x: r.left + 12, y: r.bottom + 4, top: r.top - 4 } : { x: 16, y: 16 };
  }
  const buttons = ordered.map((it) => h(`button.menu-item${it.danger ? '.danger' : ''}`, {
    type: 'button', role: 'menuitem',
    onclick: () => { if (keepOthers) sheet.close(); else closeAllSheets(); it.run(); },
  }, icon(it.icon, { size: 20 }), h('span', it.label)));
  const menu = h('div.menu-list', {
    role: 'menu', 'aria-label': typeof title === 'string' ? title : title.textContent.trim(),
    onkeydown: (e) => {
      const i = buttons.indexOf(document.activeElement);
      let j = null;
      if (e.key === 'ArrowDown') j = (i + 1) % buttons.length;
      else if (e.key === 'ArrowUp') j = (i - 1 + buttons.length) % buttons.length;
      else if (e.key === 'Home') j = 0;
      else if (e.key === 'End') j = buttons.length - 1;
      if (j === null) return;
      e.preventDefault(); buttons[j].focus();
    },
  }, buttons);
  // Keyboard/mouse: focus the first action. Touch: focus the sheet itself (no focus ring on a row).
  if (mode !== 'touch') buttons[0]?.setAttribute('autofocus', '');
  const sheet = openSheet({ title, content: menu, cls: 'action-menu', at });
  return sheet;
}

/** Wire an element to open the menu built by build() (called at open time, so it reflects current state). */
export function attachMenu(el, build, focusEl = null) {
  el.classList.add('has-menu');
  onItemMenu(el, (mode, info) => {
    const m = build();
    if (!m) return;
    // Focus returns to the item when the menu closes (openSheet restores the focused element).
    const f = info.target?.closest?.('button, a, [tabindex]');
    const target = f && el.contains(f) ? f : focusEl || (el.matches('button, a') ? el : el.querySelector('button, a'));
    if (document.activeElement !== target) target?.focus({ preventScroll: true });
    showMenu(m.title, m.items, { mode, anchor: el, x: info.x, y: info.y });
  });
}

// ---------- Menus ----------
function askDate(title, { value, min = null, hint = null, not = null }, run) {
  const input = h('input.input', { type: 'date', value, min, 'aria-label': 'New date', autofocus: true }), err = h('p.form-error', { role: 'alert' });
  const go = () => {
    if (!input.value) return;
    if (min && input.value < min) { err.textContent = 'Pick today or a later day.'; return; }
    if (input.value === not) { err.textContent = 'It’s on that day already. Pick another one.'; return; }
    sheet.close(); run(input.value);
  };
  const sheet = openSheet({
    title, cls: 'dialog',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); go(); }, novalidate: true }, h('div.field', h('label.field-label', 'Date'), input, err, hint ? h('p.field-hint', hint) : null)),
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel'), h('button.btn.primary', { type: 'button', onclick: go }, 'Move')],
  });
}
/** "Move to…" date picker. */
export const pickDate = (t) => askDate(`Move “${t.title}”`, { value: t.date }, (date) => moveTask(t.id, date));
export const canMoveDay = (t, k) => movableDay(t, k, todayKey()) && !askedOut(t.id, k);
/** One day `k` of a repeating task to another day; `run` is told which. */
export function pickOneDay(title, k, run) {
  const today = todayKey(), next = addDays(k > today ? k : today, 1);
  askDate(`Move “${title}”`, { value: next, min: today, not: k, hint: `Only the one on ${fmtDateShort(k)} moves. The task keeps repeating as usual.` }, run);
}

export function taskMenu(id, k) {
  const t = getState().tasks.find((x) => x.id === id);
  if (!t) return null;
  const on = tickDay(t, k), done = isTaskDone(t, on);
  const tomorrow = addDays(todayKey(), 1);
  const rec = isRecurring(t);
  return {
    title: t.title,
    items: [
      { label: 'Edit', icon: 'edit', run: () => openTaskForm(t) },
      { label: done ? 'Mark not done' : 'Mark done', icon: done ? 'undo' : 'check', run: () => toggleTask(id, on) },
      canMoveDay(t, k) ? { label: 'Move just this one…', icon: 'calendar', run: () => pickOneDay(t.title, k, (date) => moveOneDay(id, k, date)) } : null,
      rec ? { label: 'Skip this day', icon: 'skip', run: () => skipTaskDay(id, k) } : null,
      !rec && t.date !== tomorrow ? { label: 'Move to tomorrow', icon: 'arrowRight', run: () => moveTask(id, tomorrow) } : null,
      !rec ? { label: 'Move to…', icon: 'calendar', run: () => pickDate(t) } : null,
      // Give up on it for this day: hidden from Today, still counts as not done.
      k <= todayKey() && !done && !lapsed(t, k) ? (t.missedDates?.[k]
        ? { label: 'Unmark missed', icon: 'undo', run: () => setMissed('task', id, k, false) }
        : { label: 'Mark as missed', icon: 'skip', run: () => setMissed('task', id, k, true) }) : null,
      { label: 'Duplicate', icon: 'copy', run: () => duplicateTask(id) },
      canHandOff(t, null, k) ? { label: 'Hand off…', icon: 'user', run: () => openHandOff(id, k) } : null,
      { label: rec ? 'Delete…' : 'Delete', icon: 'trash', danger: true, run: () => deleteTask(id, k) },
    ],
  };
}

export function habitMenu(id, k = todayKey()) {
  const st = getState();
  const cur = st.habits.find((x) => x.id === id), hb = cur && habitAt(cur, k);
  if (!hb) return null;
  const v = habitVal(st, hb, k);
  const done = v >= habitTarget(hb);
  const can = k <= todayKey() && habitOn(hb, k) && !externalOpen();
  const dayWord = k === todayKey() ? 'today' : fmtDateShort(k);
  const none = hb.goal.type === 'none'; // no goal (#47): only counts; can't be done or missed
  const count = hb.goal.type === 'count' || none;
  return {
    title: habitTitle(hb),
    items: [
      { label: 'Edit', icon: 'edit', run: () => openHabitForm(cur) },
      { label: 'View details', icon: 'stats', run: () => ctx.go('habit/' + id) },
      can && count ? { label: 'Add one', icon: 'plus', run: () => bumpHabit(id, k, 1) } : null,
      can && count && v > 0 ? { label: 'Remove one', icon: 'minus', run: () => bumpHabit(id, k, -1) } : null,
      can && !none ? { label: done ? `Mark not done ${dayWord}` : `Mark done ${dayWord}`, icon: done ? 'undo' : 'check', run: () => toggleHabitDay(id, k) } : null,
      can && count && v > 0 ? { label: `Reset ${dayWord}`, icon: 'undo', run: () => resetHabitDay(id, k) } : null,
      can && !done && !none ? (hb.missed?.[k]
        ? { label: 'Unmark missed', icon: 'undo', run: () => setMissed('habit', id, k, false) }
        : { label: 'Mark as missed', icon: 'skip', run: () => setMissed('habit', id, k, true) }) : null,
      { label: hb.archived ? 'Unarchive' : 'Archive', icon: 'archive', run: () => setArchived(id, !hb.archived) },
      {
        label: 'Delete', icon: 'trash', danger: true,
        run: async () => {
          if (!(await confirmDialog('Delete habit?', `“${hb.name}” and all of its history will be removed.`, { ok: 'Delete', danger: true }))) return;
          if (location.hash === '#habit/' + id) ctx.go('stats');
          deleteHabit(id);
        },
      },
    ],
  };
}

export function workoutMenu(id) {
  const st = getState();
  const w = st.workouts.find((x) => x.id === id);
  if (!w) return null;
  const ex = exerciseById(st, w.exerciseId);
  const name = ex?.name || 'Workout';
  return {
    title: `${name} · ${fmtDateShort(w.date)}`,
    items: [
      { label: 'Edit', icon: 'edit', run: () => openWorkoutForm(w) },
      ex ? { label: 'Log again today', icon: 'repeat', run: () => openWorkoutForm(null, { template: w, date: todayKey() }) } : null,
      ex ? { label: 'View exercise', icon: 'stats', run: () => ctx.go('exercise/' + ex.id) } : null,
      { label: 'Delete', icon: 'trash', danger: true, run: () => deleteWorkout(id) },
    ],
  };
}

export function exerciseMenu(id) {
  const ex = exerciseById(getState(), id);
  if (!ex) return null;
  return {
    title: ex.name,
    items: [
      { label: 'Edit', icon: 'edit', run: () => openExerciseEditor(ex) },
      { label: 'View history', icon: 'stats', run: () => ctx.go('exercise/' + ex.id) },
      { label: ex.archived ? 'Unarchive' : 'Archive', icon: 'archive', run: () => setExerciseArchived(id, !ex.archived) },
      { label: 'Delete', icon: 'trash', danger: true, run: () => confirmDeleteExercise(ex) },
    ],
  };
}

export function dayMenu(k) {
  return {
    title: fmtDateLong(k),
    items: [
      { label: 'Open day', icon: 'calendar', run: () => { ctx.setDate(k); ctx.go('today'); } },
      { label: 'Add task on this day', icon: 'plus', run: () => openTaskForm(null, { date: k }) },
      k <= todayKey() ? { label: 'Log workout on this day', icon: 'dumbbell', run: () => openWorkoutForm(null, { date: k }) } : null,
    ],
  };
}

/** Workout details: tapping a history card shows its warm-up and work sets as a timeline. */
export function openWorkoutDetails(w) {
  const st = getState();
  const ex = exerciseById(st, w.exerciseId);
  const unit = st.settings.weightUnit === 'kg' ? 'kg' : 'lb';
  const { warm, work, total } = detailSteps(w);
  const what = (x) => {
    const wt = convWeight(x.wt > 0 ? x.wt : null, x.unit || w.weightUnit || unit, unit);
    const reps = x.done !== undefined && x.done < x.r ? `${x.done} of ${x.r}` : String(x.r);
    return wt ? `${reps} × ${trimNum(wt, 1)} ${weightLabel(unit)}` : `${reps} reps`;
  };
  const set = (x, i, cls) => h(`li.wd-set.${cls}`,
    h('span.wd-dot', { 'aria-hidden': 'true' }),
    h('span.wd-what', h('b', `Set ${i + 1}`), ` · ${x.s === null && cls === 'warm' && w.setTimes ? 'skipped' : what(x)}`),
    h('span.wd-time', x.s === null ? '' : fmtClock(x.s)));
  const rest = (x) => (x.rest === null ? null : h('li.wd-rest', h('span.wd-gap', { 'aria-hidden': 'true' }), h('span.wd-what', 'Rest'), h('span.wd-time', fmtClock(x.rest))));
  const summary = [workoutSummary(w, ex, st.settings), total ? `${fmtClock(total)} total` : ''].filter(Boolean).join(' · ');
  const content = h('div.wd',
    h('p.wd-summary', summary),
    w.note ? h('p.wo-note', w.note) : null,
    warm.length ? h('h3.wd-head', 'Warm-up sets') : null,
    warm.length ? h('ul.wd-tl', warm.map((x, i) => set(x, i, 'warm'))) : null,
    work.length ? h('h3.wd-head', 'Work sets') : null,
    work.length ? h('ul.wd-tl', work.flatMap((x, i) => [rest(x), set(x, i, 'work')]).filter(Boolean)) : null);
  return openSheet({ title: `${ex?.name || 'Workout'} · ${fmtDateShort(w.date)}`, content, cls: 'wd-sheet' });
}
