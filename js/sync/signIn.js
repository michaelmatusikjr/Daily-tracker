// Sign-up, password sign-in, recovery-key reset and the first download after signing in.
import { registerKeyMeta, setRegisterKey } from '../push.js';
import * as C from '../syncCrypto.js';
import * as HH from '../household.js';
import { readState } from './state.js';
import { SyncError, api, deviceName, plainError } from './api.js';
import { lastError, scheduleSync, syncNow } from './cycle.js';
import { lookupSalt, serverGen } from './keys.js';
import { resetForAccount, startSession, storeKeys } from './approveWrap.js';
import { googleError } from './google.js';

// ---------- what a sign-in leaves for the Security update (SYNC.md › The one-time switch) ----------
// In memory only: { accountId, via, kdf, hasData, hasPassword, passphrase, password (typed, kdf 1), wrappedPw,
// prf: { id, out } (this sign-in's PRF output), link: { linkId, linkSecret }, recAuth (a kdf 2 recovery unlock) }.
export let signinCtx = null;
export function setCtx(accountId, r, extra = {}) {
  signinCtx = { accountId, kdf: r.kdf ?? null, hasData: r.hasData !== false, hasPassword: r.hasPassword !== false, passphrase: !!r.passphrase, wrappedPw: r.wrappedPw || null, ...extra };
}
/** After a sign-in: what comes before the first download. { update: { restart, hasPassword } } on an unswitched account. */
function updateAfterSignIn() {
  const c = signinCtx;
  if (!c || c.kdf !== 1 || c.accountId !== readState().accountId) return null;
  return { restart: !c.hasData, hasPassword: c.hasPassword };
}
/** The sign-in context, for the Security update screen (null when it isn't this account's). */
export function signinInfo() {
  const c = signinCtx;
  if (!c || c.accountId !== readState().accountId) return null;
  return { via: c.via, kdf: c.kdf, hasData: c.hasData, hasPassword: c.hasPassword, typedPassword: !!c.password, prf: !!c.prf, link: !!c.link, recovered: !!c.recAuth };
}
// While a Security update / restart is being decided right after signing in, sync waits (memory only).
export let holdForUpdate = false;
export function holdSync(on) { holdForUpdate = !!on; if (!on) scheduleSync(0); }
export async function afterLogin() {
  const u = updateAfterSignIn();
  if (u) { holdForUpdate = true; return { ok: false, pulled: false, update: u }; }
  return firstSync();
}

