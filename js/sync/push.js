// Uploading pending records in batches, and what can't be uploaded.
import { SCHEMA_VERSION, hashOf } from '../store.js';
import { registerKeyMeta, restampRegisterKey } from '../push.js';
import * as C from '../syncCrypto.js';
import * as F from '../fileSync.js';
import { ACCT_COMBINE, ACCT_HH_TRUST, ACCT_REGISTER_KEY, BLOB_MAX, HH_PREFS, PUSH_BYTES, PUSH_MAX, changed, newer, patchState, readState } from './state.js';
import { SyncError, authed, serverNow } from './api.js';
import { flatten, renameLegacyBible } from './flatten.js';
import { dropShadow, epochKeysOf, loadShadow, ridUnder, saveShadow } from './shadows.js';
import { checkAlive, scheduleSync, set_progress, syncedProfiles, triedRefused } from './cycle.js';
import { markerAccepted } from './combineMarkers.js';
import { householdApiKnown } from './keys.js';

/** In batches; shadows update as batches are accepted. */
export async function pushPending(my, token, keys, dev, shadows, acctEpoch = 0) {
  const s = readState();
  const items = [];
  for (const prof of syncedProfiles(s)) {
    if (!prof.data) continue; // unreadable: its pending edits wait
    const sh = shadows.get(prof.pid) || await loadShadow(prof.pid);
    shadows.set(prof.pid, sh);
    renameLegacyBible(sh);
    const flat = flatten(prof.pid, prof.meta, prof.data);
    for (const [k, e] of Object.entries(sh)) {
      // Refused twice before (pending = 3): retried once per app start, otherwise set aside.
      if (e[3] === 3 && !triedRefused.has(k)) triedRefused.add(k);
      else if (e[3] !== 1) continue;
      // A recovered profile's placeholder name/avatar never goes over the account's real one.
      if (k === `${prof.pid}/meta` && prof.meta.recovered && typeof (s.known || {})[prof.pid] === 'string') continue;
      const v = e[0] === null ? null : flat.get(k);
      if (e[0] !== null && (v === undefined || hashOf(v) !== e[0])) continue; // edited again: next cycle
      items.push({ pid: prof.pid, k, v, t: e[1], dev: e[2] });
    }
  }
  const refusedDel = s.refusedDeletes || {};
  for (const [pid, t0] of Object.entries(s.deletes || {})) {
    // Refused twice before: still pending (shown in Settings › Account); retried once per app start.
    if (refusedDel[pid]) { if (triedRefused.has(pid)) continue; triedRefused.add(pid); }
    // The tombstone must be newer than the last meta this device knew: t = max(now, meta t + 1).
    const mt = (await loadShadow(pid).catch(() => ({})))[`${pid}/meta`]?.[1] || 0;
    let t = t0;
    if (t <= mt) {
      t = mt + 1;
      patchState((x) => ((x.deletes || {})[pid] === t0 ? { deletes: { ...x.deletes, [pid]: t } } : {}));
    }
    items.push({ pid, k: `${pid}/meta`, v: null, t, dev, del: true });
  }
  // The register key goes up as a private record when this device's copy is newer (it keeps its edit time), under keys
  // only this account's dataKey makes (none yet: wait for the next unlock). Only on a server that stores private records
  // (1.9.0): an older one would keep an unreadable row, so the shared record stays and is never tombstoned.
  const acctItems = [];
  const rk = registerKeyMeta();
  const hhServer = await householdApiKnown();
  let privAt = s.rkp || null;
  if (hhServer === false && rk.key && !s.invited && (!s.rk || newer(rk.t, rk.dev || dev, s.rk[0], s.rk[1]))) {
    if (!rk.dev) restampRegisterKey(rk.t, dev);
    acctItems.push({ acct: true, k: ACCT_REGISTER_KEY, v: rk.key, t: rk.t, dev: rk.dev || dev });
  }
  if (hhServer && rk.key && !s.invited && keys.pEnc && (!s.rkp || newer(rk.t, rk.dev || dev, s.rkp[0], s.rkp[1]))) {
    if (!rk.dev) restampRegisterKey(rk.t, dev); // a key from before it synced: name this device
    acctItems.push({ acct: true, priv: true, k: ACCT_REGISTER_KEY, v: rk.key, t: rk.t, dev: rk.dev || dev });
    privAt = [rk.t, rk.dev || dev];
  }
  // The shared record from apps before 1.37 is tombstoned once the private one holds a key at least as new (in the account,
  // or in this push, which the server applies atomically), under its own epoch. Older apps ignore the tombstone.
  const lg = s.legacyRk;
  if (hhServer && Array.isArray(lg) && lg[2] === acctEpoch && (s.invited || (privAt && !newer(lg[0], lg[1], privAt[0], privAt[1])))) {
    acctItems.push({ acct: true, legacyTomb: true, k: ACCT_REGISTER_KEY, v: null, t: Math.max(Math.round(serverNow()), lg[0] + 1), dev });
  }
  // Private: only with the private keys and a 1.9.0 server.
  if (hhServer && keys.pEnc && s.hhTrustOut && typeof s.hhTrustOut.t === 'number') {
    acctItems.push({ acct: true, priv: true, trust: true, k: ACCT_HH_TRUST, v: s.hhTrustOut.v, t: s.hhTrustOut.t, dev: s.hhTrustOut.dev });
  }
  for (const [name, key] of Object.entries(HH_PREFS)) {
    const o = (s.hhPrefsOut || {})[name];
    if (hhServer && keys.pEnc && o && typeof o.t === 'number') acctItems.push({ acct: true, priv: true, pref: name, k: key, v: o.v, t: o.t, dev: o.dev });
  }
  // The combine intent, then the merge markers: only once no combined profile has anything pending, all of this
  // account's markers in one push; and the repairs of void markers.
  if (hhServer && keys.pEnc && s.combineIntentOut && typeof s.combineIntentOut.t === 'number') {
    acctItems.push({ acct: true, priv: true, intent: true, k: ACCT_COMBINE, v: s.combineIntentOut.v, t: s.combineIntentOut.t, dev: s.combineIntentOut.dev });
  }
  const outM = Object.entries(s.retiredOut || {}).filter(([, o]) => o.a === s.accountId);
  let markersWait = false;
  if (outM.length) {
    const targets = new Set(outM.map(([, o]) => o.into));
    markersWait = [...targets].some((T) => Object.values(shadows.get(T) || {}).some((e) => e[3] === 1));
    if (!markersWait) {
      const now = Math.round(serverNow());
      for (const [P, o] of outM) acctItems.push({ pid: P, marker: true, k: `${P}/meta`, v: { name: o.name, avatar: o.avatar, merged: o.marker }, t: Math.max(now, (o.mt || 0) + 1), dev });
    }
  }
  for (const [P, r] of Object.entries(s.metaRepair || {})) acctItems.push({ pid: P, repair: true, k: `${P}/meta`, v: r.v, t: r.t, dev: r.dev });
  items.unshift(...acctItems); // one push, atomic on the server
  if (!items.length) { noteCantSync(shadows); return; }
  // Encrypted now under the keyring's current epoch (the outbox is plaintext bookkeeping), so a 409 EPOCH /
  // ROTATE_PENDING leaves every record pending for the next cycle.
  const ek = await epochKeysOf(keys, acctEpoch);
  // A read-only epoch (an own-keyring key from a former owner) is never written under.
  if (!ek || ek.ro) throw new SyncError(409, 'Waiting for this account’s new keys', 'NO_EPOCH_KEYS');
  set_progress({ phase: 'up', n: 0, of: items.length }); changed();
  let batch = [], bytes = 0, done = 0;
  const encode = async (it) => {
    if (it.priv) {
      const rid = await C.ridOf(keys.pMac, it.k);
      const blob = await C.encryptRecord(keys.pEnc, rid, { k: it.k, v: it.v, t: it.t, dev: it.dev, sv: SCHEMA_VERSION });
      return { rid, t: it.t, dev: it.dev, blob, private: true };
    }
    const rid = await ridUnder(keys, ek, it.k);
    const blob = await C.encryptRecord(ek.encKey, rid, { k: it.k, v: it.v, t: it.t, dev: it.dev, sv: SCHEMA_VERSION });
    return { rid, t: it.t, dev: it.dev, blob };
  };
  /**
   * The server refused records[i]: give it a new time once, else set it aside. A record becomes "can't sync"
   * (pending = 3: kept, counted, shown); a profile delete stays pending and shown, never silently dropped.
   */
  const fixRefused = async (i, retried) => {
    const b = batch[i];
    /** A private register-key record takes the legacy tombstone that relies on it along. */
    const removeIt = () => {
      const keep = [], r = new Set();
      batch.forEach((x, j) => {
        if (j === i || (b.priv && x.legacyTomb)) return;
        if (j !== i && retried.has(j)) r.add(keep.length);
        keep.push(x);
      });
      batch = keep; retried.clear(); for (const j of r) retried.add(j);
    };
    const sh = b.acct ? null : shadows.get(b.pid);
    if (retried.has(i)) {
      console.warn('Sync: the server refused a record; it stays on this device', b.k.split('/')[1]);
      if (b.acct) { }
      else if (b.del) patchState((x) => ({ refusedDeletes: { ...(x.refusedDeletes || {}), [b.pid]: 1 } }));
      else if (sh?.[b.k] && sh[b.k][1] === b.t) { sh[b.k][3] = 3; await saveShadow(b.pid, sh); }
      removeIt();
      return;
    }
    retried.add(i);
    const t = Math.round(serverNow());
    if (b.legacyTomb || b.trust || b.pref || b.intent || b.marker || b.repair) { batch.splice(i, 1); retried.delete(i); return; }
    if (b.acct) {
      const m = registerKeyMeta();
      if (m.key !== b.v || m.t !== b.t) { removeIt(); return; }
      restampRegisterKey(t, dev);
    } else if (b.del) patchState((x) => ((x.deletes || {})[b.pid] === b.t ? { deletes: { ...x.deletes, [b.pid]: t } } : {}));
    else if (sh?.[b.k] && sh[b.k][1] === b.t && sh[b.k][2] === b.dev) { sh[b.k] = [sh[b.k][0], t, dev, sh[b.k][3]]; await saveShadow(b.pid, sh); }
    else { batch.splice(i, 1); retried.delete(i); return; }
    const it = { ...b, t, dev };
    batch[i] = { ...it, rec: await encode(it) };
  };
  const flush = async () => {
    if (!batch.length) return;
    const retried = new Set();
    let res;
    for (;;) {
      if (!batch.length) return;
      try { res = await authed('POST', '/api/sync/push', { epoch: acctEpoch, records: batch.map((b) => b.rec) }); break; } catch (e) {
        const m = e?.status === 400 && /records\[(\d+)\]/.exec(e.message || '');
        const i = m ? Number(m[1]) : -1;
        if (!(i >= 0 && i < batch.length)) throw e;
        checkAlive(my, token);
        await fixRefused(i, retried);
        checkAlive(my, token);
      }
    }
    checkAlive(my, token);
    void res;
    const touched = new Set();
    const st = readState();
    const dels = { ...(st.deletes || {}) };
    const refusedD = { ...(st.refusedDeletes || {}) };
    for (const b of batch) {
      // A legacy tombstone accepted or stale: done either way.
      if (b.legacyTomb) { patchState((x) => (Array.isArray(x.legacyRk) && x.legacyRk[0] < b.t ? { legacyRk: null } : {})); continue; }
      if (b.trust) { patchState((x) => (x.hhTrustOut && x.hhTrustOut.t === b.t && x.hhTrustOut.dev === b.dev ? { hhTrustOut: null } : {})); continue; }
      if (b.pref) { patchState((x) => { const o = { ...(x.hhPrefsOut || {}) }; if (o[b.pref] && o[b.pref].t === b.t && o[b.pref].dev === b.dev) delete o[b.pref]; return { hhPrefsOut: o }; }); continue; }
      if (b.intent) { patchState((x) => (x.combineIntentOut && x.combineIntentOut.t === b.t ? { combineIntentOut: null } : {})); continue; }
      if (b.repair) { patchState((x) => { const r = { ...(x.metaRepair || {}) }; if (r[b.pid]?.t === b.t) delete r[b.pid]; return { metaRepair: r }; }); continue; }
      if (b.marker) { markerAccepted(b); continue; }
      if (b.acct) { const m = registerKeyMeta(); if (m.key === b.v && m.t === b.t) patchState(b.priv ? { rkp: [b.t, b.dev] } : { rk: [b.t, b.dev] }); continue; }
      if (b.del) { delete refusedD[b.pid]; if (dels[b.pid] === b.t) { delete dels[b.pid]; if (!(st.synced || []).includes(b.pid)) await dropShadow(b.pid); } continue; }
      const sh = shadows.get(b.pid);
      const e = sh?.[b.k];
      // Accepted or stale (the next pull brings the server's newer copy): no longer pending.
      if (e && e[1] === b.t && e[2] === b.dev) { if (e[0] === null) delete sh[b.k]; else e[3] = 0; touched.add(b.pid); }
    }
    for (const pid of touched) await saveShadow(pid, shadows.get(pid));
    checkAlive(my, token);
    patchState({ deletes: dels, refusedDeletes: refusedD });
    done += batch.length;
    set_progress({ phase: 'up', n: done, of: items.length }); changed();
    batch = []; bytes = 0;
  };
  for (const it of items) {
    const rec = await encode(it);
    const { blob } = rec;
    if (blob.length > BLOB_MAX) {
      console.warn('Sync: a record is too large to upload and stays on this device', it.k.split('/')[1]);
      const e = shadows.get(it.pid)?.[it.k];
      if (e) { e[3] = 2; await saveShadow(it.pid, shadows.get(it.pid)); }
      continue;
    }
    const n = blob.length + 120;
    if (batch.length >= PUSH_MAX || (batch.length && bytes + n > PUSH_BYTES)) await flush();
    batch.push({ ...it, rec });
    bytes += n;
  }
  await flush();
  noteCantSync(shadows);
  if (markersWait) scheduleSync(500); // the combined profile's copies are up: the markers go next
}

