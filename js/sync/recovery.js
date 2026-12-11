// Recovery key, password and username changes.
import * as C from '../syncCrypto.js';
import { changed, patchState, readState } from './state.js';
import { SyncError, authed, plainError } from './api.js';
import { getKeys } from './cycle.js';
import { serverGen } from './keys.js';
import { keyOnHand } from './approveWrap.js';
import { passwordWrap, recoveryWrap, signinCtx } from './signIn.js';
import { refreshAccountKeys } from './securityUpdate.js';
import { authKeyOf, dataKeyFromPassword } from './passkeys.js';
import { keyAuthBody, verifiedDataKey } from './google.js';

// ---------- recovery key, password, username (Settings › Account) ----------
/** Add or replace the recovery key (text from makeRecoveryKey, shown and acknowledged first). */
export async function addRecoveryKey({ text, password = null, unlockWith = {} }) {
  const dk = password ? (await dataKeyFromPassword(password)).dk : await verifiedDataKey(unlockWith);
  const rec = await recoveryWrap(text, dk);
  try { await authed('POST', '/api/account/recovery', { ...rec, ...(password ? { authKey: await authKeyOf(password) } : await keyAuthBody(dk)) }); } catch (e) {
    if (e.status === 403) throw new SyncError(403, password ? 'Wrong password' : 'Confirm with your password.', 'NEED_PROOF');
    if (e.status === 409 && e.code === 'SECURITY_UPDATE_FIRST') throw new Error('Finish the security update first.');
    throw new Error(plainError(e));
  }
}
export async function removeRecoveryKey({ password = null } = {}) {
  try { await authed('DELETE', '/api/account/recovery', password ? { authKey: await authKeyOf(password) } : await keyAuthBody()); } catch (e) {
    if (e.status === 403) throw new SyncError(403, password ? 'Wrong password' : 'Confirm with your password.', 'NEED_PROOF');
    if (e.status === 404) return;
    throw new Error(plainError(e));
  }
}
export async function changePassword({ current, next }) {
  if (String(next).length < 10) throw new Error('The new password needs at least 10 characters.');
  const keys = await getKeys();
  const v2 = keys?.kdf === 2 && (await serverGen().catch(() => 1)) === 2;
  const { dk, authKey } = await dataKeyFromPassword(current);
  let body, pwSalt;
  if (v2) { const pw = await passwordWrap(next, dk); pwSalt = pw.pwSalt; body = { authKey, ...pw }; } else {
    const n = await C.fromPassword(readState().username, next);
    body = { authKey, newAuthKey: n.authKey, newWrappedPw: await C.wrap(n.kek, dk) };
  }
  try { await authed('POST', '/api/account/password', body); } catch (e) {
    if (e.status === 409 && e.code === 'SECURITY_UPDATE_FIRST') throw new Error('Finish the security update first.');
    if (e.status === 409 && e.code === 'ALREADY_SWITCHED') { await refreshAccountKeys(); throw new Error('Your account was updated on another device. Sign in again with your password, then try again.'); }
    throw new Error(e.status === 403 ? 'Wrong password' : plainError(e));
  }
  if (keys) { keys.wrappedPw = body.newWrappedPw; if (pwSalt) keys.pwSalt = pwSalt; delete keys.wrappedGp; await C.saveKeys(keys).catch(() => {}); }
}
/**
 * Set a new password without the old one (kdf 2): after approval from another device (link proof), a recovery-key
 * unlock (recAuth) or a sign-in with a PRF passkey (prf). The dataKey is on hand.
 */
