// Password, display name and username changes, and an owner resetting a member's password or linking their Google.
import * as C from '../syncCrypto.js';
import { changed, patchState, readState } from './state.js';
import { SyncError, authed, plainError } from './api.js';
import { passwordProof } from './signIn.js';
import { authKeyOf } from './passkeys.js';

/** Every other device is signed out. `current` may be left out within 15 minutes of signing in with a password or a passkey. */
export async function changePassword({ current = null, next }) {
  if (String(next).length < 10) throw new Error('The new password needs at least 10 characters.');
  const proof = current ? { authKey: await authKeyOf(current) } : {};
  const pw = await passwordProof(next);
  try { await authed('POST', '/api/account/password', { ...proof, newAuthKey: pw.authKey, pwSalt: pw.pwSalt }); } catch (e) {
    throw new Error(e.status === 403 ? (current ? 'Wrong password' : 'Enter your current password.') : plainError(e));
  }
}
/** An owner sets another member's password; they're signed out everywhere. `password`: the owner's own, unless fresh. */
export async function resetMemberPassword(accountId, { next, password = null }) {
  if (String(next).length < 10) throw new Error('The new password needs at least 10 characters.');
  const pw = await passwordProof(next);
  const proof = password ? { authKey: await authKeyOf(password) } : {};
  try { await authed('POST', '/api/household/members/' + encodeURIComponent(accountId) + '/password', { newAuthKey: pw.authKey, pwSalt: pw.pwSalt, ...proof }); } catch (e) {
    if (e.status === 403 && /password|confirm/i.test(e.message)) throw new SyncError(403, password ? 'Wrong password' : 'Enter your password to reset theirs.', 'NEED_PROOF');
    if (e.status === 429) throw new Error('Too many password resets today. Try again tomorrow.');
    throw new Error(plainError(e));
  }
}
export async function linkMemberGoogle(accountId, { google, password = null, owner = null }) {
  const proof = password ? { authKey: await authKeyOf(password) } : owner ? { proof: { challengeId: owner.challengeId, idToken: owner.idToken } } : {};
  try { await authed('POST', '/api/household/members/' + encodeURIComponent(accountId) + '/google', { google: { challengeId: google.challengeId, idToken: google.idToken }, ...proof }); } catch (e) {
    if (e.status === 403 && /password|confirm|linked to this account/i.test(e.message)) throw new SyncError(403, password ? 'Wrong password' : owner ? 'That Google account isn’t linked to your account.' : 'Enter your password first.', 'NEED_PROOF');
    if (e.status === 400 && /challenge/i.test(e.message)) throw new Error('Google sign-in took too long – try again.');
    if (e.status === 429) throw new Error('Too many changes today. Try again tomorrow.');
    throw new Error(plainError(e));
  }
}
/** Session only, no password. Resolves the saved name or null. */
export async function setDisplayName(name) {
  const n = typeof name === 'string' ? name.normalize('NFC').replace(/ {2,}/g, ' ').trim() : '';
  if (n) {
    if ([...n].length > 40) throw new Error('A name can be up to 40 characters.');
    if (/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u.test(n) || /[^\S ]/u.test(n) || /[\u3164\u115F\u1160\uFFA0\u2800\u034F\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/u.test(n)) throw new Error('That name has invisible or blank-looking characters.');
    if (!/[\p{L}\p{N}]/u.test(n)) throw new Error('A name needs at least one letter or digit.');
    if (/\p{M}{5,}/u.test(n)) throw new Error('That name has too many combining marks.');
  }
  let r;
  try { r = await authed('POST', '/api/account/display-name', { displayName: n || null }); } catch (e) {
    // Offline: kept and sent later. A 400 is a refusal: nothing is kept.
    if (e?.status === 0 || e?.status >= 500 || e?.status === 429) {
      patchState({ displayName: n || null, pendingDisplayName: { v: n || null } });
      changed();
      return n || null;
    }
    throw new Error(plainError(e));
  }
  const saved = typeof r?.displayName === 'string' && r.displayName ? r.displayName : null;
  patchState({ displayName: saved, pendingDisplayName: null, keepProfileName: null });
  changed();
  return saved;
}
export function takeDisplayNameRefusal() { const r = readState().displayNameRefusal || null; if (r) patchState({ displayNameRefusal: null }); return r; }
export const displayNamePending = () => !!readState().pendingDisplayName;
export async function retryPendingDisplayName() {
  const pend = readState().pendingDisplayName;
  if (!pend) return;
  const token = readState().token;
  try {
    const r = await authed('POST', '/api/account/display-name', { displayName: pend.v || null });
    if (readState().token !== token) return;
    patchState({ displayName: typeof r?.displayName === 'string' && r.displayName ? r.displayName : null, pendingDisplayName: null });
    changed();
  } catch (e) {
    if (e?.status === 400 && readState().token === token) { patchState({ pendingDisplayName: null, keepProfileName: pend.v || null, displayNameRefusal: plainError(e) }); changed(); }
  }
}
export function shownAccountName(s = readState()) { return s.displayName || s.username || ''; }
export async function changeUsername({ username, password = null, google = null }) {
  const uname = C.normUsername(username);
  if (!uname) throw new Error('Username: 3–40 letters, digits, dots, dashes or underscores.');
  const proof = password !== null ? { authKey: await authKeyOf(password) } : google ? { google: { challengeId: google.challengeId, idToken: google.idToken } } : {};
  let r;
  try { r = await authed('POST', '/api/account/username', { username: uname, ...proof }); } catch (e) {
    if (e.status === 403 && password === null) throw new SyncError(403, google ? 'That Google account isn’t linked to this account.' : 'Confirm it’s you first.', 'NEED_PROOF');
    if (e.status === 403) throw new Error('Wrong password');
    if (e.status === 409) throw new Error('Username is taken');
    if (e.status === 429) throw new Error('Too many username changes today. Try again tomorrow.');
    throw new Error(plainError(e));
  }
  const name = r.username || uname;
  patchState({ username: name });
  try {
    const s = readState();
    if (typeof PublicKeyCredential !== 'undefined' && PublicKeyCredential.signalCurrentUserDetails) {
      PublicKeyCredential.signalCurrentUserDetails({ rpId: location.hostname, userId: s.accountId, name, displayName: name }).catch(() => {});
    }
  } catch { /* ignore */ }
  changed();
  return name;
}