function noteCantSync(shadows) {
  const s = readState();
  const out = { tooLarge: 0, refused: 0, deletes: Object.keys(s.refusedDeletes || {}).filter((pid) => (s.deletes || {})[pid]).length };
  for (const pid of s.synced || []) {
    for (const e of Object.values(shadows.get(pid) || {})) { if (e[3] === 2) out.tooLarge++; else if (e[3] === 3) out.refused++; }
  }
  const prev = s.cantSync || {};
  if (prev.tooLarge !== out.tooLarge || prev.refused !== out.refused || prev.deletes !== out.deletes) { patchState({ cantSync: out }); changed(); }
}
export function cantSyncNote() {
  const c = { ...(readState().cantSync || {}) };
  const parts = [];
  c.tooLarge = c.tooLarge || 0; c.refused = c.refused || 0;
  if (c.tooLarge) parts.push(`${c.tooLarge.toLocaleString()} item${c.tooLarge === 1 ? ' is' : 's are'} too large to sync`);
  if (c.refused) parts.push(`${c.refused.toLocaleString()} item${c.refused === 1 ? ' was' : 's were'} refused by the server`);
  if (c.deletes) parts.push(`${c.deletes === 1 ? 'a deletion was' : `${c.deletes} profile deletions were`} refused by the server`);
  const photos = F.photoNote();
  if (!parts.length) return photos;
  const tail = [];
  if (c.tooLarge) tail.push(`Too-large items stay on this device only (editing one tries again).`);
  if (c.refused || c.deletes) tail.push(`What the server refused is kept here and tried again when the app starts.`);
  return `Couldn’t sync: ${parts.join(', ')}. ${tail.join(' ')}${photos ? ' ' + photos : ''}`;
}
