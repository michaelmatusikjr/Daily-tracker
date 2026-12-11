// The sync cycle: locking, scheduling, one cycle from keys to upload.
import { SCHEMA_VERSION, getProfiles, readProfileForSync, uid } from '../store.js';
import { reschedule } from '../notify.js';
import { scheduleSync as schedulePush } from '../push.js';
import * as C from '../syncCrypto.js';
import * as CB from '../combine.js';
import * as F from '../fileSync.js';
import * as HH from '../household.js';
import { BACKOFF, DEBOUNCE_MS, behindMem, changed, deviceId, isSignedIn, patchState, readState, set_behindMem, writeState } from './state.js';
import { SyncError, clockOffset, plainError } from './api.js';
import { isObj } from './flatten.js';
import { dropKept, dropShadow, loadKept, loadShadow, saveKept, saveShadow } from './shadows.js';
import { decryptAll, diffAll, loadShadows, moveClashingProfiles, pullAll } from './diff.js';
import { applyAcct, applyHhPrefs, applyHhTrust, reassertPassed } from './acctRecords.js';
import { movePhotos, retireMerged } from './combineMarkers.js';
import { applyIncoming } from './apply.js';
import { pushPending } from './push.js';
import { ensureKeyPair, ensureNotifyKeys, ensurePrivateKeys } from './keys.js';
import { holdForUpdate } from './signIn.js';
import { resolveRekey, restartInFlight } from './securityUpdate.js';
import { retryPendingDisplayName } from './recovery.js';

// Accounts and sync (SYNC.md; photos: js/fileSync.js). One household account holds any number of profiles; each
// synced profile is flattened into small records ("<pid>/task/<id>", …) that are encrypted on the
// device and pushed to the Worker. Latest edit wins per record ((t, dev) compared).
//
// Data safety rules this file keeps:
//  - Nothing is ever deleted because it is missing: only explicit tombstones (a record with v = null)
//    delete, and a profile disappears only through a remote "<pid>/meta" tombstone.
//  - A profile whose data can't be read (or whose data key is missing) is never diffed, so it can
//    never produce tombstones; remote changes for it wait (full re-pull once it is readable again).
//  - Remote values are validated with the store's normalizers; a record that fails is skipped.
//  - Applying remote data saves first; when the save fails nothing else (shadow, cursor) moves on.
//  - Local edits are diffed (synchronously) right before remote records are applied, so an edit is
//    never folded into the shadow without being queued for upload.

// ---------- the sync cycle ----------
export let epoch = 0;
let running = null;
let again = false;
export let debounceTimer = null, retryTimer = null, attempt = 0;
export let keysMem = null; // { accountId, encKey, macKey, check, wrappedPw }
export let progress = null; // { phase, n } while downloading/uploading
export let lastError = null; // plain words for the last failed cycle (also offline), for sign-in
export const triedRefused = new Set(); // refused records (k) / profile deletes (pid) already tried again since the app started
export class Aborted extends Error {}

export async function getKeys() {
  const s = readState();
  if (keysMem && keysMem.accountId === s.accountId) return keysMem;
  const k = await C.loadKeys();
  keysMem = k && k.accountId === s.accountId ? k : null;
  return keysMem;
}

