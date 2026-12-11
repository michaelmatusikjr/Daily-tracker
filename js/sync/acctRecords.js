// Account-private records (register key, household trust and preferences) and re-asserting passed-over rows.
import { SCHEMA_VERSION } from '../store.js';
import { applyRegisterKey, registerKeyMeta } from '../push.js';
import * as C from '../syncCrypto.js';
import { ACCT_REGISTER_KEY, HH_PREFS, deviceId, newer, patchState, readState } from './state.js';
import { serverNow } from './api.js';
import { parseKey } from './flatten.js';
import { ridUnder } from './shadows.js';
import { scheduleSync } from './cycle.js';
import { nextT } from './diff.js';
import { householdApi } from './keys.js';

/**
 * For each passed-over row on a key owners may not write, mark this device's own shadow entry pending with
 * t = row.t + 1, so its value (or deletion) uploads again and wins. Only when the row is newer and an entry exists:
 * no data is invented or deleted, and the other row is neither applied nor removed. Never acct/*. Returns the count.
 */
export function reassertPassed(incoming, shadows, res, dev) {
  let n = 0;
  if (!incoming?.passed) return n;
  for (const [k, row] of incoming.passed) {
    const p = parseKey(k);
    const sh = p && shadows.get(p.pid);
    const e = sh && sh[k];
    if (!e || (res.dropped && res.dropped.has(p.pid))) continue;
    // An own newer entry already wins on the server, and a full pull must not repeat the push.
    if (!newer(row.t, row.dev, e[1], e[2])) continue;
    e[1] = row.t + 1; e[2] = dev; e[3] = 1; // a tombstone entry is re-asserted too
    res.dirty.add(p.pid); n++;
  }
  return n;
}

/**
 * May this device wrap or expose the own keyring (create, accept, own-keyring grants)? Needs server 1.9.0, the
 * private keys, a complete full pull with them (`privPulled`), and the register key off the shared keys.
 * Resolves { ok: true } or { ok: false, reason }.
 */
export async function householdReady() {
  // Callers run this guard and the create / accept / grant call under the same withLock.
  const s0 = readState();
  const stored = await C.loadKeys().catch(() => null); // fresh from storage: another path may have saved the private keys
  const ok = await householdApi();
  const s = readState(); // state may have moved during the awaits
  if (!s.token || !s.accountId || s.token !== s0.token || s.accountId !== s0.accountId) return { ok: false, reason: 'NOT_SIGNED_IN' };
  const keys = stored && stored.accountId === s.accountId ? stored : null;
  if (!keys) return { ok: false, reason: 'NOT_SIGNED_IN' };
  if (s.locked || s.paused) return { ok: false, reason: 'LOCKED_OR_PAUSED' };
  if (!ok) return { ok: false, reason: 'SERVER_TOO_OLD' };
  if (!keys.pEnc || !keys.pMac) return { ok: false, reason: 'NO_PRIVATE_KEYS' };
  if (!keys.check || s.privPulled !== keys.check || s.skipped) return { ok: false, reason: 'NOT_PULLED', ...(s.skipped ? { skipped: true } : {}) };
  if (s.legacyRk) return { ok: false, reason: 'LEGACY_REGISTER_KEY' };
  return { ok: true };
}

/**
 * Compaction of one older-epoch row: a shared `acct/registerKey` row becomes a tombstone under the current epoch
 * (t = max(now, old t + 1), `replaces` = old rid), never re-encrypted. Other keys: null. Not wired into a compaction run yet.
 */
export async function compactionRegisterKeyTombstone(keys, ek, old, dev, now = Math.round(serverNow())) {
  if (!old || old.k !== ACCT_REGISTER_KEY || typeof old.rid !== 'string') return null;
  const rid = await ridUnder(keys, ek, ACCT_REGISTER_KEY);
  if (rid === old.rid) return null;
  const t = Math.max(now, (Number.isFinite(old.t) ? old.t : 0) + 1);
  const blob = await C.encryptRecord(ek.encKey, rid, { k: ACCT_REGISTER_KEY, v: null, t, dev, sv: SCHEMA_VERSION });
  return { rid, t, dev, blob, replaces: old.rid };
}

/** Keys an owner's account may write into this one (docs/sync/households-model.md). */
export function ownerWritable(k) {
  if (typeof k !== 'string') return false;
  if (k.startsWith('fam/')) return true;
  const p = parseKey(k);
  return !!p && (p.kind === 'task' || p.kind === 'habit' || p.kind === 'log');
}

