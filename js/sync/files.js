// Helpers for photo sync (js/fileSync.js) and households (js/household.js).
import { getProfiles, hashOf, readProfileState } from '../store.js';
import * as C from '../syncCrypto.js';
import { behindMem, changed, deviceId, newer, patchState, readState } from './state.js';
import { SyncError, api, authed, serverNow } from './api.js';
import { applyRecords, emptyBase } from './flatten.js';
import { epochKeysOf, loadShadow } from './shadows.js';
import { Aborted, epoch, getKeys, syncedProfiles, withLock } from './cycle.js';
import { nextT } from './diff.js';
import { ownerWritable } from './acctRecords.js';
import { householdRemindApi, householdThanksApi, householdWatchApi } from './keys.js';
import { keyOnHand } from './approveWrap.js';
import { authKeyOf } from './passkeys.js';
import { verifiedDataKey } from './google.js';
import { unsyncedReport } from './accountMgmt.js';

// ---------- for photo sync (js/fileSync.js) ----------
/**
 * { accountId, token, keys, epoch } or null. `check`: for the read-only "every photo uploaded?" check, which
 * signOut({ remove }) repeats while already signing out.
 */
export async function fileContext({ check = false } = {}) {
  const s = readState();
  if (!s.token || s.locked || s.paused || (s.signingOut && !check) || !s.accountId) return null;
  const my = epoch, token = s.token;
  const keys = await getKeys();
  if (!keys || my !== epoch || readState().token !== token) return null;
  // The own keyring's current epoch and the keys of every epoch held here, newest first (epoch 0 = own keys).
  const cur = s.hh?.maxSeen?.[s.accountId] || 0;
  const epochs = [];
  if (cur > 0) {
    const kr = await C.loadKeyring(s.accountId).catch(() => null);
    for (const e of Object.keys(kr?.epochs || {}).map(Number).filter((e) => e > 0 && e <= cur).sort((a, b) => b - a)) epochs.push({ e, keys: kr.epochs[e] });
  }
  epochs.push({ e: 0, keys });
  return { accountId: s.accountId, token, keys, epoch: my, check, cur, epochs };
}
/** No sign-out, account switch or expiry since. A check context survives "signing out". */
export function fileAlive(fc) {
  const s = readState();
  return !!fc && fc.epoch === epoch && s.token === fc.token && s.accountId === fc.accountId && (!s.signingOut || !!fc.check);
}
export function fileCall(fc, method, path, body, opts = {}) {
  if (!fileAlive(fc)) return Promise.reject(new SyncError(401, 'Not signed in'));
  return authed(method, path, body, { timeout: 90000, ...opts });
}
/** [{ pid, taskId, id, uploaded }] per (pid, id); `uploaded`: the task's record is in the account as it is now. */
export async function photoRefs() {
  const s = readState();
  const out = [];
  for (const prof of syncedProfiles(s)) {
    if (!prof.data) continue;
    let sh = {};
    try { sh = await loadShadow(prof.pid); } catch { sh = {}; }
    const seen = new Set();
    for (const t of prof.data.tasks || []) {
      if (!t.attachments?.length) continue;
      const e = sh[`${prof.pid}/task/${t.id}`];
      const uploaded = !!e && e[3] === 0 && e[0] === hashOf(t);
      for (const a of t.attachments) {
        if (seen.has(a.id)) { if (uploaded) out.find((r) => r.pid === prof.pid && r.id === a.id).uploaded = true; continue; }
        seen.add(a.id);
        out.push({ pid: prof.pid, taskId: t.id, id: a.id, uploaded, rec: e ? String(e[0]) : '' });
      }
    }
  }
  return out;
}
/**
 * May an unreferenced photo file in the account be deleted? Only when this device knows every account record and has
 * nothing of its own to upload: signed in and unlocked, a full pull with nothing skipped, the last cycle just succeeded,
 * nothing pending, set aside, resumed or kept, and every profile here and in the account present, synced and readable.
 */
export async function gcReady() {
  const s = readState();
  if (!s.token || s.locked || s.paused || s.signingOut || s.expired || !s.pulled || s.full || s.skipped || s.behind || behindMem || s.error || s.offline) return false;
  if (!s.lastOk || Date.now() - s.lastOk > 5 * 60000) return false;
  const any = (o) => Object.keys(o || {}).length > 0;
  if (any(s.deletes) || any(s.merge) || any(s.fresh) || any(s.waitReadable) || any(s.resumed) || any(s.retiredOut) || any(s.metaRepair)) return false;
  if (Object.values(s.kept || {}).includes(s.accountId) || Object.values(s.keptDeletes || {}).some((x) => x?.a === s.accountId)) return false;
  const local = getProfiles();
  if (local.some((p) => !readProfileState(p.id))) return false;
  const synced = new Set(s.synced || []);
  const localIds = new Set(local.map((p) => p.id));
  for (const [pid, name] of Object.entries(s.known || {})) if (name !== null && (!synced.has(pid) || !localIds.has(pid))) return false;
  for (const pid of synced) if (!localIds.has(pid)) return false;
  const r = await unsyncedReport();
  return !r.pending && !r.deletes && !r.tooLarge && !r.refused && !r.refusedDeletes && !r.unreadable.length;
}

// ---------- for households (js/household.js) ----------
export const hhInternals = {
  api, authed, householdWatchApi, householdRemindApi, householdThanksApi, getKeys, keyOnHand, verifiedDataKey, deviceId, readState, patchState, changed, withLock,
  editTime: (prevT) => nextT([null, prevT || 0]), serverNow: () => Math.round(serverNow()), epochKeysOf, newer,
  applyRecords, emptyBase, ownerWritable, aborted: (e) => e instanceof Aborted, authKeyOf,
};

export function clearCombineNotes() { if ((readState().combineNotes || []).length) patchState({ combineNotes: [] }); }
