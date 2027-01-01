// Messages: a small pill in its own space above the bottom buttons.
import { h } from './ui.js';
import { isStorageOk, getExternal } from './store.js';

let timer = null, host = null, watcher = null;
const SCREENS = [['.sheet-root:not(.pop):not(.closing)', '.sheet'], ['.onboarding', '.ob-panel'], ['.aw:not(.aw-side)', null]];

/** Moves the pill into the form or screen on top; otherwise the page makes room for it (`--msg`). */
export function dock() {
  if (!host) return;
  let at = null;
  if (host.firstChild) for (const [root, panel] of SCREENS) {
    const top = [...document.querySelectorAll(`body > ${root}`)].at(-1);
    at = top && (panel ? top.querySelector(panel) : top);
    if (at) break;
  }
  const foot = at && [...at.querySelectorAll('.sheet-foot, .dialog-actions, .ob-foot, .ob-first-actions, .aw-actions')].at(-1);
  const placed = foot ? host.nextSibling === foot : host.parentNode === (at || document.body) && (!at || !host.nextSibling);
  if (!placed) { if (foot) foot.before(host); else (at || document.body).append(host); }
  const room = `${!at && host.firstChild ? host.offsetHeight : 0}px`;
  if ((document.body.style.getPropertyValue('--msg') || '0px') === room) return;
  document.body.style.setProperty('--msg', room);
  document.dispatchEvent(new Event('msg-room'));
}
function empty() { host?.replaceChildren(); watcher?.disconnect(); dock(); }

export function clearToast() { clearTimeout(timer); if (host?.firstChild) empty(); }

/** `more`: { label, run }, a button before the action. `anywhere`: works in any person's day. */
export function toast(message, { action, onAction, more = null, duration, force = false, anywhere = false } = {}) {
  host = host || document.getElementById('toasts');
  if (!host) return;
  // The "Not saved" banner shows instead.
  if (!force && !isStorageOk()) return;
  clearTimeout(timer);
  const ms = Math.max(duration ?? 0, action ? 6000 : 4000);
  // No Undo in another person's day.
  const extKey = () => { const x = getExternal(); return x ? `${x.aid}/${x.pid}` : ''; };
  const madeIn = extKey();
  const button = (label, run) => h('button.toast-action', {
    type: 'button',
    onclick: () => {
      dismiss();
      if (!anywhere && extKey() !== madeIn) { toast('That change can’t be undone from here any more.', { force: true }); return; }
      run?.();
    },
  }, label);
  const el = h('div.toast', { role: 'status', onclick: (e) => { if (!e.target.closest('.toast-action')) dismiss(); } },
    h('span.toast-msg', message),
    more ? button(more.label, more.run) : null, action ? button(action, onAction) : null);
  let sy = null;
  el.addEventListener('pointerdown', (e) => { sy = e.clientY; });
  el.addEventListener('pointermove', (e) => { if (sy !== null && Math.abs(sy - e.clientY) > 24) { sy = null; dismiss(); } });
  const endSwipe = () => { sy = null; };
  el.addEventListener('pointerup', endSwipe);
  el.addEventListener('pointercancel', endSwipe);
  host.replaceChildren(el);
  dock();
  watcher = watcher || new MutationObserver(() => dock());
  watcher.observe(document.body, { childList: true, subtree: true });
  requestAnimationFrame(() => requestAnimationFrame(() => { if (el.isConnected) el.classList.add('show'); }));
  let gone = false;
  function dismiss() {
    if (gone) return;
    gone = true;
    el.classList.remove('show');
    el.classList.add('leaving');
    setTimeout(() => { if (el.parentNode === host) empty(); }, 250);
  }
  timer = setTimeout(dismiss, ms);
  return dismiss;
}
