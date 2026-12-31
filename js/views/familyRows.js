// Rows for family items (households stage 3). Ticks go through js/family.js.
import { h, ring } from '../ui.js';
import { icon } from '../icons.js';
import { getState } from '../store.js';
import { habitIcon } from '../habitIcon.js';
import { attachMenu, pickOneDay } from '../itemMenu.js';
import { openTaskForm, openHabitForm } from '../forms.js';
import { fmtTime, fmtDuration, todayKey } from '../dates.js';
import { recurrenceLabel, isRecurring, lateState } from '../logic.js';
import { weekdayLabels } from '../dates.js';
import * as F from '../family.js';
import * as W from '../watch.js';
import { doneAvatars, doneByText, personAvatar } from '../assignUi.js';
import { thankMenuItem } from '../thanks.js';
import { canFamHandOff, openFamilyHandOff } from '../famHandOff.js';
import { askWho, checkOff, openWhoDid } from '../whoDid.js';
import { deleteFamily, canMoveFamilyDay, moveFamilyDay } from '../repeatDelete.js';
import { taskPic, taskBubble, whenTag, weekMeta, lateLabel } from './widgets.js';
import { hhMark, hhHabitMark, hhTaskMark } from '../householdPhoto.js';

const nameOf = (e) => (e.kind === 'task' ? e.item.title : e.item.name);
/** Owners edit a family item in the same form as any task / habit. */
export function editEntry(e) {
  if (!F.isOwner()) return;
  const live = F.itemById(F.latestOf(e.id)) || e; // from a past day, too: what it is from now on
  const full = { ...e, ...live };
  if (e.kind === 'task') openTaskForm(full.item, {}, { family: full }); else openHabitForm(full.item, { family: full });
}
/** As on your own times-a-week habits. */
export const weekLeft = (e) => (e.left ? `${e.left} left this week` : 'Done for this week ✓');
const openDetails = async (e) => (await import('../familyDetails.js')).openFamilyDetails(e);
export function familyMenu(e) {
  const items = [];
  if (askWho(e).length) items.push({ label: 'Mark complete', icon: 'check', run: () => openWhoDid(e) });
  else if (F.canTick(e) && (!e.done || F.canUntick(e))) items.push({ label: e.done ? 'Mark not done' : 'Mark done', icon: e.done ? 'undo' : 'check', run: () => (e.done || e.kind !== 'task' ? F.setCount(e, e.done ? 0 : e.target) : checkOff(e, e.target, nameOf(e))) });
  items.push({ label: 'View details', icon: 'eye', run: () => openDetails(e) }); // #169: owners follow a task here
  const thx = thankMenuItem(e);
  if (thx) items.push(thx);
  if (canFamHandOff(e)) items.push({ label: 'Hand off…', icon: 'user', run: () => openFamilyHandOff(e) });
  if (F.isOwner()) {
    items.push({ label: 'Edit', icon: 'edit', run: () => editEntry(e) });
    if (canMoveFamilyDay(e)) items.push({ label: 'Move just this one…', icon: 'calendar', run: () => pickOneDay(e.item.title, e.date || todayKey(), (date) => moveFamilyDay(e, date)) });
    // What owners had on these rows in the old Household tab (js/householdTab.js does the work).
    const others = e.who.some((a) => a !== F.model()?.me), day = e.date || todayKey();
    const hhRow = async () => { const T = await import('../householdTab.js'); return [T, T.rowOf(e, day)]; };
    if (others && e.kind === 'task' && e.mode === 'everyone' && day <= todayKey()) items.push({ label: 'Check off for…', icon: 'check', run: async () => { const [T, r] = await hhRow(); T.openCheckForPicker(r); } });
    if (others && !e.done && W.available()) items.push({ label: 'Nudge…', icon: 'bell', run: async () => { const [T, r] = await hhRow(); T.openNudgePicker(r); } });
    items.push({ label: e.kind === 'task' && isRecurring(e.item) ? 'Delete…' : 'Delete', icon: 'trash', danger: true, run: () => deleteFamily(e) });
  }
  return items.length ? { title: nameOf(e), items } : null;
}
/** The people an assigned-to-others entry is for (avatars). */
function whoAvatars(e) {
  const list = e.who.map((a) => F.personOf(a)).filter(Boolean);
  return h('span.meta.family-who', { 'aria-label': `For ${list.map((p) => p.name).join(', ')}`, role: 'img' }, list.map((p) => personAvatar(p, 24)));
}
/** Take turns: the rotation icon, that person's avatar and "Maddie's turn", plus "done by Sam" once someone else did it. */
export function turnText(e) {
  const t = F.personOf(e.turn);
  const by = e.done && e.doneBy?.length ? F.personOf(e.doneBy[0]) : null;
  const doer = by && by.aid !== e.turn ? `, done by ${by.me ? 'you' : by.name}` : '';
  return h('span.meta.family-turn', { title: 'Taking turns' }, icon('repeat', { size: 13 }), t ? personAvatar(t, 20) : null,
    h('span.family-turn-text', `${t ? (t.me ? 'Your' : t.name + '’s') : 'Someone’s'} turn${doer}`));
}
/** The row's leading picture: the household mark on household items, else the item's own picture. */
export function leadPic(kind, item, household) {
  if (household && kind === 'task' && (item.emoji || item.color || item.icon)) return hhTaskMark(taskBubble(item));
  if (household) return kind === 'habit' ? hhHabitMark(item) : hhMark();
  return kind === 'habit' ? h('span.task-icon', { 'aria-hidden': 'true' }, h('span.emoji-bubble', habitIcon(item))) : taskPic(item);
}
/** One family row. `timed`: a Schedule row, its time first under the title. */
export function familyRow(e, { timed = false, draggable = false, carried = false } = {}) {
  const st = getState();
  const fmt = st.settings.timeFormat;
  const f = e.item;
  const canTick = F.canTick(e) && (!e.done || F.canUntick(e)); // done by someone else: only they or an owner can undo it
  const meta = [];
  if (e.mode === 'everyone') meta.push(doneAvatars(e.doneBy));
  else if (e.mode === 'anyone' && e.done && e.doneBy.length) meta.push(e.also ? doneByText(e) : doneAvatars(e.doneBy));
  else if (e.mode === 'rotate') meta.push(turnText(e));
  if (!e.mine && e.mode !== 'rotate') meta.push(whoAvatars(e));
  const time = e.time !== undefined ? e.time : e.kind === 'task' ? f.time : f.goal?.type === 'none' ? null : f.target;
  const late = carried ? null : lateState(e, time, e.date);
  if (late) meta.unshift(lateLabel(timed ? time : null, fmt, late === 'late' ? 'Late' : 'Missed'));
  else if (timed) meta.unshift(whenTag(time, fmt, e.kind === 'habit'));
  if (e.kind === 'task') {
    if (f.time && !timed) meta.push(h('span.meta', icon('clock', { size: 13 }), fmtTime(f.time, fmt)));
    if (f.duration) meta.push(h('span.meta', icon('clock', { size: 13 }), fmtDuration(f.duration)));
    if (isRecurring(f) && !e.week) meta.push(h('span.meta', icon('repeat', { size: 13 }), recurrenceLabel(f, weekdayLabels('short'))));
    weekMeta(meta, e.week);
  } else {
    if (f.goal?.type === 'count') meta.push(h('span.meta', `${e.n}/${e.target}${f.goal.unit ? ' ' + f.goal.unit : ''}`));
    if (e.left !== undefined) meta.push(h('span.meta', weekLeft(e)));
    if (time && !timed) meta.push(h('span.meta', icon('clock', { size: 13 }), `by ${fmtTime(time, fmt)}`));
  }
  const title = nameOf(e);
  const main = h('button.task-main', { type: 'button', onclick: () => openDetails(e), 'aria-label': `Open “${title}”` },
    h('span.task-title-row', h('span.task-title', title)),
    h('span.task-meta', meta.filter(Boolean)));
  const label = e.done ? `Mark “${title}” as not done` : `Complete “${title}”`;
  let control;
  if (e.kind === 'habit' && f.goal?.type === 'count') {
    control = h(`button.habit-count${e.done ? '.done' : ''}`, { type: 'button', style: { '--c': f.color }, disabled: !canTick, 'aria-label': `${title}: ${e.n} of ${e.target}. Tap to add one.`, onclick: () => F.tap(e) },
      ring(e.n / e.target, { size: 46, stroke: 4, color: f.color }),
      h('span.count-label', e.done ? icon('check', { size: 18 }) : h('span', h('b', String(e.n)), h('small', `/${e.target}`))));
  } else {
    control = h(`button.habit-check.check${e.done ? '.done' : ''}`, { type: 'button', style: { '--c': e.kind === 'habit' ? f.color : 'var(--accent)' }, 'aria-pressed': String(e.done), disabled: !canTick, 'aria-label': label, onclick: () => (e.kind === 'task' && !e.done ? checkOff(e, e.target, title) : F.tap(e)) }, icon('check', { size: 22 }));
  }
  const row = h(`li.task.family-row${e.done ? '.done' : ''}${timed ? '.timed' : ''}${late ? '.late' : ''}${F.weekMet(e) ? '.week-done' : ''}`, { dataset: { id: e.id, kind: 'family', title } }, leadPic(e.kind, f, F.isFamily(e)), main, control,
    draggable ? h('button.drag-handle', { type: 'button', 'data-fk': 'dh-' + e.id, 'aria-label': `Reorder “${title}” (use arrow keys)` }, icon('grip', { size: 18 })) : null);
  if (e.kind === 'habit') row.style.setProperty('--c', f.color);
  attachMenu(row, () => familyMenu(e), main);
  return row;
}
