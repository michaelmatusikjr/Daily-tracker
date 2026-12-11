// Sign-out check and the status for the UI.
import * as S from '../sync.js';
import { I, hall, hget, lastError, needsUnlock, readView } from './core.js';
import { trustRec } from './trust.js';
import { apiOk } from './cycle.js';

// ---------- sign-out ----------
/** Edits to other people's profiles that haven't synced (after syncing every space): { pending, text }. */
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
export let profilesCache = new Map(); // aid → [{ pid, name, avatar }]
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
/** The name to show for a person (display name, else the username); p has { displayName?, username? }. */
/** Name + @handle when a display name differs from the username: for every identity / trust sentence (names aren't unique). */
// #167: without a display name, the name the owner typed on the invite ("Maddie") is shown, with the username under it.
const nameOf = (p) => (p && (p.displayName || p.inviteName)) || '';
export const withHandle = (p) => (nameOf(p) && nameOf(p) !== p.username ? `${nameOf(p)} (@${p.username})` : (p && p.username) || '');
export const shownName = (p) => (p && (nameOf(p) || p.username)) || '';
export function status() {
  const st = I().readState();
  const h = readView();
  const me = st.accountId;
  const unverified = Array.isArray(st.hhUnverified) ? st.hhUnverified : [];
  const members = h?.members || [];
  const people = members.map((m) => ({
    accountId: m.accountId, username: m.username, displayName: m.displayName || null, inviteName: m.inviteName || null, role: m.role, me: m.accountId === me, joinedAt: m.joinedAt,
    verified: m.accountId === me || !unverified.includes(m.username), profiles: profilesCache.get(m.accountId) || [],
  }));
  const tr = trustRec();
  return {
    available: S.accountsAvailable() && !!st.token && apiOk !== false,
    household: h ? { id: h.id, name: householdName(), role: h.role, createdAt: h.createdAt } : null,
    joining: !h && (st.hh?.joining || tr?.pending) ? (() => { const j = st.hh?.joining || tr.pending; return { inviter: j.inviter, inviterName: j.inviterName || j.inviter, role: j.role, at: j.at }; })() : null,
    people,
    canSeeMine: members.filter((m) => m.role === 'owner' && m.accountId !== me && !unverified.includes(m.username)).map((m) => m.username),
    canSeeMineNames: members.filter((m) => m.role === 'owner' && m.accountId !== me && !unverified.includes(m.username)).map(withHandle),
    waiting: h?.role === 'owner' ? (st.hhWaiting || []).filter((w) => (h.invites || []).some((i) => i.id === w.id && i.state === 'accepted')) : [],
    invites: h?.role === 'owner' ? (h.invites || []).filter((i) => i.state === 'open').map((i) => ({ id: i.id, name: i.name, role: i.role, expiresAt: i.expiresAt })) : [],
    unverified,
    notices: Array.isArray(st.hhNotices) ? st.hhNotices.map((n) => ({ id: n.id, text: n.text })) : [],
    gone: st.hhGone || null,
    needsUnlock,
    error: lastError,
  };
}
let nameCache = '';
const householdName = () => nameCache;
export async function refreshName() {
  const st = I().readState();
  const id = st.hh?.spaces?.items;
  const sp = id ? await hget('spaces', id).catch(() => null) : null;
  nameCache = sp?.pending?.meta?.v?.name || sp?.recs?.meta?.v?.name || '';
}
/** Sync now, then the status. */
export async function refresh() {
  await S.syncNow().catch(() => false);
  await loadProfilesList().catch(() => {});
  await refreshName().catch(() => {});
  return status();
}
