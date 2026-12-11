// Starts sync and connects it to the store and the page.
import { SCHEMA_VERSION, subscribe } from '../store.js';
import * as F from '../fileSync.js';
import { EVERY_MS, STATE_KEY, changed, deviceId, isSignedIn, patchState, readState } from './state.js';
import { scheduleSync, set_keysMem, syncNow } from './cycle.js';
import { signOut } from './accountMgmt.js';

// ---------- wiring ----------
let started = false;
export function initSync() {
  if (started) return;
  started = true;
  deviceId();
  const s = readState();
  if (s.paused && s.paused.sv <= SCHEMA_VERSION) patchState({ paused: null });
  if (s.signingOut) signOut({ remove: false }); // a sign-out interrupted by a reload: finish it
  subscribe((st, info = {}) => { if (!info.remote) scheduleSync(); });
  window.addEventListener('online', () => { patchState({ offline: false }); scheduleSync(0); F.scheduleFilePass(1000); });
  window.addEventListener('offline', () => changed());
  // Shown: sync. Hidden: sync now too, so edits are timestamped (and sent) before the app may be closed.
  document.addEventListener('visibilitychange', () => { if (isSignedIn()) syncNow().catch(() => {}); });
  window.addEventListener('storage', (e) => { if (e.key === STATE_KEY) { set_keysMem(null); changed(); } });
  setInterval(() => { if (document.visibilityState === 'visible') scheduleSync(0); }, EVERY_MS);
  scheduleSync(300);
}
