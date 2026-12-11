// The runtime store: the profile index, loading and saving, backups, listeners and other tabs' changes.
import { BASELINE_KEY, BASELINE_TTL, LEGACY_KEY, PROFILES_KEY, RETIRED_KEYS, SCHEMA_VERSION, dataKey, defaultState, lastDropped, set_lastDropped, uid, workoutHabitNotes } from './schema.js';
import { PROFILE_COLORS, isObj, migrate, normProfileMeta, str } from './normalize.js';
import { clearPlaceholder } from './profiles.js';

// ---- runtime store ----
export let state = defaultState();
export let ext = null; // { aid, pid, meta }
export let extBackend = null; // { load(aid, pid) → Promise<{ meta, data } | null>, save(aid, pid, state) → bool }
export const isLive = (id) => !ext && id === index.activeId;
let storageOk = true;
// If saved data can't be read we keep a backup and block saving until the user decides,
// so a bug or corrupted value never silently overwrites their data.
export let loadFailure = null; // { raw, backupKey, error }
// Profile index: { activeId, profiles, deleted: [ids], migratedLegacy: { profileId, hash, length, at } }
// `retired` (#151): { [pid]: { into, at, id, gone? } } profiles combined into another one (never reused; `gone` = undone).
export let index = { activeId: null, profiles: [], deleted: [], migratedLegacy: null, retired: {} };
const listeners = new Set();
const saveErrorListeners = new Set();
const saveOkListeners = new Set();

export function lsGet(k) { return localStorage.getItem(k); }
/** Erase this device: from now on nothing more is written (other windows and timers must not put erased data back). */
let frozen = null; // 'own': this window is erasing (writes are dropped quietly); 'other': another window is (writes fail, so the save-error path shows)
export const freezeStorage = (own = false) => { frozen = own ? 'own' : 'other'; };
// #151: another window is combining these profiles (dailyTracker:combine): saves to them fail visibly until it has written.
let frozenKeys = null;
export const freezeProfiles = (pids) => { frozenKeys = pids && pids.length ? new Set(pids.map((id) => dataKey(id))) : null; };
export function lsSet(k, v) {
  if (frozen === 'own') return true;
  if (frozenKeys && frozenKeys.has(k)) { storageOk = false; saveErrorListeners.forEach((l) => l(new Error('Combining profiles in another window'))); return false; }
  if (frozen === 'other') { storageOk = false; saveErrorListeners.forEach((l) => l(new Error('Erasing this device in another window'))); return false; }
  try {
    localStorage.setItem(k, v);
    if (!storageOk) { storageOk = true; saveOkListeners.forEach((l) => l()); }
    return true;
  } catch (e) {
    storageOk = false;
    saveErrorListeners.forEach((l) => l(e));
    return false;
  }
}

const canon = (v) => {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (isObj(v)) return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
};
/** Stable hash of a value (key order does not matter): the sync shadow's record hash. */
export const hashOf = (v) => hashStr(canon(v));

/** Small, stable string hash (FNV-1a) to recognise legacy data we've already moved. */
export function hashStr(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36) + ':' + str.length;
}

export function readStoredIndex() {
  let parsed = null;
  try { parsed = JSON.parse(lsGet(PROFILES_KEY) || 'null'); } catch { parsed = null; }
  if (!isObj(parsed) || !Array.isArray(parsed.profiles)) return null;
  const seen = new Set();
  return {
    activeId: parsed.activeId,
    profiles: parsed.profiles.map(normProfileMeta).filter((p) => p && !seen.has(p.id) && seen.add(p.id)),
    deleted: Array.isArray(parsed.deleted) ? parsed.deleted.filter((x) => typeof x === 'string').slice(-200) : [],
    migratedLegacy: isObj(parsed.migratedLegacy) ? parsed.migratedLegacy : null,
    retired: normRetired(parsed.retired),
  };
}
const PID_RE = /^[A-Za-z0-9_-]{1,40}$/;
export function normRetired(r) {
  const out = {};
  if (!isObj(r)) return out;
  for (const [pid, e] of Object.entries(r)) {
    if (!PID_RE.test(pid) || !isObj(e) || !PID_RE.test(e.into) || e.into === pid || !Number.isFinite(e.at)) continue;
    out[pid] = { into: e.into, at: e.at, id: typeof e.id === 'string' ? e.id.slice(0, 40) : '', ...(e.gone === true ? { gone: true } : {}) };
  }
  return out;
}
/** Union of two `retired` maps, the newer entry per pid winning (an Undo writes `gone` with a newer time). */
function mergeRetired(a = {}, b = {}) {
  const out = { ...b };
  for (const [pid, e] of Object.entries(a)) if (!out[pid] || e.at >= out[pid].at) out[pid] = e;
  return out;
}

