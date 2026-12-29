// The + arc on Today: tap, or press, slide and let go.
import { h, haptic } from './ui.js';
import { icon } from './icons.js';

const ANGLES = [90, 135, 180]; // degrees from the + button's center, counterclockwise from the right
const RADIUS = 164;
const HOLD_MS = 320;
const calm = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };

/** items: [{ id, label, icon, run }] in arc order. isOn(): does + open the arc on the current screen? */
export function addArc(fab, { items, isOn }) {
  let root = null, btns = [], held = false, timer = null, skipClick = false, hot = -1;

  function place() {
    const r = fab.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    btns.forEach((b, i) => {
      const a = (ANGLES[i] * Math.PI) / 180;
      b.style.left = `${cx + RADIUS * Math.cos(a)}px`;
      b.style.top = `${cy - RADIUS * Math.sin(a)}px`;
    });
  }
  function open({ hold = false } = {}) {
    if (root) return;
    btns = items.map((it, i) => h('button.arc-btn', { type: 'button', dataset: { add: it.id }, style: { '--i': i }, onclick: () => pick(i) },
      h('span.arc-dot', { 'aria-hidden': 'true' }, icon(it.icon, { size: 30 })), h('span.arc-label', it.label)));
    root = h('div.arc-root', { role: 'group', 'aria-label': 'Add' },
      h('div.arc-dim', { onclick: () => close(), 'aria-hidden': 'true' }), ...btns);
    if (calm()) root.classList.add('calm');
    document.body.append(root);
    place();
    fab.classList.add('arc-open');
    fab.setAttribute('aria-expanded', 'true');
    document.addEventListener('keydown', onKey, true);
    requestAnimationFrame(() => { root?.classList.add('show'); if (!hold) btns[0]?.focus({ preventScroll: true }); });
  }
  document.addEventListener('msg-room', () => { if (root) place(); }); // the + button moves up for a message
  function close({ focus = false } = {}) {
    if (!root) return;
    const r = root;
    root = null; btns = []; hot = -1;
    fab.classList.remove('arc-open');
    fab.setAttribute('aria-expanded', 'false');
    document.removeEventListener('keydown', onKey, true);
    r.classList.remove('show');
    setTimeout(() => r.remove(), calm() ? 0 : 160);
    if (focus) fab.focus({ preventScroll: true });
  }
  function pick(i) {
    const it = items[i];
    close();
    it?.run();
  }
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close({ focus: true }); }
  }
  const near = (x, y) => {
    let best = -1, bd = 60;
    btns.forEach((b, i) => {
      const r = b.querySelector('.arc-dot').getBoundingClientRect();
      const d = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2));
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  };
  const setHot = (i) => {
    if (i === hot) return;
    hot = i;
    btns.forEach((b, n) => b.classList.toggle('hot', n === i));
    if (i >= 0) haptic(8);
  };

  fab.addEventListener('pointerdown', (e) => {
    if (!isOn() || root || e.button !== 0) return;
    held = false;
    clearTimeout(timer);
    try { fab.setPointerCapture(e.pointerId); } catch { /* still works without capture */ }
    timer = setTimeout(() => { held = true; haptic(12); open({ hold: true }); }, HOLD_MS);
  });
  fab.addEventListener('pointermove', (e) => { if (held && root) setHot(near(e.clientX, e.clientY)); });
  const end = (e) => {
    clearTimeout(timer);
    if (!held) return;
    held = false;
    skipClick = true; // the click that follows this release is the hold's, not a tap
    setTimeout(() => { skipClick = false; }, 400);
    if (e.type === 'pointercancel') { close(); return; }
    const i = near(e.clientX, e.clientY);
    if (i >= 0) { pick(i); return; }
    const r = fab.getBoundingClientRect();
    if (Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) > r.width) close();
  };
  fab.addEventListener('pointerup', end);
  fab.addEventListener('pointercancel', end);
  fab.addEventListener('contextmenu', (e) => { if (isOn()) e.preventDefault(); });
  window.addEventListener('resize', () => { if (root) place(); });

  return {
    /** The + button's click on a screen with the arc. */
    toggle() {
      if (skipClick) { skipClick = false; return; }
      if (root) close({ focus: true }); else open();
    },
    close,
    isOpen: () => !!root,
  };
}
