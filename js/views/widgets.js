// Small components shared by several views.
import { h, ring, openSheet } from '../ui.js';
import { attachMenu, taskMenu } from '../itemMenu.js';
import { icon } from '../icons.js';
import { getState } from '../store.js';
import { ctx } from '../ctx.js';
import { bumpHabit, toggleTask } from '../actions.js';
import { onCounterHold } from '../counterPad.js';
import { cheer } from '../motion.js';
import { habitVal, habitTarget, isTaskDone, isRecurring, weekCount, recurrenceLabel, isNoGoal, lateFrom } from '../logic.js';
import { fmtTime, fmtDuration, weekdayLabels, fmtDateShort, todayKey, timeToMin, minToTime } from '../dates.js';
import { openTaskView } from '../taskView.js';
import { planOn } from '../bibleLogic.js';
import { canFire, reminderProblem } from '../reminders.js';
import { taskEmoji } from '../taskEmoji.js';

/** Small bell-off badge for a reminder that can't fire right now. */
export function reminderWarnBadge() {
  const why = reminderProblem() || 'Notifications are off';
  return h('span.meta.warn-badge', { title: `Reminder won’t appear: ${why}` }, icon('bellOff', { size: 13 }), h('span.sr-only', `Reminder won’t appear: ${why}`));
}

/** One-tap habit control: check button, or count button (tap +1; Down/− key −1; long-press opens the − / + pad). */
export function habitControl(hb, k, { big = false } = {}) {
  const st = getState();
  const v = habitVal(st, hb, k);
  const target = habitTarget(hb);
  const done = v >= target;
  const anim = ctx.anim.has('h-' + hb.id);
  const style = { '--c': hb.color };
  const future = k > todayKey();
  if (planOn(hb, k, st.bible[hb.id])) { // before the plan's start date (and after it is finished, #101) it is a plain check-off habit
    return h(`button.bible-btn${done ? '.done' : ''}${anim ? '.pop' : ''}${big ? '.big' : ''}`, {
      type: 'button', style, 'data-fk': 'hc-' + hb.id, 'aria-label': `${hb.name}: open the reading plan${done ? ' (done)' : ''}`,
      onclick: () => ctx.openBiblePlan?.(hb.id, k),
    }, done ? icon('check', { size: 16 }) : null, 'Plan');
  }
  if (isNoGoal(hb)) {
    const btn = h(`button.habit-check.nogoal${v > 0 ? '.done' : ''}${anim ? '.pop' : ''}${big ? '.big' : ''}`, {
      type: 'button', style, 'data-fk': 'hc-' + hb.id, 'aria-disabled': future ? 'true' : null,
      title: future ? 'You can log this on the day' : null,
      'aria-label': future ? `${hb.name}: upcoming` : `${hb.name}: ${v} ${v === 1 ? 'time' : 'times'}. Tap to add one; press and hold for − and +.`,
      onclick: () => bumpHabit(hb.id, k, 1),
      onkeydown: (e) => { if (['ArrowDown', '-', 'Subtract'].includes(e.key)) { e.preventDefault(); bumpHabit(hb.id, k, -1); } },
    }, v > 0 ? h('span.count-label', h('b', String(v))) : icon('plus', { size: big ? 28 : 22 }));
    if (!future) onCounterHold(btn, hb.id, k);
    return btn;
  }
  if (hb.goal.type !== 'count') {
    return h(`button.habit-check${done ? '.done' : ''}${anim ? '.pop' : ''}${big ? '.big' : ''}${!done && ctx.anim.has('u-' + hb.id) ? '.uncheck' : ''}`, {
      type: 'button', style, 'aria-pressed': String(done), 'data-fk': 'hc-' + hb.id, 'aria-disabled': future ? 'true' : null,
      title: future ? 'You can check this off on the day' : null,
      'aria-label': future ? `${hb.name}: upcoming` : done ? `${hb.name}: done. Tap to undo` : `Mark ${hb.name} done`,
      onclick: (e) => { if (!done && !future) cheer(e.currentTarget); bumpHabit(hb.id, k, 1); },
    }, icon('check', { size: big ? 28 : 22 }));
  }
  const size = big ? 72 : 46;
  const btn = h(`button.habit-count${done ? '.done' : ''}${anim ? '.pop' : ''}${big ? '.big' : ''}`, {
    type: 'button', style, 'data-fk': 'hc-' + hb.id, 'aria-disabled': future ? 'true' : null,
    title: future ? 'You can log this on the day' : null,
    'aria-label': future ? `${hb.name}: upcoming, target ${target}` : `${hb.name}: ${v} of ${target}${hb.goal.unit ? ' ' + hb.goal.unit : ''}. Tap or press Up to add one; Down or minus to remove one.`,
    onclick: (e) => { if (v + 1 === target && !future) cheer(e.currentTarget); bumpHabit(hb.id, k, 1); },
    onkeydown: (e) => {
      if (['ArrowDown', '-', 'Subtract'].includes(e.key)) { e.preventDefault(); bumpHabit(hb.id, k, -1); }
      else if (['ArrowUp', '+', '=', 'Add'].includes(e.key)) { e.preventDefault(); bumpHabit(hb.id, k, 1); }
    },
  },
  ring(v / target, { size, stroke: big ? 7 : 4, color: hb.color }),
  h('span.count-label', done ? icon('check', { size: big ? 26 : 18 }) : h('span', h('b', String(v)), h('small', `/${target}`))),
  // Above the goal the dot stays filled with its check; a small "+N" says how far over.
  v > target ? h('span.over-badge', { title: `${v - target} over the goal` }, `+${v - target}`) : null);
  if (!future) onCounterHold(btn, hb.id, k);
  return btn;
}

