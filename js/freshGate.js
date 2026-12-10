// Sync before editing on open (2.1, BACKLOG #172 item 17).
//
// When the app starts or comes back to the front and its last successful sync is older than FRESH_MS, the app is
// "updating" until the first sync cycle (own account and household spaces) has finished. Meanwhile browsing is instant,
// but edit actions are held (never dropped) and run right after the sync against the fresh state: each held action
// re-resolves its item by id (gone → a short toast, nothing else). The gate never blocks for long: offline, a failed
// sync or TIMEOUT_MS release it, and the held actions then run on this device's copy with one short toast.
// One held action per key (the latest wins; a key is the item + day the action changes); different keys run in order.
//
// No imports of the sync layer: app.js hands in the sync functions (initFreshGate), so the actions stay importable alone.
import { toast } from './ui.js';

export const FRESH_MS = 30000;
export const TIMEOUT_MS = 8000;
const SHOW_AFTER_MS = 250; // a fast sync never flashes the indicator

let sync = null; // { isSignedIn, syncNow, syncState }
let updating = false;
let run = 0;
const held = new Map(); // key -> { fn, resolve }
let pill = null;
let showTimer = null;
let seq = 0;
let lastPress = null;
const pending = new Set();
/** The app goes to the background: run whatever is held now (no toast). */
function releaseNow() { if (updating) release(true); }

export const isUpdating = () => updating;

/** app.js: hand in the sync layer and start the first gate. */
export function initFreshGate(api) {
  sync = api;
  window.addEventListener('offline', () => { if (updating) release(false); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') startGate(); else releaseNow(); });
  // Held actions live only in memory: when the app goes to the background (and iOS may end it) they run now, on this device's copy,
  // quietly (QA H1); the regular sync sends them.
  window.addEventListener('pagehide', releaseNow);
  document.addEventListener('freeze', releaseNow);
  // A held tap shows a pending state at once (QA L4): remember what was pressed.
  document.addEventListener('pointerdown', (e) => { lastPress = { el: e.target, at: Date.now() }; }, true);
  document.addEventListener('click', (e) => { lastPress = { el: e.target, at: Date.now() }; }, true);
  startGate();
}

/** Start updating, unless the data is fresh enough, the device is signed out / offline, or it already runs. */
export function startGate() {
  if (updating || !sync) return false;
  try {
    if (!sync.isSignedIn()) return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false; // nothing to wait for
    const st = sync.syncState() || {};
    if (st.locked || st.paused || st.syncPause || st.signingOut) return false; // this sync can't finish now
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
  if (!fresh) setTimeout(staleNotice, 120); // after the actions' own toasts / a celebration (they appear a moment later)
}
const STALE = 'Couldn’t get the latest changes, so this was saved on this device’s copy.';
/** One short notice; when an action's toast (e.g. with Undo) is showing, the notice goes in front of its text instead. */
function staleNotice() {
  const msg = document.querySelector('#toasts .toast .toast-msg');
  if (msg && !msg.textContent.startsWith('Couldn’t get')) { msg.textContent = 'Couldn’t get the latest changes. ' + msg.textContent; return; }
  toast(STALE, { duration: 5000, force: true });
}

/**
 * While updating: keep `fn` to run after the sync and return a promise of its result; otherwise null (run it now).
 * `key` = what the action changes (an earlier held action with the same key is replaced; it resolves undefined);
 * a null key always queues (e.g. "add one more").
 */
export function hold(key, fn) {
  if (!updating) return null;
  const k = key == null ? '#' + (++seq) : String(key);
  const prev = held.get(k);
  if (prev) { held.delete(k); prev.resolve(undefined); }
  markPending();
  return new Promise((resolve) => held.set(k, { fn, resolve }));
}

/** The control just pressed (if any) shows that its action is waiting. */
function markPending() {
  if (!lastPress || Date.now() - lastPress.at > 1500 || !(lastPress.el instanceof Element)) return;
  const el = lastPress.el.closest('button, [role="checkbox"], [role="button"], input, li');
  if (!el || !el.isConnected) return;
  el.classList.add('held-pending');
  el.setAttribute('aria-busy', 'true');
  pending.add(el);
}
/** A held action whose item changed so that it no longer applies (not due that day any more, no longer theirs to tick). */
export function changedToast() { toast('This changed on another device, so nothing was changed.', { force: true }); }
/** A held action whose item was deleted meanwhile. */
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

/** Tests: release now (as if the sync finished: true, or failed: false). */
export const _test = { release: (fresh) => { if (updating) release(fresh); }, heldCount: () => held.size };
