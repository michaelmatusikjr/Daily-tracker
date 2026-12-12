// Account-private records (register key, household preferences) and re-asserting passed-over rows.
import { applyRegisterKey, registerKeyMeta } from '../push.js';
import { HH_PREFS, deviceId, newer, patchState, readState } from './state.js';
import { parseKey } from './flatten.js';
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
 * May this device create or join a household? Needs a current server, a complete full pull (`privPulled`, private
 * records included), and the register key off the shared record. Resolves { ok: true } or { ok: false, reason }.
 */
export async function householdReady() {
  // Callers run this guard and the create / accept / grant call under the same withLock.
  const s0 = readState();
  const ok = await householdApi();
  const s = readState(); // state may have moved during the awaits
  if (!s.token || !s.accountId || s.token !== s0.token || s.accountId !== s0.accountId) return { ok: false, reason: 'NOT_SIGNED_IN' };
  if (s.paused) return { ok: false, reason: 'LOCKED_OR_PAUSED' };
  if (!ok) return { ok: false, reason: 'SERVER_TOO_OLD' };
  if (s.privPulled !== 'plain' || s.skipped) return { ok: false, reason: 'NOT_PULLED', ...(s.skipped ? { skipped: true } : {}) };
  if (s.legacyRk) return { ok: false, reason: 'LEGACY_REGISTER_KEY' };
  return { ok: true };
}

export function ownerWritable(k) {
  if (typeof k !== 'string') return false;
  if (k.startsWith('fam/')) return true;
  const p = parseKey(k);
  return !!p && (p.kind === 'task' || p.kind === 'habit' || p.kind === 'log');
}

/** Take the account's register key when newer than this device's (latest edit wins; the key keeps its time). */
export function applyAcct(incoming) {
  // The legacy shared record: remembered until this device has tombstoned it.
  if (incoming.legacy) patchState({ legacyRk: incoming.legacy.v !== null ? [incoming.legacy.t, incoming.legacy.dev] : null });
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
