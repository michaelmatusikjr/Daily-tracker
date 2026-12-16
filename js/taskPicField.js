// The task form's Picture field: an emoji (picked from the title until the person chooses one) or a photo, on a color.
import { h } from './ui.js';
import { icon } from './icons.js';
import { autoEmoji, taskEmoji } from './taskEmoji.js';
import { firstGrapheme, habitIcon, hasImageIcon, validIcon, imageSources, blobFromSrc, hasTransparency, processIcon, ICON_MAX_BYTES } from './habitIcon.js';
import { openCropper, srcToCanvas } from './cropper.js';
import { colorSwatch } from './colorPick.js';
import { hhPic } from './householdPhoto.js';

const CHOICES = ['✅', '📞', '✉️', '🛒', '💳', '🧹', '🧺', '🍳', '🦷', '🩺', '💊', '👥', '💻', '📚', '📝', '🏋️', '🚗', '✈️', '🎂', '🙏', '🐕', '🌱', '🔧', '📦', '🎯', '⭐', '❤️'];
export const TASK_COLORS = ['#6366f1', '#8b5cf6', '#ec4899', '#ef4444', '#f97316', '#f59e0b', '#10b981', '#14b8a6', '#0ea5e9', '#64748b'];
const HEX = /^#[0-9a-f]{6}$/i;

/** A task's picture bubble: its photo, else its emoji (chosen or from the title), else a checklist tile, on its color. */
export function taskBubble(t) {
  const e = taskEmoji(t);
  const el = hasImageIcon(t) ? h('span.emoji-bubble.task-pic', habitIcon({ icon: t.icon, emoji: e || '✅', name: t.title }))
    : e ? h('span.emoji-bubble.task-pic', e) : h('span.task-pic.tile', icon('checklist', { size: 20 }));
  if (HEX.test(t?.color || '')) { el.style.setProperty('--c', t.color); el.classList.add('colored'); }
  return el;
}

