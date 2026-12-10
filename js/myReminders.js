// Settings › Reminders › My Reminders (2.4.0, user 2026-12-10): every habit, repeating task and upcoming one-time task that can
// remind you, each with an on/off switch and its timing changed right in the row. A task can remind once it has a time; a habit
// once it has a "complete by" time (its "N minutes left" warning). One-time tasks that are done or already past aren't listed.
// Older Anytime tasks that still carry a "Reminder at" time are listed with that time.
import { h, toast } from './ui.js';
import { getState, update } from './store.js';
import { activeHabits, isNoGoal, isRecurring, recurrenceLabel, habitWarnMinutes } from './logic.js';
import { todayKey, fmtTime, fmtDateShort, weekdayLabels, timeToMin } from './dates.js';
import { ensureReminderPermission } from './reminders.js';

const TASK_LEADS = [[0, 'At the time'], [5, '5 min before'], [10, '10 min before'], [15, '15 min before'], [30, '30 min before'], [60, '1 hour before'], [120, '2 hours before']];
const HABIT_LEADS = [[5, '5 min before'], [10, '10 min before'], [15, '15 min before'], [30, '30 min before'], [60, '1 hour before'], [120, '2 hours before']];
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };

/** The rows' data: { kind: 'habit'|'task'|'anytime', item, sort }. */
export function myReminderItems(st = getState(), today = todayKey()) {
  const out = [];
  for (const hb of activeHabits(st)) if (hb.target && !isNoGoal(hb)) out.push({ kind: 'habit', item: hb, sort: `0|${hb.target}|${hb.name}` });
  for (const t of st.tasks) {
    if (t.archived) continue;
    const rec = isRecurring(t);
    if (!rec) {
      if (t.done || t.date < today || t.missedDates?.[t.date]) continue;
      if (t.date === today && t.time && timeToMin(t.time) <= nowMin()) continue; // already passed today
    }
    if (t.time) out.push({ kind: 'task', item: t, sort: `${rec ? 1 : 2}|${rec ? '' : t.date}|${t.time}|${t.title}` });
    else if (t.reminderAt) out.push({ kind: 'anytime', item: t, sort: `${rec ? 1 : 2}|${rec ? '' : t.date}|${t.reminderAt}|${t.title}` });
  }
  return out.sort((a, b) => a.sort.localeCompare(b.sort));
}

const leadSelect = (choices, value, label, onChange) => {
  const sel = h('select.rem-when', { 'aria-label': label, onchange: () => onChange(Number(sel.value)) },
    choices.map(([m, l]) => h('option', { value: String(m), selected: m === value }, l)));
  if (!choices.some(([m]) => m === value)) sel.prepend(h('option', { value: String(value), selected: true }, `${value} min before`));
  return sel;
};
const sw = (on, label, onChange) => h('button.switch', { type: 'button', role: 'switch', 'aria-checked': String(on), 'aria-label': label, onclick: () => onChange(!on) }, h('span.knob'));

function setTask(id, fields) { update((s) => { const t = s.tasks.find((x) => x.id === id); if (t) Object.assign(t, fields, { updatedAt: Date.now() }); }); }
function setHabit(id, warn) { update((s) => { const x = s.habits.find((y) => y.id === id); if (x) Object.assign(x, { warn, updatedAt: Date.now() }); }); }
const turnedOn = () => { ensureReminderPermission().catch(() => {}); };

function row(it, st) {
  const fmt = st.settings.timeFormat;
  const days = weekdayLabels('short');
  if (it.kind === 'habit') {
    const hb = it.item, lead = habitWarnMinutes(st, hb), on = lead > 0;
    const when = on ? leadSelect(HABIT_LEADS, lead, `When ${hb.name} reminds you`, (m) => setHabit(hb.id, m)) : null;
    return h('div.set-row.rem-row', { dataset: { rem: `habit:${hb.id}` } },
      h('span.set-text', h('span.rem-kind', 'Habit'), h('span.set-label', hb.name), h('span.rem-sub', on ? [when, ` ${fmtTime(hb.target, fmt)}`] : `Off · complete by ${fmtTime(hb.target, fmt)}`)),
      sw(on, `Reminder for ${hb.name}`, (v) => { setHabit(hb.id, v ? (st.settings.habitWarnDefault > 0 ? st.settings.habitWarnDefault : 30) : 0); if (v) turnedOn(); else toast(`No reminder for ${hb.name}`); }));
  }
  const t = it.item, rec = isRecurring(t);
  const kind = rec ? `Repeating task · ${recurrenceLabel(t, days)}` : `Task · ${fmtDateShort(t.date)}`;
  if (it.kind === 'anytime') {
    const input = h('input.input.rem-time', { type: 'time', value: t.reminderAt, 'aria-label': `Reminder time for ${t.title}`, onchange: () => { if (/^\d{2}:\d{2}$/.test(input.value)) setTask(t.id, { reminderAt: input.value }); } });
    return h('div.set-row.rem-row', { dataset: { rem: `task:${t.id}` } },
      h('span.set-text', h('span.rem-kind', kind), h('span.set-label', t.title), h('span.rem-sub', 'At ', input)),
      sw(true, `Reminder for ${t.title}`, () => { setTask(t.id, { reminderAt: null }); toast(`No reminder for ${t.title}`); }));
  }
  const on = t.reminder !== null && t.reminder !== undefined;
  const when = on ? leadSelect(TASK_LEADS, t.reminder, `When ${t.title} reminds you`, (m) => setTask(t.id, { reminder: m })) : null;
  return h('div.set-row.rem-row', { dataset: { rem: `task:${t.id}` } },
    h('span.set-text', h('span.rem-kind', kind), h('span.set-label', t.title), h('span.rem-sub', on ? [when, t.reminder ? ` ${fmtTime(t.time, fmt)}` : ` (${fmtTime(t.time, fmt)})`] : `Off · ${fmtTime(t.time, fmt)}`)),
    sw(on, `Reminder for ${t.title}`, (v) => { setTask(t.id, { reminder: v ? 0 : null }); if (v) turnedOn(); else toast(`No reminder for ${t.title}`); }));
}

/** The My Reminders card's rows. */
export function myRemindersRows(st = getState()) {
  const items = myReminderItems(st);
  if (!items.length) return [h('p.set-desc.pad.rem-empty', 'Nothing can remind you yet. Give a task a time, or a habit a “complete by” time, and it shows up here.')];
  return items.map((it) => row(it, st));
}
