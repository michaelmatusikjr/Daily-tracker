// Passkey (Face ID) sign-in and unlock.
import * as C from '../syncCrypto.js';
import { changed, logoutBody, patchState, readState } from './state.js';
import { SyncError, api, authed, deviceName, plainError } from './api.js';
import { getKeys, set_keysMem } from './cycle.js';
import { checkMatches, finishSetup, lookupSalt } from './keys.js';
import { keyOnHand, keysStillUsable, noteSalt, passkeyProof, rememberDevicePasskey, resetForAccount, set_unlockedBy, startSession, storeKeys } from './approveWrap.js';
import { afterLogin, recoveryStart, setCtx } from './signIn.js';
import { keyAuthBody, proofFor, verifiedDataKey } from './google.js';

// ---------- passkeys ----------
export const passkeysSupported = () => !!(window.PublicKeyCredential && navigator.credentials?.create && navigator.credentials?.get);

/** JSON for the server: base64url fields only, and never the PRF output (it must stay on the device). */
function credJSON(cred) {
  const r = cred.response;
  const out = { id: cred.id, rawId: C.b64u(cred.rawId), type: cred.type, response: { clientDataJSON: C.b64u(r.clientDataJSON) } };
  if (r.attestationObject) out.response.attestationObject = C.b64u(r.attestationObject);
  if (r.authenticatorData) out.response.authenticatorData = C.b64u(r.authenticatorData);
  if (r.signature) out.response.signature = C.b64u(r.signature);
  if (r.userHandle && r.userHandle.byteLength) out.response.userHandle = C.b64u(r.userHandle);
  if (typeof r.getTransports === 'function') { try { out.response.transports = r.getTransports(); } catch { /* ignore */ } }
  return out;
}
const prfOut = (cred) => { try { const p = cred.getClientExtensionResults?.()?.prf; return p?.results?.first ? new Uint8Array(p.results.first) : null; } catch { return null; } };
const prfEnabled = (cred) => { try { return !!cred.getClientExtensionResults?.()?.prf?.enabled; } catch { return false; } };
/** The PRF salt for a new wrap on the signed-in account: random on kdf 2, none (legacy L(name)) on kdf 1. */
async function prfWrapFor(prf, dk) {
  const keys = await getKeys();
  if (keys?.kdf === 2) { const prfSalt = C.newSalt(); return { wrappedPrf: await C.wrap(await C.fromPrfSalt(prfSalt, prf), dk), prfSalt }; }
  return { wrappedPrf: await C.wrap(await C.fromPrf(readState().username, prf), dk) };
}
const prfKekOf = async (salt, uname, prf) => (salt ? C.fromPrfSalt(salt, prf) : C.fromPrf(uname, prf));

export let pendingUnlock = null; // { accountId, username, wrappedPw, pwSalt, … } after a passkey or Google sign-in that couldn't unlock

