// Sign-up, password sign-in and the first download after signing in.
import { registerKeyMeta, setRegisterKey } from '../push.js';
import * as C from '../syncCrypto.js';
import * as HH from '../household.js';
import { readState } from './state.js';
import { SyncError, api, deviceName, plainError } from './api.js';
import { lastError, syncNow } from './cycle.js';
import { lookupSalt, serverGen } from './keys.js';
import { resetForAccount, startSession } from './session.js';
import { googleError } from './google.js';

/** A new random salt and the authKey the password derives with it (the server stores only a hash of it). */
export async function passwordProof(password) {
  const pwSalt = C.newSalt();
  const { authKey } = await C.fromPasswordSalt(pwSalt, password);
  return { pwSalt, authKey };
}
export const createHeaders = (registerKey, inviteCode, hhHeader = null) => (hhHeader ? { 'X-Household-Invite': hhHeader } : inviteCode ? { 'X-Invite-Code': String(inviteCode).trim() } : { 'X-Register-Key': String(registerKey || '').trim() });
export function createError(e, inviteCode, hh = false) {
  if (e.status === 403 && e.code === 'INVITE_SIGNUP_NOT_ALLOWED') return 'This household can only add people who already have an account. Sign in with your account, then open the link again.';
  if (e.status === 403 && hh) return 'This invite link isn’t valid any more (it may have been used, revoked or expired). Ask for a new one.';
  if (e.status === 403) return inviteCode ? 'That invite code isn’t valid any more (it may have been used, revoked or expired). Ask for a new one.' : 'The register key doesn’t match the server’s.';
  if (e.status === 409 && e.code === 'UPDATE_APP') return 'The server needs a newer app version. Reload the app.';
  if (e.status === 409) return /Google/.test(e.message) ? 'This Google account already has an account here. Sign in with Google instead.' : 'That username is taken.';
  if (/Account limit/.test(e.message)) return 'The server has its maximum number of accounts.';
  return googleError(e);
}

export async function createAccount({ username, password, registerKey, inviteCode = '', householdInvite = null }) {
  // A household invite link: the account is made with X-Household-Invite instead of a register key or invite code.
  const hhHeader = householdInvite ? await HH.signupHeader(householdInvite) : null;
  if (hhHeader) { registerKey = ''; inviteCode = ''; }
  const uname = C.normUsername(username);
  if (!uname) throw new Error('Username: 3–40 letters, digits, dots, dashes or underscores.');
  if (String(password).length < 10) throw new Error('The password needs at least 10 characters.');
  let gen;
  try { gen = await serverGen(); } catch (e) { throw new Error(plainError(e)); }
  if (gen !== 3) throw new Error('The server needs updating before this version of the app can make an account.');
  const pw = await passwordProof(password);
  let r;
  try { r = await api('POST', '/api/account/create', { username: uname, authKey: pw.authKey, pwSalt: pw.pwSalt, deviceName: deviceName() }, { headers: createHeaders(registerKey, inviteCode, hhHeader) }); } catch (e) { throw new Error(createError(e, inviteCode, !!hhHeader)); }
  await resetForAccount(r.accountId);
  startSession(r, uname, { created: true, via: 'create' });
  // The register key just typed becomes the account's reminders key unless one is set. An invite-code account never
  // gets one: the owner's key is not shared.
  if (!inviteCode && !hhHeader && !registerKeyMeta().key) setRegisterKey(registerKey);
  return { ok: true };
}

/** Resolves like firstSync. */
export async function signIn({ username, password }) {
  const uname = C.normUsername(username);
  if (!uname) throw new Error('Wrong username or password');
  let lk;
  try { lk = await lookupSalt(uname); } catch (e) { throw new Error(e instanceof SyncError ? plainError(e) : e.message); }
  const { authKey } = await C.fromPasswordSalt(lk.salt, password);
  let r;
  try { r = await api('POST', '/api/account/login', { username: uname, authKey, deviceName: deviceName() }); } catch (e) {
    throw new SyncError(e.status, e.status === 401 ? 'Wrong username or password' : plainError(e), e.status === 401 ? 'WRONG_LOGIN' : null);
  }
  await resetForAccount(r.accountId);
  startSession(r, uname, { via: 'password' });
  return firstSync();
}

/** Resolves { ok, pulled, error }; until the download finishes, this device's profiles can't be added to the account. */
export async function firstSync() {
  const ok = await syncNow();
  const s = readState();
  return { ok, pulled: !!s.pulled, error: ok && s.pulled ? null : lastError || s.error || (s.paused ? 'another device uses a newer app version' : 'the download didn’t finish') };
}
export const retryFirstSync = () => firstSync();
