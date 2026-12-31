import { appHeader } from '../header.js';
import { h, iconBtn, confirmDialog, onSwipe } from '../ui.js';
import { icon } from '../icons.js';
import { getState } from '../store.js';
import { ctx } from '../ctx.js';
import { streaks, bestStreak, habitScore, totalCompletions, yearStart, daysThisYear, scheduleLabel, habitAt, habitVal, habitTarget, isScheduled, habitStart, isNoGoal, habitPaused, pausedTill } from '../logic.js';
import { todayKey, addDays, startOfWeek, fromKey, fmtDateShort, fmtMonthYear, monthStart, addMonths, daysInMonth, weekdayLabels, fmt, fmtTime, weekStartDay } from '../dates.js';
import { linkable } from '../workouts.js';
import { habitIcon } from '../habitIcon.js';
import { externalOpen } from '../extGuard.js';
import { setArchived, deleteHabit, toggleHabitDay, linkHabitToWorkouts } from '../actions.js';
import { looksLikeBibleReading, finishedOn } from '../bibleLogic.js';
import { openNewPlan } from '../biblePlan.js';
import { onCounterHold, openCounterPad } from '../counterPad.js';
import { openHabitForm } from '../forms.js';

/** Back from a habit: Stats. */
const backToStats = () => ctx.go('stats');
const pct = (r) => (r === null ? '—' : Math.round(r * 100) + '%');

