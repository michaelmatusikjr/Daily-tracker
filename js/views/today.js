import { h, iconBtn, makeSortable, emptyState, sectionHead, toast, isSheetOpen } from '../ui.js';
import { icon } from '../icons.js';
import { getState, getActiveProfile, getExternal } from '../store.js';
import { appHeader } from '../header.js';
import { ctx } from '../ctx.js';
import { dayProgress, tasksOn, splitTasks, sortAnytime, overdueTasks, activeHabits, isDueOn, habitStart, streaks, habitVal, habitTarget, weekCount, isTaskMissed, isTaskDone, habitWarns, isHabitMissed, habitMissWarning, isRecurring, futureTasks, isWeekly, weekStatus, habitWeekStart, habitDone, habitShownTime, isNoGoal, lastLogged } from '../logic.js';
import { fmt as fmtDate, addDays, todayKey, startOfWeek, fromKey, fmtDateLong, fmtDateShort, nowMin, timeToMin, fmtTime, weekdayNarrow, weekdayLabels } from '../dates.js';
import { taskRow, habitControl, streakBadge, timeRange, reminderWarnBadge, doneText } from './widgets.js';
import { canFire } from '../reminders.js';
import { moveToToday, reorderToday, completeTaskEarly } from '../actions.js';
import { openQuickAdd } from '../forms.js';
import { attachMenu, habitMenu, taskMenu, showMenu, journalMenu } from '../itemMenu.js';
import { openJournalForm, entryBody } from '../journalForm.js';
import { weatherSlot } from '../weatherUi.js';
import { habitIcon } from '../habitIcon.js';
import { planStatus, behindText, planOn } from '../bibleLogic.js';
import { planById } from '../biblePlans.js';
import { openTaskView } from '../taskView.js';
import { attachRowSwipe } from '../rowSwipe.js';
import { monthGrid, monthNav, addMonths, monthStart } from '../monthGrid.js';
import { dayEntries, isFamily } from '../family.js';
import { familyRow } from './familyRows.js';
import { tabSwitch, currentTab, householdView } from '../householdTab.js';

