// Shared bits of Settings › Account: the passkey offer.
import { biometric } from '../platform.js';
import { confirmDialog, toast } from '../ui.js';
import { ctx } from '../ctx.js';
import { fmtDateShort, toKey } from '../dates.js';
import * as S from '../sync.js';


export const dateOf = (ms) => (Number.isFinite(ms) ? fmtDateShort(toKey(new Date(ms))) : '');

const OFFER_KEY = 'dailyTracker:faceIdOffer'; // { accountId: 1 } once the offer was answered here
function offerAnswered(id) { try { return !!JSON.parse(localStorage.getItem(OFFER_KEY) || '{}')[id]; } catch { return false; } }
function rememberOffer() {
  const id = S.syncState().accountId;
  if (!id) return;
  try { const m = JSON.parse(localStorage.getItem(OFFER_KEY) || '{}'); m[id] = 1; localStorage.setItem(OFFER_KEY, JSON.stringify(m)); } catch { /* ignore */ }
}
/** Offer "Add a passkey" once, where this device can make one and has none for the account yet. */
export async function shouldOfferPasskey() {
  const s = S.syncState();
  if (!S.passkeysSupported() || s.via === 'passkey' || offerAnswered(s.accountId)) return false;
  if (!(await S.platformAuthenticator())) return false;
  const mine = new Set(S.devicePasskeys());
  if (mine.size) {
    const info = await S.accountInfo().catch(() => null);
    if (!info || (info.passkeys || []).some((k) => mine.has(k.id))) return false;
  }
  return true;
}

export async function offerPasskey() {
  rememberOffer();
  const yes = await confirmDialog('Add a passkey?', `Sign in on your devices without typing your password. ${biometric().hint}.`, { ok: 'Add a passkey' });
  if (!yes) { ctx.rerender?.(); return; }
  try {
    await S.addPasskey({});
    toast('Passkey added', { force: true });
  } catch (e) { toast(e.message, { force: true }); }
  ctx.rerender?.();
}
