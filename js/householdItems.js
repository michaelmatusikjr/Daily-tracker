// Settings › Household › Habits & Tasks (#171.5). Members see what History allows them.
import { h, tabs } from './ui.js';
import { icon } from './icons.js';
import { ctx } from './ctx.js';
import * as F from './family.js';
import { todayKey, fmtDateShort, fmtTime, weekdayLabels } from './dates.js';
import { isRecurring, recurrenceLabel, scheduleLabel } from './logic.js';
import { getState } from './store.js';
import { sortPeople } from './householdOrder.js';
import { openFamilyDetails } from './familyDetails.js';
import { isOver } from './houseHabits.js';

let sub = 'habits'; // 'habits' | 'tasks' (kept while the page is open)
export const resetItems = () => { sub = 'habits'; };

export function visibleItems() {
  const m = F.model();
  if (!m) return null;
  const owner = m.role === 'owner';
  return [...m.items.values()].filter((it) => !isOver(it) && (owner || it.who.includes(m.me) || F.isHousehold(it)));
}
export function whoLine(it) {
  const m = F.model();
  const ppl = it.who.map((a) => m.people.get(a)).filter(Boolean);
  if (it.mode === 'rotate') return 'Takes turns: ' + ppl.map((p) => (p.me ? 'You' : p.name)).join(' → ');
  if (it.also === 'all' && ppl.length === 0) return 'Anyone';
  const names = sortPeople(ppl).map((p) => (p.me ? 'You' : p.name));
  if (ppl.length >= m.people.size && m.people.size > 1) return it.mode === 'anyone' ? 'Anyone' : 'Everyone';
  return (it.mode === 'anyone' && ppl.length > 1 ? 'Anyone of ' : '') + names.join(', ');
}
const entryOf = (it) => {
  const m = F.model();
  const e = F.itemById(it.id);
  return e ? { ...e, done: false, n: 0, target: 1, doneBy: [], mine: it.who.includes(m.me), date: todayKey() } : null;
};
export const openItem = (it) => { const e = entryOf(it); if (e) openFamilyDetails(e); };
/** What this person may see, as { habits, recurring, future }, each [{ it, title, desc }]; null until the household is read. */
export function itemLists() {
  const all = visibleItems();
  if (!all) return null;
  const today = todayKey(), days = weekdayLabels('short'), fmt = getState().settings.timeFormat;
  const row = (it, ...desc) => ({ it, title: it.kind === 'task' ? it.fields.title : it.fields.name, desc: desc.filter(Boolean).join(' · ') });
  const tasks = all.filter((i) => i.kind === 'task');
  return {
    habits: all.filter((i) => i.kind === 'habit').sort((a, b) => a.fields.name.localeCompare(b.fields.name)).map((it) => row(it, whoLine(it), scheduleLabel(it.fields, days))),
    recurring: tasks.filter((i) => isRecurring(i.fields) && F.latestOf(i.id) === i.id).sort((a, b) => a.fields.title.localeCompare(b.fields.title)).map((it) => row(it, whoLine(it), recurrenceLabel(it.fields, days))),
    future: tasks.filter((i) => !isRecurring(i.fields) && i.fields.date >= today).sort((a, b) => a.fields.date.localeCompare(b.fields.date) || (a.fields.time || '99').localeCompare(b.fields.time || '99') || a.fields.title.localeCompare(b.fields.title))
      .map((it) => row(it, fmtDateShort(it.fields.date) + (it.fields.time ? ' ' + fmtTime(it.fields.time, fmt) : ''), whoLine(it))),
  };
}
const line = ({ it, title, desc }) => h('button.set-row.acct-nav.hh-item-row', { type: 'button', dataset: { id: it.id, kind: it.kind }, onclick: () => openItem(it) },
  h('span.set-text', h('span.set-label', title), h('span.set-desc', desc)), icon('chevronRight', { size: 18 }));
const card = (title, rows, id) => h('section.set-group', { id }, title ? h('h2.set-title', title) : null, h('div.card.set-card', rows));
const empty = (text) => h('section.set-group', h('div.card.set-card', h('p.set-desc.pad', { id: 'hh-items-empty' }, text)));

/** The page's nodes (below the Household tabs). */
export function itemsPage() {
  const all = itemLists();
  const out = [];
  if (!all) return [empty('Loading…')];
  out.push(tabs([{ value: 'habits', label: 'Habits' }, { value: 'tasks', label: 'Tasks' }], sub, (v) => { sub = v; ctx.rerender(); }, { label: 'Household items', idPrefix: 'hh-items-tab' }));
  if (sub === 'habits') return [...out, all.habits.length ? card(null, all.habits.map(line), 'hh-habits-list') : empty('No household habits yet.')];
  if (!all.recurring.length && !all.future.length) return [...out, empty('No recurring or upcoming household tasks.')];
  if (all.recurring.length) out.push(card('Recurring', all.recurring.map(line), 'hh-tasks-recurring'));
  if (all.future.length) out.push(card('Upcoming', all.future.map(line), 'hh-tasks-upcoming'));
  return out;
}
