// Applying a pull: local edits first, then newer remote records; building profiles from the account.
import { addRemoteProfile, applyRemoteProfile, getActiveProfile, getProfiles, hashOf, reIdProfile, readProfileForSync, removeProfileLocal, uid, updateProfileRemote } from '../store.js';
import { newer, patchState, readState } from './state.js';
import { applyRecords, emptyBase, flatten } from './flatten.js';
import { diffProfile, nextT } from './diff.js';
import { mergeCounts } from './merge.js';
import { healed } from './heal.js';
import { learnMarkers } from './combineMarkers.js';

/**
 * Diff local edits into the shadows, then apply newer remote records.
 * Returns { needFull, cursorOk, dirty: Set pid, dropped: Set pid }.
 */
export function applyIncoming(incoming, full, dev, shadows, appliedOther) {
  const s = readState();
  const synced = new Set(s.synced || []);
  const fresh = { ...(s.fresh || {}) };
  const waitReadable = { ...(s.waitReadable || {}) };
  const merge = { ...(s.merge || {}) };
  const kept = { ...(s.kept || {}) };
  const resumed = { ...(s.resumed || {}) };
  const known = full ? {} : { ...(s.known || {}) };
  for (const r of incoming.values()) if (r.p.kind === 'meta') known[r.p.pid] = r.v && !r.v.merged ? r.v.name : null;
  for (const P of Object.keys(s.retiredOut || {})) known[P] = null;
  const dirty = new Set(), dropped = new Set(), keptGone = new Set();
  let needFull = false, cursorOk = true;
  // A merged-away profile is never built, renamed or downloaded (retireMerged moves its records); a pending delete
  // of a merge target or merged source is dropped.
  const mk = learnMarkers(incoming, s);
  const retiring = (pid) => mk.live.has(pid);
  const deletes = { ...(s.deletes || {}) };
  for (const pid of Object.keys(deletes)) {
    const target = [...mk.live.values()].some((x) => x.m.into === pid);
    if (target || retiring(pid)) {
      delete deletes[pid];
      if (target) { needFull = true; mk.notes.push({ kept: pid, name: (s.known || {})[pid] || known[pid] || '' }); }
    }
  }
  const byPid = new Map();
  for (const [k, r] of incoming) {
    const e = { ...r, k };
    if (!byPid.has(r.p.pid)) byPid.set(r.p.pid, []);
    byPid.get(r.p.pid).push(e);
  }
  const localIds = () => new Set(getProfiles().map((p) => p.id));
  const forget = (pid) => { synced.delete(pid); delete fresh[pid]; delete waitReadable[pid]; shadows.delete(pid); dropped.add(pid); dirty.delete(pid); };

  /** Applied keys take the remote (t, dev); normalization drift is never pushed. */
  const settle = (sh, post, applied) => {
    for (const [k, v] of post) {
      const h = hashOf(v), a = applied.get(k), e = sh[k];
      // A pre-schema-12 bible record expanded here: send the expanded form once (as sv 12) so every device converges.
      if (a && a.p.kind === 'btick' && Number.isInteger(a.sv) && a.sv < 12) sh[k] = [h, nextT([null, a.t]), dev, 1];
      else if (a && a.base !== undefined) sh[k] = [h, a.t, a.dev, 1, a.base];
      else if (a && healed(a, v)) sh[k] = [h, nextT([null, a.t]), dev, 1];
      else if (a) sh[k] = [h, a.t, a.dev, 0];
      else if (!e) sh[k] = [h, 0, '', 0];
      else if (e[0] !== h) sh[k] = [h, ...e.slice(1)];
    }
    for (const [k, a] of applied) if (a.base !== undefined && !post.has(k)) sh[k] = [null, a.t, a.dev, 1, a.base];
    for (const k of Object.keys(sh)) if (!post.has(k) && applied.get(k)?.base === undefined && (applied.has(k) || sh[k][0] !== null)) delete sh[k];
  };
  const dataOf = (recs) => recs.filter((r) => r.p.kind !== 'meta');

  /** Only on a full pull, so nothing is missing. */
  const build = (pid, recs, meta) => {
    const data = applyRecords(emptyBase(), dataOf(recs));
    const exists = localIds().has(pid);
    const ok = exists ? applyRemoteProfile(pid, data) && (!meta || updateProfileRemote(pid, meta.v)) : addRemoteProfile({ id: pid, name: meta.v.name, avatar: meta.v.avatar, data });
    if (!ok) { cursorOk = false; return false; }
    synced.add(pid); delete fresh[pid];
    if (kept[pid]) { delete kept[pid]; keptGone.add(pid); }
    const sh = {};
    const applied = new Map(recs.map((r) => [r.k, r]));
    const prof = getProfiles().find((p) => p.id === pid);
    settle(sh, flatten(pid, prof, data), applied);
    shadows.set(pid, sh); dirty.add(pid);
    appliedOther.v = true;
    return true;
  };

  // 1. Profiles to rebuild from the account (missing here, or their data was reset).
  for (const pid of Object.keys(fresh)) {
    if (!synced.has(pid)) { delete fresh[pid]; continue; }
    if (!full) { needFull = true; continue; }
    const recs = byPid.get(pid) || [];
    const meta = recs.find((r) => r.p.kind === 'meta');
    if (retiring(pid)) { delete fresh[pid]; if (!localIds().has(pid)) forget(pid); continue; }
    if (meta && meta.v === null) {
      const unreadable = localIds().has(pid) && !readProfileForSync(pid);
      if (localIds().has(pid) && !removeProfileLocal(pid, { keepBackups: unreadable })) { cursorOk = false; continue; }
      forget(pid); appliedOther.v = true; continue;
    }
    if (!meta && !localIds().has(pid)) { forget(pid); continue; }
    if (localIds().has(pid)) { merge[pid] = 1; delete fresh[pid]; dropped.add(pid); shadows.set(pid, {}); continue; }
    build(pid, recs, meta);
  }

  // 2. Account profiles this device doesn't sync yet: download them.
  for (const [pid, recs] of byPid) {
    if (synced.has(pid) || deletes[pid] || retiring(pid) || mk.ownPending.has(pid)) continue;
    const meta = recs.find((r) => r.p.kind === 'meta');
    if (!meta || meta.v === null || meta.v.merged) continue;
    if (!full) { needFull = true; continue; }
    if (localIds().has(pid)) {
      // A device-only profile with the same id stays here under a new id. Kept copies are never merged account-wins.
      const nid = 'p' + uid();
      if (!reIdProfile(pid, nid)) { cursorOk = false; continue; }
      delete kept[pid]; keptGone.add(pid);
    }
    build(pid, recs, meta);
  }

  // 3. Synced profiles: local edits first, then newer remote records.
  for (const pid of [...synced]) {
    if (fresh[pid] || dirty.has(pid)) continue;
    if (!localIds().has(pid)) continue;
    const recs = byPid.get(pid) || [];
    if (retiring(pid)) continue;
    const sh = shadows.get(pid) || {};
    shadows.set(pid, sh);
    const metaRec = recs.find((r) => r.p.kind === 'meta');
    if (metaRec && metaRec.v === null && (!sh[metaRec.k] || newer(metaRec.t, metaRec.dev, sh[metaRec.k][1], sh[metaRec.k][2]))) {
      if (resumed[pid]) {
        // A kept copy deleted from the account while signed out may hold newer edits: it stays here as device-only
        // (with photos) and stops syncing; synced again later it gets a new id.
        forget(pid);
        continue;
      }
      // Deleted in the account: delete it here too, with its photos. Unreadable data keeps its raw backup.
      const unreadable = !readProfileForSync(pid);
      if (!removeProfileLocal(pid, { keepBackups: unreadable })) { cursorOk = false; continue; }
      forget(pid);
      appliedOther.v = true;
      continue;
    }
    const data = readProfileForSync(pid);
    if (!data) { if (recs.length) waitReadable[pid] = 1; continue; } // unreadable: never diffed, never applied
    const prof = getProfiles().find((p) => p.id === pid);
    if (merge[pid]) {
      // Readable again: apply everything the account has, then upload what's only here.
      if (!full) { needFull = true; continue; }
      const dataRecs = dataOf(recs);
      const next = dataRecs.length ? applyRecords(data, dataRecs) : data;
      if (dataRecs.length && !applyRemoteProfile(pid, next)) { cursorOk = false; continue; }
      const metaR = recs.find((r) => r.p.kind === 'meta' && r.v);
      if (metaR) updateProfileRemote(pid, metaR.v);
      const post = flatten(pid, getProfiles().find((p) => p.id === pid), next);
      for (const r of recs) if (post.has(r.k)) sh[r.k] = [hashOf(post.get(r.k)), r.t, r.dev, 0];
      diffProfile(pid, getProfiles().find((p) => p.id === pid), next, sh, dev);
      delete merge[pid];
      dirty.add(pid);
      if (pid !== getActiveProfile()?.id) appliedOther.v = true;
      continue;
    }
    // Edits made while the pull was in flight are recorded before anything remote applies.
    const changedHere = diffProfile(pid, prof, data, sh, dev);
    // A recovered profile takes the account's meta even if it isn't newer. A record too large to sync keeps the local
    // value, so a smaller remote edit can't replace a combined note that exists only here; that edit stays on the server.
    const win = mergeCounts(recs, data, sh, dev, nextT).filter((r) => { const e = sh[r.k]; return !e || r.base !== undefined || (e[3] !== 2 && newer(r.t, r.dev, e[1], e[2])) || (prof.recovered && r.p.kind === 'meta' && r.v); });
    if (changedHere) dirty.add(pid);
    if (!win.length) continue;
    let next = data;
    const applied = new Map();
    const dataWin = dataOf(win);
    if (dataWin.length) {
      next = applyRecords(data, dataWin);
      if (!applyRemoteProfile(pid, next)) { cursorOk = false; continue; } // storage full: try again later
      dataWin.forEach((r) => applied.set(r.k, r));
      if (pid !== getActiveProfile()?.id) appliedOther.v = true;
    }
    const metaWin = win.find((r) => r.p.kind === 'meta');
    if (metaWin) {
      if (updateProfileRemote(pid, metaWin.v)) applied.set(metaWin.k, metaWin); else cursorOk = false;
    }
    settle(sh, flatten(pid, getProfiles().find((p) => p.id === pid), next), applied);
    dirty.add(pid);
  }

  for (const id of Object.keys(merge)) if (!synced.has(id)) delete merge[id];
  for (const id of Object.keys(kept)) if (!localIds().has(id) || synced.has(id)) { delete kept[id]; keptGone.add(id); }
  // Resumed copies are ordinary synced profiles once a full pull was applied to them.
  for (const id of Object.keys(resumed)) if (!synced.has(id) || (full && cursorOk)) delete resumed[id];
  patchState({ synced: [...synced], fresh, waitReadable, merge, kept, known, resumed, deletes, merged: mk.merged, ...(mk.repair ? { metaRepair: { ...(s.metaRepair || {}), ...mk.repair } } : {}), ...(mk.dropOut.length ? { retiredOut: Object.fromEntries(Object.entries(s.retiredOut || {}).filter(([P]) => !mk.dropOut.includes(P))) } : {}), ...(mk.notes.length ? { combineNotes: [...(s.combineNotes || []), ...mk.notes].slice(-10) } : {}) });
  if (mk.voidLocal) needFull = true;
  return { needFull, cursorOk, dirty, dropped, keptGone, mk, byPid };
}
