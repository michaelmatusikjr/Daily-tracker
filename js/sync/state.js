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
// Top-level settings that belong to this device, not the profile (never synced).
export const DEVICE_ONLY_SETTINGS = new Set(['notifications', 'onboarded']);
// The one account-level record (not part of any profile): the reminders register key (SYNC.md).
export const ACCT_REGISTER_KEY = 'acct/registerKey';
// Households: the public keys this account's devices verified (an account-private record, js/household.js).
export const ACCT_HH_TRUST = 'acct/hh/trust';
// Household tab choices (stage 4a; account-private): who is shown, and which items are hidden from the Household tab.
export const ACCT_HH_SHOW = 'acct/hh/show';
export const ACCT_HH_HIDDEN = 'acct/hh/hidden';
// Stage 4b: the watch list (private; latest edit wins; mirrored to the server by js/watch.js).
export const ACCT_HH_WATCHES = 'acct/hh/watches';
// #169: this person's follow choices for household items: [{ t: 'f', id, on, kinds? }] (js/watch.js `followOf`); latest edit wins.
export const ACCT_HH_FOLLOW = 'acct/hh/follow';
// #171 item 10: the completions this person already answered or skipped with a thank-you: [{ k: '<item>|<date>|<doer>', at }] (js/thanks.js); latest edit wins.
export const ACCT_HH_THANKED = 'acct/hh/thanked';
// #171.3: this person's own order of the household's people (account ids; account-private, latest edit wins).
export const ACCT_HH_ORDER = 'acct/hh/order';
export const HH_PREFS = { show: ACCT_HH_SHOW, hidden: ACCT_HH_HIDDEN, watches: ACCT_HH_WATCHES, follow: ACCT_HH_FOLLOW, order: ACCT_HH_ORDER, thanked: ACCT_HH_THANKED };
export const HH_PREF_OF_KEY = Object.fromEntries(Object.entries(HH_PREFS).map(([n, k]) => [k, n]));
// One profile per account (#151): a combine in progress on one of this account's devices (account-private).
export const ACCT_COMBINE = 'acct/combine';

// ---------- persisted state (localStorage, shared by tabs) ----------
// { dev, accountId, username, token, sessionId, serverUrl, synced: [pid], cursor, full, fresh: {pid: 1},
//   deletes: {pid: t}, waitReadable: {pid: 1}, merge: {pid: 1}, offset, lastOk, error, paused: {sv}, expired,
//   locked, signingOut, pulled (a full pull completed for this account), known: {pid: name | null}
//   (profiles the account has a meta record for; null = deleted), kept: {pid: accountId} (copies kept
//   at sign-out, each with its preserved shadow in IndexedDB under "kept:<pid>"; kept across sign-outs),
//   keptDeletes: {pid: {a: accountId, t}} (profile deletes still to push when signing in to that account
//   again), refusedDeletes: {pid: 1} (profile deletes the server refused twice: still pending),
//   cantSync: {tooLarge, refused, deletes} (counts of what can't be uploaded, for Settings › Account),
//   resumed: {pid: 1} (kept copies resumed at sign-in whose first full pull hasn't been applied yet: an
//   account delete of one leaves it here as device-only instead of deleting it), rkp: [t, dev] (newest private
//   register key record known to be in the account; `rk` the same for the shared record, read only with a server
//   before 1.9.0), legacyRk: [t, dev, epoch] (a
//   shared `acct/registerKey` written before 1.37, still to be tombstoned), behind (the last pull didn't apply everything), skipped (a pulled record couldn't be read or
//   validated: photo clean-up in the account waits) }
// Until this page has applied one complete pull, assume it's behind (a reload or another tab must not
// forget a `behind` that couldn't be written because storage was full).
export let behindMem = true;
export function readState() { try { const s = JSON.parse(localStorage.getItem(STATE_KEY) || 'null'); return s && typeof s === 'object' ? s : {}; } catch { return {}; } }
export function writeState(s) { try { localStorage.setItem(STATE_KEY, JSON.stringify(s)); return true; } catch { return false; } }
/** Read-modify-write (another tab may have written in between). */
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
/** Photo sync (js/fileSync.js) tells the Account UI that its notes changed. */
export const notifySyncChange = () => changed();

// ---------- who is signed in / what syncs ----------
export function serverUrl() {
  try { return pushConfig().serverUrl; } catch { return String(PUSH_SERVER_URL || '').replace(/\/+$/, ''); }
}
/** Accounts need a server (the reminders one). Without one the app stays fully local and says nothing. */
export const accountsAvailable = () => !!serverUrl();
/** The logout call's body: the push device of this browser, so the server unties it from the account (household pushes). */
export function logoutBody() {
  try { const d = JSON.parse(localStorage.getItem('dailyTracker:push') || 'null')?.deviceId; return typeof d === 'string' && d ? { deviceId: d } : {}; } catch { return {}; }
}
export const isSignedIn = () => !!readState().token;
/** Signed in to an account on this device (also while the session expired or keys are locked). */
export const hasAccount = () => !!readState().accountId;
export const isSynced = (pid) => hasAccount() && (readState().synced || []).includes(pid);
/** Shown as "On this device only": every profile that isn't synced (also before anyone signed in). */
export const isDeviceOnly = (pid) => accountsAvailable() && !isSynced(pid);
export const syncedIds = () => (hasAccount() ? (readState().synced || []).filter((id) => getProfiles().some((p) => p.id === id)) : []);

const nameKey = (n) => String(n || '').trim().toLowerCase();
/** The synced profile (other than exceptId) whose name matches, or null. Names are unique in an account. */
export function accountNameClash(name, exceptId = null) {
  const k = nameKey(name);
  const ids = new Set(syncedIds());
  const local = getProfiles().find((p) => p.id !== exceptId && ids.has(p.id) && nameKey(p.name) === k);
  if (local) return local;
  // Account profiles that aren't on this device (e.g. couldn't be stored here).
  for (const [pid, n] of Object.entries(readState().known || {})) {
    if (pid !== exceptId && !ids.has(pid) && typeof n === 'string' && nameKey(n) === k) return { id: pid, name: n };
  }
  return null;
}
/** Device profiles can be added to the account only once the account was downloaded completely. */
export const canSyncProfiles = () => { const s = readState(); return !!s.token && !s.locked && !s.paused && !!s.pulled; };


export const newer = (t1, d1, t2, d2) => t1 > t2 || (t1 === t2 && String(d1) > String(d2));

export const set_behindMem = (v) => (behindMem = v);
