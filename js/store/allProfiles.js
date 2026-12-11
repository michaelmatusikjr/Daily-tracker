// Retired (combined) profiles, the profile merge's commit and restore, the all-profiles export and replacing all profiles.
import { APP_VERSION } from '../store.js';
import { PROFILES_KEY, dataKey } from './schema.js';
import { normProfileMeta } from './normalize.js';
import { emit, index, loadFailure, loadProfileData, lsGet, lsSet, normRetired, preMigKey, pruneBackups, readStoredIndex, saveIndex, set_ext, set_index } from './runtime.js';
import { readProfileState, unreadableProfiles } from './profiles.js';

// ---------- One profile per account (#151, js/combine.js) ----------
export function getRetired() { return Object.fromEntries(Object.entries(index.retired || {}).filter(([, e]) => !e.gone)); }
export function finalTarget(pid) {
  const r = getRetired();
  if (!r[pid]) return null;
  let cur = pid;
  const seen = new Set([pid]);
  while (r[cur]) { cur = r[cur].into; if (seen.has(cur)) return null; seen.add(cur); }
  return cur;
}
export function retiredInto(target) { return Object.keys(getRetired()).filter((pid) => finalTarget(pid) === target); }
export function setRetired(patch) {
  index.retired = { ...(index.retired || {}), ...normRetired(patch) };
  return saveIndex();
}
export function rawProfileData(id) { try { return lsGet(dataKey(id)); } catch { return null; } }
export function profileMeta(id) { const p = index.profiles.find((x) => x.id === id); return p ? JSON.parse(JSON.stringify(p)) : null; }
export const getActiveId = () => index.activeId;

/** The local write of a combine; false (nothing removed) when a write failed. */
export function commitCombine({ target, data, meta = null, sources, at, id }) {
  const p = index.profiles.find((x) => x.id === target);
  if (!p) return false;
  const prev = JSON.parse(JSON.stringify(index));
  if (!lsSet(dataKey(target), JSON.stringify(data))) return false;
  if (meta) {
    const next = normProfileMeta({ ...p, ...meta, id: target }, index.profiles.indexOf(p));
    Object.assign(p, { name: next.name, avatar: next.avatar });
  }
  p.updatedAt = Date.now();
  delete p.placeholder; delete p.recovered; delete p.introPending;
  index.profiles = index.profiles.filter((x) => !sources.includes(x.id));
  index.deleted = [...(index.deleted || []), ...sources];
  index.retired = { ...(index.retired || {}), ...Object.fromEntries(sources.map((P) => [P, { into: target, at, id }])) };
  index.activeId = target;
  if (!saveIndex()) { set_index(prev); return false; }
  for (const P of sources) {
    for (const k of [dataKey(P), preMigKey(P), 'dailyTracker:ui:' + P, 'dailyTracker:bar:' + P]) { try { localStorage.removeItem(k); } catch { } }
    pruneBackups(P, 0);
  }
  set_ext(null);
  loadProfileData(target);
  emit({ profileSwitched: true, combined: true });
  return true;
}

/** Undo of a combine: every participant back as in the snapshot. */
export function restoreCombine(snap, at = Date.now()) {
  for (const x of snap.profiles) if (x.raw !== null && !lsSet(dataKey(x.id), x.raw)) return false;
  const ids = new Set(snap.profiles.map((x) => x.id));
  const back = snap.profiles.map((x) => ({ ...x.meta, updatedAt: Date.now() }));
  // Forget the stored tombstones too, or saveIndex()'s merge drops them again.
  index.deleted = (index.deleted || []).filter((x) => !ids.has(x));
  const stored = readStoredIndex();
  if (stored) { stored.deleted = stored.deleted.filter((x) => !ids.has(x)); lsSet(PROFILES_KEY, JSON.stringify({ version: 1, ...stored })); }
  const others = index.profiles.filter((p) => !ids.has(p.id));
  const order = snap.order.filter((id) => ids.has(id));
  index.profiles = [...order.map((id) => back.find((m) => m.id === id)).filter(Boolean), ...others];
  const r = { ...(index.retired || {}) };
  for (const x of snap.profiles) if (r[x.id]) r[x.id] = { ...r[x.id], at: Math.max(at, r[x.id].at + 1), gone: true };
  index.retired = r;
  index.activeId = ids.has(snap.activeId) || others.some((p) => p.id === snap.activeId) ? snap.activeId : index.profiles[0].id;
  if (!saveIndex()) return false;
  set_ext(null);
  loadProfileData(index.activeId);
  emit({ profileSwitched: true, combined: true });
  return true;
}

