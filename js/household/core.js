// Shared helpers, errors, change listeners, the household IndexedDB and the view cache.
import { closeExternal, getExternal } from '../store.js';
import * as S from '../sync.js';
import { fillAvatars, setFam } from './family.js';
import { set_openCtx } from './external.js';
import { dropKeyrings, oldRowsOf } from './cycle.js';
import { loadProfilesList, refreshName } from './status.js';

// Households, stage 2: the data and crypto layer (SYNC.md › Households (backlog #149, stage 2–4), "Stage 2 as built").
// No UI here: Settings › Household and the profile menu build on the API below.
//
// ---------------------------------------------------------------------------------------------------------------------
// API for the UI (all async unless noted). Errors are HouseholdError { code, message (plain words to show) }, or a
// SyncError from js/sync.js (status 0: offline). `unlockWith` = { password } (or { recovery }) when the data key isn't on
// this device right now (error code NEED_UNLOCK: ask for the password, then call again with it).
//
//   status() (sync, from cache) → {
//     available,             // the server has households (else hide Household)
//     household: null | { id, name, role: 'owner'|'member', createdAt },
//     joining: null | { inviter: username, role, at },   // accepted, waiting for an owner to confirm
//     people: [{ accountId, username, role, me, verified, joinedAt,
//                profiles: [{ pid, name, avatar }] }],  // profiles: owners only (other accounts' synced profiles)
//     canSeeMine: [username],   // the owners (verified roster): "These people can see your synced profiles"
//     waiting: [{ id, username, name, role, canConfirm, verified }],  // owners: accepted invites to confirm / reject
//     invites: [{ id, name, role, expiresAt }],         // owners: open invites
//     unverified: [username],   // members the device couldn't verify ("Couldn't verify <name>")
//     notices: [{ id, text }],  // one-time notes (e.g. a rejected acceptance whose MAC didn't verify); ackNotice(id)
//     gone: null | { at },       // "You're no longer in the household" (show once; ackGone())
//     needsUnlock,               // a rotation or key grant waits for the data key (unlock once)
//     error: null | string,      // the last household sync problem (plain words)
//   }
//   onChange(fn) → unsubscribe        refresh() → status() after a sync (also syncs)
//   ready() → { ok, reason }          (sync.householdReady: NOT_SIGNED_IN, LOCKED_OR_PAUSED, SERVER_TOO_OLD,
//                                      NO_PRIVATE_KEYS, NOT_PULLED, LEGACY_REGISTER_KEY; plus NO_KEY_PAIR)
//   createHousehold({ name, unlockWith }) → status()
//        codes: NOT_READY (+ reason), IN_HOUSEHOLD, NO_KEY_PAIR, SECURITY_UPDATE_FIRST, NEED_UNLOCK, LIMIT
//   makeInvite({ name, role: 'member'|'owner', unlockWith }) → { id, link, expiresAt }
//        codes: NOT_OWNER, TOO_MANY_INVITES, HOUSEHOLD_FULL, NEED_UNLOCK
//   revokeInvite(id)
//   parseInviteLink(hashOrUrl) (sync) → { id, secret, fpr, role } | null      inviteFromLocation() (sync, clears #hh=)
//   peekInvite(fragment) → { id, role, name, inviter: { accountId, username }, expiresAt }   (works signed out)
//        codes: INVITE_INVALID ("isn't valid any more"), INVITE_UNVERIFIED ("can't be verified")
//   acceptInvite(fragment, { unlockWith }) → { state: 'accepted', inviter }   (then "Waiting for <inviter> to confirm")
//        codes: NOT_READY, IN_HOUSEHOLD, NO_KEY_PAIR, INVITE_INVALID, INVITE_UNVERIFIED, NEED_UNLOCK
//   declineInvite(fragment)
//   New accounts: sync.createAccount({ username, password, householdInvite: fragment }) makes the account with the
//   invite (codes in its message: INVITE_SIGNUP_NOT_ALLOWED), then call acceptInvite(fragment) (it waits for the first
//   sync and the key pair).
//   confirmJoin(inviteId, { unlockWith }) → status()     codes: NOT_VERIFIABLE, NOT_INVITER, INVITE_STATE, NEED_UNLOCK
//   rejectJoin(inviteId)
//   setRole(accountId, 'owner'|'member', { unlockWith })  codes: LAST_OWNER, UNVERIFIED, NEED_UNLOCK
//   removeMember(accountId, { unlockWith })               codes: LAST_OWNER, UNVERIFIED, NEED_UNLOCK
//   leave({ unlockWith })                                 codes: LAST_OWNER, NEED_UNLOCK
//   deleteHousehold({ password })                         codes: WRONG_PASSWORD (403)
//   openProfile(accountId, pid) → bool  (store.openExternal; actions.js edits go to that person's account)
//   closeProfile() (sync)               getOpenProfile() (sync) → { aid, pid, meta, person } | null
//   editableKinds = ['task', 'habit', 'log']   (everything else of another person's profile is read-only)
//   signOutCheck() → { pending: [{ accountId, username, n }], text | null }   ("N changes to Sam's profiles haven't
//        synced and will be lost"; call before sync.signOut)
//   ackGone(), ackNotice(id)
//   Family items (stage 3; the UI uses js/family.js): famModel() (sync) → { hid, me, role, owners, people: Map aid → { aid, username,
//        name, avatar, role, me }, items: Map id → { id, kind, mode, who, fields, loc, author, also ('all' | [aid] | null: who else may check it off, 2.1), followers (account ids | null) }, done: Map id → Map date →
//        { any, per: { aid }, only } } | null;  famWrite([{ space: 'items' | 'done' | 'own' | <accountId>, k, v }]) (v null
//        deletes; queued, pushed by the next sync; NOT_ALLOWED for what the writer rules forbid);  famNorm(k, v, sv);
//        famKey.*;  onFamilyChange(fn) → unsubscribe;  famAvailable().
// ---------------------------------------------------------------------------------------------------------------------

