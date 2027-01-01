// Guide: your list beyond "what's next": a day ahead, what you finished today, and the order of the list.
import { h, openSheet } from '../ui.js';
import { getExternal, getState } from '../store.js';
import * as F from '../family.js';
import { activeHabits, habitDone, habitPaused, habitStart, habitTarget, isDueOn, isHabitMissed, isNoGoal, isRecurring, isTaskDone, isWeekly, missedOn, occursOn, recurrenceLabel, tasksOn } from '../logic.js';
import { addDays, fmt, fmtTime, todayKey, weekdayLabels } from '../dates.js';
import { completeTaskEarly, moveOneDay, moveToToday, reorderToday, resetHabitDay, setMissed, skipTaskDay, toggleTask } from '../actions.js';
import { openTaskForm } from '../forms.js';
import { openTaskView } from '../taskView.js';
import { openFamilyDetails } from '../familyDetails.js';
import { canHandOff, openHandOff } from '../asks.js';
import { canMoveDay, pickDate, pickOneDay, taskMenu } from '../itemMenu.js';
import { anytimeItems, canMove, dayItems, famItem, subOf, whoseOf } from './data.js';
import { asksWhen, doneLabel, markDone } from './act.js';
import { recordList, sortList } from './list.js';
import { personOf } from './houseDay.js';
import { finishedOf, whenWords } from '../finish.js';
import { lastLine, ownDone } from '../lastDone.js';

const dayName = (k) => fmt(k, { weekday: 'short', month: 'short', day: 'numeric' });
const whose = () => { const ex = getExternal(); return ex ? `${F.personOf(ex.aid)?.name || 'Someone'}’s` : 'Your'; };
const at = (t) => (t && t !== '23:59' ? fmtTime(t, getState().settings.timeFormat) : '');

/** What a day to come holds, by the same rules as Today; habits that only count or go by the week have no day. */
function ahead(k) {
  const st = getState(), fam = F.dayEntries(k, getExternal()?.aid);
  const tasks = tasksOn(st, k).filter((t) => !isTaskDone(t, k) && !missedOn(t, k, todayKey()));
  const habits = activeHabits(st).filter((hb) => !isNoGoal(hb) && !isWeekly(hb) && !habitPaused(hb, k) && isDueOn(st, hb, k) && (habitStart(st, hb) <= k || k >= hb.createdAt));
  return { tasks, habits, mine: fam.mine.filter((e) => !e.done), others: getExternal() ? [] : fam.group.filter((e) => !e.done) };
}
const taskRow = (go) => ({ t, date }) => ({ label: t.title, small: at(t.time), run: () => go({ id: 'ahead', task: t.id, k: date, tab: t.title }) });
const famRow = (e) => ({ label: famItem(e).title, who: e.mine ? null : personOf(e) || 'hh', small: [whoseOf(famItem(e)), at(famItem(e).time)].filter(Boolean).join(' · '), run: () => openFamilyDetails(e) });

export function askDay(then) {
  const first = addDays(todayKey(), 1), input = h('input.input', { type: 'date', value: first, min: first, 'aria-label': 'Day' }), err = h('p.form-error', { role: 'alert' });
  const sheet = openSheet({ title: 'Which day?', content: h('div', input, err), cancel: true, footer: [h('button.btn.primary', { type: 'button', onclick: () => {
    if (!input.value || input.value < first) { err.textContent = 'Pick tomorrow or later.'; return; }
    sheet.close(); then(input.value);
  } }, 'Show it')] });
}

const doneAt = (when) => (when?.at ? `Done ${whenWords(when, todayKey(), getState().settings.timeFormat)}` : 'Done');
/** Done or marked missed today, each with the way to put it back on the list. In someone else's day what's done has its own cards (completed.js). */
function finished() {
  const st = getState(), k = todayKey(), ex = getExternal(), me = F.model()?.me;
  const day = tasksOn(st, k), habits = ex ? [] : activeHabits(st).filter((hb) => !isNoGoal(hb)), fam = ex ? { mine: [], group: [] } : F.dayEntries(k);
  return [
    ...(ex ? [] : day).filter((t) => isTaskDone(t, k)).map((t) => ({ label: t.title, pic: { kind: 'task', item: t }, small: doneAt(finishedOf(t, k)?.when), menu: () => taskMenu(t.id, k), run: () => toggleTask(t.id, k) })),
    ...habits.filter((hb) => habitDone(st, hb, k)).map((hb) => ({ label: hb.name, pic: { kind: 'habit', item: hb }, small: habitTarget(hb) > 1 ? 'Done, starts over at 0' : 'Done', run: () => resetHabitDay(hb.id, k) })),
    ...[...fam.mine, ...fam.group].filter((e) => e.done && F.canUntick(e) && (e.mine || F.doersOf(e).some((d) => d.by === me))).map((e) => ({ label: famItem(e).title, pic: e, small: `${doneAt(e.kind === 'task' && F.whenOf(e, F.doersOf(e)[0]?.aid))} · Household`, run: () => F.setCount(e, 0) })),
    ...day.filter((t) => t.missedDates?.[k]).map((t) => ({ label: t.title, pic: { kind: 'task', item: t }, small: 'Marked missed', run: () => setMissed('task', t.id, k, false) })),
    ...habits.filter((hb) => isHabitMissed(st, hb, k) && !habitDone(st, hb, k)).map((hb) => ({ label: hb.name, pic: { kind: 'habit', item: hb }, small: 'Marked missed', run: () => setMissed('habit', hb.id, k, false) })),
  ];
}
export const doneLink = () => { const n = finished().length; return n && { label: `${getExternal() ? 'Marked missed' : 'Done today'} (${n})`, small: 'Put one back', icon: 'check', to: { id: 'finished' } }; };

