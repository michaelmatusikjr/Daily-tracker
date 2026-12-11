// One-time profile merge: the sync side of js/combine.js. Remove with combineMarkers.js.
import { hashOf } from '../store.js';
import * as CB from '../combine.js';
import * as F from '../fileSync.js';
import { accountsAvailable, changed, deviceId, patchState, readState } from './state.js';
import { serverNow } from './api.js';
import { flatten, parseKey } from './flatten.js';
import { dropKept, dropShadow, loadShadow, saveShadow } from './shadows.js';
import { scheduleSync, syncNow, withLock } from './cycle.js';
import { diffAll, loadShadows, nextT } from './diff.js';

// ---------- one profile per account (#151): the sync side of js/combine.js ----------
const SEED_KINDS = new Set(['task', 'habit', 'ex', 'wo', 'log', 'auto', 'btick']);
CB.setCombineSync({
  info(pid) {
    const s = readState();
    const synced = !!s.accountId && (s.synced || []).includes(pid);
    return { synced, deviceOnly: accountsAvailable() && !synced, kept: !synced && !!(s.kept || {})[pid] };
  },
  accountId: () => readState().accountId || null,
  /** Why combining these profiles isn't possible right now (plain words), or null. */
  blocked(ids) {
    const s = readState();
    const syncedHere = ids.filter((id) => s.accountId && (s.synced || []).includes(id));
    if (!s.token || !s.accountId) {
      if (ids.some((id) => (s.kept || {})[id])) return 'Sign in to combine a profile kept from your account.';
      return null;
    }
    if (ids.some((id) => (s.kept || {})[id] && !syncedHere.includes(id))) return 'Sign in to combine a profile kept from your account.';
    if (!syncedHere.length) return null;
    if (navigator.onLine === false || s.offline) return 'You’re offline. Combining needs a connection to your account.';
    if (s.locked) return 'Finish signing in on this device first.';
    if (s.paused) return 'Update the app first: another device uses a newer version.';
    if (!s.pulled || s.full) return 'Your account hasn’t finished downloading yet. Try again once it has synced.';
    const busy = (o) => ids.some((id) => (o || {})[id]);
    if (busy(s.fresh) || busy(s.merge) || busy(s.waitReadable) || Object.keys(s.deletes || {}).length) return 'Your account is still syncing. Try again in a moment.';
    if (Object.keys(s.retiredOut || {}).length) return 'Combining hasn’t finished uploading yet. Try again in a moment.';
    const c = s.combineSeen?.v;
    if (c && c.state === 'started' && c.by !== deviceId() && Date.now() - (c.at || 0) < 3600000) return 'Your profiles are being combined on another device.';
    return null;
  },
  syncNow: () => syncNow(),
  locked: (fn) => withLock(fn),
  keptOf: (ids) => Object.fromEntries(ids.filter((id) => (readState().kept || {})[id]).map((id) => [id, readState().kept[id]])),
  /** Edits not yet in the shadows are recorded (inside the lock), then copies of the synced participants' shadows. */
  async prepare(ids) {
    const s = readState();
    const dev = deviceId();
    const shadows = await loadShadows(s);
    const touched = diffAll(s, shadows, dev);
    for (const pid of touched) await saveShadow(pid, shadows.get(pid));
    const out = {};
    for (const pid of ids) if ((s.synced || []).includes(pid)) out[pid] = JSON.parse(JSON.stringify(shadows.get(pid) || {}));
    // The intent (account-private; owners never see it), so other devices wait.
    const v = { id: null, by: dev, at: Date.now(), target: null, sources: ids, state: 'started' };
    const rec = { v, t: nextT([null, s.combineIntent?.t || 0]), dev };
    patchState({ combineIntent: rec, combineIntentOut: rec });
    return out;
  },
  /** The target's shadow seeded with the moved records' own times (SYNC.md › The combining device › Write). */
  async seed(state, snap, plan) {
    const T = state.target;
    const dev = deviceId();
    const sh = JSON.parse(JSON.stringify(snap.shadows?.[T] || {}));
    const meta = plan.meta ? { ...snap.profiles.find((x) => x.id === T).meta, ...plan.meta } : snap.profiles.find((x) => x.id === T).meta;
    const flat = flatten(T, meta, plan.data);
    for (const P of state.sources) {
      if (!state.synced.includes(P)) continue;
      const m = plan.markers[P];
      for (const [k0, e] of Object.entries(snap.shadows?.[P] || {})) {
        const kind = parseKey(k0)?.kind;
        if (!SEED_KINDS.has(kind)) continue;
        const k = CB.redirectKey(P, m, k0);
        if (!k || (sh[k] && sh[k][0] !== null)) continue;
        // T has a tombstone for it (deleted after an Undo, then combined again): a fresh time, so the copy beats it.
        if (flat.has(k)) sh[k] = sh[k] ? [hashOf(flat.get(k)), Math.max(e[1], sh[k][1]) + 1, dev, 1] : [hashOf(flat.get(k)), e[1], e[2], 1]; // just past the tombstone, not 'now': an offline edit made later still wins (QA N1)
        else if (e[0] === null && !sh[k]) sh[k] = [null, e[1], e[2], 1];
      }
    }
    await saveShadow(T, sh);
  },
  /** A write that was given up: T's shadow back to the snapshot's copy (nothing was pushed: the gate holds sync). */
  async unseed(state, snap) {
    if (snap.shadows?.[state.target]) await saveShadow(state.target, JSON.parse(JSON.stringify(snap.shadows[state.target])));
  },
  /** The synchronous sync-state step of the write (with commitCombine). */
  written(state, plan, snap) {
    const s = readState();
    if (!s.accountId || s.accountId !== state.accountId) return;
    const dev = deviceId();
    const out = { ...(s.retiredOut || {}) }, merged = { ...(s.merged || {}) }, known = { ...(s.known || {}) };
    for (const P of state.sources) {
      if (!state.synced.includes(P)) continue;
      const meta = snap.profiles.find((x) => x.id === P).meta;
      const mt = snap.shadows?.[P]?.[`${P}/meta`]?.[1] || 0;
      out[P] = { into: state.target, marker: plan.markers[P], mt, a: s.accountId, name: meta.name, avatar: meta.avatar };
      merged[P] = { m: plan.markers[P], t: 0, dev, name: meta.name, avatar: meta.avatar };
      known[P] = null;
    }
    const intent = s.combineIntent ? { v: { ...s.combineIntent.v, id: state.id, target: state.target, sources: state.sources }, t: nextT([null, s.combineIntent.t]), dev } : null;
    patchState((x) => ({
      synced: (x.synced || []).filter((id) => !state.sources.includes(id)),
      kept: Object.fromEntries(Object.entries(x.kept || {}).filter(([id]) => id !== state.target && !state.sources.includes(id))),
      retiredOut: out, merged, known,
      ...(intent ? { combineIntent: intent, combineIntentOut: intent } : {}),
    }));
    changed();
  },
  async finish(state) {
    for (const P of [state.target, ...state.sources]) await dropKept(P);
    for (const P of state.sources) await dropShadow(P);
    const s = readState();
    if (!Object.values(s.retiredOut || {}).some((o) => o.marker.id === state.id)) CB.markDone(state.id);
  },
  /** Undo (SYNC.md › Undo): T keeps its shadow (the next diff reverts), sources get their snapshot shadows back. */
  async undo(state, snap) {
    const s = readState();
    if (!s.accountId || s.accountId !== state.accountId) return;
    const T = state.target;
    const sh = await loadShadow(T).catch(() => ({}));
    const before = snap.shadows?.[T] || {};
    for (const [k, e] of Object.entries(sh)) if (e[3] === 1 && !before[k] && !k.endsWith('/meta')) {
      // Seeded and never uploaded: just forgotten. Uploaded already (pending 0): the next diff tombstones it.
      delete sh[k];
    }
    await saveShadow(T, sh);
    const dev = deviceId();
    const out = { ...(s.retiredOut || {}) }, merged = { ...(s.merged || {}) }, known = { ...(s.known || {}) };
    const back = [];
    for (const P of state.sources) {
      if (!state.synced.includes(P)) continue;
      const psh = JSON.parse(JSON.stringify(snap.shadows?.[P] || {}));
      const pushedAt = !out[P] && merged[P] ? merged[P].t : 0;
      if (pushedAt) { const k = `${P}/meta`; const meta = snap.profiles.find((x) => x.id === P).meta; psh[k] = [hashOf({ name: meta.name, avatar: meta.avatar }), Math.max(Math.round(serverNow()), pushedAt + 1), dev, 1]; }
      await saveShadow(P, psh);
      delete out[P]; delete merged[P];
      known[P] = snap.profiles.find((x) => x.id === P).meta.name;
      back.push(P);
    }
    const intent = s.combineIntent ? { v: { ...s.combineIntent.v, state: 'undone' }, t: nextT([null, s.combineIntent.t]), dev } : null;
    patchState((x) => ({ synced: [...new Set([...(x.synced || []), ...back])], retiredOut: out, merged, known, ...(intent ? { combineIntent: intent, combineIntentOut: intent } : {}) }));
    changed();
  },
  after: () => { changed(); scheduleSync(0); F.scheduleFilePass(1000); },
  /** A combine that was prepared but not written: the intent says so (other devices stop waiting). */
  abort() {
    const s = readState();
    if (s.combineIntent?.v?.state !== 'started' || s.combineIntent.v.by !== deviceId()) return;
    const rec = { v: { ...s.combineIntent.v, state: 'undone' }, t: nextT([null, s.combineIntent.t]), dev: deviceId() };
    patchState({ combineIntent: rec, combineIntentOut: rec });
  },
});
