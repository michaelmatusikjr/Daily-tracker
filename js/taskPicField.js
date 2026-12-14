// The task form's Picture field: picked from the title until the person chooses an emoji.
import { h } from './ui.js';
import { icon } from './icons.js';
import { autoEmoji } from './taskEmoji.js';
import { firstGrapheme } from './habitIcon.js';

const CHOICES = ['✅', '📞', '✉️', '🛒', '💳', '🧹', '🧺', '🍳', '🦷', '🩺', '💊', '👥', '💻', '📚', '📝', '🏋️', '🚗', '✈️', '🎂', '🙏', '🐕', '🌱', '🔧', '📦', '🎯', '⭐', '❤️'];

export function picField(initial, title) {
  let chosen = initial || '', open = false;
  const preview = h('span.emoji-bubble.task-pic.pic-preview', { 'aria-hidden': 'true' });
  const status = h('span.pic-status');
  const grid = h('div.emoji-grid', { role: 'radiogroup', 'aria-label': 'Picture' });
  const custom = h('input.input.narrow', { type: 'text', maxlength: 8, placeholder: '🙂', 'aria-label': 'Your own emoji', value: chosen && !CHOICES.includes(chosen) ? chosen : '' });
  const more = h('div.pic-more', grid, h('div.recur-extra.inline', h('span', 'Or type your own'), custom));
  const toggle = h('button.link-btn.pic-toggle', { type: 'button', 'aria-controls': 'task-pic-more', onclick: () => { open = !open; render(); } });
  more.id = 'task-pic-more';
  const pick = (e) => { chosen = e; if (e !== custom.value) custom.value = ''; render(); };
  function render() {
    const auto = autoEmoji(title.value), e = chosen || auto;
    preview.replaceChildren(e || icon('checklist', { size: 20 }));
    preview.classList.toggle('tile', !e);
    status.textContent = chosen ? 'Your pick' : auto ? 'Picked from the title' : 'Picked from the title when a word fits';
    toggle.textContent = open ? 'Done' : 'Change';
    toggle.setAttribute('aria-expanded', String(open));
    more.hidden = !open;
    grid.replaceChildren(
      h('button.emoji-btn.pic-auto', { type: 'button', role: 'radio', 'aria-checked': String(!chosen), onclick: () => pick('') }, 'Auto'),
      ...CHOICES.map((c) => h('button.emoji-btn', { type: 'button', role: 'radio', 'aria-checked': String(c === chosen), 'aria-label': c, onclick: () => pick(c) }, c)));
  }
  custom.addEventListener('input', () => { const v = firstGrapheme(custom.value.trim()); if (v) { chosen = v; render(); } });
  title.addEventListener('input', () => { if (!chosen) render(); });
  render();
  return {
    el: h('div.field.pic-field', h('span.field-label', 'Picture'), h('div.pic-row', preview, status, toggle), more),
    value: () => chosen || undefined,
  };
}