export const I = () => S.hhInternals;
export class HouseholdError extends Error { constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra); } }
export const fail = (code, message, extra) => { throw new HouseholdError(code, message, extra); };
export const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
export const ID_RE = /^[A-Za-z0-9_-]{22}$/;
export const PUB_RE = /^[A-Za-z0-9_-]{87}$/;
export const SECRET_RE = /^[A-Za-z0-9_-]{43}$/;
export const ROLES = new Set(['owner', 'member']);
export const editableKinds = ['task', 'habit', 'log'];
export const BLOB_MAX = 262144;
export const PUSH_MAX = 200;
export const COMPACT_OWNER_DELAY = 3 * 86400000;

// ---------- change listeners ----------
const listeners = new Set();
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
// The status caches (names, profile lists) are refreshed first, so status() is current when listeners run.
let changeBusy = null;
export function changed() {
  if (changeBusy) { changeBusy.again = true; return; }
  changeBusy = { again: false };
  (async () => {
    do {
      changeBusy.again = false;
      await loadProfilesList().catch(() => {});
      fillAvatars();
      await refreshName().catch(() => {});
      listeners.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
      try { I().changed(); } catch { /* ignore */ }
    } while (changeBusy.again);
  })().finally(() => { changeBusy = null; });
}

// ---------- IndexedDB dailyTracker-household (other people's data; never in the profiles index) ----------
// profiles: `<aid>/<pid>` → { aid, pid, meta, data }; spaces: `<spaceId>` → space record (below); people: 'view' → the
// last household view, 'pubs' → { aid: pub } every public key this device verified (to re-open grants it received).
const HDB = 'dailyTracker-household';
const HSTORES = ['profiles', 'spaces', 'people'];
let hdbp = null;
function hdb() {
  if (hdbp) return hdbp;
  hdbp = new Promise((resolve, reject) => {
    let req;
    try { req = indexedDB.open(HDB, 1); } catch (e) { reject(e); return; }
    req.onupgradeneeded = () => { for (const s of HSTORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s); };
    req.onsuccess = () => { const db = req.result; db.onversionchange = () => { db.close(); hdbp = null; }; resolve(db); };
    req.onerror = () => reject(req.error || new Error('IndexedDB unavailable'));
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
  hdbp.catch(() => { hdbp = null; });
  return hdbp;
}
/** One transaction over `stores`; fn(os, done) issues requests (done(v) sets the result). Resolves on commit. */
export function tx(stores, mode, fn) {
  return hdb().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    const os = Object.fromEntries(stores.map((n) => [n, t.objectStore(n)]));
    let out;
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error || new Error('IndexedDB error'));
    t.onabort = () => reject(t.error || new Error('IndexedDB write was aborted'));
    try { fn(os, (v) => { out = v; }); } catch (e) { try { t.abort(); } catch { /* ignore */ } reject(e); }
  }));
}
export const hget = (store, key) => tx([store], 'readonly', (os, done) => { const r = os[store].get(key); r.onsuccess = () => done(r.result ?? null); });
export const hput = (store, key, v) => tx([store], 'readwrite', (os) => { os[store].put(v, key); });
export const hall = (store) => tx([store], 'readonly', (os, done) => {
  const out = [];
  const r = os[store].openCursor();
  r.onsuccess = () => { const c = r.result; if (c) { out.push([c.key, c.value]); c.continue(); } else done(out); };
});
// Every write of household data in this tab goes through one queue (user edits of an open profile and sync merges never
// interleave); each write is one read-modify-write transaction (so other tabs never lose a write either).
let chain = Promise.resolve();
export function serial(fn) { const p = chain.then(fn); chain = p.catch(() => {}); return p; }
/** Read-modify-write of space `id` (fn(sp | null, os) → new sp, null to delete, undefined for no change). */
export const editSpace = (id, fn) => serial(() => tx(['spaces', 'profiles'], 'readwrite', (os, done) => {
  const r = os.spaces.get(id);
  r.onsuccess = () => {
    const out = fn(r.result || null, os);
    if (out === null) os.spaces.delete(id); else if (out) os.spaces.put(out, id);
    done(out);
  };
}));

