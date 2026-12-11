// What a device needs locally to approve another device (the approve wrap).
import { getProfiles } from '../store.js';
import * as C from '../syncCrypto.js';
import * as F from '../fileSync.js';
import * as HH from '../household.js';
import { changed, deviceId, isSignedIn, patchState, readState, serverUrl, writeState } from './state.js';
import { SyncError, api } from './api.js';
import { isObj } from './flatten.js';
import { clearShadows, loadKept, loadShadow, saveKept, saveShadow, set_ridCache } from './shadows.js';
import { epoch, getKeys, keysMem, preserveForAccount, set_epoch, set_keysMem } from './cycle.js';
import { flowKey, holdKey } from './status.js';
import { checkMatches, setupKey, setupWrapOf } from './keys.js';
import { passkeysSupported } from './passkeys.js';
import { keyAuthBody, verifiedDataKey } from './google.js';

// ---------- approve wrap (SYNC.md › Approve from another device: what O needs locally) ----------
// keys › current › approve = { kek, wrap }: the dataKey under a non-extractable key made on this device, stored
// whenever the dataKey is in memory on a signed-in device; removed with the keys. The per-device switch
// (per account in localStorage `dailyTracker:approveOff`, a device setting like devicePasskeys: it survives sign-out
// and switching accounts) turns it off and deletes the wrap.
const APPROVE_OFF = 'dailyTracker:approveOff';
function approveOffFor(accountId) {
  if (!accountId) return false;
  try { return JSON.parse(localStorage.getItem(APPROVE_OFF) || '{}')[accountId] === true; } catch { return false; }
}
function setApproveOff(accountId, off) {
  if (!accountId) return;
  try {
    const m = JSON.parse(localStorage.getItem(APPROVE_OFF) || '{}');
    if (off) m[accountId] = true; else delete m[accountId];
    localStorage.setItem(APPROVE_OFF, JSON.stringify(m));
  } catch { /* ignore */ }
}
{ const st = readState(); if (st.approveOff && st.accountId) { setApproveOff(st.accountId, true); patchState({ approveOff: undefined }); } } // 1.34 betas kept it in sync state
export const approveOn = () => !approveOffFor(readState().accountId);
/** This device can approve new devices right now (it holds the approve wrap and the switch is on). */
export async function canApprove() { return isSignedIn() && approveOn() && !readState().locked && !!(await getKeys())?.approve; }
export async function approveKey() {
  const keys = await getKeys();
  if (!keys?.approve) return null;
  const dk = await C.unwrap(keys.approve.kek, keys.approve.wrap).catch(() => null);
  return dk && (await checkMatches(dk, keys)) ? dk : null;
}
/** The dataKey this device holds right now (just signed in, the approve wrap, an unfinished setup), checked; or null. */
export async function keyOnHand() {
  const keys = await getKeys();
  if (flowKey && keys && (await checkMatches(flowKey, keys))) return flowKey;
  return (await approveKey()) || (await setupKey());
}
export async function hasLocalKey() { return !!(await keyOnHand()); }
/** Is this session young enough that keyAuth alone proves it's the owner (server: < 15 min; a minute's margin)? */
export const freshSession = () => Date.now() - (readState().sessionAt || 0) < 14 * 60000;
/**
 * The proof for a passkey change on a switched account (QA change 3): the password's authKey, or keyAuth while the
 * session is fresh. Throws NEED_PROOF (before any passkey prompt) when neither is possible.
 */
export async function passkeyProof(dk, authKey) {
  if (authKey) return { authKey };
  if ((await getKeys())?.kdf !== 2) return {};
  if (dk && freshSession()) return keyAuthBody(dk);
  throw new SyncError(403, 'Enter your password to change passkeys.', 'NEED_PROOF');
}
/** The per-device switch "This device can approve new devices". Turning it on needs the dataKey (unlockWith when not on hand). */
export async function setApprove(on, unlockWith = {}) {
  const keys = await getKeys();
  if (!keys) throw new Error('This device can’t unlock your data yet.');
  if (!on) { delete keys.approve; await C.saveKeys(keys); setApproveOff(keys.accountId, true); changed(); return; }
  const dk = await verifiedDataKey(unlockWith);
  setApproveOff(keys.accountId, false);
  keys.approve = await C.localWrap(dk);
  await C.saveKeys(keys);
  changed();
}

// How this session was unlocked: 'prf' when a passkey's PRF output unlocked it (no need to offer a passkey again).
export let unlockedBy = null;
export const unlockedWithPasskey = () => unlockedBy === 'prf';

let paP = null;
/** A platform authenticator (Face ID, Touch ID, Windows Hello, the phone's fingerprint or face) is available. */
export function platformAuthenticator() {
  if (!passkeysSupported()) return Promise.resolve(false);
  if (!paP) {
    const ask = Promise.resolve().then(() => PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable?.()).then(Boolean).catch(() => false);
    paP = Promise.race([ask, new Promise((r) => setTimeout(() => r(false), 2000))]);
  }
  return paP;
}