export function renderHabitDetail(id) {
  const st = getState();
  const hb = st.habits.find((x) => x.id === id);
  const root = h('div.view.view-detail');
  if (!hb) {
    root.append(h('div.card', h('p', 'This habit no longer exists.'), h('a.btn.secondary', { href: '#stats' }, 'Back to Stats')));
    return root;
  }
  const today = todayKey();
  const s = streaks(st, hb, today);
  const v = habitVal(st, hb, today);
  const target = habitTarget(hb);
  const dayNames = weekdayLabels('short');

  root.append(appHeader({
    cls: 'detail', back: { label: 'Back to Stats', onclick: backToStats },
    title: [h('span.title-emoji', { 'aria-hidden': 'true' }, habitIcon(hb)), ' ', hb.name],
    actions: [iconBtn('edit', 'Edit habit', () => openHabitForm(hb))],
  }));
  root.append(h('p.detail-sub', { style: { '--c': hb.color } }, scheduleLabel(hb, dayNames) + (hb.archived ? ' · Archived' : ''),
    (() => { const c = hb.category && st.categories.find((x) => x.id === hb.category); return c ? h('span.cat-tag.habit-cat', ' · ', h('span.dot', { style: { background: c.color } }), c.name) : null; })())); // #151

  const none = isNoGoal(hb); // no goal (#47): per-day counts only, no streak or rates
  // 2.1.0 (#172 item 12): the month calendar leads (tap a day to complete); no "tap to toggle today" control.
  root.append(monthCalendar(hb));
  // Today's status (text only; the calendar and Today's list do the checking).
  const status = none ? `${v} ${v === 1 ? 'time' : 'times'} today` : v >= target ? 'Done for today' : habitPaused(hb, today) ? `Paused through ${fmtDateShort(pausedTill(hb, today))}` : habitStart(st, hb) > today ? 'Starts tomorrow' : hb.goal.type === 'count' ? `${v} of ${target}${hb.goal.unit ? ' ' + hb.goal.unit : ''} today` : 'Not done yet today';
  root.append(h('section.card.detail-hero', { style: { '--c': hb.color } },
    h('div',
      h('p.progress-big', status),
      hb.target && !none ? h('p.progress-break', h('span', icon('clock', { size: 13 }), 'Complete by ' + fmtTime(hb.target, st.settings.timeFormat))) : null)));

  const unit = s.unit === 'week' ? 'weeks' : 'days', b = bestStreak(s);
  const rateCard = (emoji, n, label) => { const x = habitScore(st, hb, n, today); return statCard(emoji, pct(x.rate), x.weeks.counted && !x.days ? weeksLabel(x.weeks, label) : label); };
  const bestCard = () => statCard('🏆', String(b.best), `Best this year (${b.unit}s)${b.before ? `. Before: ${b.before.best} ${b.before.unit}s` : ''}`);
  if (none) {
    const sum = (n) => { let t = 0; for (let i = 0; i < n; i++) t += habitVal(st, hb, addDays(today, -i)); return t; };
    const yr = Object.entries(st.logs[hb.id] || {}).filter(([k, n]) => k >= yearStart(today) && k <= today && n > 0);
    root.append(h('section.stat-grid',
      statCard('📅', String(sum(7)), 'Last 7 days'),
      statCard('🗓️', String(sum(30)), 'Last 30 days'),
      statCard('➕', String(yr.reduce((a, [, n]) => a + n, 0)), 'Logged this year'),
      statCard('📈', String(yr.length), 'Days this year'),
      b.best > 1 ? bestCard() : null));
    root.append(noGoalHistory(hb));
  } else root.append(h('section.stat-grid',
    statCard('🔥', String(s.current), `Current streak (${unit})`),
    bestCard(),
    rateCard('📅', 30, 'Last 30 days'),
    rateCard('📈', daysThisYear(today), 'This year'),
    statCard('✅', String(totalCompletions(st, hb, yearStart(today))), 'Done this year')));

  root.append(heatmap(hb));
  if (linkable(hb)) root.append(workoutLink(st, hb));

  root.append(h('section.detail-actions',
    // A Bible-looking habit (or one that had a plan) without a plan can get one (#91); a finished plan offers a new one (#101).
    !hb.archived && (!hb.bible ? looksLikeBibleReading(hb.name) || hb.bibleHistory?.length : finishedOn(getState().bible[hb.id] || {}, hb.bible.plan))
      ? h('button.btn.secondary', { type: 'button', id: 'bible-add-plan', onclick: () => openNewPlan(hb.id) }, icon('book', { size: 18 }), hb.bible ? 'Start a new reading plan' : 'Add a reading plan') : null,
    h('button.btn.secondary', { type: 'button', onclick: () => setArchived(hb.id, !hb.archived) }, icon('archive', { size: 18 }), hb.archived ? 'Restore habit' : 'Archive habit'),
    h('button.btn.danger-ghost', {
      type: 'button',
      onclick: async () => {
        if (await confirmDialog('Delete habit?', `“${hb.name}” and all of its history will be removed.`, { ok: 'Delete', danger: true })) {
          backToStats();
          deleteHabit(hb.id);
        }
      },
    }, icon('trash', { size: 18 }), 'Delete')));
  return root;
}

/** Review issue 1: logging a workout checks this habit off for that day. */
function workoutLink(st, hb) {
  const on = (st.settings.workoutHabit || []).some((l) => l.habitId === hb.id);
  return h('section.card.wo-link-card',
    h('div.set-row',
      h('div.set-text', h('span.set-label', 'Linked to workouts'), h('span.set-desc', on ? 'Logging a workout checks this off for that day.' : 'Turn on to check this off whenever you log a workout.')),
      h('button.switch', { id: 'wo-link', type: 'button', role: 'switch', 'aria-checked': String(on), 'aria-label': 'Linked to workouts', onclick: () => linkHabitToWorkouts(hb.id, !on) }, h('span.knob'))));
}

/** "Last 30 days · 3 of 4 weeks" for weekly habits (the current week counts once its target is met). */
const weeksLabel = (r, label) => `${label} · ${r.hit} of ${r.counted} week${r.counted === 1 ? '' : 's'}`;

function statCard(emoji, value, label) {
  return h('div.stat-card', h('span.stat-emoji', { 'aria-hidden': 'true' }, emoji), h('span.stat-value', value), h('span.stat-label', label));
}

