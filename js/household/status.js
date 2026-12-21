// Sign-out check and the status for the UI.
import * as S from '../sync.js';
import { I, hall, hget, lastError, readView } from './core.js';
import { apiOk } from './cycle.js';
import { normAvatar } from '../store/normalize.js';
import { setWeekStartDay } from '../dates.js';

// ---------- sign-out ----------
export async function signOutCheck() {
  if (I().readState().token) await S.syncNow().catch(() => false);
  const pending = [];
  const names = new Map((readView()?.members || []).map((m) => [m.accountId, shownName(m)]));
  for (const [, sp] of await hall('spaces').catch(() => [])) {
    if (sp?.kind !== 'acct') continue;
    const n = Object.keys(sp.pending || {}).length;
    if (n) pending.push({ accountId: sp.aid, username: names.get(sp.aid) || 'someone', n });
  }
  if (!pending.length) return { pending, text: null };
  const parts = pending.map((p) => `${p.n.toLocaleString()} change${p.n === 1 ? '' : 's'} to ${p.username}’s data`);
  const total = pending.reduce((a, p) => a + p.n, 0);
  return { pending, text: `${parts.join(', ')} ${total === 1 ? 'hasn’t' : 'haven’t'} synced and will be lost.` };
}

// ---------- status for the UI ----------
export let profilesCache = new Map();
export async function loadProfilesList() {
  const m = new Map();
  for (const [, p] of await hall('profiles').catch(() => [])) {
    if (!p?.aid) continue;
    if (!m.has(p.aid)) m.set(p.aid, []);
    m.get(p.aid).push({ pid: p.pid, name: p.meta?.name || '', avatar: p.meta?.avatar || null });
  }
  profilesCache = m;
  return m;
}
/** Names aren't unique: identity and trust sentences show the @handle too (not on a Google-only server). */
const nameOf = (p) => (p && (p.displayName || p.inviteName)) || '';
export const withHandle = (p) => (S.googleOnlyKnown() === true ? shownName(p) : nameOf(p) && nameOf(p) !== p.username ? `${nameOf(p)} (@${p.username})` : (p && p.username) || '');
export const shownName = (p) => (p && (nameOf(p) || p.username)) || '';
export function status() {
  const st = I().readState();
  const h = readView();
  const me = st.accountId;
  const members = h?.members || [];
  const people = members.map((m) => ({
    accountId: m.accountId, username: m.username, displayName: m.displayName || null, inviteName: m.inviteName || null, role: m.role, me: m.accountId === me, joinedAt: m.joinedAt, google: m.google ?? null,
    profiles: profilesCache.get(m.accountId) || [],
  }));
  return {
    available: S.accountsAvailable() && !!st.token && apiOk !== false,
    household: h ? { id: h.id, name: householdName(), role: h.role, createdAt: h.createdAt } : null,
    joining: !h && st.hh?.joining ? (() => { const j = st.hh.joining; return { inviter: j.inviter, inviterName: j.inviterName || j.inviter, role: j.role, at: j.at }; })() : null,
    people,
    canSeeMine: members.filter((m) => m.role === 'owner' && m.accountId !== me).map((m) => m.username),
    canSeeMineNames: members.filter((m) => m.role === 'owner' && m.accountId !== me).map(withHandle),
    waiting: h?.role === 'owner' ? (st.hhWaiting || []).filter((w) => (h.invites || []).some((i) => i.id === w.id && i.state === 'accepted')) : [],
    invites: h?.role === 'owner' ? (h.invites || []).filter((i) => i.state === 'open').map((i) => ({ id: i.id, name: i.name, role: i.role, expiresAt: i.expiresAt })) : [],
    notices: Array.isArray(st.hhNotices) ? st.hhNotices.map((n) => ({ id: n.id, text: n.text })) : [],
    gone: st.hhGone || null,
    error: lastError,
  };
}
let nameCache = '', avatarCache = null;
export const householdName = () => nameCache;
/** The household picture owners set (an avatar: photo, or emoji or initials on a color), or null. 3.10.0 kept a bare `photo`. */
export const householdAvatar = () => avatarCache;
export const readHhAvatar = (v) => (v?.avatar && typeof v.avatar === 'object' ? normAvatar(v.avatar) : typeof v?.photo === 'string' && normAvatar({ type: 'photo', data: v.photo }).type === 'photo' ? { type: 'photo', data: v.photo } : null);
export async function refreshName() {
  const st = I().readState();
  const id = st.hh?.spaces?.items;
  const sp = id ? await hget('spaces', id).catch(() => null) : null;
  nameCache = sp?.pending?.meta?.v?.name || sp?.recs?.meta?.v?.name || '';
  avatarCache = readHhAvatar((sp?.pending?.meta || sp?.recs?.meta)?.v);
  const meta = sp?.pending?.meta || sp?.recs?.meta;
  if (!id || meta || sp?.pulled) applyWeekStart(readHhWeekStart(meta?.v));
}
// ---------- week start ----------
// Kept on the device so the first screen after an open (even offline) has it; not pulled yet keeps the last one.
const WS_KEY = 'dailyTracker:hhWeekStart';
export const readHhWeekStart = (v) => (v?.weekStart === 1 ? 1 : 0);
export const householdWeekStart = () => { try { return localStorage.getItem(WS_KEY) === '1' ? 1 : 0; } catch { return 0; } };
function applyWeekStart(n) {
  try { if (n === 1) localStorage.setItem(WS_KEY, '1'); else localStorage.removeItem(WS_KEY); } catch { }
  setWeekStartDay(n);
}
export const loadWeekStart = () => setWeekStartDay(householdWeekStart());
export async function refresh() {
  await S.syncNow().catch(() => false);
  await loadProfilesList().catch(() => {});
  await refreshName().catch(() => {});
  return status();
}
