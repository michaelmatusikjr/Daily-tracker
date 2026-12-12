// Password salts (docs/sync/accounts.md). Each account keeps a random 32-byte salt, made by the client. Unknown and former
// names get fakes F(name) = HMAC-SHA-256(saltKey, "daily-tracker/fake-salt/v1/pw/" + name), with saltKey: 32 random bytes
// the Worker creates once in D1 `server_keys`, so a salt lookup never tells whether a name exists.
import { b64urlEncode, b64urlDecode, utf8 } from './b64.js';
import { randomId } from './util.js';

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