/** Sign in with a passkey. Resolves { ok } / { update } or { needsUnlock: true, username } (no PRF: ask for the password once). */
export async function passkeySignIn() {
  if (!passkeysSupported()) throw new Error('This browser doesn’t support passkeys.');
  let o;
  try { o = await api('POST', '/api/passkey/login/options', {}); } catch (e) { throw new Error(plainError(e)); }
  let cred;
  try {
    cred = await navigator.credentials.get({ publicKey: {
      challenge: C.unb64u(o.options.challenge), rpId: o.options.rpId, allowCredentials: [], userVerification: 'required', timeout: o.options.timeout,
      extensions: { prf: { eval: { first: C.PRF_INPUT } } },
    } });
  } catch (e) { throw new Error(e?.name === 'NotAllowedError' ? 'Passkey sign-in was cancelled.' : 'Couldn’t use a passkey here.'); }
  if (!cred) throw new Error('Passkey sign-in was cancelled.');
  let r;
  try { r = await api('POST', '/api/passkey/login', { challengeId: o.challengeId, credential: credJSON(cred), deviceName: deviceName() }); } catch (e) {
    throw new Error(e.status === 401 ? 'That passkey isn’t linked to an account on this server.' : plainError(e));
  }
  const uname = r.username;
  await resetForAccount(r.accountId);
  rememberDevicePasskey(r.accountId, cred.id);
  const have = await C.loadKeys();
  const prf = prfOut(cred);
  let dk = null;
  if (prf && r.wrappedPrf) dk = await C.unwrap(await prfKekOf(r.prfSalt, uname, prf), r.wrappedPrf);
  const ctx = { via: 'passkey', prf: prf ? { id: cred.id, out: prf } : null };
  if (dk) {
    await storeKeys(r.accountId, dk, { wrappedPw: r.wrappedPw, pwSalt: r.pwSalt, kdf: r.kdf || 1 });
    startSession(r, uname, { via: 'passkey' }); set_unlockedBy('prf');
    setCtx(r.accountId, r, { ...ctx, prfUnlocked: true });
    return afterLogin();
  }
  // Already unlocked on this device (same account, keys still the account's): nothing more to ask.
  if (await keysStillUsable(have, r)) {
    set_keysMem(have); startSession(r, uname, { via: 'passkey' }); await noteSalt(r.pwSalt, r.kdf);
    setCtx(r.accountId, r, ctx);
    return afterLogin();
  }
  pendingUnlock = { accountId: r.accountId, username: uname, wrappedPw: r.wrappedPw, pwSalt: r.pwSalt || null, kdf: r.kdf ?? null, wrappedGp: r.wrappedGp || null, credId: cred.id, prf, r };
  startSession(r, uname, { via: 'passkey' });
  patchState({ locked: true, lockWith: lockWithOf(r), lockGp: r.wrappedGp || null, lockPwSalt: r.pwSalt || null, lockKdf: r.kdf || null });
  changed();
  return { needsUnlock: true, username: uname };
}

/** What can unlock this sign-in: { pw, gp, prf } (an account made with Google may have no password yet). */
export const lockWithOf = (r) => ({ pw: r.hasPassword !== false, gp: !!r.wrappedGp, prf: !!(r.prfKeys && r.prfKeys.length) });

/** Finish a passkey or Google sign-in with the password, the old Google passphrase, or the recovery key. */
/** The account's kdf for keys stored at unlock: from this sign-in, the lock (kept across a reload), or the server. */
async function knownKdf(mine, s, fromRecovery = null) {
  const k = mine?.kdf || fromRecovery || s.lockKdf;
  if (k) return k;
  try { const r = await authed('GET', '/api/account'); if (r?.kdf) return r.kdf; } catch { /* offline: below */ }
  return 1; // an older server (no kdf): unswitched
}
export async function unlock({ password = null, passphrase = null, recovery = null }) {
  const s = readState();
  const uname = s.username;
  const mine = pendingUnlock?.accountId === s.accountId ? pendingUnlock : null;
  let dk = null, wrappedPw = mine ? mine.wrappedPw : null, recAuth = null, stKdf = null;
  const pwSalt = mine?.pwSalt || s.lockPwSalt || null;
  const wrappedGp = mine?.wrappedGp || s.lockGp || null;
  if (passphrase !== null) {
    if (!wrappedGp) throw new Error('Sign in with Google again to use your passphrase.');
    dk = await C.unwrap(await C.fromPassphrase(uname, passphrase), wrappedGp);
    if (!dk) throw new Error('Wrong passphrase');
  } else if (password !== null) {
    if (!wrappedPw) return relogin(password); // e.g. after a reload: fetch it with a short sign-in
    const { kek } = pwSalt ? await C.fromPasswordSalt(pwSalt, password) : await C.fromPassword(uname, password);
    dk = await C.unwrap(kek, wrappedPw);
    if (!dk) throw new Error('Wrong password');
  } else {
    const st = await recoveryStart(uname, recovery).catch((e) => { throw new Error(/username or recovery/.test(e.message) ? 'Wrong recovery key' : e.message); });
    dk = st.dk; stKdf = st.kdf || null;
    st.recBytes.fill(0);
    if (st.kdf === 2) recAuth = st.proofs.recAuth2;
  }
  const r = mine?.r || {};
  const kdf = await knownKdf(mine, s, stKdf);
  await storeKeys(s.accountId, dk, { wrappedPw, wrappedGp, pwSalt: pwSalt || (kdf === 2 ? null : await C.legacySalt(uname)), kdf });
  // This passkey can unlock by itself next time ("Set up passkey unlock on this device"; the first wrap needs no proof).
  const pu = pendingUnlock;
  pendingUnlock = null;
  if (pu?.prf && pu.credId && pu.kdf !== 1) { try { await authed('POST', '/api/passkey/prf', { id: pu.credId, ...(await prfWrapFor(pu.prf, dk)), ...(await keyAuthBody(dk)) }); } catch { /* optional */ } }
  patchState({ locked: false, lockWith: null, lockGp: null, lockPrf: null, lockPwSalt: null, lockKdf: null });
  setCtx(s.accountId, { ...r, wrappedPw }, { via: s.via, password: password !== null && kdf === 1 ? String(password) : null, prf: pu?.prf ? { id: pu.credId, out: pu.prf } : null, recAuth });
  changed();
  const out = await afterLogin();
  return { ...out, recovered: recovery !== null, passphraseUsed: passphrase !== null };
}

