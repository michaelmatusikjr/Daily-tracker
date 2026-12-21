// Today's Missed and Done groups; un-checking sends an item back.
import { h, sectionHead } from '../ui.js';
import { icon } from '../icons.js';
import { ctx } from '../ctx.js';
import { isRecurring } from '../logic.js';
import { fmtTime } from '../dates.js';
import { attachMenu, habitMenu, taskMenu, showMenu } from '../itemMenu.js';
import { habitIcon } from '../habitIcon.js';
import { openTaskView } from '../taskView.js';
import { doersOf } from '../family.js';

export function missedSection(st, k, { missedTasks, missedHabits }) {
  const n = missedTasks.length + missedHabits.length;
  if (!n) return null;
  const fmt = st.settings.timeFormat;
  const list = h('ul.tasks.mc-list.missed-list');
  for (const hb of missedHabits) {
    const btn = h('button.missed-item', { type: 'button', style: { '--c': hb.color }, onclick: () => { const m = habitMenu(hb.id, k); if (m) showMenu(m.title, m.items, { mode: 'touch' }); } },
      h('span.emoji-bubble.small', { 'aria-hidden': 'true' }, habitIcon(hb)), h('span.missed-name', hb.name), h('span.muted.small', 'Marked missed'));
    const li = h('li.missed-row', { dataset: { id: hb.id, kind: 'habit' } }, btn);
    attachMenu(li, () => habitMenu(hb.id, k), btn);
    list.append(li);
  }
  for (const t of missedTasks) {
    const btn = h('button.missed-item', { type: 'button', onclick: () => openTaskView(t.id, k) },
      h('span.missed-dash', { 'aria-hidden': 'true' }, '–'), h('span.missed-name', t.title), h('span.muted.small', (t.missedDates?.[k] ? 'Marked missed' : 'Missed') + (t.time ? ' · ' + fmtTime(t.time, fmt) : '')));
    const li = h('li.missed-row', { dataset: { id: t.id, kind: 'task' } }, btn);
    attachMenu(li, () => taskMenu(t.id, k), btn);
    list.append(li);
  }
  return h('section.section.missed-section', { 'aria-label': 'Missed' }, sectionHead('Missed', h('span.muted.small', String(n)), 'alert'), list);
}

/** rowOf(x) builds the ordinary row for { kind, item } (kind task, habit or family) so a done item looks like it did, crossed out. */
export function doneSection(k, { doneTasks, doneHabits, doneFamily = [] }, rowOf) {
  const n = doneTasks.length + doneHabits.length + doneFamily.length;
  if (!n) return null;
  const at = (x) => (x.kind === 'family' ? Math.max(0, ...doersOf(x.item).map((d) => d.at))
    : x.kind === 'task' ? (isRecurring(x.item) ? x.item.doneAt?.[k] : x.item.completedAt) : x.item.doneAt?.[k]) || 0;
  const done = [...doneTasks.map((t) => ({ kind: 'task', item: t })), ...doneHabits.map((hb) => ({ kind: 'habit', item: hb })), ...doneFamily.map((e) => ({ kind: 'family', item: e }))]
    .sort((a, b) => at(a) - at(b) || (a.item.order || 0) - (b.item.order || 0));
  const list = h('ul.tasks.mc-list.done-list', { id: 'done-list' }, done.map(rowOf));
  const open = !!ctx.ui.doneOpen;
  list.hidden = !open;
  const chev = h('span.mc-chev', { 'aria-hidden': 'true' }, icon('chevronDown', { size: 16 }));
  const toggle = h('button.mc-toggle', { type: 'button', id: 'done-toggle', 'aria-expanded': String(open), 'aria-controls': 'done-list', onclick: () => {
    ctx.ui.doneOpen = list.hidden; // what the screen shows now decides (a sheet may have collapsed it)
    list.hidden = !ctx.ui.doneOpen;
    toggle.setAttribute('aria-expanded', String(ctx.ui.doneOpen));
  } }, sectionHead('Done', h('span.muted.small', String(n), ' ', chev), 'check'));
  return h('section.section.done-section', { 'aria-label': 'Done' }, toggle, list);
}