/** Run fn while holding the cross-tab sync lock (navigator.locks, else a localStorage lease). */
export async function withLock(fn) {
  if (navigator.locks?.request) return navigator.locks.request('dailyTracker-sync', fn);
  const LEASE = 'dailyTracker:sync:lease';
  const me = uid();
  for (let i = 0; i < 120; i++) {
    let l = null;
    try { l = JSON.parse(localStorage.getItem(LEASE) || 'null'); } catch { /* ignore */ }
    if (!l || l.until < Date.now() || l.id === me) {
      try { localStorage.setItem(LEASE, JSON.stringify({ id: me, until: Date.now() + 90000 })); } catch { /* ignore */ }
      await new Promise((r) => setTimeout(r, 50));
      try { l = JSON.parse(localStorage.getItem(LEASE) || 'null'); } catch { l = null; }
      if (l?.id === me) {
        try { return await fn(); } finally { try { if (JSON.parse(localStorage.getItem(LEASE) || 'null')?.id === me) localStorage.removeItem(LEASE); } catch { /* ignore */ } }
      }
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new SyncError(0, 'Another window is syncing');
}

/** Ask for a sync soon (debounced). */
export function scheduleSync(delay = DEBOUNCE_MS) {
  if (!isSignedIn()) return;
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => { syncNow().catch(() => {}); }, delay);
}

/** Sync now (pull, then push). Resolves true when everything is up to date. */
export async function syncNow() {
  if (!isSignedIn()) return false;
  clearTimeout(debounceTimer);
  if (running) { again = true; return running; }
  running = (async () => {
    let ok = false;
    try {
      do { again = false; ok = await withLock(() => cycle()); } while (again && isSignedIn());
    } finally { running = null; }
    return ok;
  })();
  return running;
}

export function checkAlive(my, token) {
  const s = readState();
  if (my !== epoch || s.token !== token || s.signingOut) throw new Aborted();
}

// Called after each sync cycle that reached the server (the device-approval check uses it); a complete one passes
// { ok: true, startedAt }: everything edited on this device before startedAt is on the server now.
const cycleHooks = new Set();
export function onSyncCycle(fn) { cycleHooks.add(fn); return () => cycleHooks.delete(fn); }

async function cycle() {
  const my = epoch;
  const startedAt = Date.now(); // hooks: every local edit made before this was part of the cycle (js/watch.js sends done notifications only then)
  let s = readState();
  if (!s.token || s.signingOut) return false;
  const token = s.token;
  if (s.paused) {
    if (s.paused.sv <= SCHEMA_VERSION) s = patchState({ paused: null });
    else { changed(); return false; }
  }
  const keys = await getKeys();
  checkAlive(my, token);
  if (!keys) { if (!s.locked) patchState({ locked: true }); changed(); return false; }
  // A Security update is being decided right after signing in, or an empty-account restart's answer was lost: wait.
  if (holdForUpdate) return false;
  if (CB.combineGate()) return false; // #151: a combine is being written (this tab or another): nothing may sync meanwhile
  if (restartInFlight) return false; // this device's restart is being sent: nothing may push or decide it meanwhile
  if (keys.rekey) { await resolveRekey().catch(() => {}); return false; }
  const dev = deviceId();
  try {
    const result = await runCycle(my, token, keys, dev);
    checkAlive(my, token);
    // Then every other space this device has access to (household spaces, other accounts' profiles), each isolated:
    // nothing there ever fails or blocks the own account's cycle.
    try { await HH.afterOwn({ my, token, keys, dev, epoch: result.acctEpoch, own: result.own, alive: () => checkAlive(my, token) }); } catch (e) {
      if (e instanceof Aborted) return false;
      console.warn('Household sync:', e?.message || e);
    }
    attempt = 0; clearTimeout(retryTimer); lastError = null;
    patchState({ lastOk: Date.now(), error: null, offline: false, offset: clockOffset, syncPause: null });
    progress = null; changed();
    cycleHooks.forEach((fn) => { try { fn({ ok: true, startedAt }); } catch { /* ignore */ } });
    if (result.appliedOther) { schedulePush(); reschedule(); }
    retryPendingDisplayName().catch(() => {});
    // One after another (each may write the keys record); none waits for the others to start and none blocks the cycle.
    (async () => {
      try { if (!keys.pEnc) await ensurePrivateKeys(); } catch { /* retried at the next cycle */ } // the account-private record keys, once the dataKey is on hand
      try { if (!keys.notifyKey) await ensureNotifyKeys(); } catch { /* ignore */ } // stage 4b: the own keyring's notify / watch keys
      try { if (!keys.priv) await ensureKeyPair(); } catch { /* ignore */ } // households: the account key pair (no wait, no UI)
    })();
    F.scheduleFilePass(0); // photos upload / download in the background, never blocking records
    return true;
  } catch (e) {
    progress = null;
    if (e instanceof Aborted) return false;
    if (e?.paused) { changed(); return false; }
    if (e?.status === 401 || (e?.status === 410 && e.code === 'ACCOUNT_REMOVED')) { changed(); return false; }
    // Sync paused until the Security update / Choose a password is done (7 days after it was first shown): local data
    // and the outbox stay; the regular cycle tries again, and the update resumes it at once.
    if (e?.status === 403 && (e.code === 'SECURITY_UPDATE_REQUIRED' || e.code === 'PASSWORD_REQUIRED')) {
      if (readState().token === token) patchState({ syncPause: e.code, error: null, offline: false });
      changed();
      cycleHooks.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
      return false;
    }
    const offline = e?.status === 0;
    lastError = plainError(e);
    if (readState().token === token) patchState({ error: offline ? null : plainError(e), offline, offset: clockOffset });
    console.warn('Sync failed:', e?.message || e);
    changed();
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => scheduleSync(0), BACKOFF[Math.min(attempt++, BACKOFF.length - 1)]);
    return false;
  }
}