export async function resetPassword({ next }) {
  if (String(next).length < 10) throw new Error('The new password needs at least 10 characters.');
  const s = readState();
  const ctx = signinCtx && signinCtx.accountId === s.accountId ? signinCtx : null;
  const dk = await keyOnHand();
  if (!dk) throw new Error('This device can’t unlock your data yet.');
  const ka = await C.keyAuth(dk);
  const proof = ctx?.link ? { linkId: ctx.link.linkId, linkSecret: ctx.link.linkSecret, keyAuth: ka } : ctx?.recAuth ? { recAuth: ctx.recAuth } : ctx?.prfUnlocked ? { prf: true, keyAuth: ka } : null;
  if (!proof) throw new Error('Use Change password with your current password.');
  const pw = await passwordWrap(next, dk);
  try { await authed('POST', '/api/account/password', { proof, ...pw }); } catch (e) { throw new Error(e.status === 403 ? 'This approval has expired. Change your password in Settings › Account.' : plainError(e)); }
  const keys = await getKeys();
  if (keys) { keys.wrappedPw = pw.newWrappedPw; keys.pwSalt = pw.pwSalt; delete keys.wrappedGp; await C.saveKeys(keys).catch(() => {}); }
  if (ctx) { ctx.link = null; ctx.recAuth = null; }
}
/** Can a new password be set here without the old one (see resetPassword)? */
export function canResetPassword() {
  const c = signinCtx;
  return !!(c && c.accountId === readState().accountId && c.kdf === 2 && (c.link || c.recAuth || c.prfUnlocked));
}
/** Set or clear (empty) the display name (#150): cosmetic, session only, no password. Resolves the saved name or null. */
export async function setDisplayName(name) {
  const n = typeof name === 'string' ? name.normalize('NFC').replace(/ {2,}/g, ' ').trim() : '';
  // The same rules as the server (a friendly message instead of its 400).
  if (n) {
    if ([...n].length > 40) throw new Error('A name can be up to 40 characters.');
    if (/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u.test(n) || /[^\S ]/u.test(n) || /[\u3164\u115F\u1160\uFFA0\u2800\u034F\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/u.test(n)) throw new Error('That name has invisible or blank-looking characters.');
    if (!/[\p{L}\p{N}]/u.test(n)) throw new Error('A name needs at least one letter or digit.');
    if (/\p{M}{5,}/u.test(n)) throw new Error('That name has too many combining marks.');
  }
  let r;
  try { r = await authed('POST', '/api/account/display-name', { displayName: n || null }); } catch (e) {
    // Offline or the server had a problem: the new name is kept and sent with a later sync (a 400 is the server refusing it: nothing is kept).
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
/** The reason a retried name was refused (shown once), or null. */
export function takeDisplayNameRefusal() { const r = readState().displayNameRefusal || null; if (r) patchState({ displayNameRefusal: null }); return r; }
/** A display name that the server hasn't taken yet (offline when it was changed): it is sent again after the next sync. */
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
    // Refused for good: the profile keeps the name it has (the server's name comes back with the next pull, but isn't copied over it), and the reason is shown once.
    if (e?.status === 400 && readState().token === token) { patchState({ pendingDisplayName: null, keepProfileName: pend.v || null, displayNameRefusal: plainError(e) }); changed(); }
  }
}
/** The name to show for the signed-in account: the display name, else the username. */
export function shownAccountName(s = readState()) { return s.displayName || s.username || ''; }
/** Change the sign-in username (#142). Everything on the device is keyed by account id: only the name changes. */
export async function changeUsername({ username, password }) {
  const uname = C.normUsername(username);
  if (!uname) throw new Error('Username: 3–40 letters, digits, dots, dashes or underscores.');
  let r;
  try { r = await authed('POST', '/api/account/username', { username: uname, authKey: await authKeyOf(password) }); } catch (e) {
    if (e.status === 403) throw new Error('Wrong password');
    if (e.status === 409 && e.code === 'SECURITY_UPDATE_FIRST') throw new Error('Finish the security update first.');
    if (e.status === 409) throw new Error('Username is taken');
    if (e.status === 429) throw new Error('Too many username changes today. Try again tomorrow.');
    throw new Error(plainError(e));
  }
  const name = r.username || uname;
  patchState({ username: name });
  // Best effort: the name password managers show on the passkeys.
  try {
    const s = readState();
    if (typeof PublicKeyCredential !== 'undefined' && PublicKeyCredential.signalCurrentUserDetails) {
      PublicKeyCredential.signalCurrentUserDetails({ rpId: location.hostname, userId: s.accountId, name, displayName: name }).catch(() => {});
    }
  } catch { /* ignore */ }
  changed();
  return name;
}
