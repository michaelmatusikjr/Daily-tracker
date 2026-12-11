// Shared bits of Settings › Account: the passkey offer and the unlock buttons.
import { SECRET_WORD, busy } from '../acctUi.js';
import { biometric } from '../platform.js';
import { confirmDialog, h, toast } from '../ui.js';
import { ctx } from '../ctx.js';
import { fmtDateShort, toKey } from '../dates.js';
import { icon } from '../icons.js';
import * as S from '../sync.js';

// Settings › Account (SYNC.md › Client flows): create / sign in / passkeys / recovery, the profile picker, sign-in
// methods, username, password, devices, sign out and delete. The Security update is in js/secUpdate.js, approving
// devices in js/deviceLink.js. All text goes through h() (never innerHTML).

const nameKey = (n) => String(n || '').trim().toLowerCase();
export const dateOf = (ms) => (Number.isFinite(ms) ? fmtDateShort(toKey(new Date(ms))) : '');

// The passkey offer after a sign-in (#140): answered once per account and device.
const OFFER_KEY = 'dailyTracker:faceIdOffer'; // { accountId: 1 } once the post-sign-in offer was answered on this device
function offerAnswered(id) { try { return !!JSON.parse(localStorage.getItem(OFFER_KEY) || '{}')[id]; } catch { return false; } }
function rememberOffer() {
  const id = S.syncState().accountId;
  if (!id) return;
  try { const m = JSON.parse(localStorage.getItem(OFFER_KEY) || '{}'); m[id] = 1; localStorage.setItem(OFFER_KEY, JSON.stringify(m)); } catch { /* ignore */ }
}
/**
 * Offer "Add a passkey" after a sign-in only when: a platform authenticator; the data key on hand; not answered for this
 * account here; the session didn't start with a passkey; not unlocked by a passkey; and none of the account's passkeys
 * was registered or used on this device (SYNC.md › Client flows › Passkey offer).
 */
export async function shouldOfferPasskey() {
  const s = S.syncState();
  if (!S.passkeysSupported() || S.unlockedWithPasskey() || s.via === 'passkey' || offerAnswered(s.accountId)) return false;
  if (!(await S.hasLocalKey())) return false;
  if (!(await S.platformAuthenticator())) return false;
  const mine = new Set(S.devicePasskeys());
  if (mine.size) {
    const info = await S.accountInfo().catch(() => null);
    if (!info || (info.passkeys || []).some((k) => mine.has(k.id))) return false;
  }
  return true;
}

export let lastPasskeyPrf = false; // the passkey added in this sign-up unlocks the data (no warning when skipping the recovery key)
/** "Add a passkey?" (new accounts, and sign-ins that pass shouldOfferPasskey). */
export async function offerPasskey() {
  rememberOffer();
  const yes = await confirmDialog('Add a passkey?', `Sign in on your devices without typing your password. ${biometric().hint}.`, { ok: 'Add a passkey' });
  if (!yes) { ctx.rerender?.(); return; }
  try {
    const r = await S.addPasskey({});
    lastPasskeyPrf = !!r.prf;
    toast(r.prf ? 'Passkey added' : 'Passkey added. New devices will ask for your password once.', { force: true, duration: 6000 });
  } catch (e) { toast(e.message, { force: true }); }
  ctx.rerender?.();
}

/** Ways to unlock a signed-in but locked device (passkey without PRF, or Google on a new device). */
export function unlockModes() {
  const s = S.syncState();
  const lw = s.lockWith;
  if (!lw) return ['password', 'recovery'];
  return [...(lw.pw ? ['password'] : []), ...(lw.gp ? ['passphrase'] : []), 'recovery'];
}
export function unlockText(modes) {
  const s = S.syncState();
  const first = SECRET_WORD[modes[0]];
  if (s.via === 'google' && s.lockWith?.prf && S.passkeysSupported()) return `Signed in with Google as ${s.username}. Unlock your encrypted data on this device with your passkey, or enter your ${first}.`;
  if (s.via === 'google') return `Signed in with Google as ${s.username}. Enter your ${first} once on this device to unlock your encrypted data.`;
  return `Signed in as ${s.username}. This passkey can’t unlock your encrypted data by itself, so enter your ${first} once on this device.`;
}
/** "Unlock with passkey" for a Google sign-in on a new device whose account has passkeys that unlock. */
export function passkeyUnlockBtn(err, onOk, id = 'acct-unlock-faceid') {
  if (!S.syncState().lockWith?.prf || !S.passkeysSupported()) return null;
  return h('button.btn.primary.acct-faceid', { type: 'button', id, onclick: async (e) => {
    const r = await busy(e.currentTarget, 'Waiting…', err, () => S.unlockWithPasskey());
    if (r) onOk(r);
  } }, icon('key', { size: 16 }), biometric().unlock);
}

export const set_lastPasskeyPrf = (v) => (lastPasskeyPrf = v);