/** One habit row (check/count control, long-press menu). `timed`: shows its "by" time in a rail like timed tasks. */
function habitRow(st, hb, k, today, { timed = false, draggable = false, doneLabel = false } = {}) {
  const fmt = st.settings.timeFormat;
  const weekMet = isWeekly(hb) && weekStatus(st, hb, habitWeekStart(st, k), today).met && !habitDone(st, hb, k);
  const s = streaks(st, hb, today);
  const v = habitVal(st, hb, k);
  // Most useful info first, since the line is truncated with an ellipsis.
  const sub = [];
  if (doneLabel) sub.push(doneText(hb.doneAt?.[k], fmt));
  if (isNoGoal(hb)) {
    // No goal (#47): how many times that day, else when it last happened.
    const last = v ? null : lastLogged(st, hb, today);
    sub.push(v ? `${v} ${k === today ? 'today' : 'that day'}` : last ? `Last: ${fmtDateShort(last.date)}` : 'Not yet');
  }
  if (planOn(hb, k, st.bible[hb.id])) { // Bible plan (#75): which plan and how far behind (nothing when on time)
    const bs = planStatus(hb.bible, st.bible[hb.id] || {}, k);
    sub.push([planById(hb.bible.plan)?.name, bs.finished ? 'Plan complete' : bs.behind > 0 ? behindText(bs.behind) : ''].filter(Boolean).join(' · '));
  }
  if (isWeekly(hb)) {
    const ws = weekStatus(st, hb, habitWeekStart(st, k), today);
    sub.push(ws.met ? 'Done for this week ✓' : `${ws.left} left this week`);
  }
  if (hb.goal.type === 'count') sub.push(`${v}/${habitTarget(hb)}${hb.goal.unit ? ' ' + hb.goal.unit : ''}`);
  const shown = habitShownTime(hb, v, k === today ? nowMin() : k < today ? 1440 : null);
  if (hb.target && !timed && !isNoGoal(hb)) sub.push(`by ${fmtTime(shown, fmt)}`);
  const warnBadge = habitWarns(st, hb).length > 0 && !canFire();
  // Missed warning (#152/#153): amber for 1 day / 1 week, red for 2+, until the day's (or this week's) goal is met.
  const mw = k === today ? habitMissWarning(st, hb, today) : null;
  const missWarn = !!mw;
  const li = h(`li.habit-row${mw ? (mw.level === 'urgent' ? '.miss-warn' : '.miss-note') : ''}${timed ? '.timed' : ''}${isWeekly(hb) ? '.weekly' : ''}${weekMet ? '.week-done' : ''}`, { dataset: { id: hb.id, kind: 'habit' }, style: { '--c': hb.color } },
    timed ? h('span.task-time', h('small', 'by'), h('span', fmtTime(shown, fmt))) : null,
    h('button.habit-row-main', { type: 'button', onclick: () => ctx.go('habit/' + hb.id), 'aria-label': `${hb.name} details` },
      h('span.emoji-bubble', { 'aria-hidden': 'true' }, habitIcon(hb)),
      h('span.habit-row-text', h('span.habit-name', hb.name), sub.length || s.current || warnBadge || missWarn ? h('span.habit-sub', missWarn ? h('span.miss-text', mw.text) : null, streakBadge(s, hb.id), warnBadge ? reminderWarnBadge() : null, h('span.sub-text', sub.join(' · '))) : null)),
    habitControl(hb, k),
    draggable ? h('button.drag-handle', { type: 'button', 'data-fk': 'dh-' + hb.id, 'aria-label': `Reorder ${hb.name} (use arrow keys)` }, icon('grip', { size: 18 })) : null);
  return attachRowSwipe(typeBar(attachLi(li, () => habitMenu(hb.id, k)), 'Habit'), 'habit', hb.id, k);
}

/** The coloured left-edge bar that tells habits from tasks and Family items (#172 item 9; its text doubles as the row's type for screen readers). */
function typeBar(li, label) {
  li.classList.add('has-bar');
  li.prepend(h(`span.type-bar.${label === 'Habit' ? 'bar-habit' : label === 'Family' ? 'bar-family' : 'bar-task'}`, h('span', label)));
  return li;
}

const TIPS_KEY = 'dailyTracker:tips';
function tipsSeen() { try { return JSON.parse(localStorage.getItem(TIPS_KEY) || '{}'); } catch { return {}; } }
export function markTipSeen() {
  try { localStorage.setItem(TIPS_KEY, JSON.stringify({ ...tipsSeen(), settingsMoved: true })); } catch { /* ignore */ }
  document.querySelector('.coach-tip')?.remove();
}
/**
 * While the month calendar is open: scrolling (the page, the wheel, or a finger dragging on the content) closes it.
 * Only one watch exists at a time (each render replaces the previous one); null stops watching.
 */
let stopWatch = null;
/**
 * Smooth open/close of the pull-down calendar (#50): the header's height eases between its old and new size
 * (~310 ms) while the new contents fade in; skipped under prefers-reduced-motion.
 */
const CAL_MS = 310;
// One ease-in-out curve for both directions (#86): the drawer starts slowly, speeds up, and settles, opening or closing.
export const CAL_EASE = 'cubic-bezier(.45, 0, .2, 1)';
const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
/** Closing: the calendar panel is hidden at once, so a copy of it fades and lifts away while the header shrinks. */
function fadeGhost(head, panel) {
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
    const a = ghost.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-10px)' }], { duration: CAL_MS, easing: CAL_EASE });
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
/** Leaving Today closes the calendar and its watchers. */
export function resetCalendar() { stopWatch?.(); stopWatch = null; }

