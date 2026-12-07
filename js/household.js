// Households, stage 2 (backlog #149; SYNC.md › Households, "Stage 2 as built"). Device side of: creating a household,
// invites and their links, joining (new and existing accounts), the owner's confirm, roles, remove, leave, delete; the
// keys (grants, grant repair, rotations, compaction of household spaces) and the owners' sync of other people's
// account spaces (their profiles, kept apart from this device's own in IndexedDB `dailyTracker-household`).
//
// Data safety and secrecy rules this file keeps:
//  - Keys are only ever wrapped to public keys this device verified: the owners-space roster (owners' devices), the
//    items-space roster (members' devices), the inviter checked against the link's fingerprint, or the invitee checked
//    with the link secret's MAC. The server's member list is never trusted for keys ("Couldn't verify").
//  - Grants are accepted only from senders this device trusts for that keyring. Members never get the owner key or any
//    other account's keyring (the server enforces it too).
//  - Other people's profiles: only task/, habit/ and log/ records are ever written into their accounts; nothing of theirs
//    is in the profiles index, exports or imports; everything here is deleted at sign-out, account switch, removal.
//  - Nothing is diffed from an incomplete download (an epoch this device doesn't hold): no tombstones from missing data.
import * as S from './sync.js';
import * as C from './syncCrypto.js';
import { SCHEMA_VERSION, hashOf, getState, isExternal, externalInfo, openExternal, closeExternal, replaceExternal } from './store.js';

const I = S.hhInternal;
/** Stop when the session changed (inside a sync cycle); flows outside a cycle pass no ctx. */
const alive = (ctx) => { if (ctx && ctx.my !== undefined && ctx.my !== null) I.alive(ctx.my, ctx.token); };
const WRITABLE = new Set(['task', 'habit', 'log']); // what an owner writes into someone else's account (stage 2)
const PUSH_MAX = 400;
const BLOB_MAX = 262144;

// ---------- device storage: IndexedDB dailyTracker-household ----------
// profiles: `<aid>/<pid>` → { aid, pid, meta: { name, avatar }, state }; spaces: `<spaceId>` → { recs: { k: [v, t, dev] },
// out: { k: [v, t, dev] } } (household spaces); people: 'view' → the last household answer (for the UI while offline).
const DB = 'dailyTracker-household';
let dbp = null;
function hdb() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    let req;
    try { req = indexedDB.open(DB, 1); } catch (e) { reject(e); return; }
    req.onupgradeneeded = () => { for (const s of ['profiles', 'spaces', 'people']) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s); };
    req.onsuccess = () => { const db = req.result; db.onversionchange = () => { db.close(); dbp = null; }; resolve(db); };
    req.onerror = () => reject(req.error || new Error('IndexedDB unavailable'));
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
  dbp.catch(() => { dbp = null; });
  return dbp;
}
async function hx(store, mode, fn) {
  const db = await hdb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    let out;
    const r = fn(t.objectStore(store));
    if (r && 'onsuccess' in r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error || new Error('IndexedDB error'));
    t.onabort = () => reject(t.error || new Error('IndexedDB write was aborted (storage full?)'));
  });
}
const getP = (aid, pid) => hx('profiles', 'readonly', (s) => s.get(`${aid}/${pid}`));
const putP = (rec) => hx('profiles', 'readwrite', (s) => s.put(rec, `${rec.aid}/${rec.pid}`));
const delP = (aid, pid) => hx('profiles', 'readwrite', (s) => s.delete(`${aid}/${pid}`));
const profilesOf = (aid) => hx('profiles', 'readonly', (s) => s.getAll(IDBKeyRange.bound(aid + '/', aid + '/\uffff'))).then((x) => x || []);
const allProfiles = () => hx('profiles', 'readonly', (s) => s.getAll()).then((x) => x || []).catch(() => []);
const delProfilesOf = (aid) => hx('profiles', 'readwrite', (s) => s.delete(IDBKeyRange.bound(aid + '/', aid + '/\uffff')));
const getSpace = (id) => hx('spaces', 'readonly', (s) => s.get(id)).then((x) => x || { recs: {}, out: {} });
const putSpace = (id, v) => hx('spaces', 'readwrite', (s) => s.put(v, id));
const putPeople = (v) => hx('people', 'readwrite', (s) => s.put(v, 'view')).catch(() => {});
const getPeople = () => hx('people', 'readonly', (s) => s.get('view')).catch(() => null);
// Shadows of other people's profiles live with the own ones (IndexedDB dailyTracker-sync › shadow) under `s:<aid>:<pid>`.
const shKey = (aid, pid) => `s:${aid}:${pid}`;
const loadSh = (aid, pid) => C.idb('shadow', 'readonly', (s) => s.get(shKey(aid, pid))).then((x) => (x && typeof x === 'object' ? x : {}));
const saveSh = (aid, pid, sh) => C.idb('shadow', 'readwrite', (s) => s.put(sh, shKey(aid, pid)));
const dropSh = (aid, pid) => C.idb('shadow', 'readwrite', (s) => s.delete(shKey(aid, pid))).catch(() => {});
const dropShOf = (aid) => C.idb('shadow', 'readwrite', (s) => s.delete(IDBKeyRange.bound(`s:${aid}:`, `s:${aid}:\uffff`))).catch(() => {});

// ---------- state (dailyTracker:sync) ----------
// hh: { id, role, maxSeen: { keyring: epoch }, inviter: { aid, username, pub } }; hhPending: { inviteId, inviter, role,
// name, at } (accepted, waiting for the owner's confirm); spaces: { [spaceId]: { cursor, full, pulled, paused, lastOk,
// error } }; hhGone: 1 (the one-time "You're no longer in the household").
const st = () => I.readState();
const patch = (p) => I.patchState(p);
const spaceState = (id) => (st().spaces || {})[id] || {};
const patchSpace = (id, p) => patch((x) => ({ spaces: { ...(x.spaces || {}), [id]: { ...((x.spaces || {})[id] || {}), ...p } } }));

