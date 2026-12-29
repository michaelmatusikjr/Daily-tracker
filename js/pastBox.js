// The box a form shows once an edit would change days gone by (docs/logic-rules.md › A new goal or repeat).
import { h } from './ui.js';

/** `sync(text)`: shown with that text, or hidden and unticked. `value()`: null while hidden. */
export function pastBox(id) {
  const box = h('input', { type: 'checkbox', id }), text = h('span');
  const el = h('label.check-row.past-box', { for: id, hidden: true }, box, text);
  return {
    el,
    sync(t) { el.hidden = !t; if (t) text.textContent = t; else box.checked = false; },
    value: () => (el.hidden ? null : box.checked),
  };
}