const lastStreak = new Map(); // habit id -> streak last rendered (a rise makes the flame flicker once)
export function streakBadge(s, id = null) {
  const prev = id ? lastStreak.get(id) : undefined;
  if (id) lastStreak.set(id, s.current);
  if (!s.current) return null;
  const rose = prev !== undefined && s.current > prev;
  return h(`span.streak${rose ? '.flick' : ''}`, { title: `Current streak: ${s.current} ${s.unit}${s.current === 1 ? '' : 's'}` },
    h('span.flame', '🔥'), ' ', h('b', String(s.current)), s.unit === 'week' ? ' wk' : '');
}

export function doneText(at, fmt, from = null) {
  const time = at ? fmtTime(`${String(new Date(at).getHours()).padStart(2, '0')}:${String(new Date(at).getMinutes()).padStart(2, '0')}`, fmt) : '';
  return ['Done' + (time ? ' ' + time : ''), from ? `from ${fmtDateShort(from)}` : ''].filter(Boolean).join(' · ');
}

/** A task's picture, in the slot a habit's picture uses: its emoji (chosen or from the title), else a checklist tile. */
export function taskPic(t) {
  const e = taskEmoji(t);
  return h('span.task-icon', { 'aria-hidden': 'true' }, e ? h('span.emoji-bubble.task-pic', e) : h('span.task-pic.tile', icon('checklist', { size: 20 })));
}
/** The time of a scheduled row, first on the line under its title; an end-of-day complete-by time reads "today". */
export const whenTag = (time, fmt, by = false) => h('span.meta.when', icon('clock', { size: 13 }), by && time === '23:59' ? 'today' : (by ? 'by ' : '') + fmtTime(time, fmt));

