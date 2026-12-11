// Other people's profiles (households) and the profile API.
import { dataKey, defaultState, uid } from './schema.js';
import { migrate, normProfileMeta } from './normalize.js';
import { emit, ext, extBackend, index, isLive, loadFailure, loadProfileData, lsGet, lsSet, pruneBackups, save, saveIndex, set_ext, set_extBackend, set_state, stashStoredIfOld, state, update, writeBackup } from './runtime.js';

// ---------- Other people's profiles (households, SYNC.md › Profiles of other people on an owner's device) ----------
// An *external* profile (another household account's profile, kept in IndexedDB dailyTracker-household by js/household.js)
// can be opened in place of the active one: `state` is then its data, so views and actions.js (with Undo) work on it
// unchanged, and save() hands it to the household backend instead of localStorage. The own active profile stays the
// active one in the index (never pointing at an external profile across reloads) and is read from storage meanwhile
// (isLive(id) is false while an external profile is open), so sync, exports and imports never see the other person's data.
export function setExternalBackend(b) { set_extBackend(b); }
/** The open external profile ({ aid, pid, meta: { name, avatar } }) or null. */
export const getExternal = () => (ext ? { aid: ext.aid, pid: ext.pid, meta: { ...ext.meta } } : null);
/** Device-only settings (never synced) keep this device's values while another person's profile is shown. */
function withDeviceSettings(data, own) {
  data.settings = { ...data.settings, notifications: !!own?.settings?.notifications, onboarded: true };
  return data;
}
/**
 * Open household account `aid`'s profile `pid` (from the household backend). The own profile is saved first. Refused
 * (false) while the own profile can't be read (its unreadable data must stay in memory) or when it isn't on this device.
 */
export async function openExternal(aid, pid) {
  if (!extBackend || loadFailure) return false;
  const got = await extBackend.load(aid, pid);
  if (!got || !got.data || loadFailure) return false;
  const own = ext ? readProfileState(index.activeId) : state;
  if (!ext) save();
  set_ext({ aid, pid, meta: { ...got.meta } });
  set_state(withDeviceSettings(migrate(got.data), own));
  extBackend.opened?.(aid, pid, got.meta, state); // the backend's edit tracking starts with exactly this state
  emit({ profileSwitched: true, external: true });
  return true;
}
/** Back to the own active profile (read from storage). */
export function closeExternal() {
  if (!ext) return false;
  loadProfileData(index.activeId); // clears ext
  emit({ profileSwitched: true });
  return true;
}
/** New data for the open external profile (arrived by sync); listeners get { remote: true }. */
export function replaceExternalData(aid, pid, data, meta = null) {
  if (!ext || ext.aid !== aid || ext.pid !== pid) return false;
  const own = readProfileState(index.activeId);
  set_state(withDeviceSettings(data, own));
  if (meta) ext.meta = { ...meta };
  emit({ remote: true });
  return true;
}

// ---------- Profile API ----------
export const getProfiles = () => index.profiles;
export const getActiveProfile = () => index.profiles.find((p) => p.id === index.activeId) || index.profiles[0];
export const getIndexInfo = () => ({ migratedLegacy: index.migratedLegacy });

export function switchProfile(id) {
  if (ext && id === index.activeId) { closeExternal(); return true; }
  if (id === index.activeId || !index.profiles.some((p) => p.id === id)) return false;
  save();
  index.activeId = id;
  saveIndex();
  loadProfileData(id);
  emit({ profileSwitched: true });
  return true;
}

/** Create a profile (optionally with existing data) and switch to it. */
export function addProfile({ name, avatar, data = null, raw = null }) {
  const id = 'p' + uid();
  const meta = { ...normProfileMeta({ id, name, avatar }, index.profiles.length), updatedAt: Date.now() };
  const fresh = data || defaultState();
  if (!data && raw === null) fresh.settings.onboarded = true;
  if (!lsSet(dataKey(id), raw !== null ? raw : JSON.stringify(fresh))) return null;
  index.profiles.push(meta);
  if (!saveIndex()) { index.profiles = index.profiles.filter((p) => p.id !== id); try { localStorage.removeItem(dataKey(id)); } catch { /* ignore */ } return null; }
  switchProfile(id);
  return id;
}

