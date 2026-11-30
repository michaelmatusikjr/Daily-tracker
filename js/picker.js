// App-styled picker for <select> (#49). The native <select> stays the source of truth (value, change event, labels,
// keyboard and screen-reader use); on touch screens a tap opens an in-app list in a sheet instead of the system
// picker, so every dropdown looks like the rest of the app in light and dark and in the accent colour.
import { h, openSheet } from './ui.js';
import { icon } from './icons.js';

/** Open the picker sheet for a <select>; choosing sets its value and fires `change` like the native control would. */
export function openSelectPicker(select) {
  if (!(select instanceof HTMLSelectElement) || select.disabled) return null;
  const title = select.getAttribute('aria-label') || select.labels?.[0]?.textContent?.trim() || 'Choose';
  const opts = [...select.options].filter((o) => !o.hidden);
  const items = opts.map((o) => {
    const on = o.selected;
    return h('button.pick-item', {
      type: 'button', role: 'radio', 'aria-checked': String(on), 'data-value': o.value, disabled: o.disabled,
      onclick: () => {
        sheet.close();
        if (select.value !== o.value) { select.value = o.value; select.dispatchEvent(new Event('change', { bubbles: true })); }
      },
    }, h('span.pick-label', o.textContent), on ? icon('check', { size: 20 }) : h('span.pick-gap'));
  });
  const sheet = openSheet({ title, cls: 'pick-sheet', content: h('div.pick-list', { role: 'radiogroup', 'aria-label': title }, items) });
  requestAnimationFrame(() => (items.find((b) => b.getAttribute('aria-checked') === 'true') || items[0])?.scrollIntoView({ block: 'center' }));
  return sheet;
}

const coarse = () => { try { return matchMedia('(pointer: coarse)').matches; } catch { return false; } };

/** Once at start-up: on touch screens a tap on any select.input opens the app picker instead of the system one. */
export function initSelectPickers() {
  let start = null;
  const sel = (e) => (e.target instanceof Element ? e.target.closest('select.input') : null);
  document.addEventListener('touchstart', (e) => { const s = sel(e); start = s && e.touches.length === 1 ? { s, x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() } : null; }, { capture: true, passive: true });
  // A short tap (not a scroll) on a select: take it over. Cancelling touchend also stops the synthetic click/mousedown.
  document.addEventListener('touchend', (e) => {
    const s = sel(e), st = start; start = null;
    if (!s || !st || st.s !== s || !coarse() || !e.cancelable) return;
    const t = e.changedTouches[0];
    if (Math.hypot(t.clientX - st.x, t.clientY - st.y) > 10 || Date.now() - st.t > 600) return;
    e.preventDefault();
    s.blur();
    openSelectPicker(s);
  }, { capture: true, passive: false });
  // Touch-capable pointers that still send a mouse press (e.g. some Android browsers): keep the system list closed too.
  document.addEventListener('mousedown', (e) => { const s = sel(e); if (s && coarse()) { e.preventDefault(); openSelectPicker(s); } }, true);
}
