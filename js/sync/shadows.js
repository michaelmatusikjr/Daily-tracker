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
// Copies kept at sign-out live under "kept:<pid>" (pids never contain ':'): { accountId, shadow, merge?, wait? }.
// Clearing the live shadows never touches them.
const KEPT = 'kept:';
export const loadKept = (pid) => C.idb('shadow', 'readonly', (s) => s.get(KEPT + pid)).then((x) => (isObj(x) ? x : null)).catch(() => null);
export const saveKept = (pid, rec) => C.idb('shadow', 'readwrite', (s) => s.put(rec, KEPT + pid));
export const dropKept = (pid) => C.idb('shadow', 'readwrite', (s) => s.delete(KEPT + pid)).catch(() => {});
export const clearShadows = () => C.idb('shadow', 'readwrite', (s) => {
  s.delete(IDBKeyRange.upperBound(KEPT, true));
  return s.delete(IDBKeyRange.lowerBound('kept;'));
}).catch(() => {});


export let ridCache = { keysRef: null, byK: new Map(), byRid: new Map() };
async function ridFor(keys, k) {
  if (ridCache.keysRef !== keys) ridCache = { keysRef: keys, byK: new Map(), byRid: new Map() };
  let r = ridCache.byK.get(k);
  if (!r) { r = await C.ridOf(keys.macKey, k); ridCache.byK.set(k, r); ridCache.byRid.set(r, k); }
  return r;
}

// ---------- keyring epochs (docs/sync/households-model.md) ----------
// Epoch 0 is the account's own keys, so nothing changes for an account outside a household. Later epochs live in IndexedDB `kr:<accountId>`.
let epochMem = { accountId: null, map: new Map() }; // Same object every time: the rid cache keys on it.
export async function epochKeysOf(keys, e) {
  if (!e || keys.plain) return keys; // a switched space: one set of keys for every row

  if (epochMem.accountId !== keys.accountId) epochMem = { accountId: keys.accountId, map: new Map() };
  if (epochMem.map.has(e)) return epochMem.map.get(e);
  const kr = await C.loadKeyring(keys.accountId);
  const k = kr?.epochs?.[e];
  if (!k?.encKey || !k?.macKey) return null;
  epochMem.map.set(e, k);
  return k;
}
/**
 * A switched space's keys (docs/sync/plain-switch.md): `keys` with readable stand-ins for the record keys. The same object
 * every time for the same `keys`, since the rid cache keys on it.
 */
const plainMem = new WeakMap();
export function plainKeysOf(keys) {
  if (!keys || keys.plain) return keys;
  let p = plainMem.get(keys);
  if (!p) { p = { ...keys, encKey: C.PLAIN, macKey: C.PLAIN, pEnc: C.PLAIN_PRIV, pMac: C.PLAIN_PRIV, plain: true }; plainMem.set(keys, p); }
  return p;
}
export const ridUnder = (keys, ek, k) => (ek === keys ? ridFor(keys, k) : C.ridOf(ek.macKey, k));
/** Never lower than an epoch this device saw: a server rollback is refused. Only epochs above 0 are remembered. */
export function noteAcctEpoch(e) {
  const s = readState();
  const seen = s.hh?.maxSeen?.[s.accountId] || 0;
  if (e < seen) throw new SyncError(409, 'The server sent older keys than this device has seen. Try again later.', 'EPOCH_ROLLBACK');
  if (e > seen) patchState((x) => ({ hh: { ...(x.hh || {}), maxSeen: { ...(x.hh?.maxSeen || {}), [x.accountId]: e } } }));
}

/** For this account's own keyring, rows of a new epoch were passed over so far: the next cycle pulls everything again. */
export async function storeKeyringEpoch(kr, e, es, opts = {}) {
  const keys = await C.storeEpoch(kr, e, es, opts);
  if (epochMem.accountId === kr) epochMem.map.delete(e);
  const s = readState();
  if (s.accountId === kr) { patchState({ full: true }); scheduleSync(0); }
  return keys;
}

export const set_ridCache = (v) => (ridCache = v);