/** Everything this device holds of the household (other people's data, household keys): wiped. Own data never. */
export async function wipeLocal({ notice = false } = {}) {
  if (getExternal()) closeExternal();
  set_openCtx(null);
  await serial(async () => {
    try { (await hdb()).close(); } catch { /* ignore */ }
    hdbp = null;
    await new Promise((resolve) => {
      let req;
      try { req = indexedDB.deleteDatabase(HDB); } catch { resolve(); return; }
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
  });
  // Every keyring of the household and of other accounts. The own account keyring stays: its later epochs read this
  // account's own records (Stage 2 as built #5).
  const me = I().readState().accountId;
  await dropKeyrings((k) => k !== 'kr:' + me);
  const st = I().readState();
  if (st.accountId) {
    I().patchState((x) => ({
      hh: x.hh ? { maxSeen: x.hh.maxSeen && x.accountId ? { [x.accountId]: x.hh.maxSeen[x.accountId] || 0 } : {} } : null,
      spaces: null, hhView: null, hhUnverified: null, hhWaiting: null, hhNotices: null, hhCompact: null,
      hhGone: notice ? { at: Date.now() } : null,
    }));
  }
  view = null;
  oldRowsOf.clear();
  setFam(null, '');
  changed();
}
/** Is there any household data on this device (other people's profiles)? */
export async function hasLocalData() {
  const st = I().readState();
  if (!st.hh?.id) return false;
  return (await hall('profiles').catch(() => [])).length > 0;
}

// ---------- in-memory cache of the last household view ----------
export let view = null; // GET /api/household's household (or null)
export let lastError = null;
export let needsUnlock = false;
export function readView() {
  if (view) return view;
  const v = I().readState().hhView;
  return isObj(v) ? v : null;
}

export const set_view = (v) => (view = v);
export const set_lastError = (v) => (lastError = v);
export const set_needsUnlock = (v) => (needsUnlock = v);
