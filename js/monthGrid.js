// The month calendar, opened by pulling down Today's week strip; pinch out (or tap Year) for the whole year.
import { h, iconBtn, onSwipe } from './ui.js';
import { icon } from './icons.js';
import { hasWorkoutOn } from './workouts.js';
import { attachMenu, dayMenu } from './itemMenu.js';
import { dayProgress, tasksOn } from './logic.js';
import { todayKey, addDays, addMonths, startOfWeek, monthStart, daysInMonth, dow, fmt, fmtMonthYear, fmtDateLong, weekdayLabels } from './dates.js';

const wrote = (st, k) => !!st.journal?.[k]?.note;
const done = (st, k, today) => { if (k > today) return 0; const p = dayProgress(st, k); return p.total ? p.pct : 0; };
const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };

/** One month as a card. `m` = 'YYYY-MM-01'. The line under each day fills with how much of it got done. */
export function monthGrid(st, m, { selected, onPick, onMonth }) {
  const today = todayKey();
  const ws = st.settings.weekStart;
  const [y, mo] = m.split('-').map(Number);
  const dim = daysInMonth(y, mo - 1);
  const first = startOfWeek(m, ws);
  const last = addDays(startOfWeek(addDays(m, dim - 1), ws), 6);
  const names = weekdayLabels('short');
  const grid = h('div.cal-grid', { role: 'grid', 'aria-label': fmtMonthYear(m) });
  for (let i = 0; i < 7; i++) grid.append(h('span.cal-head', { 'aria-hidden': 'true' }, names[(ws + i) % 7].slice(0, 2)));
  for (let k = first; k <= last; k = addDays(k, 1)) {
    const inMonth = k.slice(0, 7) === m.slice(0, 7);
    const p = dayProgress(st, k);
    const tasks = tasksOn(st, k);
    const worked = hasWorkoutOn(st, k), journal = wrote(st, k);
    const pct = k <= today && p.total ? p.pct : 0;
    const label = `${fmtDateLong(k)}. ${tasks.length} task${tasks.length === 1 ? '' : 's'}${p.habits.total ? `, ${p.habits.done} of ${p.habits.total} habits done` : ''}${worked ? ', workout logged' : ''}${journal ? ', journal written' : ''}`;
    const cell = h(`button.cal-day${inMonth ? '' : '.outside'}${k === today ? '.today' : ''}${k === selected ? '.selected' : ''}${p.total && p.pct === 1 && k <= today ? '.perfect' : ''}`, {
      type: 'button', 'aria-label': label, style: { '--p': pct.toFixed(2) }, dataset: { date: k },
      onclick: () => onPick(k),
    },
    h('span.cal-num', String(Number(k.slice(8)))),
    h('span.cal-marks', { 'aria-hidden': 'true' },
      worked ? h('span.cal-workout', icon('dumbbell', { size: 11 })) : null,
      journal ? h('span.cal-journal', icon('book', { size: 11 })) : null),
    h('span.cal-line', { 'aria-hidden': 'true' }));
    const day = k;
    attachMenu(cell, () => dayMenu(day), cell);
    grid.append(cell);
  }
  const card = h('div.cal-card.no-swipe', grid);
  if (onMonth) onSwipe(card, { left: () => onMonth(1), right: () => onMonth(-1) });
  return h('div.cal-body',
    card,
    h('div.cal-legend', { 'aria-hidden': 'true' },
      h('span', h('i.lg-line'), 'Done that day'),
      h('span', icon('dumbbell', { size: 13 }), 'Workout'),
      h('span', icon('book', { size: 13 }), 'Journal')));
}

