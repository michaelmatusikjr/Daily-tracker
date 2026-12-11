// The household sync cycle, invites, rotations, other accounts' spaces and compaction.
import { getExternal } from '../store.js';
import * as C from '../syncCrypto.js';
import * as S from '../sync.js';
import { COMPACT_OWNER_DELAY, HouseholdError, I, ID_RE, PUB_RE, PUSH_MAX, ROLES, changed, hall, hget, serial, set_lastError, set_needsUnlock, tx, wipeLocal } from './core.js';
import { clearTrust, granteeOk, heldSecrets, inHh, receiveGrants, rememberPubs, trustRec, trustedNow, wrapTo, writeTrust, zeroAll } from './trust.js';
import { dropRotations, entitled, fetchView, keepRotations, keyringInfo, makeRotation } from './records.js';
import { adoptOrphanItems, ensurePersonCard, rebuildFam, setFam } from './family.js';
import { closeProfile, openCtx } from './external.js';
import { spaceNote, syncSpace } from './spaceSync.js';
import { withHandle } from './status.js';

// ---------- the cycle (called by js/sync.js under the sync lock) ----------
export let checkedThisLoad = false;
export let apiOk = null;
function involved(c = {}) {
  const st = I().readState();
  return !!(st.hh?.id || inHh(trustRec()) || st.hhView || c.epoch > 0 || c.rotateDue || !checkedThisLoad);
}
/** Before the own push: new own-keyring epochs from grants, and its due rotation (only this account's own device makes it). */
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
async function rotateOwn(c) {
  const keys = c.keys, me = keys.accountId;
  // Always the current membership: out of the household, the new epoch is this account's only.
  const st0 = I().readState();
  const h = await fetchView();
  if (!h && st0.hh?.id) await notInHousehold(st0);
  const dk = await I().keyOnHand().catch(() => null);
  if (!dk) { set_needsUnlock(true); changed(); return null; }
  const trusted = await trustedNow(keys);
  const grantees = h ? entitled(me, h.members || []) : [me];
  let made;
  try { made = await makeRotation(keys, me, c.epoch, grantees, trusted); } catch (e) { set_lastError(e.message); return null; }
  try {
    const r = await I().authed('POST', '/api/household/rotate', { ...made.rot, keyAuth: await C.keyAuth(dk) });
    await keepRotations([made]);
    set_needsUnlock(false);
    return r.epoch;
  } catch (e) {
    dropRotations([made]);
    if (['EPOCH', 'ROTATE_NOT_DUE', 'GRANTS_INCOMPLETE', 'CHANGED'].includes(e?.code)) return null;
    throw e;
  }
}