/** Profiles that sync, readable or not: { pid, meta, data|null }. */
export function syncedProfiles(s) {
  const ids = new Set(s.synced || []);
  const list = getProfiles().filter((p) => ids.has(p.id));
  return list.map((p) => ({ pid: p.id, meta: p, data: readProfileForSync(p.id) }));
}

async function runCycle(my, token, keys, dev) {
  // Copies kept at a sign-out from this same account carry on with their preserved shadows.
  await resumeKept(my, token);
  let s = readState();
  const appliedOther = { v: false };
  // Synced profiles that vanished from this device without an explicit delete are downloaded again.
  const local = new Set(getProfiles().map((p) => p.id));
  const missing = (s.synced || []).filter((id) => !local.has(id) && !(s.deletes || {})[id]);
  if (missing.length) s = patchState((x) => ({ fresh: { ...(x.fresh || {}), ...Object.fromEntries(missing.map((id) => [id, 1])) }, full: true }));
  // Recovered profiles (placeholder name/avatar) get the account's real meta: pull everything once.
  // Only readable ones: an unreadable profile is skipped by the pull, so its flag couldn't clear and
  // every cycle would pull everything again.
  if (getProfiles().some((p) => p.recovered && (s.synced || []).includes(p.id) && !(s.waitReadable || {})[p.id] && readProfileForSync(p.id))) s = patchState({ full: true });
  // A profile that was unreadable while remote changes arrived and is readable again: what's on this
  // device now is unknown (not what the shadow describes), so never diff it against the old shadow
  // (that could tombstone the account's data). Merge instead: empty shadow, full pull, remote wins
  // where both have a record, records only here are uploaded, nothing is deleted.
  // "Start fresh" on a synced profile (older versions marked it `fresh`): what's on this device now
  // (possibly new edits) is merged with the account's copy, never replaced by it.
  const freshHere = Object.keys(s.fresh || {}).filter((id) => local.has(id));
  if (freshHere.length) {
    for (const id of freshHere) await dropShadow(id);
    s = patchState((x) => ({ full: true, merge: { ...(x.merge || {}), ...Object.fromEntries(freshHere.map((id) => [id, 1])) }, fresh: Object.fromEntries(Object.entries(x.fresh || {}).filter(([id]) => !freshHere.includes(id))) }));
  }
  const nowReadable = Object.keys(s.waitReadable || {}).filter((id) => readProfileForSync(id));
  if (nowReadable.length) {
    for (const id of nowReadable) await dropShadow(id);
    s = patchState((x) => ({ full: true, merge: { ...(x.merge || {}), ...Object.fromEntries(nowReadable.map((id) => [id, 1])) }, waitReadable: Object.fromEntries(Object.entries(x.waitReadable || {}).filter(([id]) => !nowReadable.includes(id))) }));
  }

  // ---- timestamp local edits first, before any network call: an edit made offline keeps (about) its
  // edit time instead of the time the device came back online ----
  let shadows = await loadShadows(readState());
  checkAlive(my, token);
  const touched = diffAll(readState(), shadows, dev);
  for (const pid of touched) await saveShadow(pid, shadows.get(pid));
  checkAlive(my, token);
  // ---- pull (all pages), then apply; a partial pull that finds new profiles is followed by a full one ----
  let acctEpoch = 0, own = { rotateDue: false, oldRows: 0 };
  for (let round = 0; round < 3; round++) {
    s = readState();
    const full = !!s.full || !(s.cursor > 0);
    const { records, seq, epoch: e, rotateDue, oldRows } = await pullAll(my, token, full ? 0 : s.cursor);
    acctEpoch = e; own = { rotateDue, oldRows };
    checkAlive(my, token);
    const incoming = await decryptAll(my, token, keys, records, full);
    checkAlive(my, token);
    if (full) await moveClashingProfiles(my, token, incoming);
    shadows = await loadShadows(readState());
    checkAlive(my, token);
    // ---- synchronous: diff local edits, then apply remote ones (no await in between) ----
    // A full pull that passed over rows of an epoch this device doesn't hold yet (QA M3) is not complete: nothing is
    // built or replaced from it and `full` stays set (receiving the epoch pulls everything again: storeKeyringEpoch).
    const res = applyIncoming(incoming, full && !incoming.noKeys, dev, shadows, appliedOther);
    const retired = retireMerged(res, incoming, shadows, dev, appliedOther); // #151: merged-away profiles go into their target
    reassertPassed(incoming, shadows, res, dev);
    applyAcct(incoming);
    applyHhTrust(incoming);
    applyHhPrefs(incoming);
    if (incoming.combine) patchState({ combineSeen: incoming.combine });
    // Records that couldn't be read or validated: what they refer to (e.g. photos) is unknown, so
    // photo clean-up in the account waits until a full pull reads everything (SYNC.md › Phase 2).
    if (incoming.skipped) patchState({ skipped: true });
    else if (full && res.cursorOk) patchState({ skipped: false });
    // `behind`: this device may lack records the account has (something couldn't be stored here, or a
    // further full pull is still needed). Cleared only by a pull that applied everything; photo
    // clean-up in the account waits for it (gcReady).
    set_behindMem(!res.cursorOk || !!res.needFull || !!incoming.skipped); // also in memory: the write fails when storage is full
    // If even that write fails (storage full), clear lastOk instead – a smaller write that succeeds –
    // so gcReady is false in every tab.
    if (!writeState({ ...readState(), behind: behindMem }) && behindMem) writeState({ ...readState(), lastOk: null });
    for (const pid of res.dropped) await dropShadow(pid);
    for (const pid of res.dirty) await saveShadow(pid, shadows.get(pid));
    for (const pid of res.keptGone) await dropKept(pid);
    for (const [, T, photos] of retired.photos) if (photos.size) await movePhotos(photos, T);
    checkAlive(my, token);
    // The cursor only moves on when everything that arrived was stored.
    if (res.cursorOk) {
      if (full && incoming.noKeys) patchState({ full: true });
      else patchState(res.needFull ? { full: true, ...(full ? {} : { cursor: seq }) } : { cursor: seq, full: false });
    }
    // A complete download: from now on this device's own profiles may be added to the account.
    if (full && res.cursorOk && !incoming.noKeys) patchState({ pulled: true });
    // A complete full pull under the PRIVATE keys (householdReady, QA H1): decrypted with a keys object that held them, nothing
    // passed over or unreadable. `check` ties it to those keys; any cycle that started before they existed can't set it.
    if (full && res.cursorOk && !incoming.noKeys && !res.needFull && !incoming.skipped && keys.pEnc && keys.pMac && keys.check) patchState({ privPulled: keys.check });
    if (!res.needFull || !res.cursorOk || incoming.noKeys) break;
  }
  // Households (js/household.js): new keys from grants, and the own keyring's due rotation, before pushing under the
  // current epoch. Isolated: a failure here never stops the own account's sync (the push then waits as before).
  try { acctEpoch = await HH.beforeOwnPush({ my, token, keys, dev, epoch: acctEpoch, ...own, alive: () => checkAlive(my, token) }); } catch (e) {
    if (e instanceof Aborted) throw e;
    console.warn('Household keys:', e?.message || e);
  }
  await pushPending(my, token, keys, dev, shadows, acctEpoch);
  return { appliedOther: appliedOther.v, acctEpoch, own };
}

