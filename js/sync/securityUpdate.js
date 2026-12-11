// The one-time Security update (switch to random salts) and the empty-account restart.
import * as C from '../syncCrypto.js';
import * as F from '../fileSync.js';
import { changed, logoutBody, patchState, readState } from './state.js';
import { SyncError, api, authed, deviceName, plainError } from './api.js';
import { getKeys, scheduleSync, set_keysMem, withLock } from './cycle.js';
import { checkMatches, finishSetup } from './keys.js';
import { keyOnHand, noteSalt, recordsOpenWith, storeKeys } from './approveWrap.js';
import { holdForUpdate, passwordWrap, recoveryWrap, set_holdForUpdate, signinCtx } from './signIn.js';
import { verifiedDataKey } from './google.js';

// ---------- the Security update (SYNC.md › The one-time switch) ----------
/** Tell the server the Security update / Choose a password was shown (starts the 7-day "Not now" once). */
export async function updateShown() {
  try { return await authed('POST', '/api/account/kdf/shown', {}); } catch { return null; }
}
/**
 * Run the Security update (switch) or the empty-account restart in one request. Collected first by the UI:
 * password (the current one, typed now or at sign-in) or newPassword (a password-less account, a forgotten password
 * after approval / a PRF passkey); recovery { mode: 'rewrap' | 'new' | 'none', text }; prfs: [{ id, out }] PRF outputs
 * to re-make wraps for (this sign-in's is added automatically); google: a fresh Google token (password-less proof).
 */