export function updateProfile(id, patch) {
  const p = index.profiles.find((x) => x.id === id);
  if (!p) return false;
  const prev = { ...p };
  const next = normProfileMeta({ ...p, ...patch, id }, index.profiles.indexOf(p));
  delete next.introPending;
  delete next.placeholder;
  delete next.recovered;
  Object.assign(p, next, { updatedAt: Date.now() });
  if (!patch.introPending) delete p.introPending;
  delete p.placeholder;
  delete p.recovered; // an edit makes it a real profile: its name/avatar sync normally now
  if (!saveIndex()) { Object.keys(p).forEach((k) => delete p[k]); Object.assign(p, prev); return false; }
  emit({ profileChanged: true });
  return true;
}

/** The profile has been edited or holds data: it is a real profile now (newer updatedAt, so another tab's stale copy can't bring the mark back). */
export function clearPlaceholder(id) {
  const p = index.profiles.find((x) => x.id === id);
  if (!p?.placeholder) return;
  delete p.placeholder;
  p.updatedAt = Date.now();
  saveIndex();
}

export const profileHasContent = (id) => { const st = readProfileState(id); return !!st && hasContent(st); };
const hasContent = (st) => !!st && (
  (st.tasks || []).length || (st.habits || []).length || (st.exercises || []).length || (st.workouts || []).length
  || Object.keys(st.logs || {}).length || Object.keys(st.journal || {}).length || Object.keys(st.sleep || {}).length);

/** True on a brand-new install that nothing has touched: only the untouched placeholder profile, not onboarded. */
export function isFreshInstall() {
  if (index.profiles.length !== 1 || loadFailure) return false;
  const p = index.profiles[0];
  return !!p.placeholder && !p.introPending && !state.settings.onboarded && !hasContent(state);
}

/**
 * Drop the untouched placeholder profile (still marked, never edited, no data on disk) once the
 * device has other profiles (the account's). Never removes a profile with data. Returns whether one was removed.
 */
export function removePlaceholderProfile() {
  let removed = false;
  for (const p of [...index.profiles]) {
    if (!p.placeholder || index.profiles.length <= 1) continue;
    let raw = null;
    try { raw = lsGet(dataKey(p.id)); } catch { continue; }
    let empty = raw === null;
    if (!empty) { try { empty = !hasContent(migrate(JSON.parse(raw))); } catch { empty = false; } }
    if (isLive(p.id) && hasContent(state)) empty = false;
    if (!empty) continue;
    if (deleteProfile(p.id)) removed = true;
  }
  return removed;
}

export function deleteProfile(id, { keepBackups = false } = {}) {
  if (index.profiles.length <= 1) return false;
  if (keepBackups) {
    // Unreadable data removed from the list (e.g. deleted on another device): keep its raw text as a
    // backup key, so it can still be recovered.
    let raw = null;
    try { raw = lsGet(dataKey(id)); } catch { raw = null; }
    if (id === index.activeId && loadFailure) raw = loadFailure.raw ?? raw;
    if (raw !== null && !isReadable(id)) writeBackup(id, raw);
  }
  const wasActive = id === index.activeId;
  index.profiles = index.profiles.filter((p) => p.id !== id);
  index.deleted = [...(index.deleted || []), id];
  if (wasActive) index.activeId = index.profiles[0].id;
  saveIndex();
  try { localStorage.removeItem(dataKey(id)); } catch { /* ignore */ }
  if (!keepBackups) pruneBackups(id, 0);
  if (wasActive) { loadProfileData(index.activeId); emit({ profileSwitched: true }); } else emit({ profileChanged: true });
  return true;
}

/** Change any profile's data (the active one through update()). Returns false if it can't be read or saved. */
export function mutateProfileData(id, fn) {
  if (isLive(id)) { update(fn); return true; }
  const st = readProfileState(id);
  if (!st) return false;
  stashStoredIfOld(id);
  fn(st);
  return lsSet(dataKey(id), JSON.stringify(st));
}

/** Read-only state of any profile (the active one from memory). Unreadable data → null. */
export function readProfileState(id) {
  if (isLive(id)) return loadFailure ? null : state;
  try {
    const raw = lsGet(dataKey(id));
    return raw ? migrate(JSON.parse(raw)) : defaultState();
  } catch { return null; }
}

function isReadable(id) {
  if (isLive(id)) return !loadFailure;
  return readProfileState(id) !== null;
}

/** Profiles on this device whose data can't be read (they're never deleted without asking). */
export function unreadableProfiles(excludeIds = []) {
  return index.profiles.filter((p) => !excludeIds.includes(p.id) && !isReadable(p.id));
}
