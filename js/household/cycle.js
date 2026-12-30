// The household sync cycle, invites waiting for an owner, and other accounts' spaces.
import { getExternal } from '../store.js';
import * as S from '../sync.js';
import { HouseholdError, I, changed, hall, serial, set_lastError, tx, wipeLocal } from './core.js';
import { fetchView } from './records.js';
import { askTogether, othersOf, takeView } from './ahead.js';
import { adoptOrphanItems, ensurePersonCard, keepPast, rebuildFam, setFam } from './family.js';
import { closeProfile, openCtx } from './external.js';
import { spaceNote, syncSpace } from './spaceSync.js';

// ---------- the cycle (called by js/sync.js under the sync lock) ----------
export let checkedThisLoad = false;
export let apiOk = null;
function involved() {
  const st = I().readState();
  return !!(st.hh?.id || st.hh?.joining || st.hhView || !checkedThisLoad);
}

export function askAhead() {
  if (!involved()) return null;
  S.householdApi();
  try { return askTogether(I().readState()); } catch { return null; } // a bad saved household never stops the own account
}
export async function afterOwn(c) {
  apiOk = await S.householdApi();
  if (!c.keys || !involved() || !apiOk) return;
  checkedThisLoad = true;
  try { await householdCycle(c); set_lastError(null); } catch (e) {
    if (I().aborted(e)) throw e;
    set_lastError(e instanceof HouseholdError ? e.message : S.plainError(e));
    console.warn('Household:', e?.message || e);
  }
  changed();
}
async function householdCycle(c) {
  const keys = c.keys;
  const st0 = I().readState();
  const h = await fetchView(takeView(c));
  c.alive();
  if (!h) { await notInHousehold(st0); setFam(null, ''); return; }
  if (st0.hhGone) I().patchState({ hhGone: null });
  if (st0.hh?.joining) I().patchState((x) => ({ hh: { ...(x.hh || {}), joining: null } }));
  await ensurePersonCard(h, keys).catch((e) => console.warn('Household: person card', e?.message || e));
  await syncHouseholdSpaces(c, h);
  c.alive();
  if (h.role === 'owner') waitingInvites(h);
  if (h.role === 'owner') await syncOtherAccounts(c, h);
  else await dropAllAccounts(); // a member keeps no copies of anyone's profiles
  await adoptOrphanItems(c, h).catch((e) => console.warn('Household: family items', e?.message || e));
  await rebuildFam().catch((e) => console.warn('Household: family items', e?.message || e));
}
async function syncHouseholdSpaces(c, h) {
  const list = [{ id: h.spaces.items, kind: 'items' }];
  if (h.spaces.done) list.push({ id: h.spaces.done, kind: 'done' });
  list.push({ id: c.keys.accountId, kind: 'own', aid: c.keys.accountId });
  for (const d of list) {
    try { await syncSpace(c, d); } catch (e) {
      if (I().aborted(e)) throw e;
      if (e?.code === 'NOT_IN_HOUSEHOLD') throw e;
      spaceNote(d.id, { error: S.plainError(e) });
    }
  }
}
async function notInHousehold(st0) {
  if (st0.hh?.id) await wipeLocal({ notice: true });
  // An accepted invite stays "waiting" for 8 days, until an owner adds this account or the invite lapses.
  const j = st0.hh?.joining;
  if (j && Date.now() - (j.at || 0) > 8 * 86400000) I().patchState((x) => ({ hh: { ...(x.hh || {}), joining: null } }));
}

// ---------- invites (owners) ----------
/** Accepted invites wait for any owner to add the person. */
function waitingInvites(h) {
  const waiting = (h.invites || []).filter((i) => i.state === 'accepted')
    .map((i) => ({ id: i.id, username: i.username, displayName: i.displayName || null, name: i.name, role: i.role, canConfirm: true }));
  I().patchState({ hhWaiting: waiting });
}
export function ackNotice(id) { I().patchState((x) => ({ hhNotices: (x.hhNotices || []).filter((n) => n.id !== id) })); changed(); }
export function ackGone() { I().patchState({ hhGone: null }); changed(); }

// ---------- other accounts' spaces (owners) ----------
async function syncOtherAccounts(c, h) {
  const me = c.keys.accountId;
  const members = othersOf(h, me);
  const keep = new Set(members.map((m) => m.accountId));
  const all = await hall('spaces').catch(() => []);
  for (const [id, sp] of all) if (sp?.kind === 'acct' && !keep.has(sp.aid)) await letGo(h, sp.aid);
  for (const m of members) {
    try {
      await syncSpace(c, { id: m.accountId, kind: 'acct', aid: m.accountId });
    } catch (e) {
      if (I().aborted(e)) throw e;
      if (e?.code === 'NOT_IN_HOUSEHOLD' || e?.status === 403) { await letGo(h, m.accountId); continue; }
      spaceNote(m.accountId, { error: e instanceof HouseholdError ? e.message : S.plainError(e) });
    }
  }
}
async function letGo(h, aid) {
  await keepPast(h, aid).catch((e) => console.warn('Household: past chores', e?.message || e));
  await dropAccount(aid);
}
async function dropAllAccounts() {
  for (const [id, sp] of await hall('spaces').catch(() => [])) {
    if (sp?.kind === 'acct') await dropAccount(sp.aid);
    else if (sp?.kind === 'owners') await serial(() => tx(['spaces'], 'readwrite', (os) => { os.spaces.delete(id); })).catch(() => {});
  }
  if (getExternal()) closeProfile();
}
export async function dropAccount(aid) {
  const o = openCtx;
  if (o && o.aid === aid) closeProfile();
  await serial(() => tx(['spaces', 'profiles'], 'readwrite', (os) => {
    os.spaces.delete(aid);
    os.profiles.delete(IDBKeyRange.bound(aid + '/', aid + '/￿'));
  })).catch(() => {});
  I().patchState((x) => { const sp = { ...(x.spaces || {}) }; delete sp[aid]; return { spaces: sp }; });
}

export const set_checkedThisLoad = (v) => (checkedThisLoad = v);
