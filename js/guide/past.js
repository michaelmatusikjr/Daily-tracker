// Guide: the last seven days. What was missed on one, checked off for that day and not for today.
import { h, haptic } from '../ui.js';
import { ctx } from '../ctx.js';
import { getState, getExternal } from '../store.js';
import * as F from '../family.js';
import { bumpHabit, finishTask, setTaskDone, setHabitValue, setMissed, toggleTask } from '../actions.js';
import { openTaskForm } from '../forms.js';
import { openCounterPad } from '../counterPad.js';
import { taskMenu, habitMenu } from '../itemMenu.js';
import { familyMenu } from '../views/familyRows.js';
import { planOn } from '../bibleLogic.js';
import { isNoGoal, isWeekly } from '../logic.js';
import { addDays, todayKey, fmt } from '../dates.js';
import { askWhen } from '../askWhen.js';
import { cheer, nudgeTile } from './cheer.js';
import { housePast, pastHouse } from './houseDay.js';
import { ownPast, extraPast, missedCount, dayLabel } from './pastLogic.js';

const DAYS = 7;
const short = (k) => fmt(k, { weekday: 'short', month: 'short', day: 'numeric' });

const famPast = (k) => F.dayEntries(k, getExternal()?.aid).mine.map((e) => {
  const noGoal = e.kind === 'habit' && isNoGoal(e.item), weekly = !!e.week || (e.kind === 'habit' && isWeekly(e.item));
  return { key: `fam:${e.id}:${k}`, own: false, kind: e.kind, id: e.id, k, e, item: e.item, title: e.kind === 'task' ? e.item.title : e.item.name, noGoal, done: e.done, marked: false, weekly, week: e.week || null, n: e.n, target: e.target, counts: !e.done && !weekly && !noGoal };
});
/** Others' habits are theirs to check off. */
const itemsOn = (k) => [...ownPast(getState(), k), ...famPast(k)].filter((x) => x.kind === 'task' || !getExternal());
export const missedYesterday = () => missedCount(itemsOn(addDays(todayKey(), -1)));

const logged = (x, seen) => x.own && x.noGoal && x.n > 0 && seen.has(x.key);
/** A second tap takes only its own one back, never what was logged before. A household one stays a single check: its record names one person. */
function log(x, seen) {
  const back = logged(x, seen);
  if (back) seen.delete(x.key); else seen.set(x.key, x);
  bumpHabit(x.id, x.k, back ? -1 : 1);
  if (!back) nudgeTile(x.title);
}
/** `seen`: what was tapped here, as it was before: it stays in sight and a second tap puts it back. */
function tick(x, seen, el = null) {
  if (x.own && x.noGoal) { log(x, seen); return; }
  if (x.own && x.target > 1 && el) { seen.set(x.key, x); openCounterPad(x.id, x.k, el, { all: true }); return; }
  if (x.own && x.kind === 'habit' && planOn(x.item, x.k, getState().bible[x.id])) { seen.set(x.key, x); ctx.openBiblePlan?.(x.id, x.k); return; }
  const was = seen.get(x.key);
  if (!x.done) seen.set(x.key, x);
  haptic(x.done ? 5 : 12);
  if (!x.own) { F.setCount(x.e, x.done ? was?.n || 0 : x.target).then((ok) => { if (ok === true && !x.done) cheer(x.title); }); return; }
  // A task checked off here asks when it was done.
  if (x.kind === 'task' && !x.done) { askWhen(x.title, x.weekly ? null : x.k).then((when) => when && finishTask(x.id, x.k, when)); return; }
  if (x.kind === 'task') setTaskDone(x.id, x.k, false); else setHabitValue(x.id, x.k, x.done ? was?.n || 0 : x.target, { silentUndo: true });
  if (x.done && was?.marked) setMissed(x.kind, x.id, x.k, true, { silent: true });
}
function menuFor(x, seen) {
  if (!x.own) return familyMenu(x.e);
  if (x.kind === 'habit') return habitMenu(x.id, x.k);
  const menu = taskMenu(x.id, x.k);
  return menu && { ...menu, items: menu.items.map((i) => (/^Mark (not )?done$/.test(i?.label) ? { ...i, run: () => tick(x, seen) } : i)) };
}
// toggleTask: a task put back keeps the time it was finished.
function untick(x, seen, el) {
  if (x.done && !seen.has(x.key)) seen.set(x.key, { ...x, n: 0 });
  if (x.own && x.kind === 'task') toggleTask(x.id, x.k); else tick(x, seen, el);
}
function smallOf(x) {
  if (x.own && x.noGoal && x.n) return `${x.n} that day`;
  if (x.done) return 'Done';
  if (x.marked) return 'Marked missed';
  if (x.target > 1) return `${x.n} of ${x.target}${x.item.goal?.unit ? ' ' + x.item.goal.unit : ''}`;
  if (x.week) return `${x.week.count} of ${x.week.times} that week`;
  return x.own ? null : x.e.mode === 'rotate' ? 'Your turn' : F.isFamily(x.e) ? 'Household' : null;
}