/**
 * Unlock a Google sign-in on a new device with a passkey: a WebAuthn get with PRF, limited to the account's PRF
 * passkeys (allowCredentials), and the matching passkey's wrap is opened locally. Nothing is sent.
 */
export const NO_PRF = 'This device couldn’t unlock your data with a passkey (it may need a newer system, such as iOS 18). Use your password or recovery key.';
export async function unlockWithPasskey() {
  const s = readState();
  const mine = pendingUnlock?.accountId === s.accountId ? pendingUnlock : null;
  const prfKeys = mine?.prfKeys || s.lockPrf || [];
  if (!prfKeys.length || !passkeysSupported()) throw new Error(NO_PRF);
  let cred;
  try {
    cred = await navigator.credentials.get({ publicKey: {
      challenge: C.randomBytes(32), allowCredentials: prfKeys.map((k) => ({ type: 'public-key', id: C.unb64u(k.id) })),
      userVerification: 'required', timeout: 120000, extensions: { prf: { eval: { first: C.PRF_INPUT } } },
    } });
  } catch (e) { throw new Error(e?.name === 'NotAllowedError' ? 'That was cancelled, or this device has no passkey for your account. Try again, or use your password.' : 'Couldn’t use a passkey here.'); }
  const prf = cred && prfOut(cred);
  if (!prf) throw new Error(NO_PRF);
  const k = prfKeys.find((x) => x.id === cred.id);
  const dk = k ? await C.unwrap(await prfKekOf(k.prfSalt, s.username, prf), k.wrappedPrf) : null;
  if (!dk) throw new Error('That passkey can’t unlock your data. Use your password or recovery key.');
  rememberDevicePasskey(s.accountId, cred.id);
  await storeKeys(s.accountId, dk, { wrappedPw: mine?.wrappedPw || null, wrappedGp: mine?.wrappedGp || s.lockGp || null, pwSalt: mine?.pwSalt || s.lockPwSalt || null, kdf: await knownKdf(mine, s) });
  const r = mine?.r || {};
  pendingUnlock = null;
  patchState({ locked: false, lockWith: null, lockGp: null, lockPrf: null, lockPwSalt: null, lockKdf: null });
  set_unlockedBy('prf');
  setCtx(s.accountId, r, { via: s.via, prf: { id: cred.id, out: prf } });
  changed();
  return afterLogin();
}
async function relogin(password) {
  const s = readState();
  let lk;
  try { lk = s.lockPwSalt ? { salt: s.lockPwSalt } : await lookupSalt(s.username); } catch (e) { throw new Error(plainError(e)); }
  const { authKey, kek } = await C.fromPasswordSalt(lk.salt, password);
  let r;
  try { r = await api('POST', '/api/account/login', { username: s.username, authKey, deviceName: deviceName() }); } catch (e) { throw new Error(e.status === 401 ? 'Wrong password' : plainError(e)); }
  const dk = await C.unwrap(kek, r.wrappedPw);
  if (!dk || r.accountId !== s.accountId) throw new Error('Wrong password');
  // Keep the new session, end the passkey one.
  const old = s.token;
  await storeKeys(r.accountId, dk, { wrappedPw: r.wrappedPw, pwSalt: r.pwSalt || lk.salt, kdf: r.kdf || 1 });
  startSession(r, s.username, { via: s.via || 'password' });
  api('POST', '/api/account/logout', logoutBody(), { token: old }).catch(() => {});
  setCtx(r.accountId, r, { via: 'password', password: r.kdf === 1 ? String(password) : null });
  return afterLogin();
}

