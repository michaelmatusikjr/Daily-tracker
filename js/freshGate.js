// Sync before editing on open (docs/sync/households-2x.md › 2.1): while the first sync runs, edit actions are held (never dropped),
// then run against the fresh state; offline, a failed sync or TIMEOUT_MS release them.
import { toast } from './ui.js';

export const FRESH_MS = 30000;
export const TIMEOUT_MS = 8000;
const SHOW_AFTER_MS = 250; // a fast sync never flashes the indicator

let sync = null;
let updating = false;
let run = 0;
const held = new Map();
let pill = null;
let showTimer = null;
let seq = 0;
let lastPress = null;
const pending = new Set();
function releaseNow() { if (updating) release(true); }

export const isUpdating = () => updating;

export function initFreshGate(api) {
  sync = api;
  window.addEventListener('offline', () => { if (updating) release(false); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') startGate(); else releaseNow(); });
  // Held actions live only in memory: going to the background runs them now (iOS may end the app).
  window.addEventListener('pagehide', releaseNow);
  document.addEventListener('freeze', releaseNow);
  document.addEventListener('pointerdown', (e) => { lastPress = { el: e.target, at: Date.now() }; }, true);
  document.addEventListener('click', (e) => { lastPress = { el: e.target, at: Date.now() }; }, true);
  startGate();
}

export function startGate() {
  if (updating || !sync) return false;
  try {
    if (!sync.isSignedIn()) return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    const st = sync.syncState() || {};
    if (st.locked || st.paused || st.syncPause || st.signingOut || sync.syncStatus?.()?.kind === 'paused') return false;
    if (st.lastOk && Date.now() - st.lastOk < FRESH_MS) return false;
  } catch { return false; }
  updating = true;
  const my = ++run;
  document.documentElement.dataset.updating = '1';
  clearTimeout(showTimer);
  showTimer = setTimeout(showPill, SHOW_AFTER_MS);
  const timer = setTimeout(() => { if (my === run && updating) release(false); }, TIMEOUT_MS);
  Promise.resolve().then(() => sync.syncNow()).then((ok) => ok === true, () => false)
    .then((ok) => { clearTimeout(timer); if (my === run && updating) release(ok); });
  return true;
}

function release(fresh) {
  updating = false;
  run++;
  clearTimeout(showTimer);
  delete document.documentElement.dataset.updating;
  hidePill();
  const list = [...held.values()];
  held.clear();
  for (const el of pending) { el.classList.remove('held-pending'); el.removeAttribute('aria-busy'); }
  pending.clear();
  if (!list.length) return;
  for (const { fn, resolve } of list) {
    let r;
    try { r = fn(); } catch (e) { console.warn('Held action:', e?.message || e); r = undefined; }
    resolve(r);
  }
  if (!fresh) setTimeout(staleNotice, 120);
}
const STALE = 'Couldn’t get the latest changes, so this was saved on this device’s copy.';
function staleNotice() {
  const msg = document.querySelector('#toasts .toast .toast-msg');
  if (msg && !msg.textContent.startsWith('Couldn’t get')) { msg.textContent = 'Couldn’t get the latest changes. ' + msg.textContent; return; }
  toast(STALE, { duration: 5000, force: true });
}

/** `key`: what the action changes; a newer action with the same key replaces it; null always queues. */
export function hold(key, fn) {
  if (!updating) return null;
  const k = key == null ? '#' + (++seq) : String(key);
  const prev = held.get(k);
  if (prev) { held.delete(k); prev.resolve(undefined); }
  markPending();
  return new Promise((resolve) => held.set(k, { fn, resolve }));
}

function markPending() {
  if (!lastPress || Date.now() - lastPress.at > 1500 || !(lastPress.el instanceof Element)) return;
  const el = lastPress.el.closest('button, [role="checkbox"], [role="button"], input, li');
  if (!el || !el.isConnected) return;
  el.classList.add('held-pending');
  el.setAttribute('aria-busy', 'true');
  pending.add(el);
}
export function changedToast() { toast('This changed on another device, so nothing was changed.', { force: true }); }
export function goneToast(what = 'This') { toast(`${what} was deleted on another device, so nothing was changed.`, { force: true }); }

function showPill() {
  if (!updating) return;
  if (!pill) {
    pill = document.createElement('div');
    pill.className = 'updating-pill';
    pill.setAttribute('role', 'status');
    const dot = document.createElement('span');
    dot.className = 'updating-dot';
    dot.setAttribute('aria-hidden', 'true');
    pill.append(dot, document.createTextNode('Updating…'));
  }
  if (!pill.isConnected) document.body.append(pill);
}
function hidePill() { pill?.remove(); }

export const _test = { release: (fresh) => { if (updating) release(fresh); }, heldCount: () => held.size };
