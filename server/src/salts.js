// KDF salts (SYNC.md › Password for all + username change › Crypto). Switched accounts (`kdf = 2`) keep a random
// 32-byte salt per wrap, made by the client and stored next to the wrap. Legacy accounts (`kdf = 1`) use
// L(username) = SHA-256("daily-tracker/v1/" + username) until their one-time Security update. Unknown and former
// names get fakes F(kind, name) = HMAC-SHA-256(saltKey, "daily-tracker/fake-salt/v1/" + kind + "/" + name), with
// saltKey: 32 random bytes the Worker creates once in D1 `server_keys` (no Worker secret; no real salt depends on it).
import { b64urlEncode, b64urlDecode, utf8 } from './b64.js';
import { randomId } from './util.js';

/** The legacy salt of a username (already normalised), base64url (43 characters). */
export async function legacySalt(uname) {
  return b64urlEncode(await crypto.subtle.digest('SHA-256', utf8('daily-tracker/v1/' + uname)));
}

/** Statements that make sure the fake-salt key exists, and read it (put them in the same batch as the lookup). */
export function saltKeyStatements(env) {
  return [
    env.DB.prepare("INSERT OR IGNORE INTO server_keys (name, value) VALUES ('fakeSalt', ?1)").bind(randomId(32)),
    env.DB.prepare("SELECT value FROM server_keys WHERE name = 'fakeSalt'"),
  ];
}

/** F(kind, name) with the key read from server_keys (base64url, 43 characters). */
export async function fakeSalt(keyB64, kind, uname) {
  const key = await crypto.subtle.importKey('raw', b64urlDecode(keyB64), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64urlEncode(await crypto.subtle.sign('HMAC', key, utf8('daily-tracker/fake-salt/v1/' + kind + '/' + uname)));
}

/** The password salt the client must use for an account row: stored (kdf 2) or L(username) (kdf 1). */
export async function pwSaltOf(row) {
  return row.kdf === 2 ? row.pw_kdf_salt : legacySalt(row.username);
}