/**
 * Signing in to an account again: each copy kept at sign-out from this account resumes with the shadow
 * preserved then (so edits made while signed out are diffed normally and pending ones are uploaded;
 * latest edit wins against the account, never "account wins"). A kept marker without a preserved shadow
 * (older data) is dropped: if the account has that profile id, the copy then stays here under a new id
 * (see moveClashingProfiles), so nothing is lost. Profile deletes still pending at sign-out are restored.
 */
const pick = (o, ids) => Object.fromEntries(Object.entries(o).filter(([id]) => ids.includes(id)));
async function resumeKept(my, token) {
  const s = readState();
  const acc = s.accountId;
  const kept = s.kept || {}, kd = s.keptDeletes || {};
  // #151: merge markers kept from another account are dropped (that account keeps the profiles; combining again there is idempotent).
  if (acc && Object.values(s.retiredOut || {}).some((o) => o.a !== acc)) patchState((x) => ({ retiredOut: Object.fromEntries(Object.entries(x.retiredOut || {}).filter(([, o]) => o.a === acc)) }));
  const mine = Object.keys(kept).filter((pid) => kept[pid] === acc);
  const myDel = Object.keys(kd).filter((pid) => kd[pid] && kd[pid].a === acc);
  if (!acc || (!mine.length && !myDel.length)) return;
  const local = new Set(getProfiles().map((p) => p.id));
  const synced = new Set(s.synced || []);
  const add = [], merge = {}, wait = {}, dels = {};
  for (const pid of mine) {
    const rec = await loadKept(pid);
    if (!rec || rec.accountId !== acc || !isObj(rec.shadow) || !local.has(pid) || synced.has(pid)) continue;
    await saveShadow(pid, rec.shadow);
    add.push(pid);
    if (rec.merge) merge[pid] = 1;
    if (rec.wait) wait[pid] = 1;
  }
  for (const pid of myDel) {
    if (local.has(pid) || synced.has(pid)) continue;
    const rec = await loadKept(pid);
    if (rec && rec.accountId === acc && isObj(rec.shadow)) await saveShadow(pid, rec.shadow);
    dels[pid] = kd[pid].t;
  }
  checkAlive(my, token);
  let live = add;
  patchState((x) => {
    // A Reset / Start fresh / delete (forgetKept) may have landed during the awaits above: only resume
    // copies whose marker still exists, so an emptied copy can never tombstone the account.
    live = add.filter((pid) => (x.kept || {})[pid] === acc);
    const k = { ...(x.kept || {}) }, d = { ...(x.keptDeletes || {}) };
    for (const pid of mine) if (k[pid] === acc) delete k[pid];
    for (const pid of myDel) if (d[pid]?.a === acc) delete d[pid];
    return {
      kept: k, keptDeletes: d, full: true, privPulled: null,
      synced: [...new Set([...(x.synced || []), ...live])],
      // Until a full pull has been applied: a delete from the account doesn't delete these copies here.
      resumed: { ...(x.resumed || {}), ...Object.fromEntries(live.map((pid) => [pid, 1])) },
      merge: { ...(x.merge || {}), ...pick(merge, live) }, waitReadable: { ...(x.waitReadable || {}), ...pick(wait, live) },
      deletes: { ...dels, ...(x.deletes || {}) },
    };
  });
  for (const pid of add) if (!live.includes(pid)) await dropShadow(pid);
  for (const pid of [...mine, ...myDel]) await dropKept(pid);
}