/** `household`: until a picture or a color is chosen, a household task shows the household picture. */
export function picField(initial, title, initialColor = null, { household = false, photo = null } = {}) {
  let chosen = initial || '', color = HEX.test(initialColor || '') ? initialColor : '', open = false, hh = household;
  let img = validIcon(photo);
  const preview = h('span.pic-preview-slot', { 'aria-hidden': 'true' });
  const status = h('span.pic-status');
  const grid = h('div.emoji-grid', { role: 'radiogroup', 'aria-label': 'Picture' });
  const custom = h('input.input.narrow', { type: 'text', maxlength: 8, placeholder: '🙂', 'aria-label': 'Your own emoji', value: chosen && !CHOICES.includes(chosen) ? chosen : '' });
  const colors = h('div.swatches.pic-colors', { role: 'radiogroup', 'aria-label': 'Background color' });
  const note = h('p.field-hint.icon-status', { role: 'status', 'aria-live': 'polite' });
  const say = (m) => { note.textContent = m; };
  const pick = (e) => { chosen = e; img = null; if (e !== custom.value) custom.value = ''; render(); };
  const useImage = async (src, label = 'Photo') => {
    say('Processing…');
    try {
      const blob = typeof src === 'string' ? await blobFromSrc(src) : src;
      // A Genmoji or sticker stays whole on the color; a photo is positioned and fills the picture.
      const data = await hasTransparency(blob) ? await processIcon(blob)
        : await openCropper(blob, { size: 160, quality: 0.85, title: 'Adjust photo', shape: 'square', maxBytes: ICON_MAX_BYTES });
      if (!data) { say('No photo chosen.'); return; }
      img = { type: 'image', data };
      render();
      say(`${label} set as the picture.`);
    } catch (e) { say(e.message || 'That image couldn’t be used.'); }
  };
  const adjust = async () => {
    if (!img) return;
    say('');
    try {
      const jpeg = img.data.startsWith('data:image/jpeg');
      const data = await openCropper(await srcToCanvas(img.data), jpeg
        ? { size: 160, quality: 0.85, title: 'Adjust photo', shape: 'square', maxBytes: ICON_MAX_BYTES }
        : { size: 128, title: 'Adjust photo', shape: 'square', maxBytes: ICON_MAX_BYTES, transparent: true });
      if (data) { img = { type: 'image', data }; render(); say('Photo adjusted.'); }
    } catch (e) { say(e.message || 'That image couldn’t be used.'); }
  };
  const { pasteBox, fileInput } = imageSources({ onImage: useImage, onEmoji: (v) => { custom.value = v; pick(v); say(`${v} set as the picture.`); }, onMessage: say });
  const adjustBtn = h('button.btn.secondary.small.pic-photo-adjust', { type: 'button', onclick: adjust }, icon('rotate', { size: 16 }), 'Scale / rotate');
  const removeBtn = h('button.link-btn.pic-photo-remove', { type: 'button', onclick: () => { img = null; render(); say('Photo removed.'); } }, 'Remove photo');
  const more = h('div.pic-more', grid, h('div.recur-extra.inline', h('span', 'Or type your own'), custom),
    h('p.field-label', 'Photo or Genmoji'), pasteBox,
    h('div.icon-adjust-row', h('button.btn.secondary.small.pic-photo-btn', { type: 'button', onclick: () => fileInput.click() }, icon('upload', { size: 16 }), 'Choose photo…'), fileInput, adjustBtn, removeBtn),
    note, h('p.field-label.pic-color-label', 'Background color'), colors);
  const toggle = h('button.link-btn.pic-toggle', { type: 'button', 'aria-controls': 'task-pic-more', onclick: () => { open = !open; render(); } });
  more.id = 'task-pic-more';
  const setColor = (c) => { color = c; render(); };
  const showColor = (c) => { const b = preview.querySelector('.task-pic'); if (b) { b.style.setProperty('--c', c); b.classList.add('colored'); } };
  const own = colorSwatch({ value: color && !TASK_COLORS.includes(color) ? color : '#7c3aed', checked: false, label: 'Custom color', onPreview: showColor, onRestore: () => render(), onCommit: setColor });
  function render() {
    const auto = autoEmoji(title.value);
    const hhShown = hh && !chosen && !color && !img;
    const bubble = taskBubble({ title: title.value, emoji: chosen || undefined, color: color || undefined, icon: img || undefined });
    bubble.classList.add('pic-preview');
    preview.replaceChildren(hhShown ? hhPic(44) : bubble);
    status.textContent = hhShown ? 'The household picture shows until you choose one'
      : img ? 'Your photo' : chosen ? 'Your pick' : auto ? 'Picked from the title' : 'Picked from the title when a word fits';
    toggle.textContent = open ? 'Done' : 'Change';
    toggle.setAttribute('aria-expanded', String(open));
    more.hidden = !open;
    adjustBtn.hidden = removeBtn.hidden = !img;
    grid.replaceChildren(
      h('button.emoji-btn.pic-auto', { type: 'button', role: 'radio', 'aria-checked': String(!chosen && !img), onclick: () => pick('') }, 'Auto'),
      ...CHOICES.map((c) => h('button.emoji-btn', { type: 'button', role: 'radio', 'aria-checked': String(!img && c === chosen), 'aria-label': c, onclick: () => pick(c) }, c)));
    const isOwn = !!color && !TASK_COLORS.includes(color);
    own.setAttribute('aria-checked', String(isOwn)); own.dataset.checked = String(isOwn);
    colors.replaceChildren(
      h('button.swatch.pic-color-default', { type: 'button', role: 'radio', 'aria-checked': String(!color), 'aria-label': 'Default color', title: 'Default color', style: { '--c': 'var(--accent)' }, onclick: () => setColor('') }),
      ...TASK_COLORS.map((c) => h('button.swatch', { type: 'button', role: 'radio', 'aria-checked': String(c === color), 'aria-label': c, style: { '--c': c }, onclick: () => setColor(c) })),
      own);
  }
  custom.addEventListener('input', () => { const v = firstGrapheme(custom.value.trim()); if (v) { chosen = v; img = null; render(); } });
  title.addEventListener('input', () => { if (!chosen && !img) render(); });
  render();
  return {
    el: h('div.field.pic-field', h('span.field-label', 'Picture'), h('div.pic-row', preview, status, toggle), more),
    value: () => chosen || undefined,
    color: () => color || undefined,
    photo: () => (img ? { type: 'image', data: img.data } : undefined),
    setHousehold: (b) => { if (hh !== !!b) { hh = !!b; render(); } },
  };
}
