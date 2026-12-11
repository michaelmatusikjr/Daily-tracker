// One-time profile merge (one profile per account): merge markers. Remove once no device holds more than one profile.
import { SCHEMA_VERSION, applyRemoteProfile, getActiveProfile, getProfiles, getRetired, hashOf, mutateProfileData, readProfileForSync, removeProfileLocal, setRetired, switchProfile } from '../store.js';
import * as CB from '../combine.js';
import { deviceId, newer, patchState, readState } from './state.js';
import { applyRecords, flatten, parseKey, validateValue } from './flatten.js';
import { diffProfile, nextT } from './diff.js';

// ---------- one profile per account (#151): merge markers ----------
/**
 * The merge markers this device knows after this pull: { merged, live: Map P → { m, t, dev }, ownPending: Set, repair, dropOut,
 * notes, voidLocal }. A live meta newer than a marker makes the profile live again (Undo). In a cycle of markers the newest
 * (t, dev) is void (the first combine wins; an own marker not pushed yet counts as the newest).
 */
export function learnMarkers(incoming, s) {
  const merged = { ...(s.merged || {}) };
  const out = s.retiredOut || {};
  const dropOut = [], notes = [], unretire = [];
  let repair = null, voidLocal = false;
  for (const r of incoming.values()) {
    if (r.p.kind !== 'meta') continue;
    const P = r.p.pid, m = r.v && r.v.merged, cur = merged[P];
    if (m) {
      if (!cur || newer(r.t, r.dev, cur.t, cur.dev)) merged[P] = { m, t: r.t, dev: r.dev, name: r.v.name, avatar: r.v.avatar };
      // Another device merged P too (into something else, or our own echo): our marker isn't pushed again.
      if (out[P] && (merged[P].m.id !== out[P].marker.id)) dropOut.push(P);
    } else if (r.v && cur && !out[P] && newer(r.t, r.dev, cur.t, cur.dev)) { delete merged[P]; unretire.push(P); }
  }
  const tOf = (P) => (out[P] && !dropOut.includes(P) && merged[P]?.m.id === out[P].marker.id && !merged[P].t ? [Infinity, ''] : [merged[P].t, String(merged[P].dev)]);
  const voids = new Set();
  for (const P0 of Object.keys(merged)) {
    const path = [], seen = new Set();
    let cur = P0;
    while (merged[cur] && !voids.has(cur) && !seen.has(cur)) { seen.add(cur); path.push(cur); cur = merged[cur].m.into; }
    if (!seen.has(cur) || !merged[cur]) continue;
    const cyc = path.slice(path.indexOf(cur));
    let worst = cyc[0];
    for (const x of cyc) { const a = tOf(x), b = tOf(worst); if (a[0] > b[0] || (a[0] === b[0] && a[1] > b[1])) worst = x; }
    voids.add(worst);
  }
  for (const P of voids) {
    const e = merged[P];
    if (out[P] && !dropOut.includes(P) && !e.t) dropOut.push(P); // ours, never pushed: just not sent
    else (repair ||= {})[P] = { v: { name: e.name, avatar: e.avatar }, t: e.t + 1, dev: e.dev }; // the same repair on every device
    delete merged[P]; unretire.push(P); voidLocal = true;
  }
  if (unretire.length) setRetired(Object.fromEntries(unretire.map((P) => [P, { into: getRetired()[P]?.into || 'x', at: Date.now(), gone: true }])));
  const live = new Map(Object.entries(merged));
  return { merged, live, ownPending: new Set(Object.keys(out).filter((P) => !dropOut.includes(P))), repair, dropOut, notes, voidLocal };
}
/** The profile a merged-away pid ends in (following live markers), or null. */
function markerTarget(live, P) {
  let cur = P;
  const seen = new Set();
  while (live.has(cur)) { if (seen.has(cur)) return null; seen.add(cur); cur = live.get(cur).m.into; }
  return cur === P ? null : cur;
}
const ID_KINDS = new Set(['task', 'habit', 'ex', 'wo', 'log', 'auto', 'btick', 'cat']);
/**
 * Redirect items { P, m, k, v, t, dev, pending } into target T's data and shadow (SYNC.md › Redirect). Id kinds win or lose by
 * their own (t, dev) against T's entry and are marked pending with it; journal / sleep are applied and stamped by the diff.
 * Returns false when T can't be read or written (then nothing changed).
 */
