// The account server's generation, the account key pair and pending unlock setups.
import * as C from '../syncCrypto.js';
import { changed, isSignedIn, patchState, readState, serverUrl } from './state.js';
import { SyncError, api, authed } from './api.js';
import { getKeys, scheduleSync } from './cycle.js';
import { keyOnHand } from './approveWrap.js';

// ---------- the account server's generation (SYNC.md › Password for all) ----------
// accountApi 2 (server 1.8.0): random per-wrap salts, the salt lookup, the Security update, approve from another
// device, rename, optional recovery key. An older server (a friend's own server not updated): legacy mode, L(name)
// salts everywhere, none of the new things offered.
let apiGen = null; // { url, v }
export async function serverGen() {
  const url = readState().serverUrl || serverUrl();
  if (apiGen && apiGen.url === url) return apiGen.v;
  const r = await api('GET', '/api/health', undefined, { url });
  apiGen = { url, v: r && r.accountApi === 2 ? 2 : 1, hh: !!r && r.householdApi === 1, dn: !!r && r.displayNameApi === 1, hw: !!r && r.householdWatchApi === 1, hr: !!r && r.householdRemindApi === 1, ht: !!r && r.householdThanksApi === 1 };
  return apiGen.v;
}
/** The account server has households (server 1.9.0, `householdApi: 1`); offline or an older server: false. */
export async function householdApi() { try { await serverGen(); return !!apiGen?.hh; } catch { return false; } }
/** The account server has display names (server 1.10.0, `displayNameApi: 1`); offline or an older server: false. */
export async function displayNameApi() { try { await serverGen(); return !!apiGen?.dn; } catch { return false; } }
/** The account server has Watch and Nudge (server 1.11.0, `householdWatchApi: 1`); offline or an older server: false. */
export async function householdWatchApi() { try { await serverGen(); return !!apiGen?.hw; } catch { return false; } }
/** The account server schedules household reminders (server 2.0.0, `householdRemindApi: 1`) / has the thanks route (`householdThanksApi: 1`); offline or older: false. */
export async function householdRemindApi() { try { await serverGen(); return !!apiGen?.hr; } catch { return false; } }
export async function householdThanksApi() { try { await serverGen(); return !!apiGen?.ht; } catch { return false; } }
/** As householdApi, but null when it can't be known right now (offline, a server error). */
export async function householdApiKnown() { try { await serverGen(); return !!apiGen?.hh; } catch { return null; } }

// ---------- the account key pair (SYNC.md › Households › Migration of existing accounts) ----------
// After any unlock (the dataKey on hand: sign-in, unlock, sign-up, or this device's approve wrap) a device makes sure the
// account has its ECDH key pair: made here and sent once (409 KEY_EXISTS: another device was first, use that one), then
// the private key is unwrapped, checked against the server's pub and kept NON-extractable in keys › current › priv.
// Nothing visible; failures are retried at the next page load. kdf 1 accounts get theirs after the Security update.
const kpTried = new Set(); // accountIds this page already tried
let kpBusy = null;
export function ensureKeyPair(dk = null) {
  // A run already busy (a sync cycle starts one without a dataKey): a caller's dataKey runs after it, never dropped (QA F1).
  if (dk && kpBusy) return kpBusy.then(() => ensureKeyPair(dk));
  if (!kpBusy) kpBusy = keyPairOnce(dk).catch((e) => { console.warn('Household key:', e?.message || e); }).finally(() => { kpBusy = null; });
  return kpBusy;
}
/**
 * The account-private record keys (QA H2) for keys stored before 1.37, once the dataKey is on hand; then a full pull.
 * `dk`: a dataKey the caller just unlocked (households: the password typed at the prompt), checked against the keys here.
 */