const listeners = new Set();
export function onHousehold(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const emit = () => { listeners.forEach((fn) => { try { fn(); } catch { /* ignore */ } }); I.changed(); };

let viewMem = null; // the last GET /api/household answer (household or null) + { at }
let extList = []; // [{ aid, pid, name, avatar, person }] for the profile menu

// ---------- errors ----------
export class HhError extends Error { constructor(message, code = null) { super(message); this.code = code; } }
const NEED_KEY = () => new HhError('Enter your password to confirm.', 'NEED_KEY');
function plain(e) {
  const c = e?.code;
  if (c === 'LAST_OWNER') return 'Make someone else an owner first, or delete the household.';
  if (c === 'IN_HOUSEHOLD') return 'That account is already in a household.';
  if (c === 'HOUSEHOLD_FULL') return 'A household has at most 12 people.';
  if (c === 'TOO_MANY_INVITES') return 'Too many open invites: cancel some first.';
  if (c === 'INVITE_INVALID') return 'This invite link isn’t valid any more (used, cancelled or expired). Ask for a new one.';
  if (c === 'SECURITY_UPDATE_FIRST') return 'Finish the security update first (Settings › Account).';
  if (c === 'NOT_IN_HOUSEHOLD') return 'You’re not in this household any more.';
  if (c === 'EPOCH' || c === 'CHANGED') return 'The household changed meanwhile. Try again.';
  if (e?.status === 403 && /key/i.test(e?.message || '')) return 'Couldn’t confirm it’s you. Enter your password and try again.';
  return S.plainError(e);
}
const call = async (method, path, body) => {
  try { return await I.authed(method, path, body); } catch (e) { const x = new HhError(plain(e), e?.code || null); x.status = e?.status; x.data = e?.data; throw x; }
};

// ---------- keys ----------
async function myKeys() {
  const k = await I.getKeys();
  if (!k?.priv || !k?.pub) throw new HhError('Your household key isn’t ready on this device yet. Sync once and try again.', 'NO_KEY_PAIR');
  return k;
}
/** The dataKey (on hand, or from the password typed): every membership and key change sends keyAuth (SYNC.md #14). */
async function dataKey(opts = {}) {
  const k = await I.keyOnHand().catch(() => null);
  if (k) return k;
  if (opts.password) return I.verifiedDataKey({ password: opts.password });
  throw NEED_KEY();
}
/** Households are offered only on a 1.9.0 server, for a switched account whose register key moved (Stage 1 as built #22). */
export async function available() { return S.isSignedIn() && (await S.householdApi()); }
/** null when this device may make household changes, else the reason in plain words. */
export async function notReady() {
  const s = st();
  if (!s.token) return 'Sign in first.';
  if (s.hhKeyError) return 'Your household key doesn’t match. Sign out and in again on this device, or try another device.';
  if (s.locked) return 'Finish signing in on this device first.';
  if (await S.householdReady()) return null;
  S.ensureKeyPair();
  S.syncNow().catch(() => {});
  return 'This device is still getting ready (a first full download with your private keys). Try again in a moment.';
}
const b64id = () => C.b64u(C.randomBytes(16)); // 22 characters, like the server's ids

// ---------- trust (SYNC.md › Public-key authenticity) ----------
/** aid → { pub, role } this device trusts: itself, the verified roster (owners space for owners, items space for members), the inviter before a roster is known. */
async function trustMap() {
  const s = st();
  const keys = await I.getKeys();
  const map = new Map();
  const h = s.hh;
  let roster = null;
  // A new owner (promoted, or just joined as one) reads the owners' copy once it holds the owner key; the members' copy until then.
  if (h?.id && h.spaces) roster = (h.role === 'owner' ? await rosterOf(h.spaces.owners) : null) || (await rosterOf(h.spaces.items));
  if (roster) for (const [aid, r] of Object.entries(roster)) map.set(aid, { pub: r.pub, role: r.role });
  else {
    const inv = h?.inviter || s.hhPending?.inviter;
    if (inv?.aid && typeof inv.pub === 'string') map.set(inv.aid, { pub: inv.pub, role: 'owner' });
  }
  if (keys?.pub) map.set(keys.accountId, { ...(map.get(keys.accountId) || { role: h?.role || 'member' }), pub: keys.pub, self: true });
  return map;
}
/** May `sender` give keyring `kr` (sender trusted, and an owner unless it is the account's own keyring)? → its pub or null. */
function senderPub(trust, sender, kr) {
  const t = trust.get(sender);
  if (!t || typeof t.pub !== 'string') return null;
  if (t.self || t.role === 'owner' || sender === kr) return t.pub;
  return null;
}
/** May keyring `kr` go to `grantee`? → its verified pub, or null. */
function granteePub(trust, grantee, kr) {
  const t = trust.get(grantee);
  if (!t || typeof t.pub !== 'string') return null;
  if (kr.startsWith('ok:')) return t.role === 'owner' ? t.pub : null;
  if (kr.startsWith('hk:')) return t.pub;
  return grantee === kr || t.role === 'owner' ? t.pub : null;
}
const isRosterEntry = (r) => r && typeof r === 'object' && typeof r.pub === 'string' && /^[A-Za-z0-9_-]{87}$/.test(r.pub) && (r.role === 'owner' || r.role === 'member');
async function rosterOf(spaceId) {
  if (!spaceId) return null;
  const sp = await getSpace(spaceId).catch(() => null);
  const v = sp?.out?.roster?.[0] ?? sp?.recs?.roster?.[0];
  if (!v || typeof v !== 'object') return null;
  const out = {};
  for (const [aid, r] of Object.entries(v)) if (/^[A-Za-z0-9_-]{22}$/.test(aid) && isRosterEntry(r)) out[aid] = { pub: r.pub, role: r.role, addedBy: r.addedBy || null, addedAt: r.addedAt || 0 };
  return out;
}

// ---------- grants ----------
let grantsMem = null; // the last GET /api/household/grants answer (this cycle)
async function fetchGrants() {
  const r = await call('GET', '/api/household/grants');
  grantsMem = Array.isArray(r.grants) ? r.grants.filter((g) => g && typeof g.keyring === 'string' && Number.isSafeInteger(g.epoch) && typeof g.wrapped === 'string' && typeof g.sender === 'string') : [];
  return grantsMem;
}
async function unwrapGrant(g, keys, trust) {
  const sp = senderPub(trust, g.sender, g.keyring);
  if (!sp) return null;
  return C.grantUnwrap({ granteePriv: keys.priv, granteeId: keys.accountId, granteePub: keys.pub, senderId: g.sender, senderPub: sp, keyring: g.keyring, epoch: g.epoch, wrapped: g.wrapped });
}
/** The raw epoch secret of (kr, e) for granting onward: the own keyring's epoch 0 from the dataKey, else this account's grant. */
async function secretOf(kr, e, dk, keys, trust) {
  if (kr === keys.accountId && e === 0) return C.epochSecret0(dk);
  const g = (grantsMem || await fetchGrants()).find((x) => x.keyring === kr && x.epoch === e);
  return g ? unwrapGrant(g, keys, trust) : null;
}
/** Store every granted epoch this device doesn't hold yet (from trusted senders only). */
async function takeGrants(keys) {
  const trust = await trustMap();
  const grants = await fetchGrants();
  let got = 0;
  for (const g of grants) {
    if (g.keyring === keys.accountId && g.epoch === 0) continue;
    const kr = await C.loadKeyring(g.keyring);
    if (kr?.epochs?.[g.epoch]) continue;
    const es = await unwrapGrant(g, keys, trust);
    if (!es) { console.warn('Household: a key from someone this device can’t verify was not used'); continue; }
    if (g.keyring === keys.accountId) await S.storeKeyringEpoch(g.keyring, g.epoch, es);
    else {
      await C.storeEpoch(g.keyring, g.epoch, es);
      // Rows of that epoch were passed over until now: that space is read again from the start.
      if (/^[A-Za-z0-9_-]{22}$/.test(g.keyring)) patchSpace(g.keyring, { full: true });
      else for (const sid of spacesOfRing(g.keyring)) patchSpace(sid, { full: true });
    }
    es.fill(0);
    got++;
  }
  return got;
}
function spacesOfRing(kr) {
  const sp = st().hh?.spaces || {};
  if (kr.startsWith('hk:')) return [sp.items, sp.done].filter(Boolean);
  if (kr.startsWith('ok:')) return [sp.owners].filter(Boolean);
  return [kr];
}
const wrapTo = async (keys, grantee, pub, kr, e, es) => ({ keyring: kr, epoch: e, grantee, wrapped: await C.grantWrap({ senderPriv: keys.priv, senderId: keys.accountId, granteeId: grantee, granteePub: pub, keyring: kr, epoch: e, es }) });
/** Epoch keys of keyring kr this device holds: { [e]: keys } (the own keyring's epoch 0 = the account's own keys). */
async function heldEpochs(kr, keys) {
  const out = {};
  if (kr === keys.accountId) out[0] = { encKey: keys.encKey, macKey: keys.macKey };
  const rec = await C.loadKeyring(kr);
  for (const [e, k] of Object.entries(rec?.epochs || {})) out[Number(e)] = k;
  return out;
}
function noteSeen(kr, e) {
  const seen = st().hh?.maxSeen?.[kr] || 0;
  if (e < seen) return false;
  if (e > seen) patch((x) => ({ hh: { ...(x.hh || {}), maxSeen: { ...(x.hh?.maxSeen || {}), [kr]: e } } }));
  return true;
}

// ---------- the household as the server says it is ----------
async function fetchView() {
  const r = await call('GET', '/api/household');
  viewMem = { household: r.household || null, at: Date.now() };
  if (r.household) await putPeople({ household: r.household, at: viewMem.at });
  return viewMem.household;
}
/** The last known household (from this page or IndexedDB), for the UI. */
export async function cachedView() {
  if (viewMem) return viewMem.household;
  const p = await getPeople();
  return st().hh?.id && p?.household?.id === st().hh.id ? p.household : null;
}

// ---------- household spaces (owners, items): small records under hk / ok ----------
async function syncRecSpace(id, kr, keys, ctx, { write = false } = {}) {
  if (!id) return;
  const ss = spaceState(id);
  if (ss.paused) return;
  const full = !ss.pulled || ss.full || !(ss.cursor > 0);
  let since = full ? 0 : ss.cursor, cur = 0, missing = 0;
  const sp = await getSpace(id);
  const held = await heldEpochs(kr, keys);
  for (let page = 0; page < 1000; page++) {
    const r = await call('GET', `/api/sync/pull?space=${id}&since=${since}&limit=1000&epochs=1`);
    alive(ctx);
    cur = Number.isSafeInteger(r.epoch) ? r.epoch : 0;
    if (!noteSeen(kr, cur)) throw new HhError('The server sent older keys than this device has seen.', 'EPOCH_ROLLBACK');
    for (const row of Array.isArray(r.records) ? r.records : []) {
      const e = Number.isSafeInteger(row?.epoch) ? row.epoch : 0;
      const ek = held[e];
      if (!ek) { missing++; continue; }
      const rec = await C.decryptRecord(ek.encKey, row.rid, row.blob);
      if (!rec || typeof rec.k !== 'string' || rec.t !== row.t || rec.dev !== row.dev || (await C.ridOf(ek.macKey, rec.k)) !== row.rid) continue;
      if (Number.isInteger(rec.sv) && rec.sv > SCHEMA_VERSION) { patchSpace(id, { paused: { sv: rec.sv } }); return; }
      const prev = sp.recs[rec.k];
      if (!prev || I.newer(rec.t, rec.dev, prev[1], prev[2])) sp.recs[rec.k] = [rec.v === undefined ? null : rec.v, rec.t, rec.dev];
    }
    if (!Number.isSafeInteger(r.seq) || r.seq < since) break;
    since = r.seq;
    if (!r.more) break;
  }
  // What this device wrote and that is now in the space (or superseded) leaves the outbox.
  for (const [k, o] of Object.entries(sp.out)) { const r = sp.recs[k]; if (r && !I.newer(o[1], o[2], r[1], r[2])) delete sp.out[k]; }
  await putSpace(id, sp);
  patchSpace(id, missing && full ? { full: true, error: null } : { cursor: since, full: false, pulled: true, lastOk: Date.now(), error: null });
  if (write && Object.keys(sp.out).length && held[cur]) await pushRecSpace(id, cur, held[cur], sp, ctx);
}
async function pushRecSpace(id, e, ek, sp, ctx) {
  const items = Object.entries(sp.out);
  const records = [];
  for (const [k, [v, t, dev]] of items) {
    const rid = await C.ridOf(ek.macKey, k);
    records.push({ rid, t, dev, blob: await C.encryptRecord(ek.encKey, rid, { k, v, t, dev, sv: SCHEMA_VERSION }) });
  }
  await call('POST', `/api/sync/push?space=${id}`, { epoch: e, records });
  alive(ctx);
  for (const [k, o] of items) { sp.recs[k] = o; if (sp.out[k] && sp.out[k][1] === o[1]) delete sp.out[k]; }
  await putSpace(id, sp);
}
/** Queue a record for a household space (pushed by the next cycle, or now with flush). */
async function writeRec(id, k, v) {
  const sp = await getSpace(id);
  const prev = sp.out[k] || sp.recs[k];
  const now = Math.round(I.serverNow());
  sp.out[k] = [v, Math.max(now, (prev?.[1] || 0) + 1), I.deviceId()];
  await putSpace(id, sp);
}
/** Push a household space's outbox now (create / confirm write the roster before granting keys). */
async function flushSpace(id, kr) {
  const keys = await myKeys();
  const view = viewMem?.household;
  const k = view?.keyrings?.find((x) => x.id === kr);
  const e = k ? k.epoch : 0;
  const ek = (await heldEpochs(kr, keys))[e];
  if (!ek) throw new HhError('This device doesn’t have the household keys yet. Try again in a moment.');
  const sp = await getSpace(id);
  if (Object.keys(sp.out).length) await pushRecSpace(id, e, ek, sp, null);
}

// ---------- other people's account spaces (owners only) ----------
const writableKey = (k) => { const p = S.parseKey(k); return !!p && WRITABLE.has(p.kind); };
function settle(sh, post, applied) {
  for (const [k, v] of post) {
    const hv = hashOf(v), a = applied.get(k), e = sh[k];
    if (a) sh[k] = [hv, a.t, a.dev, 0];
    else if (!e) sh[k] = [hv, 0, '', 0];
    else if (e[0] !== hv) sh[k] = [hv, e[1], e[2], e[3]];
  }
  for (const k of Object.keys(sh)) if (!post.has(k) && (applied.has(k) || sh[k][0] !== null)) delete sh[k];
}
/** Local edits to someone else's profile → pending shadow entries (task/, habit/, log/ only). */
function diffExt(pid, meta, data, sh, dev) {
  let n = 0;
  const flat = S.flatten(pid, meta, data);
  for (const [k, v] of flat) {
    if (!writableKey(k)) continue;
    const hv = hashOf(v), e = sh[k];
    if (!e || e[0] !== hv) { sh[k] = [hv, I.nextT(e), dev, 1]; n++; }
  }
  for (const k of Object.keys(sh)) if (writableKey(k) && !flat.has(k) && sh[k][0] !== null) { sh[k] = [null, I.nextT(sh[k]), dev, 1]; n++; }
  return n;
}
const openNow = (aid, pid) => { const x = externalInfo(); return !!x && x.aid === aid && x.pid === pid; };
async function syncAccountSpace(aid, keys, ctx, view) {
  const ss = spaceState(aid);
  if (ss.paused) return;
  const full = !ss.pulled || ss.full || !(ss.cursor > 0);
  let since = full ? 0 : ss.cursor, cur = 0, noKeys = 0;
  const held = await heldEpochs(aid, keys);
  const incoming = new Map();
  for (let page = 0; page < 10000; page++) {
    const r = await call('GET', `/api/sync/pull?space=${aid}&since=${since}&limit=1000&epochs=1`);
    alive(ctx);
    cur = Number.isSafeInteger(r.epoch) ? r.epoch : 0;
    if (!noteSeen(aid, cur)) throw new HhError('The server sent older keys than this device has seen.', 'EPOCH_ROLLBACK');
    for (const row of Array.isArray(r.records) ? r.records : []) {
      if (!row || row.private === true || typeof row.rid !== 'string' || typeof row.blob !== 'string') continue;
      const e = Number.isSafeInteger(row.epoch) ? row.epoch : 0;
      const ek = held[e];
      if (!ek) { noKeys++; continue; }
      const rec = await C.decryptRecord(ek.encKey, row.rid, row.blob);
      if (!rec || typeof rec.k !== 'string' || rec.t !== row.t || rec.dev !== row.dev || (await C.ridOf(ek.macKey, rec.k)) !== row.rid) continue;
      const writer = typeof row.writer === 'string' && row.writer ? row.writer : null;
      if (writer && !I.ownerWritable(rec.k)) continue; // another account's write the person never takes (QA M2)
      if (rec.k.startsWith('acct/') || rec.k.startsWith('fam/')) continue; // account-only (and stage 3) records: not shown here
      if (Number.isInteger(rec.sv) && rec.sv > SCHEMA_VERSION) { patchSpace(aid, { paused: { sv: rec.sv }, error: 'Update the app to see this person’s profiles' }); return; }
      let p = S.parseKey(rec.k);
      if (!p || p.kind === 'bible') continue;
      const val = S.validateValue(p, rec.v === undefined ? null : rec.v, rec.sv);
      if (!val.ok) continue;
      const prev = incoming.get(rec.k);
      if (!prev || I.newer(rec.t, rec.dev, prev.t, prev.dev)) incoming.set(rec.k, { p, v: val.v, t: rec.t, dev: rec.dev, sv: rec.sv });
    }
    if (!Number.isSafeInteger(r.seq) || r.seq < since) break;
    since = r.seq;
    if (!r.more) break;
  }
  const complete = !(full && noKeys); // a full pull that passed over rows builds and deletes nothing (QA M3)
  const byPid = new Map();
  for (const [k, r] of incoming) { if (!byPid.has(r.p.pid)) byPid.set(r.p.pid, []); byPid.get(r.p.pid).push({ ...r, k }); }
  const local = new Map((await profilesOf(aid)).map((x) => [x.pid, x]));
  for (const [pid, x] of local) { const l = latest.get(`${aid}/${pid}`); if (l) x.state = l; } // a save still on its way
  const shadows = new Map();
  for (const pid of new Set([...local.keys(), ...byPid.keys()])) shadows.set(pid, await loadSh(aid, pid));
  alive(ctx);
  const dev = ctx.dev;
  const writes = [], drops = [];
  let needFull = false;
  // ---- synchronous: diff edits (the open profile's in-memory state is the newest), then apply what's newer ----
  for (const pid of new Set([...local.keys(), ...byPid.keys()])) {
    const recs = byPid.get(pid) || [];
    const sh = shadows.get(pid);
    const loc = local.get(pid);
    const meta = recs.find((r) => r.p.kind === 'meta');
    if (loc) {
      const data = openNow(aid, pid) ? JSON.parse(JSON.stringify(getState())) : loc.state;
      diffExt(pid, loc.meta, data, sh, dev);
      if (meta && meta.v === null && (!sh[meta.k] || I.newer(meta.t, meta.dev, sh[meta.k][1], sh[meta.k][2]))) {
        // Deleted in the person's account: gone here too (pending edits to it can't go anywhere).
        drops.push(pid);
        continue;
      }
      const win = recs.filter((r) => { const e = sh[r.k]; return !e || I.newer(r.t, r.dev, e[1], e[2]); });
      let next = data;
      const applied = new Map();
      const dataWin = win.filter((r) => r.p.kind !== 'meta');
      if (dataWin.length) { next = I.applyRecords(data, dataWin); dataWin.forEach((r) => applied.set(r.k, r)); }
      const metaWin = win.find((r) => r.p.kind === 'meta' && r.v);
      const m2 = metaWin ? { name: metaWin.v.name, avatar: metaWin.v.avatar } : loc.meta;
      if (metaWin) applied.set(metaWin.k, metaWin);
      settle(sh, S.flatten(pid, m2, next), applied);
      writes.push({ pid, meta: m2, state: next, changed: dataWin.length > 0 || !!metaWin });
    } else {
      if (!meta || meta.v === null || !complete || !full) { if (meta && meta.v && !full) needFull = true; continue; }
      const next = I.applyRecords(I.emptyBase(), recs.filter((r) => r.p.kind !== 'meta'));
      const m2 = { name: meta.v.name, avatar: meta.v.avatar };
      const applied = new Map(recs.map((r) => [r.k, r]));
      const sh2 = {};
      settle(sh2, S.flatten(pid, m2, next), applied);
      shadows.set(pid, sh2);
      writes.push({ pid, meta: m2, state: next, changed: true, added: true });
    }
  }
  for (const w of writes) if (w.changed && openNow(aid, w.pid)) replaceExternal(aid, w.pid, w.state);
  // Queued now (same tick), so an edit made after this point is saved after it (saves run in order).
  const person = personName(view, aid);
  for (const w of writes) if (w.changed || w.added || local.get(w.pid)?.person !== person) latest.set(`${aid}/${w.pid}`, w.state);
  for (const pid of drops) latest.delete(`${aid}/${pid}`);
  await chainWrite(async () => {
    for (const w of writes) {
      if (w.changed || w.added || local.get(w.pid)?.person !== person) {
        await putP({ aid, pid: w.pid, meta: w.meta, state: w.state, person });
        if (latest.get(`${aid}/${w.pid}`) === w.state) latest.delete(`${aid}/${w.pid}`);
      }
      await saveSh(aid, w.pid, shadows.get(w.pid));
    }
    for (const pid of drops) { await delP(aid, pid); await dropSh(aid, pid); }
  }, true);
  for (const pid of drops) if (openNow(aid, pid)) closeExternal();
  alive(ctx);
  patchSpace(aid, complete ? { cursor: since, full: needFull, pulled: true, error: null } : { full: true, error: null });
  // ---- push this device's edits (task/, habit/, log/ only) under the keyring's current epoch ----
  const ek = held[cur];
  if (!ek) return;
  const items = [];
  for (const w of writes) {
    const flat = S.flatten(w.pid, w.meta, w.state);
    const sh = shadows.get(w.pid);
    for (const [k, e] of Object.entries(sh)) {
      if (e[3] !== 1 || !writableKey(k)) continue;
      const v = e[0] === null ? null : flat.get(k);
      if (e[0] !== null && (v === undefined || hashOf(v) !== e[0])) continue;
      items.push({ pid: w.pid, k, v, t: e[1], dev: e[2] });
    }
  }
  for (let i = 0; i < items.length; i += PUSH_MAX) {
    const part = items.slice(i, i + PUSH_MAX);
    const records = [];
    const sent = [];
    for (const it of part) {
      const rid = await C.ridOf(ek.macKey, it.k);
      const blob = await C.encryptRecord(ek.encKey, rid, { k: it.k, v: it.v, t: it.t, dev: it.dev, sv: SCHEMA_VERSION });
      if (blob.length > BLOB_MAX) continue;
      records.push({ rid, t: it.t, dev: it.dev, blob });
      sent.push(it);
    }
    if (!records.length) continue;
    await call('POST', `/api/sync/push?space=${aid}`, { epoch: cur, records });
    alive(ctx);
    const touched = new Set();
    for (const it of sent) {
      const sh = shadows.get(it.pid);
      const e = sh?.[it.k];
      if (e && e[1] === it.t && e[2] === it.dev) { if (e[0] === null) delete sh[it.k]; else e[3] = 0; touched.add(it.pid); }
    }
    for (const pid of touched) await saveSh(aid, pid, shadows.get(pid));
  }
  patchSpace(aid, { lastOk: Date.now() });
}
const personName = (view, aid) => view?.members?.find((m) => m.accountId === aid)?.username || '';

/** Edits to other people's profiles not uploaded yet (sign-out warns about them). */
export async function pendingExternal() {
  const out = new Map(); // username → count
  for (const p of await allProfiles()) {
    const sh = await loadSh(p.aid, p.pid).catch(() => ({}));
    const data = openNow(p.aid, p.pid) ? getState() : (latest.get(`${p.aid}/${p.pid}`) || p.state);
    const copy = JSON.parse(JSON.stringify(sh));
    diffExt(p.pid, p.meta, data, copy, 'x');
    const n = Object.entries(copy).filter(([k, e]) => e[3] === 1 && writableKey(k)).length;
    if (n) out.set(p.person || 'someone', (out.get(p.person || 'someone') || 0) + n);
  }
  return out;
}

// ---------- the cycle (called by js/sync.js under the sync lock, after this account's own sync) ----------
let lastAccepted = new Set();
async function cycle(ctx) {
  if (!(await S.householdApi())) return;
  const keys = ctx.keys;
  if (!keys?.priv || !keys?.pub) return;
  const view = await fetchView();
  alive(ctx);
  const s = st();
  if (!view) {
    if (s.hh?.id) await leftHousehold(true);
    else if (s.hhPending && Date.now() - s.hhPending.at > 8 * 86400000) patch({ hhPending: null });
    await refreshExtList();
    return;
  }
  if (!s.hh || s.hh.id !== view.id || s.hh.role !== view.role || JSON.stringify(s.hh.spaces || {}) !== JSON.stringify(view.spaces)) {
    const wasOwner = s.hh?.id === view.id && s.hh.role === 'owner';
    patch((x) => ({ hh: { ...(x.hh || {}), id: view.id, role: view.role, spaces: view.spaces, inviter: x.hh?.inviter || x.hhPending?.inviter || null }, hhPending: null, hhGone: null }));
    if (wasOwner && view.role === 'member') await dropOwnerData(keys);
  }
  await takeGrants(keys);
  alive(ctx);
  const owner = view.role === 'owner';
  const hkId = `hk:${view.id}`, okId = `ok:${view.id}`;
  const errs = [];
  const guard = async (what, fn) => { try { await fn(); } catch (e) { if (I.isAborted(e)) throw e; console.warn(`Household ${what}:`, e?.message || e); errs.push(e); } };
  let ownersOk = false;
  if (owner) await guard('owners space', async () => { await syncRecSpace(view.spaces.owners, okId, keys, ctx, { write: true }); ownersOk = !spaceState(view.spaces.owners).full; });
  let itemsOk = false;
  await guard('items space', async () => { await syncRecSpace(view.spaces.items, hkId, keys, ctx, { write: owner }); itemsOk = !spaceState(view.spaces.items).full; });
  if (owner && ownersOk && itemsOk) await guard('roster', () => tidyRoster(view, keys));
  await guard('rotations', () => dueRotations(view, keys));
  await guard('grant repair', () => repairGrants(view, keys));
  if (owner) {
    for (const m of view.members) {
      if (m.accountId === keys.accountId) continue;
      await guard('space', async () => {
        try { await syncAccountSpace(m.accountId, keys, ctx, view); } catch (e) { patchSpace(m.accountId, { error: e?.message || 'Couldn’t sync' }); throw e; }
      });
    }
    await guard('compaction', () => compactHouseholdSpaces(view, keys, ctx));
  }
  // People who left: their profiles are no longer kept here.
  const here = new Set(view.members.map((m) => m.accountId));
  for (const p of await allProfiles()) {
    if (owner && here.has(p.aid)) continue;
    if (openNow(p.aid, p.pid)) closeExternal();
    await delP(p.aid, p.pid); await dropSh(p.aid, p.pid);
  }
  await refreshExtList();
  // An acceptance waiting for this owner: say so once.
  const mine = await myAcceptedInvites(view, keys);
  for (const inv of mine) if (!lastAccepted.has(inv.id)) { lastAccepted.add(inv.id); confirmHook?.(inv); }
  emit();
}

/** Accepted invites this device's account made (it alone confirms them: SYNC.md › Stage 2 as built). */
async function myAcceptedInvites(view, keys) {
  if (view?.role !== 'owner') return [];
  const sp = await getSpace(view.spaces.owners).catch(() => ({ recs: {}, out: {} }));
  const out = [];
  for (const inv of view.invites || []) {
    if (inv.state !== 'accepted') continue;
    const rec = (sp.out[`inv/${inv.id}`] || sp.recs[`inv/${inv.id}`])?.[0];
    if (rec && rec.by === keys.accountId) out.push({ ...inv, local: rec });
  }
  return out;
}
let confirmHook = null;
/** The UI's "<username> accepted your invite" prompt (called once per acceptance and page). */
export function onAcceptance(fn) { confirmHook = fn; }

/** Owners keep the roster in step with who the server says is in the household: departed people are removed (never added). */
async function tidyRoster(view, keys) {
  const ro = await rosterOf(view.spaces.owners);
  if (!ro) return;
  const here = new Set(view.members.map((m) => m.accountId));
  const gone = Object.keys(ro).filter((aid) => !here.has(aid));
  if (!gone.length) {
    // The members' copy follows the owners' one.
    const ri = await rosterOf(view.spaces.items);
    if (ri && JSON.stringify(sortObj(ri)) === JSON.stringify(sortObj(ro))) return;
  }
  void keys;
  if (!gone.length) {
    // Only the members' copy is behind: write it alone (the owners' roster is never rewritten from here).
    await writeRec(view.spaces.items, 'roster', ro);
    await flushSpace(view.spaces.items, `hk:${view.id}`);
    return;
  }
  for (const aid of gone) delete ro[aid];
  await writeRoster(view, ro);
}
const sortObj = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
async function writeRoster(view, roster) {
  await writeRec(view.spaces.owners, 'roster', roster);
  await writeRec(view.spaces.items, 'roster', roster);
  await flushSpace(view.spaces.owners, `ok:${view.id}`);
  await flushSpace(view.spaces.items, `hk:${view.id}`);
}

// ---------- rotations ----------
/** Grants of a new epoch secret to exactly `entitled` (each verified), or throws "Couldn't verify". */
async function grantsFor(keys, trust, kr, e, es, entitled, { withKeyring = false } = {}) {
  const out = [];
  for (const aid of entitled) {
    const pub = granteePub(trust, aid, kr);
    if (!pub) throw new HhError(`Couldn’t verify ${aid === keys.accountId ? 'your own key' : 'someone in the household'}. Nothing was changed.`, 'UNVERIFIED');
    const g = await wrapTo(keys, aid, pub, kr, e, es);
    out.push(withKeyring ? g : { grantee: g.grantee, wrapped: g.wrapped });
  }
  return out;
}
const ownersOf = (members) => members.filter((m) => m.role === 'owner').map((m) => m.accountId);
function entitledAfter(kr, members) {
  if (kr.startsWith('hk:')) return members.map((m) => m.accountId);
  if (kr.startsWith('ok:')) return ownersOf(members);
  return members.some((m) => m.accountId === kr) ? [...new Set([kr, ...ownersOf(members)])] : [kr];
}
async function rotation(keys, trust, kr, fromEpoch, members) {
  const es = C.newEpochSecret();
  const grants = await grantsFor(keys, trust, kr, fromEpoch + 1, es, entitledAfter(kr, members));
  return { rot: { keyring: kr, fromEpoch, grants }, es };
}
async function storeRotated(list) {
  const keys = await I.getKeys();
  for (const { rot, es } of list) {
    if (rot.keyring === keys?.accountId) await S.storeKeyringEpoch(rot.keyring, rot.fromEpoch + 1, es);
    else await C.storeEpoch(rot.keyring, rot.fromEpoch + 1, es);
    noteSeen(rot.keyring, rot.fromEpoch + 1);
    es.fill(0);
  }
}
/** This account's keyring is due (called by the own sync before it pushes): grants to itself (+ the owners). → the new epoch. */
async function rotateOwn(fromEpoch) {
  const keys = await myKeys();
  const dk = await I.keyOnHand().catch(() => null);
  if (!dk) return null; // waits for an unlock
  const view = await fetchView();
  const members = view ? view.members : [];
  const trust = await trustMap();
  const r = await rotation(keys, trust, keys.accountId, fromEpoch, members);
  try {
    await call('POST', '/api/household/rotate', { keyring: keys.accountId, fromEpoch, grants: r.rot.grants, keyAuth: await C.keyAuth(dk) });
  } catch (e) {
    if (e.code === 'EPOCH' || e.code === 'ROTATE_NOT_DUE') { await takeGrants(keys).catch(() => {}); return null; }
    throw e;
  }
  await storeRotated([r]);
  return fromEpoch + 1;
}
/** hk / ok due (an owner left or was demoted…): rotated by the first owner device that meets it. */
async function dueRotations(view, keys) {
  if (view.role !== 'owner') return;
  const due = (view.keyrings || []).filter((k) => k.rotateDue && (k.id === `hk:${view.id}` || k.id === `ok:${view.id}`));
  if (!due.length) return;
  const dk = await I.keyOnHand().catch(() => null);
  if (!dk) return;
  const trust = await trustMap();
  for (const k of due) {
    const r = await rotation(keys, trust, k.id, k.epoch, view.members);
    try { await call('POST', '/api/household/rotate', { keyring: k.id, fromEpoch: k.epoch, grants: r.rot.grants, keyAuth: await C.keyAuth(dk) }); } catch (e) { if (e.code === 'EPOCH') continue; throw e; }
    await storeRotated([r]);
  }
}
/** Fill grants others are missing (`missing` of GET /api/household) for people this device can verify. */
async function repairGrants(view, keys) {
  const miss = (view.missing || []).filter((m) => m && typeof m.keyring === 'string' && Number.isSafeInteger(m.epoch) && typeof m.grantee === 'string');
  if (!miss.length) return;
  const dk = await I.keyOnHand().catch(() => null);
  if (!dk) return;
  const trust = await trustMap();
  const out = [];
  const secrets = new Map();
  for (const m of miss) {
    if (m.grantee === keys.accountId) continue;
    // Members only hand on their own keyring; owners anything they hold.
    if (view.role !== 'owner' && m.keyring !== keys.accountId) continue;
    const pub = granteePub(trust, m.grantee, m.keyring);
    if (!pub) continue; // not verified: never wrapped (shown as "Couldn't verify")
    const sk = `${m.keyring}|${m.epoch}`;
    if (!secrets.has(sk)) secrets.set(sk, await secretOf(m.keyring, m.epoch, dk, keys, trust));
    const es = secrets.get(sk);
    if (!es) continue;
    out.push(await wrapTo(keys, m.grantee, pub, m.keyring, m.epoch, es));
    if (out.length >= 200) break;
  }
  for (const es of secrets.values()) es?.fill?.(0);
  if (out.length) await call('POST', '/api/household/grants', { grants: out, keyAuth: await C.keyAuth(dk) });
}

// ---------- compaction of the household spaces (owners) ----------
async function compactHouseholdSpaces(view, keys, ctx) {
  for (const k of view.keyrings || []) {
    if (!(k.oldRows > 0) || !(k.id.startsWith('hk:') || k.id.startsWith('ok:'))) continue;
    const held = await heldEpochs(k.id, keys);
    const ek = held[k.epoch];
    if (!ek) continue;
    for (const sid of k.id.startsWith('hk:') ? [view.spaces.items, view.spaces.done] : [view.spaces.owners]) {
      if (!sid) continue;
      let since = 0;
      const out = [];
      for (let page = 0; page < 1000; page++) {
        const r = await call('GET', `/api/sync/pull?space=${sid}&since=${since}&limit=1000&epochs=1`);
        alive(ctx);
        for (const row of Array.isArray(r.records) ? r.records : []) {
          if (!row || !(row.epoch < k.epoch)) continue;
          const ok = held[row.epoch];
          if (!ok) continue;
          const rec = await C.decryptRecord(ok.encKey, row.rid, row.blob);
          if (!rec || typeof rec.k !== 'string' || rec.t !== row.t || rec.dev !== row.dev || (await C.ridOf(ok.macKey, rec.k)) !== row.rid) continue;
          const rid = await C.ridOf(ek.macKey, rec.k);
          out.push({ rid, t: rec.t, dev: rec.dev, blob: await C.encryptRecord(ek.encKey, rid, rec), replaces: row.rid });
        }
        if (!Number.isSafeInteger(r.seq) || r.seq < since) break;
        since = r.seq;
        if (!r.more) break;
      }
      let batch = [];
      const flush = async () => { if (batch.length) { await call('POST', `/api/sync/push?space=${sid}`, { epoch: k.epoch, records: batch }); alive(ctx); } batch = []; };
      for (const x of out) { if (batch.length >= 200 || batch.some((b) => b.rid === x.rid)) await flush(); batch.push(x); }
      await flush();
    }
  }
}

// ---------- leaving: what a removed person's device does (SYNC.md › What a removed person's devices do) ----------
async function dropOwnerData(keys) {
  // Demoted to member: the owner key, other people's keyrings and profiles go.
  for (const p of await allProfiles()) { if (openNow(p.aid, p.pid)) closeExternal(); await delP(p.aid, p.pid); await dropSh(p.aid, p.pid); }
  const ks = await C.idb('keys', 'readonly', (s) => s.getAllKeys()).catch(() => []);
  for (const k of ks) if (typeof k === 'string' && k.startsWith('kr:') && k !== 'kr:' + keys.accountId && !k.startsWith('kr:hk:')) await C.idb('keys', 'readwrite', (s) => s.delete(k)).catch(() => {});
  extList = [];
}
async function leftHousehold(notice) {
  const keys = await I.getKeys();
  if (isExternal()) closeExternal();
  await clearLocal(keys?.accountId);
  patch({ hh: { maxSeen: { ...(keys?.accountId && st().hh?.maxSeen?.[keys.accountId] ? { [keys.accountId]: st().hh.maxSeen[keys.accountId] } : {}) } }, spaces: {}, hhPending: null, ...(notice ? { hhGone: 1 } : {}) });
  viewMem = { household: null, at: Date.now() };
  extList = [];
  emit();
}
/** Everything of other people on this device (the account's own keyring is kept: its own records need it). */
async function clearLocal(ownAid) {
  latest.clear();
  await saveChain;
  try { await hx('profiles', 'readwrite', (s) => s.clear()); await hx('spaces', 'readwrite', (s) => s.clear()); await hx('people', 'readwrite', (s) => s.clear()); } catch { /* below */ }
  await C.idb('shadow', 'readwrite', (s) => s.delete(IDBKeyRange.bound('s:', 's:\uffff'))).catch(() => {});
  const ks = await C.idb('keys', 'readonly', (s) => s.getAllKeys()).catch(() => []);
  for (const k of ks) if (typeof k === 'string' && k.startsWith('kr:') && k !== 'kr:' + ownAid) await C.idb('keys', 'readwrite', (s) => s.delete(k)).catch(() => {});
}
/** Sign-out / account switch / 410: all of it, the database too. */
async function clearAll() {
  if (isExternal()) closeExternal();
  latest.clear();
  await saveChain;
  try { await hx('profiles', 'readwrite', (s) => s.clear()); await hx('spaces', 'readwrite', (s) => s.clear()); await hx('people', 'readwrite', (s) => s.clear()); } catch { /* ignore */ }
  viewMem = null; extList = []; grantsMem = null; lastAccepted = new Set(); latest.clear();
  emit();
}
export const goneNotice = () => !!st().hhGone;
export function dismissGone() { patch({ hhGone: null }); emit(); }

// ---------- flows (Settings › Household) ----------
/** Start a household: its keys (self-grants), the roster with this account as owner, and its name. */
export async function createHousehold(name, opts = {}) {
  const why = await notReady();
  if (why) throw new HhError(why);
  const keys = await myKeys();
  const dk = await dataKey(opts);
  const nm = String(name || '').trim().slice(0, 40);
  if (!nm) throw new HhError('Give your household a name.');
  let hid, esH, esO, res;
  for (let i = 0; i < 3; i++) {
    hid = b64id(); esH = C.newEpochSecret(); esO = C.newEpochSecret();
    const grants = [await wrapTo(keys, keys.accountId, keys.pub, `hk:${hid}`, 0, esH), await wrapTo(keys, keys.accountId, keys.pub, `ok:${hid}`, 0, esO)];
    try { res = await call('POST', '/api/household', { id: hid, grants, keyAuth: await C.keyAuth(dk) }); break; } catch (e) { if (e.code !== 'ID_TAKEN' || i === 2) throw e; }
  }
  await C.storeEpoch(`hk:${hid}`, 0, esH); await C.storeEpoch(`ok:${hid}`, 0, esO);
  esH.fill(0); esO.fill(0);
  const view = res.household;
  viewMem = { household: view, at: Date.now() };
  patch((x) => ({ hh: { ...(x.hh || {}), id: hid, role: 'owner', spaces: view.spaces }, hhPending: null, hhGone: null }));
  const roster = { [keys.accountId]: { pub: keys.pub, role: 'owner', addedBy: keys.accountId, addedAt: Date.now() } };
  await writeRec(view.spaces.items, 'meta', { name: nm });
  await writeRoster(view, roster);
  emit();
  S.syncNow().catch(() => {});
  return view;
}
export async function householdName() {
  const id = st().hh?.spaces?.items;
  if (!id) return '';
  const sp = await getSpace(id).catch(() => null);
  const v = (sp?.out?.meta || sp?.recs?.meta)?.[0];
  return v && typeof v.name === 'string' ? v.name.slice(0, 40) : '';
}
export async function renameHousehold(name) {
  const view = await currentOwnerView();
  const nm = String(name || '').trim().slice(0, 40);
  if (!nm) throw new HhError('Give your household a name.');
  await writeRec(view.spaces.items, 'meta', { name: nm });
  await flushSpace(view.spaces.items, `hk:${view.id}`);
  emit();
}
async function currentOwnerView() {
  const view = await fetchView();
  if (!view) throw new HhError('You’re not in a household.');
  if (view.role !== 'owner') throw new HhError('Only owners can do that.');
  return view;
}
/** The app's own address for links (without a fragment). */
const appBase = () => `${location.origin}${location.pathname.replace(/[^/]*$/, '')}`;
/** Make an invite → { id, link, expiresAt }. The link carries the secret and this owner's key fingerprint (never sent anywhere). */
export async function makeInvite({ name, role = 'member' }, opts = {}) {
  const why = await notReady();
  if (why) throw new HhError(why);
  const keys = await myKeys();
  const view = await currentOwnerView();
  const dk = await dataKey(opts);
  const nm = String(name || '').trim().slice(0, 40);
  if (role !== 'owner' && role !== 'member') throw new HhError('Choose member or owner.');
  const secret = C.b64u(C.randomBytes(32));
  const token = await C.inviteToken(secret);
  const r = await call('POST', '/api/household/invites', { role, name: nm, tokenHash: await C.inviteTokenHash(token), keyAuth: await C.keyAuth(dk) });
  // Every owner device can see the invite; this one (its account) confirms the acceptance.
  await writeRec(view.spaces.owners, `inv/${r.id}`, { secret, role, name: nm, by: keys.accountId });
  await flushSpace(view.spaces.owners, `ok:${view.id}`).catch(() => {}); // kept here too: pushed by the next cycle
  const link = appBase() + '#' + C.inviteFragment(r.id, secret, await C.fpr(keys.pub), role);
  emit();
  return { id: r.id, link, expiresAt: r.expiresAt };
}
/** The link of an open invite this account made (from the owners space), or null. */
export async function inviteLinkOf(id) {
  const keys = await I.getKeys();
  const sp = await getSpace(st().hh?.spaces?.owners || '-').catch(() => null);
  const v = (sp?.out?.[`inv/${id}`] || sp?.recs?.[`inv/${id}`])?.[0];
  if (!v || !keys?.pub || v.by !== keys.accountId) return null;
  return appBase() + '#' + C.inviteFragment(id, v.secret, await C.fpr(keys.pub), v.role);
}
export async function revokeInvite(id) {
  await call('DELETE', `/api/household/invites/${id}`);
  await fetchView().catch(() => {});
  emit();
}

// ---------- the invitee's side ----------
const LINK_KEY = 'dailyTracker:hhLink'; // sessionStorage: a household link opened in this tab, until joined or declined
/** Read "#hh=…" from the address and remove it. Returns the parsed link or null. */
export function captureLink() {
  const m = /^#hh=/.test(location.hash || '') ? C.parseInviteFragment(location.hash) : null;
  if (/^#hh=/.test(location.hash || '')) {
    try { history.replaceState(null, '', location.pathname + location.search); } catch { /* ignore */ }
    try { if (m) sessionStorage.setItem(LINK_KEY, JSON.stringify(m)); } catch { /* ignore */ }
  }
  return m;
}
export function pendingLink() { try { return C.parseInviteFragment('hh=' + linkFrag(JSON.parse(sessionStorage.getItem(LINK_KEY) || 'null'))); } catch { return null; } }
const linkFrag = (l) => (l ? `${l.id}.${l.secret}.${l.fpr}.${l.role === 'owner' ? 'o' : 'm'}` : '');
/** A pasted link (or its "#hh=…" part) → the parsed link, or null. */
export function parseLink(text) { return C.parseInviteFragment(String(text || '').trim()); }
/** Keep a link for this tab (until joined or declined). */
export function keepLink(link) { try { sessionStorage.setItem(LINK_KEY, JSON.stringify(link)); } catch { /* ignore */ } }
export function forgetLink() { try { sessionStorage.removeItem(LINK_KEY); } catch { /* ignore */ } }
async function tokenOf(link) { return C.inviteToken(link.secret); }
/** Look at an invite: { role, name, inviter: { accountId, username, pub } } once the inviter's key matches the link. */
export async function peekLink(link) {
  const token = await tokenOf(link);
  const base = st().serverUrl || S.serverUrl();
  let res, data = null;
  try {
    res = await fetch(base + `/api/household/invites/${link.id}/peek`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }), mode: 'cors', credentials: 'omit' });
    data = await res.json().catch(() => null);
  } catch { throw new HhError(navigator.onLine === false ? 'You’re offline.' : 'Can’t reach the server.'); }
  if (!res.ok) throw new HhError(plain({ status: res.status, code: data?.code, message: data?.error }), data?.code || null);
  const inv = data?.inviter;
  if (!inv || typeof inv.pub !== 'string' || typeof inv.accountId !== 'string' || (await C.fpr(inv.pub)) !== link.fpr || data.role !== link.role) {
    throw new HhError('This invite link can’t be verified. Ask for a new one.', 'UNVERIFIED');
  }
  return { role: data.role, name: typeof data.name === 'string' ? data.name : '', inviter: { accountId: inv.accountId, username: String(inv.username || ''), pub: inv.pub }, expiresAt: data.expiresAt };
}
/** The X-Household-Invite header for a sign-up through this link. */
export async function signupHeader(link) { return `${link.id}.${await tokenOf(link)}`; }
/** Join: this account's keyring (every epoch in use) to the inviter only; then wait for the inviter to confirm. */
export async function joinLink(link, opts = {}) {
  const why = await notReady();
  if (why) throw new HhError(why);
  const keys = await myKeys();
  const info = await peekLink(link);
  if (info.inviter.accountId === keys.accountId) throw new HhError('That’s your own invite.');
  const dk = await dataKey(opts);
  const token = await tokenOf(link);
  const mac = await C.inviteMac(link.secret, link.id, keys.accountId, keys.pub, link.role);
  const trust = new Map([[info.inviter.accountId, { pub: info.inviter.pub, role: 'owner' }], [keys.accountId, { pub: keys.pub, role: 'member', self: true }]]);
  grantsMem = null;
  const cur = st().acctEpoch || 0;
  const grantsOf = async (epochs, strict) => {
    const out = [];
    for (const e of epochs) {
      const es = await secretOf(keys.accountId, e, dk, keys, trust);
      if (!es) { if (strict) throw new HhError('This device is missing some of your keys. Sync and try again.'); continue; }
      out.push(await wrapTo(keys, info.inviter.accountId, info.inviter.pub, keys.accountId, e, es));
      es.fill(0);
    }
    return out;
  };
  const body = async (epochs, strict = false) => ({ token, mac, grants: await grantsOf(epochs, strict), keyAuth: await C.keyAuth(dk) });
  try { await call('POST', `/api/household/invites/${link.id}/accept`, await body(Array.from({ length: cur + 1 }, (_, i) => i))); } catch (e) {
    const want = e?.data?.epochs;
    if (e.code !== 'GRANTS_INCOMPLETE' || !Array.isArray(want) || !want.every((x) => Number.isSafeInteger(x) && x >= 0)) throw e;
    await call('POST', `/api/household/invites/${link.id}/accept`, await body(want, true));
  }
  patch({ hhPending: { inviteId: link.id, inviter: { aid: info.inviter.accountId, username: info.inviter.username, pub: info.inviter.pub }, role: info.role, name: info.name, at: Date.now() } });
  forgetLink();
  emit();
  S.syncNow().catch(() => {});
  return info;
}
export async function declineLink(link) {
  const token = await tokenOf(link);
  if (S.isSignedIn()) await call('POST', `/api/household/invites/${link.id}/decline`, { token }).catch((e) => { if (e.code !== 'INVITE_INVALID') throw e; });
  forgetLink();
}

