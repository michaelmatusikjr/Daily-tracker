// Google sign-in and its passphrase.
import { registerKeyMeta, setRegisterKey } from '../push.js';
import * as C from '../syncCrypto.js';
import { changed, patchState, readState } from './state.js';
import { SyncError, api, authed, deviceName, plainError } from './api.js';
import { getKeys, set_keysMem } from './cycle.js';
import { flowKey } from './status.js';
import { SETUP_TTL, checkMatches, clearPending, holdSetupKey, loadPending } from './keys.js';
import { keyOnHand, keysStillUsable, noteSalt, resetForAccount, startSession, storeKeys } from './approveWrap.js';
import { afterLogin, createError, createHeaders, passwordWrap, recoveryStart, setCtx, set_signinCtx } from './signIn.js';
import { dataKeyFromPassword, lockWithOf, passkeysSupported, set_pendingUnlock } from './passkeys.js';

// ---------- Google sign-in (SYNC.md › Google sign-in; Password for all) ----------
// Google proves who the person is; the data key stays end-to-end encrypted: on a new device it is unwrapped with a
// passkey, the password, approval from another device, or the recovery key. The server never holds anything that can decrypt.
export const GOOGLE_NO_ACCOUNT = 'Couldn’t sign in with that Google account. If it isn’t linked yet, sign in with your username and password, then add Google sign-in in Settings › Account.';
export function googleError(e) {
  if (e?.status === 400 && /challenge|ticket/i.test(e.message)) return 'Google sign-in took too long – try again.';
  return plainError(e);
}
/** A single-use challenge for the next Google button: { challengeId, nonce, clientId }. */
export function googleOptions() { return api('POST', '/api/google/options', {}); }

/**
 * Sign in with a Google ID token. Resolves like passkeySignIn. A valid token with no account linked throws a SyncError
 * with code GOOGLE_NOT_LINKED and `.signupTicket` (the Create account sheet attaches Google with it).
 */
export async function googleSignIn({ challengeId, idToken }) {
  let r;
  try { r = await api('POST', '/api/google/login', { challengeId, idToken, deviceName: deviceName() }); } catch (e) {
    if (e.status === 404 && e.code === 'GOOGLE_NOT_LINKED' && typeof e.data?.signupTicket === 'string') {
      const x = new SyncError(404, 'No account is linked to this Google account yet.', 'GOOGLE_NOT_LINKED');
      x.signupTicket = e.data.signupTicket;
      throw x;
    }
    throw new Error(e.status === 401 ? GOOGLE_NO_ACCOUNT : googleError(e));
  }
  const uname = r.username;
  await resetForAccount(r.accountId);
  // An account made here (1.25–1.32) whose create answer never arrived: adopt its pending setup.
  const adopted = await adoptPendingSetup(r, uname);
  if (adopted) return adopted;
  const have = await C.loadKeys();
  if (await keysStillUsable(have, r)) {
    if (r.wrappedGp && have.wrappedGp !== r.wrappedGp) { have.wrappedGp = r.wrappedGp; await C.saveKeys(have).catch(() => {}); }
    set_keysMem(have); startSession(r, uname, { via: 'google' }); await noteSalt(r.pwSalt, r.kdf);
    setCtx(r.accountId, r, { via: 'google' });
    return afterLogin();
  }
  // A new device: a passkey first (the account's PRF passkeys), then the password, approval, the recovery key.
  const prfKeys = Array.isArray(r.prfKeys) ? r.prfKeys.filter((k) => k && typeof k.id === 'string' && typeof k.wrappedPrf === 'string') : [];
  set_pendingUnlock({ accountId: r.accountId, username: uname, wrappedPw: r.wrappedPw || null, pwSalt: r.pwSalt || null, kdf: r.kdf ?? null, wrappedGp: r.wrappedGp || null, google: true, prfKeys, r });
  startSession(r, uname, { via: 'google' });
  patchState({ locked: true, lockWith: lockWithOf({ ...r, prfKeys }), lockGp: r.wrappedGp || null, lockPrf: prfKeys.length ? prfKeys : null, lockPwSalt: r.pwSalt || null, lockKdf: r.kdf || null });
  changed();
  return { needsUnlock: true, username: uname, google: true, faceId: prfKeys.length > 0 && passkeysSupported() };
}

/** Resume a Face ID-first sign-up from 1.25–1.32 that didn't finish here: { ok, resumed, recovery, setup } or null. */
async function adoptPendingSetup(r, uname) {
  const pend = await loadPending();
  if (!pend || pend.username !== C.normUsername(r.username || uname)) return null;
  if (!(Date.now() - pend.createdAt < SETUP_TTL)) { await clearPending(); return null; }
  if (r.hasPassword !== false || r.wrappedGp || (Array.isArray(r.prfKeys) && r.prfKeys.length)) return null;
  const dk = await C.unwrap(pend.kek, pend.wrap).catch(() => null);
  const rec = await C.unwrap(pend.kek, pend.wrapRec).catch(() => null);
  if (!dk || !rec) return null;
  const { macKey } = await C.dataKeys(dk);
  if ((await C.keyCheck(macKey)) !== pend.check) return null;
  await storeKeys(r.accountId, dk, { pwSalt: r.pwSalt, kdf: r.kdf || 1 });
  startSession(r, r.username || uname, { created: true, via: 'google' });
  await holdSetupKey(dk, pend.createdAt);
  setCtx(r.accountId, r, { via: 'google' });
  const text = C.formatRecovery(rec);
  rec.fill(0);
  return { ok: true, resumed: true, recovery: text, setup: true };
}

