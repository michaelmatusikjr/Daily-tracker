// Web Push with WebCrypto only: VAPID (RFC 8292) and aes128gcm message encryption (RFC 8291 / 8188), one record.
import { b64urlEncode, b64urlDecode, utf8, concat } from './b64.js';

const subtle = () => crypto.subtle;
const RECORD_SIZE = 4096;

async function hkdf(salt, ikm, info, length) {
  const key = await subtle().importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** `opts.salt` / `opts.asKeyPair` exist only so tests can make the output deterministic. */
export async function encryptPayload(payload, { p256dh, auth }, opts = {}) {
  const uaPublic = b64urlDecode(p256dh);
  const authSecret = b64urlDecode(auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error('invalid p256dh key');
  if (authSecret.length !== 16) throw new Error('invalid auth secret');
  if (payload.length > RECORD_SIZE - 17 - 86) throw new Error('payload too large');
  const asKeys = opts.asKeyPair || await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await subtle().exportKey('raw', asKeys.publicKey));
  const uaKey = await subtle().importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: uaKey }, asKeys.privateKey, 256));
  const ikm = await hkdf(authSecret, ecdhSecret, concat(utf8('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = opts.salt || crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, utf8('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, utf8('Content-Encoding: nonce\0'), 12);
  const key = await subtle().importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(payload, new Uint8Array([2]))));
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = asPublic.length;
  return concat(header, asPublic, ct);
}

export async function importVapidKeys(publicKey, privateKey) {
  const pub = b64urlDecode(publicKey);
  const d = b64urlDecode(privateKey);
  if (pub.length !== 65 || pub[0] !== 4 || d.length !== 32) throw new Error('invalid VAPID keys');
  const jwk = { kty: 'EC', crv: 'P-256', x: b64urlEncode(pub.slice(1, 33)), y: b64urlEncode(pub.slice(33)), d: b64urlEncode(d), ext: true };
  const key = await subtle().importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return { key, publicKey: b64urlEncode(pub) };
}

export async function vapidAuth(endpoint, { key, publicKey }, subject, nowSec = Math.floor(Date.now() / 1000)) {
  const aud = new URL(endpoint).origin;
  const enc = (o) => b64urlEncode(utf8(JSON.stringify(o)));
  const unsigned = `${enc({ typ: 'JWT', alg: 'ES256' })}.${enc({ aud, exp: nowSec + 12 * 3600, sub: subject })}`;
  // WebCrypto ECDSA signatures are already raw r||s, as JWS ES256 wants.
  const sig = new Uint8Array(await subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(unsigned)));
  return `vapid t=${unsigned}.${b64urlEncode(sig)}, k=${publicKey}`;
}

/** → { status, ok, gone } (gone: the subscription is dead, 404/410). */
export async function sendPush(sub, payloadObj, { vapid, subject, ttl = 1800, urgency = 'high', authCache = null, fetchImpl = fetch, timeoutMs = 10000 }) {
  const body = await encryptPayload(utf8(JSON.stringify(payloadObj)), sub);
  const origin = new URL(sub.endpoint).origin;
  let authorization = authCache?.get(origin);
  if (!authorization) { authorization = await vapidAuth(sub.endpoint, vapid, subject); authCache?.set(origin, authorization); }
  const res = await fetchImpl(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: authorization, TTL: String(ttl), Urgency: urgency,
      'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
    },
    body,
    signal: AbortSignal.timeout(timeoutMs), // a slow push service can't hold the cron run
  });
  return { status: res.status, ok: res.status >= 200 && res.status < 300, gone: res.status === 404 || res.status === 410 };
}