// Passkeys registered or used on this device, per account (the passkey offer's rule, SYNC.md › Client flows).
const DEVICE_PK = 'dailyTracker:devicePasskeys';
export function devicePasskeys(accountId = readState().accountId) { try { const m = JSON.parse(localStorage.getItem(DEVICE_PK) || '{}'); return Array.isArray(m[accountId]) ? m[accountId] : []; } catch { return []; } }
export function rememberDevicePasskey(accountId, id) {
  if (!accountId || !id) return;
  try { const m = JSON.parse(localStorage.getItem(DEVICE_PK) || '{}'); m[accountId] = [...new Set([...(Array.isArray(m[accountId]) ? m[accountId] : []), id])].slice(-20); localStorage.setItem(DEVICE_PK, JSON.stringify(m)); } catch { /* ignore */ }
}

/**
 * Store the account's keys on this device. A different dataKey for the same account (the empty-account restart on
 * another device, SYNC.md › Key change for the same account): the keys are replaced, the photo state of the account
 * dropped (fids depend on macKey), a full pull follows and everything already uploaded is marked pending again, so
 * edits made here while offline upload under the new key.
 */
export async function storeKeys(accountId, dataKey, { wrappedPw = null, wrappedGp = null, pwSalt = null, kdf = null } = {}) {
  const { encKey, macKey } = await C.dataKeys(dataKey);
  const check = await C.keyCheck(macKey);
  const prev = await C.loadKeys();
  const changedKey = !!(prev && prev.accountId === accountId && prev.check && prev.check !== check);
  const rec = { accountId, encKey, macKey, check, ...(wrappedPw ? { wrappedPw } : {}), ...(wrappedGp ? { wrappedGp } : {}), ...(pwSalt ? { pwSalt } : {}), ...(kdf ? { kdf } : {}) };
  const st = readState();
  if (st.setupPending && st.accountId === accountId) rec.setup = await setupWrapOf(dataKey, keysMem?.setup?.at || Date.now());
  if (!approveOffFor(accountId)) rec.approve = await C.localWrap(dataKey);
  // The account key pair (households) stays with the same keys; it is only made / fetched by ensureKeyPair.
  if (prev && prev.accountId === accountId && !changedKey && prev.priv) { rec.priv = prev.priv; rec.pub = prev.pub; }
  // The account-private record keys (acct/*, QA H2). First time on this device for the same keys: private rows pulled
  // before were passed over, so everything is pulled once more.
  const pk = await C.privateKeys(dataKey);
  rec.pEnc = pk.encKey; rec.pMac = pk.macKey;
  // The own keyring's epoch-0 notify and watch keys (stage 4b: Watch tags and notification text), made from the same dataKey.
  const nk = await C.epochKeys(await C.epochSecret0(dataKey));
  rec.notifyKey = nk.notifyKey; rec.watchKey = nk.watchKey;
  if (prev && prev.accountId === accountId && !changedKey && !prev.pEnc) patchState({ full: true, privPulled: null });
  else if (!prev || prev.accountId !== accountId || changedKey || !prev.pEnc) patchState({ full: true, privPulled: null });
  if (changedKey) await keyChangeReset(accountId);
  await C.saveKeys(rec);
  set_keysMem(rec);
  holdKey(dataKey);
}
async function keyChangeReset(accountId) {
  await F.stopFiles();
  await C.idb('shadow', 'readwrite', (s) => s.delete('files:' + accountId)).catch(() => {});
  const s = readState();
  for (const pid of s.synced || []) {
    const sh = await loadShadow(pid).catch(() => ({}));
    for (const e of Object.values(sh)) if (Array.isArray(e)) e[3] = 1;
    await saveShadow(pid, sh);
  }
  for (const [pid, a] of Object.entries(s.kept || {})) {
    if (a !== accountId) continue;
    const rec = await loadKept(pid);
    if (!rec || !isObj(rec.shadow)) continue;
    for (const e of Object.values(rec.shadow)) if (Array.isArray(e)) e[3] = 1;
    await saveKept(pid, rec).catch(() => {});
  }
  set_ridCache({ keysRef: null, byK: new Map(), byRid: new Map() });
  patchState({ cursor: 0, full: true, privPulled: null, rk: null, rkp: null, legacyRk: null, skipped: false });
  F.resumeFiles();
}
/** Keep the signed-in account's pwSalt / kdf (from a sign-in answer or GET /api/account) with its keys. */
export async function noteSalt(pwSalt, kdf, { verified = false } = {}) {
  const keys = await getKeys();
  if (!keys || (!pwSalt && !kdf)) return;
  // Unswitched keys only become "switched" once they are known to be the account's (a restart elsewhere replaces the
  // dataKey: stamping old keys kdf 2 would make them look valid for good).
  if (kdf === 2 && keys.kdf !== 2 && !verified) return;
  if ((pwSalt && keys.pwSalt !== pwSalt) || (kdf && keys.kdf !== kdf)) {
    if (pwSalt) keys.pwSalt = pwSalt;
    if (kdf) keys.kdf = kdf;
    await C.saveKeys(keys).catch(() => {});
  }
}
/** This device's keys can be used for a sign-in answer `r` of the same account (no restart may have replaced them). */
function keysStillValid(have, r) {
  if (!have || have.accountId !== r.accountId) return false;
  if (r.kdf === undefined) return true;                // an older server: keys never change
  if (r.kdf === 1) return have.kdf !== 2;              // still unswitched: the dataKey can't have changed
  return have.kdf === 2 && have.pwSalt === r.pwSalt;  // switched: same password wrap as when these keys were stored
}
/**
 * keysStillValid, or (a switched account whose password salt changed: a password change elsewhere keeps the dataKey,
 * a restart doesn't) the account's own records decrypt with the keys here. An empty account can't tell: unlock again.
 */
