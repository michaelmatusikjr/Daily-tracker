// Settings › Household › Habits & Tasks (#171.5): the household's items in two sub-tabs. Habits: all of them. Tasks: the recurring
// ones first, then future one-off tasks by date. Owners see every household item; members their own plus open ones (the same
// rule as History). Where a rotation exists (mode 'rotate', #171.9) its people are listed in turn order (the order of `who`).
// Tapping a line opens the item's details card. All text goes through h().
import { h, tabs } from './ui.js';
import { icon } from './icons.js';
import { ctx } from './ctx.js';
import * as F from './family.js';
import { todayKey, fmtDateShort, fmtTime, weekdayLabels } from './dates.js';
import { isRecurring, recurrenceLabel, scheduleLabel } from './logic.js';
import { getState } from './store.js';
import { sortPeople } from './householdOrder.js';
import { openFamilyDetails } from './familyDetails.js';

let sub = 'habits'; // 'habits' | 'tasks' (kept while the page is open)
export const resetItems = () => { sub = 'habits'; };

/** The household items this person may see: owners all; members the ones assigned to them and the ones they may check off (`also`). */
export function visibleItems() {
  const m = F.model();
  if (!m) return null;
  const owner = m.role === 'owner';
  return [...m.items.values()].filter((it) => owner || it.who.includes(m.me) || F.helps(it, m.me));
}
/** Who an item is for, as one line: a rotation in turn order (hook for #171.9), else this person's own people order. */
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
function line(it, desc) {
  const f = it.fields;
  const title = it.kind === 'task' ? f.title : f.name;
  return h('button.set-row.acct-nav.hh-item-row', { type: 'button', dataset: { id: it.id, kind: it.kind }, onclick: () => { const e = entryOf(it); if (e) openFamilyDetails(e); } },
    h('span.set-text', h('span.set-label', title), h('span.set-desc', desc)), icon('chevronRight', { size: 18 }));
}
const card = (title, rows, id) => h('section.set-group', { id }, title ? h('h2.set-title', title) : null, h('div.card.set-card', rows));
const empty = (text) => h('section.set-group', h('div.card.set-card', h('p.set-desc.pad', { id: 'hh-items-empty' }, text)));

/** The page's nodes (below the Household tabs). */
export function itemsPage() {
  const all = visibleItems();
  const fmt = getState().settings.timeFormat;
  const out = [];
  if (!all) return [empty('Loading…')];
  out.push(tabs([{ value: 'habits', label: 'Habits' }, { value: 'tasks', label: 'Tasks' }], sub, (v) => { sub = v; ctx.rerender(); }, { label: 'Household items', idPrefix: 'hh-items-tab' }));
  const days = weekdayLabels('short');
  if (sub === 'habits') {
    const habits = all.filter((i) => i.kind === 'habit').sort((a, b) => a.fields.name.localeCompare(b.fields.name));
    if (!habits.length) return [...out, empty('No household habits yet.')];
    out.push(card(null, habits.map((it) => line(it, [whoLine(it), scheduleLabel(it.fields, days)].filter(Boolean).join(' · '))), 'hh-habits-list'));
    return out;
  }
  const today = todayKey();
  const tasks = all.filter((i) => i.kind === 'task');
  const recurring = tasks.filter((i) => isRecurring(i.fields)).sort((a, b) => a.fields.title.localeCompare(b.fields.title));
  const future = tasks.filter((i) => !isRecurring(i.fields) && i.fields.date >= today).sort((a, b) => a.fields.date.localeCompare(b.fields.date) || (a.fields.time || '99').localeCompare(b.fields.time || '99') || a.fields.title.localeCompare(b.fields.title));
  if (!recurring.length && !future.length) return [...out, empty('No recurring or upcoming household tasks.')];
  if (recurring.length) out.push(card('Recurring', recurring.map((it) => line(it, [whoLine(it), recurrenceLabel(it.fields, days)].filter(Boolean).join(' · '))), 'hh-tasks-recurring'));
  if (future.length) out.push(card('Upcoming', future.map((it) => line(it, [fmtDateShort(it.fields.date) + (it.fields.time ? ' ' + fmtTime(it.fields.time, fmt) : ''), whoLine(it)].join(' · '))), 'hh-tasks-upcoming'));
  return out;
}