/**
 * Combine this tab's index with what's stored (another tab may have changed it): union by id,
 * newer profile edits win, deletions are remembered as tombstones so they stick.
 */
function mergeIndex(mine, stored) {
  if (!stored) return mine;
  const deleted = new Set([...(mine.deleted || []), ...(stored.deleted || [])]);
  const byId = new Map(stored.profiles.map((p) => [p.id, p]));
  const order = [...mine.profiles.map((p) => p.id), ...stored.profiles.map((p) => p.id)];
  for (const p of mine.profiles) {
    const o = byId.get(p.id);
    if (!o || (p.updatedAt || 0) >= (o.updatedAt || 0)) byId.set(p.id, p);
  }
  const profiles = [...new Set(order)].filter((id) => !deleted.has(id)).map((id) => byId.get(id));
  return { activeId: mine.activeId, profiles, deleted: [...deleted].slice(-200), migratedLegacy: mine.migratedLegacy || stored.migratedLegacy || null, retired: mergeRetired(mine.retired, stored.retired) };
}

export function saveIndex() {
  index = mergeIndex(index, readStoredIndex());
  if (!index.profiles.some((p) => p.id === index.activeId)) index.activeId = index.profiles[0]?.id || null;
  return lsSet(PROFILES_KEY, JSON.stringify({ version: 1, ...index }));
}

const DATA_PRE = 'dailyTracker:data:';
/** Profile ids that have a `dailyTracker:data:<id>` key in localStorage (backups excluded). */
export function storedDataProfileIds() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(DATA_PRE) && !k.slice(DATA_PRE.length).includes(':') && k.length > DATA_PRE.length) out.push(k.slice(DATA_PRE.length));
    }
  } catch { /* ignore */ }
  return out;
}

/**
 * The profile index is unreadable or empty but profile data exists: rebuild the list from the data
 * keys instead of starting over (which would orphan that data). The unreadable text is kept as a backup.
 */
function recoverIndex() {
  const ids = storedDataProfileIds().filter((id) => /^[A-Za-z0-9_-]{1,40}$/.test(id)).sort();
  if (!ids.length) return false;
  let raw = null;
  try {
    raw = lsGet(PROFILES_KEY);
    if (raw) localStorage.setItem(`${PROFILES_KEY}:backup-${Date.now()}`, raw);
  } catch { /* storage full: the recovery below still matters more */ }
  // Names the account knows (sync state survives) or that can still be read out of the broken text.
  let known = {};
  try { const k = JSON.parse(localStorage.getItem('dailyTracker:sync') || 'null')?.known; if (isObj(k)) known = k; } catch { /* ignore */ }
  const parsedName = (id) => {
    if (!raw) return null;
    try {
      const m = new RegExp(`"id"\\s*:\\s*"${id.replace(/[^A-Za-z0-9_-]/g, '')}"\\s*,\\s*"name"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")`).exec(raw);
      return m ? str(JSON.parse(m[1]), 40).trim() || null : null;
    } catch { return null; }
  };
  let active = null;
  try { const m = /"activeId"\s*:\s*"([A-Za-z0-9_-]{1,40})"/.exec(raw || ''); active = m && ids.includes(m[1]) ? m[1] : null; } catch { /* ignore */ }
  // updatedAt -1 and recovered: any real copy of the profile (another tab, the account) wins, and the
  // placeholder meta is never uploaded (see sync.js diffProfile). An edit clears the mark.
  index = {
    activeId: active || ids[0], deleted: [], retired: {},
    profiles: ids.map((id, i) => ({
      id,
      name: (typeof known[id] === 'string' && str(known[id], 40).trim()) || parsedName(id) || `Recovered data ${i + 1}`,
      avatar: { type: 'emoji', emoji: '', color: PROFILE_COLORS[i % PROFILE_COLORS.length] },
      updatedAt: -1, recovered: true,
    })),
    migratedLegacy: null,
  };
  saveIndex();
  // Every recovered id may have been tombstoned by another tab: then fall back to the normal path.
  return index.profiles.length > 0;
}

/** Read (or create) the profile index, moving pre-1.3 single-profile data into the first profile. */
function loadIndex() {
  const stored = readStoredIndex();
  if (stored && stored.profiles.length) {
    index = { ...stored, activeId: stored.profiles.some((p) => p.id === stored.activeId) ? stored.activeId : stored.profiles[0].id };
    return;
  }
  if (recoverIndex()) return;
  // First run of 1.3+: the old data (if any) becomes the first profile. The raw text is moved
  // as-is, so even unreadable data keeps its load-failure/backup protection.
  const legacy = lsGet(LEGACY_KEY);
  const id = 'p' + uid();
  index = {
    activeId: id, deleted: [], retired: {},
    // A brand-new install gets a placeholder "Me": the first screen can offer signing in instead, and
    // then the untouched placeholder is dropped (removePlaceholderProfile). Any edit clears the mark.
    profiles: [{ id, name: 'Me', avatar: { type: 'emoji', emoji: '', color: PROFILE_COLORS[0] }, updatedAt: 0, ...(legacy ? { introPending: true } : { placeholder: true }) }],
    migratedLegacy: legacy !== null ? { profileId: id, hash: hashStr(legacy), length: legacy.length, at: Date.now() } : null,
  };
  if (legacy !== null) {
    if (!lsSet(dataKey(id), legacy)) return; // keep the legacy key if the copy failed
    try { localStorage.setItem(BASELINE_KEY, legacy); } catch { /* optional: merge falls back to two-way */ }
  }
  if (saveIndex() && legacy !== null) { try { localStorage.removeItem(LEGACY_KEY); } catch { /* ignore */ } }
}

