// The household picture: the mark on household rows (a house until an owner sets one) and its editor in Settings › Household.
import { h, toast, openSheet, segmented } from './ui.js';
import { weekStartDay } from './dates.js';
import { icon } from './icons.js';
import { ctx } from './ctx.js';
import * as HH from './household.js';
import { habitIcon } from './habitIcon.js';
import { avatarEl } from './profiles.js';
import { avatarPicker } from './avatarPicker.js';
import { PROFILE_COLORS } from './store.js';

export function hhPic(size, cls = '') {
  const avatar = HH.householdAvatar();
  if (!avatar) return h(`span.hh-house${cls}`, { style: { width: size + 'px', height: size + 'px' } }, icon('home', { size: Math.round(size * 0.5) }));
  const el = avatarEl({ name: HH.householdName() || 'Household', avatar }, size);
  el.classList.add('hh-avatar');
  return el;
}
export const hhMark = () => h('span.task-icon.hh-mark', { 'aria-hidden': 'true' }, hhPic(36));
export const hhHabitMark = (habit) => h('span.task-icon.hh-mark', { 'aria-hidden': 'true' },
  h('span.emoji-bubble.hh-bubble', habitIcon(habit), h('span.hh-badge', hhPic(19))));
export const hhTaskMark = (bubble) => { bubble.classList.add('hh-bubble'); bubble.append(h('span.hh-badge', hhPic(19))); return h('span.task-icon.hh-mark', { 'aria-hidden': 'true' }, bubble); };

export function openPictureEditor(name) {
  const cur = HH.householdAvatar();
  const err = h('p.form-error', { role: 'alert' });
  const pic = avatarPicker(cur || { type: 'emoji', emoji: '', color: PROFILE_COLORS[0] }, { nameOf: () => name, err });
  let busy = false;
  const save = async (avatar) => {
    if (busy) return;
    busy = true; err.textContent = '';
    try {
      await HH.setHouseholdAvatar(avatar);
      sheet.close();
      toast(avatar ? 'Household picture saved.' : 'Household picture removed.');
      ctx.rerender?.();
    } catch (e) { err.textContent = e?.message || 'That picture couldn’t be saved.'; } finally { busy = false; }
  };
  const content = h('div.form.hh-pic-form', h('div.profile-edit-top', pic.preview, h('p.set-desc', 'It marks household tasks and habits for everyone in the household.')), pic.field, err);
  const footer = [
    cur ? h('button.btn.ghost', { type: 'button', id: 'hh-pic-remove', onclick: () => save(null) }, 'Remove') : h('span'),
    h('button.btn.primary', { type: 'button', id: 'hh-pic-save', onclick: () => save(pic.value()) }, 'Save'),
  ];
  const sheet = openSheet({ title: 'Household picture', content, footer, cancel: true });
}
export function hhHead(name, desc, owner) {
  const has = !!HH.householdAvatar();
  return h('div.set-row.hh-head', hhPic(48, '.big'), h('span.set-text', h('span.set-label.hh-name', name), h('span.set-desc', desc),
    owner && !has ? h('span.set-desc', 'Add a picture to mark household tasks and habits.') : null),
  owner ? h('button.btn.ghost.small.hh-photo-btn', { type: 'button', onclick: () => openPictureEditor(name) }, has ? 'Picture…' : 'Add picture') : null);
}

export const DAY_NAMES = ['Sunday', 'Monday'];
/** Week starts on: owners pick it for everyone; members see it. */
export function hhWeekRow(owner) {
  const ws = weekStartDay();
  const label = h('div.set-text', h('span.set-label', 'Week starts on'),
    h('span.set-desc', owner ? 'For everyone’s stats and times-a-week counts, past weeks included.' : 'An owner sets this for the household.'));
  if (!owner) return h('div.set-row.hh-week', label, h('span.set-desc', { id: 'hh-week-day' }, DAY_NAMES[ws]));
  let busy = false;
  const pick = async (v) => {
    if (busy || v === weekStartDay()) return;
    busy = true;
    try {
      await HH.setHouseholdWeekStart(v);
      toast(`Weeks now start on ${DAY_NAMES[v]}.`);
    } catch (e) { toast(e?.message || 'That couldn’t be saved. Try again.'); }
    finally { busy = false; ctx.rerender?.(); }
  };
  return h('div.set-row.hh-week', label, segmented([{ value: 0, label: 'Sun' }, { value: 1, label: 'Mon' }], ws, pick, { label: 'Week starts on', small: true }));
}
