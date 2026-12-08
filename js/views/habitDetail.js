import { appHeader } from '../header.js';
import { h, iconBtn, confirmDialog, onSwipe } from '../ui.js';
import { icon } from '../icons.js';
import { getState } from '../store.js';
import { ctx } from '../ctx.js';
import { streaks, completionRate, totalCompletions, scheduleLabel, habitVal, habitTarget, isScheduled, habitStart, isWeekly, weeklyRate, isNoGoal } from '../logic.js';
import { todayKey, addDays, startOfWeek, fromKey, fmtDateShort, fmtMonthYear, monthStart, addMonths, daysInMonth, weekdayLabels, fmt, fmtTime } from '../dates.js';
import { habitControl } from './widgets.js';
import { attachMenu, habitMenu } from '../itemMenu.js';
import { habitIcon } from '../habitIcon.js';
import { setArchived, deleteHabit, toggleHabitDay } from '../actions.js';
import { looksLikeBibleReading, finishedOn } from '../bibleLogic.js';
import { openNewPlan } from '../biblePlan.js';
import { onCounterHold } from '../counterPad.js';
import { openHabitForm } from '../forms.js';

const pct = (r) => (r === null ? '—' : Math.round(r * 100) + '%');

export function renderHabitDetail(id) {
  const st = getState();
  const hb = st.habits.find((x) => x.id === id);
  const root = h('div.view.view-detail');
  if (!hb) {
    root.append(h('div.card', h('p', 'This habit no longer exists.'), h('a.btn.secondary', { href: '#habits' }, 'Back to habits')));
    return root;
  }
  const today = todayKey();
  const s = streaks(st, hb, today);
  const v = habitVal(st, hb, today);
  const target = habitTarget(hb);
  const dayNames = weekdayLabels('short');

  root.append(appHeader({
    cls: 'detail', back: { label: 'Back to habits', onclick: () => ctx.go('habits') },
    title: [h('span.title-emoji', { 'aria-hidden': 'true' }, habitIcon(hb)), ' ', hb.name],
    actions: [iconBtn('edit', 'Edit habit', () => openHabitForm(hb))],
  }));
  root.append(h('p.detail-sub', { style: { '--c': hb.color } }, scheduleLabel(hb, dayNames) + (hb.archived ? ' · Archived' : ''),
    (() => { const c = hb.category && st.categories.find((x) => x.id === hb.category); return c ? h('span.cat-tag.habit-cat', ' · ', h('span.dot', { style: { background: c.color } }), c.name) : null; })())); // #151

  const none = isNoGoal(hb); // no goal (#47): per-day counts only, no streak or rates
  // Hero: today's control
  const status = none ? `${v} ${v === 1 ? 'time' : 'times'} today` : v >= target ? 'Done for today' : hb.goal.type === 'count' ? `${v} of ${target}${hb.goal.unit ? ' ' + hb.goal.unit : ''} today` : 'Not done yet today';
  const hero = h('section.card.detail-hero', { style: { '--c': hb.color } },
    habitControl(hb, today, { big: true }),
    h('div',
      h('p.progress-big', status),
      h('p.progress-sub', hb.goal.type === 'count' || none ? 'Tap to add one · hold for more options' : 'Tap to toggle today'),
      hb.target && !none ? h('p.progress-break', h('span', icon('clock', { size: 13 }), 'Complete by ' + fmtTime(hb.target, st.settings.timeFormat))) : null));
  attachMenu(hero, () => habitMenu(hb.id, today), hero.querySelector('button'));
  root.append(hero);

  const unit = s.unit === 'week' ? 'weeks' : 'days';
  if (none) {
    const sum = (n) => { let t = 0; for (let i = 0; i < n; i++) t += habitVal(st, hb, addDays(today, -i)); return t; };
    const all = Object.values(st.logs[hb.id] || {}).reduce((a, b) => a + b, 0);
    root.append(h('section.stat-grid',
      statCard('📅', String(sum(7)), 'Last 7 days'),
      statCard('🗓️', String(sum(30)), 'Last 30 days'),
      statCard('➕', String(all), 'Total logged'),
      statCard('📈', String(Object.keys(st.logs[hb.id] || {}).length), 'Days logged')));
    root.append(noGoalHistory(hb));
  } else root.append(h('section.stat-grid',
    statCard('🔥', String(s.current), `Current streak (${unit})`),
    statCard('🏆', String(s.best), `Best streak (${unit})`),
    statCard('📅', pct(completionRate(st, hb, 30, today)), isWeekly(hb) ? weeksLabel(weeklyRate(st, hb, 30, today), 'Last 30 days') : 'Last 30 days'),
    statCard('📈', pct(completionRate(st, hb, null, today)), isWeekly(hb) ? weeksLabel(weeklyRate(st, hb, null, today), 'All time') : 'All time'),
    statCard('✅', String(totalCompletions(st, hb)), 'Total completions')));

  root.append(heatmap(hb));
  root.append(monthCalendar(hb));

  root.append(h('section.detail-actions',
    // A Bible-looking habit (or one that had a plan) without a plan can get one (#91); a finished plan offers a new one (#101).
    !hb.archived && (!hb.bible ? looksLikeBibleReading(hb.name) || hb.bibleHistory?.length : finishedOn(getState().bible[hb.id] || {}, hb.bible.plan))
      ? h('button.btn.secondary', { type: 'button', id: 'bible-add-plan', onclick: () => openNewPlan(hb.id) }, icon('book', { size: 18 }), hb.bible ? 'Start a new reading plan' : 'Add a reading plan') : null,
    h('button.btn.secondary', { type: 'button', onclick: () => setArchived(hb.id, !hb.archived) }, icon('archive', { size: 18 }), hb.archived ? 'Restore habit' : 'Archive habit'),
    h('button.btn.danger-ghost', {
      type: 'button',
      onclick: async () => {
        if (await confirmDialog('Delete habit?', `“${hb.name}” and all of its history will be removed.`, { ok: 'Delete', danger: true })) {
          ctx.go('habits');
          deleteHabit(hb.id);
        }
      },
    }, icon('trash', { size: 18 }), 'Delete')));
  return root;
}

