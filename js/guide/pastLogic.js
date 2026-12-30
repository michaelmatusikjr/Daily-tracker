// Guide › a day that is over, pure: this person's own items on it and which of them count as missed.
import { tasksOn, isTaskDone, isTaskMissed, ownWeek, isPerWeek, activeHabits, isNoGoal, isWeekly, isDueOn, habitStart, habitDone, habitVal, habitTarget, isHabitMissed, habitPaused, weekCount } from '../logic.js';

const started = (st, k) => activeHabits(st, k).filter((hb) => !isNoGoal(hb) && habitStart(st, hb) <= k);
const onDay = (st, hb, k) => (!habitPaused(hb, k) || habitDone(st, hb, k)) && (isWeekly(hb) ? habitDone(st, hb, k) || weekCount(st, hb, k) < (hb.schedule.times || 1) : isDueOn(st, hb, k));
/** Habits that weren't due on day k (not one of their days, their week was full, or paused) but can have been done all the same. */
export const extraPast = (st, k) => started(st, k).filter((hb) => !onDay(st, hb, k)).map((hb) => ({
  key: `habit:${hb.id}:${k}`, own: true, kind: 'habit', id: hb.id, k, item: hb, title: hb.name, done: habitDone(st, hb, k), marked: false, weekly: false, week: null, n: habitVal(st, hb, k), target: habitTarget(hb), counts: false,
}));

/** `counts`: missed, so it's in the number. Not marked missed on purpose, not "times a week" (no single day is due), not from before the habit's first full day. */
export function ownPast(st, k) {
  const tasks = tasksOn(st, k).map((t) => {
    const done = isTaskDone(t, k), marked = isTaskMissed(t, k), weekly = isPerWeek(t);
    return { key: `task:${t.id}:${k}`, own: true, kind: 'task', id: t.id, k, item: t, title: t.title, done, marked, weekly, week: weekly ? ownWeek(t, k) : null, n: 0, target: 1, counts: !done && !marked && !weekly };
  });
  const habits = started(st, k).filter((hb) => onDay(st, hb, k)).map((hb) => {
    const done = habitDone(st, hb, k), marked = isHabitMissed(st, hb, k), weekly = isWeekly(hb);
    return { key: `habit:${hb.id}:${k}`, own: true, kind: 'habit', id: hb.id, k, item: hb, title: hb.name, done, marked, weekly,
      week: weekly ? { count: weekCount(st, hb, k), times: hb.schedule.times || 1 } : null, n: habitVal(st, hb, k), target: habitTarget(hb), counts: !done && !marked && !weekly && habitStart(st, hb) < k };
  });
  // No goal: never due and never missed, so always there to log, also for a day before the habit was added.
  const noGoal = activeHabits(st, k).filter(isNoGoal).map((hb) => ({ key: `habit:${hb.id}:${k}`, own: true, kind: 'habit', id: hb.id, k, item: hb, title: hb.name, noGoal: true, done: false, marked: false, weekly: false, week: null, n: habitVal(st, hb, k), target: 1, counts: false }));
  return [...habits, ...tasks, ...noGoal];
}
export const missedCount = (items) => items.filter((x) => x.counts).length;
/** What a day's card says. */
export const dayLabel = (items) => (missedCount(items) ? `${missedCount(items)} missed` : items.some((x) => x.done && !x.noGoal) ? 'All done' : 'Nothing missed');
