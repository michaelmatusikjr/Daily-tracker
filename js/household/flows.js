// Flows the UI starts: create, invite, join, roles, leave, delete.
import * as C from '../syncCrypto.js';
import * as S from '../sync.js';
import { I, ROLES, changed, editSpace, fail, hget, readView, set_view, wipeLocal } from './core.js';
import { call, plain, serverError } from './errors.js';
import { fetchView, newSpace } from './records.js';
import { pushSpace } from './spaceSync.js';
import { dropAccount, set_checkedThisLoad } from './cycle.js';
import { keepPast } from './family.js';
import { status, withHandle } from './status.js';
import { normAvatar } from '../store/normalize.js';

// ---------- flows the UI starts ----------
const withLock = (fn) => I().withLock(fn);
async function guardReady() {
  const r = await S.householdReady();
  if (!r.ok) fail('NOT_READY', readyText(r), { reason: r.reason });
}
function readyText(r) {
  switch (r.reason) {
    case 'SERVER_TOO_OLD': return 'Your server needs updating first.';
    case 'LOCKED_OR_PAUSED': return 'Finish signing in on this device first.';
    case 'NOT_SIGNED_IN': return 'Sign in first.';
    case 'NOT_PULLED': return r.skipped
      ? 'Some of your synced items can’t be read on this device, so it can’t start or join a household yet.'
      : 'This device is still downloading your account. Wait until it shows Synced, then try again.';
    case 'LEGACY_REGISTER_KEY': return 'This device is still moving your register key to its new place. Wait until it shows Synced, then try again.';
    default: return 'This device is still getting your account ready. Wait until it shows Synced, then try again.';
  }
}
export const ready = () => S.householdReady();
/** A first sync still running is waited for (twice at most); unreadable records don't go away by syncing. */
async function settle() {
  for (let i = 0; i < 2; i++) {
    const r = await ready();
    if (r.ok || r.skipped || r.reason !== 'NOT_PULLED') return;
    I().patchState({ full: true });
    await S.syncNow().catch(() => false);
  }
}
function signedIn() {
  const me = I().readState().accountId;
  if (!me) fail('NOT_SIGNED_IN', 'Sign in first.');
  return me;
}

export async function createHousehold({ name = '' } = {}) {
  const nm = String(name || '').trim().slice(0, 40);
  await settle();
  signedIn();
  await withLock(async () => {
    await guardReady(); // the guard and the call under the same lock
    for (let attempt = 0; attempt < 2; attempt++) {
      const hid = C.b64u(C.randomBytes(16));
      let r;
      try { r = await I().authed('POST', '/api/household', { id: hid }); } catch (e) {
        if (e?.code === 'ID_TAKEN' && attempt === 0) continue;
        throw serverError(e);
      }
      const h = r.household;
      set_view(h);
      I().patchState((x) => ({ hhView: h, hhGone: null, hh: { ...(x.hh || {}), id: h.id, role: h.role, spaces: h.spaces, joining: null } }));
      if (nm) {
        await putRecords(h.spaces.items, { kind: 'items' }, { meta: { name: nm } });
        await pushSpace({ keys: await I().getKeys(), alive: () => {} }, { id: h.spaces.items, kind: 'items' }).catch((e) => console.warn('Household: the name will be saved with the next sync', e?.message || e));
      }
      break;
    }
  });
  S.scheduleSync(0);
  changed();
  return status();
}
/** Owners set (an avatar) or remove (null) the household picture. It rides the items-space meta record with the name. */
export async function setHouseholdAvatar(avatar) {
  if (avatar !== null && (typeof avatar !== 'object' || (avatar.type === 'photo' && normAvatar(avatar).type !== 'photo'))) fail('BAD_PHOTO', 'That picture couldn’t be used.');
  const av = avatar && normAvatar(avatar);
  await withLock(async () => {
    const h = readView();
    if (!h || h.role !== 'owner') fail('NOT_OWNER', 'Only owners can change the household picture.');
    const sp = await hget('spaces', h.spaces.items).catch(() => null);
    const cur = (sp?.pending?.meta || sp?.recs?.meta)?.v || {};
    await putRecords(h.spaces.items, { kind: 'items' }, { meta: metaWith(cur, { avatar: av || undefined }) });
    await pushSpace({ keys: await I().getKeys(), alive: () => {} }, { id: h.spaces.items, kind: 'items' }).catch((e) => console.warn('Household: the picture will be saved with the next sync', e?.message || e));
  });
  S.scheduleSync(0);
  changed();
}
// The meta record carries the name, picture and week start: a change to one keeps the others.
function metaWith(cur, patch) {
  const out = { name: typeof cur.name === 'string' ? cur.name : '' };
  const av = 'avatar' in patch ? patch.avatar : cur.avatar && typeof cur.avatar === 'object' ? cur.avatar : undefined;
  const ws = 'weekStart' in patch ? patch.weekStart : cur.weekStart;
  if (av) out.avatar = av;
  else if (!('avatar' in patch) && typeof cur.photo === 'string') out.photo = cur.photo;
  if (ws === 1) out.weekStart = 1;
  return out;
}
/** Owners pick the household's first day of the week: 0 Sunday (the default), 1 Monday. */
export async function setHouseholdWeekStart(n) {
  if (n !== 0 && n !== 1) fail('BAD_DAY', 'Choose Sunday or Monday.');
  await withLock(async () => {
    const h = readView();
    if (!h || h.role !== 'owner') fail('NOT_OWNER', 'Only owners can change when the week starts.');
    const sp = await hget('spaces', h.spaces.items).catch(() => null);
    const cur = (sp?.pending?.meta || sp?.recs?.meta)?.v || {};
    await putRecords(h.spaces.items, { kind: 'items' }, { meta: metaWith(cur, { weekStart: n }) });
    await pushSpace({ keys: await I().getKeys(), alive: () => {} }, { id: h.spaces.items, kind: 'items' }).catch((e) => console.warn('Household: the week start will be saved with the next sync', e?.message || e));
  });
  S.scheduleSync(0);
  changed();
}
export async function putRecords(spaceId, desc, recs) {
  const dev = I().deviceId();
  await editSpace(spaceId, (cur) => {
    const x = cur || newSpace({ id: spaceId, ...desc });
    for (const [k, v] of Object.entries(recs)) {
      const prev = Math.max(x.recs[k]?.t || 0, x.pending[k]?.t || 0);
      x.pending[k] = { v, t: I().editTime(prev), dev };
    }
    return x;
  });
}

