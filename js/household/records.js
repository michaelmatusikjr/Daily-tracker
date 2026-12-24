// The household view; reading household-space and other-account records.
import { RETIRED_SETTINGS, SCHEMA_VERSION } from '../store.js';
import * as C from '../syncCrypto.js';
import * as S from '../sync.js';
import { I, hput, isObj, serial, set_view } from './core.js';
import { famNorm } from './family.js';

// ---------- household view ----------
export const askView = (opts) => I().authed('GET', '/api/household', undefined, opts);
export async function fetchView(answer = askView()) {
  const r = await answer;
  const h = isObj(r.household) ? r.household : null;
  set_view(h);
  I().patchState((x) => ({ hhView: h, hh: h ? { ...(x.hh || {}), id: h.id, role: h.role, spaces: h.spaces } : x.hh }));
  if (h) await serial(() => hput('people', 'view', h)).catch(() => {});
  return h;
}
export const ownersNow = async (h) => new Set((h?.members || []).filter((m) => m.role === 'owner').map((m) => m.accountId));

// ---------- household-space and other-account records ----------
export function newSpace(desc) { return { id: desc.id, kind: desc.kind, aid: desc.aid || null, cursor: 0, full: true, pulled: false, recs: {}, pending: {} }; }
/** Every kind of row in the done space; any other is neither sent nor read. */
export const DONE_ROWS = /^(done|person|ask|hask|hoff|did|away|wk)\//;
function validHh(kind, k, v) {
  return kind === 'items' && k === 'meta' && isObj(v) && typeof v.name === 'string' && v.name.length <= 40;
}
/** Rows of a space, as records the household code takes; old roster and invite rows (before 3.0) are passed over. */
export async function readRows(rows, kind, aid = null) {
  const out = [];
  let skipped = 0, maxSv = 0;
  for (const r of rows) {
    if (!r || typeof r.rid !== 'string' || typeof r.blob !== 'string' || r.private) continue;
    const rec = await C.decryptRecord(C.PLAIN, r.rid, r.blob);
    if (!rec || typeof rec.k !== 'string' || rec.t !== r.t || rec.dev !== r.dev || (await C.ridOf(C.PLAIN, rec.k)) !== r.rid) { skipped++; continue; }
    if (Number.isInteger(rec.sv) && rec.sv > SCHEMA_VERSION) { maxSv = Math.max(maxSv, rec.sv); continue; }
    const v0 = rec.v === undefined ? null : rec.v;
    let v = v0;
    if (kind === 'own') {
      if (!rec.k.startsWith('fam/')) continue;
      const f = famNorm(rec.k, v0, rec.sv);
      if (!f.ok) { skipped++; continue; }
      v = f.v;
    } else if (kind === 'acct' && rec.k.startsWith('fam/')) {
      if (typeof r.writer === 'string' && r.writer && r.writer !== aid && !I().ownerWritable(rec.k)) continue;
      const f = famNorm(rec.k, v0, rec.sv);
      if (!f.ok) { skipped++; continue; }
      v = f.v;
    } else if ((kind === 'items' && rec.k.startsWith('item/')) || (kind === 'done' && DONE_ROWS.test(rec.k))) {
      const f = famNorm(rec.k, v0, rec.sv);
      if (!f.ok) { skipped++; continue; }
      v = f.v;
    } else if (kind === 'acct') {
      if (rec.k.startsWith('acct/')) continue;
      // Another writer's row counts only for the kinds owners edit.
      if (typeof r.writer === 'string' && r.writer && r.writer !== aid && !I().ownerWritable(rec.k)) continue;
      const p = S.parseKey(rec.k);
      if (!p || p.kind === 'bible') { if (!p) skipped++; continue; }
      if (p.kind === 'set' && RETIRED_SETTINGS.has(p.id)) continue;
      const val = S.validateValue(p, v0, rec.sv);
      if (!val.ok) { skipped++; continue; }
      v = val.v;
    } else if (/^(roster|inv)\//.test(rec.k)) continue;
    else if (!validHh(kind, rec.k, v0)) { skipped++; continue; }
    out.push({ k: rec.k, v, t: rec.t, dev: rec.dev, w: typeof r.writer === 'string' ? r.writer : null, sv: Number.isInteger(rec.sv) ? rec.sv : SCHEMA_VERSION, rid: r.rid });
  }
  return { recs: out, skipped, maxSv };
}
export async function pullSpace(spaceId, since, opts) {
  const all = [];
  let seq = since;
  for (let page = 0; page < 10000; page++) {
    const r = await I().authed('GET', `/api/sync/pull?space=${encodeURIComponent(spaceId)}&since=${seq}&limit=1000`, undefined, opts);
    if (Array.isArray(r.records)) all.push(...r.records);
    if (!Number.isSafeInteger(r.seq) || r.seq < seq) throw new Error('Bad answer from the server');
    seq = r.seq;
    if (!r.more) break;
  }
  return { rows: all, seq };
}
export const newerRec = (a, b) => I().newer(a.t, a.dev, b.t, b.dev);
