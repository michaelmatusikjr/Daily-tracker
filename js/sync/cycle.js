// The sync cycle: locking, scheduling, one cycle from keys to upload.
import { SCHEMA_VERSION, getProfiles, readProfileForSync, uid } from '../store.js';
import { reschedule } from '../notify.js';
import { scheduleSync as schedulePush } from '../push.js';
import * as C from '../syncCrypto.js';
import * as CB from '../combine.js';
import * as HH from '../household.js';
import { BACKOFF, DEBOUNCE_MS, behindMem, changed, deviceId, isSignedIn, patchState, readState, set_behindMem, writeState } from './state.js';
import { SyncError, clockOffset, plainError } from './api.js';
import { isObj } from './flatten.js';
import { dropKept, dropShadow, loadKept, loadShadow, plainKeysOf, saveKept, saveShadow } from './shadows.js';
import { switchOwn } from './plainSwitch.js';
import { decryptAll, diffAll, loadShadows, moveClashingProfiles, pullAll } from './diff.js';
import { applyAcct, applyHhPrefs, applyHhTrust, reassertPassed } from './acctRecords.js';
import { retireMerged } from './combineMarkers.js';
import { applyIncoming } from './apply.js';
import { pushPending } from './push.js';
import { ensureKeyPair, ensureNotifyKeys, ensurePrivateKeys } from './keys.js';
import { holdForUpdate } from './signIn.js';
import { resolveRekey } from './rekey.js';
import { retryPendingDisplayName } from './recovery.js';

// Each synced profile is flattened into small records, encrypted on the device and pushed to the Worker.
// Latest edit wins per record ((t, dev) compared). Data safety rules this code keeps:
//  - Only explicit tombstones (v = null) delete; a profile goes only through a remote "<pid>/meta" tombstone.
//  - A profile that can't be read is never diffed, so it never produces tombstones; its remote changes wait.
//  - Remote values pass the store's normalizers; a record that fails is skipped.
//  - Applying remote data saves first; if the save fails, shadow and cursor don't move.
//  - Local edits are diffed synchronously right before remote records apply, so none is folded in unqueued.

// ---------- the sync cycle ----------
export let epoch = 0;
let running = null;
let again = false;
export let debounceTimer = null, retryTimer = null, attempt = 0;
export let keysMem = null;
export let progress = null;
export let lastError = null;
export const triedRefused = new Set(); // refused records / profile deletes already retried since the app started
export class Aborted extends Error {}

export async function getKeys() {
  const s = readState();
  if (keysMem && keysMem.accountId === s.accountId) return keysMem;
  // A storage error is not missing keys: it throws, so the cycle waits instead of asking for the password.
  let k;
  try { k = await C.readKeys(); } catch { await new Promise((r) => setTimeout(r, 300)); k = await C.readKeys(); }
  keysMem = k && k.accountId === s.accountId ? k : null;
  return keysMem;
}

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

export function scheduleSync(delay = DEBOUNCE_MS) {
  if (!isSignedIn()) return;
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => { syncNow().catch(() => {}); }, delay);
}

/** Resolves true when everything is up to date. */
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

// A complete cycle passes { ok: true, startedAt }: every edit made here before startedAt is on the server.
const cycleHooks = new Set();
export function onSyncCycle(fn) { cycleHooks.add(fn); return () => cycleHooks.delete(fn); }