/**
 * Before leaving an account (Keep copies sign-out, or signing in to another account while this one's
 * session ended): preserve each synced profile's shadow (with its pending outbox) and the pending
 * profile deletes, marked with this account's id. Returns { kept, keptDeletes } for the state; a
 * profile whose shadow couldn't be preserved gets no marker (it is then never merged, only copied).
 */
export async function preserveForAccount(s) {
  const kept = {}, keptDeletes = {};
  if (!s.accountId) return { kept, keptDeletes };
  const local = new Set(getProfiles().map((p) => p.id));
  const merge = s.merge || {}, fresh = s.fresh || {}, wait = s.waitReadable || {};
  for (const pid of s.synced || []) {
    if (!local.has(pid)) continue;
    try {
      const shadow = await loadShadow(pid);
      await saveKept(pid, { accountId: s.accountId, shadow, ...(merge[pid] || fresh[pid] ? { merge: 1 } : {}), ...(wait[pid] ? { wait: 1 } : {}) });
      kept[pid] = s.accountId;
    } catch { /* no marker: never merged later */ }
  }
  for (const [pid, t] of Object.entries(s.deletes || {})) {
    if (local.has(pid)) continue;
    try {
      const shadow = await loadShadow(pid).catch(() => ({}));
      await saveKept(pid, { accountId: s.accountId, shadow });
    } catch { /* the tombstone time falls back to the delete time */ }
    keptDeletes[pid] = { a: s.accountId, t };
  }
  return { kept, keptDeletes };
}

export const set_epoch = (v) => (epoch = v);
export const set_keysMem = (v) => (keysMem = v);
export const set_progress = (v) => (progress = v);
