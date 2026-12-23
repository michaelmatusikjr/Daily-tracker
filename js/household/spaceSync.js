// Syncing one household space.
import { SCHEMA_VERSION } from '../store.js';
import * as C from '../syncCrypto.js';
import * as S from '../sync.js';
import { BLOB_MAX, I, PUSH_MAX, editSpace, hget, readView } from './core.js';
import { newSpace, newerRec, ownersNow, readRows } from './records.js';
import { DONE_GEN, sinceOf, takeRows } from './ahead.js';
import { donePassed } from './family.js';
import { mergedMarker, openCtx, pidsOf, rebuild, redirectOwnerPending, refreshOpen } from './external.js';

// ---------- syncing one space ----------
/** Pull, merge, rebuild changed profiles (account spaces), then push pending records. */
export async function syncSpace(c, desc) {
  const me = c.keys.accountId;
  let sp = await hget('spaces', desc.id).catch(() => null);
  if (!sp) { sp = newSpace(desc); await editSpace(desc.id, (x) => x || sp); }
  const since = sinceOf(sp), full = !since;
  const pulled = await takeRows(c, desc, since);
  c.alive();
  const dec = await readRows(pulled.rows, desc.kind, desc.aid || null);
  c.alive();
  if (dec.maxSv) { spaceNote(desc.id, { paused: dec.maxSv }); return pulled; }
  const touched = new Set();
  // A done-space row whose writer may not write that key is never applied; this account's own earlier value is written
  // again (it is newer than the planted row).
  const owners = await ownersNow(readView());
  const passed = desc.kind === 'done' ? dec.recs.filter((r) => donePassed(r, owners)) : [];
  const isOw = (w) => !!w && owners.has(w);
  await editSpace(desc.id, (cur, os) => {
    const x = cur || newSpace(desc);
    const prevRecs = { ...x.recs };
    if (full) {
      const next = {};
      for (const r of dec.recs) {
        if (next[r.k] && !newerRec(r, next[r.k])) continue;
        // Same t/dev as the copy held: keep that copy (a server swapping an old row's blob must not get it adopted).
        const p = prevRecs[r.k];
        next[r.k] = p && p.t === r.t && p.dev === r.dev ? p : { v: r.v, t: r.t, dev: r.dev, w: r.w, sv: r.sv, ow: isOw(r.w) };
      }
      for (const k of new Set([...Object.keys(x.recs), ...Object.keys(next)])) if (!x.recs[k] || !next[k] || x.recs[k].t !== next[k].t || x.recs[k].dev !== next[k].dev) touched.add(k);
      x.recs = next;
    } else {
      for (const r of dec.recs) {
        const o = x.recs[r.k];
        if (!o || newerRec(r, o)) { x.recs[r.k] = { v: r.v, t: r.t, dev: r.dev, w: r.w, sv: r.sv, ow: isOw(r.w) || (o?.ow === true && o.t === r.t && o.dev === r.dev) }; touched.add(r.k); }
      }
    }
    // Latest edit wins, as on the server.
    for (const [k, pe] of Object.entries(x.pending)) { const r = x.recs[k]; if (r && I().newer(r.t, r.dev, pe.t, pe.dev)) { delete x.pending[k]; touched.add(k); } }
    for (const r of passed) {
      const o = prevRecs[r.k];
      if (o && o.w === me && o.v !== null) { x.recs[r.k] = o; x.pending[r.k] = { v: o.v, t: I().editTime(Math.max(r.t, o.t)), dev: I().deviceId() }; }
    }
    x.cursor = pulled.seq;
    if (full) { x.full = false; x.pulled = true; if (x.kind === 'done') x.gen = DONE_GEN; }
    if (x.kind === 'acct' && x.pulled) {
      const pids = new Set();
      if (full) for (const p of pidsOf(x)) pids.add(p);
      for (const k of touched) { const p = S.parseKey(k); if (p) pids.add(p.pid); }
      rebuild(x, os, pids);
      x.lastPids = [...pids];
    }
    return x;
  });
  c.alive();
  if (desc.kind === 'acct') {
    const o = openCtx;
    if (o && o.aid === desc.aid) refreshOpen();
  }
  await pushSpace(c, desc);
  spaceNote(desc.id, { paused: null, error: null, lastOk: Date.now() });
  return pulled;
}
export function spaceNote(id, patch) { I().patchState((x) => ({ spaces: { ...(x.spaces || {}), [id]: { ...((x.spaces || {})[id] || {}), ...patch } } })); }
function writable(sp, k) {
  if (sp.kind === 'own') return /^fam\//.test(k);
  if (sp.kind === 'acct') {
    if (k.startsWith('fam/')) return true;
    if (!I().ownerWritable(k)) return false;
    const p = S.parseKey(k);
    return !!p && !!sp.recs[`${p.pid}/meta`]?.v && !sp.recs[`${p.pid}/meta`].v.merged;
  }
  if (sp.kind === 'items') return k === 'meta' || /^item\//.test(k);
  if (sp.kind === 'done') return /^(done|person|ask|hask|hoff|did|away)\//.test(k);
  return false;
}
export async function pushSpace(c, desc) {
  let sp = await hget('spaces', desc.id).catch(() => null);
  if (!sp) return;
  if (sp.kind === 'acct' && Object.keys(sp.pending).some((k) => mergedMarker(sp, k))) {
    await editSpace(desc.id, (x, os) => { if (!x) return undefined; const pids = redirectOwnerPending(x); if (pids.size) rebuild(x, os, pids); return x; });
    sp = await hget('spaces', desc.id).catch(() => null);
    if (!sp) return;
  }
  const items = Object.entries(sp.pending).filter(([k]) => writable(sp, k));
  if (!items.length) return;
  for (let i = 0; i < items.length; i += PUSH_MAX) {
    const part = [];
    for (const [k, pe] of items.slice(i, i + PUSH_MAX)) {
      const rid = await C.ridOf(C.PLAIN, k);
      const blob = await C.encryptRecord(C.PLAIN, rid, { k, v: pe.v, t: pe.t, dev: pe.dev, sv: SCHEMA_VERSION });
      if (blob.length > BLOB_MAX) continue;
      part.push({ k, pe, rec: { rid, t: pe.t, dev: pe.dev, blob } });
    }
    if (!part.length) continue;
    let res = null;
    for (let attempt = 0; attempt < 3 && part.length; attempt++) {
      try { res = await I().authed('POST', `/api/sync/push?space=${encodeURIComponent(desc.id)}`, { records: part.map((x) => x.rec) }); break; } catch (e) {
        const m = e?.status === 400 && /records\[(\d+)\]/.exec(e.message || '');
        if (!m) throw e;
        // Refused: dropped from the outbox; the profile is rebuilt from the account's copy.
        const bad = part.splice(Number(m[1]), 1)[0];
        if (bad) await editSpace(desc.id, (x) => { if (x && x.pending[bad.k]?.t === bad.pe.t) { delete x.pending[bad.k]; return x; } return undefined; });
      }
    }
    c.alive();
    if (!res) continue;
    const stale = new Set(Array.isArray(res.stale) ? res.stale : []);
    await editSpace(desc.id, (x, os) => {
      if (!x) return undefined;
      const pids = new Set();
      for (const { k, pe, rec } of part) {
        const cur = x.pending[k];
        if (!cur || cur.t !== pe.t || cur.dev !== pe.dev) continue;
        delete x.pending[k];
        if (!stale.has(rec.rid)) x.recs[k] = { v: pe.v, t: pe.t, dev: pe.dev, w: x.kind === 'own' ? null : c.keys.accountId, sv: SCHEMA_VERSION };
        else { x.full = x.full || false; }
        const p = x.kind === 'acct' ? S.parseKey(k) : null;
        if (p) pids.add(p.pid);
      }
      if (x.kind === 'acct' && x.pulled && pids.size) rebuild(x, os, pids);
      return x;
    });
  }
}
