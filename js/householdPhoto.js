// The household photo: the mark on household rows (a house until an owner sets one) and its row in Settings › Household.
import { h, toast, choose } from './ui.js';
import { icon } from './icons.js';
import { ctx } from './ctx.js';
import * as HH from './household.js';
import { habitIcon } from './habitIcon.js';
import { processPhoto } from './profiles.js';

const pic = (cls, size) => { const src = HH.householdPhoto(); return src ? h(`img.hh-photo${cls}`, { src, alt: '', draggable: 'false' }) : h(`span.hh-house${cls}`, icon('home', { size })); };
/** The leading picture of a household task (same slot as a task's picture). */
export const hhMark = () => h('span.task-icon.hh-mark', { 'aria-hidden': 'true' }, pic('', 18));
/** A household habit keeps its own picture, with the household photo as a small badge. */
export function hhHabitMark(habit) {
  const src = HH.householdPhoto();
  return h('span.task-icon.hh-mark', { 'aria-hidden': 'true' }, h('span.emoji-bubble.hh-bubble', habitIcon(habit),
    h(`span.hh-badge${src ? '.has-photo' : ''}`, src ? h('img', { src, alt: '', draggable: 'false' }) : icon('home', { size: 11 }))));
}

async function pickPhoto() {
  const input = h('input', { type: 'file', accept: 'image/*' });
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      await HH.setHouseholdPhoto(await processPhoto(file, 128));
      toast('Household photo saved.');
    } catch (e) { toast(e?.message || 'That photo couldn’t be saved.'); }
    ctx.rerender?.();
  });
  input.click();
}
async function photoMenu() {
  if (!HH.householdPhoto()) return pickPhoto();
  const v = await choose('Household photo', 'It marks household tasks and habits for everyone in the household.',
    [{ label: 'Choose a new photo', value: 'new', style: 'primary' }, { label: 'Remove the photo', value: 'remove' }]);
  if (v === 'new') return pickPhoto();
  if (v !== 'remove') return;
  try { await HH.setHouseholdPhoto(null); toast('Household photo removed.'); } catch (e) { toast(e?.message || 'That couldn’t be changed.'); }
  ctx.rerender?.();
}
/** Settings › Household's top row: the photo, the name and your role; owners can add or change the photo. */
export function hhHead(name, desc, owner) {
  const has = !!HH.householdPhoto();
  return h('div.set-row.hh-head', pic('.big', 24), h('span.set-text', h('span.set-label.hh-name', name), h('span.set-desc', desc),
    owner && !has ? h('span.set-desc', 'Add a photo to mark household tasks and habits.') : null),
  owner ? h('button.btn.ghost.small.hh-photo-btn', { type: 'button', onclick: photoMenu }, has ? 'Photo…' : 'Add photo') : null);
}
