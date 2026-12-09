import { h, iconBtn, makeSortable, emptyState, sectionHead } from '../ui.js';
import { icon } from '../icons.js';
import { getState } from '../store.js';
import { ctx } from '../ctx.js';
import { activeHabits, streaks, scheduleLabel, habitVal, habitTarget, isNoGoal } from '../logic.js';
import { todayKey, addDays, weekdayLabels, fmtTime, nowMin } from '../dates.js';
import { habitControl, weekDots, streakBadge, reminderWarnBadge } from './widgets.js';
import { canFire } from '../reminders.js';
import { habitWarns, habitShownTime } from '../logic.js';
import { reorderHabits, setArchived, seedExamples } from '../actions.js';
import { openHabitForm } from '../forms.js';
import { attachMenu, habitMenu } from '../itemMenu.js';
import { habitIcon } from '../habitIcon.js';


const withMenu = (hb, li) => { attachMenu(li, () => habitMenu(hb.id), li.querySelector('.habit-open')); return li; };

/** Times logged over the 7 days ending today. */
const weekTotal = (st, hb, today) => { let n = 0; for (let i = 0; i < 7; i++) n += habitVal(st, hb, addDays(today, -i)); return n; };

/**
 * Stats > Habits > "Your habits" (2.1.0, #172 item 13: the Habits tab is gone): everything the tab did. Open a habit (details),
 * today's tick, the long-press menu (archive, delete...), reorder the Anytime ones, add a habit or the examples, the Archived list with Restore.
 */
export function habitsManagePanel() {
  const st = getState();
  const today = todayKey();
  const habits = activeHabits(st);
  const archived = st.habits.filter((x) => x.archived);
  const dayNames = weekdayLabels('short');
  const body = h('section.habits-manage', { id: 'habits-manage', 'aria-label': 'Your habits' },
    h('div.section-head', h('h2.section-title', 'Your habits'),
      h('button.btn.small.secondary', { type: 'button', id: 'habit-new', 'aria-label': 'New habit', onclick: () => openHabitForm(null) }, icon('plus', { size: 16 }), 'New habit')));

  if (!habits.length) {
    body.append(h('section.card', emptyState('🌱', 'No habits yet',
      'Small daily actions add up. Start with one habit you can do in two minutes.',
      h('div.empty-actions',
        h('button.btn.primary', { type: 'button', onclick: () => openHabitForm(null) }, icon('plus', { size: 18 }), 'Create a habit'),
        h('button.btn.secondary', { type: 'button', onclick: () => seedExamples() }, icon('sparkles', { size: 18 }), 'Add examples')))));
  }

  const card = (hb, handle = false) => {
    const s = streaks(st, hb, today);
    const v = habitVal(st, hb, today);
    const target = habitTarget(hb);
    const sub = [scheduleLabel(hb, dayNames)];
    if (hb.target && !isNoGoal(hb)) sub.push(`by ${fmtTime(habitShownTime(hb, v, nowMin()), st.settings.timeFormat)}`);
    if (hb.goal.type === 'count') sub.push(`${target}${hb.goal.unit ? ' ' + hb.goal.unit : ''} a day`);
    const li = h('li.habit-card', { dataset: { id: hb.id }, style: { '--c': hb.color } },
      h('div.habit-card-top',
        h('button.habit-open', { type: 'button', onclick: () => ctx.go('habit/' + hb.id), 'aria-label': `Open ${hb.name}` },
          h('span.emoji-bubble', { 'aria-hidden': 'true' }, habitIcon(hb)),
          h('span.habit-row-text',
            h('span.habit-name', hb.name),
            h('span.habit-sub', habitWarns(st, hb).length > 0 && !canFire() ? reminderWarnBadge() : null, h('span.sub-text', sub.join(' · '))),
            // #151: habits have categories (a colour dot + name, like tasks).
            (() => { const c = hb.category && st.categories.find((x) => x.id === hb.category); return c ? h('span.cat-tag.habit-cat', h('span.dot', { style: { background: c.color } }), c.name) : null; })())),
        h('div.habit-actions', habitControl(hb, today)),
        // Only Anytime habits can be reordered (#123): a drag handle on each, with two or more.
        handle ? h('button.drag-handle', { type: 'button', 'data-fk': 'dh-' + hb.id, 'aria-label': `Reorder ${hb.name} (use arrow keys)` }, icon('grip', { size: 20 })) : null));
    {
      attachMenu(li, () => habitMenu(hb.id, today), li.querySelector('.habit-open'));
      li.append(h('div.habit-card-bottom',
        weekDots(hb, today),
        isNoGoal(hb)
          ? h('div.streaks', h('span.best', { title: 'Logged in the last 7 days' }, `${weekTotal(st, hb, today)} this week`)) // no streak without a goal
          : h('div.streaks',
            streakBadge(s, hb.id) || h('span.streak.zero', '🔥 0'),
            h('span.best', { title: 'Best streak' }, icon('trophy', { size: 13 }), String(s.best), s.unit === 'week' ? ' wk' : ''))));
    }
    return li;
  };

  if (habits.length) {
    // Habits with a "complete by" time come first (earliest target first), then Anytime ones.
    const timedOf = (x) => x.target && !isNoGoal(x); // a no-goal habit ignores its stored time
    const useGroups = habits.some(timedOf);
    const timed = habits.filter(timedOf).sort((a, b) => a.target.localeCompare(b.target) || a.order - b.order);
    const groups = [
      ['timed', '⏰ By a set time', timed],
      ['anytime', '✨ Anytime', habits.filter((x) => !timedOf(x))],
    ];
    for (const [kind, label, items] of groups) {
      if (!items.length) continue;
      const sortable = kind === 'anytime' && items.length > 1;
      const list = h('ul.habit-list');
      items.forEach((hb) => list.append(card(hb, sortable)));
      // The timed habits keep their order values; only the Anytime ones move among themselves.
      if (sortable) makeSortable(list, { onReorder: (ids) => reorderHabits([...timed.map((x) => x.id), ...ids]) });
      body.append(h('section.section', useGroups ? sectionHead(label) : null, list));
    }
  }

  if (archived.length) {
    const open = ctx.ui.showArchived;
    const sec = h('section.section.archived',
      h('button.collapse-btn', { type: 'button', 'aria-expanded': String(open), onclick: () => { ctx.ui.showArchived = !open; ctx.rerender(); } },
        icon('archive', { size: 16 }), `Archived (${archived.length})`, h('span.chev', icon('chevronDown', { size: 16 }))));
    if (open) {
      sec.append(h('ul.archived-list', archived.map((hb) => withMenu(hb, h('li.archived-item',
        h('button.habit-open', { type: 'button', onclick: () => ctx.go('habit/' + hb.id) },
          h('span.emoji-bubble.small', { style: { '--c': hb.color }, 'aria-hidden': 'true' }, habitIcon(hb)), h('span.habit-name', hb.name)),
        h('button.btn.small.secondary', { type: 'button', onclick: () => setArchived(hb.id, false) }, 'Restore'))))));
    }
    body.append(sec);
  }
  return body;
}
