// End-to-end encryption for sync (SYNC.md › Crypto). WebCrypto only.
// The password never leaves the device: PBKDF2 turns it into authKey (sent to the server instead)
// and kek (wraps the account's random dataKey). encKey/macKey are derived from dataKey and kept in
// IndexedDB as NON-extractable CryptoKeys; dataKey itself is only held in memory while needed.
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
/** RFC 4648 base32, no padding. */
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
/** Trimmed, lower-cased; null unless 3–40 of [a-z0-9._-]. */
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

// Salts (SYNC.md › Password for all: random salts, one kind). A switched account (kdf 2) keeps a random 32-byte salt per
// wrap, made here and stored by the server next to the wrap; the app gets it from the salt lookup (password) or with
// the wrap (recovery, passkey PRF). L(name) (usernameSalt) only for unswitched (kdf 1) accounts and old servers.
/** A fresh random salt for a new or changed wrap: base64url of 32 bytes (43 characters). */
export const newSalt = () => b64u(randomBytes(32));
/** A salt (base64url of 32 bytes) as bytes; throws when it isn't one. */
export function saltBytes(s) {
  const b = typeof s === 'string' ? unb64u(s) : null;
  if (!b || b.length !== 32) throw new Error('Bad salt from the server');
  return b;
}
/** The legacy salt L(name) as base64url (what the server answers for an unswitched account). */
export const legacySalt = async (uname) => b64u(await usernameSalt(uname));

/** Password + salt (base64url) → { authKey (b64url, sent to the server instead of the password), kek (CryptoKey) }. */
export async function fromPasswordSalt(salt, password, iterations = PBKDF2_ITERATIONS) {
  const base = await subtle().importKey('raw', enc.encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes(salt), iterations }, base, 512));
  const out = { authKey: b64u(bits.slice(0, 32)), kek: await aesKey(bits.slice(32)) };
  bits.fill(0);
  return out;
}
/** Legacy (kdf 1 / an older server): the password with L(name). */
export async function fromPassword(uname, password, iterations = PBKDF2_ITERATIONS) {
  return fromPasswordSalt(await legacySalt(uname), password, iterations);
}

/** Recovery key bytes + salt (base64url) → { recAuth (b64url), recKek (CryptoKey) }. */
export async function fromRecoverySalt(salt, recBytes) {
  const bits = await hkdfBits(recBytes, saltBytes(salt), INFO.recovery, 512);
  const out = { recAuth: b64u(bits.slice(0, 32)), recKek: await aesKey(bits.slice(32)) };
  bits.fill(0);
  return out;
}
/** Passkey PRF output + salt (base64url) → prfKek (CryptoKey). */
export async function fromPrfSalt(salt, prfOutput) {
  const bits = await hkdfBits(new Uint8Array(prfOutput), saltBytes(salt), INFO.prfKek, 256);
  const k = await aesKey(bits);
  bits.fill(0);
  return k;
}
/**
 * The data-key verifier (SYNC.md › Contract changes after server QA 1): b64url(HKDF-SHA-256(dataKey, salt empty,
 * "daily-tracker/v1/key-auth", 32 bytes)). Proves this device holds the dataKey; the server keeps only an HMAC of it.
 */
export async function keyAuth(dk) { return b64u(await hkdfBits(dk, new Uint8Array(0), 'daily-tracker/v1/key-auth', 256)); }
/** A device-local wrap of the dataKey under a NON-extractable AES-GCM key made here (never leaves the device). */
export async function localWrap(dk) {
  const kek = await subtle().generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return { kek, wrap: await wrap(kek, dk) };
}

/**
 * Google sign-in passphrase → gpKek (CryptoKey). Retired: only read while an unswitched account still has one.
 */
export async function fromPassphrase(uname, passphrase, iterations = PBKDF2_ITERATIONS) {
  const salt = new Uint8Array(await subtle().digest('SHA-256', enc.encode('daily-tracker/v1/google-passphrase/' + uname)));
  const base = await subtle().importKey('raw', enc.encode(String(passphrase)), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, 256));
  const k = await aesKey(bits);
  bits.fill(0);
  return k;
}

/** Legacy: the recovery key with L(name). */
export async function fromRecovery(uname, recBytes) { return fromRecoverySalt(await legacySalt(uname), recBytes); }
/** Legacy: PRF output with L(name). */
export async function fromPrf(uname, prfOutput) { return fromPrfSalt(await legacySalt(uname), prfOutput); }

