// Flows the UI starts: create, invite, join, roles, leave, delete.
import * as C from '../syncCrypto.js';
import * as S from '../sync.js';
import { I, PUB_RE, ROLES, changed, editSpace, fail, hget, readView, set_view, wipeLocal } from './core.js';
import { call, clearTrust, dataKey, freshTrust, granteeOk, heldSecrets, keysWithPair, plain, receiveGrants, rosterOf, serverError, trustedNow, wrapTo, writeTrust, zeroAll } from './trust.js';
import { dropRotations, entitled, fetchView, keepRotations, keyringInfo, makeRotation, membersAfter, newSpace } from './records.js';
import { pushSpace } from './spaceSync.js';
import { dropAccount, macOk, set_checkedThisLoad } from './cycle.js';
import { status, withHandle } from './status.js';

// ---------- flows the UI starts ----------
const withLock = (fn) => I().withLock(fn);
async function guardReady(keys = null, dk = null) {
  const r = await S.householdReady();
  if (!r.ok) fail('NOT_READY', readyText(r), { reason: r.reason });
  // Keys and dataKey taken before the lock must still be this account's (another tab may have switched it; QA F2).
  if (keys && (keys.accountId !== I().readState().accountId || (dk && (await I().getKeys())?.check !== keys.check))) fail('NOT_SIGNED_IN', 'The account changed on this device. Try again.');
}
// One message per reason (the catch-all hid which check failed). The code in brackets helps with a screenshot.
function readyText(r) {
  const why = (t) => `${t} (${r.skipped ? 'UNREADABLE' : r.reason})`;
  switch (r.reason) {
    case 'SERVER_TOO_OLD': return 'Your server doesn’t support households yet.';
    case 'LOCKED_OR_PAUSED': return 'Finish signing in on this device first.';
    case 'NOT_SIGNED_IN': return 'Sign in first.';
    case 'NO_PRIVATE_KEYS': return why('This device couldn’t unlock your account keys. Try again and enter your password when asked.');
    case 'NOT_PULLED': return r.skipped
      ? why('Some of your synced items can’t be read on this device, so it can’t start or join a household yet.')
      : why('This device is still downloading your account. Wait until it shows Synced, then try again.');
    case 'LEGACY_REGISTER_KEY': return why('This device is still moving your register key to its new place. Wait until it shows Synced, then try again.');
    default: return why('This device is still getting your account ready. Wait until it shows Synced, then try again.');
  }
}
/** Is the account ready for households? (`householdReady` plus the key pair.) */
export async function ready() {
  const r = await S.householdReady();
  if (!r.ok) return r;
  const k = await I().getKeys();
  return k?.priv ? { ok: true } : { ok: false, reason: 'NO_KEY_PAIR' };
}
/**
 * Get the account ready with the dataKey just unlocked (`dk`): the private record keys and key pair derived from it (a
 * device that signed in long ago holds no dataKey of its own), then full syncs until the guard passes. Unreadable
 * records (`skipped`) don't go away by syncing: no retries then.
 */
async function settle(dk) {
  for (let i = 0; i < 4; i++) {
    const r = await ready();
    if (r.ok || r.skipped || !['NOT_PULLED', 'NO_PRIVATE_KEYS', 'NO_KEY_PAIR', 'LEGACY_REGISTER_KEY'].includes(r.reason)) return;
    // A device whose private keys came before 1.38 (privPulled didn't exist) never pulls everything again on its own.
    if (r.reason === 'NOT_PULLED') I().patchState({ full: true });
    await S.ensurePrivateKeys(dk);
    await S.syncNow().catch(() => false); // joins a running cycle and runs one more after it
    await S.ensureKeyPair(dk);
  }
}

