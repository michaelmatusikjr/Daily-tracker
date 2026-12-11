// Sync status for the UI, state changes from the UI, signing in and out.
import { ensureStored, getProfiles } from '../store.js';
import { canSyncProfiles, changed, isSynced, patchState, readState } from './state.js';
import { serverNow } from './api.js';
import { dropKept, dropShadow } from './shadows.js';
import { progress, scheduleSync } from './cycle.js';
import { reIdWithPhotos } from './diff.js';
import { signinCtx } from './signIn.js';
import { combineGate } from '../combine.js';

// ---------- state changes from the UI ----------
/**
 * Only after a complete download (the account's profiles are known). An id the account has is merged
 * (account wins, records only here upload); an id the account deleted gets a new id first. Returns false when refused.
 */
export async function syncProfiles(ids) {
  let s = readState();
  if (!s.accountId || !canSyncProfiles()) return false;
  const add = [], merged = [];
  for (const id0 of ids) {
    let id = id0;
    if (!getProfiles().some((p) => p.id === id) || (readState().synced || []).includes(id)) continue;
    const known = s.known || {};
    if (Object.prototype.hasOwnProperty.call(known, id)) {
      if (known[id] === null) { id = await reIdWithPhotos(id); if (!id) continue; }
      else { merged.push(id); continue; }
    }
    add.push(id);
  }
  add.forEach(ensureStored);
  for (const id of [...add, ...merged]) { await dropShadow(id); await dropKept(id); }
  const now = [...add, ...merged];
  s = patchState((x) => ({
    // A marker and shadow kept from another account no longer apply.
    kept: Object.fromEntries(Object.entries(x.kept || {}).filter(([id]) => !now.includes(id))),
    synced: [...new Set([...(x.synced || []), ...add, ...merged])],
    ...(merged.length ? { full: true, merge: { ...(x.merge || {}), ...Object.fromEntries(merged.map((id) => [id, 1])) } } : {}),
  }));
  changed();
  scheduleSync(0);
  return true;
}

/**
 * Data replaced wholesale (import, reset, start fresh, delete): a copy kept from an account no longer matches
 * its preserved shadow, so it never resumes; it stays here under a new id and nothing in the account is reverted.
 */
export async function forgetKept(ids) {
  const s = readState();
  const hit = ids.filter((id) => (s.kept || {})[id]);
  if (!hit.length) return;
  patchState((x) => ({ kept: Object.fromEntries(Object.entries(x.kept || {}).filter(([id]) => !hit.includes(id))) }));
  for (const id of hit) await dropKept(id);
}

export function profileDeleted(pid) {
  const s = readState();
  if (!(s.synced || []).includes(pid)) return;
  // The shadow stays until the tombstone is uploaded (its meta time makes the tombstone newer).
  patchState((x) => ({ synced: (x.synced || []).filter((id) => id !== pid), deletes: { ...(x.deletes || {}), [pid]: Math.round(serverNow()) }, fresh: Object.fromEntries(Object.entries(x.fresh || {}).filter(([k]) => k !== pid)), merge: Object.fromEntries(Object.entries(x.merge || {}).filter(([k]) => k !== pid)) }));
  changed();
  scheduleSync(0);
}

/** After "Start fresh" on unreadable data: merge the account's copy (account wins) instead of uploading the empty data. */
export function profileReset(pid) {
  if (!isSynced(pid)) return false;
  patchState((x) => ({ merge: { ...(x.merge || {}), [pid]: 1 }, full: true, waitReadable: Object.fromEntries(Object.entries(x.waitReadable || {}).filter(([k]) => k !== pid)) }));
  dropShadow(pid);
  scheduleSync(0);
  return true;
}

// ---------- status ----------
export function syncProgress() { return progress; }

export function syncStatus() {
  const s = readState();
  if (!s.accountId) return null;
  if (s.paused) return { kind: 'update', text: 'Update the app to keep syncing. Another device uses a newer version.' };
  if (s.expired || !s.token) return { kind: 'expired', text: 'You were signed out of your account. Sign in again to keep syncing – everything is still on this device.' };
  if (s.locked) return { kind: 'locked', text: 'Enter your password or recovery key to finish signing in on this device.' };
  if (combineGate()) return { kind: 'paused', text: 'Syncing is paused on this device: a profile merge from an older version didn’t finish. Everything stays on this device. To keep a copy, use Export JSON in Settings › Your data; then Erase this device there and sign in again to sync.' };
  if (s.syncPause) return { kind: 'paused', text: 'Uploading is paused: this account needs a security update from an older version of the app. Everything stays on this device.' };
  if (progress?.phase === 'down') return { kind: 'busy', text: `Downloading… ${progress.n.toLocaleString()} item${progress.n === 1 ? '' : 's'}` };
  if (progress?.phase === 'up') return { kind: 'busy', text: `Uploading… ${progress.n.toLocaleString()} of ${progress.of.toLocaleString()}` };
  if (navigator.onLine === false || s.offline) return { kind: 'offline', text: 'Offline – changes will sync' };
  if (s.error) return { kind: 'error', text: `Couldn’t sync: ${s.error}. Retrying automatically.` };
  if (!s.lastOk) return { kind: 'busy', text: 'Syncing…' };
  return { kind: 'ok', text: syncedAgo(s.lastOk) };
}
/** Only when sync is not working; else null. */
export function syncTrouble() {
  const st = syncStatus();
  if (st && !['ok', 'busy'].includes(st.kind)) return st;
  if (!st) return null;
  const s = readState();
  // A stall without an error: online but nothing reached the server for a day.
  if (st.kind === 'ok' && s.lastOk && Date.now() - s.lastOk > 24 * 3600000) return { kind: 'error', text: `Hasn’t synced since ${syncedAgo(s.lastOk).replace(/^Synced /, '')}. Retrying automatically.` };
  const c = s.cantSync || {};
  if (c.tooLarge || c.refused || c.deletes) return { kind: 'cant', text: 'Some changes can’t sync. See Settings › Account.' };
  return null;
}
function syncedAgo(at) {
  const d = Date.now() - at;
  if (d < 90000) return 'Synced just now';
  if (d < 3600000) return `Synced ${Math.round(d / 60000)} min ago`;
  const dt = new Date(at);
  const today = new Date().toDateString() === dt.toDateString();
  const time = dt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return today ? `Synced at ${time}` : `Synced ${dt.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
}

// ---------- signing in / out ----------
export let flowKey = null, flowTimer = null; // only for the minutes right after signing in
export function holdKey(dk) {
  flowKey = dk;
  clearTimeout(flowTimer);
  flowTimer = setTimeout(() => { flowKey?.fill(0); flowKey = null; if (signinCtx) signinCtx.password = null; }, 15 * 60000);
}
export const hasFlowKey = () => !!flowKey;

export const set_flowKey = (v) => (flowKey = v);
