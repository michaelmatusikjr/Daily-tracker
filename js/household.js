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
import * as S from './sync.js';
import * as C from './syncCrypto.js';
import { SCHEMA_VERSION, RETIRED_SETTINGS, hashOf, getProfiles, setExternalBackend, getExternal, replaceExternalData, closeExternal, openExternal } from './store.js';
import { isValidKey } from './dates.js';
import * as CB from './combine.js';

const I = () => S.hhInternals;
export class HouseholdError extends Error { constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra); } }
const fail = (code, message, extra) => { throw new HouseholdError(code, message, extra); };
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const ID_RE = /^[A-Za-z0-9_-]{22}$/;
const PUB_RE = /^[A-Za-z0-9_-]{87}$/;
const SECRET_RE = /^[A-Za-z0-9_-]{43}$/;
const ROLES = new Set(['owner', 'member']);
export const editableKinds = ['task', 'habit', 'log'];
const BLOB_MAX = 262144;
const PUSH_MAX = 200;
const COMPACT_OWNER_DELAY = 3 * 86400000;

// ---------- change listeners ----------
const listeners = new Set();
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
// The status caches (names, profile lists) are refreshed first, so status() is current when listeners run.
let changeBusy = null;
function changed() {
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
function tx(stores, mode, fn) {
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
const hget = (store, key) => tx([store], 'readonly', (os, done) => { const r = os[store].get(key); r.onsuccess = () => done(r.result ?? null); });
const hput = (store, key, v) => tx([store], 'readwrite', (os) => { os[store].put(v, key); });
const hall = (store) => tx([store], 'readonly', (os, done) => {
  const out = [];
  const r = os[store].openCursor();
  r.onsuccess = () => { const c = r.result; if (c) { out.push([c.key, c.value]); c.continue(); } else done(out); };
});
// Every write of household data in this tab goes through one queue (user edits of an open profile and sync merges never
// interleave); each write is one read-modify-write transaction (so other tabs never lose a write either).
let chain = Promise.resolve();
function serial(fn) { const p = chain.then(fn); chain = p.catch(() => {}); return p; }
/** Read-modify-write of space `id` (fn(sp | null, os) → new sp, null to delete, undefined for no change). */
const editSpace = (id, fn) => serial(() => tx(['spaces', 'profiles'], 'readwrite', (os, done) => {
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
  openCtx = null;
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
let view = null; // GET /api/household's household (or null)
let lastError = null;
let needsUnlock = false;
function readView() {
  if (view) return view;
  const v = I().readState().hhView;
  return isObj(v) ? v : null;
}

// ---------- trust (SYNC.md › Crypto › Public-key authenticity) ----------
// The account's trust record (private, acct/hh/trust, synced by js/sync.js): { hid, pending?, trusted: { aid: { pub,
// role } }, seen: { aid: pub } }. `trusted`: public keys this account's devices verified (the inviter by the link's fpr,
// the rosters read under ok / hk); `seen`: every key ever verified (only to re-open grants already received).
function trustRec() { const t = I().readState().hhTrust; return t && isObj(t.v) ? t.v : null; }
function writeTrust(v) { S.setHhTrust(v); }
/**
 * Out of the household: the record keeps only `seen` (keys verified while in it), so a new device of this account can
 * still open grants of its own keyring an owner made then (rows of those epochs another writer wrote stay readable).
 */
function clearTrust() {
  const tr = trustRec();
  const seen = tr?.seen;
  // `outEpoch`: the own keyring's epoch when this account left; a former owner's grant of a later epoch is never taken.
  const outEpoch = Math.max(Number.isSafeInteger(tr?.outEpoch) ? tr.outEpoch : 0, ownEpochNow());
  writeTrust(seen && Object.keys(seen).length ? { hid: null, trusted: {}, seen, outEpoch } : null);
}
function ownEpochNow() { const st = I().readState(); return st.hh?.maxSeen?.[st.accountId] || 0; }
/** A new trust record that keeps what the account verified before (`seen`, `outEpoch`; QA M4). */
function freshTrust(v) {
  const tr = trustRec();
  return { ...v, seen: { ...(tr?.seen || {}), ...(v.seen || {}) }, ...(Number.isSafeInteger(tr?.outEpoch) ? { outEpoch: tr.outEpoch } : {}) };
}
const inHh = (tr) => !!(tr && (tr.hid || tr.pending));

/** Roster records of a space: { aid: { pub, role, addedBy, addedAt } }. */
/**
 * The owners as this device accepts them (Stage 2 as built #3): the server's owners that the roster also names as owners
 * (once a roster is readable; before that the server's list, as stage 2 does). Always includes this account when the server says so.
 */
async function ownersNow(h) {
  const server = (h?.members || []).filter((m) => m.role === 'owner').map((m) => m.accountId);
  const me = I().readState().accountId;
  const keys = await I().getKeys().catch(() => null);
  const t = await trustedNow(keys).catch(() => null);
  if (!t || !t.rosterRead) return new Set(server);
  return new Set(server.filter((a) => a === me || (t[a]?.src === 'roster' && t[a].role === 'owner')));
}
function rosterOf(sp) {
  const out = {};
  for (const [k, r] of Object.entries(sp?.recs || {})) {
    const m = /^roster\/([A-Za-z0-9_-]{22})$/.exec(k);
    if (m && r.v) out[m[1]] = r.v;
  }
  for (const [k, p] of Object.entries(sp?.pending || {})) {
    const m = /^roster\/([A-Za-z0-9_-]{22})$/.exec(k);
    if (m) { if (p.v) out[m[1]] = p.v; else delete out[m[1]]; }
  }
  return out;
}

/**
 * The public keys this device trusts now: { aid: { pub, role } }. An owner device: the owners-space roster (under ok);
 * a member device: the items-space roster (under hk); both: the account's trust record (the inviter, keys verified on
 * another of its devices) and itself.
 */
async function trustedNow(keys) {
  const out = {};
  const st = I().readState();
  const h = readView();
  const sp = st.hh?.spaces || {};
  const owner = st.hh?.role === 'owner';
  // An owner device trusts the owners' roster; only while it can't read the owners space yet (just promoted: no owner
  // key) it uses the household roster to accept that key (Stage 2 as built #3). Once a roster is readable it is the
  // only source (its tombstones win); the trust record is the fallback before that (QA M2), and only for people the
  // server lists in the household it names (a rejected join's inviter is never trusted: QA H1).
  const ownersSp = owner && sp.owners ? await hget('spaces', sp.owners).catch(() => null) : null;
  const itemsSp = sp.items ? await hget('spaces', sp.items).catch(() => null) : null;
  const roster = ownersSp?.pulled ? rosterOf(ownersSp) : itemsSp?.pulled ? rosterOf(itemsSp) : null;
  if (roster) {
    for (const [aid, e] of Object.entries(roster)) if (PUB_RE.test(e.pub || '') && ROLES.has(e.role)) out[aid] = { pub: e.pub, role: e.role, src: 'roster' };
  } else if (h) {
    const tr = trustRec();
    const members = new Set((h.members || []).map((m) => m.accountId));
    if (tr && (tr.hid === h.id || (!tr.hid && tr.pending))) {
      for (const [aid, e] of Object.entries(tr.trusted || {})) if (members.has(aid) && isObj(e) && PUB_RE.test(e.pub || '')) out[aid] = { pub: e.pub, role: ROLES.has(e.role) ? e.role : 'member', src: 'record' };
    }
  }
  if (keys?.pub) out[keys.accountId] = { pub: keys.pub, role: out[keys.accountId]?.role || st.hh?.role || 'member', src: 'self' };
  Object.defineProperty(out, 'rosterRead', { value: !!roster, enumerable: false });
  return out;
}
async function seenPubs() {
  const out = { ...(trustRec()?.seen || {}) };
  const local = await hget('people', 'pubs').catch(() => null);
  if (isObj(local)) Object.assign(out, local);
  return out;
}
async function rememberPubs(map) {
  const cur = (await hget('people', 'pubs').catch(() => null)) || {};
  let n = 0;
  for (const [aid, e] of Object.entries(map)) if (e?.pub && cur[aid] !== e.pub) { cur[aid] = e.pub; n++; }
  if (n) await serial(() => hput('people', 'pubs', cur)).catch(() => {});
}
/** May `sender` give this account keyring `kr`? Owners (trusted, role owner), the keyring's own account, or itself. */
function senderOk(kr, sender, trusted, me) {
  if (sender === me) return true;
  const t = trusted[sender];
  if (!t) return false;
  // The own keyring from someone else only while confirmed in a household, from an owner in the readable roster (QA H1):
  // an epoch the account then writes under.
  if (kr === me) return !!readView() && t.src === 'roster' && t.role === 'owner';
  if (t.role === 'owner') return true;
  return kr === sender; // an account granting its own keyring (an acceptance's grants, repair of its own keyring)
}
/** May keyring `kr` be wrapped to `g`? hk: anyone trusted; ok: trusted owners; account X: X itself or a trusted owner (QA H2). */
function granteeOk(kr, g, trusted) {
  const t = trusted[g];
  if (!t?.pub) return false;
  if (kr.startsWith('hk:')) return true;
  if (kr.startsWith('ok:')) return t.role === 'owner';
  return g === kr || t.role === 'owner';
}

// ---------- grants ----------
/** This account's grants (GET /api/household/grants): [{ keyring, epoch, sender, wrapped }]. */
async function myGrants() {
  const r = await I().authed('GET', '/api/household/grants');
  return Array.isArray(r.grants) ? r.grants.filter((g) => g && typeof g.keyring === 'string' && Number.isSafeInteger(g.epoch) && typeof g.wrapped === 'string') : [];
}
async function unwrapGrant(keys, g, senderPub) {
  return C.grantUnwrap({ granteePriv: keys.priv, granteeId: keys.accountId, granteePub: keys.pub, senderId: g.sender, senderPub, keyring: g.keyring, epoch: g.epoch, wrapped: g.wrapped });
}
/**
 * Store every grant to this account from a sender it trusts for that keyring (Stage 1 as built #17: storeKeyringEpoch for
 * each; the own keyring then pulls everything again). Returns the keyrings that got a new epoch.
 */
async function receiveGrants(keys, trusted, grants = null, ownEpoch = null) {
  if (!keys?.priv || !keys.pub) return new Set();
  const me = keys.accountId;
  const list = grants || await myGrants();
  const seen = await seenPubs();
  const outEpoch = Number.isSafeInteger(trustRec()?.outEpoch) ? trustRec().outEpoch : -1;
  // The own keyring's current epoch (the server's, when the caller knows it): a former owner's grant of an OLDER epoch is
  // opened read-only even when this account never left (the rows that owner wrote under it stay readable); never the current one.
  const curOwn = Math.max(Number.isSafeInteger(ownEpoch) ? ownEpoch : 0, ownEpochNow());
  const got = new Set();
  for (const g of list) {
    const kr = await C.loadKeyring(g.keyring);
    const have = kr?.epochs?.[g.epoch];
    if (have && !have.ro) continue;
    let pub = null, readOnly = false;
    if (g.sender === me) pub = keys.pub;
    else if (senderOk(g.keyring, g.sender, trusted, me)) pub = trusted[g.sender].pub;
    else if (g.keyring === me && seen[g.sender] && (g.epoch <= outEpoch || g.epoch < curOwn)) { pub = seen[g.sender]; readOnly = true; } // a former owner's, read-only (Stage 2 as built #2)
    if (!pub || (have && readOnly)) continue;
    const es = await unwrapGrant(keys, g, pub);
    if (!es) { console.warn('Household: a key grant could not be opened'); continue; }
    await S.storeKeyringEpoch(g.keyring, g.epoch, es, { readOnly });
    es.fill(0);
    got.add(g.keyring);
  }
  if (got.size) {
    // A space whose keyring got an epoch it lacked pulls everything again (rows of that epoch were passed over).
    const st = I().readState();
    const sp = st.hh?.spaces || {};
    for (const kr of got) {
      const ids = kr === me ? [] : kr.startsWith('hk:') ? [sp.items] : kr.startsWith('ok:') ? [sp.owners] : [kr];
      for (const id of ids.filter(Boolean)) await editSpace(id, (x) => (x ? { ...x, full: true } : undefined)).catch(() => {});
    }
  }
  return got;
}
/**
 * Epoch secrets this device holds for the keyrings `krs` (to grant them onward): Map kr → Map epoch → es (raw, 64 bytes;
 * zeroed by the caller). The own keyring's epoch 0 from the data key; everything else re-opened from this account's grants.
 */
async function heldSecrets(keys, krs, dk) {
  const want = new Set(krs);
  const out = new Map();
  const add = (kr, e, es) => { if (!out.has(kr)) out.set(kr, new Map()); out.get(kr).set(e, es); };
  if (want.has(keys.accountId) && dk) add(keys.accountId, 0, await C.epochSecret0(dk));
  const seen = await seenPubs();
  const trusted = await trustedNow(keys);
  for (const g of await myGrants()) {
    if (!want.has(g.keyring) || out.get(g.keyring)?.has(g.epoch)) continue;
    if (!(await C.loadKeyring(g.keyring))?.epochs?.[g.epoch]) continue; // only epochs this device took (checked when stored)
    const pub = g.sender === keys.accountId ? keys.pub : trusted[g.sender]?.pub || seen[g.sender];
    if (!pub) continue;
    const es = await unwrapGrant(keys, g, pub);
    if (es) add(g.keyring, g.epoch, es);
  }
  return out;
}
const zeroAll = (m) => { for (const x of m.values()) for (const es of x.values()) es.fill(0); };
async function wrapTo(keys, granteeId, granteePub, keyring, epoch, es) {
  return { keyring, epoch, grantee: granteeId, wrapped: await C.grantWrap({ senderPriv: keys.priv, senderId: keys.accountId, granteeId, granteePub, keyring, epoch, es }) };
}

// ---------- the data key and proofs ----------
async function dataKey(unlockWith = {}) {
  const dk = await I().keyOnHand().catch(() => null);
  if (dk) return dk;
  if (unlockWith && (unlockWith.password || unlockWith.recovery)) {
    try { return await I().verifiedDataKey(unlockWith); } catch (e) { fail(/Wrong/i.test(e.message) ? 'WRONG_PASSWORD' : 'NEED_UNLOCK', e.message); }
  }
  fail('NEED_UNLOCK', 'Enter your password to continue.');
}
async function keysWithPair(dk = null) {
  let keys = await I().getKeys();
  if (keys && !keys.priv) { await S.ensureKeyPair(dk); keys = await I().getKeys(); }
  if (!keys) fail('NOT_SIGNED_IN', 'Sign in first.');
  if (!keys.priv || !keys.pub) fail('NO_KEY_PAIR', I().readState().hhKeyError ? 'Your household key doesn’t match. Sign in again on this device.' : 'This device doesn’t have your household key yet. Sync once and try again.');
  return keys;
}
const plain = {
  INVITE_INVALID: 'This invite link isn’t valid any more (it may have been used, revoked or expired). Ask for a new one.',
  INVITE_UNVERIFIED: 'This invite link can’t be verified. Ask for a new one.',
  IN_HOUSEHOLD: 'This account is already in a household.',
  LAST_OWNER: 'Make someone else an owner first, or delete the household.',
  NOT_IN_HOUSEHOLD: 'You’re not in this household any more.',
  TOO_MANY_INVITES: 'Too many open invites: revoke some first.',
  HOUSEHOLD_FULL: 'A household has at most 12 people.',
  SECURITY_UPDATE_FIRST: 'Finish the security update first.',
  NO_KEY_PAIR: 'This device doesn’t have your household key yet. Sync once and try again.',
  INVITE_STATE: 'This invite isn’t waiting for a confirmation any more.',
  INVITE_SIGNUP_NOT_ALLOWED: 'This household can only add people who already have an account.',
};
/** A server error as a HouseholdError with plain words. */
function serverError(e) {
  if (e instanceof HouseholdError) return e;
  if (e?.code && plain[e.code]) return new HouseholdError(e.code, plain[e.code], { status: e.status, data: e.data });
  if (e?.status === 403 && /password/i.test(e.message || '')) return new HouseholdError('WRONG_PASSWORD', 'Wrong password', { status: 403 });
  if (e?.status === 503) return new HouseholdError('LIMIT', 'The server can’t take more households.', { status: 503 });
  return new HouseholdError(e?.code || 'ERROR', S.plainError(e), { status: e?.status, data: e?.data });
}
const call = async (method, path, body) => { try { return await I().authed(method, path, body); } catch (e) { throw serverError(e); } };

// ---------- household view ----------
async function fetchView() {
  const r = await I().authed('GET', '/api/household');
  const h = isObj(r.household) ? r.household : null;
  view = h;
  I().patchState((x) => ({ hhView: h, hh: h ? { ...(x.hh || {}), id: h.id, role: h.role, spaces: h.spaces } : x.hh }));
  if (h) await serial(() => hput('people', 'view', h)).catch(() => {});
  return h;
}
const keyringInfo = (h, kr) => (h?.keyrings || []).find((k) => k.id === kr) || null;
const membersAfter = (h, fn) => fn((h.members || []).map((m) => ({ ...m })));
function entitled(kr, members) {
  const owners = members.filter((m) => m.role === 'owner').map((m) => m.accountId);
  if (kr.startsWith('hk:')) return members.map((m) => m.accountId);
  if (kr.startsWith('ok:')) return owners;
  return members.some((m) => m.accountId === kr) ? [...new Set([kr, ...owners])] : [kr];
}
/** A rotation of keyring `kr` (from `fromEpoch`), granted to exactly `grantees` (each verified). → { rot, es, epoch }. */
async function makeRotation(keys, kr, fromEpoch, grantees, trusted) {
  const es = C.newEpochSecret();
  const e = fromEpoch + 1;
  const grants = [];
  for (const g of grantees) {
    const pub = g === keys.accountId ? keys.pub : granteeOk(kr, g, trusted) ? trusted[g].pub : null;
    if (!pub) { es.fill(0); fail('UNVERIFIED', 'Couldn’t verify everyone in the household, so no new keys were made.', { accountId: g }); }
    const w = await wrapTo(keys, g, pub, kr, e, es);
    grants.push({ grantee: g, wrapped: w.wrapped });
  }
  return { rot: { keyring: kr, fromEpoch, grants }, es, epoch: e, mine: grantees.includes(keys.accountId) };
}
async function keepRotations(made) {
  for (const m of made) { if (m.mine) await S.storeKeyringEpoch(m.rot.keyring, m.epoch, m.es); m.es.fill(0); }
}
const dropRotations = (made) => made.forEach((m) => m.es.fill(0));

// ---------- household-space and other-account records ----------
function newSpace(desc) { return { id: desc.id, kind: desc.kind, keyring: desc.keyring, aid: desc.aid || null, cursor: 0, full: true, pulled: false, recs: {}, pending: {} }; }
function validHh(kind, k, v) {
  if (v === null) return /^(roster|inv)\//.test(k);
  if (/^roster\/[A-Za-z0-9_-]{22}$/.test(k)) return isObj(v) && PUB_RE.test(v.pub || '') && ROLES.has(v.role);
  if (kind === 'items' && k === 'meta') return isObj(v) && typeof v.name === 'string' && v.name.length <= 40;
  if (kind === 'owners' && /^inv\/[A-Za-z0-9_-]{22}$/.test(k)) return isObj(v) && SECRET_RE.test(v.secret || '') && ROLES.has(v.role) && (v.by === undefined || ID_RE.test(v.by));
  return false;
}
/** Decrypt pulled rows of a space under its keyring's epochs. → { recs: [{ k, v, t, dev, w, sv }], noKeys, skipped, maxSv }. */
async function decryptRows(rows, keyring, kind, aid = null, known = null, cur = 0, ownKeys = null) {
  const kr = await C.loadKeyring(keyring);
  const out = [];
  let noKeys = 0, skipped = 0, maxSv = 0, verified = null;
  for (const r of rows) {
    if (!r || typeof r.rid !== 'string' || typeof r.blob !== 'string' || r.private) continue;
    const e = Number.isSafeInteger(r.epoch) ? r.epoch : 0;
    const ek = e === 0 && ownKeys ? ownKeys : kr?.epochs?.[e]; // the own account's epoch 0 = its dataKey keys
    if (!ek) { noKeys++; continue; }
    const rec = await C.decryptRecord(ek.encKey, r.rid, r.blob);
    if (!rec || typeof rec.k !== 'string' || rec.t !== r.t || rec.dev !== r.dev || (await C.ridOf(ek.macKey, rec.k)) !== r.rid) { skipped++; continue; }
    if (Number.isInteger(rec.sv) && rec.sv > SCHEMA_VERSION) { maxSv = Math.max(maxSv, rec.sv); continue; }
    const v0 = rec.v === undefined ? null : rec.v;
    let v = v0;
    if (kind === 'own') {
      // The own account's rows, read here only for the family records (stage 3): the rest is js/sync.js's.
      if (!rec.k.startsWith('fam/')) continue;
      const f = famNorm(rec.k, v0, rec.sv);
      if (!f.ok) { skipped++; continue; }
      v = f.v;
    } else if (kind === 'acct' && rec.k.startsWith('fam/')) {
      if (typeof r.writer === 'string' && r.writer && r.writer !== aid && !I().ownerWritable(rec.k)) continue;
      const f = famNorm(rec.k, v0, rec.sv);
      if (!f.ok) { skipped++; continue; }
      v = f.v;
    } else if ((kind === 'items' && rec.k.startsWith('item/')) || (kind === 'done' && /^(done|person)\//.test(rec.k))) {
      const f = famNorm(rec.k, v0, rec.sv);
      if (!f.ok) { skipped++; continue; }
      v = f.v;
    } else if (kind === 'acct') {
      if (rec.k.startsWith('acct/')) continue; // never shown, never written by owners
      // As on the account's own devices (Stage 1 as built #16): another writer's row counts only for the kinds owners edit.
      if (typeof r.writer === 'string' && r.writer && r.writer !== aid && !I().ownerWritable(rec.k)) continue;
      const p = S.parseKey(rec.k);
      if (!p || p.kind === 'bible') { if (!p) skipped++; continue; }
      if (p.kind === 'set' && RETIRED_SETTINGS.has(p.id)) continue; // a removed setting (2.2.0): ignored, not skipped
      const val = S.validateValue(p, v0, rec.sv);
      if (!val.ok) { skipped++; continue; }
      v = val.v;
    } else if (!validHh(kind, rec.k, v0)) { skipped++; continue; }
    else if (e < cur && /^(roster|inv)\//.test(rec.k) && !sameRec(known?.[rec.k], rec)) {
      // QA M3: see sameRec. Exception (QA L2): a roster row of an older epoch whose key is exactly what this account already
      // verified for that person (trust record or a key seen before) is taken, so rows that were never compacted don't leave
      // the household "Couldn't verify" forever. Its role never goes up: the verified record's role wins (seen only: member).
      const m = /^roster\/(.+)$/.exec(rec.k);
      if (!m || !v0) continue;
      verified ??= { trusted: trustRec()?.trusted || {}, seen: await seenPubs() };
      const tv = verified.trusted[m[1]];
      const vpub = tv?.pub || verified.seen[m[1]];
      if (!vpub || v0.pub !== vpub) continue;
      const vrole = tv && ROLES.has(tv.role) ? tv.role : 'member';
      v = { ...v0, role: v0.role === vrole ? v0.role : vrole };
    }
    out.push({ k: rec.k, v, t: rec.t, dev: rec.dev, w: typeof r.writer === 'string' ? r.writer : null, sv: Number.isInteger(rec.sv) ? rec.sv : SCHEMA_VERSION, epoch: e, rid: r.rid });
  }
  return { recs: out, noKeys, skipped, maxSv };
}
/**
 * A roster or invite row of an older epoch is taken only when this device already had exactly it (same t, dev) before
 * the newer epoch arrived (Stage 2 as built #16): someone removed still holds the old keys and must not plant a ghost or
 * swap a key under them. Compaction re-encrypts only such known rows.
 */
const sameRec = (a, rec) => !!a && a.t === rec.t && a.dev === rec.dev;
async function pullSpace(spaceId, since) {
  const all = [];
  let seq = since, epoch = 0, rotateDue = false, oldRows = 0;
  for (let page = 0; page < 10000; page++) {
    const r = await I().authed('GET', `/api/sync/pull?space=${encodeURIComponent(spaceId)}&since=${seq}&limit=1000&epochs=1`);
    if (Number.isSafeInteger(r.epoch) && r.epoch >= 0) epoch = r.epoch;
    rotateDue = r.rotateDue === true; oldRows = Number.isSafeInteger(r.oldRows) ? r.oldRows : 0;
    if (Array.isArray(r.records)) all.push(...r.records);
    if (!Number.isSafeInteger(r.seq) || r.seq < seq) throw new Error('Bad answer from the server');
    seq = r.seq;
    if (!r.more) break;
  }
  return { rows: all, seq, epoch, rotateDue, oldRows };
}
const newerRec = (a, b) => I().newer(a.t, a.dev, b.t, b.dev);

// ---------- family items (stage 3; SYNC.md › Stage 3 as built) ----------
// Records: items space `item/<id>` (anyone / everyone), done space `done/<id>/<date>[/<aid>]` and `person/<aid>`, and in an
// account space (the person's own, or an owner's write into it) `fam/<hid>/item/<id>` (only) and
// `fam/<hid>/done/<id>/<date>`. `famModel()` is the merged, rule-checked view; the writers' rules are applied here, on
// receipt (the server only knows spaces): every row's author is `writer` (null in the own account = this account).
const FAM_ITEM_RE = /^fam\/([A-Za-z0-9_-]{1,40})\/item\/([A-Za-z0-9_-]{1,40})$/;
const FAM_DONE_RE = /^fam\/([A-Za-z0-9_-]{1,40})\/done\/([A-Za-z0-9_-]{1,40})\/(\d{4}-\d{2}-\d{2})$/;
const ITEM_RE = /^item\/([A-Za-z0-9_-]{1,40})$/;
const DONE_RE = /^done\/([A-Za-z0-9_-]{1,40})\/(\d{4}-\d{2}-\d{2})(?:\/([A-Za-z0-9_-]{22}))?$/;
const PERSON_RE = /^person\/([A-Za-z0-9_-]{22})$/;
const MAX_WHO = 12;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PREV = 6;
/** The rotation part of a "Take turns" item (#171 item 9): { from: 'YYYY-MM-DD', prev?: [{ from, who }] } or null when `from` is bad. */
export function normRot(r) {
  if (!isObj(r) || typeof r.from !== 'string' || !DATE_RE.test(r.from)) return null;
  // `prev` (QA L5b): the earlier rotations [{ from, who }] (oldest first): days before `from` keep the turns they had when the order was changed.
  const prev = [];
  if (Array.isArray(r.prev)) for (const x of r.prev.slice(-MAX_PREV)) if (isObj(x) && typeof x.from === 'string' && DATE_RE.test(x.from) && Array.isArray(x.who) && x.who.length >= 1 && x.who.length <= MAX_WHO && x.who.every((a) => typeof a === 'string' && ID_RE.test(a))) prev.push({ from: x.from, who: [...new Set(x.who)] });
  return { from: r.from, ...(prev.length ? { prev } : {}) };
}
/**
 * 2.1 (#172 item 2): `also` = who else may check an items-space Anyone / Take turns item off: 'all' (everyone else in the household,
 * including people who join later) or a list of account ids. A bad value is null (the field is dropped, never the item).
 */
export function normAlso(a) {
  if (a === 'all') return 'all';
  if (Array.isArray(a) && a.length >= 1 && a.length <= MAX_WHO && a.every((x) => typeof x === 'string' && ID_RE.test(x))) return [...new Set(a)];
  return null;
}
/** The `also` of a stored items-space value: its own field, else the pre-2.1 boolean `open: true` (Anyone only) = 'all'. */
export function alsoOf(v) {
  if (!isObj(v) || !(v.mode === 'anyone' || v.mode === 'rotate')) return null;
  return normAlso(v.also) || (v.open === true && v.mode === 'anyone' ? 'all' : null);
}
function famNormItem(v, id, sv, items) {
  if (!isObj(v)) return { ok: false };
  const { kind, mode, who, open: _open, also: _also, followers, rot, ...rest } = v;
  if (kind !== 'task' && kind !== 'habit') return { ok: false };
  if (items ? !(mode === 'anyone' || mode === 'everyone' || mode === 'rotate') : mode !== 'only') return { ok: false };
  // #171 item 9: "Take turns" = a task shared by 2+ named people (never 'all'), with the rotation's start; `who` is the turn order.
  const rotation = mode === 'rotate' ? normRot(rot) : null;
  if (mode === 'rotate' && (kind !== 'task' || !rotation || !Array.isArray(who) || new Set(who).size < 2)) return { ok: false };
  let w = null;
  if (items) {
    if (who === 'all') w = 'all';
    else if (Array.isArray(who) && who.length >= 1 && who.length <= MAX_WHO && who.every((a) => typeof a === 'string' && ID_RE.test(a))) w = [...new Set(who)];
    else return { ok: false };
  }
  if (rest.id !== id) return { ok: false };
  delete rest.attachments; // photos stay in the profile they were added in
  const r = S.validateValue({ kind, id }, rest, sv);
  if (!r.ok || !r.v) return { ok: false };
  // 2.1: `also` replaces #161's `open` (converted here: `open: true` on an Anyone item = 'all'); items space, Anyone / Take turns only.
  const helpers = items ? alsoOf(v) : null;
  // #169: `followers` = the owners (account ids) who follow the item's done / past-due; absent = nobody was chosen at creation (older items). Bad entries drop the field, never the item.
  const fol = Array.isArray(followers) && followers.length <= MAX_WHO && followers.every((a) => typeof a === 'string' && ID_RE.test(a)) ? [...new Set(followers)] : null;
  return { ok: true, v: { kind, mode, ...(items ? { who: w } : {}), ...(rotation ? { rot: rotation } : {}), ...(helpers ? { also: helpers } : {}), ...(fol ? { followers: fol } : {}), ...r.v } };
}
function famNormDone(v) {
  if (v === null) return { ok: true, v: null };
  if (!isObj(v) || !Number.isInteger(v.n) || v.n < 1 || v.n > 9999 || !Number.isFinite(v.at) || typeof v.by !== 'string' || !ID_RE.test(v.by)) return { ok: false };
  // #171 item 9: `turn` = whose turn the occurrence was (a "Take turns" completion; `by` is who did it).
  return { ok: true, v: { n: v.n, at: Math.round(v.at), by: v.by, ...(typeof v.turn === 'string' && ID_RE.test(v.turn) ? { turn: v.turn } : {}) } };
}
/** Validate and normalise a family record's value: { ok, v } (v null = a tombstone). */
export function famNorm(k, v, sv) {
  let m;
  if ((m = FAM_ITEM_RE.exec(k))) return v === null ? { ok: true, v: null } : famNormItem(v, m[2], sv, false);
  if (FAM_DONE_RE.test(k) || DONE_RE.test(k)) return famNormDone(v);
  if ((m = ITEM_RE.exec(k))) return v === null ? { ok: true, v: null } : famNormItem(v, m[1], sv, true);
  if (PERSON_RE.test(k)) {
    if (v === null) return { ok: true, v: null };
    const r = S.validateValue({ kind: 'meta' }, v, sv);
    return r.ok && r.v ? { ok: true, v: r.v } : { ok: false };
  }
  return { ok: false };
}
/** The key of a family record of the given kind (the one place the formats are built). */
export const famKey = {
  item: (id) => `item/${id}`,
  onlyItem: (hid, id) => `fam/${hid}/item/${id}`,
  onlyDone: (hid, id, date) => `fam/${hid}/done/${id}/${date}`,
  anyDone: (id, date) => `done/${id}/${date}`,
  everyDone: (id, date, aid) => `done/${id}/${date}/${aid}`,
  person: (aid) => `person/${aid}`,
};

let famCache = null; // the last famModel() (null: no household or not built yet)
let famSig = '';
let famLoading = false;
const famSubs = new Set();
/** fn() when the family items, completions or people changed (after a sync or a local edit). */
export function onFamilyChange(fn) { famSubs.add(fn); return () => famSubs.delete(fn); }
function setFam(model, sig) {
  famCache = model;
  if (sig === famSig) return;
  famSig = sig;
  famSubs.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
}
/**
 * M2: item records written by someone who is no longer an owner (demoted, removed, left) are written again by this owner
 * device under its own writer, from the copy this device accepted while that person was an owner (`ow`), never from fresh
 * server content. Once written, the row's writer is an owner, so nothing repeats (two owners doing it at once converge).
 * Everyone completions such a person ticked for others are dropped instead (they stop counting: `donePassed` / rebuildFam).
 */
async function adoptOrphanItems(c, h) {
  if (h.role !== 'owner') return;
  const me = c.keys.accountId;
  const owners = await ownersNow(h);
  for (const [id, sp] of await hall('spaces').catch(() => [])) {
    if (!sp || !isObj(sp.recs) || !['items', 'own', 'acct'].includes(sp.kind)) continue;
    const re = sp.kind === 'items' ? ITEM_RE : FAM_ITEM_RE;
    const recs = {};
    for (const [k, r] of Object.entries(sp.recs)) {
      if (!r.ow || !r.v || !r.w || r.w === me || owners.has(r.w) || sp.pending?.[k]) continue;
      const m = re.exec(k);
      if (!m || (sp.kind !== 'items' && m[1] !== h.id)) continue;
      recs[k] = r.v;
    }
    if (!Object.keys(recs).length) continue;
    const desc = sp.kind === 'items' ? { kind: 'items', keyring: `hk:${h.id}` } : sp.kind === 'own' ? { kind: 'own', keyring: me, aid: me } : { kind: 'acct', keyring: sp.aid, aid: sp.aid };
    await putRecords(id, desc, recs);
  }
}
/** A done-space row whose writer may not write its key (see syncSpace): Everyone completion for <aid>, person card. */
function donePassed(rec, owners) {
  let m;
  if ((m = DONE_RE.exec(rec.k)) && m[3]) return !(rec.w === m[3] || owners.has(rec.w));
  if ((m = PERSON_RE.exec(rec.k))) return rec.w !== m[1];
  return false;
}
/** Rebuild the family model from the stored spaces (plus this device's pending edits), applying the writers' rules. */
async function rebuildFam() {
  const st = I().readState();
  const h = readView();
  const me = st.accountId;
  if (!h || !me || !h.spaces) { setFam(null, ''); return null; }
  const members = new Map((h.members || []).map((m) => [m.accountId, m]));
  const owners = await ownersNow(h);
  const all = await hall('spaces').catch(() => []);
  const accItems = new Map(), spItems = new Map(), done = new Map(), cards = new Map();
  const doneOf = (id, date) => { let d = done.get(id); if (!d) done.set(id, d = new Map()); let e = d.get(date); if (!e) d.set(date, e = { any: null, per: {}, only: null }); return e; };
  const sig = [];
  for (const [, sp] of all) {
    if (!sp || !isObj(sp.recs)) continue;
    const rows = [];
    for (const [k, r] of Object.entries(sp.recs)) if (!sp.pending?.[k]) rows.push({ k, v: r.v, t: r.t, author: r.w || (sp.kind === 'own' ? me : sp.aid || null) });
    for (const [k, pe] of Object.entries(sp.pending || {})) rows.push({ k, v: pe.v, t: pe.t, author: me });
    const target = sp.kind === 'own' ? me : sp.kind === 'acct' ? sp.aid : null;
    for (const { k, v, t, author } of rows) {
      let m;
      if (sp.kind === 'items' && (m = ITEM_RE.exec(k))) {
        if (v === null || !owners.has(author)) continue;
        const who = v.who === 'all' ? [...members.keys()] : v.who.filter((a) => members.has(a));
        const { kind, mode, who: _w, open: _o, also: _a, followers, rot, ...fields } = v;
        if (!who.length) continue;
        // 2.1 `also` (older stored copies may still say `open: true`): 'all', or the listed people still in the household who aren't assigned.
        const a0 = alsoOf(v);
        const also = a0 === 'all' ? 'all' : Array.isArray(a0) ? a0.filter((a) => members.has(a) && !who.includes(a)) : null;
        // `rot` (Take turns): `who` = the people still in the household, in turn order; `order` = the stored order INCLUDING people who left, so the cycle length never changes (a departed person's turns go to the next one in line: js/family.js turnOf).
        spItems.set(m[1], { id: m[1], kind, mode, who, fields, loc: 'items', author, also: also && also.length ? also : null, followers: Array.isArray(followers) ? followers : null, ...(mode === 'rotate' ? { rot: normRot(rot) || { from: fields.date || '1970-01-01' }, order: v.who.filter((a) => typeof a === 'string') } : {}), rev: Math.floor(Number(t)) || 0 });
        sig.push(`i${k}${t}${author}`);
      } else if (sp.kind === 'done' && (m = DONE_RE.exec(k))) {
        if (v === null) continue;
        const [, id, date, aid] = m;
        if (aid ? !(author === aid || owners.has(author)) || !members.has(aid) : !members.has(author)) continue;
        const e = doneOf(id, date);
        if (aid) e.per[aid] = { n: v.n, at: v.at, author, by: typeof v.by === 'string' ? v.by : null }; else e.any = { n: v.n, at: v.at, author, by: typeof v.by === 'string' ? v.by : null, turn: typeof v.turn === 'string' ? v.turn : null };
        sig.push(`d${k}${t}${author}`);
      } else if (sp.kind === 'done' && (m = PERSON_RE.exec(k))) {
        if (v === null || author !== m[1]) continue;
        cards.set(m[1], v);
        sig.push(`p${k}${t}`);
      } else if (target && (m = FAM_ITEM_RE.exec(k))) {
        if (m[1] !== h.id || v === null || !(owners.has(author) || (sp.kind === 'own' && author === me)) || !members.has(target)) continue;
        const { kind, mode, followers, ...fields } = v;
        accItems.set(m[2], { id: m[2], kind, mode: 'only', who: [target], fields, loc: sp.kind === 'own' ? 'own' : target, author, followers: Array.isArray(followers) ? followers : null, rev: Math.floor(Number(t)) || 0 });
        sig.push(`o${k}${t}${author}`);
      } else if (target && (m = FAM_DONE_RE.exec(k))) {
        if (m[1] !== h.id || v === null || !(author === target || owners.has(author))) continue;
        doneOf(m[2], m[3]).only = { n: v.n, at: v.at, author, target, by: typeof v.by === 'string' ? v.by : null }; // `target`: whose account holds the record (the person who did it)
        sig.push(`n${k}${t}${author}`);
      }
    }
  }
  const items = new Map([...accItems, ...spItems]); // the items space wins a clash of ids
  const people = new Map();
  for (const [aid, m] of members) {
    const c = cards.get(aid);
    people.set(aid, { aid, username: m.username, name: shownName(m) || c?.name || '', avatar: c?.avatar || profileAvatarOf(aid, me) || null, role: m.role, me: aid === me });
    sig.push(`m${aid}${shownName(m)}${m.role}${c ? hashOf(c.avatar || '') + c.name : ''}`);
  }
  const model = { hid: h.id, me, role: h.role, owners, people, items, done };
  setFam(model, sig.sort().join('|'));
  return model;
}
/** A person's avatar when their card has none (#169): their first profile this device holds (owners); for this account its own synced profile. */
function profileAvatarOf(aid, me = I().readState().accountId) {
  if (aid === me) return ownAvatar();
  return (profilesCache.get(aid) || []).find((p) => p.avatar)?.avatar || null;
}
/** After the profile list refreshed: people whose card has no photo get their profile's. */
function fillAvatars() {
  if (!famCache) return;
  for (const p of famCache.people.values()) if (!p.avatar) { const av = profileAvatarOf(p.aid, famCache.me); if (av) p.avatar = av; }
}
/** The family model now (sync, from the cache): null without a household. Builds it in the background the first time. */
export function famModel() {
  if (!famCache && !famLoading && readView()) { famLoading = true; rebuildFam().catch(() => {}).finally(() => { famLoading = false; }); }
  return famCache;
}
/** Is there a household whose family items this device may show? */
export const famAvailable = () => !!readView();
/** Have this device's pulls of the household's items and done spaces completed once? (#171 item 8: a device with an empty model must never conclude an item was deleted.) */
export async function famPulled() {
  const h = readView();
  if (!h?.spaces?.items || !h.spaces.done) return false;
  const a = await hget('spaces', h.spaces.items).catch(() => null);
  const b = await hget('spaces', h.spaces.done).catch(() => null);
  return !!a?.pulled && !!b?.pulled;
}
/**
 * Queue family records: ops = [{ space: 'items' | 'done' | 'own' | <accountId>, k, v }] (v null = delete). Each lands in
 * that space's outbox (the same pending mechanism as every household edit) and is pushed by the next sync, which starts now.
 * An <accountId> space is another person's account (owners only). Rejects NOT_ALLOWED for what the writer rules forbid.
 */
export async function famWrite(ops) {
  const h = readView();
  const me = I().readState().accountId;
  if (!h || !me) fail('NO_HOUSEHOLD', 'You’re not in a household.');
  const owner = h.role === 'owner';
  const by = new Map();
  for (const op of ops) {
    let desc;
    if (op.space === 'items') { if (!owner) fail('NOT_ALLOWED', 'Only owners can change family items.'); desc = { id: h.spaces.items, kind: 'items', keyring: `hk:${h.id}` }; }
    else if (op.space === 'done') desc = { id: h.spaces.done, kind: 'done', keyring: `hk:${h.id}` };
    else if (op.space === 'own' || op.space === me) { if (!owner && !/^fam\/[^/]+\/done\//.test(op.k)) fail('NOT_ALLOWED', 'Only owners can change family items.'); desc = { id: me, kind: 'own', keyring: me, aid: me }; }
    else { if (!owner) fail('NOT_ALLOWED', 'Only owners can change family items.'); desc = { id: op.space, kind: 'acct', keyring: op.space, aid: op.space }; }
    if (!by.has(desc.id)) by.set(desc.id, { desc, recs: {} });
    by.get(desc.id).recs[op.k] = op.v;
  }
  // One request per space; spaces that receive records go first and spaces that only lose records last (2.1 QA: a move writes the new
  // item / check-offs before the source copies are deleted, so a failure half-way never loses a check-off; at worst both exist).
  const groups = [...by.values()].sort((a, b) => Number(Object.values(b.recs).some((v) => v !== null)) - Number(Object.values(a.recs).some((v) => v !== null)));
  for (const { desc, recs } of groups) await putRecords(desc.id, desc, recs);
  await rebuildFam();
  if (I().readState().token) S.scheduleSync(0);
}
/**
 * This account's avatar for its person card (#169): the first synced, non-merged profile (ids sorted, so two devices agree) that has an
 * avatar the sync accepts; null when none does. (A photo the sync can't take must not stop the card from being written.)
 */
export function ownAvatar() {
  const merged = I().readState().merged || {};
  const ids = [...S.syncedIds()].filter((id) => !merged[id]).sort();
  const profs = getProfiles();
  let first = null;
  for (const id of ids) {
    const av = profs.find((p) => p.id === id)?.avatar;
    if (!av) continue;
    const r = S.validateValue({ kind: 'meta' }, { name: 'x', avatar: av }, SCHEMA_VERSION);
    if (!r.ok || !r.v?.avatar) continue;
    if (r.v.avatar.type === 'photo') return r.v.avatar; // a photo wins over an emoji / colour avatar of another profile
    first = first || r.v.avatar;
  }
  return first;
}
/** The card { name, avatar } this account writes, or null when even the name-only card is refused (a photo the sync can't take is left out). */
function personCardOf(st) {
  const name = st.displayName || st.username || 'Me';
  let r = S.validateValue({ kind: 'meta' }, { name, avatar: ownAvatar() }, SCHEMA_VERSION);
  if (!r.ok || !r.v) { console.warn('Household: person card refused, trying without the photo'); r = S.validateValue({ kind: 'meta' }, { name, avatar: null }, SCHEMA_VERSION); }
  return r.ok && r.v ? r.v : null;
}
/** This account's person card (name, avatar) in the done space, rewritten only when it changed. */
async function ensurePersonCard(h, keys) {
  if (!h.spaces?.done) return;
  const st = I().readState();
  const card = personCardOf(st);
  if (!card) return;
  const sp = await hget('spaces', h.spaces.done).catch(() => null);
  const key = famKey.person(keys.accountId);
  const cur = sp?.pending?.[key] ? sp.pending[key].v : sp?.recs?.[key]?.v;
  if (cur && hashOf(cur) === hashOf(card)) return;
  await putRecords(h.spaces.done, { kind: 'done', keyring: `hk:${h.id}` }, { [key]: card });
}

// ---------- other people's profiles (an owner's device) ----------
/** A profile of account space `sp`: { meta, data } from its records with this device's pending edits on top, or null. */
function buildProfile(sp, pid) {
  const m = sp.recs[`${pid}/meta`];
  if (!m || !m.v || m.v.merged) return null; // #151: merged into another profile of that account (it leaves the Household section)
  const list = [];
  const seen = new Set();
  const take = (k, v, sv) => { const p = S.parseKey(k); if (p && p.pid === pid && p.kind !== 'meta' && p.kind !== 'bible') list.push({ p, v, sv }); };
  for (const [k, r] of Object.entries(sp.recs)) { const pe = sp.pending[k]; seen.add(k); take(k, pe ? pe.v : r.v, pe ? SCHEMA_VERSION : r.sv); }
  for (const [k, pe] of Object.entries(sp.pending)) if (!seen.has(k)) take(k, pe.v, SCHEMA_VERSION);
  return { meta: { name: m.v.name, avatar: m.v.avatar }, data: I().applyRecords(I().emptyBase(), list) };
}
const pidsOf = (sp) => { const out = new Set(); for (const k of Object.keys(sp.recs)) { const p = S.parseKey(k); if (p) out.add(p.pid); } return out; };
/** Rebuild these profiles of account space sp into the profiles store (inside an editSpace transaction). */
function rebuild(sp, os, pids) {
  for (const pid of pids) {
    const key = `${sp.aid}/${pid}`;
    const b = buildProfile(sp, pid);
    if (b) os.profiles.put({ aid: sp.aid, pid, meta: b.meta, data: b.data }, key); else os.profiles.delete(key);
  }
}

/** The merge marker of the profile record k belongs to (#151), or null. */
function mergedMarker(sp, k) { const p = S.parseKey(k); return p ? sp.recs[`${p.pid}/meta`]?.v?.merged || null : null; }
/** Move pending task/habit/log edits of merged-away profiles to their target's keys (latest edit wins there). Returns the pids touched. */
function redirectOwnerPending(sp) {
  const pids = new Set();
  const live = (pid) => !!sp.recs[`${pid}/meta`]?.v && !sp.recs[`${pid}/meta`].v.merged;
  for (const [k, pe] of Object.entries(sp.pending)) {
    if (!mergedMarker(sp, k)) continue;
    const p0 = S.parseKey(k);
    if (!p0 || !['task', 'habit', 'log'].includes(p0.kind)) continue;
    // Follow the merge chain (P → Q → T) to the final live target, one hop at a time.
    let cur = { pid: p0.pid, k, v: pe.v }, guard = 0;
    while (cur && !live(cur.pid) && guard++ < 20) {
      const m = sp.recs[`${cur.pid}/meta`]?.v?.merged;
      if (!m) { cur = null; break; }
      const out = CB.redirectRecord(cur.pid, m, cur.k, cur.v, null);
      cur = out ? { pid: m.into, k: out.k, v: out.v } : null;
    }
    if (!cur || guard > 20) continue; // dropped by the redirect: stays pending until it can go somewhere
    if (!live(cur.pid)) continue; // no live target (yet): the edit stays pending, never lost
    delete sp.pending[k];
    pids.add(p0.pid);
    const r = sp.recs[cur.k], was = sp.pending[cur.k];
    if ((r && !I().newer(pe.t, pe.dev, r.t, r.dev)) || (was && !I().newer(pe.t, pe.dev, was.t, was.dev))) continue;
    sp.pending[cur.k] = { v: cur.v, t: pe.t, dev: pe.dev };
    pids.add(cur.pid);
  }
  return pids;
}

// The open external profile: what the store's state was when it was loaded or last saved (hashes of the editable records),
// so every save records exactly the user's edits (never the result of a sync applied meanwhile).
let openCtx = null; // { aid, pid, meta, base: Map k → hash, seq }
function baseOf(pid, meta, data) {
  const m = new Map();
  for (const [k, v] of S.flatten(pid, meta, data)) if (I().ownerWritable(k)) m.set(k, hashOf(v));
  return m;
}
setExternalBackend({
  async load(aid, pid) {
    const p = await hget('profiles', `${aid}/${pid}`).catch(() => null);
    if (!p || !p.data) return null;
    return { meta: p.meta, data: p.data };
  },
  // Called by the store in the same step it switches (QA L5): edits to a profile open before keep going to that one.
  opened(aid, pid, meta, data) { openCtx = { aid, pid, meta, base: baseOf(pid, meta, data), seq: 0 }; },
  save(aid, pid, state) {
    const o = openCtx;
    if (!o || o.aid !== aid || o.pid !== pid) return false;
    const flat = S.flatten(pid, o.meta, state);
    const edits = [];
    for (const [k, v] of flat) {
      if (!I().ownerWritable(k)) continue; // other kinds are read-only (never uploaded)
      const h = hashOf(v);
      if (o.base.get(k) !== h) { edits.push({ k, v: JSON.parse(JSON.stringify(v)) }); o.base.set(k, h); }
    }
    for (const k of [...o.base.keys()]) if (!flat.has(k)) { edits.push({ k, v: null }); o.base.delete(k); }
    o.seq++;
    if (!edits.length) return true;
    persistEdits(aid, pid, edits).then(() => I().readState().token && S.scheduleSync()).catch((e) => console.warn('Household: an edit could not be stored', e?.message || e));
    return true;
  },
});
function persistEdits(aid, pid, edits) {
  const dev = I().deviceId();
  return editSpace(aid, (sp, os) => {
    if (!sp) return undefined;
    for (const { k, v } of edits) {
      const r = sp.recs[k], pe = sp.pending[k];
      if (v === null && (!r || r.v === null) && !pe) continue;
      sp.pending[k] = { v, t: I().editTime(Math.max(r?.t || 0, pe?.t || 0)), dev };
    }
    // The stored copy = the account's records with this device's pending edits (never a snapshot that could hide a
    // record a sync just stored: QA L1).
    const b = buildProfile(sp, pid);
    if (b) os.profiles.put({ aid, pid, meta: b.meta, data: b.data }, `${aid}/${pid}`);
    return sp;
  });
}
/** After a sync changed the open profile: show the new data (unless an edit is on its way: then once it is stored). */
async function refreshOpen(tries = 0) {
  const o = openCtx;
  if (!o) return;
  const seq = o.seq;
  const p = await serial(() => hget('profiles', `${o.aid}/${o.pid}`)).catch(() => null);
  if (openCtx !== o) return;
  if (o.seq !== seq) { if (tries < 200) setTimeout(() => refreshOpen(tries + 1), 50); return; } // until the edits settle
  const ex = getExternal();
  if (!ex || ex.aid !== o.aid || ex.pid !== o.pid) return;
  if (!p) { closeExternal(); openCtx = null; changed(); return; }
  o.meta = p.meta;
  o.base = baseOf(o.pid, p.meta, p.data);
  replaceExternalData(o.aid, o.pid, p.data, p.meta);
}

/** Open another household account's profile in place of the own one (owners). */
export async function openProfile(aid, pid) {
  if (I().readState().hh?.role !== 'owner') return false;
  const ok = await openExternal(aid, pid);
  changed();
  return ok;
}
export function closeProfile() { const r = closeExternal(); openCtx = null; changed(); return r; }
/** The session ended (401) or the account was removed: another person's open profile closes (QA L4). */
export function sessionGone() { if (getExternal()) closeExternal(); openCtx = null; }
export function getOpenProfile() {
  const ex = getExternal();
  if (!ex) return null;
  const m = (readView()?.members || []).find((x) => x.accountId === ex.aid);
  return { ...ex, person: m ? shownName(m) : null, personFull: m ? withHandle(m) : null };
}

// ---------- the Household tab (stage 4a; js/householdTab.js) ----------
/** Every other account's profile this device holds (owners only; members hold none): [{ aid, pid, name, avatar, data }]. */
export async function tabProfiles() {
  const out = [];
  for (const [, p] of await hall('profiles').catch(() => [])) if (p?.aid && p.pid && p.data && p.meta) out.push({ aid: p.aid, pid: p.pid, name: p.meta.name || '', avatar: p.meta.avatar || null, data: p.data });
  return out;
}
/**
 * Change another person's profile without opening it (owners): fn(data) edits a copy; the changed task / habit / log records
 * (the owner-writable kinds only) go through the same pending-edit path as an open profile (persistEdits). → true when stored.
 */
export async function editProfileData(aid, pid, fn) {
  if (I().readState().hh?.role !== 'owner' || getExternal()?.aid === aid && getExternal()?.pid === pid) return false;
  const rec = await hget('profiles', `${aid}/${pid}`).catch(() => null);
  if (!rec?.data || !rec.meta) return false;
  const before = JSON.parse(JSON.stringify(rec.data));
  const after = JSON.parse(JSON.stringify(rec.data));
  fn(after);
  const a = S.flatten(pid, rec.meta, before), b = S.flatten(pid, rec.meta, after);
  const edits = [];
  for (const [k, v] of b) if (I().ownerWritable(k) && hashOf(a.get(k)) !== hashOf(v)) edits.push({ k, v: JSON.parse(JSON.stringify(v)) });
  for (const k of a.keys()) if (I().ownerWritable(k) && !b.has(k)) edits.push({ k, v: null });
  if (!edits.length) return false;
  await persistEdits(aid, pid, edits);
  if (I().readState().token) S.scheduleSync();
  return true;
}
/** The Household tab's choices (account-private records `acct/hh/show`, `acct/hh/hidden`; latest edit wins): { show: [{aid,pid}] | null, hidden: [ref] | null }. */
export const tabPrefs = () => S.getHhPrefs();
/** Change one choice ('show' | 'hidden'); v = an array (or null for "never set"). Synced to this account's other devices. */
export const setTabPref = (name, v) => S.setHhPref(name, v);

// ---------- syncing one space ----------
/**
 * Pull space `desc` ({ id, kind: 'acct' | 'items' | 'owners', keyring, aid? }), merge, (account spaces) rebuild changed
 * profiles, then push this device's pending records under the space's current epoch. → { epoch, oldRows, rotateDue, rotatedAt }.
 */
async function syncSpace(c, desc) {
  const me = c.keys.accountId;
  let sp = await hget('spaces', desc.id).catch(() => null);
  if (!sp) { sp = newSpace(desc); await editSpace(desc.id, (x) => x || sp); }
  const kr = await C.loadKeyring(desc.keyring);
  // The own space (family records only) is pulled in full again only when the set of epochs this device holds changed (L2).
  const heldNow = desc.kind === 'own' ? JSON.stringify([0, ...Object.keys(kr?.epochs || {}).map(Number)].sort((a, b) => a - b)) : null;
  const full = sp.full || !(sp.cursor > 0) || (desc.kind === 'own' && !!sp.heldTried && sp.heldTried !== heldNow);
  const pulled = await pullSpace(desc.id, full ? 0 : sp.cursor);
  c.alive();
  if (pulled.epoch < (kr?.maxSeen || 0)) throw new HouseholdError('EPOCH_ROLLBACK', 'The server sent older keys than this device has seen.');
  const dec = await decryptRows(pulled.rows, desc.keyring, desc.kind, desc.aid || null, sp.recs || {}, Math.max(pulled.epoch, kr?.maxSeen || 0), desc.kind === 'own' ? c.keys : null);
  c.alive();
  if (dec.maxSv) { spaceNote(desc.id, { paused: dec.maxSv }); return pulled; }
  const complete = dec.noKeys === 0 || (desc.kind === 'own' && sp.heldTried === heldNow); // own: rows of epochs not held don't repeat the full pull
  const touched = new Set();
  // Done-space rows whose writer may not write that key (an Everyone completion for <aid> from someone else than <aid> or an
  // owner, a person card from someone else): never applied; this account's own earlier value of the key is written again
  // (it is newer than the planted row), like the re-assert of passed-over rows in the own space (Stage 1 as built #22).
  const owners = await ownersNow(readView());
  const passed = desc.kind === 'done' ? dec.recs.filter((r) => donePassed(r, owners)) : [];
  const isOw = (w) => !!w && owners.has(w);
  await editSpace(desc.id, (cur, os) => {
    const x = cur || newSpace(desc);
    const prevRecs = { ...x.recs }; // before this pull's rows (the entries are replaced, never changed)
    if (full && complete) {
      // A complete full pull is the whole space: rebuilt from it (records only here can't exist: edits are pending).
      const next = {};
      for (const r of dec.recs) {
        if (next[r.k] && !newerRec(r, next[r.k])) continue;
        // Same version (t/dev) as the copy already held: keep that copy as it is (QA re-check: a server swapping the blob of
        // an ex-owner's old row under the same t/dev must not get its content adopted by adoptOrphanItems).
        const p = prevRecs[r.k];
        next[r.k] = p && p.t === r.t && p.dev === r.dev ? p : { v: r.v, t: r.t, dev: r.dev, w: r.w, sv: r.sv, ow: isOw(r.w) };
      }
      for (const k of new Set([...Object.keys(x.recs), ...Object.keys(next)])) if (!x.recs[k] || !next[k] || x.recs[k].t !== next[k].t || x.recs[k].dev !== next[k].dev) touched.add(k);
      x.recs = next;
    } else {
      for (const r of dec.recs) {
        const o = x.recs[r.k];
        if (!o || newerRec(r, o)) { x.recs[r.k] = { v: r.v, t: r.t, dev: r.dev, w: r.w, sv: r.sv, ow: isOw(r.w) || (o?.ow === true && o.t === r.t && o.dev === r.dev) }; touched.add(r.k); }
      }
    }
    // A pending edit older than what arrived loses (latest edit wins), as on the server.
    for (const [k, pe] of Object.entries(x.pending)) { const r = x.recs[k]; if (r && I().newer(r.t, r.dev, pe.t, pe.dev)) { delete x.pending[k]; touched.add(k); } }
    for (const r of passed) {
      const o = prevRecs[r.k];
      if (o && o.w === me && o.v !== null) { x.recs[r.k] = o; x.pending[r.k] = { v: o.v, t: I().editTime(Math.max(r.t, o.t)), dev: I().deviceId() }; }
    }
    if (desc.kind === 'own' && full) x.heldTried = heldNow;
    if (complete) { x.cursor = pulled.seq; if (full) { x.full = false; x.pulled = true; } }
    else x.full = true;
    if (x.kind === 'acct' && x.pulled) {
      const pids = new Set();
      if (full && complete) for (const p of pidsOf(x)) pids.add(p);
      for (const k of touched) { const p = S.parseKey(k); if (p) pids.add(p.pid); }
      rebuild(x, os, pids);
      x.lastPids = [...pids];
    }
    return x;
  });
  c.alive();
  if (desc.kind === 'acct') {
    const o = openCtx;
    if (o && o.aid === desc.aid) refreshOpen();
  }
  await pushSpace(c, desc, pulled.epoch, pulled.rotateDue);
  spaceNote(desc.id, { paused: null, error: null, lastOk: Date.now() });
  void me;
  return pulled;
}
function spaceNote(id, patch) { I().patchState((x) => ({ spaces: { ...(x.spaces || {}), [id]: { ...((x.spaces || {})[id] || {}), ...patch } } })); }
/** May this device write record k into space sp? (owners into account spaces: task/habit/log of an existing profile only) */
function writable(sp, k) {
  if (sp.kind === 'own') return /^fam\//.test(k); // only the family records; everything else of the own account is js/sync.js's
  if (sp.kind === 'acct') {
    if (k.startsWith('fam/')) return true;
    if (!I().ownerWritable(k)) return false;
    const p = S.parseKey(k);
    return !!p && !!sp.recs[`${p.pid}/meta`]?.v && !sp.recs[`${p.pid}/meta`].v.merged;
  }
  if (sp.kind === 'items') return k === 'meta' || /^roster\//.test(k) || /^item\//.test(k);
  if (sp.kind === 'done') return /^(done|person)\//.test(k);
  if (sp.kind === 'owners') return /^(roster|inv)\//.test(k);
  return false;
}
async function pushSpace(c, desc, epoch, rotateDue) {
  let sp = await hget('spaces', desc.id).catch(() => null);
  if (!sp) return;
  if (sp.kind === 'acct' && Object.keys(sp.pending).some((k) => mergedMarker(sp, k))) {
    // #151: an owner's edits to a profile its person merged away go into the target (with their own times).
    await editSpace(desc.id, (x, os) => { if (!x) return undefined; const pids = redirectOwnerPending(x); if (pids.size) rebuild(x, os, pids); return x; });
    sp = await hget('spaces', desc.id).catch(() => null);
    if (!sp) return;
  }
  const items = Object.entries(sp.pending).filter(([k]) => writable(sp, k));
  if (!items.length) return;
  if (rotateDue) { spaceNote(desc.id, { error: 'Waiting for new keys' }); return; } // kept pending (ROTATE_PENDING)
  const kr = await C.loadKeyring(desc.keyring);
  const ek = epoch === 0 && sp.kind === 'own' ? c.keys : kr?.epochs?.[epoch]; // the own account's epoch 0 = its dataKey keys
  if (!ek || ek.ro) { spaceNote(desc.id, { error: 'Waiting for new keys' }); return; }
  for (let i = 0; i < items.length; i += PUSH_MAX) {
    const part = [];
    for (const [k, pe] of items.slice(i, i + PUSH_MAX)) {
      const rid = await C.ridOf(ek.macKey, k);
      const blob = await C.encryptRecord(ek.encKey, rid, { k, v: pe.v, t: pe.t, dev: pe.dev, sv: SCHEMA_VERSION });
      if (blob.length > BLOB_MAX) continue;
      part.push({ k, pe, rec: { rid, t: pe.t, dev: pe.dev, blob } });
    }
    if (!part.length) continue;
    let res = null;
    for (let attempt = 0; attempt < 3 && part.length; attempt++) {
      try { res = await I().authed('POST', `/api/sync/push?space=${encodeURIComponent(desc.id)}`, { epoch, records: part.map((x) => x.rec) }); break; } catch (e) {
        const m = e?.status === 400 && /records\[(\d+)\]/.exec(e.message || '');
        if (!m) throw e;
        // Refused (e.g. a time too far ahead): dropped from the outbox; the profile is rebuilt from the account's copy.
        const bad = part.splice(Number(m[1]), 1)[0];
        if (bad) await editSpace(desc.id, (x) => { if (x && x.pending[bad.k]?.t === bad.pe.t) { delete x.pending[bad.k]; return x; } return undefined; });
      }
    }
    c.alive();
    if (!res) continue;
    const stale = new Set(Array.isArray(res.stale) ? res.stale : []);
    await editSpace(desc.id, (x, os) => {
      if (!x) return undefined;
      const pids = new Set();
      for (const { k, pe, rec } of part) {
        const cur = x.pending[k];
        if (!cur || cur.t !== pe.t || cur.dev !== pe.dev) continue; // edited again meanwhile: next push
        delete x.pending[k];
        if (!stale.has(rec.rid)) x.recs[k] = { v: pe.v, t: pe.t, dev: pe.dev, w: x.kind === 'own' ? null : c.keys.accountId, sv: SCHEMA_VERSION };
        else { x.full = x.full || false; }
        const p = x.kind === 'acct' ? S.parseKey(k) : null;
        if (p) pids.add(p.pid);
      }
      if (x.kind === 'acct' && x.pulled && pids.size) rebuild(x, os, pids);
      return x;
    });
  }
}

// ---------- the cycle (called by js/sync.js under the sync lock) ----------
let checkedThisLoad = false;
let apiOk = null; // the server has households (null: not asked yet)
/** Does this account (maybe) take part in a household? (Avoids household calls for everyone else.) */
function involved(c = {}) {
  const st = I().readState();
  return !!(st.hh?.id || inHh(trustRec()) || st.hhView || c.epoch > 0 || c.rotateDue || !checkedThisLoad);
}
/**
 * Before the own account's push: new epochs of the own keyring from grants, and the own keyring's due rotation (only
 * this account's own device makes it). Returns the epoch to push under.
 */
export async function beforeOwnPush(c) {
  if (!c.keys?.priv || !(c.epoch > 0 || c.rotateDue || I().readState().hh?.id || inHh(trustRec()))) return c.epoch;
  if (!(await S.householdApi())) return c.epoch;
  const kr = await C.loadKeyring(c.keys.accountId);
  const missingOwn = c.epoch > 0 && !kr?.epochs?.[c.epoch];
  if (missingOwn || I().readState().hh?.id) await receiveGrants(c.keys, await trustedNow(c.keys), null, c.epoch);
  c.alive();
  if (!c.rotateDue) return c.epoch;
  return (await rotateOwn(c)) ?? c.epoch;
}
/** The own keyring is rotate_due (after leaving or a removal, or someone's leave/delete): a new epoch, self-made. */
async function rotateOwn(c) {
  const keys = c.keys, me = keys.accountId;
  // Always the current membership (a removal is exactly when this runs): out of the household, the new epoch is M's only.
  // A removed device cleans up here too, even before it can make the new keys.
  const st0 = I().readState();
  const h = await fetchView();
  if (!h && st0.hh?.id) await notInHousehold(st0);
  const dk = await I().keyOnHand().catch(() => null);
  if (!dk) { needsUnlock = true; changed(); return null; }
  const trusted = await trustedNow(keys);
  const grantees = h ? entitled(me, h.members || []) : [me];
  let made;
  try { made = await makeRotation(keys, me, c.epoch, grantees, trusted); } catch (e) { lastError = e.message; return null; }
  try {
    const r = await I().authed('POST', '/api/household/rotate', { ...made.rot, keyAuth: await C.keyAuth(dk) });
    await keepRotations([made]);
    needsUnlock = false;
    return r.epoch;
  } catch (e) {
    dropRotations([made]);
    if (['EPOCH', 'ROTATE_NOT_DUE', 'GRANTS_INCOMPLETE', 'CHANGED'].includes(e?.code)) return null; // the next cycle tries again
    throw e;
  }
}

/** Everything else, after the own account's cycle succeeded: membership, keys, rosters, invites, other spaces. */
export async function afterOwn(c) {
  apiOk = await S.householdApi();
  if (!c.keys?.priv || !involved({ epoch: c.epoch, rotateDue: c.own?.rotateDue }) || !apiOk) return;
  checkedThisLoad = true;
  try { await householdCycle(c); lastError = null; } catch (e) {
    if (I().aborted(e)) throw e;
    lastError = e instanceof HouseholdError ? e.message : S.plainError(e);
    console.warn('Household:', e?.message || e);
  }
  changed();
}
async function householdCycle(c) {
  const keys = c.keys, me = keys.accountId;
  const st0 = I().readState();
  const h = await fetchView();
  c.alive();
  if (!h) { await notInHousehold(st0); setFam(null, ''); await compactAll(c, null); return; }
  if (st0.hhGone) I().patchState({ hhGone: null });
  const tr = trustRec();
  if (tr && tr.pending && !tr.hid) writeTrust({ ...tr, hid: h.id, pending: null });
  if (st0.hh?.joining) I().patchState((x) => ({ hh: { ...(x.hh || {}), joining: null } }));
  // Keys, then the household spaces (rosters), then keys again (trust grows once the rosters are readable).
  let trusted = await trustedNow(keys);
  await receiveGrants(keys, trusted);
  await ensurePersonCard(h, keys).catch((e) => console.warn('Household: person card', e?.message || e));
  for (let round = 0; round < 2; round++) {
    await syncHouseholdSpaces(c, h);
    const t2 = await trustedNow(keys);
    const grew = Object.keys(t2).some((a) => !trusted[a] || trusted[a].pub !== t2[a].pub);
    trusted = t2;
    if (!grew) break;
    const got = await receiveGrants(keys, trusted);
    if (!got.size) break;
  }
  c.alive();
  await rememberPubs(trusted);
  updateTrustRecord(h, trusted, keys);
  verifyMembers(h, trusted, keys);
  if (h.role === 'owner') await checkAcceptances(c, h);
  await dueRotations(c, h, trusted);
  await repairGrants(c, h, trusted);
  if (h.role === 'owner') await syncOtherAccounts(c, h);
  else await dropAllAccounts(); // a member (or an owner made a member) keeps no copies of anyone's profiles
  await adoptOrphanItems(c, h).catch((e) => console.warn('Household: family items', e?.message || e));
  await rebuildFam().catch((e) => console.warn('Household: family items', e?.message || e));
  await compactAll(c, h);
}
async function syncHouseholdSpaces(c, h) {
  const list = [{ id: h.spaces.items, kind: 'items', keyring: `hk:${h.id}` }];
  if (h.spaces.done) list.push({ id: h.spaces.done, kind: 'done', keyring: `hk:${h.id}` });
  if (h.role === 'owner' && h.spaces.owners) list.push({ id: h.spaces.owners, kind: 'owners', keyring: `ok:${h.id}` });
  list.push({ id: c.keys.accountId, kind: 'own', keyring: c.keys.accountId, aid: c.keys.accountId }); // the own account's family records (Only items and their ticks)
  for (const d of list) {
    try { const r = await syncSpace(c, d); if (d.kind !== 'own') oldRowsOf.set(d.id, { ...r, keyring: d.keyring, kind: d.kind }); } catch (e) {
      if (I().aborted(e)) throw e;
      if (e?.code === 'NOT_IN_HOUSEHOLD') throw e;
      spaceNote(d.id, { error: S.plainError(e) });
    }
  }
}
const oldRowsOf = new Map(); // spaceId → the last pull's { epoch, oldRows, rotateDue, keyring }
/** The account isn't in a household (any more): this device's copies of others' data go (Decisions 1). */
async function notInHousehold(st0) {
  const tr = trustRec();
  const wasIn = !!st0.hh?.id;
  if (wasIn) await wipeLocal({ notice: true });
  // The trust record names a household this account has left: cleared (a pending join is kept for 8 days).
  if (tr && (tr.hid || (tr.pending && Date.now() - (tr.at || 0) > 8 * 86400000))) clearTrust();
  if (!wasIn && tr?.pending) I().patchState((x) => ({ hh: { ...(x.hh || {}), joining: tr.pending } }));
}
/** The account's trust record: the keys verified now (and every key ever verified), when they changed. */
function updateTrustRecord(h, trusted, keys) {
  const tr = trustRec() || {};
  const want = {};
  // `trusted` comes from a readable roster only (QA M2); until one is readable the record stays as it is.
  if (!trusted.rosterRead) { if (tr.pending && !tr.hid) writeTrust({ ...tr, hid: h.id, pending: null }); return; }
  for (const [aid, e] of Object.entries(trusted)) if (e.src === 'roster' && aid !== keys.accountId && (h.members || []).some((m) => m.accountId === aid)) want[aid] = { pub: e.pub, role: e.role };
  const seen = { ...(tr.seen || {}) };
  let more = false;
  for (const [aid, e] of Object.entries(want)) if (seen[aid] !== e.pub) { seen[aid] = e.pub; more = true; }
  const same = tr.hid === h.id && JSON.stringify(Object.entries(tr.trusted || {}).sort()) === JSON.stringify(Object.entries(want).sort());
  if (same && !more && !tr.pending) return;
  writeTrust({ hid: h.id, trusted: want, seen, ...(Number.isSafeInteger(tr.outEpoch) ? { outEpoch: tr.outEpoch } : {}) });
}
/** Members whose public key the device can't match with its trusted roster ("Couldn't verify"). */
function verifyMembers(h, trusted, keys) {
  const bad = [];
  for (const m of h.members || []) {
    if (m.accountId === keys.accountId) continue;
    const t = trusted[m.accountId];
    const ok = t && t.pub === m.pub && (h.role !== 'owner' || t.role === m.role);
    if (!ok) bad.push(m.username);
  }
  I().patchState({ hhUnverified: bad });
}

// ---------- invites (owners) ----------
/** Accepted invites: the MAC is checked against inv/<id>; a mismatch is rejected at once ("Couldn't verify"). */
async function checkAcceptances(c, h) {
  const sp = h.spaces.owners ? await hget('spaces', h.spaces.owners).catch(() => null) : null;
  const waiting = [];
  for (const inv of h.invites || []) {
    if (inv.state !== 'accepted') continue;
    const rec = sp?.recs?.[`inv/${inv.id}`]?.v || sp?.pending?.[`inv/${inv.id}`]?.v || null;
    if (!rec) { waiting.push({ id: inv.id, username: inv.username, displayName: inv.displayName || null, name: inv.name, role: inv.role, canConfirm: false, verified: false }); continue; }
    const ok = await macOk(rec, inv);
    if (!ok) {
      try { await I().authed('POST', `/api/household/invites/${inv.id}/reject`, {}); } catch (e) { if (I().aborted(e)) throw e; }
      addNotice(`Couldn’t verify ${withHandle(inv) || 'the person who accepted'}${rec.name ? ` (invite for ${rec.name})` : ''}. Send a new invite.`);
      continue;
    }
    waiting.push({ id: inv.id, username: inv.username, displayName: inv.displayName || null, name: inv.name || rec.name, role: inv.role, canConfirm: rec.by === c.keys.accountId, verified: true });
  }
  I().patchState({ hhWaiting: waiting });
}
async function macOk(rec, inv) {
  if (!rec || !inv || rec.role !== inv.role || !ROLES.has(inv.role) || !ID_RE.test(inv.accountId || '') || !PUB_RE.test(inv.pub || '') || typeof inv.mac !== 'string') return false;
  try { return (await C.inviteMac(rec.secret, inv.id, inv.accountId, inv.pub, rec.role)) === inv.mac; } catch { return false; }
}
function addNotice(text) {
  I().patchState((x) => {
    const list = Array.isArray(x.hhNotices) ? x.hhNotices : [];
    if (list.some((n) => n.text === text)) return {};
    return { hhNotices: [...list, { id: C.b64u(C.randomBytes(9)), text, at: Date.now() }].slice(-10) };
  });
}
export function ackNotice(id) { I().patchState((x) => ({ hhNotices: (x.hhNotices || []).filter((n) => n.id !== id) })); changed(); }
export function ackGone() { I().patchState({ hhGone: null }); changed(); }

// ---------- rotations due, grant repair ----------
async function dueRotations(c, h, trusted) {
  if (h.role !== 'owner') return;
  const due = (h.keyrings || []).filter((k) => k.rotateDue && (k.id === `hk:${h.id}` || k.id === `ok:${h.id}`));
  if (!due.length) return;
  const dk = await I().keyOnHand().catch(() => null);
  if (!dk) { needsUnlock = true; return; }
  for (const k of due) {
    let made = null;
    try {
      made = await makeRotation(c.keys, k.id, k.epoch, entitled(k.id, h.members || []), trusted);
      await I().authed('POST', '/api/household/rotate', { ...made.rot, keyAuth: await C.keyAuth(dk) });
      await keepRotations([made]);
    } catch (e) {
      if (made) dropRotations([made]);
      if (I().aborted(e)) throw e;
      if (e?.code !== 'EPOCH') console.warn('Household: rotation', e?.message || e);
    }
  }
}
/** Fill `missing` grants this device holds and can verify (owners: everything; members: their own keyring). */
async function repairGrants(c, h, trusted) {
  const me = c.keys.accountId;
  let todo = (h.missing || []).filter((m) => (h.role === 'owner' || m.keyring === me) && m.grantee !== me && granteeOk(m.keyring, m.grantee, trusted));
  if (!todo.length) return;
  const dk = await I().keyOnHand().catch(() => null);
  if (!dk) { needsUnlock = true; return; }
  // Grants of the own keyring only once the account is ready (Stage 1 as built #22: the register key off the shared keys).
  if (todo.some((m) => m.keyring === me) && !(await S.householdReady()).ok) todo = todo.filter((m) => m.keyring !== me);
  if (!todo.length) return;
  const held = await heldSecrets(c.keys, [...new Set(todo.map((m) => m.keyring))], dk);
  try {
    const grants = [];
    for (const m of todo) {
      const es = held.get(m.keyring)?.get(m.epoch);
      if (es) grants.push(await wrapTo(c.keys, m.grantee, trusted[m.grantee].pub, m.keyring, m.epoch, es));
    }
    for (let i = 0; i < grants.length; i += 200) await I().authed('POST', '/api/household/grants', { grants: grants.slice(i, i + 200), keyAuth: await C.keyAuth(dk) });
  } finally { zeroAll(held); }
}

// ---------- other accounts' spaces (owners) ----------
async function syncOtherAccounts(c, h) {
  const me = c.keys.accountId;
  const members = (h.members || []).filter((m) => m.accountId !== me);
  const keep = new Set(members.map((m) => m.accountId));
  // Accounts no longer in the household: their copies go.
  const all = await hall('spaces').catch(() => []);
  for (const [id, sp] of all) if (sp?.kind === 'acct' && !keep.has(sp.aid)) await dropAccount(sp.aid);
  for (const m of members) {
    const kr = await C.loadKeyring(m.accountId);
    if (!kr || !Object.keys(kr.epochs || {}).length) continue; // its keys haven't arrived yet (grant repair)
    try {
      const r = await syncSpace(c, { id: m.accountId, kind: 'acct', keyring: m.accountId, aid: m.accountId });
      oldRowsOf.set(m.accountId, { ...r, keyring: m.accountId });
    } catch (e) {
      if (I().aborted(e)) throw e;
      if (e?.code === 'NOT_IN_HOUSEHOLD' || e?.status === 403) { await dropAccount(m.accountId); continue; }
      spaceNote(m.accountId, { error: e instanceof HouseholdError ? e.message : S.plainError(e) });
    }
  }
}
async function dropAllAccounts() {
  const me = I().readState().accountId;
  for (const [id, sp] of await hall('spaces').catch(() => [])) {
    if (sp?.kind === 'acct') await dropAccount(sp.aid);
    else if (sp?.kind === 'owners') await serial(() => tx(['spaces'], 'readwrite', (os) => { os.spaces.delete(id); })).catch(() => {});
  }
  if (getExternal()) closeProfile();
  // Keys a member doesn't hold: the owner key and other accounts' keyrings.
  await dropKeyrings((k) => k.startsWith('kr:ok:') || (/^kr:[A-Za-z0-9_-]{22}$/.test(k) && k !== 'kr:' + me));
}
/** Delete the stored keyrings (`kr:*`) that `pick` selects. */
async function dropKeyrings(pick) {
  const all = await C.idb('keys', 'readonly', (s) => s.getAllKeys()).catch(() => []);
  const del = (all || []).filter((k) => typeof k === 'string' && k.startsWith('kr:') && pick(k));
  if (del.length) await C.idb('keys', 'readwrite', (s) => { for (const k of del) s.delete(k); }).catch(() => {});
}
async function dropAccount(aid) {
  const o = openCtx;
  if (o && o.aid === aid) closeProfile();
  await serial(() => tx(['spaces', 'profiles'], 'readwrite', (os) => {
    os.spaces.delete(aid);
    os.profiles.delete(IDBKeyRange.bound(aid + '/', aid + '/￿'));
  })).catch(() => {});
  I().patchState((x) => { const sp = { ...(x.spaces || {}) }; delete sp[aid]; return { spaces: sp }; });
  if (aid !== I().readState().accountId) await dropKeyrings((k) => k === 'kr:' + aid);
  oldRowsOf.delete(aid);
}

// ---------- compaction (SYNC.md › Epochs and rotation › Re-encryption) ----------
/**
 * Re-encrypt rows of an older epoch under the current one (`replaces` = the old rid), resumable from any device (the
 * server keeps the work list). Never another writer's row as this device's own (Stage 1 as built #22): in the own space
 * only rows the account wrote itself (writer null); in another account's space only this account's own writes; in the
 * household spaces the roster / meta / invite records (any owner). A shared acct/registerKey row becomes a tombstone.
 */
async function compactAll(c, h) {
  const me = c.keys.accountId;
  const now = I().serverNow();
  // The own account first (own devices always).
  const own = c.own || {};
  if (own.oldRows > 0 && c.epoch > 0) await compactSpace(c, { id: null, keyring: me, epoch: c.epoch, rule: (r) => !r.writer }).catch((e) => { if (I().aborted(e)) throw e; console.warn('Household: compaction', e?.message || e); });
  if (!h) return;
  for (const [id, r] of oldRowsOf) {
    if (!(r.oldRows > 0) || !(r.epoch > 0) || r.rotateDue) continue;
    const info = keyringInfo(h, r.keyring);
    let rule, sub = null;
    if (r.kind === 'done') {
      // Completions: each person re-encrypts the rows they wrote themselves, and only from the copy this device holds with the
      // same t / dev (never from fresh server content, like roster and invite rows; L1).
      const known = (await hget('spaces', id).catch(() => null))?.recs || {};
      rule = (row) => row.writer === me;
      sub = (k, rec) => { const kn = known[k]; return kn && kn.w === me && kn.t === rec.t && kn.dev === rec.dev ? { k, v: kn.v, t: kn.t, dev: kn.dev, sv: kn.sv } : null; };
    } else if (r.keyring === id) {
      if (!info || !(now - (info.rotatedAt || 0) > COMPACT_OWNER_DELAY)) continue; // the account's own devices first
      rule = (row) => row.writer === me;
    } else if (h.role === 'owner') {
      // Roster and invite rows: replaced by the copy this device accepted (QA M3: never launder a planted row's content).
      const known = (await hget('spaces', id).catch(() => null))?.recs || {};
      rule = (row, k) => /^(roster|inv)\//.test(k || '') || row.writer === me || k === 'meta';
      sub = (k, rec) => { if (!/^(roster|inv)\//.test(k)) return rec; const kn = known[k]; return kn ? { k, v: kn.v, t: kn.t, dev: kn.dev, sv: kn.sv } : null; };
    }
    else continue;
    await compactSpace(c, { id, keyring: r.keyring, epoch: r.epoch, rule, sub }).catch((e) => { if (I().aborted(e)) throw e; console.warn('Household: compaction', e?.message || e); });
  }
}
async function compactSpace(c, { id, keyring, epoch, rule, sub = null }) {
  // A pass that found nothing it may re-encrypt (rows of other writers stay) isn't repeated for 12 hours.
  const memoKey = id || 'own';
  const memo = (I().readState().hhCompact || {})[memoKey];
  if (memo && memo.e === epoch && memo.n === 0 && Date.now() - memo.at < 12 * 3600000) return 0;
  const n = await compactPass(c, { id, keyring, epoch, rule, sub });
  I().patchState((x) => ({ hhCompact: { ...(x.hhCompact || {}), [memoKey]: { e: epoch, n, at: Date.now() } } }));
  return n;
}
async function compactPass(c, { id, keyring, epoch, rule, sub }) {
  const keys = c.keys;
  const q = id ? `space=${encodeURIComponent(id)}&` : '';
  const kr = await C.loadKeyring(keyring);
  const cur = id === null && epoch === 0 ? keys : kr?.epochs?.[epoch];
  if (!cur || cur.ro) return 0; // never written under a read-only epoch (QA H1)
  const ekOf = (e) => (id === null && e === 0 ? keys : kr?.epochs?.[e] || null);
  let since = 0, done = 0;
  const out = [];
  for (let page = 0; page < 10000; page++) {
    const r = await I().authed('GET', `/api/sync/pull?${q}since=${since}&limit=1000&epochs=1`);
    c.alive();
    for (const row of Array.isArray(r.records) ? r.records : []) {
      if (!row || row.private || !(row.epoch < epoch) || typeof row.blob !== 'string') continue;
      const ek = ekOf(row.epoch || 0);
      if (!ek) continue;
      const rec = await C.decryptRecord(ek.encKey, row.rid, row.blob);
      if (!rec || typeof rec.k !== 'string' || rec.t !== row.t || rec.dev !== row.dev || (await C.ridOf(ek.macKey, rec.k)) !== row.rid) continue;
      if (!rule({ writer: typeof row.writer === 'string' ? row.writer : null }, rec.k, rec)) continue;
      if (id === null && rec.k === S.ACCT_REGISTER_KEY) {
        const tomb = await S.compactionRegisterKeyTombstone(keys, cur, { rid: row.rid, t: rec.t, k: rec.k }, I().deviceId(), I().serverNow());
        if (tomb) out.push(tomb);
        continue;
      }
      if (id === null && rec.k.startsWith('acct/')) continue;
      const src = sub ? sub(rec.k, rec) : rec;
      if (!src) continue;
      const rid = await C.ridOf(cur.macKey, rec.k);
      if (rid === row.rid) continue;
      const blob = await C.encryptRecord(cur.encKey, rid, { k: rec.k, v: src.v === undefined ? null : src.v, t: src.t, dev: src.dev, sv: src.sv });
      out.push({ rid, t: src.t, dev: src.dev, blob, replaces: row.rid });
    }
    if (!Number.isSafeInteger(r.seq) || r.seq < since) break;
    since = r.seq;
    if (!r.more) break;
  }
  // Two rows of the same old rid can't happen; two old rows mapping to one new rid (the same key under two old epochs):
  // only the newest goes in one push (the server keeps one per rid), the other in a later push.
  const byRid = new Map(), later = [];
  for (const x of out) { const p = byRid.get(x.rid); if (!p) byRid.set(x.rid, x); else if (I().newer(x.t, x.dev, p.t, p.dev)) { later.push(p); byRid.set(x.rid, x); } else later.push(x); }
  for (const batch of [[...byRid.values()], later]) {
    for (let i = 0; i < batch.length; i += PUSH_MAX) {
      await I().authed('POST', `/api/sync/push${id ? `?space=${encodeURIComponent(id)}` : ''}`, { epoch, records: batch.slice(i, i + PUSH_MAX) });
      c.alive();
      done += Math.min(PUSH_MAX, batch.length - i);
    }
  }
  return done;
}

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
        view = h;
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
async function putRecords(spaceId, desc, recs) {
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
  checkedThisLoad = false;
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
let profilesCache = new Map(); // aid → [{ pid, name, avatar }]
async function loadProfilesList() {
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
async function refreshName() {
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