// ---------- the owner's confirm ----------
/** Check an acceptance (the MAC from the link secret, the role) → { ok, invite } ; a mismatch is rejected right away. */
export async function checkAcceptance(inv) {
  const keys = await myKeys();
  const view = viewMem?.household || await fetchView();
  const sp = await getSpace(view.spaces.owners);
  const rec = (sp.out[`inv/${inv.id}`] || sp.recs[`inv/${inv.id}`])?.[0];
  if (!rec || rec.by !== keys.accountId) return { ok: false, mine: false };
  const good = typeof inv.pub === 'string' && typeof inv.accountId === 'string' && inv.role === rec.role
    && inv.mac === await C.inviteMac(rec.secret, inv.id, inv.accountId, inv.pub, rec.role);
  if (!good) {
    await call('POST', `/api/household/invites/${inv.id}/reject`, {}).catch(() => {});
    await fetchView().catch(() => {});
    emit();
    return { ok: false, mine: true, rejected: true };
  }
  return { ok: true, mine: true, name: rec.name, role: rec.role };
}
/** Add the person: roster first, then their keys (hk; for an owner also ok and every account keyring this device holds). */
export async function confirmAcceptance(inv, opts = {}) {
  const chk = await checkAcceptance(inv);
  if (!chk.ok) throw new HhError(chk.rejected ? `Couldn’t verify ${inv.username || 'that account'}; send a new invite.` : 'Only the owner who made this invite can add the person.', 'UNVERIFIED');
  const keys = await myKeys();
  const dk = await dataKey(opts);
  const view = await currentOwnerView();
  const ro = (await rosterOf(view.spaces.owners)) || {};
  ro[inv.accountId] = { pub: inv.pub, role: chk.role, addedBy: keys.accountId, addedAt: Date.now() };
  await writeRoster(view, ro);
  const trust = await trustMap();
  grantsMem = null;
  const grants = [];
  const give = async (kr) => {
    const k = (view.keyrings || []).find((x) => x.id === kr);
    const held = await heldEpochs(kr, keys);
    for (const e of Object.keys(held).map(Number).filter((e) => !k || e <= k.epoch)) {
      const es = await secretOf(kr, e, dk, keys, trust);
      if (!es) continue;
      grants.push(await wrapTo(keys, inv.accountId, inv.pub, kr, e, es));
      es.fill(0);
    }
  };
  await give(`hk:${view.id}`);
  if (chk.role === 'owner') {
    await give(`ok:${view.id}`);
    for (const m of view.members) await give(m.accountId);
  }
  await call('POST', `/api/household/invites/${inv.id}/confirm`, { grants: grants.slice(0, 200), keyAuth: await C.keyAuth(dk) });
  await fetchView().catch(() => {});
  emit();
  S.syncNow().catch(() => {});
}
export async function rejectAcceptance(inv) {
  await call('POST', `/api/household/invites/${inv.id}/reject`, {});
  await fetchView().catch(() => {});
  emit();
}

