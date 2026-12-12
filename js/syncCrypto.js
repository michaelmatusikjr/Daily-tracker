// End-to-end encryption for sync (docs/sync/password.md, households-model.md). WebCrypto only.
// The password never leaves the device; encKey/macKey stay non-extractable in IndexedDB.
const enc = new TextEncoder();
const dec = new TextDecoder();
const subtle = () => {
  if (!globalThis.crypto?.subtle) throw new Error('This browser can’t encrypt data here (it needs a secure https:// page).');
  return crypto.subtle;
};

export const PBKDF2_ITERATIONS = 600000;
const INFO = {
  recovery: 'daily-tracker/v1/recovery',
  prfKek: 'daily-tracker/v1/prf-kek',
  enc: 'daily-tracker/v1/enc',
  rid: 'daily-tracker/v1/rid',
};
export const PRF_INPUT = enc.encode('daily-tracker/v1/prf');

// ---------- encodings ----------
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
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(bytes) {
  let out = '', bits = 0, val = 0;
  for (const b of bytes) {
    val = (val << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
export function unbase32(s) {
  const out = [];
  let bits = 0, val = 0;
  for (const ch of s) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('Not base32');
    val = ((val << 5) | i) & 0xffff; bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Uint8Array.from(out);
}

export const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

// ---------- usernames ----------
export function normUsername(u) {
  const x = String(u || '').trim().toLowerCase();
  return /^[a-z0-9._-]{3,40}$/.test(x) ? x : null;
}
export async function usernameSalt(uname) {
  return new Uint8Array(await subtle().digest('SHA-256', enc.encode('daily-tracker/v1/' + uname)));
}

// ---------- key derivation ----------
async function hkdfBits(ikm, salt, info, bits) {
  const k = await subtle().importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(info) }, k, bits));
}
const aesKey = (raw, usages = ['encrypt', 'decrypt']) => subtle().importKey('raw', raw, { name: 'AES-GCM' }, false, usages);

// Salts: a switched (kdf 2) account has a random 32-byte salt per wrap; L(name) only for kdf 1 accounts.
export const newSalt = () => b64u(randomBytes(32));
export function saltBytes(s) {
  const b = typeof s === 'string' ? unb64u(s) : null;
  if (!b || b.length !== 32) throw new Error('Bad salt from the server');
  return b;
}
export const legacySalt = async (uname) => b64u(await usernameSalt(uname));

/** Password + salt → { authKey (sent instead of the password), kek }. */
export async function fromPasswordSalt(salt, password, iterations = PBKDF2_ITERATIONS) {
  const base = await subtle().importKey('raw', enc.encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes(salt), iterations }, base, 512));
  const out = { authKey: b64u(bits.slice(0, 32)), kek: await aesKey(bits.slice(32)) };
  bits.fill(0);
  return out;
}
/** Legacy (kdf 1): the password with L(name). */
export async function fromPassword(uname, password, iterations = PBKDF2_ITERATIONS) {
  return fromPasswordSalt(await legacySalt(uname), password, iterations);
}

export async function fromRecoverySalt(salt, recBytes) {
  const bits = await hkdfBits(recBytes, saltBytes(salt), INFO.recovery, 512);
  const out = { recAuth: b64u(bits.slice(0, 32)), recKek: await aesKey(bits.slice(32)) };
  bits.fill(0);
  return out;
}
export async function fromPrfSalt(salt, prfOutput) {
  const bits = await hkdfBits(new Uint8Array(prfOutput), saltBytes(salt), INFO.prfKek, 256);
  const k = await aesKey(bits);
  bits.fill(0);
  return k;
}
/** Key-auth: proves this device holds the dataKey; the server keeps only an HMAC of it. */
export async function keyAuth(dk) { return b64u(await hkdfBits(dk, new Uint8Array(0), 'daily-tracker/v1/key-auth', 256)); }
/** Device-local wrap under a non-extractable key that never leaves the device. */
export async function localWrap(dk) {
  const kek = await subtle().generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return { kek, wrap: await wrap(kek, dk) };
}