function redirectBatch(T, items, shadows, dev) {
  const tData = readProfileForSync(T);
  const tProf = getProfiles().find((p) => p.id === T);
  if (!tData || !tProf) return false;
  const shT = shadows.get(T) || {};
  shadows.set(T, shT);
  diffProfile(T, tProf, tData, shT, dev); // edits made here first
  let cur = tData;
  const recs = [], stamp = new Map();
  const newerThan = (it, k) => { const e = shT[k]; return !e || newer(it.t, it.dev, e[1], e[2]); };
  for (const it of items) {
    const kind = parseKey(it.k)?.kind;
    if (!kind) continue;
    if (kind === 'journal' || kind === 'sleep') {
      const date = parseKey(it.k).date;
      if (!it.pending && !(newerThan(it, `${T}/journal/${date}`) && newerThan(it, `${T}/sleep/${date}`))) continue;
      const out = CB.redirectRecord(it.P, it.m, it.k, it.v, cur);
      const p = out && parseKey(out.k);
      if (!p) continue;
      const val = validateValue(p, out.v, SCHEMA_VERSION);
      if (val.ok) cur = applyRecords(cur, [{ p, v: val.v }]);
      continue;
    }
    if (!ID_KINDS.has(kind)) continue;
    const out = CB.redirectRecord(it.P, it.m, it.k, it.v, cur);
    const p = out && parseKey(out.k);
    if (!p) continue;
    const e = shT[out.k];
    if (e && !newer(it.t, it.dev, e[1], e[2])) continue; // T's copy is as new or newer: it wins (latest edit wins)
    const prev = stamp.get(out.k);
    if (prev && !newer(it.t, it.dev, prev[0], prev[1])) continue;
    const val = validateValue(p, out.v, SCHEMA_VERSION);
    if (!val.ok) continue;
    recs.push({ p, v: val.v });
    stamp.set(out.k, [it.t, it.dev, !!(e && e[0] !== null)]);
  }
  if (recs.length) cur = applyRecords(cur, recs);
  if (cur === tData) return true;
  if (!applyRemoteProfile(T, cur)) return false;
  CB.noteRemoteApplied(T);
  const flat = flatten(T, tProf, cur);
  for (const [k, [t, d, had]] of stamp) shT[k] = flat.has(k) ? [hashOf(flat.get(k)), t, d, 1] : [null, t, d, had ? 1 : 0];
  diffProfile(T, tProf, cur, shT, dev); // journal / sleep (and the profile category) get fresh times now
  return true;
}
/**
 * A workout in progress in a retired source (device-only key dailyTracker:active:P) moves to T, its exercise id mapped
 * along the merge chain, when T has none; else it stays (under P's key) and a note says so. Returns that note or null.
 */
function moveActiveWorkout(P, T, mk) {
  try {
    const pk = 'dailyTracker:active:' + P, tk = 'dailyTracker:active:' + T;
    const raw = localStorage.getItem(pk);
    if (!raw) return null;
    const a = JSON.parse(raw);
    if (localStorage.getItem(tk) || !a || typeof a.exerciseId !== 'string') return { workout: true, from: mk.live.get(P)?.m?.label || '', name: getProfiles().find((p) => p.id === T)?.name || '' };
    let id = a.exerciseId, cur = P, guard = 0;
    while (cur !== T && guard++ < 20) { const m = mk.live.get(cur)?.m; if (!m) return null; id = CB.mergedId(cur, 'ex', id); cur = m.into; }
    localStorage.setItem(tk, JSON.stringify({ ...a, exerciseId: id }));
    localStorage.removeItem(pk);
  } catch { /* storage full: the workout stays under P's key */ }
  return null;
}
/**
 * After applying a pull: every live marker's source is retired here (SYNC.md › Retiring a source on another device): its
 * records and rows go into the target, then it is removed (photos follow). Rows of profiles retired earlier are redirected too.
 * Synchronous; returns { photos: [[P, T, Map photoId → taskId]] } for the caller to move afterwards.
 */