/** Yours, or everyone's at home. `top` makes the switch start the other list from its top. */
const whoseSwitch = (step) => h('div.gd-seg', { role: 'group', 'aria-label': 'Whose' }, [[false, 'Mine'], [true, 'Household']].map(([house, label]) => h('button', {
  type: 'button', 'aria-pressed': String(house === !!step.house), onclick: () => { if (house === !!step.house) return; step.house = house; step.top = label; ctx.rerender(); },
}, label)));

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
    const due = list.filter((x) => !x.noGoal), did = [...seen.values()].some((x) => !x.noGoal);
    const bar = step.dated ? (yesterday ? 'You’re on yesterday' : `You’re on ${short(k)}`) : null, body = housePast() ? whoseSwitch(step) : null;
    if (body && step.house) {
      const d = pastHouse(k);
      return { tab: name, bar, body, title: d.left ? `${d.left} household task${d.left === 1 ? '' : 's'} not done` : d.any ? 'No household task was missed' : 'No household tasks that day', say: d.any ? 'Tap one to see it or mark it complete.' : null, groups: d.groups };
    }
    const card = (x) => ({ label: x.title, pic: x, small: smallOf(x), on: x.done || logged(x, seen), menu: () => menuFor(x, seen), run: ({ el }) => tick(x, seen, el) });
    const group = (title, f) => ({ title, picks: list.filter(f).map(card) });
    return {
      tab: name, bar, body,
      title: left ? `What did you do ${yesterday ? 'yesterday' : `on ${name}`}?` : did ? `${name} is all done` : 'Nothing missed',
      say: left ? (due.some((x) => x.kind === 'task' && !x.done) ? 'A task asks when you finished it.' : `One tap checks it off for ${short(k)}.`) : due.some((x) => !x.done) ? `You can still check these off for ${short(k)}.` : did ? `It all counts for ${short(k)}.` : list.length ? `One tap adds one for ${short(k)}.` : null,
      groups: [group('Habits', (x) => x.kind === 'habit' && !x.weekly && !x.noGoal), group('Tasks', (x) => x.kind === 'task' && !x.weekly), group('Times a week', (x) => x.weekly), group('No goal', (x) => x.noGoal)].filter((g) => g.picks.length),
      links: [{ label: 'Log something else', small: `For ${short(k)}`, icon: 'plus', to: { id: 'pastOther', k } }],
    };
  },
  /** What the day's card leaves out. `extra` stay in their group once checked off. */
  pastOther(step) {
    const { k } = step, seen = (step.seen ||= new Map()), extra = (step.extra ||= new Set()), all = itemsOn(k), more = getExternal() ? [] : extraPast(getState(), k);
    for (const x of more) extra.add(x.key);
    const card = (x) => ({ label: x.title, pic: x, small: smallOf(x), on: x.done, menu: () => menuFor(x, seen), run: ({ el }) => untick(x, seen, el) });
    const other = [...more, ...all.filter((x) => extra.has(x.key))].sort((a, b) => (a.item.order || 0) - (b.item.order || 0));
    const done = all.filter((x) => !extra.has(x.key) && !x.noGoal && (x.done || seen.has(x.key)) && (x.own || !x.done || F.canUntick(x.e)));
    return {
      tab: 'Something else', kicker: short(k), title: other.length || done.length ? 'What else did you do?' : 'Nothing else that day',
      say: other.length ? `One tap checks it off for ${short(k)}.` : done.length ? 'One tap takes it back.' : null,
      groups: [{ title: 'Other habits', picks: other.map(card) }, { title: 'Already done', picks: done.map(card) }].filter((g) => g.picks.length),
      next: { label: 'Add a task on this day', run: () => openTaskForm(null, { date: k }) },
    };
  },
};