let pkBusy = null;
export function ensurePrivateKeys(dk = null) {
  if (dk && pkBusy) return pkBusy.then(() => ensurePrivateKeys(dk));
  if (!pkBusy) pkBusy = privateKeysOnce(dk).catch((e) => { console.warn('Private keys:', e?.message || e); }).finally(() => { pkBusy = null; });
  return pkBusy;
}
async function privateKeysOnce(given = null) {
  const s = readState();
  const keys = await getKeys();
  if (!s.token || !keys || keys.pEnc || keys.accountId !== s.accountId) return;
  if (!(await householdApi())) return; // private records need server 1.9.0
  const dk = given && (await checkMatches(given, keys)) ? given : await keyOnHand().catch(() => null);
  if (!dk) return; // waits for the next unlock
  const pk = await C.privateKeys(dk);
  const k2 = await getKeys();
  if (!k2 || k2.pEnc || k2.accountId !== keys.accountId || k2.check !== keys.check || readState().accountId !== keys.accountId) return;
  k2.pEnc = pk.encKey; k2.pMac = pk.macKey;
  await C.saveKeys(k2);
  patchState({ full: true, privPulled: null });
  scheduleSync(0);
}
/** Devices with keys from before 1.43: the own keyring's epoch-0 notify / watch keys, once the dataKey is on hand (nothing to pull). */
let nkBusy = null;
export function ensureNotifyKeys(dk = null) {
  if (!nkBusy) nkBusy = notifyKeysOnce(dk).catch((e) => { console.warn('Notify keys:', e?.message || e); }).finally(() => { nkBusy = null; });
  return nkBusy;
}
async function notifyKeysOnce(given = null) {
  const s = readState();
  const keys = await getKeys();
  if (!s.token || !keys || keys.notifyKey || keys.accountId !== s.accountId) return;
  const dk = given && (await checkMatches(given, keys)) ? given : await keyOnHand().catch(() => null);
  if (!dk) return; // waits for the next unlock
  const nk = await C.epochKeys(await C.epochSecret0(dk));
  const k2 = await getKeys();
  if (!k2 || k2.notifyKey || k2.accountId !== keys.accountId || k2.check !== keys.check || readState().accountId !== keys.accountId) return;
  k2.notifyKey = nk.notifyKey; k2.watchKey = nk.watchKey;
  await C.saveKeys(k2);
  changed();
}
async function keyPairOnce(given = null) {
  const s = readState();
  const keys = await getKeys();
  if (!s.token || !keys || keys.priv || (!given && kpTried.has(keys.accountId)) || keys.accountId !== s.accountId) return;
  if (!(await householdApi())) return;
  const dk = given && (await checkMatches(given, keys)) ? given : await keyOnHand().catch(() => null);
  if (!dk) return; // waits for the next unlock
  const aid = keys.accountId, token = s.token;
  kpTried.add(aid);
  // Offline, a server error or a rate limit: tried again at the next sync (anything else: at the next page load).
  try { await keyPairFor(aid, token, dk, keys); } catch (e) { if (e instanceof SyncError && (e.status === 0 || e.status >= 500 || e.status === 429)) kpTried.delete(aid); throw e; }
}
async function keyPairFor(aid, token, dk, keys) {
  const still = () => readState().token === token && readState().accountId === aid;
  let me = null;
  try { me = await authed('GET', '/api/household/keys/me'); } catch (e) { if (e.status !== 404) throw e; }
  if (!still()) return;
  if (!me) {
    const kp = await C.newAccountKeyPair(dk, aid);
    try {
      await authed('POST', '/api/household/keys', { pub: kp.pub, wrappedPriv: kp.wrappedPriv, keyAuth: await C.keyAuth(dk) });
      me = { pub: kp.pub, wrappedPriv: kp.wrappedPriv };
    } catch (e) {
      if (e.code === 'SECURITY_UPDATE_FIRST') return; // after the Security update (tried again at the next page load)
      if (e.code !== 'KEY_EXISTS') throw e;
      me = await authed('GET', '/api/household/keys/me');
    }
  }
  if (!still() || typeof me?.pub !== 'string' || typeof me?.wrappedPriv !== 'string') return;
  let priv = null;
  try { priv = await C.unwrapAccountPriv(dk, aid, me.wrappedPriv, me.pub); } catch (e) { if (e?.code !== 'KEY_MISMATCH') throw e; }
  if (!priv) {
    // Never used: a key the server answers that this account's dataKey didn't make, or whose pub isn't its own.
    patchState({ hhKeyError: true });
    console.warn('Your household key doesn’t match');
    changed();
    return;
  }
  const k2 = await getKeys();
  if (!still() || !k2 || k2.accountId !== aid || k2.check !== keys.check) return;
  k2.priv = priv; k2.pub = me.pub;
  await C.saveKeys(k2);
  if (readState().hhKeyError) patchState({ hhKeyError: false });
}
/** The account server knows the 1.8.0 sign-in (a cached answer; false until it was asked once). */
export const serverV2 = () => !!apiGen && apiGen.url === (readState().serverUrl || serverUrl()) && apiGen.v === 2;
/** Ask the server once which sign-in it speaks (offline: false). */
export async function checkServer() { try { return (await serverGen()) === 2; } catch { return false; } }