export async function afterOwn(c) {
  apiOk = await S.householdApi();
  if (!c.keys?.priv || !involved({ epoch: c.epoch, rotateDue: c.own?.rotateDue }) || !apiOk) return;
  checkedThisLoad = true;
  try { await householdCycle(c); set_lastError(null); } catch (e) {
    if (I().aborted(e)) throw e;
    set_lastError(e instanceof HouseholdError ? e.message : S.plainError(e));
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
  // Keys, rosters, then keys again (trust grows once rosters are readable).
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
  else await dropAllAccounts(); // a member keeps no copies of anyone's profiles
  await adoptOrphanItems(c, h).catch((e) => console.warn('Household: family items', e?.message || e));
  await rebuildFam().catch((e) => console.warn('Household: family items', e?.message || e));
  await compactAll(c, h);
}
async function syncHouseholdSpaces(c, h) {
  const list = [{ id: h.spaces.items, kind: 'items', keyring: `hk:${h.id}` }];
  if (h.spaces.done) list.push({ id: h.spaces.done, kind: 'done', keyring: `hk:${h.id}` });
  if (h.role === 'owner' && h.spaces.owners) list.push({ id: h.spaces.owners, kind: 'owners', keyring: `ok:${h.id}` });
  list.push({ id: c.keys.accountId, kind: 'own', keyring: c.keys.accountId, aid: c.keys.accountId });
  for (const d of list) {
    try { const r = await syncSpace(c, d); if (d.kind !== 'own') oldRowsOf.set(d.id, { ...r, keyring: d.keyring, kind: d.kind }); } catch (e) {
      if (I().aborted(e)) throw e;
      if (e?.code === 'NOT_IN_HOUSEHOLD') throw e;
      spaceNote(d.id, { error: S.plainError(e) });
    }
  }
}
export const oldRowsOf = new Map();
async function notInHousehold(st0) {
  const tr = trustRec();
  const wasIn = !!st0.hh?.id;
  if (wasIn) await wipeLocal({ notice: true });
  if (tr && (tr.hid || (tr.pending && Date.now() - (tr.at || 0) > 8 * 86400000))) clearTrust();
  if (!wasIn && tr?.pending) I().patchState((x) => ({ hh: { ...(x.hh || {}), joining: tr.pending } }));
}
function updateTrustRecord(h, trusted, keys) {
  const tr = trustRec() || {};
  const want = {};
  // `trusted` comes from a readable roster only.
  if (!trusted.rosterRead) { if (tr.pending && !tr.hid) writeTrust({ ...tr, hid: h.id, pending: null }); return; }
  for (const [aid, e] of Object.entries(trusted)) if (e.src === 'roster' && aid !== keys.accountId && (h.members || []).some((m) => m.accountId === aid)) want[aid] = { pub: e.pub, role: e.role };
  const seen = { ...(tr.seen || {}) };
  let more = false;
  for (const [aid, e] of Object.entries(want)) if (seen[aid] !== e.pub) { seen[aid] = e.pub; more = true; }
  const same = tr.hid === h.id && JSON.stringify(Object.entries(tr.trusted || {}).sort()) === JSON.stringify(Object.entries(want).sort());
  if (same && !more && !tr.pending) return;
  writeTrust({ hid: h.id, trusted: want, seen, ...(Number.isSafeInteger(tr.outEpoch) ? { outEpoch: tr.outEpoch } : {}) });
}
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
/** A MAC mismatch is rejected at once. */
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
export async function macOk(rec, inv) {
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
  if (!dk) { set_needsUnlock(true); return; }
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
async function repairGrants(c, h, trusted) {
  const me = c.keys.accountId;
  let todo = (h.missing || []).filter((m) => (h.role === 'owner' || m.keyring === me) && m.grantee !== me && granteeOk(m.keyring, m.grantee, trusted));
  if (!todo.length) return;
  const dk = await I().keyOnHand().catch(() => null);
  if (!dk) { set_needsUnlock(true); return; }
  // Own-keyring grants only once the account is ready (register key off the shared keys).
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
  const all = await hall('spaces').catch(() => []);
  for (const [id, sp] of all) if (sp?.kind === 'acct' && !keep.has(sp.aid)) await dropAccount(sp.aid);
  for (const m of members) {
    const kr = await C.loadKeyring(m.accountId);
    if (!kr || !Object.keys(kr.epochs || {}).length) continue;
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
  await dropKeyrings((k) => k.startsWith('kr:ok:') || (/^kr:[A-Za-z0-9_-]{22}$/.test(k) && k !== 'kr:' + me));
}
export async function dropKeyrings(pick) {
  const all = await C.idb('keys', 'readonly', (s) => s.getAllKeys()).catch(() => []);
  const del = (all || []).filter((k) => typeof k === 'string' && k.startsWith('kr:') && pick(k));
  if (del.length) await C.idb('keys', 'readwrite', (s) => { for (const k of del) s.delete(k); }).catch(() => {});
}
export async function dropAccount(aid) {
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
 * Re-encrypt older-epoch rows under the current one (resumable; the server keeps the work list). Never another writer's row
 * as this device's own: own space = own writes only; household spaces = roster / meta / invite records.
 */
async function compactAll(c, h) {
  const me = c.keys.accountId;
  const now = I().serverNow();
  const own = c.own || {};
  if (own.oldRows > 0 && c.epoch > 0) await compactSpace(c, { id: null, keyring: me, epoch: c.epoch, rule: (r) => !r.writer }).catch((e) => { if (I().aborted(e)) throw e; console.warn('Household: compaction', e?.message || e); });
  if (!h) return;
  for (const [id, r] of oldRowsOf) {
    if (!(r.oldRows > 0) || !(r.epoch > 0) || r.rotateDue) continue;
    const info = keyringInfo(h, r.keyring);
    let rule, sub = null;
    if (r.kind === 'done') {
      // Each person re-encrypts their own completions, only from the copy held with the same t / dev (never fresh server content).
      const known = (await hget('spaces', id).catch(() => null))?.recs || {};
      rule = (row) => row.writer === me;
      sub = (k, rec) => { const kn = known[k]; return kn && kn.w === me && kn.t === rec.t && kn.dev === rec.dev ? { k, v: kn.v, t: kn.t, dev: kn.dev, sv: kn.sv } : null; };
    } else if (r.keyring === id) {
      if (!info || !(now - (info.rotatedAt || 0) > COMPACT_OWNER_DELAY)) continue;
      rule = (row) => row.writer === me;
    } else if (h.role === 'owner') {
      // From the copy this device accepted: never launder a planted row.
      const known = (await hget('spaces', id).catch(() => null))?.recs || {};
      rule = (row, k) => /^(roster|inv)\//.test(k || '') || row.writer === me || k === 'meta';
      sub = (k, rec) => { if (!/^(roster|inv)\//.test(k)) return rec; const kn = known[k]; return kn ? { k, v: kn.v, t: kn.t, dev: kn.dev, sv: kn.sv } : null; };
    }
    else continue;
    await compactSpace(c, { id, keyring: r.keyring, epoch: r.epoch, rule, sub }).catch((e) => { if (I().aborted(e)) throw e; console.warn('Household: compaction', e?.message || e); });
  }
}
async function compactSpace(c, { id, keyring, epoch, rule, sub = null }) {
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
  if (!cur || cur.ro) return 0; // never written under a read-only epoch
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
  // Two old rows mapping to one new rid: only the newest per push (the server keeps one per rid).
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

export const set_checkedThisLoad = (v) => (checkedThisLoad = v);
