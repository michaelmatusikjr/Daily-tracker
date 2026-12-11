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
 * Re-assert passed-over rows (Stage 1 as built #22, after QA M2): for each row another writer put on a key that owners may
 * not write (meta / its tombstone, settings, journal, …), this device marks its OWN shadow entry for that key pending with
 * t = row.t + 1, so its current value (or deletion) is uploaded again and wins (latest edit wins). Only when the row is newer
 * than that entry and the device has a shadow entry for the key; otherwise nothing: no data is invented, nothing deleted, and the
 * other writer's row is neither applied nor removed. `acct/*` rows are never re-asserted (no shadow entry exists; the register
 * key lives in the account-private record). Returns the number of entries marked.
 */
export function reassertPassed(incoming, shadows, res, dev) {
  let n = 0;
  if (!incoming?.passed) return n;
  for (const [k, row] of incoming.passed) {
    const p = parseKey(k);
    const sh = p && shadows.get(p.pid);
    const e = sh && sh[k];
    if (!e || (res.dropped && res.dropped.has(p.pid))) continue;
    // Only when the other writer's row is newer than this device's own entry (its own newer edit already wins on the
    // server, and a full pull must not repeat the push): then t = row.t + 1 (no "now": nothing to repeat next time).
    if (!newer(row.t, row.dev, e[1], e[2])) continue;
    e[1] = row.t + 1; e[2] = dev; e[3] = 1; // a tombstone entry (e[0] === null: deleted here) is re-asserted too
    res.dirty.add(p.pid); n++;
  }
  return n;
}

/**
 * Whether this device may start a household action that wraps or exposes the own keyring (create, accept, grants of the own
 * keyring; Stage 1 as built #22, QA H2). Needs: server 1.9.0, the private keys on this device, a full pull with them completed
 * (`privPulled` = the keys' `check`, set only by a complete full pull decrypted with the private keys), and the register key off the shared keys (`legacyRk` null).
 * Resolves `{ ok: true }` or `{ ok: false, reason }`.
 */
