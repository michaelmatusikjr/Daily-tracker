// Google sign-in.
import { registerKeyMeta, setRegisterKey } from '../push.js';
import * as C from '../syncCrypto.js';
import { SyncError, api, authed, deviceName, plainError } from './api.js';
import { resetForAccount, startSession } from './session.js';
import { createError, createHeaders, firstSync, passwordProof } from './signIn.js';
import * as HH from '../household.js';
import { authKeyOf } from './passkeys.js';

// Google proves who the person is; an account with a password also needs the password to change its ways in.
export const GOOGLE_NO_ACCOUNT = 'Couldn’t sign in with that Google account. If it isn’t linked yet, sign in with your username and password, then add Google sign-in in Settings › Account.';
export function googleError(e) {
  if (e?.status === 400 && /challenge|ticket/i.test(e.message)) return 'Google sign-in took too long – try again.';
  return plainError(e);
}
export function googleOptions() { return api('POST', '/api/google/options', {}); }

/** With no account linked, throws SyncError GOOGLE_NOT_LINKED with `.signupTicket` for the Create account sheet. */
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
  await resetForAccount(r.accountId);
  startSession(r, r.username, { via: 'google' });
  return firstSync();
}

/** Google is proven by a fresh token or an unlinked sign-in's ticket. `password` only where the server still takes one. */
export async function createAccountWithGoogle({ challengeId = null, idToken = null, signupTicket = null, username, password = null, registerKey = '', inviteCode = '', householdInvite = null }) {
  const uname = C.normUsername(username);
  if (!uname) throw new Error('Username: 3–40 letters, digits, dots, dashes or underscores.');
  if (password !== null && String(password).length < 10) throw new Error('The password needs at least 10 characters.');
  const pw = password !== null ? await passwordProof(password) : null;
  const hhHeader = householdInvite ? await HH.signupHeader(householdInvite) : null;
  if (hhHeader) { registerKey = ''; inviteCode = ''; }
  const g = signupTicket ? { signupTicket } : { challengeId, idToken };
  let r;
  try { r = await api('POST', '/api/google/create', { ...g, username: uname, ...(pw ? { authKey: pw.authKey, pwSalt: pw.pwSalt } : {}), deviceName: deviceName() }, { headers: createHeaders(registerKey, inviteCode, hhHeader) }); } catch (e) {
    throw new Error(createError(e, inviteCode, !!hhHeader));
  }
  await resetForAccount(r.accountId);
  startSession(r, uname, { created: true, via: 'google' });
  if (!inviteCode && !hhHeader && registerKey && !registerKeyMeta().key) setRegisterKey(registerKey);
  return { ok: true };
}

/** Proof: the password's authKey, or a fresh Google token for an account without a password. */
export async function proofFor({ password = null } = {}, google = null) {
  if (google) return { google: { challengeId: google.challengeId, idToken: google.idToken } };
  if (password) return { authKey: await authKeyOf(password) };
  return {};
}

export async function linkGoogle({ challengeId, idToken, password = null }) {
  try { await authed('POST', '/api/google/link', { challengeId, idToken, ...(await proofFor({ password })) }); } catch (e) {
    if (e.status === 409) throw new Error(/Another Google/.test(e.message) ? 'Another Google account is linked. Disconnect it first.' : 'That Google account is already linked to another account.');
    if (e.status === 403) throw new SyncError(403, /password/i.test(e.message) ? 'Confirm with your password first.' : 'Google sign-in didn’t work – try again.', /password/i.test(e.message) ? 'NEED_PROOF' : null);
    throw new Error(googleError(e));
  }
}
/** Refused while the account has no password. */
export async function unlinkGoogle({ password = null } = {}) {
  try { await authed('DELETE', '/api/google', await proofFor({ password })); } catch (e) {
    if (e.status === 403) throw new SyncError(403, password ? 'Wrong password' : 'Confirm it’s you first.', 'NEED_PROOF');
    throw new Error(e.status === 409 ? 'Choose a password first: without Google, it’s how you sign in.' : plainError(e));
  }
}