/** A new recovery key: { text } (shown once; nothing is sent until it is used). */
export function makeRecoveryKey() { const b = C.randomBytes(32); const text = C.formatRecovery(b); b.fill(0); return text; }
export async function recoveryWrap(text, dk) {
  const bytes = C.parseRecovery(text);
  if (!bytes) throw new Error('That doesn’t look like a recovery key (52 letters and digits).');
  const recSalt = C.newSalt();
  const { recAuth, recKek } = await C.fromRecoverySalt(recSalt, bytes);
  const wrappedRec = await C.wrap(recKek, dk);
  const back = await C.unwrap(recKek, wrappedRec);
  if (!back || back.some((x, i) => x !== dk[i])) throw new Error('Couldn’t make the recovery key – try again.');
  bytes.fill(0);
  return { recAuth, wrappedRec, recSalt };
}
export async function passwordWrap(password, dk) {
  const pwSalt = C.newSalt();
  const { authKey, kek } = await C.fromPasswordSalt(pwSalt, password);
  const wrappedPw = await C.wrap(kek, dk);
  const back = await C.unwrap(kek, wrappedPw);
  if (!back || back.some((x, i) => x !== dk[i])) throw new Error('Couldn’t wrap your key – try again.');
  return { pwSalt, newAuthKey: authKey, newWrappedPw: wrappedPw };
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

/**
 * Create an account. On a 1.8.0 server: random salts, no recovery key yet (it's offered after the passkey step,
 * addRecoveryKey); returns { recovery: null }. On an older server: as before, the recovery key is made and returned.
 */
export async function createAccount({ username, password, registerKey, inviteCode = '', householdInvite = null }) {
  // A household invite link (SYNC.md › Households › Invites): `householdInvite` = the link's fragment; the account is made
  // with X-Household-Invite instead of a register key or invite code. Joining itself follows (household.js acceptInvite).
  const hhHeader = householdInvite ? await HH.signupHeader(householdInvite) : null;
  if (hhHeader) { registerKey = ''; inviteCode = ''; }
  const uname = C.normUsername(username);
  if (!uname) throw new Error('Username: 3–40 letters, digits, dots, dashes or underscores.');
  if (String(password).length < 10) throw new Error('The password needs at least 10 characters.');
  let v2;
  try { v2 = (await serverGen()) === 2; } catch (e) { throw new Error(plainError(e)); }
  const dataKey = C.randomBytes(32);
  let body, recText = null, pw;
  if (v2) {
    pw = await passwordWrap(password, dataKey);
    body = { username: uname, authKey: pw.newAuthKey, wrappedPw: pw.newWrappedPw, pwSalt: pw.pwSalt, keyAuth: await C.keyAuth(dataKey), deviceName: deviceName() };
  } else {
    const rec = C.randomBytes(32);
    const { authKey, kek } = await C.fromPassword(uname, password);
    const { recAuth, recKek } = await C.fromRecovery(uname, rec);
    pw = { newWrappedPw: await C.wrap(kek, dataKey), pwSalt: await C.legacySalt(uname) };
    body = { username: uname, authKey, wrappedPw: pw.newWrappedPw, wrappedRec: await C.wrap(recKek, dataKey), recAuth, deviceName: deviceName() };
    recText = C.formatRecovery(rec);
    rec.fill(0);
  }
  let r;
  try { r = await api('POST', '/api/account/create', body, { headers: createHeaders(registerKey, inviteCode, hhHeader) }); } catch (e) { throw new Error(createError(e, inviteCode, !!hhHeader)); }
  await resetForAccount(r.accountId);
  await storeKeys(r.accountId, dataKey, { wrappedPw: pw.newWrappedPw, pwSalt: pw.pwSalt, kdf: v2 ? 2 : 1 });
  startSession(r, uname, { created: true, via: 'create' });
  signinCtx = null;
  // The register key just typed is this device's (and so the account's) reminders key, unless one is set.
  // An account made with an invite code never gets one: the owner's key is not shared.
  if (!inviteCode && !hhHeader && !registerKeyMeta().key) setRegisterKey(registerKey);
  return { recovery: recText };
}

/** Sign in with username + password. Resolves like firstSync, or { update } for an unswitched account. */
export async function signIn({ username, password }) {
  const uname = C.normUsername(username);
  if (!uname) throw new Error('Wrong username or password');
  let lk;
  try { lk = await lookupSalt(uname); } catch (e) { throw new Error(plainError(e)); }
  const { authKey, kek } = await C.fromPasswordSalt(lk.salt, password);
  let r;
  try { r = await api('POST', '/api/account/login', { username: uname, authKey, deviceName: deviceName() }); } catch (e) {
    throw new SyncError(e.status, e.status === 401 ? 'Wrong username or password' : plainError(e), e.status === 401 ? 'WRONG_LOGIN' : null);
  }
  const dk = await C.unwrap(kek, r.wrappedPw);
  if (!dk) throw new Error('Couldn’t unlock your data with that password.');
  await resetForAccount(r.accountId);
  await storeKeys(r.accountId, dk, { wrappedPw: r.wrappedPw, pwSalt: r.pwSalt || lk.salt, kdf: r.kdf || 1 });
  startSession(r, uname, { via: 'password' });
  setCtx(r.accountId, r, { via: 'password', password: r.kdf === 1 ? String(password) : null });
  return afterLogin();
}

/**
 * The recovery key against the account: recover/start with the legacy recAuth (L(typed name)) and, on a 1.8.0
 * server, recAuth2 (from the looked-up recSalt). Returns { dk, kdf, proofs } or throws.
 */
export async function recoveryStart(uname, text) {
  const recBytes = C.parseRecovery(text);
  if (!recBytes) throw new Error('That doesn’t look like a recovery key (52 letters and digits).');
  let lk;
  try { lk = await lookupSalt(uname); } catch (e) { throw new Error(plainError(e)); }
  const leg = await C.fromRecovery(uname, recBytes);
  const proofs = { recAuth: leg.recAuth };
  if (lk.recSalt) proofs.recAuth2 = (await C.fromRecoverySalt(lk.recSalt, recBytes)).recAuth;
  let start;
  try { start = await api('POST', '/api/account/recover/start', { username: uname, ...proofs }); } catch (e) {
    throw new Error(e.status === 401 ? 'Wrong username or recovery key' : plainError(e));
  }
  const salt = typeof start.recSalt === 'string' ? start.recSalt : await C.legacySalt(uname);
  const { recKek } = await C.fromRecoverySalt(salt, recBytes);
  const dk = await C.unwrap(recKek, start.wrappedRec);
  if (!dk) throw new Error('Couldn’t unlock your data with that recovery key.');
  return { dk, kdf: start.kdf ?? null, proofs, recBytes };
}

/** Recovery key + new password (signs every other device out; on an unswitched account it is its Security update). */
export async function recoverAccount({ username, recovery, newPassword }) {
  const uname = C.normUsername(username);
  if (!uname) throw new Error('Wrong username or recovery key');
  if (String(newPassword).length < 10) throw new Error('The new password needs at least 10 characters.');
  const { dk, kdf, proofs, recBytes } = await recoveryStart(uname, recovery);
  let body, pwSalt, newWrappedPw;
  if (kdf === null) {
    const { authKey, kek } = await C.fromPassword(uname, newPassword);
    newWrappedPw = await C.wrap(kek, dk);
    pwSalt = await C.legacySalt(uname);
    body = { username: uname, ...proofs, newAuthKey: authKey, newWrappedPw, deviceName: deviceName() };
  } else {
    const pw = await passwordWrap(newPassword, dk);
    ({ pwSalt, newWrappedPw } = pw);
    body = { username: uname, ...proofs, newAuthKey: pw.newAuthKey, newWrappedPw, pwSalt, deviceName: deviceName() };
    // Switching a kdf 1 account needs the data-key verifier (QA change 1); harmless on kdf 2.
    if (kdf === 1) body.keyAuth = await C.keyAuth(dk);
    // An unswitched account: the reset is its Security update; the recovery key just used is kept (re-wrapped).
    if (kdf === 1) body.recovery = { mode: 'rewrap', ...(await recoveryWrap(C.formatRecovery(recBytes), dk)) };
  }
  recBytes.fill(0);
  let r;
  try { r = await api('POST', '/api/account/recover/finish', body); } catch (e) {
    if (e.status === 409 && e.code === 'ALREADY_SWITCHED') throw new Error('Your account was just updated on another device. Try again.');
    throw new Error(e.status === 401 ? 'Wrong username or recovery key' : plainError(e));
  }
  await resetForAccount(r.accountId);
  await storeKeys(r.accountId, dk, { wrappedPw: newWrappedPw, pwSalt: r.pwSalt || pwSalt, kdf: r.kdf || (kdf === null ? 1 : 2) });
  startSession(r, uname, { via: 'recovery' });
  signinCtx = null;
  const out = await firstSync();
  return { ...out, googleRemoved: !!r.googleRemoved }; // recovery also removes Google sign-in (a stolen session may have linked its own)
}

/**
 * After signing in: download everything. Resolves { ok, pulled, error } – error is a plain reason when
 * the download didn't finish (this device's profiles can't be added to the account until it has).
 */
async function firstSync() {
  holdForUpdate = false;
  const ok = await syncNow();
  const s = readState();
  return { ok, pulled: !!s.pulled, error: ok && s.pulled ? null : lastError || s.error || (s.paused ? 'another device uses a newer app version' : s.syncPause ? 'sync is paused until the security update is done' : 'the download didn’t finish') };
}
/** Try the download again (Retry after a failed sign-in sync; also after the Security update). */
export const retryFirstSync = () => firstSync();

export const set_signinCtx = (v) => (signinCtx = v);
export const set_holdForUpdate = (v) => (holdForUpdate = v);
