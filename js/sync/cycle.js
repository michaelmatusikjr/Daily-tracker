// The sync cycle: locking, scheduling, one cycle from pull to upload.
import { SCHEMA_VERSION, getProfiles, readProfileForSync, uid } from '../store.js';
import { reschedule } from '../notify.js';
import { scheduleSync as schedulePush } from '../push.js';
import * as CB from '../combine.js';
import * as HH from '../household.js';
import { BACKOFF, DEBOUNCE_MS, behindMem, changed, deviceId, isSignedIn, patchState, readState, set_behindMem, writeState } from './state.js';
import { SyncError, clockOffset, plainError } from './api.js';
import { isObj } from './flatten.js';
import { dropKept, dropShadow, loadKept, loadShadow, plainKeysFor, saveKept, saveShadow } from './shadows.js';
import { decryptAll, diffAll, loadShadows, moveClashingProfiles, pullAll } from './diff.js';
import { applyAcct, applyHhPrefs, reassertPassed } from './acctRecords.js';
import { retireMerged } from './combineMarkers.js';
import { applyIncoming } from './apply.js';
import { pushPending } from './push.js';
import { retryPendingDisplayName } from './accountEdit.js';

// Each synced profile is flattened into small records and pushed to the Worker (readable records, docs/sync/records.md).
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
export let progress = null;
export let lastError = null;
export const triedRefused = new Set(); // refused records / profile deletes already retried since the app started
export class Aborted extends Error {}

/** The record "keys" of the signed-in account: since 3.0 always the readable format, nothing stored on the device. */
export async function getKeys() {
  const s = readState();
  return s.accountId ? plainKeysFor(s.accountId) : null;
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
      // Asked for again before the cycle starts: this one covers it.
      do { ok = await withLock(() => { again = false; return cycle(); }); } while (again && isSignedIn());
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
  const keys = await getKeys();
  if (!keys) return false;
  if (CB.combineGate()) return false; // an older version's merge stopped before its write: nothing may sync
  const dev = deviceId();
  try {
    const result = await runCycle(my, token, keys, dev);
    checkAlive(my, token);
    // Other spaces (households, other accounts' profiles), each isolated: none fails or blocks the own cycle.
    try { await HH.afterOwn({ my, token, keys, dev, own: result.own, ahead: result.ahead, alive: () => checkAlive(my, token) }); } catch (e) {
      if (e instanceof Aborted) return false;
      console.warn('Household sync:', e?.message || e);
    }
    attempt = 0; clearTimeout(retryTimer); lastError = null;
    patchState({ lastOk: Date.now(), error: null, offline: false, offset: clockOffset });
    progress = null; changed();
    cycleHooks.forEach((fn) => { try { fn({ ok: true, startedAt }); } catch { /* ignore */ } });
    if (result.appliedOther) { schedulePush(); reschedule(); }
    retryPendingDisplayName().catch(() => {});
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
  const ahead = HH.askAhead(); // asked now, merged only in afterOwn
  let own = null;
  for (let round = 0; round < 3; round++) {
    s = readState();
    const full = !!s.full || !(s.cursor > 0);
    const since = full ? 0 : s.cursor;
    const { records, seq } = await pullAll(my, token, since);
    own = { since, records, seq, at: Date.now() };
    checkAlive(my, token);
    const incoming = await decryptAll(my, token, keys, records, full);
    checkAlive(my, token);
    if (full) await moveClashingProfiles(my, token, incoming);
    shadows = await loadShadows(readState());
    checkAlive(my, token);
    // ---- synchronous: diff local edits, then apply remote ones (no await in between) ----
    const res = applyIncoming(incoming, full, dev, shadows, appliedOther);
    retireMerged(res, incoming, shadows, dev, appliedOther); // merged-away profiles go into their target
    reassertPassed(incoming, shadows, res, dev);
    applyAcct(incoming);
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
      patchState(res.needFull ? { full: true, ...(full ? {} : { cursor: seq }) } : { cursor: seq, full: false });
    }
    if (full && res.cursorOk) patchState({ pulled: true });
    // A complete full pull, nothing skipped or unreadable, private records included.
    if (full && res.cursorOk && !res.needFull && !incoming.skipped) patchState({ privPulled: keys.check });
    if (!res.needFull || !res.cursorOk) break;
  }
  await pushPending(my, token, keys, dev, shadows);
  return { appliedOther: appliedOther.v, own, ahead };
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
export const set_progress = (v) => (progress = v);
