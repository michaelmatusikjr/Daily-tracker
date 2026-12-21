// Sync helpers (docs/sync/password.md). The password never leaves the device: the server gets a PBKDF2 authKey.
const enc = new TextEncoder();
const dec = new TextDecoder();
const subtle = () => {
  if (!globalThis.crypto?.subtle) throw new Error('This browser can’t sign in here (it needs a secure https:// page).');
  return crypto.subtle;
};
const PBKDF2_ITERATIONS = 600000;
const sha = async (b) => new Uint8Array(await subtle().digest('SHA-256', b));

export function b64u(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(s) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('Not base64url');
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
export const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

export function normUsername(u) {
  const x = String(u || '').trim().toLowerCase();
  return /^[a-z0-9._-]{3,40}$/.test(x) ? x : null;
}

export function hiddenUsername(name, rnd = randomBytes(4)) {
  const base = String(name || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
  const n = new DataView(rnd.buffer, rnd.byteOffset, 4).getUint32(0) % 1e6;
  return `${base || 'member'}-${String(n).padStart(6, '0')}`;
}

// ---------- password ----------
export const newSalt = () => b64u(randomBytes(32));
export function saltBytes(s) {
  const b = typeof s === 'string' ? unb64u(s) : null;
  if (!b || b.length !== 32) throw new Error('Bad salt from the server');
  return b;
}
export async function fromPasswordSalt(salt, password, iterations = PBKDF2_ITERATIONS) {
  const base = await subtle().importKey('raw', enc.encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes(salt), iterations }, base, 512));
  const out = { authKey: b64u(bits.slice(0, 32)) };
  bits.fill(0);
  return out;
}

// ---------- records (readable since 3.0; shared and private ids never collide) ----------
export const PLAIN = Object.freeze({ plain: 'p' });
export const PLAIN_PRIV = Object.freeze({ plain: 'q' });
const kind = (key) => {
  if (key !== PLAIN && key !== PLAIN_PRIV) throw new Error('Unknown record key');
  return key.plain;
};
export async function ridOf(key, k) { return b64u(await sha(enc.encode(`daily-tracker/plain/${kind(key)}|${k}`))); }
export async function encryptRecord(key, _rid, rec) { kind(key); return b64u(enc.encode(JSON.stringify(rec))); }
export async function decryptRecord(key, _rid, blob) {
  kind(key);
  try { const r = JSON.parse(dec.decode(unb64u(blob))); return r && typeof r === 'object' && !Array.isArray(r) ? r : null; } catch { return null; }
}

// ---------- the sync IndexedDB ('keys' stays, empty, so the database version doesn't change) ----------
const DB_NAME = 'dailyTracker-sync';
const STORES = ['keys', 'shadow'];
let dbp = null;
function syncDb() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    let req;
    try { req = indexedDB.open(DB_NAME, 1); } catch (e) { reject(e); return; }
    req.onupgradeneeded = () => { for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s); };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); dbp = null; };
      db.onclose = () => { dbp = null; };
      resolve(db);
    };
    req.onerror = () => reject(req.error || new Error('IndexedDB unavailable'));
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
  dbp.catch(() => { dbp = null; });
  return dbp;
}
// iOS can drop the connection in the background: reopen once.
async function txn(store, mode) {
  try { return (await syncDb()).transaction(store, mode); } catch { dbp = null; return (await syncDb()).transaction(store, mode); }
}
export async function idb(store, mode, fn) {
  const t = await txn(store, mode);
  return new Promise((resolve, reject) => {
    const s = t.objectStore(store);
    let out;
    const r = fn(s);
    if (r && 'onsuccess' in r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => resolve(out);
    t.onerror = () => { dbp = null; reject(t.error || new Error('IndexedDB error')); };
    t.onabort = () => { dbp = null; reject(t.error || new Error('IndexedDB write was aborted (storage full?)')); };
  });
}

// ---------- household invites ----------
const hkdfBits = async (ikm, info) => {
  const k = await subtle().importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode(info) }, k, 256));
};
export async function inviteToken(secret) { return b64u(await hkdfBits(unb64u(secret), 'daily-tracker/v1/hh-invite-token')); }
export async function inviteTokenHash(token) { return b64u(await sha(unb64u(token))); }
export function inviteFragment(id, secret, role) {
  if (role !== 'owner' && role !== 'member') throw new Error('Bad role');
  return `hh=${id}.${secret}.${role === 'owner' ? 'o' : 'm'}`;
}
export function parseInviteFragment(frag) {
  // Links made before 3.0 carry a key check before the role; it is not used any more.
  const m = /^#?hh=([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})(?:\.[A-Za-z0-9_-]{22})?\.([mo])$/.exec(String(frag || ''));
  return m ? { id: m[1], secret: m[2], role: m[3] === 'o' ? 'owner' : 'member' } : null;
}