/** The signed-in account's password salt: kept with the keys, else GET /api/account, else L(name) (older server). */
async function currentPwSalt() {
  const keys = await getKeys();
  if (keys?.pwSalt) return keys.pwSalt;
  try {
    const r = await authed('GET', '/api/account');
    if (typeof r.pwSalt === 'string') { await noteSalt(r.pwSalt, r.kdf); return r.pwSalt; }
  } catch (e) { if (e.status === 0) throw new Error(plainError(e)); }
  return C.legacySalt(readState().username);
}
/** The password's authKey for a proof (rename, delete, recovery key, …). */
export async function authKeyOf(password) { return (await C.fromPasswordSalt(await currentPwSalt(), password)).authKey; }

/** The dataKey for wrapping (adding a passkey / changing the password), checked against this device's keys. */
export async function dataKeyFromPassword(password) {
  const s = readState();
  const keys = await getKeys();
  const salt = await currentPwSalt();
  const { authKey, kek } = await C.fromPasswordSalt(salt, password);
  let dk = keys?.wrappedPw ? await C.unwrap(kek, keys.wrappedPw) : null;
  if (!dk) {
    // The password may have been changed on another device: get the current wrap with a short sign-in.
    let r;
    try { r = await api('POST', '/api/account/login', { username: s.username, authKey, deviceName: deviceName() }); } catch (e) { throw new Error(e.status === 401 ? 'Wrong password' : plainError(e)); }
    api('POST', '/api/account/logout', logoutBody(), { token: r.token }).catch(() => {});
    dk = await C.unwrap(kek, r.wrappedPw);
    if (!dk) throw new Error('Wrong password');
    if (keys) { keys.wrappedPw = r.wrappedPw; await C.saveKeys(keys).catch(() => {}); }
  }
  if (keys && !(await checkMatches(dk, keys))) throw new Error('That password unlocks a different key than this device uses.');
  return { dk, authKey };
}

/** Add a passkey for this account. unlockWith: needed only when the key isn't on hand (for PRF). */
export async function addPasskey({ name = deviceName(), password = null, unlockWith = null } = {}) {
  if (!passkeysSupported()) throw new Error('This browser doesn’t support passkeys.');
  let dk = await keyOnHand();
  let authKey = null;
  if (password) { const x = await dataKeyFromPassword(password); dk = dk || x.dk; authKey = x.authKey; }
  if (!dk && unlockWith && Object.values(unlockWith).some(Boolean)) dk = await verifiedDataKey(unlockWith);
  const proof = await passkeyProof(dk, authKey);
  let o;
  try { o = await authed('POST', '/api/passkey/register/options', {}); } catch (e) { throw new Error(plainError(e)); }
  const op = o.options;
  let cred;
  try {
    cred = await navigator.credentials.create({ publicKey: {
      ...op, challenge: C.unb64u(op.challenge), user: { ...op.user, id: C.unb64u(op.user.id) },
      excludeCredentials: (op.excludeCredentials || []).map((c) => ({ ...c, id: C.unb64u(c.id) })),
      extensions: { prf: { eval: { first: C.PRF_INPUT } } },
    } });
  } catch (e) {
    if (e?.name === 'InvalidStateError') throw new Error('This device already has a passkey for your account.');
    throw new Error(e?.name === 'NotAllowedError' ? 'Adding the passkey was cancelled.' : 'Couldn’t create a passkey here.');
  }
  let prf = prfOut(cred);
  let wrap = prf && dk ? await prfWrapFor(prf, dk) : null;
  let r;
  const regBody = { challengeId: o.challengeId, credential: credJSON(cred), name: String(name).slice(0, 60), ...proof };
  // The server accepts a passkey with an unlock wrap only on a young session (or with a proof). Otherwise register it
  // plain and attach the first wrap right after (the server allows a first wrap on its own).
  let lateWrap = null;
  try { r = await authed('POST', '/api/passkey/register', { ...regBody, ...(wrap || {}) }); } catch (e) {
    if (e.status !== 403 || !wrap) throw new Error(plainError(e));
    lateWrap = wrap; wrap = null;
    try { r = await authed('POST', '/api/passkey/register', regBody); } catch (e2) { throw new Error(plainError(e2)); }
  }
  const id = r.id || cred.id;
  rememberDevicePasskey(readState().accountId, id);
  let usesPrf = !!wrap;
  if (lateWrap) { try { await authed('POST', '/api/passkey/prf', { id, ...lateWrap, ...proof }); usesPrf = true; } catch { /* the password unlocks new devices instead */ } }
  // Some authenticators only give PRF output when signing in: ask once more to set it up.
  if (!usesPrf && dk && prfEnabled(cred)) {
    try {
      const a = await navigator.credentials.get({ publicKey: {
        challenge: C.randomBytes(32), rpId: op.rp.id, allowCredentials: [{ type: 'public-key', id: cred.rawId }], userVerification: 'required',
        extensions: { prf: { eval: { first: C.PRF_INPUT } } },
      } });
      prf = a && prfOut(a);
      if (prf) { await authed('POST', '/api/passkey/prf', { id, ...(await prfWrapFor(prf, dk)), ...proof }); usesPrf = true; }
    } catch { /* fine: the password unlocks new devices instead */ }
  }
  if (usesPrf) await finishSetup();
  return { ok: true, prf: usesPrf };
}
/**
 * "Set up passkey unlock on this device" for a passkey that signs in only (its PRF wrap was cleared by the Security
 * update, or it never had one): one tap, then the first wrap (needs no proof).
 */