export async function securityUpdate({ restart = false, password = null, newPassword = null, recovery = { mode: 'none' }, prfs = [], google = null, unlockWith = {} } = {}) {
  const s = readState();
  const keys = await getKeys();
  if (!keys) throw new Error('This device can’t unlock your data yet.');
  const ctx = signinCtx && signinCtx.accountId === s.accountId ? signinCtx : null;
  const current = password ?? ctx?.password ?? null;
  const pwText = newPassword ?? current;
  if (!pwText) throw new Error('Enter your password.');
  if (newPassword !== null && String(newPassword).length < 10) throw new Error('The password needs at least 10 characters.');
  // An earlier restart whose answer never came is settled first: a second one must never replace its key.
  if (keys.rekey) {
    const was = await resolveRekey();
    if (was === 'undecided') throw new SyncError(0, 'Couldn’t reach the server to finish the last attempt. Try again when you’re online.', 'UNDECIDED');
    if (was === 'adopted') { changed(); return { ok: true, restarted: true, earlier: true }; }
  }
  // The dataKey: the account's (switch), or a brand-new one (restart).
  let dk;
  if (restart) dk = C.randomBytes(32);
  else {
    dk = await keyOnHand();
    if (!dk && current) dk = await legacyKeyFromPassword(current, ctx);
    if (!dk && Object.values(unlockWith || {}).some(Boolean)) dk = await verifiedDataKey(unlockWith);
    if (!dk) throw new Error('This device can’t unlock your data yet. Sign in again.');
  }
  // The proof: the current password (legacy authKey) keeps sessions; otherwise a reset.
  let proof;
  if (current && newPassword === null) proof = { authKey: (await C.fromPassword(s.username, current)).authKey };
  else if (ctx?.link) proof = { linkId: ctx.link.linkId, linkSecret: ctx.link.linkSecret };
  else if (google) proof = { google: { challengeId: google.challengeId, idToken: google.idToken } };
  else if (ctx?.prfUnlocked) proof = { prf: true };
  else proof = { fresh: true };
  const pw = await passwordWrap(pwText, dk);
  const rec = recovery?.mode === 'rewrap' || recovery?.mode === 'new' ? await recoveryWrap(recovery.text, dk) : null;
  const recBody = { mode: rec ? recovery.mode : 'none', ...(rec || {}) };
  if (recovery?.mode === 'rewrap') {
    const b = C.parseRecovery(recovery.text);
    recBody.oldRecAuth = (await C.fromRecovery(s.username, b)).recAuth;
    b.fill(0);
  }
  const outs = [...(ctx?.prf ? [ctx.prf] : []), ...prfs].filter((p, i, a) => p && a.findIndex((q) => q.id === p.id) === i);
  const prf = [];
  for (const p of outs) { const prfSalt = C.newSalt(); prf.push({ id: p.id, wrappedPrf: await C.wrap(await C.fromPrfSalt(prfSalt, p.out), dk), prfSalt }); }
  const body = { proof, newAuthKey: pw.newAuthKey, newWrappedPw: pw.newWrappedPw, pwSalt: pw.pwSalt, keyAuth: await C.keyAuth(dk), recovery: recBody, prf };
  if (restart) await quiesceForRestart();
  try {
    const path = restart ? '/api/account/kdf/restart' : '/api/account/kdf/switch';
    if (!restart) await authed('POST', path, body);
    else {
      // A restart waits for any running sync cycle (any tab) and holds the sync lock until its answer is in. The new
      // dataKey is kept on this device before the request (a lost answer is resolved later, see resolveRekey).
      restartInFlight = true;
      try {
        await withLock(async () => {
          const k2 = await getKeys();
          k2.rekey = { ...(await C.localWrap(dk)), pwSalt: pw.pwSalt, wrappedPw: pw.newWrappedPw, at: Date.now() };
          await C.saveKeys(k2);
          set_keysMem(k2);
          await authed('POST', path, body);
        });
      } finally { restartInFlight = false; }
    }
  } catch (e) {
    if (restart) {
      const lost = e.status === 0 || e.status >= 500;
      if (lost || (e.status === 409 && e.code === 'ALREADY_SWITCHED')) {
        // No answer (or "already switched", which a retry of our own lost restart could also get): the restart may or may not be in. Ask the server; keep the new key until that is known.
        const was = await resolveRekey().catch(() => 'undecided');
        if (was === 'adopted') { resumeAfterRestart(); changed(); return { ok: true, restarted: true }; }
        resumeAfterRestart();
        if (was === 'undecided') throw new SyncError(0, 'Couldn’t reach the server. The update finishes once you’re back online (sync waits until then).', 'UNDECIDED');
        if (!lost) return { ok: true, already: true }; // another device's update won; resolveRekey checked the keys
        throw new Error(plainError(e));
      }
      // A definite refusal: the new key never became the account's.
      await dropRekey();
      resumeAfterRestart();
    }
    if (e.status === 409 && e.code === 'ALREADY_SWITCHED') {
      // Done on another device meanwhile: nothing chosen here was saved (a recovery key shown here doesn't work).
      await refreshAccountKeys();
      return { ok: true, already: true };
    }
    if (e.status === 409 && e.code === 'HAS_DATA') throw new SyncError(409, 'Your account has data now: finish the security update instead.', 'HAS_DATA');
    if (e.status === 403) throw new SyncError(403, /recovery/i.test(e.message) ? 'That recovery key isn’t right.' : /Google/i.test(e.message) ? 'Confirm with Google.' : /approve/i.test(e.message) ? e.message : 'Wrong password', /recovery/i.test(e.message) ? 'WRONG_RECOVERY' : /Google/i.test(e.message) ? 'NEED_GOOGLE' : 'WRONG_PASSWORD');
    throw new Error(plainError(e));
  }
  if (restart) await dropRekey();
  await storeKeys(s.accountId, dk, { wrappedPw: pw.newWrappedPw, pwSalt: pw.pwSalt, kdf: 2, wrappedGp: null });
  if (restart) resumeAfterRestart();
  if (ctx) { ctx.kdf = 2; ctx.password = null; ctx.link = null; }
  await finishSetup();
  patchState({ syncPause: null });
  changed();
  return { ok: true, restarted: restart };
}
/** The dataKey of an unswitched account from its current password (legacy salt; a short sign-in when the wrap isn't here). */
async function legacyKeyFromPassword(password, ctx) {
  const s = readState();
  const keys = await getKeys();
  const { authKey, kek } = await C.fromPassword(s.username, password);
  let wrappedPw = ctx?.wrappedPw || keys?.wrappedPw || null;
  let dk = wrappedPw ? await C.unwrap(kek, wrappedPw) : null;
  if (!dk) {
    let r;
    try { r = await api('POST', '/api/account/login', { username: s.username, authKey, deviceName: deviceName() }); } catch (e) { throw new Error(e.status === 401 ? 'Wrong password' : plainError(e)); }
    api('POST', '/api/account/logout', logoutBody(), { token: r.token }).catch(() => {});
    wrappedPw = r.wrappedPw;
    dk = await C.unwrap(kek, wrappedPw);
    if (!dk) throw new Error('Wrong password');
  }
  if (keys && !(await checkMatches(dk, keys))) throw new Error('That password unlocks a different key than this device uses.');
  return dk;
}
export let restartInFlight = false; // this device's own restart request is on its way (sync and resolveRekey wait)
let restartHeld = false;
/** Before a restart: no push or photo upload of this device may land after it under the old key (QA 3). */
async function quiesceForRestart() {
  restartHeld = !holdForUpdate;
  set_holdForUpdate(true);
  await F.stopFiles().catch(() => {});
}
function resumeAfterRestart() {
  if (restartHeld) { restartHeld = false; set_holdForUpdate(false); }
  F.resumeFiles();
  scheduleSync(0);
}
async function dropRekey() { const k = await getKeys(); if (k?.rekey) { delete k.rekey; await C.saveKeys(k).catch(() => {}); } }
/**
 * A restart whose answer was lost: the server is asked which keys it has. Its password salt is ours → the restart is
 * in: the new dataKey (kept locally) is adopted. Still unswitched → it never happened. Until resolved, sync waits.
 */
export async function resolveRekey() {
  if (restartInFlight) return 'undecided'; // only an answer that came after the request finished decides it
  const keys = await getKeys();
  if (!keys?.rekey) return 'none';
  let r;
  // No answer (offline, 5xx) or this session ended (401: a later change elsewhere): undecided, the key is kept. A new
  // sign-in stores the account's own keys (storeKeys replaces the record), which settles it.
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
    // Still unswitched (it never happened), or switched with another salt (another device's update won): not ours.
    await dropRekey();
    if (r.kdf === 2) await refreshAccountKeys();
    out = 'none';
  }
  scheduleSync(0);
  return out;
}
/** Refresh pwSalt / kdf of the keys from the server (after a switch done elsewhere, or a lost answer). */
export async function refreshAccountKeys() {
  try {
    const r = await authed('GET', '/api/account');
    const keys = await getKeys();
    const verified = r.kdf === 2 && keys?.kdf !== 2 ? await recordsOpenWith(keys, readState().token) : false;
    await noteSalt(r.pwSalt, r.kdf, { verified });
  } catch { /* next time */ }
}