export function exportPayload() {
  return {
    app: 'daily-tracker', appVersion: APP_VERSION, format: 'profiles', exportedAt: new Date().toISOString(),
    activeId: index.activeId,
    profiles: index.profiles.filter((p) => p.id === index.activeId).map((p) => {
      const meta = { id: p.id, name: p.name, avatar: p.avatar };
      if (p.id === index.activeId && loadFailure) return { ...meta, unreadable: true, raw: loadFailure.raw ?? '' };
      const data = readProfileState(p.id);
      if (data) return { ...meta, data };
      let raw = '';
      try { raw = lsGet(dataKey(p.id)) ?? ''; } catch { }
      return { ...meta, unreadable: true, raw };
    }),
    ...orphanBackups(),
  };
}
/** Backups of unreadable data whose profile is gone: exported in a "recovered" section, never pruned. */
function orphanBackups() {
  const ids = new Set(index.profiles.map((p) => p.id));
  const pre = 'dailyTracker:data:';
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      const m = k && k.startsWith(pre) ? /^(.+):backup-(\d+)$/.exec(k.slice(pre.length)) : null;
      if (!m || ids.has(m[1])) continue;
      const raw = localStorage.getItem(k);
      if (typeof raw === 'string') out.push({ profileId: m[1], savedAt: new Date(Number(m[2])).toISOString(), raw });
    }
  } catch { }
  out.sort((a, b) => (a.profileId === b.profileId ? (a.savedAt < b.savedAt ? 1 : -1) : a.profileId < b.profileId ? -1 : 1));
  return out.length ? { recovered: out } : {};
}

/** Unreadable profiles on this device stay unless deleteUnreadable is explicitly true. */
export function replaceAllProfiles({ activeId, profiles }, { deleteUnreadable = false, keepIds = [] } = {}) {
  const imported = new Set(profiles.map((p) => p.id));
  const keepExtra = index.profiles.filter((p) => keepIds.includes(p.id) && !imported.has(p.id));
  const keepUnreadable = [...(deleteUnreadable ? [] : unreadableProfiles(profiles.map((p) => p.id))).filter((p) => !keepExtra.includes(p)), ...keepExtra];
  for (const p of profiles) {
    const ok = lsSet(dataKey(p.id), p.unreadable ? p.raw : JSON.stringify(p.data));
    if (!ok) return false;
  }
  const keepSet = new Set([...profiles.map((p) => p.id), ...keepUnreadable.map((p) => p.id)]);
  const removed = index.profiles.map((p) => p.id).filter((id) => !keepSet.has(id));
  removed.forEach((id) => { try { localStorage.removeItem(dataKey(id)); } catch { } });
  set_index({
    activeId,
    profiles: [...profiles.map(({ id, name, avatar }) => ({ id, name, avatar, updatedAt: Date.now() })), ...keepUnreadable],
    deleted: [...(index.deleted || []), ...removed],
    migratedLegacy: index.migratedLegacy,
    retired: index.retired || {},
  });
  lsSet(PROFILES_KEY, JSON.stringify({ version: 1, ...index }));
  loadProfileData(activeId);
  emit({ profileSwitched: true });
  return true;
}
