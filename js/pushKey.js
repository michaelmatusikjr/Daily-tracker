// Reminder text is encrypted with a device key (IndexedDB, read by sw.js too): the server holds ciphertext.

const DB = 'dailyTracker-push', STORE = 'kv', KEY_ID = 'reminder', FLAG_ID = 'decryptFailed';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export async function idb(mode, fn) {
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

let mem = null; // page-hide sync can't wait for IndexedDB
export const cachedKey = () => mem;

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

// ---------- sw.js fallback texts (Cache Storage) ----------
export const TEXT_CACHE = 'dailyTracker-reminderText';
const textUrl = () => new URL('__reminder-text', location.href).href;
export async function saveReminderTexts(rules) {
  const t = {};
  for (const r of rules) t[r.id] = { title: String(r.title || '').slice(0, 160), body: String(r.body || '').slice(0, 240) };
  const c = await caches.open(TEXT_CACHE);
  await c.put(textUrl(), new Response(JSON.stringify({ t }), { headers: { 'Content-Type': 'application/json' } }));
}
export const dropReminderTexts = () => caches.delete(TEXT_CACHE);

// ---------- household notices: the service worker names people from this map ----------
export const setHouseholdNames = (map) => idb('readwrite', (s) => (map && Object.keys(map).length ? s.put(map, 'hhNames') : s.delete('hhNames')));
export const householdNames = async () => (await idb('readonly', (s) => s.get('hhNames'))) || {};
/** Signing out: the names and an older version's notice keys go. */
export const clearHousehold = () => idb('readwrite', (s) => { s.delete('hh'); s.delete('hhUnreadable'); return s.delete('hhNames'); });