// ---------- roles, remove, leave, delete ----------
export async function setRole(aid, role, opts = {}) {
  const why = await notReady();
  if (why) throw new HhError(why);
  const keys = await myKeys();
  const view = await currentOwnerView();
  const dk = await dataKey(opts);
  const t = view.members.find((m) => m.accountId === aid);
  if (!t) throw new HhError('That person isn’t in the household any more.');
  if (t.role === role) return;
  const ro = (await rosterOf(view.spaces.owners)) || {};
  const trust = await trustMap();
  if (!ro[aid] || ro[aid].pub !== t.pub) throw new HhError(`Couldn’t verify ${t.username}. Nothing was changed.`, 'UNVERIFIED');
  const after = view.members.map((m) => (m.accountId === aid ? { ...m, role } : m));
  grantsMem = null;
  let body;
  const rotated = [];
  if (role === 'owner') {
    const grants = [];
    for (const kr of [`ok:${view.id}`, ...view.members.map((m) => m.accountId).filter((x) => x !== aid)]) {
      const held = await heldEpochs(kr, keys);
      for (const e of Object.keys(held).map(Number)) {
        const es = await secretOf(kr, e, dk, keys, trust);
        if (!es) continue;
        grants.push(await wrapTo(keys, aid, ro[aid].pub, kr, e, es));
        es.fill(0);
      }
    }
    body = { role, grants: grants.slice(0, 200) };
  } else if (aid === keys.accountId) {
    body = { role, rotations: [] }; // demoting yourself: the other owners' devices make the new keys
  } else {
    const trust2 = new Map(trust);
    trust2.set(aid, { ...trust2.get(aid), role: 'member' });
    const rings = [`ok:${view.id}`, ...view.members.map((m) => m.accountId).filter((x) => x !== aid)];
    for (const kr of rings) {
      const k = view.keyrings.find((x) => x.id === kr);
      if (!k) throw new HhError('This device doesn’t hold every key yet. Try again in a moment.');
      rotated.push(await rotation(keys, trust2, kr, k.epoch, after));
    }
    body = { role, rotations: rotated.map((r) => r.rot) };
  }
  // The roster changes first (it is what devices trust), then the server.
  const prev = JSON.parse(JSON.stringify(ro));
  ro[aid] = { ...ro[aid], role };
  await writeRoster(view, ro);
  try { await call('POST', `/api/household/members/${aid}/role`, { ...body, keyAuth: await C.keyAuth(dk) }); } catch (e) {
    await writeRoster(view, prev).catch(() => {});
    for (const r of rotated) r.es.fill(0);
    throw e;
  }
  await storeRotated(rotated);
  if (aid === keys.accountId) await dropOwnerData(keys);
  await fetchView().catch(() => {});
  emit();
  S.syncNow().catch(() => {});
}
export async function removePerson(aid, opts = {}) {
  const why = await notReady();
  if (why) throw new HhError(why);
  const keys = await myKeys();
  const view = await currentOwnerView();
  if (aid === keys.accountId) throw new HhError('Use Leave to leave the household.');
  const dk = await dataKey(opts);
  const t = view.members.find((m) => m.accountId === aid);
  if (!t) return;
  const after = view.members.filter((m) => m.accountId !== aid);
  const trust = await trustMap();
  const rings = t.role === 'member' ? [`hk:${view.id}`] : [`hk:${view.id}`, `ok:${view.id}`, ...after.map((m) => m.accountId)];
  const rotated = [];
  for (const kr of rings) {
    const k = view.keyrings.find((x) => x.id === kr);
    if (!k) throw new HhError('This device doesn’t hold every key yet. Try again in a moment.');
    rotated.push(await rotation(keys, trust, kr, k.epoch, after));
  }
  try { await call('DELETE', `/api/household/members/${aid}`, { rotations: rotated.map((r) => r.rot), keyAuth: await C.keyAuth(dk) }); } catch (e) { for (const r of rotated) r.es.fill(0); throw e; }
  await storeRotated(rotated);
  const ro = (await rosterOf(view.spaces.owners)) || {};
  delete ro[aid];
  await writeRoster({ ...view, members: after }, ro).catch(() => {});
  for (const p of await profilesOf(aid)) { if (openNow(aid, p.pid)) closeExternal(); await delP(aid, p.pid); }
  await dropShOf(aid);
  await refreshExtList();
  await fetchView().catch(() => {});
  emit();
  S.syncNow().catch(() => {});
}
export async function leaveHousehold(opts = {}) {
  const keys = await myKeys();
  const dk = await dataKey(opts);
  const view = await fetchView();
  if (!view) { await leftHousehold(false); return; }
  const after = view.members.filter((m) => m.accountId !== keys.accountId);
  const trust = await trustMap();
  const rotated = [];
  if (after.length) {
    const k = view.keyrings.find((x) => x.id === keys.accountId);
    rotated.push(await rotation(keys, trust, keys.accountId, k ? k.epoch : (st().acctEpoch || 0), after));
  }
  try { await call('POST', '/api/household/leave', { rotations: rotated.map((r) => r.rot), keyAuth: await C.keyAuth(dk) }); } catch (e) { for (const r of rotated) r.es.fill(0); throw e; }
  await storeRotated(rotated);
  await leftHousehold(false);
  S.syncNow().catch(() => {});
}
/** Delete the household (owner): the password (or a fresh session's keyAuth) proves it's you. */
export async function deleteHousehold({ password = null } = {}) {
  await currentOwnerView();
  let proof;
  if (password) proof = { authKey: await I.authKeyOf(password) };
  else if (S.freshSession()) { const dk = await I.keyOnHand().catch(() => null); if (!dk) throw NEED_KEY(); proof = { keyAuth: await C.keyAuth(dk) }; }
  else throw NEED_KEY();
  await call('DELETE', '/api/household', proof);
  await leftHousehold(false);
  S.syncNow().catch(() => {});
}