export async function makeInvite({ name = '', role = 'member' } = {}) {
  if (!ROLES.has(role)) fail('BAD_ROLE', 'Choose member or owner.');
  const nm = String(name || '').trim().slice(0, 40);
  return withLock(async () => {
    const h = await fetchView();
    if (!h || h.role !== 'owner') fail('NOT_OWNER', 'Only owners can invite people.');
    const secret = C.b64u(C.randomBytes(32));
    const token = await C.inviteToken(secret);
    const r = await call('POST', '/api/household/invites', { role, name: nm, tokenHash: await C.inviteTokenHash(token) });
    await fetchView().catch(() => null);
    changed();
    return { id: r.id, link: `${appUrl()}#${C.inviteFragment(r.id, secret, role)}`, expiresAt: r.expiresAt };
  });
}
const appUrl = () => `${location.origin}${location.pathname.replace(/[^/]*$/, '')}`;
export async function revokeInvite(id) {
  await withLock(async () => {
    try { await I().authed('DELETE', `/api/household/invites/${encodeURIComponent(id)}`); } catch (e) { if (e?.status !== 404) throw serverError(e); }
    await fetchView().catch(() => null);
  });
  changed();
}

export function parseInviteLink(s) {
  const str = String(s || '');
  const i = str.indexOf('#');
  return C.parseInviteFragment(i >= 0 ? str.slice(i) : str);
}
/** Exactly the fragment's shape, so trailing punctuation is left out (links made before 3.0 carry a key check too). */
export const INVITE_RE = /#hh=[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}(?:\.[A-Za-z0-9_-]{22})?\.[mo](?![A-Za-z0-9_-])/;
export function inviteFromText(text) {
  const m = INVITE_RE.exec(String(text || ''));
  return m ? parseInviteLink(m[0]) : null;
}
export function inviteFromLocation() {
  const inv = parseInviteLink(location.hash || '');
  if (inv) { try { history.replaceState(history.state, '', location.pathname + location.search); } catch { } }
  return inv;
}
export async function signupHeader(fragment) {
  const inv = typeof fragment === 'string' ? parseInviteLink(fragment) : fragment;
  if (!inv) fail('INVITE_INVALID', plain.INVITE_INVALID);
  return `${inv.id}.${await C.inviteToken(inv.secret)}`;
}
export async function peekInvite(fragment) {
  const inv = typeof fragment === 'string' ? parseInviteLink(fragment) : fragment;
  if (!inv) fail('INVITE_INVALID', plain.INVITE_INVALID);
  const token = await C.inviteToken(inv.secret);
  let r;
  try { r = await I().api('POST', `/api/household/invites/${inv.id}/peek`, { token }); } catch (e) { throw serverError(e); }
  if (!r?.inviter?.accountId || r.role !== inv.role) fail('INVITE_INVALID', plain.INVITE_INVALID);
  return { id: inv.id, role: r.role, name: r.name || '', inviter: { accountId: r.inviter.accountId, username: r.inviter.username, displayName: r.inviter.displayName || null }, expiresAt: r.expiresAt, token, inv };
}
export async function acceptInvite(fragment) {
  await settle();
  const me = signedIn();
  const out = await withLock(async () => {
    await guardReady(); // the guard and the call under the same lock
    const p = await peekInvite(fragment);
    if (p.inviter.accountId === me) fail('INVITE_INVALID', plain.INVITE_INVALID);
    try { await I().authed('POST', `/api/household/invites/${p.id}/accept`, { token: p.token }); } catch (e) { throw serverError(e); }
    const pending = { id: p.id, inviter: p.inviter.username, inviterName: withHandle(p.inviter), role: p.role, at: Date.now() };
    I().patchState((x) => ({ hhGone: null, hh: { ...(x.hh || {}), joining: pending } }));
    return { state: 'accepted', inviter: p.inviter.username, inviterName: withHandle(p.inviter) };
  });
  set_checkedThisLoad(false);
  S.scheduleSync(0);
  changed();
  return out;
}
export async function declineInvite(fragment) {
  const inv = typeof fragment === 'string' ? parseInviteLink(fragment) : fragment;
  if (!inv) fail('INVITE_INVALID', plain.INVITE_INVALID);
  const token = await C.inviteToken(inv.secret);
  try { await I().authed('POST', `/api/household/invites/${inv.id}/decline`, { token }); } catch (e) { throw serverError(e); }
}

