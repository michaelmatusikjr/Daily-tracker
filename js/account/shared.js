// Shared bits of Settings › Account: the passkey offer and the unlock buttons.
import { SECRET_WORD, busy } from '../acctUi.js';
import { biometric } from '../platform.js';
import { confirmDialog, h, toast } from '../ui.js';
import { ctx } from '../ctx.js';
import { fmtDateShort, toKey } from '../dates.js';
import { icon } from '../icons.js';
import * as S from '../sync.js';


const nameKey = (n) => String(n || '').trim().toLowerCase();
export const dateOf = (ms) => (Number.isFinite(ms) ? fmtDateShort(toKey(new Date(ms))) : '');

const OFFER_KEY = 'dailyTracker:faceIdOffer'; // { accountId: 1 } once the offer was answered here
function offerAnswered(id) { try { return !!JSON.parse(localStorage.getItem(OFFER_KEY) || '{}')[id]; } catch { return false; } }
function rememberOffer() {
  const id = S.syncState().accountId;
  if (!id) return;
  try { const m = JSON.parse(localStorage.getItem(OFFER_KEY) || '{}'); m[id] = 1; localStorage.setItem(OFFER_KEY, JSON.stringify(m)); } catch { /* ignore */ }
}
/** Offer "Add a passkey" only where it adds a way to unlock this device (docs/sync/password-client.md › Passkey offer). */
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

export let lastPasskeyPrf = false; // it unlocks the data, so no recovery-key warning when skipping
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
export function passkeyUnlockBtn(err, onOk, id = 'acct-unlock-faceid') {
  if (!S.syncState().lockWith?.prf || !S.passkeysSupported()) return null;
  return h('button.btn.primary.acct-faceid', { type: 'button', id, onclick: async (e) => {
    const r = await busy(e.currentTarget, 'Waiting…', err, () => S.unlockWithPasskey());
    if (r) onOk(r);
  } }, icon('key', { size: 16 }), biometric().unlock);
}

export const set_lastPasskeyPrf = (v) => (lastPasskeyPrf = v);