/** Password salt of a username: the lookup on a 1.8.0 server, else L(name). */
export async function lookupSalt(uname) {
  if ((await serverGen()) !== 2) return { salt: await C.legacySalt(uname), recSalt: null, legacy: true };
  const r = await api('POST', '/api/account/salt', { username: uname });
  C.saltBytes(r.salt);
  return { salt: r.salt, recSalt: typeof r.recSalt === 'string' ? r.recSalt : null, legacy: false };
}

// ---------- unlock setup (SYNC.md › Face ID first; only setups already pending are honoured) ----------
// An account made with Google and no passphrase by 1.25–1.32 has only the recovery wrap until a passkey with PRF, a
// passphrase or (since 1.33) a password is attached. Until then this device keeps the dataKey wrapped with a
// NON-extractable local key (keys record › setup), dropped once the account has another wrap, or after 7 days.
export const SETUP_TTL = 7 * 24 * 3600 * 1000;
export async function setupWrapOf(dk, at = Date.now()) { return { ...(await C.localWrap(dk)), at }; }
const PENDING_KEY = 'pendingSetup';
export const loadPending = () => C.idb('keys', 'readonly', (st) => st.get(PENDING_KEY)).catch(() => null);
export const clearPending = () => C.idb('keys', 'readwrite', (st) => st.delete(PENDING_KEY)).catch(() => {});
export async function holdSetupKey(dk, at = Date.now()) {
  patchState({ setupPending: true });
  const keys = await getKeys();
  if (keys) { keys.setup = await setupWrapOf(dk, at); await C.saveKeys(keys).catch(() => {}); }
  changed();
}
/** The dataKey from the local setup wrap (checked against this device's key), or null. */
export async function setupKey() {
  if (!readState().setupPending) return null;
  const keys = await getKeys();
  if (!keys?.setup) return null;
  if (!keys.setup.at) { keys.setup.at = Date.now(); await C.saveKeys(keys).catch(() => {}); }
  if (Date.now() - keys.setup.at > SETUP_TTL) { delete keys.setup; await C.saveKeys(keys).catch(() => {}); return null; }
  const dk = await C.unwrap(keys.setup.kek, keys.setup.wrap).catch(() => null);
  return dk && (await checkMatches(dk, keys)) ? dk : null;
}
export async function finishSetup() {
  const keys = await getKeys();
  if (keys?.setup) { delete keys.setup; await C.saveKeys(keys).catch(() => {}); }
  await clearPending();
  if (readState().setupPending) { patchState({ setupPending: false }); changed(); }
}
/** Signed in to an account whose only unlock besides the recovery key isn't set up yet (made by 1.25–1.32). */
export const unlockSetupPending = () => isSignedIn() && !!readState().setupPending;
export async function checkMatches(dk, keys) {
  const { macKey } = await C.dataKeys(dk);
  return (await C.keyCheck(macKey)) === keys.check;
}
