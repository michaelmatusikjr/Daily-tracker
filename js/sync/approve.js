// Approve a new device from one that is signed in.
import * as C from '../syncCrypto.js';
import { logoutBody } from './state.js';
import { SyncError, api, authed, deviceName, plainError } from './api.js';
import { approveKey, canApprove, devicePasskeys, platformAuthenticator, resetForAccount, startSession, storeKeys } from './approveWrap.js';
import { afterLogin, setCtx, signinCtx } from './signIn.js';
import { passkeysSupported } from './passkeys.js';

// ---------- approve from another device (SYNC.md › Approve from another device) ----------
// N (this device, signed out): start → poll → code → approved. In memory only; a reload starts over.
let linkN = null; // { linkId, priv, pubN, nonceN, secret, uname, expiresAt, code, pubO }
/** N: start a link for `username`. Resolves { linkId, expiresAt }. */
export async function linkStart(username) {
  const uname = C.normUsername(username);
  if (!uname) throw new Error('Enter your username.');
  const { priv, pub } = await C.linkKeys();
  const nonceN = C.b64u(C.randomBytes(16)), secret = C.b64u(C.randomBytes(32));
  let r;
  try { r = await api('POST', '/api/link/start', { username: uname, commit: await C.linkCommit(pub, nonceN), secretHash: await C.linkSecretHash(secret), deviceName: deviceName() }); } catch (e) {
    throw new Error(e.status === 404 ? 'This server can’t approve devices yet.' : plainError(e));
  }
  linkN = { linkId: r.linkId, priv, pubN: pub, nonceN, secret, uname, expiresAt: r.expiresAt, code: null, pubO: null };
  return { linkId: r.linkId, expiresAt: r.expiresAt };
}
export function linkCancel() { linkN = null; }
/**
 * N: one poll. Resolves { state: 'waiting' } / { state: 'code', code } / { state: 'denied' | 'expired' } /
 * { state: 'approved', …firstSync or { update } }.
 */
export async function linkPoll() {
  const L = linkN;
  if (!L) return { state: 'expired' };
  let r;
  try { r = await api('POST', `/api/link/${L.linkId}/poll`, { linkSecret: L.secret }); } catch (e) {
    if (e.status === 404) return { state: 'expired' };
    throw e;
  }
  if (linkN !== L) return { state: 'expired' };
  if (r.state === 'offer' && !L.code) {
    // The reveal names the pubO the code is computed with: a newer offer meanwhile → 409 OFFER_CHANGED, poll again.
    try { await api('POST', `/api/link/${L.linkId}/reveal`, { linkSecret: L.secret, pubN: L.pubN, nonceN: L.nonceN, pubO: r.pubO }); } catch (e) {
      if (e.status === 409 && e.code === 'OFFER_CHANGED') return { state: 'waiting' };
      throw e;
    }
    if (linkN !== L) return { state: 'expired' };
    L.pubO = r.pubO;
    L.code = await C.linkCode(L.linkId, L.pubN, L.pubO, L.nonceN);
    return { state: 'code', code: L.code };
  }
  if (r.state === 'approved') return linkFinish(L, r);
  if (r.state === 'denied' || r.state === 'expired' || r.state === 'collected') { linkN = null; return { state: r.state === 'collected' ? 'expired' : r.state }; }
  return L.code ? { state: 'code', code: L.code } : { state: 'waiting' };
}
async function linkFinish(L, r) {
  linkN = null;
  // The key O sent is for the public key N saw at the code step (a different pubO here means someone swapped it).
  if (L.pubO && r.pubO && r.pubO !== L.pubO) throw new Error('The approval didn’t match. Nothing was changed. Try again.');
  const dk = await C.linkUnwrap(L.priv, L.pubO || r.pubO, L.linkId, r.wrapped);
  const bye = () => api('POST', '/api/account/logout', logoutBody(), { token: r.token }).catch(() => {});
  if (!dk) { bye(); throw new Error('The approval couldn’t be read. Nothing was changed. Try again.'); }
  // Verify the key before keeping it: the account's first records must decrypt with it (an empty account is fine).
  const { encKey } = await C.dataKeys(dk);
  try {
    const p = await api('GET', '/api/sync/pull?since=0&limit=20', undefined, { token: r.token });
    for (const rec of (Array.isArray(p.records) ? p.records : []).filter((x) => x && x.blob)) {
      if ((await C.decryptRecord(encKey, rec.rid, rec.blob)) === null) { bye(); throw new Error('The approval gave a key that doesn’t open your data. Nothing was changed.'); }
    }
  } catch (e) {
    if (!(e instanceof SyncError) || e.status !== 403) throw e instanceof SyncError ? new Error(plainError(e)) : e;
    // Sync paused (Security update / Choose a password not done): the typed code already bound the key to O.
  }
  await resetForAccount(r.accountId);
  await storeKeys(r.accountId, dk, { pwSalt: r.pwSalt, kdf: r.kdf || 1 });
  startSession(r, r.username || L.uname, { via: 'link' });
  setCtx(r.accountId, { ...r, hasData: true, hasPassword: true }, { via: 'link', link: { linkId: L.linkId, linkSecret: L.secret } });
  // On an unswitched account the reset after approval is the Security update (with the link proof).
  if (r.kdf === 1) {
    try { const a = await authed('GET', '/api/account'); signinCtx.hasData = a.hasData !== false; signinCtx.hasPassword = a.hasPassword !== false; signinCtx.recovery = !!a.recovery; } catch { /* keep the defaults */ }
  }
  const out = await afterLogin();
  return { state: 'approved', ...out };
}

