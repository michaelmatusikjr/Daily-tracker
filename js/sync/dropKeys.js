// One-time (3.0.0): the encryption keys and unlock state an older version kept on this device go.
// Remove once no device is still on a version before 3.0 (after the server tidy that drops the encrypted rows).
import * as C from '../syncCrypto.js';
import { patchState, readState } from './state.js';

const DONE = 'dailyTracker:keysDropped';
export async function dropOldKeys() {
  try { if (localStorage.getItem(DONE)) return; } catch { return; }
  // Signed out (or a fresh device): nothing was kept, and opening the store would create it.
  if (!readState().accountId) { try { localStorage.setItem(DONE, '1'); } catch { /* ignore */ } return; }
  await C.idb('keys', 'readwrite', (s) => s.clear()).catch(() => {});
  try { localStorage.removeItem('dailyTracker:approveOff'); } catch { /* ignore */ }
  const s = readState();
  // A full pull once: the private records' "pulled" mark belonged to the old keys.
  patchState({ locked: false, lockWith: null, lockGp: null, lockPrf: null, lockPwSalt: null, lockKdf: null, setupPending: null, hhKeyError: null, hhTrust: null, hhTrustOut: null, ...(s.accountId ? { full: true, privPulled: null } : {}) });
  try { localStorage.setItem(DONE, '1'); } catch { /* tried again next start */ }
}
