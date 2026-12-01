// Google sign-in (SYNC.md › Google sign-in): verify a Google ID token ourselves (RS256 against Google's
// published keys). Google only proves who the person is; it never sees or holds anything that decrypts
// the account's data (the passphrase wrap `wrappedGp` is opaque ciphertext to this server too).
import { b64urlDecode } from './b64.js';
import { sha256Hex } from './util.js';

export const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);
const SKEW_MS = 2 * 60000;            // clock skew allowed on exp / iat
const JWKS_TTL_MS = 3600000;          // default cache life when Google sends no max-age
const JWKS_MISS_REFETCH_MS = 60000;   // an unknown kid refetches at most once a minute

export class GoogleTokenError extends Error {}
const fail = (m) => { throw new GoogleTokenError(m); };

// Module-level cache (one per isolate): { keys: Map(kid → CryptoKey), exp, fetchedAt }.
let cache = null;
/** Tests only: forget the cached keys. */
export function resetGoogleKeys() { cache = null; }

const STALE_KEYS_MS = 60 * 60000; // how long an expired key list may still be used when Google can't be reached
async function fetchKeys(now) {
  const res = await fetch(GOOGLE_JWKS_URL, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Google keys: HTTP ${res.status}`);
  const body = await res.json();
  const keys = new Map();
  for (const k of Array.isArray(body?.keys) ? body.keys : []) {
    if (k?.kty !== 'RSA' || typeof k.kid !== 'string' || (k.alg && k.alg !== 'RS256') || (k.use && k.use !== 'sig')) continue;
    try {
      keys.set(k.kid, await crypto.subtle.importKey('jwk', { kty: 'RSA', n: k.n, e: k.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']));
    } catch { /* skip a malformed key */ }
  }
  const m = /max-age=(\d+)/.exec(res.headers.get('Cache-Control') || '');
  const ttl = m ? Math.min(Number(m[1]) * 1000, 24 * JWKS_TTL_MS) : JWKS_TTL_MS;
  cache = { keys, exp: now + ttl, fetchedAt: now };
  return cache;
}
async function keyFor(kid, now) {
  if (!cache || cache.exp <= now) {
    // If Google's key list can't be fetched, keep using the stale one for up to an hour instead of failing every sign-in.
    try { await fetchKeys(now); } catch (e) { if (!cache || now - cache.exp > STALE_KEYS_MS) throw e; console.error('Google keys: using the stale list', e?.message); }
  }
  let k = cache.keys.get(kid);
  if (!k && now - cache.fetchedAt >= JWKS_MISS_REFETCH_MS) { // Google rotated its keys
    try { await fetchKeys(now); k = cache.keys.get(kid); } catch (e) { if (now - cache.exp > STALE_KEYS_MS) throw e; }
  }
  return k || null;
}

function part(s, what) {
  try { return JSON.parse(new TextDecoder().decode(b64urlDecode(s))); } catch { return fail(`Bad token ${what}`); }
}

/**
 * Verify a Google ID token for `clientId` with the expected `nonce` (a server challenge, single use).
 * Returns { sub }. Throws GoogleTokenError for anything wrong (signature, iss, aud, azp, exp, iat, nonce).
 */
export async function verifyGoogleIdToken(token, { clientId, nonce, now }) {
  if (!clientId) fail('Google sign-in is not set up');
  if (typeof token !== 'string' || token.length > 4096) fail('Bad token');
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((p) => !/^[A-Za-z0-9_-]+$/.test(p))) fail('Bad token');
  const head = part(parts[0], 'header'), claims = part(parts[1], 'payload');
  if (!head || head.alg !== 'RS256' || typeof head.kid !== 'string' || !head.kid) fail('Bad token algorithm');
  if (!claims || typeof claims !== 'object') fail('Bad token payload');
  const key = await keyFor(head.kid, now);
  if (!key) fail('Unknown signing key');
  let sig;
  try { sig = b64urlDecode(parts[2]); } catch { fail('Bad signature'); }
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, sig, new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!ok) fail('Bad signature');
  if (!ISSUERS.has(claims.iss)) fail('Wrong issuer');
  if (claims.aud !== clientId) fail('Wrong audience');
  if (claims.azp !== undefined && claims.azp !== clientId) fail('Wrong authorized party');
  if (!Number.isFinite(claims.exp) || claims.exp * 1000 <= now - SKEW_MS) fail('Token expired');
  if (!Number.isFinite(claims.iat) || claims.iat * 1000 > now + SKEW_MS) fail('Token issued in the future');
  if (typeof nonce !== 'string' || !nonce || claims.nonce !== nonce) fail('Wrong nonce');
  if (typeof claims.sub !== 'string' || !/^[\x21-\x7e]{1,255}$/.test(claims.sub)) fail('Bad subject');
  return { sub: claims.sub };
}

/** What the server stores for a Google account: a hash of its stable `sub`, never the email. */
export const googleSubHash = (sub) => sha256Hex('daily-tracker/google-sub/' + sub);