/** One-time hint for people upgrading from a version with a Settings tab. */
function settingsTip() {
  if (tipsSeen().settingsMoved || !getState().settings.onboarded) return null;
  return h('div.coach-tip', { role: 'note' },
    h('span', '⚙️ ', h('b', 'Settings moved here.'), ' Tap your picture for settings.'),
    h('button.link-btn', { type: 'button', onclick: () => markTipSeen() }, 'Got it'));
}

const attachLi = (li, build) => { attachMenu(li, build, li.querySelector('button')); return li; };

/** One-time hint about item menus, the first time Today shows items. */
function menuHint(hasItems) {
  if (!hasItems || tipsSeen().itemMenu || !getState().settings.onboarded) return;
  setTimeout(() => {
    // Never replace a toast that is showing (it may carry an Undo); try again on a later render.
    if (document.querySelector('#toasts .toast') || isSheetOpen() || tipsSeen().itemMenu) return;
    try { localStorage.setItem(TIPS_KEY, JSON.stringify({ ...tipsSeen(), itemMenu: true })); } catch { return; }
    toast('Tip: press and hold any item for more options.', { duration: 6000, force: true });
  }, 600);
}

export function renderToday() {
  const st = getState();
  const k = ctx.ui.date;
  const today = todayKey();
  const isToday = k === today;
  const fmt = st.settings.timeFormat;
  const root = h('div.view.view-today');

  // ---- Header (v1.14: fixed; week strip pinned under the title row) ----
  const ws = startOfWeek(k, st.settings.weekStart);
  const strip = h('div.week-strip.no-swipe', { role: 'group', 'aria-label': 'Week' });
  const longNames = weekdayLabels('long');
  for (let i = 0; i < 7; i++) {
    const d = addDays(ws, i);
    const p = dayProgress(st, d);
    strip.append(h(`button.ws-day${d === k ? '.selected' : ''}${d === today ? '.is-today' : ''}`, {
      type: 'button', 'aria-current': d === k ? 'date' : null,
      'aria-label': `${longNames[fromKey(d).getDay()]} ${fmtDateShort(d)}${p.total ? `, ${p.done} of ${p.total} done` : ''}`,
      onclick: () => ctx.setDate(d),
    },
    h('span.ws-letter', weekdayNarrow(d)),
    h('span.ws-num', String(fromKey(d).getDate())),
    h('span.ws-bar', { style: { '--p': p.total ? p.pct : 0 }, 'data-empty': p.total ? null : '' })));
  }

  // ---- Pull-down month calendar (v1.18): the strip opens into the full month; scrolling or tapping a day closes it ----
  const calPanel = h('div.cal-panel', { id: 'cal-panel' });
  const grab = h('button.cal-grab', { type: 'button', 'aria-controls': 'cal-panel', onclick: () => setCal(!ctx.ui.calOpen) }, h('span.cal-grab-bar'));
  const fillCal = () => {
    const m = ctx.ui.calMonth || monthStart(k);
    const shift = (n) => { ctx.ui.calMonth = addMonths(m, n); fillCal(); };
    calPanel.replaceChildren(
      monthNav(m, { onMonth: shift, onToday: () => { ctx.ui.calMonth = monthStart(today); closeAndGo(today); } }),
      // A tapped day closes the calendar; the strip then shows that day's week with the day selected.
      monthGrid(st, m, { selected: k, onPick: (d) => closeAndGo(d), onMonth: shift }));
  };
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
    if (open) { ctx.ui.calMonth = monthStart(k); fillCal(); }
    if (!open) fadeGhost(head, calPanel);
    applyCal();
    animateHead(head, from);
  };
  // Closing that re-renders the page (a picked day, the Today chips): the new header animates from the old height.
  const closeAndGo = (d) => { ctx.ui.calAnimFrom = head.offsetHeight; ctx.ui.calOpen = false; ctx.setDate(d); };
  // Pull down on the strip (or its handle) to open; pull up on the calendar to close.
  const pull = (el, onPull) => {
    let y0 = null, x0 = 0;
    el.addEventListener('touchstart', (e) => { if (e.touches.length === 1) { y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; } else y0 = null; }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (y0 === null) return;
      const t = e.touches[0], dy = t.clientY - y0, dx = t.clientX - x0;
      if (Math.abs(dy) > 24 && Math.abs(dy) > Math.abs(dx) * 1.2) { const down = dy > 0; y0 = null; onPull(down); }
    }, { passive: true });
  };
  pull(strip, (down) => { if (down) setCal(true); });
  pull(grab, (down) => { if (down) setCal(true); });
  pull(calPanel, (down) => { if (!down) setCal(false); });
  const head = appHeader({
    cls: 'today-head', onAvatar: () => markTipSeen(),
    // With the "Today" chip showing, narrow screens get a short date (swapped in CSS).
    title: [h('span.title-long', fmtDateLong(k)), !isToday ? h('span.title-short', fmtDate(k, { weekday: 'short', month: 'short', day: 'numeric' })) : null],
    actions: [
      !isToday ? h('button.chip-btn', { type: 'button', onclick: () => closeAndGo(today) }, 'Today') : null,
      iconBtn('chevronLeft', 'Previous day', () => ctx.setDate(addDays(k, -1))),
      iconBtn('chevronRight', 'Next day', () => ctx.setDate(addDays(k, 1))),
    ],
    below: [strip, calPanel, grab],
  });
  root.append(head);
  if (ctx.ui.calOpen) fillCal();
  applyCal();
  if (ctx.ui.calAnimFrom) { const from = ctx.ui.calAnimFrom; ctx.ui.calAnimFrom = 0; requestAnimationFrame(() => animateHead(head, from)); }
  // Households (stage 4a): `Mine | Household`, only while the account is in a household. The Household tab is its own page.
  // The weather sits above the tabs and shows on both (#171.12).
  root.append(weatherSlot(k));
  const sw = tabSwitch();
  if (sw) root.append(h('div.hh-switch-wrap', sw));
  if (currentTab() === 'household') {
    root.append(householdView(k));
    return root;
  }
  const tip = settingsTip();
  if (tip) root.append(tip);

  // ---- Overdue (rollover) ----
  if (isToday) {
    const overdue = overdueTasks(st, today);
    if (overdue.length) {
      const list = h('ul.tasks.compact');
      for (const t of overdue) {
        const row = attachRowSwipe(typeBar(taskRow(t, t.date, { showDate: true }), 'Task'), 'task', t.id, t.date);
        row.querySelector('.check').before(h('button.btn.small.secondary.move-btn', { type: 'button', onclick: () => moveToToday([t.id]), 'aria-label': `Move “${t.title}” to today` }, icon('arrowRight', { size: 16 }), h('span.hide-xs', 'Today')));
        list.append(row);
      }
      root.append(h('section.card.overdue-card', { 'aria-label': 'Missed earlier' },
        sectionHead(`Missed earlier · ${overdue.length}`,
          overdue.length > 1 ? h('button.link-btn', { type: 'button', onclick: () => moveToToday(overdue.map((t) => t.id)) }, 'Move all to today') : null, 'alert'),
        list));
    }
  }

  // ---- Habits due ----
  // Weekly (X per week) habits show all week: "2 left this week", then "Done for this week ✓",
  // sitting after the others once met. They never count toward the day's ring.
  const weekMet = (hb) => isWeekly(hb) && weekStatus(st, hb, habitWeekStart(st, k), today).met && !habitDone(st, hb, k);
  const dueHabits = activeHabits(st)
    .filter((hb) => habitStart(st, hb) <= k || k >= hb.createdAt)
    .filter((hb) => !isNoGoal(hb) && (isWeekly(hb) || isDueOn(st, hb, k)));
  // No-goal habits (#47) sit together at the bottom, every day.
  const noGoalHabits = activeHabits(st).filter((hb) => isNoGoal(hb) && (habitStart(st, hb) <= k || k >= hb.createdAt));
  // "Mark as missed" hides an item from the lists and files it under "Missed and completed" (it still counts as not done);
  // so does completing one (#72): it leaves the Schedule and comes back if un-completed.
  const habits = dueHabits.filter((hb) => !isHabitMissed(st, hb, k) && !habitDone(st, hb, k));
  const doneHabits = dueHabits.filter((hb) => habitDone(st, hb, k));
  const missedHabits = dueHabits.filter((hb) => isHabitMissed(st, hb, k));

  // ---- Tasks and habits: the Schedule (timed) and the Anytime list ----
  // Family items (households stage 3): assigned to me → in the lists below (Family tag). The rest are in the Household tab (stage 4a).
  const fam = dayEntries(k, getExternal()?.aid || null); // another person's Today (owners): the household items assigned to them, as they see them (#169)
  const famTime = (e) => (e.kind === 'task' ? e.item.time : e.item.goal?.type === 'none' ? null : e.item.target);
  const famTimed = fam.mine.filter((e) => famTime(e));
  const famAnytime = fam.mine.filter((e) => !famTime(e));
  // "Anyone can do" (#171.2, #172 items 4, 5): Family items I can check off that aren't in my own list: helper items (`also`) and other
  // people's turns of a Take turns item I'm in (a tick shows "Done by …" / "done by", and they drop off the next day). Owners use the
  // Household tab for the rest.
  const famOpen = fam.group.filter((e) => e.canDo);
  const famLi = (e, timed) => {
    const li = typeBar(familyRow(e, { timed }), isFamily(e) ? 'Family' : e.kind === 'habit' ? 'Habit' : 'Task');
    if (timed) li.querySelector('.type-bar').after(e.kind === 'habit' ? h('span.task-time', h('small', 'by'), h('span', fmtTime(famTime(e), fmt))) : h('span.task-time', h('span', fmtTime(famTime(e), fmt))));
    return li;
  };
  const dayTasks = tasksOn(st, k);
  const missedTasks = dayTasks.filter((t) => isTaskMissed(t, k));
  const doneTasks = dayTasks.filter((t) => isTaskDone(t, k));
  const { timed, anytime } = splitTasks(dayTasks.filter((t) => !isTaskMissed(t, k) && !isTaskDone(t, k)));
  if (!dayTasks.length && !dueHabits.length && !noGoalHabits.length && !fam.mine.length && !famOpen.length) {
    root.append(h('section.card', emptyState(isToday ? '🌤️' : '🗓️', 'Nothing scheduled',
      'Tap + and type something like “Gym 6pm” or “Call mom tomorrow 14:30”.',
      h('button.btn.primary', { type: 'button', onclick: () => openQuickAdd() }, icon('plus', { size: 18 }), 'Add a task'))));
  }
  // Missed and completed (#72): what was marked missed or completed that day, above the Schedule; hidden when empty.
  const mc = missedCompletedSection(st, k, today, { doneTasks, doneHabits, missedTasks, missedHabits });
  if (mc) root.append(mc);

  // Schedule: timed tasks and habits with a "complete by" time, in time order (tasks before habits at the same time).
  const entries = [
    ...timed.map((t) => ({ kind: 'task', t, min: timeToMin(t.time) })),
    ...habits.filter((hb) => hb.target).sort((a, b) => a.order - b.order).map((hb) => ({ kind: 'habit', hb, min: timeToMin(habitShownTime(hb, habitVal(st, hb, k), isToday ? nowMin() : k < today ? 1440 : null)) })),
    ...famTimed.map((e) => ({ kind: 'family', e, min: timeToMin(famTime(e)) })),
  ].sort((a, b) => a.min - b.min || (a.kind === b.kind ? 0 : a.kind === 'task' ? -1 : 1));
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
      const t = e.t;
      const row = attachRowSwipe(typeBar(taskRow(t, k, { nowMin: now }), 'Task'), 'task', t.id, k);
      row.classList.add('timed');
      row.querySelector('.type-bar').after(h('span.task-time', h('span', fmtTime(t.time, fmt)), t.duration ? h('small', timeRange(t, fmt).split(' – ')[1] || '') : null));
      list.append(row);
    }
    if (!nowPlaced) list.append(nowLine());
    root.append(h('section.section', sectionHead('Schedule', null, 'clock'), list));
  }
  // Anytime: untimed tasks and habits without a target, draggable together (shared `todayOrder`).
  const anyItems = sortAnytime([
    ...anytime.map((t) => ({ kind: 'task', item: t })),
    ...habits.filter((hb) => !hb.target).map((hb) => ({ kind: 'habit', item: hb })),
  ]);
  // Met weekly habits sit last.
  anyItems.sort((a, b) => (a.kind === 'habit' && weekMet(a.item) ? 1 : 0) - (b.kind === 'habit' && weekMet(b.item) ? 1 : 0));
  if (anyItems.length || famAnytime.length) {
    const doneAny = doneTasks.filter((t) => !t.time).length + doneHabits.filter((hb) => !hb.target).length;
    const parts = [];
    if (anyItems.length) {
      const list = h('ul.tasks');
      const drag = anyItems.length > 1;
      for (const x of anyItems) list.append(x.kind === 'task' ? attachRowSwipe(typeBar(taskRow(x.item, k, { draggable: drag }), 'Task'), 'task', x.item.id, k) : habitRow(st, x.item, k, today, { draggable: drag }));
      makeSortable(list, { onReorder: (ids) => reorderToday(ids) });
      parts.push(list);
    }
    // Family items follow the personal ones (not draggable: their order isn't a profile setting).
    if (famAnytime.length) parts.push(h('ul.tasks.family-anytime', famAnytime.map((e) => famLi(e, false))));
    // Finished ones moved up to "Missed and completed": the count still reads done/total.
    root.append(h('section.section', sectionHead('Anytime', h('span.muted.small', `${doneAny}/${doneAny + anyItems.length}`), 'list'), ...parts));
  }

  // No-goal habits (#47), together at the bottom: a plus that fills with the day's count.
  if (noGoalHabits.length) {
    const list = h('ul.tasks.no-goal-list');
    for (const hb of noGoalHabits) list.append(habitRow(st, hb, k, today));
    root.append(h('section.section.no-goal-section', { 'aria-label': 'Habits with no goal' }, sectionHead('No goal', h('span.muted.small', 'tap + to add one'), 'plus'), list));
  }

  if (famOpen.length) {
    const open = [...famOpen.filter((e) => famTime(e)).sort((a, b) => timeToMin(famTime(a)) - timeToMin(famTime(b))), ...famOpen.filter((e) => !famTime(e))];
    const doneN = open.filter((e) => e.done).length;
    root.append(h('section.section.anyone-section', { 'aria-label': 'Anyone can do' }, sectionHead('Anyone can do', h('span.muted.small', `${doneN}/${open.length}`), 'user'),
      h('ul.tasks.family-open', open.map((e) => { const li = famLi(e, false); li.dataset.open = '1'; return li; }))));
  }

  menuHint(habits.length + timed.length + anytime.length > 0);

  // ---- Future tasks (today's view only) ----
  if (isToday) { const fut = futureSection(st, today); if (fut) root.append(fut); }

  // ---- Journal entry (added from +; read-only here) ----
  const jc = journalEntryCard(k);
  if (jc) root.append(jc);

  return root;
}

