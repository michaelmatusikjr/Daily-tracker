// Other people's profiles on an owner's device; the Household tab's data.
import { SCHEMA_VERSION, closeExternal, getExternal, hashOf, openExternal, replaceExternalData, setExternalBackend } from '../store.js';
import * as CB from '../combine.js';
import * as S from '../sync.js';
import { I, changed, editSpace, hall, hget, readView, serial } from './core.js';
import { shownName, withHandle } from './status.js';

// ---------- other people's profiles (an owner's device) ----------
function buildProfile(sp, pid) {
  const m = sp.recs[`${pid}/meta`];
  if (!m || !m.v || m.v.merged) return null;
  const list = [];
  const seen = new Set();
  const take = (k, v, sv) => { const p = S.parseKey(k); if (p && p.pid === pid && p.kind !== 'meta' && p.kind !== 'bible') list.push({ p, v, sv }); };
  for (const [k, r] of Object.entries(sp.recs)) { const pe = sp.pending[k]; seen.add(k); take(k, pe ? pe.v : r.v, pe ? SCHEMA_VERSION : r.sv); }
  for (const [k, pe] of Object.entries(sp.pending)) if (!seen.has(k)) take(k, pe.v, SCHEMA_VERSION);
  return { meta: { name: m.v.name, avatar: m.v.avatar }, data: I().applyRecords(I().emptyBase(), list) };
}
export const pidsOf = (sp) => { const out = new Set(); for (const k of Object.keys(sp.recs)) { const p = S.parseKey(k); if (p) out.add(p.pid); } return out; };
export function rebuild(sp, os, pids) {
  for (const pid of pids) {
    const key = `${sp.aid}/${pid}`;
    const b = buildProfile(sp, pid);
    if (b) os.profiles.put({ aid: sp.aid, pid, meta: b.meta, data: b.data }, key); else os.profiles.delete(key);
  }
}

export function mergedMarker(sp, k) { const p = S.parseKey(k); return p ? sp.recs[`${p.pid}/meta`]?.v?.merged || null : null; }
export function redirectOwnerPending(sp) {
  const pids = new Set();
  const live = (pid) => !!sp.recs[`${pid}/meta`]?.v && !sp.recs[`${pid}/meta`].v.merged;
  for (const [k, pe] of Object.entries(sp.pending)) {
    if (!mergedMarker(sp, k)) continue;
    const p0 = S.parseKey(k);
    if (!p0 || !['task', 'habit', 'log'].includes(p0.kind)) continue;
    let cur = { pid: p0.pid, k, v: pe.v }, guard = 0;
    while (cur && !live(cur.pid) && guard++ < 20) {
      const m = sp.recs[`${cur.pid}/meta`]?.v?.merged;
      if (!m) { cur = null; break; }
      const out = CB.redirectRecord(cur.pid, m, cur.k, cur.v, null);
      cur = out ? { pid: m.into, k: out.k, v: out.v } : null;
    }
    if (!cur || guard > 20) continue;
    if (!live(cur.pid)) continue; // no live target yet: stays pending, never lost
    delete sp.pending[k];
    pids.add(p0.pid);
    const r = sp.recs[cur.k], was = sp.pending[cur.k];
    if ((r && !I().newer(pe.t, pe.dev, r.t, r.dev)) || (was && !I().newer(pe.t, pe.dev, was.t, was.dev))) continue;
    sp.pending[cur.k] = { v: cur.v, t: pe.t, dev: pe.dev };
    pids.add(cur.pid);
  }
  return pids;
}

