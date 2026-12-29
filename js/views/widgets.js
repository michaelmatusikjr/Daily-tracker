// Small components shared by several views.
import { h, ring, openSheet } from '../ui.js';
import { attachMenu, taskMenu } from '../itemMenu.js';
import { icon } from '../icons.js';
import { getState } from '../store.js';
import { ctx } from '../ctx.js';
import { bumpHabit, toggleTask } from '../actions.js';
import { externalOpen } from '../extGuard.js';
import { TYPED, onCounterHold, openCounterPad } from '../counterPad.js';
import { cheer } from '../motion.js';
import { habitVal, habitTarget, isTaskDone, isRecurring, weekCount, recurrenceLabel, isNoGoal, lateFrom, ownWeek, weekText, weekWarn } from '../logic.js';
import { fmtTime, fmtDuration, weekdayLabels, fmtDateShort, todayKey, timeToMin, minToTime, addMonths, monthStart, daysInMonth, diffDays, fromKey, rangeLabel, weekStartDay } from '../dates.js';
import { tapPick, dragPick, customRange } from '../pulseLogic.js';
import { openTaskView } from '../taskView.js';
import { planOn } from '../bibleLogic.js';
import { canFire, reminderProblem } from '../reminders.js';
import { taskBubble } from '../taskPicField.js';

/** Small bell-off badge for a reminder that can't fire right now. */
export function reminderWarnBadge() {
  const why = reminderProblem() || 'Notifications are off';
  return h('span.meta.warn-badge', { title: `Reminder won’t appear: ${why}` }, icon('bellOff', { size: 13 }), h('span.sr-only', `Reminder won’t appear: ${why}`));
}

