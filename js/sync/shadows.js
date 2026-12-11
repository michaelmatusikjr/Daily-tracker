// The last-synced copy of each record (IndexedDB) and the keyring epochs.
import * as C from '../syncCrypto.js';
import { patchState, readState } from './state.js';
import { SyncError } from './api.js';
import { isObj } from './flatten.js';
import { scheduleSync } from './cycle.js';

// ---------- shadows (IndexedDB dailyTracker-sync › shadow, one entry per profile) ----------
// { [k]: [hash | null, t, dev, pending 0/1] }
export const loadShadow = (pid) => C.idb('shadow', 'readonly', (s) => s.get(pid)).then((x) => (isObj(x) ? x : {}));
export const saveShadow = (pid, sh) => C.idb('shadow', 'readwrite', (s) => s.put(sh, pid));
export const dropShadow = (pid) => C.idb('shadow', 'readwrite', (s) => s.delete(pid)).catch(() => {});
// Shadows preserved at a "Keep copies" sign-out live in the same store under "kept:<pid>" (pids never
// contain ':'): { accountId, shadow, merge?, wait? }. Clearing the live shadows never touches them.
const KEPT = 'kept:';
export const loadKept = (pid) => C.idb('shadow', 'readonly', (s) => s.get(KEPT + pid)).then((x) => (isObj(x) ? x : null)).catch(() => null);
export const saveKept = (pid, rec) => C.idb('shadow', 'readwrite', (s) => s.put(rec, KEPT + pid));
export const dropKept = (pid) => C.idb('shadow', 'readwrite', (s) => s.delete(KEPT + pid)).catch(() => {});
export const clearShadows = () => C.idb('shadow', 'readwrite', (s) => {
  s.delete(IDBKeyRange.upperBound(KEPT, true)); // every key before "kept:"
  return s.delete(IDBKeyRange.lowerBound('kept;')); // …and after "kept:\uffff"
}).catch(() => {});


// rid cache (k ↔ rid) for this page and these keys.
export let ridCache = { keysRef: null, byK: new Map(), byRid: new Map() };
async function ridFor(keys, k) {
  if (ridCache.keysRef !== keys) ridCache = { keysRef: keys, byK: new Map(), byRid: new Map() };
  let r = ridCache.byK.get(k);
  if (!r) { r = await C.ridOf(keys.macKey, k); ridCache.byK.set(k, r); ridCache.byRid.set(r, k); }
  return r;
}

// ---------- keyring epochs (SYNC.md › Households › Epochs) ----------
// The account keyring's epoch 0 = the keys every account has (keys.encKey / keys.macKey): nothing changes for an
// account that never joins a household. Later epochs come from grants (stage 2) and live in IndexedDB `kr:<accountId>`.
let epochMem = { accountId: null, map: new Map() }; // epoch → { encKey, macKey } (same object every time: rid cache identity)
export async function epochKeysOf(keys, e) {
  if (!e) return keys;
  if (epochMem.accountId !== keys.accountId) epochMem = { accountId: keys.accountId, map: new Map() };
  if (epochMem.map.has(e)) return epochMem.map.get(e);
  const kr = await C.loadKeyring(keys.accountId);
  const k = kr?.epochs?.[e];
  if (!k?.encKey || !k?.macKey) return null;
  epochMem.map.set(e, k);
  return k;
}
/** rid of k under epoch keys ek: the cached path for epoch 0 (the account's own keys), computed for later epochs. */
export const ridUnder = (keys, ek, k) => (ek === keys ? ridFor(keys, k) : C.ridOf(ek.macKey, k));
/**
 * The account keyring's epoch from a pull: never lower than one this device saw (a server rollback is refused, nothing is
 * applied or pushed). Only epochs above 0 are remembered (`hh.maxSeen`), so nothing is written for other accounts.
 */
export function noteAcctEpoch(e) {
  const s = readState();
  const seen = s.hh?.maxSeen?.[s.accountId] || 0;
  if (e < seen) throw new SyncError(409, 'The server sent older keys than this device has seen. Try again later.', 'EPOCH_ROLLBACK');
  if (e > seen) patchState((x) => ({ hh: { ...(x.hh || {}), maxSeen: { ...(x.hh?.maxSeen || {}), [x.accountId]: e } } }));
}

/**
 * Store epoch `e` of keyring `kr` on this device (from a grant, stage 2). For this account's own keyring, rows of that
 * epoch were passed over until now: the next cycle pulls everything again (QA M3, Stage 1 as built #13).
 */
export async function storeKeyringEpoch(kr, e, es, opts = {}) {
  const keys = await C.storeEpoch(kr, e, es, opts);
  if (epochMem.accountId === kr) epochMem.map.delete(e);
  const s = readState();
  if (s.accountId === kr) { patchState({ full: true }); scheduleSync(0); }
  return keys;
}

export const set_ridCache = (v) => (ridCache = v);