// O (this device, signed in and unlocked): the pending requests, offer, code, approve, deny.
export const linkO = new Map(); // linkId → { priv, pubO }
/** O: open requests for this account ([] when this device can't approve or the server doesn't know links). */
export async function linkPending() {
  if (!(await canApprove())) return [];
  try { const r = await authed('GET', '/api/link/pending'); return Array.isArray(r.links) ? r.links : []; } catch { return []; }
}
/** O: answer a pending request. The commitment seen now is pinned: the reveal is checked against it, never a later fetch. */
export async function linkOffer(link) {
  if (!link || typeof link.commit !== 'string') throw new Error('This request has expired.');
  const dk = await approveKey();
  if (!dk) throw new Error('This device can’t approve right now. Unlock it in Settings › Account.');
  const { priv, pub } = await C.linkKeys(); // a new key pair for every offer
  try { await authed('POST', `/api/link/${link.id}/offer`, { pubO: pub, keyAuth: await C.keyAuth(dk) }); } catch (e) { throw linkOError(e, 'This request was already answered or has expired.'); }
  linkO.set(link.id, { priv, pubO: pub, commit: link.commit });
}
/** O: the code for a request N has revealed (commitment checked), or null while waiting. Throws on a mismatch. */
export async function linkCodeFor(link) {
  const o = linkO.get(link.id);
  if (!o || !link.pubN || !link.nonceN) return null;
  if ((await C.linkCommit(link.pubN, link.nonceN)) !== o.commit) { await linkDeny(link.id).catch(() => {}); throw new Error('That request didn’t check out and was refused. Nothing was sent.'); }
  o.link = link;
  return C.linkCode(link.id, link.pubN, o.pubO, link.nonceN);
}
export async function linkApprove(id) {
  const o = linkO.get(id);
  if (!o?.link) throw new Error('This request has expired.');
  const dk = await approveKey();
  if (!dk) throw new Error('This device can’t approve right now. Unlock it in Settings › Account.');
  const wrapped = await C.linkWrap(o.priv, o.link.pubN, id, dk);
  try { await authed('POST', `/api/link/${id}/approve`, { wrapped, keyAuth: await C.keyAuth(dk) }); } catch (e) { throw linkOError(e, 'This request has expired or was answered.'); } finally { linkO.delete(id); }
}
/** O's offer/approve errors: an unswitched account must finish its Security update first (QA change 5). */
function linkOError(e, gone) {
  if (e.status === 409 && e.code === 'SECURITY_UPDATE_FIRST') return new SyncError(409, 'Finish the security update on this device first, then approve.', 'SECURITY_UPDATE_FIRST');
  return new Error(e.status === 409 ? gone : e.status === 403 ? 'This device can’t approve: its key doesn’t match the account. Sign in again.' : plainError(e));
}
export async function linkDeny(id) {
  linkO.delete(id);
  try { await authed('POST', `/api/link/${id}/deny`, {}); } catch (e) { if (e.status !== 409) throw new Error(plainError(e)); }
}
/** Where this device has a platform passkey for the account: ask for it (user verification) before approving. */
export async function confirmWithDevicePasskey() {
  const ids = devicePasskeys();
  if (!ids.length || !passkeysSupported() || !(await platformAuthenticator())) return true;
  try {
    await navigator.credentials.get({ publicKey: { challenge: C.randomBytes(32), allowCredentials: ids.map((id) => ({ type: 'public-key', id: C.unb64u(id) })), userVerification: 'required', timeout: 120000 } });
    return true;
  } catch { return false; }
}