// ---------- other people's profiles in the profile menu ----------
async function refreshExtList() {
  const list = (await allProfiles()).map((p) => ({ aid: p.aid, pid: p.pid, name: p.meta?.name || 'Profile', avatar: p.meta?.avatar, person: p.person || '' }));
  list.sort((a, b) => (a.person === b.person ? String(a.name).localeCompare(String(b.name)) : String(a.person).localeCompare(String(b.person))));
  const changedList = JSON.stringify(list.map((x) => [x.aid, x.pid, x.name, x.person])) !== JSON.stringify(extList.map((x) => [x.aid, x.pid, x.name, x.person]));
  extList = list;
  if (changedList) emit();
}
export const externalProfiles = () => extList;
/** Open someone's profile (an owner's device): its day, habits and tasks, editable (tasks, habits, logs only). */
export async function openPerson(aid, pid) {
  const p = await getP(aid, pid);
  if (!p) throw new HhError('That profile isn’t on this device yet.');
  const data = latest.get(`${aid}/${pid}`) || p.state;
  openExternal({ aid, pid, name: p.meta?.name, avatar: p.meta?.avatar, person: p.person || '', data, onSave: (state) => saveExternal(aid, pid, state) });
}
// Writes of other people's profiles run one after another (an edit's save never lands before an older sync write), and
// `latest` holds a state whose write hasn't finished yet (sync and the sign-out check read it instead of IndexedDB).
let saveChain = Promise.resolve();
const latest = new Map();
function chainWrite(fn, rethrow = false) {
  const p = saveChain.then(fn);
  saveChain = p.catch((e) => console.warn('Household: couldn’t save', e?.message || e));
  return rethrow ? p : saveChain;
}
function saveExternal(aid, pid, state) {
  const copy = JSON.parse(JSON.stringify(state));
  const key = `${aid}/${pid}`;
  latest.set(key, copy);
  chainWrite(async () => {
    const p = await getP(aid, pid);
    if (p) { p.state = copy; await putP(p); }
    if (latest.get(key) === copy) latest.delete(key);
  });
  S.scheduleSync();
}

