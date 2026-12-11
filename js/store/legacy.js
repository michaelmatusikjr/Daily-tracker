// Data written by an older (pre-1.3) tab after the upgrade.
import { BASELINE_KEY, LEGACY_KEY, dataKey } from './schema.js';
import { migrate, normalize } from './normalize.js';
import { emit, hashStr, index, isLive, loadFailure, lsGet, lsSet, save, saveIndex, set_state, state } from './runtime.js';
import { addProfile, getActiveProfile, readProfileState } from './profiles.js';

// ---------- Data written by an older (pre-1.3) tab after the upgrade ----------
/** Legacy data that appeared after migration (an old tab kept writing it), or null. */
export function pendingLegacy() {
  let raw = null;
  try { raw = lsGet(LEGACY_KEY); } catch { return null; }
  if (raw === null) return null;
  if (index.migratedLegacy && index.migratedLegacy.hash === hashStr(raw)) {
    try { localStorage.removeItem(LEGACY_KEY); } catch { /* ignore */ } // already moved; leftover copy
    return null;
  }
  return { raw };
}

const strip = (x) => {
  if (x === undefined || x === null) return x;
  // Bookkeeping fields aren't user changes (createdAt is filled in when old data lacks it).
  const { updatedAt, order, createdAt, ...rest } = x; void updatedAt; void order; void createdAt;
  return JSON.stringify(rest);
};
const same = (a, b) => strip(a) === strip(b);

/**
 * Three-way merge of one value: base = as migrated, leg = old tab now, cur = this version now.
 * - old tab didn't change it → keep ours (including a local deletion / un-check)
 * - old tab changed it → take theirs, unless we changed it too after the upgrade (newer wins)
 * - old tab deleted it → delete, unless we changed it locally
 * Returns the value to keep, or undefined to drop it.
 */
function merge3(base, leg, cur, since) {
  if (same(leg, base)) return cur;
  if (leg === undefined) return cur !== undefined && !same(cur, base) ? cur : undefined;
  if (cur !== undefined && !same(cur, base) && (cur.updatedAt || 0) > since) return cur; // both changed: ours is newer
  return leg;
}

function mergeList(baseList, legList, curList, since) {
  const B = new Map((baseList || []).map((x) => [x.id, x]));
  const L = new Map(legList.map((x) => [x.id, x]));
  const C = new Map(curList.map((x) => [x.id, x]));
  const ids = [...new Set([...curList.map((x) => x.id), ...legList.map((x) => x.id), ...B.keys()])];
  const out = [];
  for (const id of ids) {
    const v = merge3(B.get(id), L.get(id), C.get(id), since);
    if (v !== undefined) out.push(v === L.get(id) && v !== C.get(id) ? { ...v, ...(C.get(id)?.order !== undefined ? { order: C.get(id).order } : {}), updatedAt: Date.now() } : v);
  }
  return out;
}

/** Three-way map merge for { key: value } (habit logs per habit, journal per date). */
function mergeMap(base, leg, cur, since, wrap = (v) => v) {
  const out = {};
  for (const k of new Set([...Object.keys(cur), ...Object.keys(leg), ...Object.keys(base)])) {
    const v = merge3(wrap(base[k]), wrap(leg[k]), wrap(cur[k]), since);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/**
 * Merge older-version data into a profile's data. With a baseline (the data as it was moved at
 * the upgrade) this is a true three-way merge: local deletions and un-checks stay, and deletions
 * made in the old tab are applied. Without one (upgraded before 1.3.2) nothing in the baseline is
 * known, so additions and old-tab edits come in and deletions are not applied.
 */
export function mergeLegacyInto(cur, leg, since, base = null) {
  const b = base || { tasks: [], habits: [], categories: [], logs: {}, journal: {} };
  const out = JSON.parse(JSON.stringify(cur));
  out.tasks = mergeList(b.tasks, leg.tasks, out.tasks, since);
  out.habits = mergeList(b.habits, leg.habits, out.habits, since);
  out.categories = mergeList(b.categories, leg.categories, out.categories, since);
  // Habit logs: per habit, per day, same three-way rule (values wrapped so "absent" is undefined).
  const box = (v) => (v === undefined ? undefined : { v });
  const hids = new Set([...Object.keys(out.logs), ...Object.keys(leg.logs), ...Object.keys(b.logs)]);
  for (const hid of hids) {
    const m = mergeMap(b.logs[hid] || {}, leg.logs[hid] || {}, out.logs[hid] || {}, since, box);
    out.logs[hid] = Object.fromEntries(Object.entries(m).map(([d, x]) => [d, x.v]));
    // A day the old tab changed is no longer an automatic (workout-link) check.
    if (out.autoHabit?.[hid]) for (const d of Object.keys(out.autoHabit[hid])) if (out.logs[hid][d] !== (cur.logs[hid] || {})[d]) delete out.autoHabit[hid][d];
  }
  out.journal = mergeMap(b.journal, leg.journal, out.journal, since);
  return normalize(out);
}

/** action: 'merge' (into targetId), 'add' (new profile) or 'discard'. Returns a short result message. */
/** The profile older-version changes belong to: the one the old data was moved into, if it still exists. */
export function legacyTargetProfile() {
  const id = index.migratedLegacy?.profileId;
  return index.profiles.find((p) => p.id === id) || getActiveProfile();
}

export function resolveLegacy(action, targetId = legacyTargetProfile()?.id) {
  const pending = pendingLegacy();
  if (!pending) return 'Nothing to do';
  const done = () => {
    // `at` moves forward: later merges treat edits made after this point as "ours, newer".
    index.migratedLegacy = { ...(index.migratedLegacy || {}), hash: hashStr(pending.raw), length: pending.raw.length, at: Date.now() + 1 };
    saveIndex();
    // What we just handled becomes the new baseline, in case the old tab writes again.
    try { localStorage.setItem(BASELINE_KEY, pending.raw); } catch { /* ignore */ }
    try { localStorage.removeItem(LEGACY_KEY); } catch { /* ignore */ }
  };
  if (action === 'discard') { done(); return 'Discarded'; }
  let leg;
  try { leg = migrate(JSON.parse(pending.raw)); } catch {
    if (action === 'add') { const id = addProfile({ name: 'Older version', raw: pending.raw }); if (id) done(); return id ? 'Added' : 'Storage full'; }
    return 'Unreadable';
  }
  if (action === 'add') {
    leg.settings.onboarded = true;
    const id = addProfile({ name: 'Older version', data: leg });
    if (id) done();
    return id ? 'Added' : 'Storage full';
  }
  const since = index.migratedLegacy?.at || 0;
  const cur = isLive(targetId) ? (loadFailure ? null : state) : readProfileState(targetId);
  if (!cur) return 'Unreadable';
  let base = null;
  try { const raw = lsGet(BASELINE_KEY); base = raw ? migrate(JSON.parse(raw)) : null; } catch { base = null; }
  const merged = mergeLegacyInto(cur, leg, since, base);
  if (isLive(targetId)) { set_state(merged); if (!save()) return 'Storage full'; emit(); }
  else if (!lsSet(dataKey(targetId), JSON.stringify(merged))) return 'Storage full';
  done();
  return 'Merged';
}