export function retireMerged(res, incoming, shadows, dev, appliedOther) {
  const mk = res.mk;
  const out = { photos: [] };
  if (!mk || !mk.live.size) return out;
  let s = readState();
  const synced = new Set(s.synced || []);
  const local = () => new Set(getProfiles().map((p) => p.id));
  const store = getRetired();
  const patch = {};
  for (const [P, e] of mk.live) if (!store[P] || store[P].into !== e.m.into || store[P].id !== e.m.id) patch[P] = { into: e.m.into, at: e.m.at, id: e.m.id };
  if (Object.keys(patch).length) setRetired(patch);
  const usable = (T) => local().has(T) && synced.has(T) && !(s.fresh || {})[T] && !(s.merge || {})[T] && !(s.waitReadable || {})[T] && !!readProfileForSync(T);
  // Each source's items, grouped by final target.
  const byT = new Map();
  const add = (T, it) => { if (!byT.has(T)) byT.set(T, []); byT.get(T).push(it); };
  const retireNow = [];
  for (const [P, e] of mk.live) {
    const T = markerTarget(mk.live, P);
    if (!T) continue;
    const rows = (res.byPid?.get(P) || []).filter((r) => r.p.kind !== 'meta');
    const isLocal = local().has(P) && synced.has(P);
    if (!isLocal && !rows.length) continue;
    if (!usable(T)) { res.needFull = true; continue; } // wait: the target is downloaded / readable first, never drop P before
    const m = { ...e.m, into: T === e.m.into ? T : e.m.into };
    for (const r of rows) add(T, { P, m: e.m, k: r.k, v: r.v, t: r.t, dev: r.dev, pending: false });
    if (isLocal) {
      const pData = readProfileForSync(P);
      const prof = getProfiles().find((p) => p.id === P);
      const shP = shadows.get(P) || {};
      const flat = pData ? flatten(P, prof, pData) : new Map();
      if (pData) diffProfile(P, prof, pData, shP, dev);
      // P unreadable here: its shadow alone says nothing about what it holds (no tombstones from it); only the incoming
      // rows above are redirected, and its raw data stays in the backups (removeProfileLocal keepBackups).
      for (const k of pData ? new Set([...flat.keys(), ...Object.keys(shP)]) : []) {
        const kind = parseKey(k)?.kind;
        if (!kind || kind === 'meta' || kind === 'set') continue;
        const x = shP[k];
        if (!x) continue;
        add(T, { P, m: e.m, k, v: flat.has(k) ? flat.get(k) : null, t: x[1], dev: x[2], pending: x[3] !== 0 });
      }
      retireNow.push({ P, T, data: pData, m });
    }
  }
  // Chains (P → Q → T): items of P are redirected into Q's ids first, then into T's: mapped once per hop.
  for (const [T, items] of byT) {
    const hop = items.map((it) => {
      if (it.m.into === T) return it;
      let cur = it, guard = 0;
      while (cur && cur.m.into !== T && guard++ < 20) {
        const r = CB.redirectRecord(cur.P, cur.m, cur.k, cur.v, null);
        const nextP = cur.m.into, nm = mk.live.get(nextP)?.m;
        cur = r && nm ? { ...cur, P: nextP, m: nm, k: r.k, v: r.v } : null;
      }
      return cur;
    }).filter(Boolean);
    if (!redirectBatch(T, hop, shadows, dev)) { res.cursorOk = false; continue; }
    res.dirty.add(T);
    appliedOther.v = true;
  }
  // Then the local sources go (their records are in the target now).
  const activeWas = getActiveProfile()?.id;
  for (const { P, T, data } of retireNow) {
    if (!res.dirty.has(T)) continue;
    if (data?.settings?.notifications) mutateProfileData(T, (st) => { st.settings.notifications = true; });
    if (activeWas === P) switchProfile(T);
    const wNote = moveActiveWorkout(P, T, mk);
    const photos = new Map();
    for (const t of data?.tasks || []) for (const a of t.attachments || []) photos.set(a.id, CB.mergedId(P, 'task', t.id));
    const unreadable = !data;
    if (!removeProfileLocal(P, { keepBackups: unreadable })) { res.cursorOk = false; continue; }
    out.photos.push([P, T, photos]);
    synced.delete(P); shadows.delete(P); res.dropped.add(P); res.dirty.delete(P);
    s = patchState((x) => ({ synced: (x.synced || []).filter((id) => id !== P), known: { ...(x.known || {}), [P]: null }, combineNotes: activeWas === P || wNote ? [...(x.combineNotes || []), ...(activeWas === P ? [{ into: T, name: getProfiles().find((p) => p.id === T)?.name || '' }] : []), ...(wNote ? [wNote] : [])].slice(-10) : x.combineNotes }));
  }
  return out;
}



/** Photos of a merged-away profile's tasks belong to the target now (same ids; `taskId` = the mapped task). */
export async function movePhotos(map, T) {
  try { const { assignFiles } = await import('./attachments.js'); for (const [id, taskId] of map) await assignFiles([id], taskId, T); } catch { /* best effort: opening them still works by id */ }
}


/** A merge marker was accepted (or the server kept a newer meta): no longer to push; the combine is done once all are. */
export function markerAccepted(b) {
  let doneId = null;
  patchState((x) => {
    const o = { ...(x.retiredOut || {}) };
    const mine = o[b.pid];
    if (!mine) return {};
    delete o[b.pid];
    const merged = { ...(x.merged || {}) };
    if (!merged[b.pid] || merged[b.pid].m.id === mine.marker.id) merged[b.pid] = { m: mine.marker, t: b.t, dev: b.dev, name: mine.name, avatar: mine.avatar };
    const left = Object.values(o).some((v) => v.marker.id === mine.marker.id);
    if (!left) doneId = mine.marker.id;
    const intent = !left && x.combineIntent?.v?.id === mine.marker.id ? { v: { ...x.combineIntent.v, state: 'done' }, t: nextT([null, x.combineIntent.t]), dev: deviceId() } : null;
    return { retiredOut: o, merged, ...(intent ? { combineIntent: intent, combineIntentOut: intent } : {}) };
  });
  if (doneId) CB.markDone(doneId);
}