/** Task row with one-tap completion. `timed`: a Schedule row, its time first under the title. */
export function taskRow(t, k, { draggable = false, showDate = false, nowMin = null, dateLabel = null, onCheck = null, doneLabel = false, late = false, timed = false } = {}) {
  const st = getState();
  const done = isTaskDone(t, k);
  const cat = t.category ? st.categories.find((c) => c.id === t.category) : null;
  const fmt = st.settings.timeFormat;
  const anim = ctx.anim.has('t-' + t.id);
  const meta = [];
  if (doneLabel && done) meta.push(h('span.meta.done-at', doneText(t.completedAt && !isRecurring(t) ? t.completedAt : t.doneAt?.[k], fmt, lateFrom(t, k))));
  if (dateLabel) meta.unshift(h('span.meta.future-date', icon('calendar', { size: 13 }), dateLabel));
  if (showDate) meta.push(h('span.meta', icon('calendar', { size: 13 }), fmtDateShort(t.date)));
  if (t.time && !showDate) {
    if (timed && !(late && !done)) meta.push(whenTag(t.time, fmt));
    if (t.duration) meta.push(h('span.meta', timed ? null : icon('clock', { size: 13 }), fmtDuration(t.duration)));
  } else if (t.time) meta.push(h('span.meta', icon('clock', { size: 13 }), fmtTime(t.time, fmt)));
  else if (t.duration) meta.push(h('span.meta', { title: 'Estimated duration' }, icon('clock', { size: 13 }), fmtDuration(t.duration)));
  if (cat) meta.push(h('span.cat', { style: { '--c': cat.color } }, cat.name));
  if (isRecurring(t)) meta.push(h('span.meta', { title: 'Repeats' }, icon('repeat', { size: 13 }), recurrenceLabel(t, weekdayLabels('short'))));
  if (((t.reminder !== null && t.time) || (!t.time && t.reminderAt)) && canFire()) meta.push(h('span.meta', { title: 'Reminder set' }, icon('bell', { size: 13 }), h('span.sr-only', 'Reminder set')));
  if (late && !done) meta.unshift(h('span.late-label', `Missed · ${fmtTime(t.time, fmt)}`));
  if (t.notes) meta.push(h('span.meta', { title: 'Has notes' }, icon('note', { size: 13 }), h('span.sr-only', 'Has notes')));

  let isNow = false;
  if (nowMin !== null && t.time && !done) {
    const s = timeToMin(t.time);
    isNow = nowMin >= s && nowMin < s + (t.duration || 30);
  }

  const row = h(`li.task${done ? '.done' : ''}${anim ? '.pop' : ''}${ctx.anim.has('new-' + t.id) ? '.slide-in' : ''}${isNow ? '.is-now' : ''}${late && !done ? '.late' : ''}`, {
    dataset: { id: t.id },
  },
  taskPic(t),
  h('button.task-main', { type: 'button', onclick: () => openTaskView(t.id, k), 'aria-label': `Open “${t.title}”` },
    h('span.task-title-row',
      h('span.task-title', t.title)),
    meta.length ? h('span.task-meta', meta) : null),
  // `.check` stays as a stable hook for tests.
  h(`button.habit-check.check${done ? '.done' : ''}${!done && ctx.anim.has('u-' + t.id) ? '.uncheck' : ''}`, {
    type: 'button', style: { '--c': 'var(--accent)' }, 'aria-pressed': String(done), 'data-fk': 'tc-' + t.id,
    'aria-label': done ? `Mark “${t.title}” as not done` : `Complete “${t.title}”`,
    onclick: (e) => { if (!done) cheer(e.currentTarget); return onCheck ? onCheck() : toggleTask(t.id, k); },
  }, icon('check', { size: 22 })),
  draggable ? h('button.drag-handle', { type: 'button', 'data-fk': 'dh-' + t.id, 'aria-label': `Reorder “${t.title}” (use arrow keys)` }, icon('grip', { size: 18 })) : null);
  attachMenu(row, () => taskMenu(t.id, k), row.querySelector('.task-main'));
  return row;
}

export function timeRange(t, fmt) {
  if (!t.time) return '';
  if (!t.duration) return fmtTime(t.time, fmt);
  return `${fmtTime(t.time, fmt)} – ${fmtTime(minToTime((timeToMin(t.time) + t.duration) % 1440), fmt)}`;
}

export { weekCount };

/** Stats period: one button that shows the pick and opens the list (Mick's pick, Dec 2026). Item ids are `${idp}-${value}`. */
export function periodMenu(list, cur, onPick, idp) {
  const label = (list.find((p) => p.value === cur) || list[0]).label;
  const btn = h('button.chip-btn.period-btn.no-swipe', { type: 'button', id: `${idp}-btn`, 'aria-haspopup': 'menu', 'aria-label': `Period: ${label}`, onclick: () => {
    const r = btn.getBoundingClientRect();
    const at = matchMedia('(min-width: 600px)').matches ? { x: r.left, y: r.bottom + 4, top: r.top - 4 } : null;
    const sheet = openSheet({ title: 'Show', cls: 'action-menu', at, content: h('div.menu-list', { role: 'menu', 'aria-label': 'Period' }, list.map((p) => h('button.menu-item', {
      type: 'button', role: 'menuitemradio', id: `${idp}-${p.value}`, 'aria-checked': String(p.value === cur),
      onclick: () => { sheet.close(); if (p.value !== cur) onPick(p.value); },
    }, h('span', p.label), p.value === cur ? icon('check', { size: 18 }) : null))) });
  } }, label, icon('chevronDown', { size: 16 }));
  return btn;
}