/** "Future tasks": tasks scheduled after today; the next 14 days listed, the rest behind "More future tasks". Check = done early. */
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

/**
 * "Missed and completed" (#72): everything completed or marked missed on day k, above the Schedule (below "Missed earlier").
 * Completed rows keep their check (un-check sends the item back to the Schedule) and show "Done <time>", late-finished
 * tasks also "· from <short date>" (#73); missed rows are dimmed "Marked missed" (tap for Unmark missed / Mark done).
 */
function missedCompletedSection(st, k, today, { doneTasks, doneHabits, missedTasks, missedHabits }) {
  const n = doneTasks.length + doneHabits.length + missedTasks.length + missedHabits.length;
  if (!n) return null;
  const at = (x) => (x.kind === 'task' ? (isRecurring(x.item) ? x.item.doneAt?.[k] : x.item.completedAt) : x.item.doneAt?.[k]) || 0;
  const done = [...doneTasks.map((t) => ({ kind: 'task', item: t })), ...doneHabits.map((hb) => ({ kind: 'habit', item: hb }))]
    .sort((a, b) => at(a) - at(b) || (a.item.order || 0) - (b.item.order || 0));
  const list = h('ul.tasks.mc-list');
  for (const x of done) {
    list.append(x.kind === 'task'
      ? attachRowSwipe(typeBar(taskRow(x.item, k, { doneLabel: true }), 'Task'), 'task', x.item.id, k)
      : habitRow(st, x.item, k, today, { doneLabel: true }));
  }
  const fmt = st.settings.timeFormat;
  for (const hb of missedHabits) {
    const btn = h('button.missed-item', { type: 'button', style: { '--c': hb.color }, onclick: () => { const m = habitMenu(hb.id, k); if (m) showMenu(m.title, m.items, { mode: 'touch' }); } },
      h('span.emoji-bubble.small', { 'aria-hidden': 'true' }, habitIcon(hb)), h('span.missed-name', hb.name), h('span.muted.small', 'Marked missed'));
    const li = h('li.missed-row', { dataset: { id: hb.id, kind: 'habit' } }, btn);
    attachMenu(li, () => habitMenu(hb.id, k), btn);
    list.append(li);
  }
  for (const t of missedTasks) {
    const btn = h('button.missed-item', { type: 'button', onclick: () => openTaskView(t.id, k) },
      h('span.missed-dash', { 'aria-hidden': 'true' }, '–'), h('span.missed-name', t.title), h('span.muted.small', 'Marked missed' + (t.time ? ' · ' + fmtTime(t.time, fmt) : '')));
    const li = h('li.missed-row', { dataset: { id: t.id, kind: 'task' } }, btn);
    attachMenu(li, () => taskMenu(t.id, k), btn);
    list.append(li);
  }
  // Collapsed by default; ctx.ui.mcOpen is reset whenever you leave (tab/screen change, a sheet opening, app to background, reload).
  const open = !!ctx.ui.mcOpen;
  list.hidden = !open;
  const chev = h('span.mc-chev', { 'aria-hidden': 'true' }, icon('chevronDown', { size: 16 }));
  const toggle = h('button.mc-toggle', { type: 'button', id: 'mc-toggle', 'aria-expanded': String(open), 'aria-controls': 'mc-list', onclick: () => {
    ctx.ui.mcOpen = list.hidden; // what the screen shows now decides (a sheet may have collapsed it)
    list.hidden = !ctx.ui.mcOpen;
    toggle.setAttribute('aria-expanded', String(ctx.ui.mcOpen));
  } }, sectionHead('Missed and completed', h('span.muted.small', String(n), ' ', chev), 'check'));
  list.id = 'mc-list';
  return h('section.section.missed-section', { 'aria-label': 'Missed and completed' }, toggle, list);
}

/** The day's journal entry, read-only. Tap opens it for editing (like tapping a task opens it); long-press: Edit / Delete. */
function journalEntryCard(k) {
  const entry = getState().journal[k];
  if (!entry) return null;
  const btn = h('button.journal-open', { type: 'button', onclick: () => openJournalForm(k), 'aria-label': 'Journal entry. Open to edit' }, ...entryBody(entry));
  const card = h('section.card.journal-entry', { 'aria-label': 'Journal' }, h('p.journal-label', icon('book', { size: 14 }), 'Journal'), btn);
  attachMenu(card, () => journalMenu(k), btn);
  return card;
}
