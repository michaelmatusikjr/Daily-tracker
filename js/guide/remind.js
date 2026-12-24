// Guide › Settings › Reminders: each habit's and task's reminder, and the notifications of the last 7 days.
import { ctx } from '../ctx.js';
import { toast } from '../ui.js';
import { getState } from '../store.js';
import { fmtDateShort, fmtTime, weekdayLabels } from '../dates.js';
import { habitWarnMinutes, isRecurring, recurrenceLabel, scheduleLabel } from '../logic.js';
import { HABIT_LEADS, TASK_LEADS, followHousehold, householdFollows, myReminderItems, setHabit, setTask, switchReminder } from '../myReminders.js';
import { reminderProblem, reminderStatus } from '../reminders.js';
import { fmtWhen, listNotifications } from '../notifyLog.js';
import { openHabitForm, openTaskForm } from '../forms.js';
import { recordList } from './list.js';
import { clock, onOff, oneOf } from './settings.js';

const GROUPS = { habit: 'Habits', rep: 'Repeating tasks', once: 'One-time tasks' };
const groupOf = (it) => (it.kind === 'habit' ? 'habit' : isRecurring(it.item) ? 'rep' : 'once');
const nameOf = (it) => it.item.name || it.item.title;
const time = (t) => fmtTime(t, getState().settings.timeFormat);
/** Minutes before its time; null = off. */
const leadOf = ({ kind, item }) => (kind === 'habit' ? habitWarnMinutes(getState(), item) || null : item.reminder ?? null);
const isOn = (it) => it.kind === 'anytime' || leadOf(it) !== null;
const leadName = (it, m) => (it.kind === 'habit' ? HABIT_LEADS : TASK_LEADS).find(([x]) => x === m)?.[1] || `${m} min before`;
const dayOf = ({ kind, item }) => { const days = weekdayLabels('short'); return kind === 'habit' ? scheduleLabel(item, days) : isRecurring(item) ? recurrenceLabel(item, days) : fmtDateShort(item.date); };
function whenOf(it) {
  if (it.kind === 'anytime') return `At ${time(it.item.reminderAt)}`;
  const due = time(it.item.target || it.item.time), lead = leadOf(it);
  if (lead === null) return it.kind === 'habit' ? `Complete by ${due}` : `At ${due}`;
  return lead ? `${leadName(it, lead)} ${due}` : `At ${due}`;
}
const problem = () => { const s = reminderStatus(); return s === 'ok' ? {} : { say: reminderProblem(s), warn: true }; };

function atTime({ item }) {
  const was = item.reminderAt;
  const card = clock('Remind me at', was, was, (at) => {
    setTask(item.id, { reminderAt: at });
    if (!at) toast(`No reminder for ${item.title}`, { action: 'Undo', onAction: () => setTask(item.id, { reminderAt: was }) });
  });
  return { ...card, small: `${time(was)}, or turn it off` };
}

const hears = ({ kinds }) => ['done', 'pastdue'].filter((k) => kinds.includes(k)).map((k) => (k === 'done' ? 'Done' : 'Late')).join(', ');

/** What the devices showed, read when the card opens and again once it is 15 s old. */
function load(step) {
  if (Date.now() - (step.at || 0) < 15000) return;
  step.at = Date.now();
  const had = step.rows?.map((e) => e.id).join();
  listNotifications().catch(() => step.rows || []).then((rows) => { step.rows = rows; if (rows.map((e) => e.id).join() !== had) ctx.rerender(); });
}

