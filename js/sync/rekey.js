// Settling a key change this device started under an older version (the Security update was removed in 2.4.4;
// docs/sync/password-switch.md), and learning a switch done elsewhere. Remove once no device can hold `keys.rekey`.
import * as C from '../syncCrypto.js';
import { readState } from './state.js';
import { authed } from './api.js';
import { getKeys, scheduleSync } from './cycle.js';
import { noteSalt, recordsOpenWith, storeKeys } from './approveWrap.js';

async function dropRekey() { const k = await getKeys(); if (k?.rekey) { delete k.rekey; await C.saveKeys(k).catch(() => {}); } }
/**
 * A restart whose answer was lost: if the server's password salt is ours the restart is in and the kept dataKey is
 * adopted; still unswitched means it never happened. Sync waits until resolved.
 */
export async function resolveRekey() {
  const keys = await getKeys();
  if (!keys?.rekey) return 'none';
  let r;
  // No answer (offline, 5xx) or the session ended: undecided, the key is kept. A new sign-in stores the account's
  // own keys, which settles it.
  try { r = await authed('GET', '/api/account'); } catch { return 'undecided'; }
  const rk = (await getKeys())?.rekey;
  if (!rk) return 'none';
  let out;
  if (r.kdf === 2 && r.pwSalt === rk.pwSalt) {
    const dk = await C.unwrap(rk.kek, rk.wrap).catch(() => null);
    if (!dk) return 'undecided';
    await dropRekey();
    await storeKeys(keys.accountId, dk, { wrappedPw: rk.wrappedPw, pwSalt: rk.pwSalt, kdf: 2 });
    out = 'adopted';
  } else {
    // Still unswitched, or switched with another salt (another device won): not ours.
    await dropRekey();
    if (r.kdf === 2) await refreshAccountKeys();
    out = 'none';
  }
  scheduleSync(0);
  return out;
}
/** After a switch done elsewhere, or a lost answer. */
export async function refreshAccountKeys() {
  try {
    const r = await authed('GET', '/api/account');
    const keys = await getKeys();
    const verified = r.kdf === 2 && keys?.kdf !== 2 ? await recordsOpenWith(keys, readState().token) : false;
    await noteSalt(r.pwSalt, r.kdf, { verified });
  } catch { /* next time */ }
}
