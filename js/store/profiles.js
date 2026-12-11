// Other people's profiles (households) and the profile API.
import { dataKey, defaultState, uid } from './schema.js';
import { migrate, normProfileMeta } from './normalize.js';
import { emit, ext, extBackend, index, isLive, loadFailure, loadProfileData, lsGet, lsSet, pruneBackups, save, saveIndex, set_ext, set_extBackend, set_state, stashStoredIfOld, state, update, writeBackup } from './runtime.js';

// An external profile (another household account's) opens in place of the active one; save() hands it to the household
// backend. Sync, exports and imports read the own profile from storage, so they never see the other person's data.
export function setExternalBackend(b) { set_extBackend(b); }
export const getExternal = () => (ext ? { aid: ext.aid, pid: ext.pid, meta: { ...ext.meta } } : null);
function withDeviceSettings(data, own) {
  data.settings = { ...data.settings, notifications: !!own?.settings?.notifications, onboarded: true };
  return data;
}
/** Refused while the own profile can't be read (its unreadable data must stay in memory). */
export async function openExternal(aid, pid) {
  if (!extBackend || loadFailure) return false;
  const got = await extBackend.load(aid, pid);
  if (!got || !got.data || loadFailure) return false;
  const own = ext ? readProfileState(index.activeId) : state;
  if (!ext) save();
  set_ext({ aid, pid, meta: { ...got.meta } });
  set_state(withDeviceSettings(migrate(got.data), own));
  extBackend.opened?.(aid, pid, got.meta, state);
  emit({ profileSwitched: true, external: true });
  return true;
}
export function closeExternal() {
  if (!ext) return false;
  loadProfileData(index.activeId);
  emit({ profileSwitched: true });
  return true;
}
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

export function addProfile({ name, avatar, data = null, raw = null }) {
  const id = 'p' + uid();
  const meta = { ...normProfileMeta({ id, name, avatar }, index.profiles.length), updatedAt: Date.now() };
  const fresh = data || defaultState();
  if (!data && raw === null) fresh.settings.onboarded = true;
  if (!lsSet(dataKey(id), raw !== null ? raw : JSON.stringify(fresh))) return null;
  index.profiles.push(meta);
  if (!saveIndex()) { index.profiles = index.profiles.filter((p) => p.id !== id); try { localStorage.removeItem(dataKey(id)); } catch { } return null; }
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
  delete p.recovered;
  if (!saveIndex()) { Object.keys(p).forEach((k) => delete p[k]); Object.assign(p, prev); return false; }
  emit({ profileChanged: true });
  return true;
}

/** Newer updatedAt, so another tab's stale copy can't bring the placeholder mark back. */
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

export function isFreshInstall() {
  if (index.profiles.length !== 1 || loadFailure) return false;
  const p = index.profiles[0];
  return !!p.placeholder && !p.introPending && !state.settings.onboarded && !hasContent(state);
}

/** Never removes a profile with data. */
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
    // Unreadable data leaving the list keeps its raw text as a backup key.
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
  try { localStorage.removeItem(dataKey(id)); } catch { }
  if (!keepBackups) pruneBackups(id, 0);
  if (wasActive) { loadProfileData(index.activeId); emit({ profileSwitched: true }); } else emit({ profileChanged: true });
  return true;
}

export function mutateProfileData(id, fn) {
  if (isLive(id)) { update(fn); return true; }
  const st = readProfileState(id);
  if (!st) return false;
  stashStoredIfOld(id);
  fn(st);
  return lsSet(dataKey(id), JSON.stringify(st));
}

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

export function unreadableProfiles(excludeIds = []) {
  return index.profiles.filter((p) => !excludeIds.includes(p.id) && !isReadable(p.id));
}