export async function setupPasskeyUnlock(id, unlockWith = {}) {
  let dk = await keyOnHand(), authKey = null;
  if (unlockWith?.password) { const x = await dataKeyFromPassword(unlockWith.password); dk = dk || x.dk; authKey = x.authKey; }
  if (!dk) dk = await verifiedDataKey(unlockWith);
  const proof = await passkeyProof(dk, authKey);
  const prf = await tapPasskeyPrf([id]);
  if (!prf) throw new Error(NO_PRF);
  try { await authed('POST', '/api/passkey/prf', { id: prf.id, ...(await prfWrapFor(prf.out, dk)), ...proof }); } catch (e) {
    if (e.status === 403) throw new SyncError(403, 'Enter your password to change passkeys.', 'NEED_PROOF');
    throw new Error(plainError(e));
  }
  await finishSetup();
}
/** One WebAuthn get with PRF, limited to these passkeys. { id, out } or null (no PRF here). Throws when cancelled. */
export async function tapPasskeyPrf(ids) {
  if (!passkeysSupported() || !ids.length) return null;
  let cred;
  try {
    cred = await navigator.credentials.get({ publicKey: {
      challenge: C.randomBytes(32), allowCredentials: ids.map((id) => ({ type: 'public-key', id: C.unb64u(id) })),
      userVerification: 'required', timeout: 120000, extensions: { prf: { eval: { first: C.PRF_INPUT } } },
    } });
  } catch (e) { throw new Error(e?.name === 'NotAllowedError' ? 'That was cancelled.' : 'Couldn’t use a passkey here.'); }
  const out = cred && prfOut(cred);
  return out ? { id: cred.id, out } : null;
}
/** Remove a passkey. A legacy password-less account's last unlock besides the recovery key needs recoveryOnly (after a warning). */
export async function removePasskey(id, { recoveryOnly = false, password = null, google = null } = {}) {
  try { await authed('DELETE', '/api/passkey/' + encodeURIComponent(id) + (recoveryOnly ? '?recoveryOnly=1' : ''), await proofFor({ password }, google)); } catch (e) {
    if (e.status === 409) throw new SyncError(409, 'This passkey is the last way to unlock your data besides your recovery key.', 'LAST_UNLOCK');
    if (e.status === 403) throw new SyncError(403, google ? 'That Google account isn’t linked to this account.' : password ? 'Wrong password' : 'Confirm it’s you first.', 'NEED_PROOF');
    throw new Error(plainError(e));
  }
}

export const set_pendingUnlock = (v) => (pendingUnlock = v);