/** Do the account's first records decrypt with these keys? false for an empty account or any error (can't tell). */
export async function recordsOpenWith(keys, token) {
  if (!keys?.encKey || !token) return false;
  try {
    const p = await api('GET', '/api/sync/pull?since=0&limit=20&epochs=1', undefined, { token });
    // Epoch-0 rows only: they are what the dataKey's own keys open (later epochs come from grants).
    const recs = (Array.isArray(p.records) ? p.records : []).filter((x) => x && x.blob && !(x.epoch > 0) && !x.private);
    if (!recs.length) return false;
    for (const rec of recs) if ((await C.decryptRecord(keys.encKey, rec.rid, rec.blob)) === null) return false;
    return true;
  } catch { return false; }
}
export async function keysStillUsable(have, r) {
  if (keysStillValid(have, r)) return true;
  if (!have || have.accountId !== r.accountId || r.kdf !== 2 || have.kdf !== 2) return false;
  if (!(await recordsOpenWith(have, r.token))) return false;
  have.pwSalt = r.pwSalt;
  if (r.wrappedPw) have.wrappedPw = r.wrappedPw;
  await C.saveKeys(have).catch(() => {});
  return true;
}

/** Before signing in to an account: leave the previous one's sync state behind (data stays). */
export async function resetForAccount(accountId) {
  const s = readState();
  if (s.accountId && s.accountId !== accountId) {
    // The previous account's profiles stay here as copies kept from it (with their shadows), exactly
    // like "Keep copies": signing in to it again later carries on where it stopped.
    await F.stopFiles();
    const pres = await preserveForAccount(s);
    await clearShadows();
    await C.clearKeys().catch(() => {});
    await HH.wipeLocal().catch(() => {}); // other people's data never stays when switching accounts
    set_keysMem(null);
    const local = new Set(getProfiles().map((p) => p.id));
    const kept = { ...Object.fromEntries(Object.entries(s.kept || {}).filter(([id]) => local.has(id))), ...pres.kept };
    writeState({ dev: s.dev || deviceId(), kept, keptDeletes: { ...(s.keptDeletes || {}), ...pres.keptDeletes } });
  }
}

export function startSession(r, username, { created = false, via = null } = {}) {
  const prev = readState();
  const same = prev.accountId === r.accountId;
  patchState({
    accountId: r.accountId, username: r.username || username, displayName: typeof r.displayName === 'string' && r.displayName ? r.displayName : null, token: r.token, sessionId: r.sessionId,
    serverUrl: serverUrl(), expired: false, locked: false, error: null, signingOut: false, paused: null, syncPause: null,
    via, // how this session started: 'google', 'passkey', 'link', 'password', 'recovery', 'create'
    sessionAt: Date.now(), // a session < 15 min old counts as a proof for confirm-type changes (with keyAuth)
    lockWith: null, lockGp: null, lockPrf: null, lockPwSalt: null, lockKdf: null, // what can unlock a locked sign-in (see unlock)
    invited: !!r.invited, // made with an invite code: never uploads nor applies the owner's register key
    ...(same ? {} : { synced: [], cursor: 0, full: true, privPulled: null, fresh: {}, merge: {}, deletes: {}, waitReadable: {}, lastOk: null, pulled: created, known: {}, refusedDeletes: {}, cantSync: null, resumed: {}, rk: null, rkp: null, legacyRk: null, skipped: false, behind: false, hh: null, spaces: null, hhTrust: null, hhTrustOut: null, hhPrefs: null, hhPrefsOut: null, pendingDisplayName: null, keepProfileName: null, displayNameRefusal: null, hhView: null, hhUnverified: null, hhWaiting: null, hhNotices: null, hhGone: null, hhCompact: null }),
  });
  unlockedBy = null;
  set_epoch(epoch + 1);
  F.resumeFiles();
  changed();
}

/** True when the signed-in account was made with an invite code (it never gets the owner's register key). */
export const isInvitedAccount = () => !!readState().invited;

export const set_unlockedBy = (v) => (unlockedBy = v);