/** Take the account's register key when newer than this device's (latest edit wins; the key keeps its time). */
export function applyAcct(incoming) {
  // The legacy shared record: remembered until this device has tombstoned it.
  if (incoming.legacy) patchState({ legacyRk: incoming.legacy.v !== null ? [incoming.legacy.t, incoming.legacy.dev, incoming.legacy.epoch] : null });
  const priv = incoming.acctPriv, old = incoming.acct;
  const acct = priv && (!old || !newer(old.t, old.dev, priv.t, priv.dev)) ? priv : old || null;
  if (!acct) return;
  const s = readState();
  if (s.invited) return; // an invited account never takes a register key from its records
  // A legacy record never counts for `rkp`: it must move.
  if (priv && (!s.rkp || newer(priv.t, priv.dev, s.rkp[0], s.rkp[1]))) patchState({ rkp: [priv.t, priv.dev] });
  // `rk`: the same for the shared record, used only with a server older than 1.9.0.
  if (old && (!s.rk || newer(old.t, old.dev, s.rk[0], s.rk[1]))) patchState({ rk: [old.t, old.dev] });
  const mine = registerKeyMeta();
  if (!mine.key && !mine.t) { applyRegisterKey(acct.v, acct.t, acct.dev); return; }
  if (newer(acct.t, acct.dev, mine.t, mine.dev)) applyRegisterKey(acct.v, acct.t, acct.dev);
}

/** Latest edit wins; a local edit not pushed yet that is older than what arrived is dropped. */
export function applyHhTrust(incoming) {
  const r = incoming.hhTrust;
  if (!r) return;
  const s = readState();
  const cur = s.hhTrust;
  if (cur && !newer(r.t, r.dev, cur.t, cur.dev)) return;
  const out = s.hhTrustOut && !newer(r.t, r.dev, s.hhTrustOut.t, s.hhTrustOut.dev) ? s.hhTrustOut : null;
  patchState({ hhTrust: { v: r.v, t: r.t, dev: r.dev }, hhTrustOut: out });
}
/** Latest edit wins; an own edit not pushed yet that is older than what arrived is dropped. */
export function applyHhPrefs(incoming) {
  const r = incoming.hhPrefs;
  if (!r) return;
  for (const name of Object.keys(HH_PREFS)) {
    const x = r[name];
    if (!x) continue;
    const s = readState();
    const cur = (s.hhPrefs || {})[name];
    if (cur && !newer(x.t, x.dev, cur.t, cur.dev)) continue;
    const outs = { ...(s.hhPrefsOut || {}) };
    if (outs[name] && newer(x.t, x.dev, outs[name].t, outs[name].dev)) delete outs[name];
    patchState({ hhPrefs: { ...(s.hhPrefs || {}), [name]: { v: x.v, t: x.t, dev: x.dev } }, hhPrefsOut: outs });
  }
}
/** null = never set. */
export function getHhPrefs() {
  const p = readState().hhPrefs || {};
  const cap = (v, ok) => (Array.isArray(v) ? v.filter(ok).slice(0, 500) : null);
  const person = (x) => !!x && typeof x === 'object' && typeof x.aid === 'string' && x.aid.length > 0 && x.aid.length <= 80;
  const ref = (x) => typeof x === 'string' && x.length > 0 && x.length <= 300;
  const watch = (x) => !!x && typeof x === 'object' && typeof x.id === 'string' && x.id.length > 0 && x.id.length <= 64 && (x.scope === 'item' || x.scope === 'person');
  const fol = (x) => !!x && typeof x === 'object' && x.t === 'f' && typeof x.id === 'string' && x.id.length > 0 && x.id.length <= 40 && typeof x.on === 'boolean';
  const thx = (x) => !!x && typeof x === 'object' && typeof x.k === 'string' && x.k.length > 0 && x.k.length <= 120 && Number.isFinite(x.at);
  const aidStr = (x) => typeof x === 'string' && x.length > 0 && x.length <= 80;
  return { show: cap(p.show?.v, person), hidden: cap(p.hidden?.v, ref), watches: cap(p.watches?.v, watch), follow: cap(p.follow?.v, fol), order: cap(p.order?.v, aidStr), thanked: cap(p.thanked?.v, thx) };
}
/** v an array, or null to clear; pushed as a private record by the next cycle. */
export function setHhPref(name, v) {
  if (!HH_PREFS[name]) return null;
  const s = readState();
  const prevT = Math.max(s.hhPrefs?.[name]?.t || 0, s.hhPrefsOut?.[name]?.t || 0);
  const rec = { v, t: nextT([null, prevT]), dev: deviceId() };
  patchState({ hhPrefs: { ...(s.hhPrefs || {}), [name]: rec }, hhPrefsOut: { ...(s.hhPrefsOut || {}), [name]: rec } });
  scheduleSync();
  return rec;
}
export function setHhTrust(v) {
  const s = readState();
  const prevT = Math.max(s.hhTrust?.t || 0, s.hhTrustOut?.t || 0);
  const rec = { v, t: nextT([null, prevT]), dev: deviceId() };
  patchState({ hhTrust: rec, hhTrustOut: rec });
  return rec;
}
