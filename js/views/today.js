import { h, iconBtn, makeSortable, emptyState, sectionHead } from '../ui.js';
import { icon } from '../icons.js';
import { getState, getActiveProfile, getExternal } from '../store.js';
import { appHeader } from '../header.js';
import { ctx } from '../ctx.js';
import { tasksOn, splitTasks, sortAnytime, overdueTasks, carriedTasks, missedOn, isRecurring, activeHabits, isDueOn, habitStart, streaks, habitVal, habitTarget, isTaskDone, isHabitMissed, habitMissWarning, futureTasks, isWeekly, weekStatus, habitWeekStart, habitDone, habitPaused, pausedTill, habitShownTime, isNoGoal, lastLogged, ownWeek, lateState } from '../logic.js';
import { fmt as fmtDate, addDays, todayKey, startOfWeek, fromKey, fmtDateLong, fmtDateShort, nowMin, timeToMin, fmtTime, weekdayNarrow, weekdayLabels } from '../dates.js';
import { taskRow, habitControl, streakBadge, doneText, whenTag, lateLabel } from './widgets.js';
import { dayCount } from '../dayCount.js';
import { moveToToday, reorderToday, completeTaskEarly } from '../actions.js';
import { openTaskForm } from '../forms.js';
import { attachMenu, habitMenu } from '../itemMenu.js';
import { habitIcon } from '../habitIcon.js';
import { planStatus, behindText, planOn } from '../bibleLogic.js';
import { planById } from '../biblePlans.js';
import { attachRowSwipe } from '../rowSwipe.js';
import { monthGrid, monthNav, yearGrid, yearNav, pinch, ripple, zoomIn, addMonths, monthStart } from '../monthGrid.js';
import { dayEntries, isFamily, model as famModel } from '../family.js';
import { familyRow } from './familyRows.js';
import { rowOf, householdRow, carriedEntries } from '../householdTab.js';
import { requestsCard, coveredSection } from '../asks.js';
import { awayCard } from '../away.js';
import { missedSection, doneSection } from './todayDone.js';
import { remindersNotice } from '../remindersNotice.js';
import { savedView, shows, viewCounts } from '../todayView.js';
import { viewChips } from './todayChips.js';
import { openFind } from '../find.js';

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Sideways drag on the week strip: it follows the finger, and a quarter-width drag or a flick moves a week (dir 1 = next). */
function weekSwipe(strip, onWeek) {
  let x0 = null, y0 = 0, t0 = 0, dragging = false;
  const set = (x) => {
    strip.style.transform = x ? `translateX(${x}px)` : '';
    strip.style.opacity = x ? String(1 - Math.min(Math.abs(x) / strip.offsetWidth, 1) * 0.6) : '';
  };
  strip.addEventListener('touchstart', (e) => {
    x0 = e.touches.length === 1 ? e.touches[0].clientX : null;
    if (x0 === null) return;
    y0 = e.touches[0].clientY; t0 = Date.now(); dragging = false; strip.style.transition = '';
  }, { passive: true });
  strip.addEventListener('touchmove', (e) => {
    if (x0 === null) return;
    const dx = e.touches[0].clientX - x0, dy = e.touches[0].clientY - y0;
    if (!dragging) {
      // Mostly vertical: leave it to the pull-down for the month calendar.
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) { x0 = null; return; }
      if (Math.abs(dx) < 10) return;
      dragging = true; strip.classList.add('ws-dragging');
    }
    set(dx);
  }, { passive: true });
  const end = (e) => {
    if (x0 === null || !dragging) { x0 = null; return; }
    const dx = (e.changedTouches[0]?.clientX ?? x0) - x0;
    x0 = null; dragging = false; strip.classList.remove('ws-dragging');
    const dir = dx < 0 ? 1 : -1;
    const flick = Math.abs(dx) > 30 && Date.now() - t0 < 300;
    if (e.type === 'touchcancel' || (!flick && Math.abs(dx) < strip.offsetWidth / 4)) {
      strip.style.transition = 'transform .2s ease, opacity .2s'; set(0); return;
    }
    if (calm()) { onWeek(dir); return; }
    strip.style.transition = 'transform .14s ease-in, opacity .14s'; set(-dir * strip.offsetWidth);
    setTimeout(() => onWeek(dir), 140);
  };
  strip.addEventListener('touchend', end);
  strip.addEventListener('touchcancel', end);
}