// ---------- the UI's view of it all ----------
/** { hh, view, name, roster, pending, accepted (mine), others' accepted } for Settings › Household. */
export async function snapshot() {
  const s = st();
  const keys = await I.getKeys();
  const view = await cachedView();
  const out = { inHousehold: !!s.hh?.id && !!view, role: view?.role || s.hh?.role || null, view, pending: s.hhPending || null, me: keys?.accountId || null, name: await householdName(), gone: !!s.hhGone, keyError: !!s.hhKeyError };
  if (view) {
    const ro = view.role === 'owner' ? await rosterOf(view.spaces.owners) : await rosterOf(view.spaces.items);
    out.roster = ro || {};
    out.verified = Object.fromEntries(view.members.map((m) => [m.accountId, !!ro?.[m.accountId] && ro[m.accountId].pub === m.pub && ro[m.accountId].role === m.role]));
    out.mine = keys ? await myAcceptedInvites(view, keys) : [];
    if (view.role === 'owner') {
      const sp = await getSpace(view.spaces.owners).catch(() => ({ recs: {}, out: {} }));
      out.inviteBy = Object.fromEntries((view.invites || []).map((i) => [i.id, (sp.out[`inv/${i.id}`] || sp.recs[`inv/${i.id}`])?.[0]?.by || null]));
    }
  }
  return out;
}
/** Refresh now (the Settings page asks when it opens). */
export async function refresh() {
  if (!(await available())) return null;
  const v = await fetchView().catch(() => null);
  emit();
  return v;
}

S.setHouseholdHooks({ cycle, rotateOwn, clearAll, pendingExternal });
