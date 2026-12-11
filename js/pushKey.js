// Closed-app reminder text is encrypted here with a non-extractable AES-GCM key (IndexedDB, read by sw.js too),
// so the push server only holds ciphertext.

const DB = 'dailyTracker-push', STORE = 'kv', KEY_ID = 'reminder', FLAG_ID = 'decryptFailed';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idb(mode, fn) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const out = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(out.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function makeKey() {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const rec = { key, kid: b64url(crypto.getRandomValues(new Uint8Array(8))), created: Date.now() };
  await idb('readwrite', (s) => s.put(rec, KEY_ID));
  return rec;
}

let mem = null; // read once: the page-hide sync must not wait for IndexedDB
export const cachedKey = () => mem;

/** { key, kid }, made once under a Web Lock; `fresh` re-reads IndexedDB. */
export async function ensureKey({ fresh = false } = {}) {
  if (mem && !fresh) return mem;
  const rec = await idb('readonly', (s) => s.get(KEY_ID));
  if (rec?.key) { mem = rec; return rec; }
  const make = async () => {
    const again = await idb('readonly', (s) => s.get(KEY_ID));
    return again?.key ? again : makeKey();
  };
  mem = navigator.locks?.request ? await navigator.locks.request('dailyTracker-push-key', make) : await make();
  return mem;
}
export async function takeDecryptFailure() {
  const flagged = !!(await idb('readonly', (s) => s.get(FLAG_ID)));
  if (flagged) await idb('readwrite', (s) => s.delete(FLAG_ID));
  return flagged;
}
export const decryptFailed = async () => !!(await idb('readonly', (s) => s.get(FLAG_ID)));

export async function encryptJson(rec, ruleId, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(ruleId) }, rec.key, new TextEncoder().encode(JSON.stringify(obj))));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return rec.kid + b64url(out);
}

// ---------- household notification keys ----------
const HH_ID = 'hh';
export async function takeHouseholdUnreadable() {
  const flagged = !!(await idb('readonly', (s) => s.get('hhUnreadable')));
  if (flagged) await idb('readwrite', (s) => s.delete('hhUnreadable'));
  return flagged;
}
export const setHouseholdKeys = (map) => idb('readwrite', (s) => (map && Object.keys(map).length ? s.put(map, HH_ID) : s.delete(HH_ID)));
export const setHouseholdNames = (map) => idb('readwrite', (s) => (map && Object.keys(map).length ? s.put(map, 'hhNames') : s.delete('hhNames')));
export const householdNames = async () => (await idb('readonly', (s) => s.get('hhNames'))) || {};
export const householdKeys = async () => (await idb('readonly', (s) => s.get(HH_ID))) || {};
export const householdKeyNames = async () => Object.keys((await idb('readonly', (s) => s.get(HH_ID))) || {}).sort();