// ---------- wrapping ----------
/** AES-256-GCM wrap of the 32-byte dataKey: b64url(iv12 || ciphertext+tag) = 60 bytes. */
export async function wrap(kek, dataKey) {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, kek, dataKey));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return b64u(out);
}
/** Unwrap; null when the key is wrong (the GCM tag doesn't verify) or the input is malformed. */
export async function unwrap(kek, wrapped) {
  try {
    const b = unb64u(wrapped);
    if (b.length !== 60) return null;
    const pt = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, kek, b.slice(12)));
    return pt.length === 32 ? pt : null;
  } catch { return null; }
}

// ---------- recovery key ----------
/** 32 random bytes as 52 base32 characters in groups of 4. */
export function formatRecovery(bytes) {
  return base32(bytes).match(/.{1,4}/g).join(' ');
}
/** Parse what the user typed (spaces, dashes and case ignored). null when it isn't a recovery key. */
export function parseRecovery(text) {
  const s = String(text || '').toUpperCase().replace(/[\s-]+/g, '').replace(/0/g, 'O').replace(/1/g, 'I').replace(/8/g, 'B');
  if (!/^[A-Z2-7]{52}$/.test(s)) return null;
  try {
    const b = unbase32(s);
    return b.length === 32 ? b : null;
  } catch { return null; }
}

// ---------- data keys ----------
/** dataKey bytes → { encKey, macKey }, both non-extractable. */
export async function dataKeys(dataKey) {
  const base = await subtle().importKey('raw', dataKey, 'HKDF', false, ['deriveKey']);
  const salt = new Uint8Array(0);
  const encKey = await subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(INFO.enc) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const macKey = await subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(INFO.rid) }, base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign', 'verify']);
  return { encKey, macKey };
}

/** rid = b64url(HMAC-SHA-256(macKey, k)). */
export async function ridOf(macKey, k) {
  return b64u(await subtle().sign('HMAC', macKey, enc.encode(k)));
}

/** A fingerprint of the keys (HMAC of a constant), to check that an unwrapped dataKey is this account's. */
export const keyCheck = (macKey) => ridOf(macKey, 'daily-tracker/v1/key-check');

/** blob = b64url(iv12 || AES-GCM(encKey, JSON(record), aad = rid)). */
export async function encryptRecord(encKey, rid, rec) {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(rid) }, encKey, enc.encode(JSON.stringify(rec))));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return b64u(out);
}
/** The record inside a blob, or null when it can't be decrypted (wrong key, tampered, wrong rid). */
export async function decryptRecord(encKey, rid, blob) {
  try {
    const b = unb64u(blob);
    const pt = await subtle().decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: enc.encode(rid) }, encKey, b.slice(12));
    return JSON.parse(dec.decode(pt));
  } catch { return null; }
}

// ---------- photo files (SYNC.md › Phase 2: photos) ----------
/**
 * fid = b64url(HMAC-SHA-256(macKey, "f:" + pid + "/" + photoId)). Record keys never contain ':' in
 * their first segment, so an fid can never equal a rid. Bound to the profile, so two profiles that
 * refer to the same local photo id still have separate files in the account.
 */
export const fileIdOf = (macKey, pid, photoId) => ridOf(macKey, `f:${pid}/${photoId}`);
/** iv12 || AES-GCM(encKey, bytes, aad = UTF-8 fid). */
export async function encryptFile(encKey, fid, bytes) {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(fid) }, encKey, bytes));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return out;
}
/** The plaintext bytes, or null when it doesn't decrypt (wrong key, tampered, another fid's file). */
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
      resolve(db);
    };
    req.onerror = () => reject(req.error || new Error('IndexedDB unavailable'));
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
  dbp.catch(() => { dbp = null; });
  return dbp;
}
export async function idb(store, mode, fn) {
  const db = await syncDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    const r = fn(s);
    if (r && 'onsuccess' in r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error || new Error('IndexedDB error'));
    t.onabort = () => reject(t.error || new Error('IndexedDB write was aborted (storage full?)'));
  });
}

/** { accountId, encKey, macKey, check, wrappedPw? } for the signed-in account. */
export const saveKeys = (rec) => idb('keys', 'readwrite', (s) => s.put(rec, 'current'));
export const loadKeys = () => idb('keys', 'readonly', (s) => s.get('current')).catch(() => null);
/** Removes the account's keys and every other keyring this device holds (`kr:*`, SYNC.md › Households). */
export const clearKeys = () => idb('keys', 'readwrite', (s) => { s.delete(IDBKeyRange.bound('kr:', 'kr:\uffff')); return s.delete('current'); });

