// A custom-colour swatch (#56 accent, #82 habit colours) whose picker lets you try colours without committing (#81):
// the sheet previews live while you choose and only saves on Done. Cancel, the close button, Escape or a swipe down
// restore the previous colour. The value is always a #rrggbb hex. All text goes through h().
import { h, openSheet } from './ui.js';

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * Open the picker sheet. onPreview(hex) runs on every change (live, nothing saved); onCommit(hex) only on Done;
 * onRestore() whenever the sheet closes any other way (put the old colour back).
 */
export function openColorSheet({ title = 'Custom colour', value = '#7c3aed', onPreview, onCommit, onRestore }) {
  const start = HEX.test(value) ? value.toLowerCase() : '#7c3aed';
  let cur = start, committed = false;
  const input = h('input.swatch-color.color-big', { type: 'color', value: start, 'aria-label': title });
  // The hex code is typeable too (#128): a clear way to set an exact colour without the native picker.
  const code = h('input.input.color-hex.mono', { type: 'text', value: start, maxlength: '7', inputmode: 'text', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Colour code (#rrggbb)' });
  const chip = h('span.color-chip', { style: { background: start }, 'aria-hidden': 'true' });
  const show = (c) => { cur = c; input.value = c; code.value = c; chip.style.background = c; onPreview?.(c); };
  input.addEventListener('input', () => show(input.value.toLowerCase()));
  code.addEventListener('input', () => { let v = code.value.trim().toLowerCase(); if (v && v[0] !== '#') v = '#' + v; if (HEX.test(v) && v !== cur) { cur = v; input.value = v; chip.style.background = v; onPreview?.(v); } });
  code.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); done.click(); } });
  const done = h('button.btn.primary', { type: 'button', id: 'color-done', onclick: () => { committed = true; sheet.close(); onCommit?.(cur); } }, 'Done');
  const cancel = h('button.btn.ghost', { type: 'button', id: 'color-cancel', onclick: () => sheet.close() }, 'Cancel');
  const sheet = openSheet({
    title, cls: 'dialog',
    content: [
      h('p.dialog-msg', 'Try colours: they show right away but are only saved when you tap Done. Cancel keeps your old colour.'),
      h('div.color-row', chip, input, code),
    ],
    footer: [cancel, done],
    onClose: () => { if (!committed) onRestore?.(); },
  });
  return sheet;
}

/** The rainbow "+" swatch button; `checked` shows the chosen colour. Tapping opens the sheet above. */
export function colorSwatch({ value, checked, label = 'Custom colour', onPreview, onCommit, onRestore }) {
  const btn = h('button.swatch.swatch-custom', {
    type: 'button', title: label, 'aria-label': label, 'data-checked': String(!!checked), style: { '--c': HEX.test(value) ? value : '#7c3aed' },
    role: 'radio', 'aria-checked': String(!!checked),
    onclick: () => openColorSheet({ title: label, value: btn.style.getPropertyValue('--c') || value, onPreview, onCommit: (c) => { btn.style.setProperty('--c', c); onCommit(c); }, onRestore }),
  });
  return btn;
}