/** Retired: only read while an unswitched account still has one. */
export async function fromPassphrase(uname, passphrase, iterations = PBKDF2_ITERATIONS) {
  const salt = new Uint8Array(await subtle().digest('SHA-256', enc.encode('daily-tracker/v1/google-passphrase/' + uname)));
  const base = await subtle().importKey('raw', enc.encode(String(passphrase)), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, 256));
  const k = await aesKey(bits);
  bits.fill(0);
  return k;
}

export async function fromRecovery(uname, recBytes) { return fromRecoverySalt(await legacySalt(uname), recBytes); }
export async function fromPrf(uname, prfOutput) { return fromPrfSalt(await legacySalt(uname), prfOutput); }

// ---------- wrapping ----------
export async function wrap(kek, dataKey) {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, kek, dataKey));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return b64u(out);
}
/** null when the key is wrong or the input is malformed. */
export async function unwrap(kek, wrapped) {
  try {
    const b = unb64u(wrapped);
    if (b.length !== 60) return null;
    const pt = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, kek, b.slice(12)));
    return pt.length === 32 ? pt : null;
  } catch { return null; }
}

// ---------- recovery key ----------
export function formatRecovery(bytes) {
  return base32(bytes).match(/.{1,4}/g).join(' ');
}
export function parseRecovery(text) {
  const s = String(text || '').toUpperCase().replace(/[\s-]+/g, '').replace(/0/g, 'O').replace(/1/g, 'I').replace(/8/g, 'B');
  if (!/^[A-Z2-7]{52}$/.test(s)) return null;
  try {
    const b = unbase32(s);
    return b.length === 32 ? b : null;
  } catch { return null; }
}

// ---------- data keys ----------
export async function dataKeys(dataKey) {
  const base = await subtle().importKey('raw', dataKey, 'HKDF', false, ['deriveKey']);
  const salt = new Uint8Array(0);
  const encKey = await subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(INFO.enc) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const macKey = await subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(INFO.rid) }, base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign', 'verify']);
  return { encKey, macKey };
}

// Switched spaces (docs/sync/plain-switch.md).
export const PLAIN = Object.freeze({ plain: 'p' });
export const PLAIN_PRIV = Object.freeze({ plain: 'q' });
const isPlain = (key) => key === PLAIN || key === PLAIN_PRIV;

export async function ridOf(macKey, k) {
  if (isPlain(macKey)) return b64u(await subtle().digest('SHA-256', enc.encode(`daily-tracker/plain/${macKey.plain}|${k}`)));
  return b64u(await subtle().sign('HMAC', macKey, enc.encode(k)));
}

/** Checks that an unwrapped dataKey is this account's. */
export const keyCheck = (macKey) => ridOf(macKey, 'daily-tracker/v1/key-check');

/** aad = rid: a blob can't be moved to another record. */
export async function encryptRecord(encKey, rid, rec) {
  if (isPlain(encKey)) return b64u(enc.encode(JSON.stringify(rec)));
  const iv = randomBytes(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(rid) }, encKey, enc.encode(JSON.stringify(rec))));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return b64u(out);
}
export async function decryptRecord(encKey, rid, blob) {
  if (isPlain(encKey)) { try { const r = JSON.parse(dec.decode(unb64u(blob))); return r && typeof r === 'object' && !Array.isArray(r) ? r : null; } catch { return null; } }
  try {
    const b = unb64u(blob);
    const pt = await subtle().decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: enc.encode(rid) }, encKey, b.slice(12));
    return JSON.parse(dec.decode(pt));
  } catch { return null; }
}

// ---------- photo files (SYNC.md › Phase 2: photos) ----------
/** Bound to the profile; the 'f:' prefix keeps an fid from ever equalling a rid. */
export const fileIdOf = (macKey, pid, photoId) => ridOf(macKey, `f:${pid}/${photoId}`);
export async function encryptFile(encKey, fid, bytes) {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(fid) }, encKey, bytes));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return out;
}
export async function decryptFile(encKey, fid, bytes) {
  try {
    if (!(bytes instanceof Uint8Array) || bytes.length < 28) return null;
    return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: enc.encode(fid) }, encKey, bytes.slice(12)));
  } catch { return null; }
}