function heatmap(hb) {
  const st = getState();
  const today = todayKey();
  const ws = weekStartDay();
  // Review issue 15: the whole grid fits the screen, so a phone shows the last 6 months and wider screens a year.
  const weeks = innerWidth < 700 ? 26 : 53;
  const start = startOfWeek(addDays(today, -(weeks - 1) * 7), ws);
  const none = isNoGoal(hb);
  const most = none ? Math.max(1, ...Object.values(st.logs[hb.id] || {})) : 0;
  const hs = habitStart(st, hb);
  const grid = h('div.heatmap', { 'aria-hidden': 'true', style: { '--c': hb.color, '--w': weeks } });
  const months = h('div.heatmap-months', { 'aria-hidden': 'true', style: { '--w': weeks } });
  let weekIdx = 0, lastMonth = fromKey(start).getMonth(), total = 0;
  for (let w = start; w <= today; w = addDays(w, 7), weekIdx++) {
    const m = fromKey(w).getMonth();
    // A month that starts in the first two columns would crowd the next label, so only whole months are named.
    if (m !== lastMonth && weekIdx > 0) {
      months.append(h('span', { style: { gridColumn: String(weekIdx + 1) } }, fmt(w, { month: 'short' })));
      lastMonth = m;
    }
    for (let i = 0; i < 7; i++) {
      const k = addDays(w, i);
      if (k > today) { grid.append(h('span.hm.future')); continue; }
      const v = habitVal(st, hb, k), target = most || habitTarget(habitAt(hb, k)), rest = habitPaused(hb, k) && v < target;
      if (none ? v > 0 : v >= target) total++;
      const level = v <= 0 ? 0 : v >= target ? 4 : Math.max(1, Math.min(3, Math.ceil((v / target) * 3)));
      const off = !none && !isScheduled(hb, k);
      grid.append(h(`span.hm.l${level}${rest ? '.paused' : ''}${off ? '.off' : ''}${k < hs && v <= 0 ? '.pre' : ''}`, { title: none ? `${fmtDateShort(k)}: ${v || 'none'}` : `${fmtDateShort(k)}: ${v >= target ? 'done' : v ? `${v}/${target}` : rest ? 'paused' : off ? 'not scheduled' : 'not done'}` }));
    }
  }
  const dl = weekdayLabels('short');
  const labels = h('div.heatmap-days', { 'aria-hidden': 'true' }, Array.from({ length: 7 }, (_, i) => h('span', i % 2 ? dl[(ws + i) % 7] : '')));
  const span = weeks > 26 ? 'Past year' : 'Past 6 months';
  const count = none ? `${total} ${total === 1 ? 'day' : 'days'} logged` : `${total} ${total === 1 ? 'completion' : 'completions'}`;
  return h('section.card.heatmap-card',
    h('div.section-head', h('h2.section-title', span), h('span.muted.small', count)),
    h('p.sr-only', `Heatmap of the ${span.toLowerCase()}: ${count}.`),
    h('div.heatmap-wrap', labels, h('div.heatmap-inner', months, grid)),
    h('div.heatmap-legend', { 'aria-hidden': 'true' }, 'Less', [0, 1, 2, 3, 4].map((l) => h(`span.hm.l${l}`, { style: { '--c': hb.color } })), 'More'));
}

