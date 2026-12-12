// A signed-in session on this device: starting one, leaving the previous account behind.
import { getProfiles } from '../store.js';
import * as HH from '../household.js';
import { changed, deviceId, patchState, readState, serverUrl, writeState } from './state.js';
import { clearShadows } from './shadows.js';
import { epoch, preserveForAccount, set_epoch } from './cycle.js';
import { passkeysSupported } from './passkeys.js';
import { api } from './api.js';

/** Proof for sign-in changes (server: < 15 min). */
export const freshSession = () => Date.now() - (readState().sessionAt || 0) < 14 * 60000;

let paP = null;
export function platformAuthenticator() {
  if (!passkeysSupported()) return Promise.resolve(false);
  if (!paP) {
    const ask = Promise.resolve().then(() => PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable?.()).then(Boolean).catch(() => false);
    paP = Promise.race([ask, new Promise((r) => setTimeout(() => r(false), 2000))]);
  }
  return paP;
}

const DEVICE_PK = 'dailyTracker:devicePasskeys';
export function devicePasskeys(accountId = readState().accountId) { try { const m = JSON.parse(localStorage.getItem(DEVICE_PK) || '{}'); return Array.isArray(m[accountId]) ? m[accountId] : []; } catch { return []; } }
export function rememberDevicePasskey(accountId, id) {
  if (!accountId || !id) return;
  try { const m = JSON.parse(localStorage.getItem(DEVICE_PK) || '{}'); m[accountId] = [...new Set([...(Array.isArray(m[accountId]) ? m[accountId] : []), id])].slice(-20); localStorage.setItem(DEVICE_PK, JSON.stringify(m)); } catch { /* ignore */ }
}

export async function resetForAccount(accountId) {
  const s = readState();
  if (s.accountId && s.accountId !== accountId) {
    const pres = await preserveForAccount(s);
    await clearShadows();
    await HH.wipeLocal().catch(() => {}); // other people's data never stays when switching accounts
    const local = new Set(getProfiles().map((p) => p.id));
    const kept = { ...Object.fromEntries(Object.entries(s.kept || {}).filter(([id]) => local.has(id))), ...pres.kept };
    writeState({ dev: s.dev || deviceId(), kept, keptDeletes: { ...(s.keptDeletes || {}), ...pres.keptDeletes } });
  }
}

export function startSession(r, username, { created = false, via = null } = {}) {
  const prev = readState();
  const same = prev.accountId === r.accountId;
  patchState({
    accountId: r.accountId, username: r.username || username, displayName: typeof r.displayName === 'string' && r.displayName ? r.displayName : null, token: r.token, sessionId: r.sessionId,
    serverUrl: serverUrl(), expired: false, error: null, signingOut: false, paused: null,
    via,
    sessionAt: Date.now(),
    invited: !!r.invited, // invited: never uploads nor applies the owner's register key
    ...(same ? {} : { synced: [], cursor: 0, full: true, privPulled: null, fresh: {}, merge: {}, deletes: {}, waitReadable: {}, lastOk: null, pulled: created, known: {}, refusedDeletes: {}, cantSync: null, resumed: {}, rk: null, rkp: null, legacyRk: null, skipped: false, behind: false, hh: null, spaces: null, hhTrust: null, hhTrustOut: null, hhPrefs: null, hhPrefsOut: null, pendingDisplayName: null, keepProfileName: null, displayNameRefusal: null, hhView: null, hhUnverified: null, hhWaiting: null, hhNotices: null, hhGone: null, hhCompact: null }),
  });
  set_epoch(epoch + 1);
  changed();
  // Same account again: end the old session (the phone stays tied).
  if (same && prev.token && prev.token !== r.token) api('POST', '/api/account/logout', {}, { token: prev.token }).catch(() => {});
}

export const isInvitedAccount = () => !!readState().invited;