/** "Last 30 days · 3 of 4 weeks" for weekly habits (the current week counts once its target is met). */
const weeksLabel = (r, label) => `${label} · ${r.hit} of ${r.counted} week${r.counted === 1 ? '' : 's'}`;

function statCard(emoji, value, label) {
  return h('div.stat-card', h('span.stat-emoji', { 'aria-hidden': 'true' }, emoji), h('span.stat-value', value), h('span.stat-label', label));
}

function heatmap(hb) {
  const st = getState();
  const today = todayKey();
  const ws = st.settings.weekStart;
  const start = startOfWeek(addDays(today, -52 * 7), ws);
  const none = isNoGoal(hb);
  const target = none ? Math.max(1, ...Object.values(st.logs[hb.id] || {})) : habitTarget(hb);
  const hs = habitStart(st, hb);
  const grid = h('div.heatmap', { 'aria-hidden': 'true', style: { '--c': hb.color } });
  const months = h('div.heatmap-months', { 'aria-hidden': 'true' });
  let weekIdx = 0, lastMonth = null;
  for (let w = start; w <= today; w = addDays(w, 7), weekIdx++) {
    const m = fromKey(w).getMonth();
    if (m !== lastMonth) {
      months.append(h('span', { style: { gridColumn: String(weekIdx + 1) } }, fmt(w, { month: 'short' })));
      lastMonth = m;
    }
    for (let i = 0; i < 7; i++) {
      const k = addDays(w, i);
      if (k > today) { grid.append(h('span.hm.future')); continue; }
      const v = habitVal(st, hb, k);
      const level = v <= 0 ? 0 : v >= target ? 4 : Math.max(1, Math.min(3, Math.ceil((v / target) * 3)));
      const off = hb.schedule.type === 'days' && !isScheduled(hb, k);
      grid.append(h(`span.hm.l${level}${off ? '.off' : ''}${k < hs ? '.pre' : ''}`, { title: none ? `${fmtDateShort(k)}: ${v || 'none'}` : `${fmtDateShort(k)}: ${v >= target ? 'done' : v ? `${v}/${target}` : off ? 'not scheduled' : 'not done'}` }));
    }
  }
  const dl = weekdayLabels('short');
  const labels = h('div.heatmap-days', { 'aria-hidden': 'true' }, Array.from({ length: 7 }, (_, i) => h('span', i % 2 ? dl[(ws + i) % 7] : '')));
  const scroller = h('div.heatmap-scroll.no-swipe', h('div.heatmap-inner', months, grid));
  const total = none ? Object.values(st.logs[hb.id] || {}).filter((x) => x > 0).length : Object.values(st.logs[hb.id] || {}).filter((x) => x >= target).length;
  requestAnimationFrame(() => { scroller.scrollLeft = scroller.scrollWidth; });
  return h('section.card.heatmap-card',
    h('div.section-head', h('h2.section-title', 'Past year'), h('span.muted.small', none ? `${total} days logged` : `${total} completions`)),
    h('p.sr-only', `Heatmap of the past year: ${total} days completed.`),
    h('div.heatmap-wrap', labels, scroller),
    h('div.heatmap-legend', { 'aria-hidden': 'true' }, 'Less', [0, 1, 2, 3, 4].map((l) => h(`span.hm.l${l}`, { style: { '--c': hb.color } })), 'More'));
}