export async function householdReady() {
  // Stage 2 must run this guard and the create / accept / own-keyring grant call under the same withLock (no gap between).
  const s0 = readState();
  const stored = await C.loadKeys().catch(() => null); // fresh from storage: another path may have saved the private keys since the cache was filled
  const ok = await householdApi();
  const s = readState(); // state may have moved during the awaits: everything is checked on this copy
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
 * Compaction of one older-epoch row (Stage 1 as built #5 / #22): the push record for the current epoch's keys. A shared
 * `acct/registerKey` row is NOT re-encrypted: it becomes a tombstone (v null, t = max(now, old t + 1)) under the current
 * epoch with `replaces` = the old rid. Any other key returns null (the caller re-encrypts its decrypted value as usual).
 * `old` = { rid, t, k }. Not wired into a compaction run yet (stage 2 builds it).
 */
export async function compactionRegisterKeyTombstone(keys, ek, old, dev, now = Math.round(serverNow())) {
  if (!old || old.k !== ACCT_REGISTER_KEY || typeof old.rid !== 'string') return null;
  const rid = await ridUnder(keys, ek, ACCT_REGISTER_KEY);
  if (rid === old.rid) return null; // same epoch: an ordinary tombstone push, nothing to replace
  const t = Math.max(now, (Number.isFinite(old.t) ? old.t : 0) + 1);
  const blob = await C.encryptRecord(ek.encKey, rid, { k: ACCT_REGISTER_KEY, v: null, t, dev, sv: SCHEMA_VERSION });
  return { rid, t, dev, blob, replaces: old.rid };
}

/** Record keys another account (an owner) may write into this one (SYNC.md › Households: what an owner's device writes). */
export function ownerWritable(k) {
  if (typeof k !== 'string') return false;
  if (k.startsWith('fam/')) return true;
  const p = parseKey(k);
  return !!p && (p.kind === 'task' || p.kind === 'habit' || p.kind === 'log');
}

/**
 * The account's register key: take it when it is newer than this device's (latest edit wins; the
 * key keeps its edit time). `rkp` is the newest private record (t, dev) known to be in the account.
 */
export function applyAcct(incoming) {
  // The legacy shared record (before 1.37): remembered until this device has tombstoned it (pushPending).
  if (incoming.legacy) patchState({ legacyRk: incoming.legacy.v !== null ? [incoming.legacy.t, incoming.legacy.dev, incoming.legacy.epoch] : null });
  const priv = incoming.acctPriv, old = incoming.acct;
  const acct = priv && (!old || !newer(old.t, old.dev, priv.t, priv.dev)) ? priv : old || null;
  if (!acct) return;
  const s = readState();
  if (s.invited) return; // an invited account never takes a register key from its records
  // `rkp` = the newest private record known to be in the account (a legacy one never counts: it must move).
  if (priv && (!s.rkp || newer(priv.t, priv.dev, s.rkp[0], s.rkp[1]))) patchState({ rkp: [priv.t, priv.dev] });
  // `rk` = the same for the shared record, used only while the server is older than 1.9.0 (pushPending).
  if (old && (!s.rk || newer(old.t, old.dev, s.rk[0], s.rk[1]))) patchState({ rk: [old.t, old.dev] });
  const mine = registerKeyMeta();
  if (!mine.key && !mine.t) { applyRegisterKey(acct.v, acct.t, acct.dev); return; }
  if (newer(acct.t, acct.dev, mine.t, mine.dev)) applyRegisterKey(acct.v, acct.t, acct.dev);
}

/**
 * The household trust record (private, acct/hh/trust): `hhTrust` = { v, t, dev } in state, latest edit wins. A local edit
 * waiting to be pushed (`hhTrustOut`) that is older than what arrived is dropped (the newer one is taken instead).
 */
export function applyHhTrust(incoming) {
  const r = incoming.hhTrust;
  if (!r) return;
  const s = readState();
  const cur = s.hhTrust;
  if (cur && !newer(r.t, r.dev, cur.t, cur.dev)) return;
  const out = s.hhTrustOut && !newer(r.t, r.dev, s.hhTrustOut.t, s.hhTrustOut.dev) ? s.hhTrustOut : null;
  patchState({ hhTrust: { v: r.v, t: r.t, dev: r.dev }, hhTrustOut: out });
}
/** The Household tab choices (private, acct/hh/show and acct/hh/hidden): `hhPrefs[name]` = { v, t, dev }, latest edit wins; an own edit not pushed yet (`hhPrefsOut[name]`) older than what arrived is dropped. */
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
/** The Household tab choices: { show: [{aid}] | null, hidden: [ref] | null, watches: [watch] | null, follow: [{t,id,on,kinds}] | null, order: [account id] | null } (null = never set). */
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
/** Edit one choice on this device (name 'show' | 'hidden' | 'watches' | 'follow' | 'thanked'; v an array, or null to clear): pushed as a private record by the next cycle. */
export function setHhPref(name, v) {
  if (!HH_PREFS[name]) return null;
  const s = readState();
  const prevT = Math.max(s.hhPrefs?.[name]?.t || 0, s.hhPrefsOut?.[name]?.t || 0);
  const rec = { v, t: nextT([null, prevT]), dev: deviceId() };
  patchState({ hhPrefs: { ...(s.hhPrefs || {}), [name]: rec }, hhPrefsOut: { ...(s.hhPrefsOut || {}), [name]: rec } });
  scheduleSync();
  return rec;
}
/** Household trust record edit on this device (js/household.js): pushed as a private record by the next cycle. */
export function setHhTrust(v) {
  const s = readState();
  const prevT = Math.max(s.hhTrust?.t || 0, s.hhTrustOut?.t || 0);
  const rec = { v, t: nextT([null, prevT]), dev: deviceId() };
  patchState({ hhTrust: rec, hhTrustOut: rec });
  return rec;
}