export const TASK_SCREENS = {
  day(step, go) {
    const { k } = step, d = ahead(k);
    if (k <= todayKey()) return null; // the day has come: it is on your list
    const part = (title, rows) => rows.length ? [h('h2.gd-group', title), recordList(step, rows)] : null;
    const any = d.tasks.length + d.habits.length + d.mine.length + d.others.length;
    return {
      tab: dayName(k), title: fmt(k, { weekday: 'long', month: 'short', day: 'numeric' }), say: any ? null : 'Nothing planned yet.',
      list: h('div', part(`${whose()} tasks`, [...d.tasks.map((t) => taskRow(go)({ t, date: k })), ...d.mine.map(famRow)]),
        part(`${whose()} habits`, d.habits.map((hb) => ({ label: hb.name, small: hb.target ? `by ${at(hb.target) || 'midnight'}` : null, run: () => go({ id: 'habit', hb: hb.id, tab: hb.name }) }))),
        part('Everyone else', d.others.map(famRow))),
      next: { label: 'Add a task on this day', run: () => openTaskForm(null, { date: k }) },
    };
  },
  /** One of your own tasks that is still open today. */
  open({ key }) {
    const x = getExternal() ? null : dayItems().mine.find((y) => y.key === key);
    if (!x) return null;
    const s = subOf(x);
    return {
      tab: x.title, kicker: 'Today', title: x.title, say: s.text, warn: s.warn, note: x.kind === 'task' ? lastLine(ownDone(getState().tasks, x.item)) : null,
      picks: [
        { label: doneLabel(x), icon: 'check', ...(asksWhen(x) ? { to: { id: 'when', key } } : { run: () => markDone(x) }) },
        canMove(x) && { label: 'I can’t do it today', icon: 'calendar', to: { id: 'move', key } },
        { label: 'Edit it', icon: 'edit', run: () => openTaskForm(x.item) },
        { label: 'Look closer', icon: 'eye', menu: () => taskMenu(x.id, x.k), run: () => openTaskView(x.id, x.k) },
      ],
    };
  },
  ahead({ task: id, k }) {
    const t = getState().tasks.find((x) => x.id === id), rec = t && isRecurring(t);
    if (!t || (rec ? !occursOn(t, k) : t.date !== k || t.done)) return null;
    return {
      tab: t.title, kicker: dayName(k), title: t.title, say: [at(t.time), rec && recurrenceLabel(t, weekdayLabels('short'))].filter(Boolean).join(' · '), note: lastLine(ownDone(getState().tasks, t)),
      picks: [
        !rec && { label: 'It’s already done', icon: 'check', small: 'Counts for today', run: () => completeTaskEarly(id, k) },
        !rec && { label: 'Move it to today', icon: 'today', run: () => moveToToday([id]) },
        !rec && { label: 'Pick another day', icon: 'calendar', run: () => pickDate(t) },
        rec && canMoveDay(t, k) && { label: 'Move just this one', icon: 'arrowRight', small: 'The rest stay as they are', run: () => pickOneDay(t.title, k, (date) => moveOneDay(id, k, date)) },
        rec && { label: 'Skip it that day', icon: 'skip', small: 'It comes back as usual', run: () => skipTaskDay(id, k) },
        canHandOff(t, null, k) && { label: 'Someone else does it', icon: 'share', run: () => openHandOff(id, k) },
        { label: 'Edit it', icon: 'edit', run: () => openTaskForm(t) },
        { label: 'Look closer', icon: 'eye', menu: () => taskMenu(id, k), run: () => openTaskView(id, k) },
      ],
    };
  },
  finished() {
    const list = finished();
    return { tab: getExternal() ? 'Marked missed' : 'Done today', title: list.length ? 'Which one isn’t done after all?' : 'Nothing done yet today', say: list.length ? 'One tap puts it back on the list.' : null, picks: list };
  },
  listOrder() {
    const list = anytimeItems();
    return {
      tab: 'Order', title: 'What comes first?', say: list.length > 1 ? 'These have no time. What has a time comes before them, in time order.' : 'Nothing to put in order today: it takes two items without a time.',
      list: list.length > 1 ? sortList(list.map((x) => ({ id: x.id, label: x.title, small: subOf(x).text })), (ids) => reorderToday(ids, [...(F.model()?.items.keys() || [])])) : null,
    };
  },
};