// ---------- households: key pairs, keyrings and epochs, grants (SYNC.md › Households › Crypto) ----------
// Encodings are binding (the contract): an epoch secret es = encRaw (32) ‖ macRaw (32); the account keyring's epoch 0 is
// derived from the dataKey exactly like dataKeys() (no existing record changes); every other epoch is 64 random bytes.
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
/**
 * The account-private record keys (acct/*, QA H2): HKDF(dataKey, empty, "daily-tracker/v1/acct-private", 512) = encRaw (32)
 * ‖ macRaw (32). Derived from the dataKey only, never granted to anyone (owners hold the account keyring, not these),
 * never rotated. Non-extractable { encKey, macKey }.
 */
export async function privateKeys(dataKey) {
  const raw = await hkdfBits(dataKey, new Uint8Array(0), HH.acctPrivate, 512);
  const encKey = await aesKey(raw.slice(0, 32));
  const macKey = await subtle().importKey('raw', raw.slice(32), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  raw.fill(0);
  return { encKey, macKey };
}
const EC = { name: 'ECDH', namedCurve: 'P-256' };
/** The account keyring's epoch-0 secret (64 bytes) from the dataKey: what an owner receives for the account's existing records. */
export async function epochSecret0(dataKey) {
  const z = new Uint8Array(0);
  return cat(await hkdfBits(dataKey, z, INFO.enc, 256), await hkdfBits(dataKey, z, INFO.rid, 256));
}
/** A fresh epoch secret (rotations, a new household's keys). */
export const newEpochSecret = () => randomBytes(64);
/** Epoch secret → { encKey, macKey, notifyKey, watchKey }, all non-extractable. Epoch 0 of the own keyring = dataKeys(dataKey). */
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
/** fpr(pub) = b64url of the first 16 bytes of SHA-256("daily-tracker/v1/fpr" ‖ pub raw): 22 characters. */
export async function fpr(pub) { return b64u((await sha(cat(enc.encode(HH.fpr), unb64u(pub)))).slice(0, 16)); }
const privAad = (accountId) => enc.encode(HH.priv + '|' + accountId);
const privKek = async (dataKey) => { const b = await hkdfBits(dataKey, new Uint8Array(0), HH.priv, 256); const k = await aesKey(b); b.fill(0); return k; };
/** Raw public key (65 bytes, 0x04 ‖ x ‖ y) of a JWK. */
const rawOfJwk = (j) => cat(Uint8Array.of(4), unb64u(j.x), unb64u(j.y));
/**
 * A new account key pair (ECDH P-256): { pub (b64url raw, 87 chars), wrappedPriv (b64url iv12 ‖ AES-GCM(privWrap,
 * JSON {kty,crv,x,y,d}, aad "daily-tracker/v1/acct-priv|" + accountId)), priv (CryptoKey, NON-extractable) }.
 */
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
/**
 * The account's private key from its wrap (non-extractable), or null when it doesn't decrypt. Its x/y must equal the
 * server's `pub`; otherwise throws an Error with code 'KEY_MISMATCH' ("Your household key doesn't match").
 */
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
/**
 * A grant: an epoch secret (64 bytes) wrapped to a grantee's verified public key, authenticated by the sender's key
 * pair. wrapped = ephPub (65) ‖ iv (12) ‖ AES-GCM(K, es, aad = info) = 157 bytes (210 characters), K = HKDF(ECDH(eph,
 * granteePub) ‖ ECDH(senderPriv, granteePub), salt = SHA-256(ephPub ‖ granteePub), info).
 */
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
/** The epoch secret in a grant to this device's account, or null (wrong sender, keyring, epoch, grantee, or tampered). */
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
/** Invite link pieces: token = HKDF(secret, "…/hh-invite-token"); tokenHash = b64url(SHA-256(token)); the acceptance MAC. */
export async function inviteToken(secret) { return b64u(await hkdfBits(unb64u(secret), new Uint8Array(0), HH.token, 256)); }
export async function inviteTokenHash(token) { return b64u(await sha(unb64u(token))); }
export async function inviteMac(secret, inviteId, accountId, pub, role) {
  if (role !== 'owner' && role !== 'member') throw new Error('Bad role');
  const raw = await hkdfBits(unb64u(secret), new Uint8Array(0), HH.mac, 256);
  const k = await subtle().importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  raw.fill(0);
  return b64u(await subtle().sign('HMAC', k, enc.encode(`accept|${inviteId}|${accountId}|${pub}|${role}`)));
}
/**
 * The invite link fragment (QA L4): `hh=<id>.<secret>.<fpr>.<role>` with role `m` (member) or `o` (owner). The role is in
 * the MAC too: the accepting device refuses when peek's role differs from the link's, the confirming owner's device when
 * the invite's role differs from the one it made (`inv/<id>`).
 */
export function inviteFragment(id, secret, fpr, role) {
  if (role !== 'owner' && role !== 'member') throw new Error('Bad role');
  return `hh=${id}.${secret}.${fpr}.${role === 'owner' ? 'o' : 'm'}`;
}
/** { id, secret, fpr, role } from a link's fragment (with or without '#'), or null. */
export function parseInviteFragment(frag) {
  const m = /^#?hh=([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{22})\.([mo])$/.exec(String(frag || ''));
  return m ? { id: m[1], secret: m[2], fpr: m[3], role: m[4] === 'o' ? 'owner' : 'member' } : null;
}
/** Keyring storage on this device: `kr:<keyring>` = { epochs: { [e]: { encKey, macKey, notifyKey, watchKey } }, maxSeen }. */
export const loadKeyring = (kr) => idb('keys', 'readonly', (s) => s.get('kr:' + kr)).catch(() => null);
/** loadKeyring without swallowing a read error (null = not stored). */
export const loadKeyringStrict = (kr) => idb('keys', 'readonly', (s) => s.get('kr:' + kr)).then((r) => r || null);
export const saveKeyring = (kr, rec) => idb('keys', 'readwrite', (s) => s.put(rec, 'kr:' + kr));
/**
 * Store epoch `e` of keyring `kr` from its secret (non-extractable keys only). `readOnly`: a key only for reading old rows
 * (households: an own-keyring epoch from a former owner); never used to write (push, compaction, photo upload).
 */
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
/** An ephemeral P-256 key pair (private key non-extractable) and its raw public key (65 bytes) as base64url. */
export async function linkKeys() {
  const kp = await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  return { priv: kp.privateKey, pub: b64u(await subtle().exportKey('raw', kp.publicKey)) };
}
/** commit = b64url(SHA-256(pubN ‖ nonceN)). */
export const linkCommit = async (pubN, nonceN) => b64u(await sha(cat(unb64u(pubN), unb64u(nonceN))));
/** secretHash = b64url(SHA-256(linkSecret)). */
export const linkSecretHash = async (secret) => b64u(await sha(unb64u(secret)));
/** The 6-digit code both devices show / type. */
export async function linkCode(linkId, pubN, pubO, nonceN) {
  const x = await sha(cat(enc.encode('daily-tracker/v1/link-sas'), enc.encode(linkId), unb64u(pubN), unb64u(pubO), unb64u(nonceN)));
  const n = ((x[0] << 24) >>> 0) + (x[1] << 16) + (x[2] << 8) + x[3];
  return String(n % 1000000).padStart(6, '0');
}
/** K = HKDF(ECDH(priv, otherPub), salt = linkId, "daily-tracker/v1/link") as an AES-GCM key. */
async function linkKek(priv, otherPub, linkId) {
  const pub = await subtle().importKey('raw', unb64u(otherPub), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: pub }, priv, 256));
  const bits = await hkdfBits(shared, enc.encode(linkId), 'daily-tracker/v1/link', 256);
  shared.fill(0);
  const k = await aesKey(bits);
  bits.fill(0);
  return k;
}
/** O: the dataKey wrapped for N (AES-GCM, aad = linkId), base64url of 60 bytes. */
export async function linkWrap(priv, pubN, linkId, dk) {
  const k = await linkKek(priv, pubN, linkId);
  const iv = randomBytes(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(linkId) }, k, dk));
  return b64u(cat(iv, ct));
}
/** N: the dataKey from O's wrap, or null. */
export async function linkUnwrap(priv, pubO, linkId, wrapped) {
  try {
    const k = await linkKek(priv, pubO, linkId);
    const b = unb64u(wrapped);
    if (b.length !== 60) return null;
    const pt = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: enc.encode(linkId) }, k, b.slice(12)));
    return pt.length === 32 ? pt : null;
  } catch { return null; }
}