// ---------- key storage (IndexedDB dailyTracker-sync) ----------
const DB_NAME = 'dailyTracker-sync';
const STORES = ['keys', 'shadow'];
let dbp = null;
export function syncDb() {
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

export const saveKeys = (rec) => idb('keys', 'readwrite', (s) => s.put(rec, 'current'));
export const readKeys = () => idb('keys', 'readonly', (s) => s.get('current'));
export const loadKeys = () => readKeys().catch(() => null);
/** Also removes every keyring this device holds (`kr:*`). */
export const clearKeys = () => idb('keys', 'readwrite', (s) => { s.delete(IDBKeyRange.bound('kr:', 'kr:\uffff')); return s.delete('current'); });

// ---------- households: key pairs, keyrings, grants (docs/sync/households-model.md) ----------
// Encodings are binding: es = encRaw ‖ macRaw; the account keyring's epoch 0 comes from the dataKey like dataKeys().
const HH = {
  notify: 'daily-tracker/v1/notify',
  watch: 'daily-tracker/v1/watch',
  priv: 'daily-tracker/v1/acct-priv',
  grant: 'daily-tracker/v1/grant|',
  fpr: 'daily-tracker/v1/fpr',
  token: 'daily-tracker/v1/hh-invite-token',
  mac: 'daily-tracker/v1/hh-invite-mac',
  acctPrivate: 'daily-tracker/v1/acct-private',
};
/** acct/* keys: from the dataKey only, never granted, never rotated. */
export async function privateKeys(dataKey) {
  const raw = await hkdfBits(dataKey, new Uint8Array(0), HH.acctPrivate, 512);
  const encKey = await aesKey(raw.slice(0, 32));
  const macKey = await subtle().importKey('raw', raw.slice(32), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  raw.fill(0);
  return { encKey, macKey };
}
const EC = { name: 'ECDH', namedCurve: 'P-256' };
export async function epochSecret0(dataKey) {
  const z = new Uint8Array(0);
  return cat(await hkdfBits(dataKey, z, INFO.enc, 256), await hkdfBits(dataKey, z, INFO.rid, 256));
}
export const newEpochSecret = () => randomBytes(64);
export async function epochKeys(es) {
  if (!(es instanceof Uint8Array) || es.length !== 64) throw new Error('Bad epoch secret');
  const z = new Uint8Array(0);
  const encKey = await aesKey(es.slice(0, 32));
  const macKey = await subtle().importKey('raw', es.slice(32), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  const n = await hkdfBits(es, z, HH.notify, 256), w = await hkdfBits(es, z, HH.watch, 256);
  const notifyKey = await aesKey(n);
  const watchKey = await subtle().importKey('raw', w, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  n.fill(0); w.fill(0);
  return { encKey, macKey, notifyKey, watchKey };
}
export async function fpr(pub) { return b64u((await sha(cat(enc.encode(HH.fpr), unb64u(pub)))).slice(0, 16)); }
const privAad = (accountId) => enc.encode(HH.priv + '|' + accountId);
const privKek = async (dataKey) => { const b = await hkdfBits(dataKey, new Uint8Array(0), HH.priv, 256); const k = await aesKey(b); b.fill(0); return k; };
const rawOfJwk = (j) => cat(Uint8Array.of(4), unb64u(j.x), unb64u(j.y));
export async function newAccountKeyPair(dataKey, accountId) {
  const kp = await subtle().generateKey(EC, true, ['deriveBits']);
  const j = await subtle().exportKey('jwk', kp.privateKey);
  const jwk = { kty: j.kty, crv: j.crv, x: j.x, y: j.y, d: j.d };
  const pt = enc.encode(JSON.stringify(jwk));
  const iv = randomBytes(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: privAad(accountId) }, await privKek(dataKey), pt));
  pt.fill(0);
  const priv = await subtle().importKey('jwk', jwk, EC, false, ['deriveBits']);
  return { pub: b64u(rawOfJwk(jwk)), wrappedPriv: b64u(cat(iv, ct)), priv };
}
/** Throws code 'KEY_MISMATCH' when its x/y differ from the server's pub. */
export async function unwrapAccountPriv(dataKey, accountId, wrappedPriv, pub) {
  let jwk;
  try {
    const b = unb64u(wrappedPriv);
    const pt = await subtle().decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: privAad(accountId) }, await privKek(dataKey), b.slice(12));
    jwk = JSON.parse(dec.decode(pt));
  } catch { return null; }
  if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256' || typeof jwk.d !== 'string') return null;
  let same = false;
  try { same = b64u(rawOfJwk(jwk)) === pub; } catch { same = false; }
  if (!same) throw Object.assign(new Error('Your household key doesn’t match'), { code: 'KEY_MISMATCH' });
  return subtle().importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d }, EC, false, ['deriveBits']);
}
const pubKey = (pub) => subtle().importKey('raw', unb64u(pub), EC, false, []);
const grantInfo = (keyring, epoch, senderId, granteeId) => `${HH.grant}${keyring}|${epoch}|${senderId}|${granteeId}`;
async function grantKek(ephShared, staticShared, ephPubRaw, granteePubRaw, info) {
  const salt = await sha(cat(ephPubRaw, granteePubRaw));
  const ikm = cat(ephShared, staticShared);
  const bits = await hkdfBits(ikm, salt, info, 256);
  ikm.fill(0);
  const k = await aesKey(bits);
  bits.fill(0);
  return k;
}
/** Grant: an epoch secret wrapped to the grantee's verified key, authenticated by the sender's key pair. */
export async function grantWrap({ senderPriv, senderId, granteeId, granteePub, keyring, epoch, es }) {
  if (!(es instanceof Uint8Array) || es.length !== 64) throw new Error('Bad epoch secret');
  const gp = await pubKey(granteePub);
  const eph = await subtle().generateKey(EC, false, ['deriveBits']);
  const ephRaw = new Uint8Array(await subtle().exportKey('raw', eph.publicKey));
  const a = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: gp }, eph.privateKey, 256));
  const b = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: gp }, senderPriv, 256));
  const info = grantInfo(keyring, epoch, senderId, granteeId);
  const k = await grantKek(a, b, ephRaw, unb64u(granteePub), info);
  a.fill(0); b.fill(0);
  const iv = randomBytes(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(info) }, k, es));
  return b64u(cat(ephRaw, iv, ct));
}
/** null for a wrong sender, keyring, epoch or grantee, or a tampered grant. */
export async function grantUnwrap({ granteePriv, granteeId, granteePub, senderId, senderPub, keyring, epoch, wrapped }) {
  try {
    const w = unb64u(wrapped);
    if (w.length !== 157 || w[0] !== 4) return null;
    const ephRaw = w.slice(0, 65);
    const eph = await subtle().importKey('raw', ephRaw, EC, false, []);
    const a = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: eph }, granteePriv, 256));
    const b = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: await pubKey(senderPub) }, granteePriv, 256));
    const info = grantInfo(keyring, epoch, senderId, granteeId);
    const k = await grantKek(a, b, ephRaw, unb64u(granteePub), info);
    a.fill(0); b.fill(0);
    const es = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: w.slice(65, 77), additionalData: enc.encode(info) }, k, w.slice(77)));
    return es.length === 64 ? es : null;
  } catch { return null; }
}
export async function inviteToken(secret) { return b64u(await hkdfBits(unb64u(secret), new Uint8Array(0), HH.token, 256)); }
export async function inviteTokenHash(token) { return b64u(await sha(unb64u(token))); }
export async function inviteMac(secret, inviteId, accountId, pub, role) {
  if (role !== 'owner' && role !== 'member') throw new Error('Bad role');
  const raw = await hkdfBits(unb64u(secret), new Uint8Array(0), HH.mac, 256);
  const k = await subtle().importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  raw.fill(0);
  return b64u(await subtle().sign('HMAC', k, enc.encode(`accept|${inviteId}|${accountId}|${pub}|${role}`)));
}
/** The role is in the MAC: both devices refuse when it differs from the link's. */
export function inviteFragment(id, secret, fpr, role) {
  if (role !== 'owner' && role !== 'member') throw new Error('Bad role');
  return `hh=${id}.${secret}.${fpr}.${role === 'owner' ? 'o' : 'm'}`;
}
export function parseInviteFragment(frag) {
  const m = /^#?hh=([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{22})\.([mo])$/.exec(String(frag || ''));
  return m ? { id: m[1], secret: m[2], fpr: m[3], role: m[4] === 'o' ? 'owner' : 'member' } : null;
}
export const loadKeyring = (kr) => idb('keys', 'readonly', (s) => s.get('kr:' + kr)).catch(() => null);
export const loadKeyringStrict = (kr) => idb('keys', 'readonly', (s) => s.get('kr:' + kr)).then((r) => r || null);
export const saveKeyring = (kr, rec) => idb('keys', 'readwrite', (s) => s.put(rec, 'kr:' + kr));
/** `readOnly`: an epoch only for reading old rows, never for writing. */
export async function storeEpoch(kr, e, es, { readOnly = false } = {}) {
  const keys = await epochKeys(es);
  if (readOnly) keys.ro = true;
  const rec = (await loadKeyring(kr)) || { epochs: {}, maxSeen: 0 };
  rec.epochs = { ...(rec.epochs || {}), [e]: keys };
  rec.maxSeen = Math.max(rec.maxSeen || 0, e);
  await saveKeyring(kr, rec);
  return keys;
}

