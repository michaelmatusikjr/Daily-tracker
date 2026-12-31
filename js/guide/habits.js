// Guide: your habits, one habit, its days and their order. Forms, plans and deleting are the app's own.
import { h, confirmDialog } from '../ui.js';
import { getExternal, getState } from '../store.js';
import { activeHabits, completionRate, habitStart, habitVal, habitPaused, habitTarget, isNoGoal, pausedTill, scheduleLabel, streaks } from '../logic.js';
import { fmtDateShort, todayKey, weekdayLabels, fmtTime } from '../dates.js';
import { linkable } from '../workouts.js';
import { deleteHabit, linkHabitToWorkouts, reorderHabits, seedExamples, setArchived } from '../actions.js';
import { openHabitForm } from '../forms.js';
import { habitMenu } from '../itemMenu.js';
import { looksLikeBibleReading, finishedOn } from '../bibleLogic.js';
import { openBiblePlan, openNewPlan } from '../biblePlan.js';
import { monthCalendar } from '../views/habitDetail.js';
import { sortList } from './list.js';
import { rangeOf } from './progressLogic.js';

const find = (id) => getState().habits.find((x) => x.id === id);
const when = (hb) => [scheduleLabel(hb, weekdayLabels('short')), hb.target && !isNoGoal(hb) && `by ${fmtTime(hb.target, getState().settings.timeFormat)}`].filter(Boolean).join(', ');
const pick = (hb) => ({ label: hb.name, pic: { kind: 'habit', item: hb }, small: when(hb), menu: () => habitMenu(hb.id), to: { id: 'habit', hb: hb.id, tab: hb.name } });

function status(st, hb) {
  const today = todayKey(), n = habitVal(st, hb, today), target = habitTarget(hb);
  if (hb.archived) return 'Archived. Its history is kept.';
  if (isNoGoal(hb)) return `${n} today`;
  const s = streaks(st, hb, today), rate = completionRate(st, hb, 30, today);
  return [n >= target ? 'Done today' : habitPaused(hb, today) ? `Paused through ${fmtDateShort(pausedTill(hb, today))}` : habitStart(st, hb) > today ? 'Starts tomorrow' : target > 1 ? `${n} of ${target} today` : null, s.current > 1 ? `${s.current} ${s.unit}s in a row` : null, rate === null ? null : `${Math.round(rate * 100)}% in 30 days`].filter(Boolean).join(' · ') || when(hb);
}
function planPick(hb) {
  if (hb.archived || getExternal()) return null; // plans and workout links are kept in the person's own settings
  if (hb.bible && !finishedOn(getState().bible[hb.id] || {}, hb.bible.plan)) return { label: 'Reading plan', icon: 'book', small: 'See or change it', run: () => openBiblePlan(hb.id) };
  return hb.bible || hb.bibleHistory?.length || looksLikeBibleReading(hb.name) ? { icon: 'book', label: hb.bible ? 'New reading plan' : 'Add a reading plan', run: () => openNewPlan(hb.id) } : null;
}
async function remove(hb) {
  if (await confirmDialog('Delete habit?', `“${hb.name}” and all of its history will be removed.`, { ok: 'Delete', danger: true })) deleteHabit(hb.id);
}

export const HABIT_SCREENS = {
  habits({ archived = false }) {
    const st = getState(), gone = st.habits.filter((x) => x.archived), list = archived ? gone : activeHabits(st);
    if (archived && !gone.length) return null;
    return {
      tab: archived ? 'Archived' : 'Habits', title: archived ? 'Archived habits' : list.length ? 'Which habit?' : 'No habits yet', say: archived ? 'Open one to bring it back.' : null,
      picks: [...list.map(pick), !archived && { label: 'New habit', icon: 'plus', small: 'Add one', run: () => openHabitForm(null) }, !archived && !st.habits.length && { label: 'Add examples', icon: 'sparkles', small: 'Five to start with', run: () => seedExamples() }],
      links: [!archived && list.length > 1 && { label: 'Change the order', small: 'Move habits up or down', icon: 'reorder', to: { id: 'habitOrder' } }, !archived && gone.length && { label: `Archived (${gone.length})`, small: 'Bring one back', icon: 'archive', to: { id: 'habits', archived: true } }],
    };
  },
  habitOrder: () => ({
    tab: 'Order', title: 'What comes first?', say: 'Drag by the handle. On your list, habits with a time stay in time order.',
    list: sortList(activeHabits(getState()).map((hb) => ({ id: hb.id, label: hb.name })), reorderHabits),
  }),
  habit({ hb: id }) {
    const st = getState(), hb = find(id);
    if (!hb) return null;
    const linked = (st.settings.workoutHabit || []).some((l) => l.habitId === id);
    return {
      tab: hb.name, kicker: when(hb), title: hb.name, say: status(st, hb),
      picks: [
        { icon: 'calendar', label: getExternal() ? 'See the days' : 'Fill in days', small: getExternal() ? 'On a calendar' : 'Any day, on a calendar', to: { id: 'habitDays', hb: id } },
        !hb.archived && { label: 'How it’s going', icon: 'stats', small: 'Chart and history', to: { id: 'stat', area: 'habits', r: rangeOf('month', todayKey()), it: id, tab: 'Chart' } },
        { label: 'Edit it', icon: 'edit', small: 'Name, days, goal, reminder', run: () => openHabitForm(find(id)) },
        (linked || linkable(hb)) && !getExternal() && { label: 'Linked to workouts', icon: 'dumbbell', small: linked ? 'On' : 'Off', run: () => linkHabitToWorkouts(id, !linked) },
        planPick(hb),
        { icon: 'archive', label: hb.archived ? 'Bring it back' : 'Archive it', small: hb.archived ? null : 'Hides it, keeps its history', run: () => setArchived(id, !hb.archived) },
      ],
      links: [{ label: 'Delete it', small: 'Asks first', icon: 'trash', danger: true, run: () => remove(hb) }],
    };
  },
  habitDays({ hb: id }) {
    const hb = find(id);
    return hb ? { tab: 'Days', kicker: hb.name, title: getExternal() ? 'Which days it was done' : 'Which days did you do it?', list: h('div.gd-cal', monthCalendar(hb)) } : null;
  },
};
