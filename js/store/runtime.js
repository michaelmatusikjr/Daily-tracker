// The runtime store: the profile index, loading and saving, backups, listeners and other tabs' changes.
import { BASELINE_KEY, BASELINE_TTL, LEGACY_KEY, PROFILES_KEY, RETIRED_KEYS, SCHEMA_VERSION, dataKey, defaultState, lastDropped, set_lastDropped, uid, workoutHabitNotes } from './schema.js';
import { PROFILE_COLORS, isObj, migrate, normProfileMeta, str } from './normalize.js';
import { clearPlaceholder } from './profiles.js';

// ---- runtime store ----
export let state = defaultState();
export let ext = null;
export let extBackend = null;
export const isLive = (id) => !ext && id === index.activeId;
let storageOk = true;
// Unreadable saved data: keep a backup and block saving until the user decides, so it is never overwritten.
export let loadFailure = null;
// `retired`: pids combined into another (never reused; `gone` = undone).
export let index = { activeId: null, profiles: [], deleted: [], migratedLegacy: null, retired: {} };
const listeners = new Set();
const saveErrorListeners = new Set();
const saveOkListeners = new Set();

export function lsGet(k) { return localStorage.getItem(k); }
/** Erasing this device: other windows and timers must not write erased data back. */
let frozen = null; // 'own': writes dropped quietly; 'other': writes fail, so the save-error path shows
export const freezeStorage = (own = false) => { frozen = own ? 'own' : 'other'; };
// Another window is combining these profiles: saves to them fail visibly until it has written.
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
/** Key order doesn't matter: the sync shadow's record hash. */
export const hashOf = (v) => hashStr(canon(v));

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
function mergeRetired(a = {}, b = {}) {
  const out = { ...b };
  for (const [pid, e] of Object.entries(a)) if (!out[pid] || e.at >= out[pid].at) out[pid] = e;
  return out;
}

/** Another tab may have changed the index: union by id, newer edits win, deletions stick as tombstones. */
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
export function storedDataProfileIds() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(DATA_PRE) && !k.slice(DATA_PRE.length).includes(':') && k.length > DATA_PRE.length) out.push(k.slice(DATA_PRE.length));
    }
  } catch { }
  return out;
}

/** Index unreadable but data exists: rebuild it from the data keys rather than orphan that data. */
function recoverIndex() {
  const ids = storedDataProfileIds().filter((id) => /^[A-Za-z0-9_-]{1,40}$/.test(id)).sort();
  if (!ids.length) return false;
  let raw = null;
  try {
    raw = lsGet(PROFILES_KEY);
    if (raw) localStorage.setItem(`${PROFILES_KEY}:backup-${Date.now()}`, raw);
  } catch { }
  let known = {};
  try { const k = JSON.parse(localStorage.getItem('dailyTracker:sync') || 'null')?.known; if (isObj(k)) known = k; } catch { }
  const parsedName = (id) => {
    if (!raw) return null;
    try {
      const m = new RegExp(`"id"\\s*:\\s*"${id.replace(/[^A-Za-z0-9_-]/g, '')}"\\s*,\\s*"name"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")`).exec(raw);
      return m ? str(JSON.parse(m[1]), 40).trim() || null : null;
    } catch { return null; }
  };
  let active = null;
  try { const m = /"activeId"\s*:\s*"([A-Za-z0-9_-]{1,40})"/.exec(raw || ''); active = m && ids.includes(m[1]) ? m[1] : null; } catch { }
  // Any real copy (another tab, the account) wins, and the placeholder meta is never uploaded.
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
  return index.profiles.length > 0;
}

function loadIndex() {
  const stored = readStoredIndex();
  if (stored && stored.profiles.length) {
    index = { ...stored, activeId: stored.profiles.some((p) => p.id === stored.activeId) ? stored.activeId : stored.profiles[0].id };
    return;
  }
  if (recoverIndex()) return;
  // Raw text moved as is, so unreadable data keeps its backup protection.
  const legacy = lsGet(LEGACY_KEY);
  const id = 'p' + uid();
  index = {
    activeId: id, deleted: [], retired: {},
    profiles: [{ id, name: 'Me', avatar: { type: 'emoji', emoji: '', color: PROFILE_COLORS[0] }, updatedAt: 0, ...(legacy ? { introPending: true } : { placeholder: true }) }],
    migratedLegacy: legacy !== null ? { profileId: id, hash: hashStr(legacy), length: legacy.length, at: Date.now() } : null,
  };
  if (legacy !== null) {
    if (!lsSet(dataKey(id), legacy)) return;
    try { localStorage.setItem(BASELINE_KEY, legacy); } catch { }
  }
  if (saveIndex() && legacy !== null) { try { localStorage.removeItem(LEGACY_KEY); } catch { } }
}

