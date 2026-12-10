// Rows for family items (households stage 3): in Today's normal list and its "Anyone can do" group (the type bar says Family
// for Family items, #172 item 9). All text goes in as text nodes (h() children). Ticks go through js/family.js (records in the household spaces).
import { h, ring } from '../ui.js';
import { icon } from '../icons.js';
import { getState } from '../store.js';
import { habitIcon } from '../habitIcon.js';
import { attachMenu } from '../itemMenu.js';
import { openTaskForm, openHabitForm } from '../forms.js';
import { fmtTime, fmtDuration } from '../dates.js';
import { recurrenceLabel, isRecurring } from '../logic.js';
import { weekdayLabels } from '../dates.js';
import * as F from '../family.js';
import { doneAvatars, doneByText, personAvatar } from '../assignUi.js';
import { thankMenuItem } from '../thanks.js';

const nameOf = (e) => (e.kind === 'task' ? e.item.title : e.item.name);
/** Owners edit a family item in the same form as any task / habit. */
export function editEntry(e) {
  if (!F.isOwner()) return;
  const live = F.itemById(e.id) || e;
  const full = { ...e, ...live };
  if (e.kind === 'task') openTaskForm(full.item, {}, { family: full }); else openHabitForm(full.item, { family: full });
}
/** The press-and-hold menu: owners can edit and delete; the person (or an owner) can check it off. */
export function familyMenu(e) {
  const items = [];
  if (F.canTick(e)) items.push({ label: e.done ? 'Mark not done' : 'Mark done', icon: e.done ? 'undo' : 'check', run: () => F.setCount(e, e.done ? 0 : e.target) });
  items.push({ label: 'View details', icon: 'eye', run: async () => (await import('../familyDetails.js')).openFamilyDetails(e) }); // #169: owners follow a task here
  const thx = thankMenuItem(e); // done by someone else: "Send a thank you"
  if (thx) items.push(thx);
  if (F.isOwner()) {
    items.push({ label: 'Edit', icon: 'edit', run: () => editEntry(e) });
    items.push({ label: 'Delete', icon: 'trash', danger: true, run: () => F.deleteItem(e) });
  }
  return items.length ? { title: nameOf(e), items } : null;
}
/** The people an assigned-to-others entry is for (avatars). */
function whoAvatars(e) {
  const list = e.who.map((a) => F.personOf(a)).filter(Boolean);
  return h('span.meta.family-who', { 'aria-label': `For ${list.map((p) => p.name).join(', ')}`, role: 'img' }, list.map((p) => personAvatar(p, 18)));
}
/** "Maddie's turn" (Take turns), plus "done by Sam" once it is done by someone else. */
export function turnText(e) {
  const t = F.personOf(e.turn);
  const by = e.done && e.doneBy?.length ? F.personOf(e.doneBy[0]) : null;
  const doer = by && by.aid !== e.turn ? `, done by ${by.me ? 'you' : by.name}` : '';
  return h('span.meta.family-turn', { title: 'Taking turns' }, icon('repeat', { size: 13 }), `${t ? (t.me ? 'Your' : t.name + '’s') : 'Someone’s'} turn${doer}`);
}
/** One family row. `timed`: its start time sits in a rail like timed tasks. */
export function familyRow(e, { timed = false } = {}) {
  const st = getState();
  const fmt = st.settings.timeFormat;
  const f = e.item;
  const canTick = F.canTick(e);
  // #172 item 9: the row's type bar says Family (Anyone / Take turns) or Task / Habit (Everyone separately, Only): no extra tag here.
  const meta = [];
  if (e.mode === 'everyone') meta.push(doneAvatars(e.doneBy));
  else if (e.mode === 'anyone' && e.done && e.doneBy.length) meta.push(e.also ? doneByText(e) : doneAvatars(e.doneBy));
  else if (e.mode === 'rotate') meta.push(turnText(e));
  if (!e.mine && e.mode !== 'rotate') meta.push(whoAvatars(e));
  if (e.kind === 'task') {
    if (f.time && !timed) meta.push(h('span.meta', icon('clock', { size: 13 }), fmtTime(f.time, fmt)));
    if (f.duration) meta.push(h('span.meta', icon('clock', { size: 13 }), fmtDuration(f.duration)));
    if (isRecurring(f)) meta.push(h('span.meta', icon('repeat', { size: 13 }), recurrenceLabel(f, weekdayLabels('short'))));
  } else {
    if (f.goal?.type === 'count') meta.push(h('span.meta', `${e.n}/${e.target}${f.goal.unit ? ' ' + f.goal.unit : ''}`));
    if (f.target && !timed) meta.push(h('span.meta', icon('clock', { size: 13 }), `by ${fmtTime(f.target, fmt)}`));
  }
  const title = nameOf(e);
  const open = F.isOwner() ? () => editEntry(e) : null;
  const main = h('button.task-main', { type: 'button', onclick: open, 'aria-label': open ? `Edit “${title}”` : `${title}, a family item`, 'aria-disabled': open ? null : 'true' },
    h('span.task-title-row', e.kind === 'habit' ? h('span.emoji-bubble.small', { 'aria-hidden': 'true' }, habitIcon(f)) : null, h('span.task-title', title)),
    h('span.task-meta', meta.filter(Boolean)));
  const label = e.done ? `Mark “${title}” as not done` : `Complete “${title}”`;
  let control;
  if (e.kind === 'habit' && f.goal?.type === 'count') {
    control = h(`button.habit-count${e.done ? '.done' : ''}`, { type: 'button', style: { '--c': f.color }, disabled: !canTick, 'aria-label': `${title}: ${e.n} of ${e.target}. Tap to add one.`, onclick: () => F.tap(e) },
      ring(e.n / e.target, { size: 46, stroke: 4, color: f.color }),
      h('span.count-label', e.done ? icon('check', { size: 18 }) : h('span', h('b', String(e.n)), h('small', `/${e.target}`))));
  } else {
    control = h(`button.habit-check.check${e.done ? '.done' : ''}`, { type: 'button', style: { '--c': e.kind === 'habit' ? f.color : 'var(--accent)' }, 'aria-pressed': String(e.done), disabled: !canTick, 'aria-label': label, onclick: () => F.tap(e) }, icon('check', { size: 22 }));
  }
  const row = h(`li.task.family-row${e.done ? '.done' : ''}${timed ? '.timed' : ''}`, { dataset: { id: e.id, kind: 'family' } }, main, control);
  if (e.kind === 'habit') row.style.setProperty('--c', f.color);
  attachMenu(row, () => familyMenu(e), main);
  return row;
}
