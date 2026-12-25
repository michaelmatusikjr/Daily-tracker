// Guide: the last seven days. What was missed on one, checked off for that day and not for today.
import { ctx } from '../ctx.js';
import { getState, getExternal } from '../store.js';
import { haptic } from '../ui.js';
import * as F from '../family.js';
import { setTaskDone, setHabitValue, setMissed } from '../actions.js';
import { taskMenu, habitMenu } from '../itemMenu.js';
import { familyMenu } from '../views/familyRows.js';
import { planOn } from '../bibleLogic.js';
import { isNoGoal, isWeekly } from '../logic.js';
import { addDays, todayKey, fmt } from '../dates.js';
import { cheer } from './cheer.js';
import { ownPast, missedCount, dayLabel } from './pastLogic.js';

const DAYS = 7;
const short = (k) => fmt(k, { weekday: 'short', month: 'short', day: 'numeric' });

const famPast = (k) => F.dayEntries(k, getExternal()?.aid).mine.filter((e) => !(e.kind === 'habit' && isNoGoal(e.item))).map((e) => {
  const weekly = !!e.week || (e.kind === 'habit' && isWeekly(e.item));
  return { key: `fam:${e.id}:${k}`, own: false, kind: e.kind, id: e.id, k, e, item: e.item, title: e.kind === 'task' ? e.item.title : e.item.name, done: e.done, marked: false, weekly, week: e.week || null, n: e.n, target: e.target, counts: !e.done && !weekly };
});
/** In someone else's day only tasks: their habits are theirs to check off. */
const itemsOn = (k) => [...ownPast(getState(), k), ...famPast(k)].filter((x) => x.kind === 'task' || !getExternal());
export const missedYesterday = () => missedCount(itemsOn(addDays(todayKey(), -1)));

/** `seen`: what was tapped on this card and how it was before, so it stays in sight and a second tap puts it back. */
function tick(x, seen) {
  if (x.own && x.kind === 'habit' && planOn(x.item, x.k, getState().bible[x.id])) { seen.set(x.key, x); ctx.openBiblePlan?.(x.id, x.k); return; }
  const was = seen.get(x.key);
  if (!x.done) seen.set(x.key, x);
  haptic(x.done ? 5 : 12);
  if (!x.own) { F.setCount(x.e, x.done ? was?.n || 0 : x.target).then((ok) => { if (ok === true && !x.done) cheer(x.title); }); return; }
  // Not toggleTask: that would finish a task from an earlier day today.
  if (x.kind === 'task' && !x.done) ctx.anim.add(`t-${x.id}`);
  if (x.kind === 'task') setTaskDone(x.id, x.k, !x.done); else setHabitValue(x.id, x.k, x.done ? was?.n || 0 : x.target, { silentUndo: true });
  if (x.done && was?.marked) setMissed(x.kind, x.id, x.k, true, { silent: true });
}
function menuFor(x, seen) {
  if (!x.own) return familyMenu(x.e);
  if (x.kind === 'habit') return habitMenu(x.id, x.k);
  const menu = taskMenu(x.id, x.k);
  return menu && { ...menu, items: menu.items.map((i) => (/^Mark (not )?done$/.test(i?.label) ? { ...i, run: () => tick(x, seen) } : i)) };
}
function smallOf(x) {
  if (x.done) return 'Done';
  if (x.marked) return 'Marked missed';
  if (x.target > 1) return `${x.n} of ${x.target}${x.item.goal?.unit ? ' ' + x.item.goal.unit : ''}`;
  if (x.week) return `${x.week.count} of ${x.week.times} that week`;
  return x.own ? null : x.e.mode === 'rotate' ? 'Your turn' : F.isFamily(x.e) ? 'Household' : null;
}

export const PAST = {
  pastDays: () => ({
    tab: 'Days', title: 'Which day?',
    picks: [
      { label: 'Today', small: short(todayKey()), run: ({ today }) => today() },
      ...Array.from({ length: DAYS }, (_, i) => addDays(todayKey(), -1 - i)).map((k, i) => ({ label: i ? short(k) : 'Yesterday', small: dayLabel(itemsOn(k)), to: { id: 'pastDay', k, dated: true } })),
    ],
  }),
  /** `dated`: chosen from the date, so a bar says that this isn't today. */
  pastDay(step) {
    const { k } = step, seen = (step.seen ||= new Map()), all = itemsOn(k), list = all.filter((x) => !x.done || seen.has(x.key));
    const yesterday = k === addDays(todayKey(), -1), name = yesterday ? 'Yesterday' : fmt(k, { weekday: 'long' }), left = missedCount(all);
    const card = (x) => ({ label: x.title, small: smallOf(x), on: x.done, menu: () => menuFor(x, seen), run: () => tick(x, seen) });
    const group = (title, f) => ({ title, picks: list.filter(f).map(card) });
    return {
      tab: name, bar: step.dated ? (yesterday ? 'You’re on yesterday' : `You’re on ${short(k)}`) : null,
      title: left ? `What did you do ${yesterday ? 'yesterday' : `on ${name}`}?` : seen.size ? `${name} is all done` : 'Nothing missed',
      say: left ? `One tap checks it off for ${short(k)}.` : list.some((x) => !x.done) ? `You can still check these off for ${short(k)}.` : seen.size ? `It all counts for ${short(k)}.` : null,
      groups: [group('Habits', (x) => x.kind === 'habit' && !x.weekly), group('Tasks', (x) => x.kind === 'task' && !x.weekly), group('Times a week', (x) => x.weekly)].filter((g) => g.picks.length),
    };
  },
};
