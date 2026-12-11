// The household view and reading household-space and other-account records.
import { RETIRED_SETTINGS, SCHEMA_VERSION } from '../store.js';
import * as C from '../syncCrypto.js';
import * as S from '../sync.js';
import { I, ID_RE, PUB_RE, ROLES, SECRET_RE, fail, hput, isObj, serial, set_view } from './core.js';
import { granteeOk, seenPubs, trustRec, wrapTo } from './trust.js';
import { famNorm } from './family.js';

// ---------- household view ----------
export async function fetchView() {
  const r = await I().authed('GET', '/api/household');
  const h = isObj(r.household) ? r.household : null;
  set_view(h);
  I().patchState((x) => ({ hhView: h, hh: h ? { ...(x.hh || {}), id: h.id, role: h.role, spaces: h.spaces } : x.hh }));
  if (h) await serial(() => hput('people', 'view', h)).catch(() => {});
  return h;
}
export const keyringInfo = (h, kr) => (h?.keyrings || []).find((k) => k.id === kr) || null;
export const membersAfter = (h, fn) => fn((h.members || []).map((m) => ({ ...m })));
export function entitled(kr, members) {
  const owners = members.filter((m) => m.role === 'owner').map((m) => m.accountId);
  if (kr.startsWith('hk:')) return members.map((m) => m.accountId);
  if (kr.startsWith('ok:')) return owners;
  return members.some((m) => m.accountId === kr) ? [...new Set([kr, ...owners])] : [kr];
}
/** A rotation of keyring `kr` (from `fromEpoch`), granted to exactly `grantees` (each verified). → { rot, es, epoch }. */
export async function makeRotation(keys, kr, fromEpoch, grantees, trusted) {
  const es = C.newEpochSecret();
  const e = fromEpoch + 1;
  const grants = [];
  for (const g of grantees) {
    const pub = g === keys.accountId ? keys.pub : granteeOk(kr, g, trusted) ? trusted[g].pub : null;
    if (!pub) { es.fill(0); fail('UNVERIFIED', 'Couldn’t verify everyone in the household, so no new keys were made.', { accountId: g }); }
    const w = await wrapTo(keys, g, pub, kr, e, es);
    grants.push({ grantee: g, wrapped: w.wrapped });
  }
  return { rot: { keyring: kr, fromEpoch, grants }, es, epoch: e, mine: grantees.includes(keys.accountId) };
}
export async function keepRotations(made) {
  for (const m of made) { if (m.mine) await S.storeKeyringEpoch(m.rot.keyring, m.epoch, m.es); m.es.fill(0); }
}
export const dropRotations = (made) => made.forEach((m) => m.es.fill(0));

