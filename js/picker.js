// App-styled picker for <select> (#49); the native <select> stays the source of truth.
import { h, openSheet } from './ui.js';
import { icon } from './icons.js';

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

export function initSelectPickers() {
  let start = null;
  const sel = (e) => (e.target instanceof Element ? e.target.closest('select.input') : null);
  document.addEventListener('touchstart', (e) => { const s = sel(e); start = s && e.touches.length === 1 ? { s, x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() } : null; }, { capture: true, passive: true });
  // Cancelling touchend also stops the synthetic click/mousedown.
  document.addEventListener('touchend', (e) => {
    if (e.defaultPrevented) { start = null; return; } // a quick second tap (js/taps.js)
    const s = sel(e), st = start; start = null;
    if (!s || !st || st.s !== s || !coarse() || !e.cancelable) return;
    const t = e.changedTouches[0];
    if (Math.hypot(t.clientX - st.x, t.clientY - st.y) > 10 || Date.now() - st.t > 600) return;
    e.preventDefault();
    s.blur();
    openSelectPicker(s);
  }, { capture: true, passive: false });
  document.addEventListener('mousedown', (e) => { const s = sel(e); if (s && coarse()) { e.preventDefault(); openSelectPicker(s); } }, true);
}