/**
 * Create an account with Google attached (1.8.0 servers): a password too (Google and the password are equal ways in).
 * Google is proven by a fresh token ({ challengeId, idToken }) or the ticket an unlinked Google sign-in got.
 */
export async function createAccountWithGoogle({ challengeId = null, idToken = null, signupTicket = null, username, password, registerKey = '', inviteCode = '' }) {
  const uname = C.normUsername(username);
  if (!uname) throw new Error('Username: 3–40 letters, digits, dots, dashes or underscores.');
  if (String(password).length < 10) throw new Error('The password needs at least 10 characters.');
  const dataKey = C.randomBytes(32);
  const pw = await passwordWrap(password, dataKey);
  const g = signupTicket ? { signupTicket } : { challengeId, idToken };
  let r;
  try { r = await api('POST', '/api/google/create', { ...g, username: uname, authKey: pw.newAuthKey, wrappedPw: pw.newWrappedPw, pwSalt: pw.pwSalt, keyAuth: await C.keyAuth(dataKey), deviceName: deviceName() }, { headers: createHeaders(registerKey, inviteCode) }); } catch (e) {
    throw new Error(createError(e, inviteCode));
  }
  await resetForAccount(r.accountId);
  await storeKeys(r.accountId, dataKey, { wrappedPw: pw.newWrappedPw, pwSalt: pw.pwSalt, kdf: 2 });
  startSession(r, uname, { created: true, via: 'google' });
  set_signinCtx(null);
  if (!inviteCode && registerKey && !registerKeyMeta().key) setRegisterKey(registerKey);
  return { recovery: null };
}

/**
 * This account's dataKey for wrapping it again, checked against this device's keys (`check`), so a wrong key can
 * never be wrapped into the account. From what's on hand, the password, the old passphrase or the recovery key.
 */
export async function verifiedDataKey({ password = null, passphrase = null, recovery = null } = {}) {
  const onHand = await keyOnHand();
  if (onHand) return onHand;
  if (password) return (await dataKeyFromPassword(password)).dk;
  const s = readState();
  const keys = await getKeys();
  if (!keys) throw new Error('This device can’t unlock your data yet.');
  let dk = null;
  if (passphrase) {
    if (!keys.wrappedGp) throw new Error('Use your password or recovery key here.');
    dk = await C.unwrap(await C.fromPassphrase(s.username, passphrase), keys.wrappedGp);
    if (!dk) throw new Error('Wrong passphrase');
  } else if (recovery) {
    const st = await recoveryStart(s.username, recovery).catch((e) => { throw new Error(/username or recovery/.test(e.message) ? 'Wrong recovery key' : e.message); });
    st.recBytes.fill(0);
    dk = st.dk;
  } else throw new Error('Enter your password or recovery key.');
  if (!(await checkMatches(dk, keys))) throw new Error('That unlocks a different key than this device uses.');
  return dk;
}
/** True when nothing secret needs typing to wrap the data key right now (it is on hand). */
export const canWrapWithoutSecret = () => !!flowKey;
/** Can this device check a passphrase locally (it knows the old passphrase wrap)? */
export async function knowsPassphraseWrap() { return !!(await getKeys())?.wrappedGp; }

async function saveWrap(field, value) {
  const keys = await getKeys();
  if (keys) { if (value === undefined) delete keys[field]; else keys[field] = value; await C.saveKeys(keys).catch(() => {}); }
}

/**
 * What proves this is the account's owner (link Google / unlink / passkey removal): nothing in the 15 minutes after
 * signing in (the server skips it for a young session), else the password's authKey, or for an account without a
 * password a fresh Google token.
 */
export async function proofFor({ password = null } = {}, google = null) {
  if (google) return { google: { challengeId: google.challengeId, idToken: google.idToken } };
  if (password) return { authKey: (await dataKeyFromPassword(password)).authKey };
  return keyAuthBody();
}
/** { keyAuth } when the data key is on hand (a fresh session plus keyAuth is a proof, QA change 3), else {}. */
export async function keyAuthBody(dk = null) {
  // Only switched accounts have a verifier on the server (an unswitched one gets its first at the Security update).
  if ((await getKeys())?.kdf !== 2) return {};
  const k = dk || (await keyOnHand().catch(() => null));
  return k ? { keyAuth: await C.keyAuth(k) } : {};
}

/** Settings › Sign-in methods › Google › Connect: continue with Google only (the password stays the way to unlock). */
export async function linkGoogle({ challengeId, idToken, password = null }) {
  try { await authed('POST', '/api/google/link', { challengeId, idToken, ...(await proofFor({ password })) }); } catch (e) {
    if (e.status === 409) throw new Error(/Another Google/.test(e.message) ? 'Another Google account is linked. Disconnect it first.' : 'That Google account is already linked to another account.');
    if (e.status === 403) throw new SyncError(403, /password/i.test(e.message) ? 'Confirm with your password first.' : 'Google sign-in didn’t work – try again.', /password/i.test(e.message) ? 'NEED_PROOF' : null);
    throw new Error(googleError(e));
  }
}
/** Disconnect Google (refused while the account has no password). */
export async function unlinkGoogle({ password = null } = {}) {
  try { await authed('DELETE', '/api/google', await proofFor({ password })); } catch (e) {
    if (e.status === 403) throw new SyncError(403, password ? 'Wrong password' : 'Confirm it’s you first.', 'NEED_PROOF');
    throw new Error(e.status === 409 ? 'Choose a password first: without Google, it’s how you sign in.' : plainError(e));
  }
  await saveWrap('wrappedGp', undefined);
}