// Hashes as loaded or last saved, so a save records exactly the user's edits, never a sync applied meanwhile.
export let openCtx = null;
function baseOf(pid, meta, data) {
  const m = new Map();
  for (const [k, v] of S.flatten(pid, meta, data)) if (I().ownerWritable(k)) m.set(k, hashOf(v));
  return m;
}
setExternalBackend({
  async load(aid, pid) {
    const p = await hget('profiles', `${aid}/${pid}`).catch(() => null);
    if (!p || !p.data) return null;
    return { meta: p.meta, data: p.data };
  },
  // Called in the same step the store switches: edits to the profile open before keep going there.
  opened(aid, pid, meta, data) { openCtx = { aid, pid, meta, base: baseOf(pid, meta, data), seq: 0 }; },
  save(aid, pid, state) {
    const o = openCtx;
    if (!o || o.aid !== aid || o.pid !== pid) return false;
    const flat = S.flatten(pid, o.meta, state);
    const edits = [];
    for (const [k, v] of flat) {
      if (!I().ownerWritable(k)) continue; // other kinds are read-only (never uploaded)
      const h = hashOf(v);
      if (o.base.get(k) !== h) { edits.push({ k, v: JSON.parse(JSON.stringify(v)) }); o.base.set(k, h); }
    }
    for (const k of [...o.base.keys()]) if (!flat.has(k)) { edits.push({ k, v: null }); o.base.delete(k); }
    o.seq++;
    if (!edits.length) return true;
    persistEdits(aid, pid, edits).then(() => I().readState().token && S.scheduleSync()).catch((e) => console.warn('Household: an edit could not be stored', e?.message || e));
    return true;
  },
});
function persistEdits(aid, pid, edits) {
  const dev = I().deviceId();
  return editSpace(aid, (sp, os) => {
    if (!sp) return undefined;
    for (const { k, v } of edits) {
      const r = sp.recs[k], pe = sp.pending[k];
      if (v === null && (!r || r.v === null) && !pe) continue;
      sp.pending[k] = { v, t: I().editTime(Math.max(r?.t || 0, pe?.t || 0)), dev };
    }
    const b = buildProfile(sp, pid);
    if (b) os.profiles.put({ aid, pid, meta: b.meta, data: b.data }, `${aid}/${pid}`);
    return sp;
  });
}
export async function refreshOpen(tries = 0) {
  const o = openCtx;
  if (!o) return;
  const seq = o.seq;
  const p = await serial(() => hget('profiles', `${o.aid}/${o.pid}`)).catch(() => null);
  if (openCtx !== o) return;
  if (o.seq !== seq) { if (tries < 200) setTimeout(() => refreshOpen(tries + 1), 50); return; }
  const ex = getExternal();
  if (!ex || ex.aid !== o.aid || ex.pid !== o.pid) return;
  if (!p) { closeExternal(); openCtx = null; changed(); return; }
  o.meta = p.meta;
  o.base = baseOf(o.pid, p.meta, p.data);
  replaceExternalData(o.aid, o.pid, p.data, p.meta);
}

export async function openProfile(aid, pid) {
  if (I().readState().hh?.role !== 'owner') return false;
  const ok = await openExternal(aid, pid);
  changed();
  return ok;
}
export function closeProfile() { const r = closeExternal(); openCtx = null; changed(); return r; }
export function sessionGone() { if (getExternal()) closeExternal(); openCtx = null; }
export function getOpenProfile() {
  const ex = getExternal();
  if (!ex) return null;
  const m = (readView()?.members || []).find((x) => x.accountId === ex.aid);
  return { ...ex, person: m ? shownName(m) : null, personFull: m ? withHandle(m) : null };
}

// ---------- the Household tab (stage 4a; js/householdTab.js) ----------
export async function tabProfiles() {
  const out = [];
  for (const [, p] of await hall('profiles').catch(() => [])) if (p?.aid && p.pid && p.data && p.meta) out.push({ aid: p.aid, pid: p.pid, name: p.meta.name || '', avatar: p.meta.avatar || null, data: p.data });
  return out;
}
/** Owner-writable kinds only, through the same pending-edit path as an open profile. */
export async function editProfileData(aid, pid, fn) {
  if (I().readState().hh?.role !== 'owner' || getExternal()?.aid === aid && getExternal()?.pid === pid) return false;
  const rec = await hget('profiles', `${aid}/${pid}`).catch(() => null);
  if (!rec?.data || !rec.meta) return false;
  const before = JSON.parse(JSON.stringify(rec.data));
  const after = JSON.parse(JSON.stringify(rec.data));
  fn(after);
  const a = S.flatten(pid, rec.meta, before), b = S.flatten(pid, rec.meta, after);
  const edits = [];
  for (const [k, v] of b) if (I().ownerWritable(k) && hashOf(a.get(k)) !== hashOf(v)) edits.push({ k, v: JSON.parse(JSON.stringify(v)) });
  for (const k of a.keys()) if (I().ownerWritable(k) && !b.has(k)) edits.push({ k, v: null });
  if (!edits.length) return false;
  await persistEdits(aid, pid, edits);
  if (I().readState().token) S.scheduleSync();
  return true;
}
export const tabPrefs = () => S.getHhPrefs();
export const setTabPref = (name, v) => S.setHhPref(name, v);

export const set_openCtx = (v) => (openCtx = v);