/** Start a household (this account becomes its first owner). */
export async function createHousehold({ name = '', unlockWith = {} } = {}) {
  const nm = String(name || '').trim().slice(0, 40);
  const dk = await dataKey(unlockWith);
  await settle(dk);
  const keys = await keysWithPair(dk);
  const me = keys.accountId;
  await withLock(async () => {
    await guardReady(keys, dk); // the guard and the create call under the same lock (Stage 1 as built #22)
    for (let attempt = 0; attempt < 2; attempt++) {
      const hid = C.b64u(C.randomBytes(16));
      const esH = C.newEpochSecret(), esO = C.newEpochSecret();
      try {
        const grants = [await wrapTo(keys, me, keys.pub, `hk:${hid}`, 0, esH), await wrapTo(keys, me, keys.pub, `ok:${hid}`, 0, esO)];
        let r;
        try { r = await I().authed('POST', '/api/household', { id: hid, grants, keyAuth: await C.keyAuth(dk) }); } catch (e) {
          if (e?.code === 'ID_TAKEN' && attempt === 0) continue;
          throw serverError(e);
        }
        await S.storeKeyringEpoch(`hk:${hid}`, 0, esH);
        await S.storeKeyringEpoch(`ok:${hid}`, 0, esO);
        const h = r.household;
        set_view(h);
        I().patchState((x) => ({ hhView: h, hhGone: null, hh: { ...(x.hh || {}), id: h.id, role: h.role, spaces: h.spaces, joining: null } }));
        writeTrust(freshTrust({ hid: h.id, trusted: {} }));
        const entry = { pub: keys.pub, role: 'owner', addedBy: me, addedAt: I().serverNow() };
        await putRecords(h.spaces.owners, { kind: 'owners', keyring: `ok:${hid}` }, { [`roster/${me}`]: entry });
        await putRecords(h.spaces.items, { kind: 'items', keyring: `hk:${hid}` }, { [`roster/${me}`]: entry, ...(nm ? { meta: { name: nm } } : {}) });
        await pushNow(keys, h);
        break;
      } finally { esH.fill(0); esO.fill(0); }
    }
  });
  S.scheduleSync(0);
  changed();
  return status();
}
/** Queue records for a household space (this device's edits; pushed by the next push of that space). */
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
/** Push the household spaces' pending records now (inside a flow, under the lock). */
async function pushNow(keys, h) {
  const c = { keys, alive: () => {} };
  const list = [{ id: h.spaces.items, kind: 'items', keyring: `hk:${h.id}` }];
  if (h.spaces.owners) list.push({ id: h.spaces.owners, kind: 'owners', keyring: `ok:${h.id}` });
  for (const d of list) {
    const kr = await C.loadKeyring(d.keyring);
    const k = (h.keyrings || []).find((x) => x.id === d.keyring);
    const e = k ? k.epoch : kr?.maxSeen || 0;
    await pushSpace(c, d, e, !!k?.rotateDue);
  }
}

/** Owners: a new invite. The link is shown with Share / Copy. */
export async function makeInvite({ name = '', role = 'member', unlockWith = {} } = {}) {
  if (!ROLES.has(role)) fail('BAD_ROLE', 'Choose member or owner.');
  const nm = String(name || '').trim().slice(0, 40);
  const dk = await dataKey(unlockWith);
  const keys = await keysWithPair(dk);
  return withLock(async () => {
    const h = await fetchView();
    if (!h || h.role !== 'owner') fail('NOT_OWNER', 'Only owners can invite people.');
    const secret = C.b64u(C.randomBytes(32));
    const token = await C.inviteToken(secret);
    const r = await call('POST', '/api/household/invites', { role, name: nm, tokenHash: await C.inviteTokenHash(token), keyAuth: await C.keyAuth(dk) });
    await putRecords(h.spaces.owners, { kind: 'owners', keyring: `ok:${h.id}` }, { [`inv/${r.id}`]: { secret, role, name: nm, by: keys.accountId } });
    await pushNow(keys, h).catch((e) => console.warn('Household: the invite will be stored with the next sync', e?.message || e));
    const frag = C.inviteFragment(r.id, secret, await C.fpr(keys.pub), role);
    await fetchView().catch(() => null);
    changed();
    return { id: r.id, link: `${appUrl()}#${frag}`, expiresAt: r.expiresAt };
  });
}
const appUrl = () => `${location.origin}${location.pathname.replace(/[^/]*$/, '')}`;
export async function revokeInvite(id) {
  const keys = await I().getKeys();
  await withLock(async () => {
    try { await I().authed('DELETE', `/api/household/invites/${encodeURIComponent(id)}`); } catch (e) { if (e?.status !== 404) throw serverError(e); }
    const h = await fetchView();
    if (h?.spaces?.owners) { await putRecords(h.spaces.owners, { kind: 'owners', keyring: `ok:${h.id}` }, { [`inv/${id}`]: null }); if (keys) await pushNow(keys, h).catch(() => {}); }
  });
  changed();
}