export function migrateExercise(e) { try { return migrate({ version: 16, exercises: [e], workouts: [] }).exercises[0] || null; } catch { return null; } }
export function stashStoredIfOld(id) {
  try { const raw = lsGet(dataKey(id)); const parsed = raw ? JSON.parse(raw) : null; if (parsed && isObj(parsed) && parsed.version < SCHEMA_VERSION) stashPreMigration(id, parsed); } catch { }
}

// What migrations rewrote, as before: sync compares it with its shadow so a late upgrade doesn't beat newer remote edits.
export const preMigKey = (id) => 'dailyTracker:premig:' + id;
function preMigBits(parsed) {
  return { workoutHabit: parsed.settings?.workoutHabit, workoutRecords: parsed.settings?.workoutRecords, bible: parsed.bible, autoHabit: parsed.autoHabit,
    // Hashes, not tasks, so a nearly full device still has room.
    exercises: parsed.exercises,
    taskHashes: Array.isArray(parsed.tasks) ? Object.fromEntries(parsed.tasks.filter((t) => isObj(t) && typeof t.id === 'string' && 'priority' in t).map((t) => { const { priority, ...rest } = t; return [t.id, [hashOf(t), hashOf(rest)]]; })) : undefined }; // eslint-disable-line no-unused-vars
}
function stashPreMigration(id, parsed) {
  try {
    const old = lsGet(preMigKey(id));
    const bits = preMigBits(parsed);
    if (old === null) localStorage.setItem(preMigKey(id), JSON.stringify(bits));
    else { const cur = JSON.parse(old); for (const [k, v] of Object.entries(bits)) if (v !== undefined && !(k in cur)) cur[k] = v; localStorage.setItem(preMigKey(id), JSON.stringify(cur)); }
  } catch { }
}
export function readPreMigration(id) {
  try {
    const s = lsGet(preMigKey(id));
    if (s) return JSON.parse(s);
    const raw = lsGet(dataKey(id));
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && isObj(parsed) && parsed.version < SCHEMA_VERSION ? preMigBits(parsed) : null;
  } catch { return null; }
}
export function clearPreMigration(id) { try { localStorage.removeItem(preMigKey(id)); } catch { } }

export function loadProfileData(id) {
  ext = null;
  loadFailure = null;
  let raw = null;
  try { raw = lsGet(dataKey(id)); } catch { storageOk = false; state = defaultState(); return; }
  try {
    const parsed = raw ? JSON.parse(raw) : null;
    set_lastDropped(0);
    if (parsed && parsed.version !== SCHEMA_VERSION) stashPreMigration(id, parsed);
    state = parsed ? migrate(parsed) : defaultState();
    if (lastDropped) workoutHabitNotes[id] = lastDropped;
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
  } catch { }
  try { for (const k of RETIRED_KEYS) localStorage.removeItem(k); } catch { }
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
  } catch { }
  return keys.sort((a, b) => Number(b.slice(prefix.length)) - Number(a.slice(prefix.length)));
}
export function pruneBackups(id, keep) {
  backupKeys(id).slice(keep).forEach((k) => { try { localStorage.removeItem(k); } catch { } });
}
export function writeBackup(id, raw) {
  const existing = backupKeys(id).find((k) => { try { return localStorage.getItem(k) === raw; } catch { return false; } });
  if (existing) return existing;
  const key = backupPrefix(id) + Date.now();
  try { localStorage.setItem(key, raw); } catch { }
  pruneBackups(id, 3);
  return key;
}

export const getLoadFailure = () => loadFailure;

export function resolveLoadFailure() {
  loadFailure = null;
  pruneBackups(index.activeId, 1);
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

export function update(fn, { silent = false } = {}) {
  fn(state);
  const ok = save();
  if (!silent) emit();
  return ok;
}

/** Refused while another person's profile is open. */
export function replaceState(next) {
  if (ext) return false;
  loadFailure = null;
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
/** Another tab changed localStorage: refresh the list, reload the active profile, or report pre-1.3 writes. */
export function handleStorageEvent(e) {
  if (e.key === null) return null;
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
    if (ext) return null;
    loadProfileData(index.activeId);
    emit({ external: true });
    return { external: true };
  }
  if (e.key === LEGACY_KEY && e.newValue === null) {
    emit({ legacyResolved: true });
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