/** An exercise as the migrations alone leave it (schema 16: implement), or null: what sync expects of an unedited pre-migration record. */
export function migrateExercise(e) { try { return migrate({ version: 16, exercises: [e], workouts: [] }).exercises[0] || null; } catch { return null; } }
/** Stash the pre-migration bits of a profile stored below the current schema, before another writer rewrites it (migrated). */
export function stashStoredIfOld(id) {
  try { const raw = lsGet(dataKey(id)); const parsed = raw ? JSON.parse(raw) : null; if (parsed && isObj(parsed) && parsed.version < SCHEMA_VERSION) stashPreMigration(id, parsed); } catch { /* optional */ }
}

// The parts of a profile that the 1.25.0 migration rewrites and that sync records carry (set/workoutHabit, bible/…, auto/…), as they
// were before it. Sync compares them with its shadow so a late upgrade is not mistaken for a fresh edit that beats newer remote edits.
export const preMigKey = (id) => 'dailyTracker:premig:' + id;
function preMigBits(parsed) {
  return { workoutHabit: parsed.settings?.workoutHabit, workoutRecords: parsed.settings?.workoutRecords, bible: parsed.bible, autoHabit: parsed.autoHabit,
    // Schema 16 drops task `priority`: per task that had it, [old hash, hash without priority] (the upgrade itself is not an edit).
    // Hashes, not the tasks, so a nearly full device still has room for the stash.
    exercises: parsed.exercises,
    taskHashes: Array.isArray(parsed.tasks) ? Object.fromEntries(parsed.tasks.filter((t) => isObj(t) && typeof t.id === 'string' && 'priority' in t).map((t) => { const { priority, ...rest } = t; return [t.id, [hashOf(t), hashOf(rest)]]; })) : undefined }; // eslint-disable-line no-unused-vars
}
function stashPreMigration(id, parsed) {
  try {
    // An older stash (from an earlier migration) may lack keys this migration rewrites (e.g. `workoutRecords`): fill only the missing ones.
    const old = lsGet(preMigKey(id));
    const bits = preMigBits(parsed);
    if (old === null) localStorage.setItem(preMigKey(id), JSON.stringify(bits));
    else { const cur = JSON.parse(old); for (const [k, v] of Object.entries(bits)) if (v !== undefined && !(k in cur)) cur[k] = v; localStorage.setItem(preMigKey(id), JSON.stringify(cur)); }
  } catch { /* optional */ }
}
/** The pre-migration bits of a profile (or null): the stash from when it was migrated, else its still-unmigrated stored data. */
export function readPreMigration(id) {
  try {
    const s = lsGet(preMigKey(id));
    if (s) return JSON.parse(s);
    const raw = lsGet(dataKey(id));
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && isObj(parsed) && parsed.version < SCHEMA_VERSION ? preMigBits(parsed) : null;
  } catch { return null; }
}
export function clearPreMigration(id) { try { localStorage.removeItem(preMigKey(id)); } catch { /* ignore */ } }

export function loadProfileData(id) {
  ext = null; // (re)loading an own profile always leaves another person's profile (households)
  loadFailure = null;
  let raw = null;
  try { raw = lsGet(dataKey(id)); } catch { storageOk = false; state = defaultState(); return; }
  try {
    const parsed = raw ? JSON.parse(raw) : null;
    set_lastDropped(0);
    if (parsed && parsed.version !== SCHEMA_VERSION) stashPreMigration(id, parsed);
    state = parsed ? migrate(parsed) : defaultState();
    if (lastDropped) workoutHabitNotes[id] = lastDropped;
    // Write migrated data straight back so old fields don't linger in storage.
    if (parsed && parsed.version !== SCHEMA_VERSION) save();
  } catch (e) {
    console.warn('Could not read saved data; keeping a backup and pausing saves.', e);
    const backupKey = writeBackup(id, raw);
    loadFailure = { raw, backupKey, error: String(e?.message || e) };
    state = defaultState();
    state.settings.onboarded = true;
  }
}

