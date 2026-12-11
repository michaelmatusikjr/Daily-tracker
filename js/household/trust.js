// Trust in other accounts' public keys, key grants, the data key and proofs.
import * as C from '../syncCrypto.js';
import * as S from '../sync.js';
import { HouseholdError, I, PUB_RE, ROLES, editSpace, fail, hget, hput, isObj, readView, serial } from './core.js';

// ---------- trust (SYNC.md › Crypto › Public-key authenticity) ----------
// The account's trust record (private, acct/hh/trust, synced by js/sync.js): { hid, pending?, trusted: { aid: { pub,
// role } }, seen: { aid: pub } }. `trusted`: public keys this account's devices verified (the inviter by the link's fpr,
// the rosters read under ok / hk); `seen`: every key ever verified (only to re-open grants already received).
export function trustRec() { const t = I().readState().hhTrust; return t && isObj(t.v) ? t.v : null; }
export function writeTrust(v) { S.setHhTrust(v); }
/**
 * Out of the household: the record keeps only `seen` (keys verified while in it), so a new device of this account can
 * still open grants of its own keyring an owner made then (rows of those epochs another writer wrote stay readable).
 */
export function clearTrust() {
  const tr = trustRec();
  const seen = tr?.seen;
  // `outEpoch`: the own keyring's epoch when this account left; a former owner's grant of a later epoch is never taken.
  const outEpoch = Math.max(Number.isSafeInteger(tr?.outEpoch) ? tr.outEpoch : 0, ownEpochNow());
  writeTrust(seen && Object.keys(seen).length ? { hid: null, trusted: {}, seen, outEpoch } : null);
}
function ownEpochNow() { const st = I().readState(); return st.hh?.maxSeen?.[st.accountId] || 0; }
/** A new trust record that keeps what the account verified before (`seen`, `outEpoch`; QA M4). */
export function freshTrust(v) {
  const tr = trustRec();
  return { ...v, seen: { ...(tr?.seen || {}), ...(v.seen || {}) }, ...(Number.isSafeInteger(tr?.outEpoch) ? { outEpoch: tr.outEpoch } : {}) };
}
export const inHh = (tr) => !!(tr && (tr.hid || tr.pending));

/** Roster records of a space: { aid: { pub, role, addedBy, addedAt } }. */
/**
 * The owners as this device accepts them (Stage 2 as built #3): the server's owners that the roster also names as owners
 * (once a roster is readable; before that the server's list, as stage 2 does). Always includes this account when the server says so.
 */
export async function ownersNow(h) {
  const server = (h?.members || []).filter((m) => m.role === 'owner').map((m) => m.accountId);
  const me = I().readState().accountId;
  const keys = await I().getKeys().catch(() => null);
  const t = await trustedNow(keys).catch(() => null);
  if (!t || !t.rosterRead) return new Set(server);
  return new Set(server.filter((a) => a === me || (t[a]?.src === 'roster' && t[a].role === 'owner')));
}
export function rosterOf(sp) {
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
export async function trustedNow(keys) {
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
export async function seenPubs() {
  const out = { ...(trustRec()?.seen || {}) };
  const local = await hget('people', 'pubs').catch(() => null);
  if (isObj(local)) Object.assign(out, local);
  return out;
}
export async function rememberPubs(map) {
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
export function granteeOk(kr, g, trusted) {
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
export async function receiveGrants(keys, trusted, grants = null, ownEpoch = null) {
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
export async function heldSecrets(keys, krs, dk) {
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
export const zeroAll = (m) => { for (const x of m.values()) for (const es of x.values()) es.fill(0); };
export async function wrapTo(keys, granteeId, granteePub, keyring, epoch, es) {
  return { keyring, epoch, grantee: granteeId, wrapped: await C.grantWrap({ senderPriv: keys.priv, senderId: keys.accountId, granteeId, granteePub, keyring, epoch, es }) };
}

// ---------- the data key and proofs ----------
export async function dataKey(unlockWith = {}) {
  const dk = await I().keyOnHand().catch(() => null);
  if (dk) return dk;
  if (unlockWith && (unlockWith.password || unlockWith.recovery)) {
    try { return await I().verifiedDataKey(unlockWith); } catch (e) { fail(/Wrong/i.test(e.message) ? 'WRONG_PASSWORD' : 'NEED_UNLOCK', e.message); }
  }
  fail('NEED_UNLOCK', 'Enter your password to continue.');
}
export async function keysWithPair(dk = null) {
  let keys = await I().getKeys();
  if (keys && !keys.priv) { await S.ensureKeyPair(dk); keys = await I().getKeys(); }
  if (!keys) fail('NOT_SIGNED_IN', 'Sign in first.');
  if (!keys.priv || !keys.pub) fail('NO_KEY_PAIR', I().readState().hhKeyError ? 'Your household key doesn’t match. Sign in again on this device.' : 'This device doesn’t have your household key yet. Sync once and try again.');
  return keys;
}
export const plain = {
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
export function serverError(e) {
  if (e instanceof HouseholdError) return e;
  if (e?.code && plain[e.code]) return new HouseholdError(e.code, plain[e.code], { status: e.status, data: e.data });
  if (e?.status === 403 && /password/i.test(e.message || '')) return new HouseholdError('WRONG_PASSWORD', 'Wrong password', { status: 403 });
  if (e?.status === 503) return new HouseholdError('LIMIT', 'The server can’t take more households.', { status: 503 });
  return new HouseholdError(e?.code || 'ERROR', S.plainError(e), { status: e?.status, data: e?.data });
}
export const call = async (method, path, body) => { try { return await I().authed(method, path, body); } catch (e) { throw serverError(e); } };
