// Sync constants, the persisted sync state (localStorage) and who is signed in.
import { PUSH_SERVER_URL } from '../pushConfig.js';
import { getProfiles } from '../store.js';
import { pushConfig } from '../push.js';
import * as C from '../syncCrypto.js';

export const STATE_KEY = 'dailyTracker:sync';
export const DEBOUNCE_MS = 1500;
export const EVERY_MS = 60000;
export const BACKOFF = [5000, 30000, 120000, 600000];
export const PUSH_MAX = 500;
export const PUSH_BYTES = 3.5 * 1024 * 1024;
export const BLOB_MAX = 262144;
export const FETCH_TIMEOUT = 30000;
// Device settings, never synced.
export const DEVICE_ONLY_SETTINGS = new Set(['notifications', 'onboarded']);
// The one account-level record: the reminders register key.
export const ACCT_REGISTER_KEY = 'acct/registerKey';
// Household public keys this account's devices verified (account-private).
export const ACCT_HH_TRUST = 'acct/hh/trust';
// Account-private household records; latest edit wins for each.
export const ACCT_HH_SHOW = 'acct/hh/show';
export const ACCT_HH_HIDDEN = 'acct/hh/hidden';
export const ACCT_HH_WATCHES = 'acct/hh/watches';
export const ACCT_HH_FOLLOW = 'acct/hh/follow';
export const ACCT_HH_THANKED = 'acct/hh/thanked';
export const ACCT_HH_ORDER = 'acct/hh/order';
export const HH_PREFS = { show: ACCT_HH_SHOW, hidden: ACCT_HH_HIDDEN, watches: ACCT_HH_WATCHES, follow: ACCT_HH_FOLLOW, order: ACCT_HH_ORDER, thanked: ACCT_HH_THANKED };
export const HH_PREF_OF_KEY = Object.fromEntries(Object.entries(HH_PREFS).map(([n, k]) => [k, n]));
// A profile combine in progress on one of this account's devices (account-private).
export const ACCT_COMBINE = 'acct/combine';

// ---------- persisted state (localStorage, shared by tabs; fields: docs/sync/client-state.md) ----------
// Assume behind until this page applies one complete pull: a full storage may have lost a `behind` write.
export let behindMem = true;
export function readState() { try { const s = JSON.parse(localStorage.getItem(STATE_KEY) || 'null'); return s && typeof s === 'object' ? s : {}; } catch { return {}; } }
export function writeState(s) { try { localStorage.setItem(STATE_KEY, JSON.stringify(s)); return true; } catch { return false; } }
/** Read-modify-write: another tab may have written in between. */
export function patchState(patch) { const s = { ...readState(), ...(typeof patch === 'function' ? patch(readState()) : patch) }; writeState(s); return s; }
export const syncState = readState;

export function deviceId() {
  let s = readState();
  if (!/^[A-Za-z0-9_-]{22}$/.test(s.dev || '')) s = patchState({ dev: C.b64u(C.randomBytes(16)) });
  return s.dev;
}

const listeners = new Set();
export function onSyncChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export const changed = () => listeners.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
export const notifySyncChange = () => changed();

// ---------- who is signed in / what syncs ----------
export function serverUrl() {
  try { return pushConfig().serverUrl; } catch { return String(PUSH_SERVER_URL || '').replace(/\/+$/, ''); }
}
/** Accounts need a server (the reminders one). Without one the app stays fully local and says nothing. */
export const accountsAvailable = () => !!serverUrl();
/** The push device goes with logout so the server unties it from the account. */
export function logoutBody() {
  try { const d = JSON.parse(localStorage.getItem('dailyTracker:push') || 'null')?.deviceId; return typeof d === 'string' && d ? { deviceId: d } : {}; } catch { return {}; }
}
export const isSignedIn = () => !!readState().token;
/** Also true while the session expired or keys are locked. */
export const hasAccount = () => !!readState().accountId;
export const isSynced = (pid) => hasAccount() && (readState().synced || []).includes(pid);
export const isDeviceOnly = (pid) => accountsAvailable() && !isSynced(pid);
export const syncedIds = () => (hasAccount() ? (readState().synced || []).filter((id) => getProfiles().some((p) => p.id === id)) : []);

const nameKey = (n) => String(n || '').trim().toLowerCase();
/** Names are unique in an account. */
export function accountNameClash(name, exceptId = null) {
  const k = nameKey(name);
  const ids = new Set(syncedIds());
  const local = getProfiles().find((p) => p.id !== exceptId && ids.has(p.id) && nameKey(p.name) === k);
  if (local) return local;
  // Account profiles that couldn't be stored here count too.
  for (const [pid, n] of Object.entries(readState().known || {})) {
    if (pid !== exceptId && !ids.has(pid) && typeof n === 'string' && nameKey(n) === k) return { id: pid, name: n };
  }
  return null;
}
/** Device profiles can be added to the account only once the account was downloaded completely. */
export const canSyncProfiles = () => { const s = readState(); return !!s.token && !s.locked && !s.paused && !!s.pulled; };


export const newer = (t1, d1, t2, d2) => t1 > t2 || (t1 === t2 && String(d1) > String(d2));

export const set_behindMem = (v) => (behindMem = v);