export function load() {
  try { loadIndex(); } catch { storageOk = false; }
  try {
    const at = index.migratedLegacy?.at || 0;
    if (lsGet(BASELINE_KEY) !== null && lsGet(LEGACY_KEY) === null && Date.now() - at > BASELINE_TTL) localStorage.removeItem(BASELINE_KEY);
  } catch { /* ignore */ }
  try { for (const k of RETIRED_KEYS) localStorage.removeItem(k); } catch { /* ignore */ }
  if (index.activeId) loadProfileData(index.activeId); else state = defaultState();
  return state;
}

const backupPrefix = (id) => `${dataKey(id)}:backup-`;
export function backupKeys(id) {
  const keys = [];
  const prefix = backupPrefix(id);
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) keys.push(k);
    }
  } catch { /* ignore */ }
  return keys.sort((a, b) => Number(b.slice(prefix.length)) - Number(a.slice(prefix.length))); // newest first
}
export function pruneBackups(id, keep) {
  backupKeys(id).slice(keep).forEach((k) => { try { localStorage.removeItem(k); } catch { /* ignore */ } });
}
/** Store the unreadable text once (no duplicate per reload) and keep only the newest 3 backups. */
export function writeBackup(id, raw) {
  const existing = backupKeys(id).find((k) => { try { return localStorage.getItem(k) === raw; } catch { return false; } });
  if (existing) return existing;
  const key = backupPrefix(id) + Date.now();
  try { localStorage.setItem(key, raw); } catch { /* storage full: raw is still kept in memory */ }
  pruneBackups(id, 3);
  return key;
}

export const getLoadFailure = () => loadFailure;

/** User chose to start fresh: allow saving again (the backup key stays in storage). */
export function resolveLoadFailure() {
  loadFailure = null;
  pruneBackups(index.activeId, 1); // keep just the most recent copy of the unreadable data
  save();
  emit();
}

export function save() {
  if (ext) return extBackend ? extBackend.save(ext.aid, ext.pid, state) !== false : false;
  if (loadFailure || !index.activeId) return false;
  clearPlaceholder(index.activeId);
  return lsSet(dataKey(index.activeId), JSON.stringify(state));
}

export const isStorageOk = () => storageOk;
export const getState = () => state;
export const onSaveError = (fn) => saveErrorListeners.add(fn);
export const onSaveOk = (fn) => saveOkListeners.add(fn);

export function emit(info = {}) { listeners.forEach((l) => l(state, info)); }

/** Mutate state via fn(state), persist, and notify listeners (unless silent). Returns whether it saved. */
export function update(fn, { silent = false } = {}) {
  fn(state);
  const ok = save();
  if (!silent) emit();
  return ok;
}

/** Replace the active profile's data (Reset data, a single-profile import). Refused (false) while another person's profile is open. */
export function replaceState(next) {
  if (ext) return false; // never into another person's account (households)
  loadFailure = null; // an explicit import/reset is the user's decision
  state = next;
  save();
  emit();
  return true;
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}


// ---------- Changes from other tabs ----------
/**
 * Handle a `storage` event (another tab changed localStorage). Returns what happened, or null.
 * - the profile list changed → refresh it; if our active profile was deleted, switch.
 * - our active profile's data changed → reload it.
 * - an older app version wrote the pre-1.3 key → report it (see pendingLegacy).
 */
export function handleStorageEvent(e) {
  if (e.key === null) return null; // storage cleared elsewhere; ignore
  if (e.key === PROFILES_KEY) {
    const stored = readStoredIndex();
    if (!stored) return null;
    const deleted = new Set(stored.deleted);
    const mine = { ...index, profiles: index.profiles.filter((p) => !deleted.has(p.id)) };
    index = mergeIndex(mine, stored);
    if (!index.profiles.some((p) => p.id === index.activeId)) {
      const gone = index.activeId;
      index.activeId = index.profiles[0]?.id || null;
      if (index.activeId) { loadProfileData(index.activeId); emit({ profileSwitched: true, deletedElsewhere: gone }); }
      return { deletedElsewhere: gone };
    }
    emit({ profileChanged: true });
    return { profileChanged: true };
  }
  if (e.key === dataKey(index.activeId)) {
    if (ext) return null; // read again from storage when the other person's profile is closed
    loadProfileData(index.activeId);
    emit({ external: true });
    return { external: true };
  }
  if (e.key === LEGACY_KEY && e.newValue === null) {
    emit({ legacyResolved: true }); // another tab handled it
    return { legacyResolved: true };
  }
  if (e.key === LEGACY_KEY && e.newValue !== null) {
    emit({ legacyChanged: true });
    return { legacyChanged: true };
  }
  return null;
}

export const set_state = (v) => (state = v);
export const set_ext = (v) => (ext = v);
export const set_extBackend = (v) => (extBackend = v);
export const set_index = (v) => (index = v);