function slideIn(strip, dir) {
  if (calm()) return;
  strip.animate([{ transform: `translateX(${dir * 40}%)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
}

function habitRow(st, hb, k, today, { timed = false, draggable = false, doneLabel = false } = {}) {
  const fmt = st.settings.timeFormat;
  const weekMet = isWeekly(hb) && weekStatus(st, hb, habitWeekStart(st, k), today).met && !habitDone(st, hb, k);
  const s = streaks(st, hb, today);
  const v = habitVal(st, hb, k);
  // Most useful info first, since the line is truncated with an ellipsis.
  const sub = [];
  if (doneLabel) sub.push(doneText(hb.doneAt?.[k], fmt));
  if (isNoGoal(hb)) {
    const last = v ? null : lastLogged(st, hb, today);
    sub.push(v ? `${v} ${k === today ? 'today' : 'that day'}` : last ? `Last: ${fmtDateShort(last.date)}` : 'Not yet');
  }
  if (planOn(hb, k, st.bible[hb.id])) {
    const bs = planStatus(hb.bible, st.bible[hb.id] || {}, k);
    sub.push([planById(hb.bible.plan)?.name, bs.finished ? 'Plan complete' : bs.behind > 0 ? behindText(bs.behind) : ''].filter(Boolean).join(' · '));
  }
  if (isWeekly(hb)) {
    const ws = weekStatus(st, hb, habitWeekStart(st, k), today);
    sub.push(ws.met ? 'Done for this week ✓' : `${ws.left} left this week`);
  }
  if (hb.goal.type === 'count') sub.push(`${v}/${habitTarget(hb)}${hb.goal.unit ? ' ' + hb.goal.unit : ''}`);
  const shown = habitShownTime(hb, v);
  if (hb.target && !timed && !isNoGoal(hb)) sub.push(`by ${fmtTime(shown, fmt)}`);
  const late = k === today && hb.target && !isNoGoal(hb) && !habitDone(st, hb, k) && !habitPaused(hb, k) && !doneLabel && timeToMin(shown) < nowMin();
  const mw = k === today ? habitMissWarning(st, hb, today) : null;
  const missWarn = !!mw;
  const li = h(`li.habit-row${mw ? (mw.level === 'urgent' ? '.miss-warn' : '.miss-note') : ''}${late ? '.late' : ''}${timed ? '.timed' : ''}${isWeekly(hb) ? '.weekly' : ''}${weekMet ? '.week-done' : ''}`, { dataset: { id: hb.id, kind: 'habit' }, style: { '--c': hb.color } },
    h('button.habit-row-main', { type: 'button', onclick: () => ctx.go('habit/' + hb.id), 'aria-label': `${hb.name} details` },
      h('span.emoji-bubble', { 'aria-hidden': 'true' }, habitIcon(hb)),
      h('span.habit-row-text', h('span.habit-name', hb.name), sub.length || s.current || missWarn || late || timed ? h('span.habit-sub', late ? lateLabel(shown, fmt) : timed ? whenTag(shown, fmt, true) : null, missWarn ? h('span.miss-text', mw.text) : null, streakBadge(s, hb.id), h('span.sub-text', sub.join(' · '))) : null)),
    habitControl(hb, k),
    draggable ? h('button.drag-handle', { type: 'button', 'data-fk': 'dh-' + hb.id, 'aria-label': `Reorder ${hb.name} (use arrow keys)` }, icon('grip', { size: 18 })) : null);
  return attachRowSwipe(typeBar(attachLi(li, () => habitMenu(hb.id, k)), 'Habit'), 'habit', hb.id, k);
}

/** Visually hidden now (the row's icon shows its kind); its text still gives screen readers the row's type. */
function typeBar(li, label) {
  li.classList.add('has-bar');
  li.prepend(h(`span.type-bar.${label === 'Habit' ? 'bar-habit' : label === 'Family' ? 'bar-family' : 'bar-task'}`, h('span', label)));
  return li;
}

/** While the month calendar is open, scrolling closes it. One watch at a time; null stops watching. */
let stopWatch = null;
const CAL_MS = 310;
export const CAL_EASE = 'cubic-bezier(.45, 0, .2, 1)';
const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
function fadeGhost(head, panel, from) {
  try {
    if (!panel.animate || reduced() || !panel.firstChild) return;
    const hr = head.getBoundingClientRect(), pr = panel.getBoundingClientRect();
    if (!pr.height) return;
    const ghost = panel.cloneNode(true);
    ghost.removeAttribute('id');
    ghost.setAttribute('aria-hidden', 'true');
    Object.assign(ghost.style, { display: 'block', position: 'absolute', left: '0', right: '0', top: (pr.top - hr.top) + 'px', pointerEvents: 'none' });
    const cs = getComputedStyle(head).position;
    if (cs === 'static') head.style.position = 'relative';
    head.append(ghost);
    const end = () => { ghost.remove(); if (cs === 'static') head.style.position = ''; };
    ripple(ghost, from, true);
    const a = ghost.animate([{ opacity: 1 }, { opacity: 1, offset: .6 }, { opacity: 0 }], { duration: CAL_MS, easing: CAL_EASE });
    a.onfinish = end; a.oncancel = end;
  } catch { /* cosmetic */ }
}
function animateHead(head, from) {
  try {
    if (!from || !head.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const to = head.offsetHeight;
    if (Math.abs(to - from) < 4) return;
    head.style.overflow = 'hidden';
    const done = () => { head.style.overflow = ''; };
    const a = head.animate([{ height: from + 'px' }, { height: to + 'px' }], { duration: CAL_MS, easing: CAL_EASE });
    a.onfinish = done; a.oncancel = done;
  } catch { /* animation is cosmetic */ }
}

function watchCal(close) {
  stopWatch?.(); stopWatch = null;
  if (!close) return;
  const t0 = performance.now(), y0 = window.scrollY;
  const outside = (e) => !(e.target instanceof Node && e.target.closest?.('.app-head'));
  const onScroll = () => { if (performance.now() - t0 > 350 && Math.abs(window.scrollY - y0) > 6) close(); };
  const onWheel = (e) => { if (outside(e) && Math.abs(e.deltaY) > 2) close(); };
  let ty = null;
  const onTouchStart = (e) => { ty = outside(e) && e.touches.length === 1 ? e.touches[0].clientY : null; };
  const onTouchMove = (e) => { if (ty !== null && Math.abs(e.touches[0].clientY - ty) > 10) { ty = null; close(); } };
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('wheel', onWheel, { passive: true });
  window.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
  window.addEventListener('touchmove', onTouchMove, { passive: true, capture: true });
  stopWatch = () => {
    window.removeEventListener('scroll', onScroll); window.removeEventListener('wheel', onWheel);
    window.removeEventListener('touchstart', onTouchStart, true); window.removeEventListener('touchmove', onTouchMove, true);
  };
}
export function resetCalendar() { stopWatch?.(); stopWatch = null; }

const attachLi = (li, build) => { attachMenu(li, build, li.querySelector('button')); return li; };

export function renderToday() {
  const st = getState();
  const k = ctx.ui.date;
  const today = todayKey();
  const isToday = k === today;
  const fmt = st.settings.timeFormat;
  const root = h('div.view.view-today');

  // ---- Header (v1.14: fixed; week strip pinned under the title row) ----
  const ws = startOfWeek(k);
  const strip = h('div.week-strip.no-swipe', { role: 'group', 'aria-label': 'Week' });
  const longNames = weekdayLabels('long');
  for (let i = 0; i < 7; i++) {
    const d = addDays(ws, i);
    const p = dayCount(st, d);
    strip.append(h(`button.ws-day${d === k ? '.selected' : ''}${d === today ? '.is-today' : ''}`, {
      type: 'button', 'aria-current': d === k ? 'date' : null,
      'aria-label': `${longNames[fromKey(d).getDay()]} ${fmtDateShort(d)}${p.total ? `, ${p.done} of ${p.total} done` : ''}`,
      onclick: () => ctx.setDate(d),
    },
    h('span.ws-letter', weekdayNarrow(d)),
    h('span.ws-num', String(fromKey(d).getDate())),
    h('span.ws-bar', { style: { '--p': p.total ? p.pct : 0 }, 'data-empty': p.total ? null : '' })));
  }

  // ---- Month calendar (v1.18): the strip opens into the full month; scrolling or tapping a day closes it ----
  const calPanel = h('div.cal-panel', { id: 'cal-panel' });
  // Pull down on the strip; this button is for keyboards and screen readers only.
  const grab = h('button.cal-grab.sr-only', { type: 'button', 'aria-controls': 'cal-panel', onclick: () => setCal(!ctx.ui.calOpen) });
  const fillCal = () => {
    const m = ctx.ui.calMonth || monthStart(k);
    const shift = (n) => { ctx.ui.calMonth = addMonths(m, n); fillCal(); };
    if (ctx.ui.calYear) {
      const year = (n) => shift(12 * n);
      calPanel.replaceChildren(yearNav(Number(m.slice(0, 4)), { onYear: year, onBack: () => zoom(false) }),
        yearGrid(st, Number(m.slice(0, 4)), { onPick: (mm) => zoom(false, mm), onYear: year }));
    } else calPanel.replaceChildren(
      monthNav(m, { onMonth: shift, onToday: () => { ctx.ui.calMonth = monthStart(today); closeAndGo(today); }, onYear: () => zoom(true) }),
      monthGrid(st, m, { selected: k, onPick: (d) => closeAndGo(d), onMonth: shift }));
  };
  // Pinch out or Year: the whole year; a month (or pinching in on one) goes back.
  const zoom = (toYear, mm) => {
    if (!!ctx.ui.calYear === toYear && !mm) return;
    const from = head.offsetHeight;
    ctx.ui.calYear = toYear;
    if (mm) ctx.ui.calMonth = mm;
    fillCal(); zoomIn(calPanel, toYear); animateHead(head, from);
  };
  pinch(calPanel, { zoomOut: () => zoom(true), zoomIn: (mm) => { if (ctx.ui.calYear) zoom(false, mm); } });
  const applyCal = () => {
    const open = !!ctx.ui.calOpen;
    head.classList.toggle('cal-open', open);
    grab.setAttribute('aria-expanded', String(open));
    grab.setAttribute('aria-label', open ? 'Hide month calendar' : 'Show month calendar');
    watchCal(open ? () => setCal(false) : null);
  };
  const setCal = (open) => {
    if (!!ctx.ui.calOpen === open) return;
    ctx.ui.calOpen = open;
    const from = head.offsetHeight;
    if (open) { ctx.ui.calMonth = monthStart(k); ctx.ui.calYear = false; fillCal(); }
    if (!open) fadeGhost(head, calPanel, k);
    applyCal();
    animateHead(head, from);
    if (open) ripple(calPanel, k);
  };
  const closeAndGo = (d) => { ctx.ui.calAnimFrom = head.offsetHeight; ctx.ui.calOpen = false; ctx.setDate(d); };
  const pull = (el, onPull) => {
    let y0 = null, x0 = 0;
    el.addEventListener('touchstart', (e) => { if (e.touches.length === 1) { y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; } else y0 = null; }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (y0 === null) return;
      const t = e.touches[0], dy = t.clientY - y0, dx = t.clientX - x0;
      if (Math.abs(dy) > 24 && Math.abs(dy) > Math.abs(dx) * 1.2) { const down = dy > 0; y0 = null; onPull(down); }
    }, { passive: true });
  };
  pull(strip, (down) => { if (down && !strip.classList.contains('ws-dragging')) setCal(true); });
  const toWeek = (dir) => { ctx.ui.stripIn = dir; ctx.setDate(addDays(k, 7 * dir)); };
  weekSwipe(strip, toWeek);
  // A desktop can't swipe or pull: these buttons show only with a mouse (css/today.css).
  const weekBtn = (dir) => iconBtn(dir < 0 ? 'chevronsLeft' : 'chevronsRight', dir < 0 ? 'Previous week' : 'Next week', () => toWeek(dir), 'ws-week.mouse-only');
  const calBtn = iconBtn('calendar', 'Month calendar', () => setCal(!ctx.ui.calOpen), 'cal-btn.mouse-only');
  calBtn.setAttribute('aria-hidden', 'true'); calBtn.tabIndex = -1; // keyboards and screen readers use the grab button
  pull(calPanel, (down) => { if (!down) setCal(false); });
  const head = appHeader({
    cls: 'today-head',
    title: [h('span.title-long', fmtDateLong(k)), h('span.title-short', h(isToday ? 'span' : 'span.title-wd', fmtDate(k, { weekday: 'short' }), ', '), fmtDateShort(k))],
    actions: [
      !isToday ? h('button.chip-btn', { type: 'button', onclick: () => closeAndGo(today) }, 'Today') : null,
      calBtn,
      iconBtn('chevronLeft', 'Previous day', () => ctx.setDate(addDays(k, -1))),
      iconBtn('chevronRight', 'Next day', () => ctx.setDate(addDays(k, 1))),
      iconBtn('search', 'Find', () => openFind()),
    ],
    below: [h('div.ws-row', weekBtn(-1), strip, weekBtn(1)), calPanel, grab],
  });
  root.append(head);
  if (ctx.ui.calOpen) fillCal();
  applyCal();
  if (ctx.ui.stripIn) { const dir = ctx.ui.stripIn; ctx.ui.stripIn = 0; requestAnimationFrame(() => slideIn(strip, dir)); }
  if (ctx.ui.calAnimFrom) { const from = ctx.ui.calAnimFrom; ctx.ui.calAnimFrom = 0; requestAnimationFrame(() => animateHead(head, from)); }
  const notice = isToday ? remindersNotice() : null;
  if (notice) root.append(notice);
  const asks = isToday ? requestsCard() : null;
  if (asks) root.append(asks);
  const away = isToday ? awayCard() : null;
  if (away) root.append(away);

  // ---- The view (households only): a part the view hides stays off every list ----
  const ext = getExternal();
  const inHH = !!famModel();
  const view = inHH ? savedView(!!ext) : 'all';
  const showOwn = shows(view, 'own');

  // ---- Overdue (rollover): one-offs, and repeating tasks (own and household) until their next one is due ----
  if (isToday) {
    const overdue = showOwn ? overdueTasks(st, today) : [];
    const own = [...overdue.map((t) => ({ t, k: t.date })), ...(showOwn ? carriedTasks(st, today) : [])];
    const hc = inHH ? carriedEntries(ext?.aid || null, today) : { mine: [], group: [] };
    const extOwner = !!ext && !!famModel()?.owners.has(ext.aid);
    const hh = [...(shows(view, 'mine') ? hc.mine : []), ...(shows(view, 'other') ? hc.group.filter((e) => e.canDo || !ext || extOwner) : [])];
    const rows = [...own.map((x) => ({ ...x, kind: 'own' })), ...hh.map((e) => ({ e, k: e.date, kind: 'hh' }))].sort((a, b) => a.k.localeCompare(b.k));
    if (rows.length) {
      const list = h('ul.tasks.compact');
      for (const x of rows) {
        if (x.kind === 'hh') { list.append(dueOn(x.e.mine ? typeBar(familyRow(x.e, { carried: true }), isFamily(x.e) ? 'Family' : 'Task') : householdRow(rowOf(x.e, x.k), { carried: true }), x.k)); continue; }
        const { t, k: due } = x;
        const row = attachRowSwipe(typeBar(taskRow(t, due, { showDate: due }), 'Task'), 'task', t.id, due);
        if (!isRecurring(t)) row.querySelector('.check').before(h('button.btn.small.secondary.move-btn', { type: 'button', onclick: () => moveToToday([t.id]), 'aria-label': `Move “${t.title}” to today` }, icon('arrowRight', { size: 16 }), h('span.hide-xs', 'Today')));
        list.append(row);
      }
      root.append(h('section.card.overdue-card', { 'aria-label': 'From earlier' },
        sectionHead(`From earlier · ${rows.length}`,
          overdue.length > 1 ? h('button.link-btn', { type: 'button', onclick: () => moveToToday(overdue.map((t) => t.id)) }, 'Move all to today') : null, 'alert'),
        list));
    }
  }

  // ---- Habits due ----
  // Weekly habits show all week and never count toward the day's ring.
  const weekMet = (hb) => isWeekly(hb) && weekStatus(st, hb, habitWeekStart(st, k), today).met && !habitDone(st, hb, k);
  const dueAll = activeHabits(st, k)
    .filter((hb) => habitStart(st, hb) <= k || k >= hb.createdAt)
    .filter((hb) => !isNoGoal(hb) && (isWeekly(hb) || isDueOn(st, hb, k)));
  const dueHabits = showOwn ? dueAll : [];
  const noGoalHabits = showOwn ? activeHabits(st, k).filter((hb) => isNoGoal(hb) && (habitStart(st, hb) <= k || k >= hb.createdAt)) : [];
  // Marked missed or completed (#72): the item leaves the lists for "Missed and completed" (missed still counts as not done).
  const isPaused = (hb) => habitPaused(hb, k) && !habitDone(st, hb, k) && !isHabitMissed(st, hb, k);
  const habits = dueHabits.filter((hb) => !isPaused(hb) && !isHabitMissed(st, hb, k) && !habitDone(st, hb, k));
  const doneHabits = dueHabits.filter((hb) => habitDone(st, hb, k));
  const missedHabits = dueHabits.filter((hb) => isHabitMissed(st, hb, k));

  // ---- Tasks and habits: the Schedule (timed) and the Anytime list ----
  const famAll = dayEntries(k, ext?.aid || null);
  // On someone else's day (an owner looking in): an owner's sees every household item, as on their own phone;
  // a member's only the ones they can help with.
  const extOwner = !!ext && !!famModel()?.owners.has(ext.aid);
  const groupAll = famAll.group.filter((e) => e.canDo || !ext || extOwner);
  const fam = { mine: shows(view, 'mine') ? famAll.mine : [], group: shows(view, 'other') ? groupAll : [] };
  const famTime = (e) => (e.kind === 'task' ? e.item.time : e.item.goal?.type === 'none' ? null : e.item.target);
  // Checked-off household items go to Done like your own; unchecking brings them back.
  const famOpen = fam.mine.filter((e) => !e.done);
  const famTimed = famOpen.filter((e) => famTime(e));
  const famAnytime = famOpen.filter((e) => !famTime(e));
  // Other people's household items mix into the same Schedule and Anytime (one Today list), with their photo.
  const famOther = fam.group;
  const otherOpen = famOther.filter((e) => !e.done);
  const otherTimed = otherOpen.filter((e) => famTime(e));
  const otherAnytime = otherOpen.filter((e) => !famTime(e));
  const doneFamily = [...fam.mine, ...famOther].filter((e) => e.done);
  const famLi = (e, timed, draggable = false) => typeBar(familyRow(e, { timed, draggable }), isFamily(e) ? 'Family' : e.kind === 'habit' ? 'Habit' : 'Task');
  const allTasks = tasksOn(st, k);
  const dayTasks = showOwn ? allTasks : [];
  const missedTasks = dayTasks.filter((t) => missedOn(t, k, today));
  const doneTasks = dayTasks.filter((t) => isTaskDone(t, k));
  const { timed, anytime } = splitTasks(dayTasks.filter((t) => !missedOn(t, k, today) && !isTaskDone(t, k)));
  if (inHH) {
    // Counts are what's still left today: open tasks and habits, not missed or done.
    const ownLeft = allTasks.filter((t) => !missedOn(t, k, today) && !isTaskDone(t, k)).length + dueAll.filter((hb) => !isPaused(hb) && !isHabitMissed(st, hb, k) && !habitDone(st, hb, k)).length;
    head.querySelector('.ws-row').after(viewChips(view, viewCounts({ own: ownLeft, mine: famAll.mine.filter((e) => !e.done).length, other: groupAll.filter((e) => !e.done).length })));
  }
  if (!dayTasks.length && !dueHabits.length && !noGoalHabits.length && !fam.mine.length && !famOther.length && view !== 'all') {
    root.append(h('section.card', emptyState('🌤️', view === 'mine' ? (ext ? 'Nothing for them' : 'Nothing for you') : 'Nothing for the household', 'Tap All to see everything.')));
  } else if (!dayTasks.length && !dueHabits.length && !noGoalHabits.length && !fam.mine.length && !famOther.length) {
    root.append(h('section.card', emptyState(isToday ? '🌤️' : '🗓️', 'Nothing scheduled',
      'Tap + to add a habit, task or workout.',
      h('button.btn.primary', { type: 'button', onclick: () => openTaskForm(null, { date: k }) }, icon('plus', { size: 18 }), 'Add a task'))));
  }
  const missed = missedSection(st, k, { missedTasks, missedHabits });
  if (missed) root.append(missed);

  // An earlier day's open task can still be done late.
  const lateBefore = (t) => k < today && !!lateState({ kind: 'task', item: t, week: ownWeek(t, k) }, t.time, k, today);
  const ownAny = [
    ...anytime.map((t) => ({ kind: 'task', item: t })),
    ...habits.filter((hb) => !hb.target).map((hb) => ({ kind: 'habit', item: hb })),
  ];
  // Household rows take their place from this person's own order (settings.hhAnyOrder); on someone else's day they
  // can't be moved, so one person's order never changes another's.
  const hhOrd = st.settings.hhAnyOrder || {};
  const anyItems = sortAnytime([
    ...ownAny,
    ...famAnytime.map((e) => ({ kind: 'family', item: e, pos: hhOrd[e.id] })),
    ...otherAnytime.map((e) => ({ kind: 'other', item: e, pos: hhOrd[e.id] })),
  ]);
  anyItems.sort((a, b) => (a.kind === 'habit' && weekMet(a.item) ? 1 : 0) - (b.kind === 'habit' && weekMet(b.item) ? 1 : 0));
  if (anyItems.length) {
    const doneAny = doneTasks.filter((t) => !t.time).length + doneHabits.filter((hb) => !hb.target).length + doneFamily.filter((e) => !famTime(e)).length;
    const list = h('ul.tasks.any-list');
    const drag = anyItems.length > 1;
    const hhDrag = drag && !ext;
    for (const x of anyItems) {
      if (x.kind === 'family') list.append(famLi(x.item, false, hhDrag));
      else if (x.kind === 'other') list.append(householdRow(rowOf(x.item, k), { draggable: hhDrag }));
      else list.append(x.kind === 'task' ? attachRowSwipe(typeBar(taskRow(x.item, k, { draggable: drag, late: lateBefore(x.item) }), 'Task'), 'task', x.item.id, k) : habitRow(st, x.item, k, today, { draggable: drag }));
    }
    const hhIds = ext ? null : [...(famModel()?.items.keys() || [])];
    makeSortable(list, { onReorder: (ids) => reorderToday(ids, hhIds) });
    root.append(h('section.section', sectionHead('Anytime', h('span.muted.small', `${doneAny}/${doneAny + anyItems.length}`), 'list'), list));
  }

  const entries = [
    ...timed.map((t) => ({ kind: 'task', t, min: timeToMin(t.time) })),
    ...habits.filter((hb) => hb.target).sort((a, b) => a.order - b.order).map((hb) => ({ kind: 'habit', hb, min: timeToMin(habitShownTime(hb, habitVal(st, hb, k))) })),
    ...famTimed.map((e) => ({ kind: 'family', e, min: timeToMin(famTime(e)) })),
    ...otherTimed.map((e) => ({ kind: 'other', e, min: timeToMin(famTime(e)) })),
  ].sort((a, b) => a.min - b.min || RANK[a.kind] - RANK[b.kind]);
  if (entries.length) {
    const now = isToday ? nowMin() : null;
    const list = h('ol.timeline');
    let nowPlaced = !isToday;
    const nowLine = () => h('li.now-line', { 'aria-label': `Now, ${fmtTime(`${String(Math.floor(now / 60)).padStart(2, '0')}:${String(now % 60).padStart(2, '0')}`, fmt)}` },
      h('span.now-dot'), h('span.now-label', 'Now'));
    for (const e of entries) {
      if (!nowPlaced && e.min > now) { list.append(nowLine()); nowPlaced = true; }
      if (e.kind === 'habit') { list.append(habitRow(st, e.hb, k, today, { timed: true })); continue; }
      if (e.kind === 'family') { list.append(famLi(e.e, true)); continue; }
      if (e.kind === 'other') { list.append(householdRow(rowOf(e.e, k), { timed: true })); continue; }
      const t = e.t;
      const late = isToday ? now >= timeToMin(t.time) + (t.duration || 30) : lateBefore(t);
      const row = attachRowSwipe(typeBar(taskRow(t, k, { nowMin: now, late, timed: true }), 'Task'), 'task', t.id, k);
      row.classList.add('timed');
      list.append(row);
    }
    if (!nowPlaced) list.append(nowLine());
    root.append(h('section.section', sectionHead('Schedule', null, 'clock'), list));
  }
  const waiting = dueHabits.filter(isPaused);
  if (waiting.length) root.append(pausedSection(waiting, k, (hb) => habitRow(st, hb, k, today)));
  const cov = showOwn ? coveredSection(k) : null;
  if (cov) root.append(cov);
  if (noGoalHabits.length) {
    const list = h('ul.tasks.no-goal-list');
    for (const hb of noGoalHabits) list.append(habitRow(st, hb, k, today));
    root.append(h('section.section.no-goal-section', { 'aria-label': 'Habits with no goal' }, sectionHead('No goal', h('span.muted.small', 'tap + to add one'), 'plus'), list));
  }

  const done = doneSection(k, { doneTasks, doneHabits, doneFamily }, (x) => (x.kind === 'task'
    ? attachRowSwipe(typeBar(taskRow(x.item, k, { doneLabel: true }), 'Task'), 'task', x.item.id, k)
    : x.kind === 'habit' ? habitRow(st, x.item, k, today, { doneLabel: true })
      : x.item.mine ? famLi(x.item, false) : householdRow(rowOf(x.item, k))));
  // ---- Future tasks (today's view only), then Done at the very bottom ----
  if (isToday && showOwn) { const fut = futureSection(st, today); if (fut) root.append(fut); }
  if (done) root.append(done);

  return root;
}

/** A carried household row shows the day it was due, like your own. */
function dueOn(li, k) {
  li.querySelector('.task-meta')?.prepend(h('span.meta', icon('calendar', { size: 13 }), fmtDateShort(k)));
  return li;
}

// At the same time: your tasks, then your habits and household items, then other people's.
const RANK = { task: 0, habit: 1, family: 1, other: 2 };

/** Habits paused while away, folded: checking one off still counts. */
function pausedSection(list, k, row) {
  const open = !!ctx.ui.pausedOpen, till = list.map((hb) => pausedTill(hb, k)).sort().at(-1);
  return h('section.section.paused-section', { 'aria-label': 'Paused habits' },
    h('button.collapse-btn', { type: 'button', 'aria-expanded': String(open), onclick: () => { ctx.ui.pausedOpen = !open; ctx.rerender(); } },
      'Paused habits', h('span.muted.small', ` (${list.length}) · through ${fmtDateShort(till)}`), h('span.chev', icon('chevronDown', { size: 16 }))),
    open ? h('ul.tasks', list.map(row)) : null);
}

function futureSection(st, today) {
  const { soon, later } = futureTasks(st, today);
  if (!soon.length && !later.length) return null;
  const row = ({ t, date }) => {
    const li = typeBar(taskRow(t, date, { dateLabel: fmtDate(date, { weekday: 'short', month: 'short', day: 'numeric' }), onCheck: () => completeTaskEarly(t.id, date) }), 'Task');
    li.classList.add('future-row');
    return li;
  };
  const sec = h('section.section.future-section', { 'aria-label': 'Future tasks' }, sectionHead('Future tasks', h('span.muted.small', String(soon.length + later.length)), 'calendar'));
  if (soon.length) sec.append(h('ul.tasks', soon.map(row)));
  else sec.append(h('p.hint-line', 'Nothing in the next 2 weeks.'));
  if (later.length) {
    const open = !!ctx.ui.futureOpen;
    sec.append(h('button.collapse-btn.future-more', { type: 'button', 'aria-expanded': String(open), onclick: () => { ctx.ui.futureOpen = !open; ctx.rerender(); } },
      'More future tasks', h('span.muted.small', ` (${later.length})`), h('span.chev', icon('chevronDown', { size: 16 }))));
    if (open) sec.append(h('ul.tasks', later.map(row)));
  }
  return sec;
}