// ---------- approve from another device (SYNC.md › Approve from another device; encodings as built) ----------
const cat = (...parts) => { const o = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let i = 0; for (const p of parts) { o.set(p, i); i += p.length; } return o; };
const sha = async (b) => new Uint8Array(await subtle().digest('SHA-256', b));
export async function linkKeys() {
  const kp = await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  return { priv: kp.privateKey, pub: b64u(await subtle().exportKey('raw', kp.publicKey)) };
}
export const linkCommit = async (pubN, nonceN) => b64u(await sha(cat(unb64u(pubN), unb64u(nonceN))));
export const linkSecretHash = async (secret) => b64u(await sha(unb64u(secret)));
export async function linkCode(linkId, pubN, pubO, nonceN) {
  const x = await sha(cat(enc.encode('daily-tracker/v1/link-sas'), enc.encode(linkId), unb64u(pubN), unb64u(pubO), unb64u(nonceN)));
  const n = ((x[0] << 24) >>> 0) + (x[1] << 16) + (x[2] << 8) + x[3];
  return String(n % 1000000).padStart(6, '0');
}
async function linkKek(priv, otherPub, linkId) {
  const pub = await subtle().importKey('raw', unb64u(otherPub), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: pub }, priv, 256));
  const bits = await hkdfBits(shared, enc.encode(linkId), 'daily-tracker/v1/link', 256);
  shared.fill(0);
  const k = await aesKey(bits);
  bits.fill(0);
  return k;
}
export async function linkWrap(priv, pubN, linkId, dk) {
  const k = await linkKek(priv, pubN, linkId);
  const iv = randomBytes(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(linkId) }, k, dk));
  return b64u(cat(iv, ct));
}
export async function linkUnwrap(priv, pubO, linkId, wrapped) {
  try {
    const k = await linkKek(priv, pubO, linkId);
    const b = unb64u(wrapped);
    if (b.length !== 60) return null;
    const pt = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: enc.encode(linkId) }, k, b.slice(12)));
    return pt.length === 32 ? pt : null;
  } catch { return null; }
}
