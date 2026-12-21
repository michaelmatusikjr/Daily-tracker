import { h, clearToast, toast } from './ui.js';
import { isStorageOk, getExternal } from './store.js';

let current = null;

const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };

function confetti(root) {
  const colors = ['#f97316', '#facc15', '#22c55e', '#38bdf8', '#a78bfa', '#f472b6'];
  const box = h('div.confetti', { 'aria-hidden': 'true' });
  for (let i = 0; i < 40; i++) {
    const p = h('i.confetto');
    p.style.setProperty('--x', (Math.random() * 100).toFixed(1) + '%');
    p.style.setProperty('--dx', ((Math.random() - 0.5) * 160).toFixed(0) + 'px');
    p.style.setProperty('--rot', (360 + Math.random() * 720).toFixed(0) + 'deg');
    p.style.setProperty('--c', colors[i % colors.length]);
    p.style.animationDelay = (Math.random() * 0.25).toFixed(2) + 's';
    p.style.animationDuration = (0.9 + Math.random() * 0.4).toFixed(2) + 's';
    box.append(p);
  }
  root.append(box);
  setTimeout(() => box.remove(), 1500);
}

/** Full-screen card; auto-dismisses after 4 s (6 s with an action) unless autoDismiss is false. Returns a dismiss function. */
export function takeover({ emoji = '🎉', message, action, onAction, kind = 'celebrate', confetti: withConfetti = false, autoDismiss = true, force = false, art = null, detail = null, cls = '', duration = 0 } = {}) {
  if (!force && !isStorageOk()) return null;
  if (current) current.remove(true);
  clearToast();
  const prevFocus = document.activeElement;
  const msgId = 'takeover-msg-' + Math.random().toString(36).slice(2, 7);
  const openedAt = Date.now();
  const extKey = () => { const x = getExternal(); return x ? `${x.aid}/${x.pid}` : ''; };
  const madeIn = extKey();
  let timer = null;
  let gone = false;

  const btn = action ? h('button.takeover-action.btn.primary', {
    type: 'button',
    onclick: (e) => {
      e.stopPropagation(); remove();
      // An Undo belongs to the profile it was made in (households): not after another person's profile was opened or closed.
      if (extKey() !== madeIn) { toast('That change can’t be undone from here any more.', { force: true }); return; }
      onAction?.();
    },
  }, action) : null;
  const card = h(`div.takeover-card${cls ? '.' + cls : ''}`, { tabindex: '-1' },
    art || h(`div.takeover-emoji${emoji === '🏆' ? '.shine' : ''}`, { 'aria-hidden': 'true' }, emoji),
    h('p.takeover-msg', { id: msgId }, message),
    detail,
    btn);
  const root = h('div.takeover', {
    id: 'takeover', role: action || kind === 'alert' ? 'alertdialog' : 'status', 'aria-labelledby': msgId,
    'aria-live': kind === 'alert' ? 'assertive' : 'polite',
    onclick: (e) => {
      if (e.target.closest('.takeover-action') || dragged) { dragged = false; return; }
      if (Date.now() - openedAt > 250) remove(); // ignore the tail of the tap that triggered it
    },
  }, card);

  // Swipe the card away in any direction; nothing behind the overlay scrolls while it is open (user, 2026-12-21).
  let sx = null, sy = 0, dragged = false;
  const stop = (e) => e.preventDefault();
  root.addEventListener('touchmove', stop, { passive: false });
  root.addEventListener('wheel', stop, { passive: false });
  card.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.takeover-action')) return;
    sx = e.clientX; sy = e.clientY; card.style.transition = 'none';
    try { card.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
  });
  card.addEventListener('pointermove', (e) => {
    if (sx === null) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (Math.hypot(dx, dy) > 8) dragged = true;
    card.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx / 25}deg)`;
  });
  const release = (e) => {
    if (sx === null) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    sx = null; card.style.transition = '';
    if (Math.hypot(dx, dy) > 70) { card.style.transform = `translate(${dx * 4}px, ${dy * 4}px) rotate(${dx / 10}deg)`; remove(); }
    else card.style.transform = '';
  };
  card.addEventListener('pointerup', release);
  card.addEventListener('pointercancel', release);

  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); remove(); }
    else if (e.key === 'Tab') { e.preventDefault(); (btn || card).focus(); }
  }
  function remove(immediate = false) {
    if (gone) return;
    gone = true;
    clearTimeout(timer);
    document.removeEventListener('keydown', onKey, true);
    if (current === api) current = null;
    document.body.classList.remove('takeover-open');
    if (prevFocus?.isConnected && prevFocus !== document.body) { try { prevFocus.focus({ preventScroll: true }); } catch { /* ignore */ } }
    if (immediate) { root.remove(); return; }
    root.classList.add('leaving');
    setTimeout(() => root.remove(), 200);
  }
  const api = { remove };
  current = api;
  document.addEventListener('keydown', onKey, true);
  document.body.append(root);
  document.body.classList.add('takeover-open');
  requestAnimationFrame(() => root.classList.add('show'));
  (btn || card).focus({ preventScroll: true });
  if (withConfetti && !reduced()) confetti(root);
  if (autoDismiss) timer = setTimeout(() => remove(), duration || (action ? 6000 : 4000));
  return () => remove();
}

export const celebrate = takeover;