/** The whole year: twelve small maps shaded by how much of each day got done. Swipe for another year. */
export function yearGrid(st, y, { onPick, onYear }) {
  const today = todayKey();
  const ws = st.settings.weekStart;
  const months = [];
  for (let i = 0; i < 12; i++) {
    const m = `${y}-${String(i + 1).padStart(2, '0')}-01`;
    const cells = Array.from({ length: (dow(m) - ws + 7) % 7 }, () => h('i'));
    for (let d = 0, n = daysInMonth(y, i); d < n; d++) {
      const k = addDays(m, d);
      cells.push(h(`i.cal-yd${k === today ? '.today' : ''}`, { style: { '--p': done(st, k, today).toFixed(2) } }));
    }
    months.push(h(`button.cal-ym${m === monthStart(today) ? '.now' : ''}`, { type: 'button', 'aria-label': `Open ${fmtMonthYear(m)}`, dataset: { month: m }, onclick: () => onPick(m) },
      h('b', fmt(m, { month: 'short' })), h('span.cal-ymg', { 'aria-hidden': 'true' }, cells)));
  }
  const card = h('div.cal-year.no-swipe', { role: 'group', 'aria-label': String(y) }, months);
  onSwipe(card, { left: () => onYear(1), right: () => onYear(-1) });
  return h('div.cal-body', card, h('p.cal-hint', 'Swipe for another year. Tap a month to open it.'));
}

/** The panel's month heading with previous/next buttons, Year, and a "Today" chip away from the current month. */
export function monthNav(m, { onMonth, onToday, onYear }) {
  const today = todayKey();
  return h('div.cal-nav',
    iconBtn('chevronLeft', 'Previous month', () => onMonth(-1)),
    h('span.cal-nav-title', { 'aria-live': 'polite' }, fmtMonthYear(m)),
    m !== monthStart(today) ? h('button.chip-btn', { type: 'button', onclick: onToday }, 'Today') : null,
    onYear ? h('button.chip-btn.cal-zoom', { type: 'button', 'aria-label': 'Show the whole year', onclick: onYear }, 'Year') : null,
    iconBtn('chevronRight', 'Next month', () => onMonth(1)));
}

export function yearNav(y, { onYear, onBack }) {
  return h('div.cal-nav',
    iconBtn('chevronLeft', 'Previous year', () => onYear(-1)),
    h('span.cal-nav-title', { 'aria-live': 'polite' }, String(y)),
    h('button.chip-btn.cal-zoom', { type: 'button', 'aria-label': 'Back to the month', onclick: onBack }, 'Month'),
    iconBtn('chevronRight', 'Next year', () => onYear(1)));
}

/** Two-finger pinch: fingers together = zoomOut(); apart = zoomIn(month under the fingers, if any). */
export function pinch(el, { zoomOut, zoomIn }) {
  let d0 = 0;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  el.addEventListener('touchstart', (e) => { d0 = e.touches.length === 2 ? dist(e.touches) : 0; }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (!d0 || e.touches.length !== 2) return;
    e.preventDefault(); // no page zoom
    const r = dist(e.touches) / d0;
    if (r < 0.7) { d0 = 0; zoomOut(); } else if (r > 1.4) {
      d0 = 0;
      const t = e.touches, at = document.elementFromPoint((t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2);
      zoomIn(at?.closest?.('.cal-ym')?.dataset.month || null);
    }
  }, { passive: false });
}

/** Days pop in outward from `from` (out: fade back toward it). */
export function ripple(root, from, out = false) {
  try {
    const cells = [...root.querySelectorAll('.cal-day')];
    if (!cells.length || !cells[0].animate || reduced()) return;
    const i0 = Math.max(0, cells.findIndex((c) => c.dataset.date === from));
    const dist = cells.map((c, i) => Math.hypot((i % 7) - (i0 % 7), Math.floor(i / 7) - Math.floor(i0 / 7)));
    const max = Math.max(...dist);
    cells.forEach((c, i) => c.animate(out
      ? [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.6)' }]
      : [{ opacity: 0, transform: 'scale(.4)' }, { opacity: 1, transform: 'none' }],
    out ? { duration: 150, delay: (max - dist[i]) * 18, easing: 'ease-in', fill: 'forwards' }
      : { duration: 240, delay: dist[i] * 35, easing: 'cubic-bezier(.34, 1.56, .64, 1)', fill: 'backwards' }));
  } catch { /* cosmetic */ }
}

/** Month ⇄ year switch: the new view grows in (year) or settles in (month). */
export function zoomIn(panel, toYear) {
  try {
    const b = panel.querySelector('.cal-body');
    if (b?.animate && !reduced()) b.animate([{ opacity: 0, transform: `scale(${toYear ? 1.12 : 0.88})` }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2, .8, .2, 1)' });
  } catch { /* cosmetic */ }
}

export { addMonths, monthStart };