// ---------- household-space and other-account records ----------
export function newSpace(desc) { return { id: desc.id, kind: desc.kind, keyring: desc.keyring, aid: desc.aid || null, cursor: 0, full: true, pulled: false, recs: {}, pending: {} }; }
function validHh(kind, k, v) {
  if (v === null) return /^(roster|inv)\//.test(k);
  if (/^roster\/[A-Za-z0-9_-]{22}$/.test(k)) return isObj(v) && PUB_RE.test(v.pub || '') && ROLES.has(v.role);
  if (kind === 'items' && k === 'meta') return isObj(v) && typeof v.name === 'string' && v.name.length <= 40;
  if (kind === 'owners' && /^inv\/[A-Za-z0-9_-]{22}$/.test(k)) return isObj(v) && SECRET_RE.test(v.secret || '') && ROLES.has(v.role) && (v.by === undefined || ID_RE.test(v.by));
  return false;
}
/** Decrypt pulled rows of a space under its keyring's epochs. → { recs: [{ k, v, t, dev, w, sv }], noKeys, skipped, maxSv }. */
export async function decryptRows(rows, keyring, kind, aid = null, known = null, cur = 0, ownKeys = null) {
  const kr = await C.loadKeyring(keyring);
  const out = [];
  let noKeys = 0, skipped = 0, maxSv = 0, verified = null;
  for (const r of rows) {
    if (!r || typeof r.rid !== 'string' || typeof r.blob !== 'string' || r.private) continue;
    const e = Number.isSafeInteger(r.epoch) ? r.epoch : 0;
    const ek = e === 0 && ownKeys ? ownKeys : kr?.epochs?.[e]; // the own account's epoch 0 = its dataKey keys
    if (!ek) { noKeys++; continue; }
    const rec = await C.decryptRecord(ek.encKey, r.rid, r.blob);
    if (!rec || typeof rec.k !== 'string' || rec.t !== r.t || rec.dev !== r.dev || (await C.ridOf(ek.macKey, rec.k)) !== r.rid) { skipped++; continue; }
    if (Number.isInteger(rec.sv) && rec.sv > SCHEMA_VERSION) { maxSv = Math.max(maxSv, rec.sv); continue; }
    const v0 = rec.v === undefined ? null : rec.v;
    let v = v0;
    if (kind === 'own') {
      // The own account's rows, read here only for the family records (stage 3): the rest is js/sync.js's.
      if (!rec.k.startsWith('fam/')) continue;
      const f = famNorm(rec.k, v0, rec.sv);
      if (!f.ok) { skipped++; continue; }
      v = f.v;
    } else if (kind === 'acct' && rec.k.startsWith('fam/')) {
      if (typeof r.writer === 'string' && r.writer && r.writer !== aid && !I().ownerWritable(rec.k)) continue;
      const f = famNorm(rec.k, v0, rec.sv);
      if (!f.ok) { skipped++; continue; }
      v = f.v;
    } else if ((kind === 'items' && rec.k.startsWith('item/')) || (kind === 'done' && /^(done|person)\//.test(rec.k))) {
      const f = famNorm(rec.k, v0, rec.sv);
      if (!f.ok) { skipped++; continue; }
      v = f.v;
    } else if (kind === 'acct') {
      if (rec.k.startsWith('acct/')) continue; // never shown, never written by owners
      // As on the account's own devices (Stage 1 as built #16): another writer's row counts only for the kinds owners edit.
      if (typeof r.writer === 'string' && r.writer && r.writer !== aid && !I().ownerWritable(rec.k)) continue;
      const p = S.parseKey(rec.k);
      if (!p || p.kind === 'bible') { if (!p) skipped++; continue; }
      if (p.kind === 'set' && RETIRED_SETTINGS.has(p.id)) continue; // a removed setting (2.2.0): ignored, not skipped
      const val = S.validateValue(p, v0, rec.sv);
      if (!val.ok) { skipped++; continue; }
      v = val.v;
    } else if (!validHh(kind, rec.k, v0)) { skipped++; continue; }
    else if (e < cur && /^(roster|inv)\//.test(rec.k) && !sameRec(known?.[rec.k], rec)) {
      // QA M3: see sameRec. Exception (QA L2): a roster row of an older epoch whose key is exactly what this account already
      // verified for that person (trust record or a key seen before) is taken, so rows that were never compacted don't leave
      // the household "Couldn't verify" forever. Its role never goes up: the verified record's role wins (seen only: member).
      const m = /^roster\/(.+)$/.exec(rec.k);
      if (!m || !v0) continue;
      verified ??= { trusted: trustRec()?.trusted || {}, seen: await seenPubs() };
      const tv = verified.trusted[m[1]];
      const vpub = tv?.pub || verified.seen[m[1]];
      if (!vpub || v0.pub !== vpub) continue;
      const vrole = tv && ROLES.has(tv.role) ? tv.role : 'member';
      v = { ...v0, role: v0.role === vrole ? v0.role : vrole };
    }
    out.push({ k: rec.k, v, t: rec.t, dev: rec.dev, w: typeof r.writer === 'string' ? r.writer : null, sv: Number.isInteger(rec.sv) ? rec.sv : SCHEMA_VERSION, epoch: e, rid: r.rid });
  }
  return { recs: out, noKeys, skipped, maxSv };
}
/**
 * A roster or invite row of an older epoch is taken only when this device already had exactly it (same t, dev) before
 * the newer epoch arrived (Stage 2 as built #16): someone removed still holds the old keys and must not plant a ghost or
 * swap a key under them. Compaction re-encrypts only such known rows.
 */
const sameRec = (a, rec) => !!a && a.t === rec.t && a.dev === rec.dev;
export async function pullSpace(spaceId, since) {
  const all = [];
  let seq = since, epoch = 0, rotateDue = false, oldRows = 0;
  for (let page = 0; page < 10000; page++) {
    const r = await I().authed('GET', `/api/sync/pull?space=${encodeURIComponent(spaceId)}&since=${seq}&limit=1000&epochs=1`);
    if (Number.isSafeInteger(r.epoch) && r.epoch >= 0) epoch = r.epoch;
    rotateDue = r.rotateDue === true; oldRows = Number.isSafeInteger(r.oldRows) ? r.oldRows : 0;
    if (Array.isArray(r.records)) all.push(...r.records);
    if (!Number.isSafeInteger(r.seq) || r.seq < seq) throw new Error('Bad answer from the server');
    seq = r.seq;
    if (!r.more) break;
  }
  return { rows: all, seq, epoch, rotateDue, oldRows };
}
export const newerRec = (a, b) => I().newer(a.t, a.dev, b.t, b.dev);