export async function confirmJoin(inviteId) {
  await withLock(async () => {
    const h = await fetchView();
    if (!h || h.role !== 'owner') fail('NOT_OWNER', 'Only owners can add people.');
    const inv = (h.invites || []).find((x) => x.id === inviteId);
    if (!inv || inv.state !== 'accepted') fail('INVITE_STATE', plain.INVITE_STATE);
    try { await I().authed('POST', `/api/household/invites/${encodeURIComponent(inviteId)}/confirm`, {}); } catch (e) { throw serverError(e); }
    await fetchView().catch(() => null);
  });
  S.scheduleSync(0);
  changed();
  return status();
}
export async function rejectJoin(inviteId) {
  await withLock(async () => { try { await I().authed('POST', `/api/household/invites/${encodeURIComponent(inviteId)}/reject`, {}); } catch (e) { throw serverError(e); } await fetchView().catch(() => null); });
  changed();
}

export async function setRole(aid, role) {
  if (!ROLES.has(role)) fail('BAD_ROLE', 'Choose member or owner.');
  await withLock(async () => {
    const h = await fetchView();
    if (!h || h.role !== 'owner') fail('NOT_OWNER', 'Only owners can change roles.');
    if (!(h.members || []).some((m) => m.accountId === aid)) fail('NOT_FOUND', 'Not in this household.');
    await call('POST', `/api/household/members/${aid}/role`, { role });
    await fetchView().catch(() => null);
  }).finally(() => { S.scheduleSync(0); changed(); });
}

export async function removeMember(aid) {
  await withLock(async () => {
    const h = await fetchView();
    if (!h) fail('NOT_IN_HOUSEHOLD', plain.NOT_IN_HOUSEHOLD);
    if (!(h.members || []).some((m) => m.accountId === aid)) fail('NOT_FOUND', 'Not in this household.');
    await keepPast(h, aid);
    await call('DELETE', `/api/household/members/${aid}`, {});
    await dropAccount(aid);
    await fetchView().catch(() => null);
  }).finally(() => { S.scheduleSync(0); changed(); });
}

export async function leave() {
  if (readView()?.role !== 'owner') throw Object.assign(new Error('Only an owner can remove you from the household.'), { code: 'MEMBER_CANNOT_LEAVE' });
  await withLock(() => call('POST', '/api/household/leave', {}));
  await wipeLocal();
  S.scheduleSync(0);
  changed();
}

/** People's own data is never touched. */
export async function deleteHousehold({ password = null, google = null } = {}) {
  const body = password ? { authKey: await I().authKeyOf(password) } : google ? { google: { challengeId: google.challengeId, idToken: google.idToken } } : {};
  await withLock(async () => { try { await I().authed('DELETE', '/api/household', body); } catch (e) { throw serverError(e); } });
  await wipeLocal();
  S.scheduleSync(0);
  changed();
}
