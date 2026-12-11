// View only while the first sync after an open runs, so no edit acts on a stale copy (docs/sync/households-2x.md › 2.1 item 8).
import { recordGateTime } from './gateTimes.js';

export const FRESH_MS = 30000;
export const TIMEOUT_MS = 8000;

let sync = null;
let updating = false;
let run = 0;
let started = 0;
let lastPress = null;
let live = null;
const endNow = (why) => { if (updating) release(why); };

export const isUpdating = () => updating;

export function initFreshGate(api) {
  sync = api;
  window.addEventListener('offline', () => endNow('offline'));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') startGate(); else endNow('hidden'); });
  window.addEventListener('pagehide', () => endNow('hidden'));
  document.addEventListener('freeze', () => endNow('hidden'));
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
    if (st.locked || st.paused || st.signingOut || sync.syncStatus?.()?.kind === 'paused') return false;
    if (st.lastOk && Date.now() - st.lastOk < FRESH_MS) return false;
  } catch { return false; }
  updating = true;
  started = performance.now();
  const my = ++run;
  document.documentElement.dataset.updating = '1';
  const timer = setTimeout(() => { if (my === run && updating) release('timeout'); }, TIMEOUT_MS);
  Promise.resolve().then(() => sync.syncNow()).then((ok) => ok === true, () => false)
    .then((ok) => { clearTimeout(timer); if (my === run && updating) release(ok ? 'ok' : 'failed'); });
  return true;
}

function release(why) {
  updating = false;
  run++;
  delete document.documentElement.dataset.updating;
  recordGateTime(performance.now() - started, why);
}

/** While updating: a promise of undefined (the edit is refused). Otherwise null. */
export function refused() {
  if (!updating) return null;
  shake();
  return Promise.resolve(undefined);
}

function shake() {
  if (!live) {
    live = document.createElement('div');
    live.className = 'sr-only';
    live.setAttribute('role', 'status');
    document.body.append(live);
  }
  live.textContent = '';
  setTimeout(() => { live.textContent = 'Getting the latest changes. Try again in a moment.'; }, 50);
  if (!lastPress || Date.now() - lastPress.at > 1500 || !(lastPress.el instanceof Element)) return;
  const el = lastPress.el.closest('button, [role="checkbox"], [role="button"], input, li');
  if (!el || !el.isConnected) return;
  el.classList.remove('gate-shake');
  void el.offsetWidth;
  el.classList.add('gate-shake');
  el.addEventListener('animationend', () => el.classList.remove('gate-shake'), { once: true });
}

export const _test = { release: (fresh) => endNow(fresh ? 'ok' : 'failed') };
