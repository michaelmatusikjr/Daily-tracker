// The task form's Picture field: an emoji (picked from the title until the person chooses one) on a color.
import { h } from './ui.js';
import { icon } from './icons.js';
import { autoEmoji } from './taskEmoji.js';
import { firstGrapheme } from './habitIcon.js';
import { colorSwatch } from './colorPick.js';
import { hhPic } from './householdPhoto.js';

const CHOICES = ['✅', '📞', '✉️', '🛒', '💳', '🧹', '🧺', '🍳', '🦷', '🩺', '💊', '👥', '💻', '📚', '📝', '🏋️', '🚗', '✈️', '🎂', '🙏', '🐕', '🌱', '🔧', '📦', '🎯', '⭐', '❤️'];
export const TASK_COLORS = ['#6366f1', '#8b5cf6', '#ec4899', '#ef4444', '#f97316', '#f59e0b', '#10b981', '#14b8a6', '#0ea5e9', '#64748b'];
const HEX = /^#[0-9a-f]{6}$/i;

/** `household`: until an emoji or a color is chosen, a household task shows the household picture. */
export function picField(initial, title, initialColor = null, { household = false } = {}) {
  let chosen = initial || '', color = HEX.test(initialColor || '') ? initialColor : '', open = false, hh = household;
  const preview = h('span.pic-preview-slot', { 'aria-hidden': 'true' });
  const status = h('span.pic-status');
  const grid = h('div.emoji-grid', { role: 'radiogroup', 'aria-label': 'Picture' });
  const custom = h('input.input.narrow', { type: 'text', maxlength: 8, placeholder: '🙂', 'aria-label': 'Your own emoji', value: chosen && !CHOICES.includes(chosen) ? chosen : '' });
  const colors = h('div.swatches.pic-colors', { role: 'radiogroup', 'aria-label': 'Background color' });
  const more = h('div.pic-more', grid, h('div.recur-extra.inline', h('span', 'Or type your own'), custom),
    h('p.field-label.pic-color-label', 'Background color'), colors);
  const toggle = h('button.link-btn.pic-toggle', { type: 'button', 'aria-controls': 'task-pic-more', onclick: () => { open = !open; render(); } });
  more.id = 'task-pic-more';
  const pick = (e) => { chosen = e; if (e !== custom.value) custom.value = ''; render(); };
  const setColor = (c) => { color = c; render(); };
  const showColor = (c) => { const b = preview.querySelector('.task-pic'); if (b) { b.style.setProperty('--c', c); b.classList.add('colored'); } };
  const own = colorSwatch({ value: color && !TASK_COLORS.includes(color) ? color : '#7c3aed', checked: false, label: 'Custom color', onPreview: showColor, onRestore: () => render(), onCommit: setColor });
  function render() {
    const auto = autoEmoji(title.value), e = chosen || auto;
    const hhShown = hh && !chosen && !color;
    const bubble = e ? h('span.emoji-bubble.task-pic.pic-preview', e) : h('span.task-pic.tile.pic-preview', icon('checklist', { size: 20 }));
    if (color) { bubble.style.setProperty('--c', color); bubble.classList.add('colored'); }
    preview.replaceChildren(hhShown ? hhPic(44) : bubble);
    status.textContent = hhShown ? 'The household picture shows until you choose one'
      : chosen ? 'Your pick' : auto ? 'Picked from the title' : 'Picked from the title when a word fits';
    toggle.textContent = open ? 'Done' : 'Change';
    toggle.setAttribute('aria-expanded', String(open));
    more.hidden = !open;
    grid.replaceChildren(
      h('button.emoji-btn.pic-auto', { type: 'button', role: 'radio', 'aria-checked': String(!chosen), onclick: () => pick('') }, 'Auto'),
      ...CHOICES.map((c) => h('button.emoji-btn', { type: 'button', role: 'radio', 'aria-checked': String(c === chosen), 'aria-label': c, onclick: () => pick(c) }, c)));
    const isOwn = !!color && !TASK_COLORS.includes(color);
    own.setAttribute('aria-checked', String(isOwn)); own.dataset.checked = String(isOwn);
    colors.replaceChildren(
      h('button.swatch.pic-color-default', { type: 'button', role: 'radio', 'aria-checked': String(!color), 'aria-label': 'Default color', title: 'Default color', style: { '--c': 'var(--accent)' }, onclick: () => setColor('') }),
      ...TASK_COLORS.map((c) => h('button.swatch', { type: 'button', role: 'radio', 'aria-checked': String(c === color), 'aria-label': c, style: { '--c': c }, onclick: () => setColor(c) })),
      own);
  }
  custom.addEventListener('input', () => { const v = firstGrapheme(custom.value.trim()); if (v) { chosen = v; render(); } });
  title.addEventListener('input', () => { if (!chosen) render(); });
  render();
  return {
    el: h('div.field.pic-field', h('span.field-label', 'Picture'), h('div.pic-row', preview, status, toggle), more),
    value: () => chosen || undefined,
    color: () => color || undefined,
    setHousehold: (b) => { if (hh !== !!b) { hh = !!b; render(); } },
  };
}