export const REMIND_SCREENS = {
  reminders() {
    const all = myReminderItems();
    return {
      tab: 'My reminders', title: all.length ? 'Which reminders?' : 'Nothing can remind you yet', ...(all.length ? problem() : { say: 'Give a task a time, or a habit a “complete by” time, and it shows up here.' }),
      picks: Object.entries(GROUPS).map(([id, label]) => {
        const list = all.filter((it) => groupOf(it) === id), on = list.filter(isOn).length;
        return list.length && { label, small: [on && `${on} on`, list.length - on && `${list.length - on} off`].filter(Boolean).join(', '), to: { id: 'remindList', group: id, tab: label } };
      }),
    };
  },
  remindList(step, _needs, go) {
    const list = myReminderItems().filter((it) => groupOf(it) === step.group);
    if (!list.length) return null;
    return {
      tab: GROUPS[step.group], title: 'Which one?', ...problem(),
      list: recordList(step, list.map((it) => ({ label: nameOf(it), small: `${dayOf(it)} · ${whenOf(it)}`, value: isOn(it) ? 'On' : 'Off', run: () => go({ id: 'remind', kind: it.kind === 'habit' ? 'habit' : 'task', item: it.item.id, tab: nameOf(it) }) }))),
    };
  },
  remind({ kind, item: id }) {
    const it = myReminderItems().find((x) => x.item.id === id && (x.kind === 'habit') === (kind === 'habit'));
    if (!it) return null;
    const habit = kind === 'habit', on = isOn(it);
    return {
      tab: nameOf(it), kicker: dayOf(it), title: nameOf(it), say: on ? `Reminds you: ${whenOf(it).replace(/^At/, 'at')}` : `No reminder. ${whenOf(it)}`,
      picks: [
        it.kind === 'anytime' ? atTime(it) : onOff('Reminder', on, (v) => switchReminder(it, v)),
        it.kind !== 'anytime' && on && oneOf('How early', leadOf(it), (habit ? HABIT_LEADS : TASK_LEADS).some(([m]) => m === leadOf(it)) ? (habit ? HABIT_LEADS : TASK_LEADS) : [[leadOf(it), leadName(it, leadOf(it))], ...(habit ? HABIT_LEADS : TASK_LEADS)],
          (m) => (habit ? setHabit(id, m) : setTask(id, { reminder: m }))),
        { label: habit ? 'Edit the habit' : 'Edit the task', small: 'Time, days, name', run: () => (habit ? openHabitForm(it.item) : openTaskForm(it.item)) },
      ],
    };
  },
  hear() {
    const groups = householdFollows();
    if (!groups) return null;
    return {
      tab: 'I hear about', title: groups.length ? 'Which ones do you want to hear about?' : 'No household tasks or habits yet', ...(groups.length ? problem() : {}),
      picks: groups.map((g) => { const n = g.list.filter((x) => x.kinds.length).length; return { label: g.label, small: `${n || 'None'} of ${g.list.length}`, to: { id: 'hearList', group: g.id, tab: g.label } }; }),
    };
  },
  hearList(step, _needs, go) {
    const g = householdFollows()?.find((x) => x.id === step.group);
    return g ? { tab: g.label, title: 'Which one?', list: recordList(step, g.list.map((x) => ({ label: x.title, small: x.when, value: hears(x) || 'Off', run: () => go({ id: 'hearItem', item: x.e.id, tab: x.title }) }))) } : null;
  },
  hearItem({ item: id }) {
    const x = householdFollows()?.flatMap((g) => g.list).find((y) => y.e.id === id);
    return x ? {
      tab: x.title, kicker: x.when, title: x.title, say: 'Tell me when it’s:',
      picks: [onOff('Done', x.kinds.includes('done'), (on) => followHousehold(x, 'done', on)),
        x.canLate ? onOff('Late', x.kinds.includes('pastdue'), (on) => followHousehold(x, 'pastdue', on)) : { label: 'Late', small: 'It has no time', run: () => toast('Without a time it can’t be late.') }],
    } : null;
  },
  notices(step) {
    load(step);
    const rows = step.rows;
    return {
      tab: 'Notifications', title: 'Past notifications', say: !rows ? 'Loading…' : rows.length ? 'What your devices showed you in the last 7 days.' : 'Nothing in the last 7 days.',
      list: rows?.length ? recordList(step, rows.map((e) => ({ label: e.title || 'Notification', small: [fmtWhen(e.at), e.body].filter(Boolean).join(' · '), run: e.url ? () => ctx.openDeepLink?.(e.url) : null }))) : null,
    };
  },
};