async function cycle() {
  const my = epoch;
  const startedAt = Date.now(); // js/watch.js sends done notifications only after this
  let s = readState();
  if (!s.token || s.signingOut) return false;
  const token = s.token;
  if (s.paused) {
    if (s.paused.sv <= SCHEMA_VERSION) s = patchState({ paused: null });
    else { changed(); return false; }
  }
  let keys;
  try { keys = await getKeys(); } catch (e) {
    console.warn('Key storage:', e?.message || e);
    clearTimeout(retryTimer); retryTimer = setTimeout(() => scheduleSync(0), BACKOFF[Math.min(attempt++, BACKOFF.length - 1)]);
    return false;
  }
  checkAlive(my, token);
  if (!keys) { if (!s.locked) patchState({ locked: true }); changed(); return false; }
  if (s.locked && !s.lockWith) { s = patchState({ locked: false }); changed(); } // a lock left by an earlier storage error
  // An unswitched (kdf 1) account, or an older version's restart whose answer was lost: wait.
  if (holdForUpdate) return false;
  if (CB.combineGate()) return false; // an older version's merge stopped before its write: nothing may sync
  if (keys.rekey) { await resolveRekey().catch(() => {}); return false; }
  const dev = deviceId();
  try {
    const result = await runCycle(my, token, keys, dev);
    checkAlive(my, token);
    // Other spaces (households, other accounts' profiles), each isolated: none fails or blocks the own cycle.
    try { await HH.afterOwn({ my, token, keys, dev, epoch: result.acctEpoch, own: result.own, alive: () => checkAlive(my, token) }); } catch (e) {
      if (e instanceof Aborted) return false;
      console.warn('Household sync:', e?.message || e);
    }
    attempt = 0; clearTimeout(retryTimer); lastError = null;
    patchState({ lastOk: Date.now(), error: null, offline: false, offset: clockOffset });
    progress = null; changed();
    cycleHooks.forEach((fn) => { try { fn({ ok: true, startedAt }); } catch { /* ignore */ } });
    if (result.appliedOther) { schedulePush(); reschedule(); }
    retryPendingDisplayName().catch(() => {});
    // One after another (each may write the keys record); none blocks the cycle.
    (async () => {
      try { if (!keys.pEnc) await ensurePrivateKeys(); } catch { /* retried at the next cycle */ }
      try { if (!keys.notifyKey) await ensureNotifyKeys(); } catch { /* ignore */ }
      try { if (!keys.priv) await ensureKeyPair(); } catch { /* ignore */ }
    })();
    return true;
  } catch (e) {
    progress = null;
    if (e instanceof Aborted) return false;
    if (e?.paused) { changed(); return false; }
    if (e?.status === 401 || (e?.status === 410 && e.code === 'ACCOUNT_REMOVED')) { changed(); return false; }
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

export function syncedProfiles(s) {
  const ids = new Set(s.synced || []);
  const list = getProfiles().filter((p) => ids.has(p.id));
  return list.map((p) => ({ pid: p.id, meta: p, data: readProfileForSync(p.id) }));
}

async function runCycle(my, token, keys, dev) {
  await resumeKept(my, token);
  let s = readState();
  const appliedOther = { v: false };
  // Synced profiles that vanished here without an explicit delete are downloaded again.
  const local = new Set(getProfiles().map((p) => p.id));
  const missing = (s.synced || []).filter((id) => !local.has(id) && !(s.deletes || {})[id]);
  if (missing.length) s = patchState((x) => ({ fresh: { ...(x.fresh || {}), ...Object.fromEntries(missing.map((id) => [id, 1])) }, full: true }));
  // Recovered profiles get the account's real meta: pull everything once. Readable ones only, or the flag never clears.
  if (getProfiles().some((p) => p.recovered && (s.synced || []).includes(p.id) && !(s.waitReadable || {})[p.id] && readProfileForSync(p.id))) s = patchState({ full: true });
  // Readable again after remote changes arrived (or "Start fresh"): the shadow no longer describes this device, and a diff
  // could tombstone the account's data. Merge instead: empty shadow, full pull, remote wins on clashes, nothing deleted.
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

  // ---- timestamp local edits before any network call, so an offline edit keeps its edit time ----
  let shadows = await loadShadows(readState());
  checkAlive(my, token);
  const touched = diffAll(readState(), shadows, dev);
  for (const pid of touched) await saveShadow(pid, shadows.get(pid));
  checkAlive(my, token);
  // ---- pull (all pages), then apply; a partial pull that finds new profiles is followed by a full one ----
  let acctEpoch = 0, own = { rotateDue: false, oldRows: 0 }, plain;
  for (let round = 0; round < 3; round++) {
    s = readState();
    const full = !!s.full || !(s.cursor > 0);
    const { records, seq, epoch: e, rotateDue, oldRows, plain: pl } = await pullAll(my, token, full ? 0 : s.cursor);
    acctEpoch = e; own = { rotateDue, oldRows }; plain = pl;
    checkAlive(my, token);
    // A switched account (docs/sync/plain-switch.md): its records are read and written readable.
    const incoming = await decryptAll(my, token, plain ? plainKeysOf(keys) : keys, records, full);
    checkAlive(my, token);
    if (full) await moveClashingProfiles(my, token, incoming);
    shadows = await loadShadows(readState());
    checkAlive(my, token);
    // ---- synchronous: diff local edits, then apply remote ones (no await in between) ----
    // A full pull that skipped rows of an epoch this device lacks is not complete: nothing is built from it and `full` stays set.
    const res = applyIncoming(incoming, full && !incoming.noKeys, dev, shadows, appliedOther);
    retireMerged(res, incoming, shadows, dev, appliedOther); // merged-away profiles go into their target
    reassertPassed(incoming, shadows, res, dev);
    applyAcct(incoming);
    applyHhTrust(incoming);
    applyHhPrefs(incoming);
    if (incoming.combine) patchState({ combineSeen: incoming.combine });
    if (incoming.skipped) patchState({ skipped: true });
    else if (full && res.cursorOk) patchState({ skipped: false });
    // `behind`: this device may lack account records. Cleared only by a pull that applied everything.
    set_behindMem(!res.cursorOk || !!res.needFull || !!incoming.skipped); // also in memory: the write fails when storage is full
    if (!writeState({ ...readState(), behind: behindMem }) && behindMem) writeState({ ...readState(), lastOk: null });
    for (const pid of res.dropped) await dropShadow(pid);
    for (const pid of res.dirty) await saveShadow(pid, shadows.get(pid));
    for (const pid of res.keptGone) await dropKept(pid);
    checkAlive(my, token);
    // The cursor only moves on when everything that arrived was stored.
    if (res.cursorOk) {
      if (full && incoming.noKeys) patchState({ full: true });
      else patchState(res.needFull ? { full: true, ...(full ? {} : { cursor: seq }) } : { cursor: seq, full: false });
    }
    if (full && res.cursorOk && !incoming.noKeys) patchState({ pulled: true });
    // A complete full pull with keys that held the private keys, nothing skipped or unreadable. `check` ties it to
    // those keys, so a cycle that started before they existed can't set it.
    if (full && res.cursorOk && !incoming.noKeys && !res.needFull && !incoming.skipped && keys.pEnc && keys.pMac && keys.check) patchState({ privPulled: keys.check });
    if (!res.needFull || !res.cursorOk || incoming.noKeys) break;
  }
  // Household keys from grants and the own keyring's due rotation, before pushing under the current epoch.
  // Isolated: a failure never stops the own account's sync.
  try { acctEpoch = await HH.beforeOwnPush({ my, token, keys, dev, epoch: acctEpoch, ...own, alive: () => checkAlive(my, token) }); } catch (e) {
    if (e instanceof Aborted) throw e;
    console.warn('Household keys:', e?.message || e);
  }
  await pushPending(my, token, plain ? plainKeysOf(keys) : keys, dev, shadows, acctEpoch);
  // Not switched yet on a server that can: this device rewrites the account readable once it holds every key it needs.
  if (plain === false) await switchOwn(my, token, keys).catch((e) => { if (e instanceof Aborted) throw e; console.warn('Encryption switch:', e?.message || e); });
  return { appliedOther: appliedOther.v, acctEpoch, own, plain };
}

/**
 * Signing in again: each copy kept from this account resumes with its preserved shadow, so latest edit wins
 * (never "account wins"). A marker without a shadow is dropped; a clashing id then gets a new id, so nothing is lost.
 */
const pick = (o, ids) => Object.fromEntries(Object.entries(o).filter(([id]) => ids.includes(id)));
async function resumeKept(my, token) {
  const s = readState();
  const acc = s.accountId;
  const kept = s.kept || {}, kd = s.keptDeletes || {};
  // Merge markers kept from another account are dropped (combining again there is idempotent).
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
    // A reset or delete may have landed during the awaits: resume only copies whose marker still exists,
    // so an emptied copy can never tombstone the account.
    live = add.filter((pid) => (x.kept || {})[pid] === acc);
    const k = { ...(x.kept || {}) }, d = { ...(x.keptDeletes || {}) };
    for (const pid of mine) if (k[pid] === acc) delete k[pid];
    for (const pid of myDel) if (d[pid]?.a === acc) delete d[pid];
    return {
      kept: k, keptDeletes: d, full: true, privPulled: null,
      synced: [...new Set([...(x.synced || []), ...live])],
      // Until a full pull applies, an account delete doesn't delete these copies here.
      resumed: { ...(x.resumed || {}), ...Object.fromEntries(live.map((pid) => [pid, 1])) },
      merge: { ...(x.merge || {}), ...pick(merge, live) }, waitReadable: { ...(x.waitReadable || {}), ...pick(wait, live) },
      deletes: { ...dels, ...(x.deletes || {}) },
    };
  });
  for (const pid of add) if (!live.includes(pid)) await dropShadow(pid);
  for (const pid of [...mine, ...myDel]) await dropKept(pid);
}

/**
 * Before leaving an account: preserve each synced profile's shadow (with its outbox) and pending profile deletes,
 * marked with this account's id. A profile whose shadow couldn't be kept gets no marker (copied, never merged).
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
    } catch { }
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