function monthCalendar(hb) {
  const st = getState();
  const today = todayKey();
  if (!ctx.ui.detailMonth || ctx.ui.detailHabit !== hb.id) { ctx.ui.detailMonth = monthStart(today); ctx.ui.detailHabit = hb.id; }
  const m = ctx.ui.detailMonth;
  const ws = st.settings.weekStart;
  const [y, mo] = m.split('-').map(Number);
  const dim = daysInMonth(y, mo - 1);
  const first = startOfWeek(m, ws);
  const none = isNoGoal(hb);
  const target = habitTarget(hb);
  const names = weekdayLabels('narrow');
  const grid = h('div.mini-cal', { role: 'grid', 'aria-label': fmtMonthYear(m) });
  for (let i = 0; i < 7; i++) grid.append(h('span.mc-head', { 'aria-hidden': 'true' }, names[(ws + i) % 7]));
  const end = addDays(m, dim - 1);
  const last = addDays(startOfWeek(end, ws), 6);
  for (let k = first; k <= last; k = addDays(k, 1)) {
    if (k.slice(0, 7) !== m.slice(0, 7)) { grid.append(h('span.mc-day.outside', { 'aria-hidden': 'true' })); continue; }
    const v = habitVal(st, hb, k);
    const done = none ? v > 0 : v >= target;
    const off = hb.schedule.type === 'days' && !isScheduled(hb, k);
    const cell = h(`button.mc-day${done ? '.done' : ''}${v && !done ? '.partial' : ''}${off ? '.off' : ''}${k === today ? '.today' : ''}`, {
      type: 'button', disabled: k > today, style: { '--c': hb.color },
      'aria-pressed': String(done), 'aria-label': none ? `${fmtDateShort(k)}: ${v ? v + ' logged' : 'none logged'}. Tap to add one.` : `${fmtDateShort(k)}: ${done ? 'done' : 'not done'}`,
      onclick: () => toggleHabitDay(hb.id, k),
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
    h('p.field-hint', none ? 'Tap a day to add one; press and hold for − and +.' : 'Tap a day to mark it done or not done.'));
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