export function monthCalendar(hb) {
  const st = getState();
  const today = todayKey();
  if (!ctx.ui.detailMonth || ctx.ui.detailHabit !== hb.id) { ctx.ui.detailMonth = monthStart(today); ctx.ui.detailHabit = hb.id; }
  const m = ctx.ui.detailMonth;
  const ws = weekStartDay();
  const [y, mo] = m.split('-').map(Number);
  const dim = daysInMonth(y, mo - 1);
  const first = startOfWeek(m, ws);
  const none = isNoGoal(hb);
  const hs = habitStart(st, hb);
  const names = weekdayLabels('narrow');
  const grid = h('div.mini-cal', { role: 'grid', 'aria-label': fmtMonthYear(m) });
  for (let i = 0; i < 7; i++) grid.append(h('span.mc-head', { 'aria-hidden': 'true' }, names[(ws + i) % 7]));
  const end = addDays(m, dim - 1);
  const last = addDays(startOfWeek(end, ws), 6);
  for (let k = first; k <= last; k = addDays(k, 1)) {
    if (k.slice(0, 7) !== m.slice(0, 7)) { grid.append(h('span.mc-day.outside', { 'aria-hidden': 'true' })); continue; }
    const v = habitVal(st, hb, k);
    if (k < hs && v <= 0 && k !== today) { grid.append(h('span.mc-day.pre', { 'aria-label': `${fmtDateShort(k)}: before this habit started` }, String(Number(k.slice(8))))); continue; }
    const target = habitTarget(habitAt(hb, k)), counts = !none && target > 1; // a tap asks how many: it can't know that the whole goal was met
    const done = none ? v > 0 : v >= target;
    const off = !none && !isScheduled(hb, k), rest = !done && habitPaused(hb, k);
    const cell = h(`button.mc-day${rest ? '.paused' : ''}${done ? '.done' : ''}${v && !done ? '.partial' : ''}${off ? '.off' : ''}${k === today ? '.today' : ''}${externalOpen() && k <= today ? '.view' : ''}`, {
      type: 'button', disabled: k > today || externalOpen(), style: { '--c': hb.color },
      'aria-pressed': String(done), 'aria-label': none ? `${fmtDateShort(k)}: ${v ? v + ' logged' : 'none logged'}. Tap to add one.` : counts && !externalOpen() ? `${fmtDateShort(k)}: ${rest ? 'paused, ' : ''}${v} of ${target}. Tap to change it.` : `${fmtDateShort(k)}: ${done ? 'done' : rest ? 'paused while away' : 'not done'}`,
      onclick: () => (counts ? openCounterPad(hb.id, k, cell, { all: true }) : toggleHabitDay(hb.id, k)),
    }, String(Number(k.slice(8))), none && v > 1 ? h('span.over-badge.tiny', String(v)) : null);
    if (none && k <= today) onCounterHold(cell, hb.id, k);
    grid.append(cell);
  }
  const setM = (n) => { ctx.ui.detailMonth = addMonths(m, n); ctx.rerender(); };
  const card = h('section.card',
    h('div.section-head',
      h('h2.section-title', fmtMonthYear(m)),
      h('div.head-actions', iconBtn('chevronLeft', 'Previous month', () => setM(-1)), iconBtn('chevronRight', 'Next month', () => setM(1)))),
    grid,
    hb.paused?.some((r) => r.from <= end && r.to > m) ? h('p.field-hint.mc-key', h('span.mc-day.paused', { 'aria-hidden': 'true' }), 'Paused while away. It doesn’t count against you.') : null,
    externalOpen() ? null : h('p.field-hint', none ? 'Tap a day to add one; press and hold for − and +.' : habitTarget(hb) > 1 ? 'Tap a day to set how many.' : 'Tap a day to mark it done or not done.'));
  onSwipe(card, { left: () => setM(1), right: () => setM(-1) });
  return card;
}

/** A no-goal habit's history: the most recent days it was logged, with the count for each. */
function noGoalHistory(hb) {
  const st = getState();
  const days = Object.entries(st.logs[hb.id] || {}).filter(([, n]) => n > 0).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 30);
  return h('section.card.no-goal-history', { 'aria-label': 'History' },
    h('div.section-head', h('h2.section-title', 'History'), h('span.muted.small', days.length ? 'Last days logged' : '')),
    days.length
      ? h('ul.hist-list', days.map(([k, n]) => h('li.hist-row', { dataset: { date: k } }, h('span', fmtDateShort(k)), h('b', String(n)))))
      : h('p.hint-line', 'Nothing logged yet. Tap + on Today to add one.'));
}
