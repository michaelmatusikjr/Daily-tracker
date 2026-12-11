// Keeps the focused text box above the on-screen keyboard. iOS only shrinks the visual viewport, so while typing
// <html> gets .kb-open and --vv-top / --vv-h for overlays, and the field is scrolled into the visible area.
const FIELD = 'input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=button]):not([type=submit]):not([type=file]):not([type=color]):not([type=hidden]), textarea, select, [contenteditable=""], [contenteditable="true"]';
const KB_MIN = 120;   // lost height that counts as a keyboard (toolbars are smaller)
const MARGIN = 16;
const isField = (el) => !!(el && el.nodeType === 1 && el.matches?.(FIELD));

let reset = () => {};
export const resetKeyboardState = () => reset();

let installed = false;
export function initKeyboard() {
  if (installed) return;
  installed = true;
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement;
  let open = false, savedY = null, raf = 0;

  const state = () => ({ lost: window.innerHeight - vv.height, field: isField(document.activeElement) ? document.activeElement : null });
  const apply = () => {
    const { lost, field } = state();
    const on = !!field && lost > KB_MIN && vv.scale <= 1.02;
    root.style.setProperty('--vv-top', vv.offsetTop + 'px');
    root.style.setProperty('--vv-h', vv.height + 'px');
    if (on !== open) {
      open = on;
      root.classList.toggle('kb-open', on);
      if (!on && savedY !== null) { const y = savedY; savedY = null; requestAnimationFrame(() => window.scrollTo(0, y)); }
    }
    return on;
  };

  const scroller = (el) => {
    for (let p = el.parentElement; p && p !== document.body && p !== root; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight + 1) return p;
    }
    return null;
  };

  const reveal = (el = document.activeElement) => {
    if (!isField(el) || !document.contains(el) || !apply()) return;
    const box = scroller(el);
    const r = el.getBoundingClientRect();
    let top = vv.offsetTop, bottom = vv.offsetTop + vv.height;
    if (box) { const b = box.getBoundingClientRect(); top = Math.max(top, b.top); bottom = Math.min(bottom, b.bottom); }
    else { const head = document.querySelector('.app-head'); if (head) top = Math.max(top, head.getBoundingClientRect().bottom); }
    let delta = 0;
    if (r.bottom + MARGIN > bottom) delta = r.bottom + MARGIN - bottom;
    if (r.top - delta < top + MARGIN) delta = r.top - top - MARGIN;
    if (Math.abs(delta) < 1) return;
    if (box) box.scrollTop += delta;
    else { if (savedY === null) savedY = window.scrollY; window.scrollBy(0, delta); }
  };
  const later = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => reveal()); };
  reset = () => { if (isField(document.activeElement)) return; open = false; savedY = null; root.classList.remove('kb-open'); root.style.removeProperty('--vv-top'); root.style.removeProperty('--vv-h'); };

  document.addEventListener('focusin', (e) => {
    if (!isField(e.target)) return;
    apply();
    // Again once iOS has finished showing the keyboard.
    later(); setTimeout(() => reveal(e.target), 120); setTimeout(() => reveal(e.target), 420);
  });
  document.addEventListener('focusout', () => setTimeout(apply, 150));
  vv.addEventListener('resize', () => { apply(); later(); });
  vv.addEventListener('scroll', () => { apply(); });
  document.addEventListener('input', (e) => { if (open && e.target === document.activeElement) later(); });
}
