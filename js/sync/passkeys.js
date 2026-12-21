// Passkey (Face ID) sign-in and the account's passkeys.
import * as C from '../syncCrypto.js';
import { readState } from './state.js';
import { SyncError, api, authed, deviceName, plainError } from './api.js';
import { googleOnlyKnown, lookupSalt } from './keys.js';
import { freshSession, rememberDevicePasskey, resetForAccount, startSession } from './session.js';
import { firstSync } from './signIn.js';
import { proofFor } from './google.js';

// ---------- passkeys ----------
// Off when the server is Google-only (passkeys no longer sign in there).
export const passkeysSupported = () => !!(window.PublicKeyCredential && navigator.credentials?.create && navigator.credentials?.get) && googleOnlyKnown() !== true;

/** base64url fields only. */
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

/** Resolves like firstSync. */
export async function passkeySignIn() {
  if (!passkeysSupported()) throw new Error('This browser doesn’t support passkeys.');
  let o;
  try { o = await api('POST', '/api/passkey/login/options', {}); } catch (e) { throw new Error(plainError(e)); }
  let cred;
  try {
    cred = await navigator.credentials.get({ publicKey: {
      challenge: C.unb64u(o.options.challenge), rpId: o.options.rpId, allowCredentials: [], userVerification: 'required', timeout: o.options.timeout,
    } });
  } catch (e) { throw new Error(e?.name === 'NotAllowedError' ? 'Passkey sign-in was canceled.' : 'Couldn’t use a passkey here.'); }
  if (!cred) throw new Error('Passkey sign-in was canceled.');
  let r;
  try { r = await api('POST', '/api/passkey/login', { challengeId: o.challengeId, credential: credJSON(cred), deviceName: deviceName() }); } catch (e) {
    throw new Error(e.status === 401 ? 'That passkey isn’t linked to an account on this server.' : plainError(e));
  }
  await resetForAccount(r.accountId);
  rememberDevicePasskey(r.accountId, cred.id);
  startSession(r, r.username, { via: 'passkey' });
  return firstSync();
}

/** The current password salt: GET /api/account, else the public lookup. */
async function currentPwSalt() {
  try {
    const r = await authed('GET', '/api/account');
    if (typeof r.pwSalt === 'string') return r.pwSalt;
  } catch (e) { if (e.status === 0) throw new Error(plainError(e)); }
  return (await lookupSalt(readState().username)).salt;
}
export async function authKeyOf(password) { return (await C.fromPasswordSalt(await currentPwSalt(), password)).authKey; }

/** A new passkey needs the password (Google without one), or a sign-in from the last few minutes. */
export async function addPasskey({ name = deviceName(), password = null, google = null } = {}) {
  if (!passkeysSupported()) throw new Error('This browser doesn’t support passkeys.');
  if (!password && !google && !freshSession()) throw new SyncError(403, 'Enter your password to add a passkey.', 'NEED_PROOF');
  const proof = await proofFor({ password }, google);
  let o;
  try { o = await authed('POST', '/api/passkey/register/options', {}); } catch (e) { throw new Error(plainError(e)); }
  const op = o.options;
  let cred;
  try {
    cred = await navigator.credentials.create({ publicKey: {
      ...op, challenge: C.unb64u(op.challenge), user: { ...op.user, id: C.unb64u(op.user.id) },
      excludeCredentials: (op.excludeCredentials || []).map((c) => ({ ...c, id: C.unb64u(c.id) })),
    } });
  } catch (e) {
    if (e?.name === 'InvalidStateError') throw new Error('This device already has a passkey for your account.');
    throw new Error(e?.name === 'NotAllowedError' ? 'Adding the passkey was canceled.' : 'Couldn’t create a passkey here.');
  }
  let r;
  try { r = await authed('POST', '/api/passkey/register', { challengeId: o.challengeId, credential: credJSON(cred), name: String(name).slice(0, 60), ...proof }); } catch (e) {
    if (e.status === 403) throw new SyncError(403, google ? 'That Google account isn’t linked to this account.' : password ? 'Wrong password' : 'Enter your password to add a passkey.', 'NEED_PROOF');
    throw new Error(plainError(e));
  }
  rememberDevicePasskey(readState().accountId, r.id || cred.id);
  return { ok: true };
}
/** Never the last way to sign in. */
export async function removePasskey(id, { password = null, google = null } = {}) {
  try { await authed('DELETE', '/api/passkey/' + encodeURIComponent(id), await proofFor({ password }, google)); } catch (e) {
    if (e.status === 409) throw new SyncError(409, 'This passkey is your last way to sign in. Add a password or Google sign-in first.', 'LAST_SIGNIN');
    if (e.status === 403) throw new SyncError(403, google ? 'That Google account isn’t linked to this account.' : password ? 'Wrong password' : 'Confirm it’s you first.', 'NEED_PROOF');
    throw new Error(plainError(e));
  }
}