/** One-tap habit control: check button, or count button (tap +1; Down/− key −1; long-press opens the − / + pad). */
export function habitControl(hb, k, opts) {
  const btn = control(hb, k, opts);
  if (externalOpen() && !btn.matches('.bible-btn')) {
    const v = habitVal(getState(), hb, k), target = habitTarget(hb);
    btn.disabled = true; btn.classList.add('view');
    btn.setAttribute('aria-label', isNoGoal(hb) ? `${hb.name}: ${v}` : target > 1 ? `${hb.name}: ${v} of ${target}` : `${hb.name}: ${v >= target ? 'done' : 'not done'}`);
  }
  return btn;
}
function control(hb, k, { big = false } = {}) {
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
    onclick: (e) => { if (target > TYPED && !future) { openCounterPad(hb.id, k, btn); return; } if (v + 1 === target && !future) cheer(e.currentTarget); bumpHabit(hb.id, k, 1); },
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

export { taskBubble };
/** A task's picture, in the slot a habit's picture uses. */
export const taskPic = (t) => h('span.task-icon', { 'aria-hidden': 'true' }, taskBubble(t));
/** The time of a scheduled row, first on the line under its title; an end-of-day complete-by time reads "today". */
export const whenTag = (time, fmt, by = false) => h('span.meta.when', icon('clock', { size: 13 }), by && time === '23:59' ? 'today' : (by ? 'by ' : '') + fmtTime(time, fmt));

export function weekMeta(meta, w) {
  if (!w) return;
  meta.push(h('span.meta.week-dots', h('span.dots', { 'aria-hidden': 'true' }, '●'.repeat(w.count) + '○'.repeat(w.left)), weekText(w)));
  const warn = weekWarn(w);
  if (warn) meta.unshift(h(`span.late-label.catch-up.${warn.level}`, warn.text));
}

/** Past its time and not done: still tappable. */
export const lateLabel = (time, fmt, text = 'Late') => h('span.late-label', time ? `${text} · ${fmtTime(time, fmt)}` : text);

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
  if (showDate) meta.push(h('span.meta', icon('calendar', { size: 13 }), fmtDateShort(typeof showDate === 'string' ? showDate : t.date)));
  if (t.time && !showDate) {
    if (timed && !(late && !done)) meta.push(whenTag(t.time, fmt));
    if (t.duration) meta.push(h('span.meta', timed ? null : icon('clock', { size: 13 }), fmtDuration(t.duration)));
  } else if (t.time) meta.push(h('span.meta', icon('clock', { size: 13 }), fmtTime(t.time, fmt)));
  else if (t.duration) meta.push(h('span.meta', { title: 'Estimated duration' }, icon('clock', { size: 13 }), fmtDuration(t.duration)));
  if (cat) meta.push(h('span.cat', { style: { '--c': cat.color } }, cat.name));
  const wk = ownWeek(t, k);
  if (isRecurring(t) && !wk) meta.push(h('span.meta', { title: 'Repeats' }, icon('repeat', { size: 13 }), recurrenceLabel(t, weekdayLabels('short'))));
  weekMeta(meta, wk);
  if (((t.reminder !== null && t.time) || (!t.time && t.reminderAt)) && canFire()) meta.push(h('span.meta', { title: 'Reminder set' }, icon('bell', { size: 13 }), h('span.sr-only', 'Reminder set')));
  if (late && !done) meta.unshift(lateLabel(t.time, fmt));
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
    onclick: (e) => { if (!done && k >= todayKey()) cheer(e.currentTarget); /* an earlier day asks when first */ return onCheck ? onCheck() : toggleTask(t.id, k); },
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
/** `label` overrides the button text (a custom range shows its dates). Custom stays pickable while current, to change the dates. */
export function periodMenu(list, cur, onPick, idp, label = null) {
  label ||= (list.find((p) => p.value === cur) || list[0]).label;
  const btn = h('button.chip-btn.period-btn.no-swipe', { type: 'button', id: `${idp}-btn`, 'aria-haspopup': 'menu', 'aria-label': `Period: ${label}`, onclick: () => {
    const r = btn.getBoundingClientRect();
    const at = matchMedia('(min-width: 600px)').matches ? { x: r.left, y: r.bottom + 4, top: r.top - 4 } : null;
    const sheet = openSheet({ title: 'Show', cls: 'action-menu', at, content: h('div.menu-list', { role: 'menu', 'aria-label': 'Period' }, list.map((p) => h('button.menu-item', {
      type: 'button', role: 'menuitemradio', id: `${idp}-${p.value}`, 'aria-checked': String(p.value === cur),
      onclick: () => { sheet.close(); if (p.value !== cur || p.value === 'custom') onPick(p.value); },
    }, h('span', p.label), p.value === cur ? icon('check', { size: 18 }) : null))) });
  } }, label, icon('chevronDown', { size: 16 }));
  return btn;
}

const EDGE = 56; // px from the calendar's top or bottom where a drag starts scrolling it
const HOLD = 220; // ms: on touch, a press this long then a drag selects in any direction (a quick up/down swipe scrolls)
const MAX_MONTHS = 60;

const longDate = (k) => fromKey(k).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

/** The custom range calendar: tap two days in either order, or press and drag. `onDone(from, to)` runs only on Done. */
export function openRangePicker({ from = null, to = null, earliest, weekStart = weekStartDay(), onDone }) {
  const today = todayKey();
  const first = monthStart(earliest && earliest < today ? earliest : addMonths(today, -12));
  const start = first < addMonths(monthStart(today), -(MAX_MONTHS - 1)) ? addMonths(monthStart(today), -(MAX_MONTHS - 1)) : first;
  let sel = from && to ? { ...customRange({ from, to }, today), pending: false } : null;
  let drag = null, eatClick = 0;
  const days = new Map();

  const names = weekdayLabels('narrow');
  const head = h('div.rp-week', { 'aria-hidden': 'true' }, Array.from({ length: 7 }, (_, i) => h('span', names[(weekStart + i) % 7])));
  const scroller = h('div.rp-scroll', { id: 'rp-scroll' });
  for (let m = start; m <= today; m = addMonths(m, 1)) {
    const lead = (fromKey(m).getDay() - weekStart + 7) % 7;
    const n = daysInMonth(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1);
    const grid = h('div.rp-grid', Array.from({ length: lead }, () => h('span.rp-blank')));
    for (let d = 1; d <= n; d++) {
      const k = m.slice(0, 8) + String(d).padStart(2, '0');
      const b = h('button.rp-day', { type: 'button', dataset: { k }, disabled: k > today, 'aria-label': longDate(k), 'aria-pressed': 'false' }, String(d));
      if (k === today) b.classList.add('today');
      days.set(k, b);
      grid.append(b);
    }
    scroller.append(h('section.rp-month', { dataset: { m } }, h('h3.rp-mtitle', fromKey(m).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })), grid));
  }

  const summary = h('p.rp-sum', { id: 'rp-sum', 'aria-live': 'polite' });
  const clear = h('button.btn.secondary', { type: 'button', id: 'rp-clear', onclick: () => { sel = null; paint(); } }, 'Clear');
  const done = h('button.btn.primary', { type: 'button', id: 'rp-done', onclick: () => { const r = sel; sheet.close(); onDone?.(r.from, r.to); } }, 'Done');

  function paint(live = sel) {
    for (const [k, b] of days) {
      const on = !!live && k >= live.from && k <= live.to;
      b.classList.toggle('in', on);
      b.classList.toggle('a', on && k === live.from);
      b.classList.toggle('b', on && k === live.to);
      b.setAttribute('aria-pressed', String(on));
    }
    if (!live) summary.textContent = 'Tap a first day, or drag across days';
    else if (live.pending) summary.textContent = `${fmtDateShort(live.from)}: now tap the last day`;
    else { const n = diffDays(live.from, live.to) + 1; summary.textContent = `${rangeLabel(live.from, live.to)} · ${n} day${n === 1 ? '' : 's'}`; }
    done.disabled = !sel;
    clear.disabled = !sel;
  }

  scroller.addEventListener('click', (e) => {
    const b = e.target.closest('.rp-day');
    if (!b || b.disabled) return;
    if (Date.now() < eatClick) return;
    sel = tapPick(sel, b.dataset.k);
    paint();
  });

  /** The day under a point; outside the calendar it uses the nearest edge row, past today it stops at today. */
  function dayAt(x, y) {
    const r = scroller.getBoundingClientRect();
    const el = document.elementFromPoint(Math.min(Math.max(x, r.left + 4), r.right - 4), Math.min(Math.max(y, r.top + 4), r.bottom - 4));
    const b = el?.closest?.('.rp-day');
    if (!b || !scroller.contains(b)) return null;
    return b.disabled ? today : b.dataset.k;
  }
  function move(x, y) {
    drag.x = x; drag.y = y;
    const k = dayAt(x, y);
    if (k && k !== drag.cur) { drag.cur = k; paint(dragPick(drag.anchor, k)); }
  }
  function tick() {
    if (!drag?.on) return;
    const r = scroller.getBoundingClientRect();
    const up = r.top + EDGE - drag.y, down = drag.y - (r.bottom - EDGE);
    const v = up > 0 ? -Math.min(28, 4 + up / 3) : down > 0 ? Math.min(28, 4 + down / 3) : 0;
    if (v) { scroller.scrollTop += v; move(drag.x, drag.y); }
    drag.raf = requestAnimationFrame(tick);
  }
  function begin() {
    drag.on = true;
    scroller.classList.add('dragging');
    drag.cur = drag.anchor;
    paint(dragPick(drag.anchor, drag.anchor));
    drag.raf = requestAnimationFrame(tick);
  }
  function end(commit) {
    if (!drag) return;
    cancelAnimationFrame(drag.raf);
    clearTimeout(drag.timer);
    const d = drag;
    drag = null;
    scroller.classList.remove('dragging');
    if (!d.on) return;
    // A press that never left its day stays a tap (the click that follows handles it).
    if (commit && d.cur !== d.anchor) { sel = dragPick(d.anchor, d.cur); if (d.mouse) eatClick = Date.now() + 300; } // a mouse drag still ends in a click
    paint();
  }

  // Mouse and pen: press on a day and move a few pixels.
  scroller.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' || e.button !== 0) return;
    const b = e.target.closest('.rp-day');
    if (!b || b.disabled) return;
    e.preventDefault(); // no text selection while dragging
    drag = { anchor: b.dataset.k, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, on: false, mouse: true };
    const mv = (ev) => {
      if (!drag) return;
      if (!drag.on && Math.hypot(ev.clientX - drag.x0, ev.clientY - drag.y0) > 4) begin();
      if (drag.on) move(ev.clientX, ev.clientY);
    };
    const up = () => { document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up); end(true); };
    document.addEventListener('pointermove', mv);
    document.addEventListener('pointerup', up);
  });

  // Touch: a sideways drag, or a short press then a drag, selects; a quick up/down swipe scrolls as usual.
  scroller.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { end(false); return; }
    const t = e.touches[0], b = e.target.closest('.rp-day');
    if (!b || b.disabled) return;
    drag = { anchor: b.dataset.k, x0: t.clientX, y0: t.clientY, x: t.clientX, y: t.clientY, on: false, scroll: false };
    drag.timer = setTimeout(() => { if (drag && !drag.scroll && !drag.on) { begin(); b.classList.add('held'); setTimeout(() => b.classList.remove('held'), 300); } }, HOLD);
  }, { passive: true });
  scroller.addEventListener('touchmove', (e) => {
    if (!drag || drag.scroll) return;
    const t = e.touches[0], dx = t.clientX - drag.x0, dy = t.clientY - drag.y0;
    if (!drag.on) {
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) { clearTimeout(drag.timer); begin(); } else if (Math.hypot(dx, dy) > 8) { clearTimeout(drag.timer); drag.scroll = true; return; } else return;
    }
    e.preventDefault();
    move(t.clientX, t.clientY);
  }, { passive: false });
  scroller.addEventListener('touchend', () => { if (drag) end(!drag.scroll); });
  scroller.addEventListener('touchcancel', () => end(false));

  const sheet = openSheet({ title: 'Custom range', cls: 'range-sheet', content: h('div.rp', head, scroller),
    footer: h('div.rp-foot', summary, h('div.rp-btns', clear, done)), onClose: () => end(false) });
  paint();
  // Show the picked range, or this month at the bottom.
  requestAnimationFrame(() => {
    const target = scroller.querySelector(`.rp-month[data-m="${monthStart(sel?.to || today)}"]`);
    if (target) scroller.scrollTop = target.offsetTop + target.offsetHeight - scroller.clientHeight;
  });
  return sheet;
}
