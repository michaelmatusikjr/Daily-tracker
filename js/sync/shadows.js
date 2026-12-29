// The last-synced copy of each record (IndexedDB) and record ids.
import * as C from '../syncCrypto.js';
import { isObj } from './flatten.js';

// ---------- shadows (IndexedDB dailyTracker-sync › shadow, one entry per profile) ----------
// { [k]: [hash | null, t, dev, pending 0/1, base?] } (base: merge.js)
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

// ---------- record ids (docs/sync/records.md) ----------
// One frozen "keys" object per account, so the rid cache stays valid: readable records, ids from SHA-256.
let plainMem = null;
export function plainKeysFor(accountId) {
  if (plainMem?.accountId !== accountId) plainMem = Object.freeze({ accountId, encKey: C.PLAIN, macKey: C.PLAIN, pEnc: C.PLAIN_PRIV, pMac: C.PLAIN_PRIV, plain: true, check: 'plain' });
  return plainMem;
}
export const ridUnder = (keys, k) => ridFor(keys, k);

export const set_ridCache = (v) => (ridCache = v);