/** "#hh=…" (or a whole link) → { id, secret, fpr, role } or null. */
export function parseInviteLink(s) {
  const str = String(s || '');
  const i = str.indexOf('#');
  return C.parseInviteFragment(i >= 0 ? str.slice(i) : str);
}
/** Exactly the link fragment's shape, so trailing punctuation ("…m.", "(…m)") is left out. */
export const INVITE_RE = /#hh=[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{22}\.[mo](?![A-Za-z0-9_-])/;
/** A household invite link anywhere in pasted text (a whole message works): the parsed invite, or null. */
export function inviteFromText(text) {
  const m = INVITE_RE.exec(String(text || ''));
  return m ? parseInviteLink(m[0]) : null;
}
/** The invite in this page's address (removed from the address and history), or null. */
export function inviteFromLocation() {
  const inv = parseInviteLink(location.hash || '');
  if (inv) { try { history.replaceState(null, '', location.pathname + location.search); } catch { /* ignore */ } }
  return inv;
}
/** The X-Household-Invite header value for a sign-up through this invite (sync.createAccount uses it). */
export async function signupHeader(fragment) {
  const inv = typeof fragment === 'string' ? parseInviteLink(fragment) : fragment;
  if (!inv) fail('INVITE_INVALID', plain.INVITE_INVALID);
  return `${inv.id}.${await C.inviteToken(inv.secret)}`;
}
/** What the invite is (before joining); the inviter's key is checked against the link. Works signed out. */
export async function peekInvite(fragment) {
  const inv = typeof fragment === 'string' ? parseInviteLink(fragment) : fragment;
  if (!inv) fail('INVITE_INVALID', plain.INVITE_INVALID);
  const token = await C.inviteToken(inv.secret);
  let r;
  try { r = await I().api('POST', `/api/household/invites/${inv.id}/peek`, { token }); } catch (e) { throw serverError(e); }
  const pub = r?.inviter?.pub;
  if (typeof pub !== 'string' || !PUB_RE.test(pub) || (await C.fpr(pub)) !== inv.fpr || r.role !== inv.role) fail('INVITE_UNVERIFIED', plain.INVITE_UNVERIFIED);
  return { id: inv.id, role: r.role, name: r.name || '', inviter: { accountId: r.inviter.accountId, username: r.inviter.username, displayName: r.inviter.displayName || null, pub }, expiresAt: r.expiresAt, token, inv };
}
/** Join by the link: this account's keys go to the inviter; an owner then confirms ("Waiting for <inviter> to confirm"). */
export async function acceptInvite(fragment, { unlockWith = {} } = {}) {
  const dk = await dataKey(unlockWith);
  await settle(dk);
  const keys = await keysWithPair(dk);
  const me = keys.accountId;
  const out = await withLock(async () => {
    await guardReady(keys, dk); // the guard and the accept call under the same lock (Stage 1 as built #22)
    const p = await peekInvite(fragment);
    if (p.inviter.accountId === me) fail('INVITE_INVALID', plain.INVITE_INVALID);
    const mac = await C.inviteMac(p.inv.secret, p.id, me, keys.pub, p.role);
    // Every epoch of the own keyring this device holds, to the inviter (the only owner it can verify yet); the server
    // answers which epochs it needs when that differs (GRANTS_INCOMPLETE { epochs }).
    const kr = await C.loadKeyring(me);
    let epochs = [0, ...Object.keys(kr?.epochs || {}).map(Number).filter((e) => e > 0)];
    for (let attempt = 0; attempt < 2; attempt++) {
      const held = await heldSecrets(keys, [me], dk);
      let grants;
      try {
        const mine = held.get(me) || new Map();
        if (epochs.some((e) => !mine.has(e))) fail('NOT_READY', 'This device doesn’t hold all of your keys yet. Sync once and try again.', { reason: 'MISSING_EPOCHS' });
        grants = [];
        for (const e of epochs) grants.push(await wrapTo(keys, p.inviter.accountId, p.inviter.pub, me, e, mine.get(e)));
      } finally { zeroAll(held); }
      try {
        await I().authed('POST', `/api/household/invites/${p.id}/accept`, { token: p.token, mac, grants, keyAuth: await C.keyAuth(dk) });
        break;
      } catch (e) {
        if (e?.code === 'GRANTS_INCOMPLETE' && Array.isArray(e.data?.epochs) && attempt === 0) { epochs = e.data.epochs.filter(Number.isSafeInteger); continue; }
        throw serverError(e);
      }
    }
    // The inviter's key (checked by the link's fingerprint) is trusted from now on, on every device of this account.
    const pending = { id: p.id, inviter: p.inviter.username, inviterName: withHandle(p.inviter), role: p.role, at: Date.now() };
    writeTrust(freshTrust({ hid: null, pending, at: Date.now(), trusted: { [p.inviter.accountId]: { pub: p.inviter.pub, role: 'owner' } }, seen: { [p.inviter.accountId]: p.inviter.pub } }));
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

/**
 * Owners (the inviter's account): add the person who accepted. The MAC is checked against inv/<id> first; the roster
 * entries are written before the keys are granted.
 */
export async function confirmJoin(inviteId, { unlockWith = {} } = {}) {
  const dk = await dataKey(unlockWith);
  const keys = await keysWithPair(dk);
  const me = keys.accountId;
  await withLock(async () => {
    let h = await fetchView();
    if (!h || h.role !== 'owner') fail('NOT_OWNER', 'Only owners can add people.');
    const inv = (h.invites || []).find((x) => x.id === inviteId);
    if (!inv || inv.state !== 'accepted') fail('INVITE_STATE', plain.INVITE_STATE);
    const sp = await hget('spaces', h.spaces.owners).catch(() => null);
    const rec = sp?.recs?.[`inv/${inviteId}`]?.v || sp?.pending?.[`inv/${inviteId}`]?.v || null;
    if (!rec) fail('NOT_VERIFIABLE', 'This device can’t check this invite yet. Sync and try again.');
    if (rec.by && rec.by !== me) fail('NOT_INVITER', 'Only the person who sent this invite can add them.');
    if (!(await macOk(rec, inv))) {
      await I().authed('POST', `/api/household/invites/${inviteId}/reject`, {}).catch(() => {});
      fail('UNVERIFIED', `Couldn’t verify ${withHandle(inv) || 'this person'}. Send a new invite.`);
    }
    const p = inv.accountId, role = rec.role;
    if (role === 'owner') await guardReady(keys, dk); // grants of the own keyring (Stage 1 as built #22)
    const entry = { pub: inv.pub, role, addedBy: me, addedAt: I().serverNow() };
    await putRecords(h.spaces.owners, { kind: 'owners', keyring: `ok:${h.id}` }, { [`roster/${p}`]: entry });
    await putRecords(h.spaces.items, { kind: 'items', keyring: `hk:${h.id}` }, { [`roster/${p}`]: entry });
    await pushNow(keys, h);
    // The roster entries must be in the account before the person gets any key (QA L3).
    const left = async (id) => !!(await hget('spaces', id).catch(() => null))?.pending?.[`roster/${p}`];
    if ((await left(h.spaces.owners)) || (await left(h.spaces.items))) fail('NOT_SYNCED', 'Couldn’t save the household list. Check your connection and try again.');
    for (let attempt = 0; attempt < 2; attempt++) {
      const krs = [`hk:${h.id}`, ...(role === 'owner' ? [`ok:${h.id}`, me, ...(h.members || []).filter((m) => m.accountId !== me).map((m) => m.accountId)] : [])];
      const held = await heldSecrets(keys, krs, dk);
      let grants = [];
      try {
        for (const [kr, eps] of held) for (const [e, es] of eps) grants.push(await wrapTo(keys, p, inv.pub, kr, e, es));
      } finally { zeroAll(held); }
      try { await I().authed('POST', `/api/household/invites/${inviteId}/confirm`, { grants, keyAuth: await C.keyAuth(dk) }); break; } catch (e) {
        if (e?.code === 'EPOCH' && attempt === 0) { await receiveGrants(keys, await trustedNow(keys)); h = await fetchView(); continue; }
        if (e?.code === 'INVITE_STATE' || e?.code === 'IN_HOUSEHOLD') {
          await putRecords(h.spaces.owners, { kind: 'owners', keyring: `ok:${h.id}` }, { [`roster/${p}`]: null });
          await putRecords(h.spaces.items, { kind: 'items', keyring: `hk:${h.id}` }, { [`roster/${p}`]: null });
          await pushNow(keys, h).catch(() => {});
        }
        throw serverError(e);
      }
    }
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

/** Run a membership change with its rotations (retried once when someone else rotated first). */
async function membershipChange({ unlockWith, required, send, after: afterFn, roster }) {
  const dk = await dataKey(unlockWith);
  const keys = await keysWithPair(dk);
  return withLock(async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const h = await fetchView();
      if (!h) fail('NOT_IN_HOUSEHOLD', plain.NOT_IN_HOUSEHOLD);
      await receiveGrants(keys, await trustedNow(keys));
      const trusted = await trustedNow(keys);
      const after = membersAfter(h, afterFn);
      const made = [];
      try {
        for (const kr of required(h)) {
          const info = keyringInfo(h, kr);
          if (!info) fail('NOT_READY', 'This device doesn’t hold all of the household keys yet. Sync and try again.');
          made.push(await makeRotation(keys, kr, info.epoch, entitled(kr, after), trusted));
        }
        if (roster) await roster(h, keys, 'before');
        await send(h, made.map((m) => m.rot), await C.keyAuth(dk));
        await keepRotations(made);
        if (roster) await roster(h, keys, 'after');
        await fetchView().catch(() => null);
        return;
      } catch (e) {
        dropRotations(made);
        if (e?.code === 'EPOCH' && attempt === 0) continue;
        throw serverError(e);
      }
    }
  }).finally(() => { S.scheduleSync(0); changed(); });
}
const acctKeyrings = (h, except = []) => (h.members || []).map((m) => m.accountId).filter((a) => !except.includes(a));

/** Owners: make someone an owner (grants only) or a member (rotations: ok and every other account keyring). */
export async function setRole(aid, role, { unlockWith = {} } = {}) {
  if (!ROLES.has(role)) fail('BAD_ROLE', 'Choose member or owner.');
  const me = (await I().getKeys())?.accountId;
  if (role === 'owner') {
    const dk = await dataKey(unlockWith);
    const keys = await keysWithPair(dk);
    await withLock(async () => {
      const h = await fetchView();
      if (!h || h.role !== 'owner') fail('NOT_OWNER', 'Only owners can change roles.');
      const t = (h.members || []).find((m) => m.accountId === aid);
      if (!t) fail('NOT_FOUND', 'Not in this household.');
      if (t.role === 'owner') return;
      await guardReady(keys, dk); // grants of the own keyring (Stage 1 as built #22)
      const trusted = await trustedNow(keys);
      if (!trusted[aid] || trusted[aid].pub !== t.pub) fail('UNVERIFIED', `Couldn’t verify ${withHandle(t)}.`);
      await setRosterRole(h, keys, aid, 'owner', trusted);
      const t2 = await trustedNow(keys);
      if (!granteeOk(`ok:${h.id}`, aid, t2)) fail('UNVERIFIED', `Couldn’t verify ${withHandle(t)}.`);
      const krs = [`ok:${h.id}`, ...acctKeyrings(h, [aid])];
      const held = await heldSecrets(keys, krs, dk);
      const grants = [];
      try { for (const [kr, eps] of held) for (const [e, es] of eps) grants.push(await wrapTo(keys, aid, trusted[aid].pub, kr, e, es)); } finally { zeroAll(held); }
      try { await I().authed('POST', `/api/household/members/${aid}/role`, { role: 'owner', grants, keyAuth: await C.keyAuth(dk) }); } catch (e) {
        await setRosterRole(h, keys, aid, t.role, trusted).catch(() => {});
        throw serverError(e);
      }
      await fetchView().catch(() => null);
    }).finally(() => { S.scheduleSync(0); changed(); });
    return;
  }
  // Demote: the owners' roster first says "member" (so no device wraps owner keys to them any more), then the change.
  await membershipChange({
    unlockWith,
    required: (h) => (aid === me ? [] : [`ok:${h.id}`, ...acctKeyrings(h, [aid])]),
    after: (ms) => ms.map((m) => (m.accountId === aid ? { ...m, role: 'member' } : m)),
    roster: async (h, keys, when) => { if (when === 'before') await setRosterRole(h, keys, aid, 'member', await trustedNow(keys)); },
    send: (h, rotations, keyAuth) => I().authed('POST', `/api/household/members/${aid}/role`, { role: 'member', rotations, keyAuth }),
  });
}
async function setRosterRole(h, keys, aid, role, trusted) {
  const e = trusted[aid] || (h.members || []).find((m) => m.accountId === aid);
  if (!e?.pub) return;
  const cur = rosterOf(await hget('spaces', h.spaces.owners).catch(() => null))[aid] || {};
  const entry = { pub: e.pub, role, addedBy: cur.addedBy || keys.accountId, addedAt: cur.addedAt || I().serverNow() };
  await putRecords(h.spaces.owners, { kind: 'owners', keyring: `ok:${h.id}` }, { [`roster/${aid}`]: entry });
  await putRecords(h.spaces.items, { kind: 'items', keyring: `hk:${h.id}` }, { [`roster/${aid}`]: entry });
  await pushNow(keys, h);
}

/** Owners: remove someone (rotations as in the table; their own data stays theirs). */
export async function removeMember(aid, { unlockWith = {} } = {}) {
  let target = null;
  await membershipChange({
    unlockWith,
    required: (h) => {
      target = (h.members || []).find((m) => m.accountId === aid);
      if (!target) fail('NOT_FOUND', 'Not in this household.');
      return target.role === 'member' ? [`hk:${h.id}`] : [`hk:${h.id}`, `ok:${h.id}`, ...acctKeyrings(h, [aid])];
    },
    after: (ms) => ms.filter((m) => m.accountId !== aid),
    send: (h, rotations, keyAuth) => I().authed('DELETE', `/api/household/members/${aid}`, { rotations, keyAuth }),
    roster: async (h, keys, when) => {
      if (when !== 'after') return;
      await putRecords(h.spaces.owners, { kind: 'owners', keyring: `ok:${h.id}` }, { [`roster/${aid}`]: null });
      await putRecords(h.spaces.items, { kind: 'items', keyring: `hk:${h.id}` }, { [`roster/${aid}`]: null });
      const h2 = await fetchView().catch(() => null);
      if (h2) await pushNow(keys, h2).catch(() => {});
      await dropAccount(aid);
    },
  });
}

/** Leave the household (the own keyring rotates; a last person leaving deletes it). Copies of others' data go. */
export async function leave({ unlockWith = {} } = {}) {
  // Members can't leave (#165): only an owner removes them. Checked before any key work (the server refuses it too).
  if (readView()?.role !== 'owner') throw Object.assign(new Error('Only an owner can remove you from the household.'), { code: 'MEMBER_CANNOT_LEAVE' });
  const me = (await I().getKeys())?.accountId;
  await membershipChange({
    unlockWith,
    required: (h) => ((h.members || []).length > 1 ? [me] : []),
    after: (ms) => ms.filter((m) => m.accountId !== me),
    send: (h, rotations, keyAuth) => I().authed('POST', '/api/household/leave', { rotations, keyAuth }),
  });
  await wipeLocal();
  clearTrust();
  S.scheduleSync(0);
  changed();
}

/** Owners: delete the household (password, or a fresh session). People's own data is never touched. */
export async function deleteHousehold({ password = null } = {}) {
  const body = {};
  if (password) body.authKey = await authKeyFor(password);
  else { const dk = await I().keyOnHand().catch(() => null); if (dk) body.keyAuth = await C.keyAuth(dk); }
  await withLock(async () => { try { await I().authed('DELETE', '/api/household', body); } catch (e) { throw serverError(e); } });
  await wipeLocal();
  clearTrust();
  S.scheduleSync(0);
  changed();
}
const authKeyFor = (password) => I().authKeyOf(password);
