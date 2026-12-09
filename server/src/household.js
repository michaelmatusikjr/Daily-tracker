// Households (SYNC.md › Households, backlog #149; server 1.9.0). The server only relays public keys, wrapped epoch
// secrets (grants) and ciphertext; it enforces who may read and write which space, the keyring epochs, and the
// membership rules (one household per account, ≥ 1 owner, rotations that come with a membership change).
//
// Keyrings: `<accountId>` (an account's records), `hk:<householdId>` (household key: items + done spaces),
// `ok:<householdId>` (owner key: owners space). Entitled to a keyring: the account itself + its household's owners;
// every household account; the owners.
//
// Every membership change runs as ONE D1 batch whose first statement is guarded (state, role and last-owner checks in
// SQL); when the guard doesn't apply, `abortUnless` makes the batch fail, so nothing of it is written (D1 batches are
// transactions), and the request is diagnosed again for a precise 409.
import { b64urlDecode, b64urlEncode } from './b64.js';
import { HttpError, json, readObject, rateLimit, randomId, timingSafeEqual } from './util.js';
import { authSession, requireKeyAuth, strongConfirm, b64Exact } from './account.js';
import { watchRoute } from './watch.js';

export const HH_LIMITS = {
  maxAccounts: 12,                   // accounts per household
  maxOpenInvites: 10,
  inviteTtlMs: 7 * 86400000,         // an invite link works for 7 days
  acceptedTtlMs: 7 * 86400000,       // an accepted invite can be confirmed for 7 days after acceptance
  invitePurgeMs: 30 * 86400000,      // invites are deleted 30 days after they expired
  maxGrants: 200,
  body: 192 * 1024,
  smallBody: 8 * 1024,
  space: {                           // per household space: records (tombstones included) / blob characters
    items: { maxRecords: 5000, maxBytes: 10 * 1024 * 1024 },
    done: { maxRecords: 200000, maxBytes: 50 * 1024 * 1024 },
    owners: { maxRecords: 2000, maxBytes: 2 * 1024 * 1024 },
  },
  rate: {                            // per hour unless 'd:' (per UTC day)
    manage: 120,                     // per account: create, invites, role, remove, leave, delete
    read: 1200,                      // per account: GET /api/household, GET grants, GET keys/me (each household sync cycle)
    invitesPerDay: 20,               // per household
    accept: 20,                      // per account: accept / decline
    peek: 30,                        // per IP
    keys: 120,                       // per account: rotate, POST grants, POST keys
  },
};
const H = HH_LIMITS;
const bad = (m, extra) => new HttpError(400, m, extra);
const coded = (status, message, code, extra = {}) => new HttpError(status, message, { code, ...extra });
const NOT_IN = () => coded(403, 'Not in this household', 'NOT_IN_HOUSEHOLD');
const INVITE_INVALID = () => coded(403, 'This invite link isn’t valid any more', 'INVITE_INVALID');
const LAST_OWNER = () => coded(409, 'Make someone else an owner first, or delete the household', 'LAST_OWNER');

// ---------- validation ----------
const ID = /^[A-Za-z0-9_-]{22}$/;
const isId = (v) => typeof v === 'string' && ID.test(v);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const id22 = (v, name) => { if (!isId(v)) throw bad(`Invalid ${name}`); return v; };
export function pubOf(v, name = 'pub') {
  b64Exact(v, 65, name);
  if (b64urlDecode(v)[0] !== 4) throw bad(`Invalid ${name}`);
  return v;
}
const wrappedPrivOf = (v) => {
  if (typeof v !== 'string' || v.length < 40 || v.length > 400 || !/^[A-Za-z0-9_-]+$/.test(v)) throw bad('Invalid wrappedPriv');
  try { if (b64urlDecode(v).length < 29) throw new Error(); } catch { throw bad('Invalid wrappedPriv'); }
  return v;
};
const grantWrappedOf = (v, name) => b64Exact(v, 157, name);
const b32 = (v, name) => b64Exact(v, 32, name);
const roleOf = (v) => { if (v !== 'owner' && v !== 'member') throw bad('role must be owner or member'); return v; };
function nameOf(v) {
  const s = typeof v === 'string' ? v.trim() : v === undefined ? '' : null;
  if (s === null || s.length > 40 || /[\u0000-\u001f\u007f]/.test(s)) throw bad('name must be at most 40 characters');
  return s;
}
const epochOf = (v, name = 'epoch') => { if (!Number.isSafeInteger(v) || v < 0) throw bad(`Invalid ${name}`); return v; };
/** A keyring name → { kr, kind: 'acct' | 'hk' | 'ok', aid?, hid? }. */
export function keyringOf(v) {
  if (isId(v)) return { kr: v, kind: 'acct', aid: v };
  const m = typeof v === 'string' ? /^(hk|ok):([A-Za-z0-9_-]{22})$/.exec(v) : null;
  if (!m) throw bad('Invalid keyring');
  return { kr: v, kind: m[1], hid: m[2] };
}
function grantList(v, { max = H.maxGrants, withKeyring = true, withEpoch = true, name = 'grants' } = {}) {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > max) throw bad(`${name} must be a list of at most ${max} grants`);
  const seen = new Set();
  return v.map((g, i) => {
    if (!isObj(g)) throw bad(`${name}[${i}] must be an object`);
    const out = { grantee: id22(g.grantee, `${name}[${i}].grantee`), wrapped: grantWrappedOf(g.wrapped, `${name}[${i}].wrapped`) };
    if (withKeyring) out.keyring = keyringOf(g.keyring).kr;
    if (withEpoch) out.epoch = epochOf(g.epoch, `${name}[${i}].epoch`);
    const key = `${out.keyring}|${out.epoch}|${out.grantee}`;
    if (seen.has(key)) throw bad(`${name}[${i}]: duplicate grant`);
    seen.add(key);
    return out;
  });
}
function rotationList(v) {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > 20) throw bad('rotations must be a list');
  const seen = new Set();
  return v.map((r, i) => {
    if (!isObj(r)) throw bad(`rotations[${i}] must be an object`);
    const { kr } = keyringOf(r.keyring);
    if (seen.has(kr)) throw bad(`rotations[${i}]: duplicate keyring`);
    seen.add(kr);
    return { keyring: kr, fromEpoch: epochOf(r.fromEpoch, `rotations[${i}].fromEpoch`), grants: grantList(r.grants, { withKeyring: false, withEpoch: false, name: `rotations[${i}].grants` }) };
  });
}
async function sha256b64(bytes) { return b64urlEncode(await crypto.subtle.digest('SHA-256', bytes)); }

// ---------- SQL fragments (K, E, W: SQL expressions for keyring, epoch, account) ----------
/** W is entitled to keyring K right now. */
export const ENT = (K, W) => `(CASE
  WHEN substr(${K}, 1, 3) = 'hk:' THEN EXISTS (SELECT 1 FROM household_members em WHERE em.account_id = ${W} AND em.household_id = substr(${K}, 4))
  WHEN substr(${K}, 1, 3) = 'ok:' THEN EXISTS (SELECT 1 FROM household_members em WHERE em.account_id = ${W} AND em.household_id = substr(${K}, 4) AND em.role = 'owner')
  ELSE (${W} = ${K} AND EXISTS (SELECT 1 FROM accounts ea WHERE ea.id = ${K}))
    OR EXISTS (SELECT 1 FROM household_members eo JOIN household_members et ON et.household_id = eo.household_id
               WHERE eo.account_id = ${W} AND eo.role = 'owner' AND et.account_id = ${K}) END)`;
/** The current epoch of keyring K. */
export const CUR = (K) => `(CASE
  WHEN substr(${K}, 1, 3) = 'hk:' THEN (SELECT hk_epoch FROM households WHERE id = substr(${K}, 4))
  WHEN substr(${K}, 1, 3) = 'ok:' THEN (SELECT ok_epoch FROM households WHERE id = substr(${K}, 4))
  ELSE (SELECT epoch FROM accounts WHERE id = ${K}) END)`;
/** W holds (K, E): a grant to W, or its own keyring's epoch 0 (derived from its dataKey). */
export const HOLDS = (K, E, W) => `(EXISTS (SELECT 1 FROM key_grants hg WHERE hg.keyring = ${K} AND hg.epoch = ${E} AND hg.grantee = ${W}) OR (${K} = ${W} AND ${E} = 0))`;
/** A grant made at an invite's acceptance (the person's keyring → the inviter), kept until the invite is settled. */
const PENDING = (G) => `EXISTS (SELECT 1 FROM household_invites pi WHERE pi.state = 'accepted' AND pi.account_id = ${G}.keyring AND pi.created_by = ${G}.grantee)`;
/** Delete grants (of the keyrings in json ?1, or of every keyring when ?1 is NULL) whose grantee is no longer entitled. */
const pruneGrants = (env, keyrings = null) => env.DB.prepare(
  `DELETE FROM key_grants WHERE (?1 IS NULL OR keyring IN (SELECT value FROM json_each(?1)))
     AND NOT ${ENT('key_grants.keyring', 'key_grants.grantee')} AND NOT ${PENDING('key_grants')}`,
).bind(keyrings ? JSON.stringify(keyrings) : null);
/** Makes the whole batch fail (and roll back) unless the previous statement changed a row. */
const abortUnless = (env) => env.DB.prepare("INSERT INTO meta (key, value) SELECT 'hh-abort', NULL WHERE changes() = 0");
/** Makes the whole batch fail when `cond` (SQL over ?1..) holds. */
const abortIf = (env, cond, ...args) => env.DB.prepare(`INSERT INTO meta (key, value) SELECT 'hh-abort', NULL WHERE ${cond}`).bind(...args);
const sessionLive = (env, tokenHash) => abortIf(env, 'NOT EXISTS (SELECT 1 FROM sessions WHERE token_hash = ?1)', tokenHash);
/**
 * SQL (order-independent): household H's members are exactly the JSON list J of "account_id:role" (from memberSet):
 * the same number of rows, and each listed one present (account_id is unique, so the list has no repeats).
 */
const SAME_MEMBERS = (H, J) => `((SELECT COUNT(*) FROM household_members WHERE household_id = ${H}) = json_array_length(${J})
  AND NOT EXISTS (SELECT 1 FROM json_each(${J}) sj WHERE NOT EXISTS (SELECT 1 FROM household_members sm
    WHERE sm.household_id = ${H} AND sm.account_id || ':' || sm.role = sj.value)))`;
/** The JSON list SAME_MEMBERS compares with, from member rows read before. */
const memberSet = (members) => JSON.stringify(members.map((m) => `${m.account_id}:${m.role}`));
/** Makes the batch fail unless household hid's members are exactly `members` (same accounts, same roles). */
export const sameMembers = (env, hid, members) => abortIf(env, `NOT ${SAME_MEMBERS('?1', '?2')}`, hid, memberSet(members));
const isAbort = (e) => /NOT NULL constraint failed: meta\.value/i.test(String(e?.message || e));
/** Run a guarded batch; on an abort, `diagnose()` throws the precise error (or a generic 409). */
async function guarded(env, stmts, diagnose) {
  try { return await env.DB.batch(stmts); } catch (e) {
    if (!isAbort(e)) throw e;
    await diagnose();
    throw coded(409, 'The household changed meanwhile – try again', 'CHANGED');
  }
}

// ---------- reads ----------
export async function membershipOf(env, aid) {
  return env.DB.prepare('SELECT household_id, role, joined_at FROM household_members WHERE account_id = ?1').bind(aid).first();
}
async function membersOf(env, hid) {
  return (await env.DB.prepare(
    `SELECT m.account_id, m.role, m.joined_at, a.username, a.display_name, k.pub,
       (SELECT i.name FROM household_invites i WHERE i.account_id = m.account_id AND i.household_id = m.household_id AND i.state = 'confirmed' ORDER BY i.created_at DESC LIMIT 1) AS invite_name
       FROM household_members m JOIN accounts a ON a.id = m.account_id
       LEFT JOIN account_keys k ON k.account_id = m.account_id WHERE m.household_id = ?1 ORDER BY m.joined_at, m.account_id`,
  ).bind(hid).all()).results;
}
const householdRow = (env, hid) => env.DB.prepare('SELECT * FROM households WHERE id = ?1').bind(hid).first();
/** Who is entitled to keyring `k` given the household's members (rows with account_id, role). */
function entitledSet(k, members) {
  const owners = members.filter((m) => m.role === 'owner').map((m) => m.account_id);
  if (k.kind === 'hk') return members.map((m) => m.account_id);
  if (k.kind === 'ok') return owners;
  return members.some((m) => m.account_id === k.aid) ? [...new Set([k.aid, ...owners])] : [k.aid];
}
/** Current epoch / due / rotatedAt of a keyring (null when it doesn't exist). */
async function keyringState(env, k) {
  if (k.kind === 'acct') {
    const a = await env.DB.prepare('SELECT epoch, rotate_due, rotated_at FROM accounts WHERE id = ?1').bind(k.aid).first();
    return a ? { epoch: a.epoch, rotateDue: !!a.rotate_due, rotatedAt: a.rotated_at ?? null } : null;
  }
  const h = await householdRow(env, k.hid);
  if (!h) return null;
  return { epoch: h[`${k.kind}_epoch`], rotateDue: !!h[`${k.kind}_rotate_due`], rotatedAt: h[`${k.kind}_rotated_at`] ?? null };
}
/** The record/file spaces a keyring encrypts. */
function spacesOfKeyring(k, hh) {
  if (k.kind === 'acct') return [k.aid];
  if (!hh) return [];
  return k.kind === 'hk' ? [hh.items_space, hh.done_space] : [hh.owners_space];
}
async function oldRowsOf(env, spaces, epoch) {
  if (!epoch || !spaces.length) return 0;
  const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id IN (SELECT value FROM json_each(?1)) AND epoch < ?2 AND private = 0').bind(JSON.stringify(spaces), epoch).first();
  return r?.n || 0;
}
/** Epochs of keyring k still in use: the current one, every epoch with a grant, and every epoch with rows or files. */
async function retainedEpochs(env, k, cur, hh) {
  const spaces = JSON.stringify(spacesOfKeyring(k, hh));
  const [g, r, f] = await env.DB.batch([
    env.DB.prepare('SELECT DISTINCT epoch FROM key_grants WHERE keyring = ?1').bind(k.kr),
    env.DB.prepare('SELECT DISTINCT epoch FROM records WHERE account_id IN (SELECT value FROM json_each(?1)) AND private = 0').bind(spaces),
    env.DB.prepare('SELECT DISTINCT epoch FROM files WHERE account_id IN (SELECT value FROM json_each(?1))').bind(spaces),
  ]);
  const set = new Set([cur]);
  for (const res of [g, r, f]) for (const row of res.results) if (row.epoch <= cur) set.add(row.epoch);
  return [...set].sort((a, b) => a - b);
}

// ---------- space access (used by sync.js and files.js) ----------
/**
 * Resolve `?space=` for the signed-in account. Returns { id, kind: 'own' | 'acct' | 'items' | 'done' | 'owners',
 * table, keyring, epoch, rotateDue, target (account row for account spaces), hid, canWrite, limits, writer, member }
 * or throws 403 NOT_IN_HOUSEHOLD (the same for unknown spaces). `files`: account spaces only.
 */
export async function resolveSpace(env, account, space, { files = false, needMember = false } = {}) {
  const own = space === null || space === undefined || space === '' || space === account.id;
  if (own) {
    const member = needMember ? await membershipOf(env, account.id) : undefined;
    return { id: account.id, kind: 'own', table: 'accounts', keyring: account.id, epoch: account.epoch ?? 0, rotateDue: !!account.rotate_due, target: account, canWrite: true, writer: null, member };
  }
  if (!isId(space)) throw NOT_IN();
  const [me, tgt, sp] = await env.DB.batch([
    env.DB.prepare('SELECT household_id, role FROM household_members WHERE account_id = ?1').bind(account.id),
    env.DB.prepare('SELECT a.*, m.household_id AS hh FROM accounts a JOIN household_members m ON m.account_id = a.id WHERE a.id = ?1').bind(space),
    env.DB.prepare('SELECT s.id, s.kind, s.household_id, h.hk_epoch, h.ok_epoch, h.hk_rotate_due, h.ok_rotate_due FROM hh_spaces s JOIN households h ON h.id = s.household_id WHERE s.id = ?1').bind(space),
  ]);
  const m = me.results[0];
  if (!m) throw NOT_IN();
  const t = tgt.results[0];
  if (t) {
    if (m.role !== 'owner' || t.hh !== m.household_id) throw NOT_IN();
    return { id: space, kind: 'acct', table: 'accounts', keyring: space, epoch: t.epoch ?? 0, rotateDue: !!t.rotate_due, target: t, canWrite: true, writer: account.id, hid: m.household_id, member: m };
  }
  const s = sp.results[0];
  if (!s || files || s.household_id !== m.household_id) throw NOT_IN();
  if (s.kind === 'owners' && m.role !== 'owner') throw NOT_IN();
  const ring = s.kind === 'owners' ? 'ok' : 'hk';
  return {
    id: space, kind: s.kind, table: 'hh_spaces', keyring: `${ring}:${s.household_id}`, epoch: s[`${ring}_epoch`], rotateDue: !!s[`${ring}_rotate_due`],
    canWrite: s.kind === 'done' || m.role === 'owner', writer: account.id, hid: s.household_id, member: m, limits: H.space[s.kind],
  };
}
/**
 * SQL: the session (token ?T) still may write space ?S. For the own account: the session exists (as before 1.9.0).
 */
export function accessSql(kind, T, S) {
  if (kind === 'own') return `EXISTS (SELECT 1 FROM sessions WHERE token_hash = ${T})`;
  if (kind === 'acct') {
    return `EXISTS (SELECT 1 FROM sessions xs JOIN household_members xo ON xo.account_id = xs.account_id AND xo.role = 'owner'
      JOIN household_members xt ON xt.household_id = xo.household_id AND xt.account_id = ${S} WHERE xs.token_hash = ${T})`;
  }
  const role = kind === 'done' ? '' : "AND xm.role = 'owner'";
  return `EXISTS (SELECT 1 FROM sessions xs JOIN household_members xm ON xm.account_id = xs.account_id ${role}
    JOIN hh_spaces xp ON xp.household_id = xm.household_id AND xp.id = ${S} WHERE xs.token_hash = ${T})`;
}
/** SQL: space ?S's keyring is still at epoch ?E and not waiting for a rotation. */
export function epochSql(kind, S, E) {
  if (kind === 'own' || kind === 'acct') return `EXISTS (SELECT 1 FROM accounts xa WHERE xa.id = ${S} AND xa.epoch = ${E} AND xa.rotate_due IS NULL)`;
  const ring = kind === 'owners' ? 'ok' : 'hk';
  return `EXISTS (SELECT 1 FROM hh_spaces xq JOIN households xh ON xh.id = xq.household_id WHERE xq.id = ${S} AND xh.${ring}_epoch = ${E} AND xh.${ring}_rotate_due IS NULL)`;
}
/** A write's epoch against the space's keyring: 409 EPOCH / ROTATE_PENDING / UPDATE_APP (no epoch sent). */
export function checkWriteEpoch(sp, epoch) {
  if (epoch === undefined) {
    // An app before 1.37 (no epoch): only its own account, never in a household, at epoch 0.
    if (sp.kind !== 'own' || sp.epoch !== 0 || sp.member || sp.rotateDue) throw coded(409, 'Update the app to continue', 'UPDATE_APP');
    return 0;
  }
  if (!Number.isSafeInteger(epoch) || epoch < 0) throw bad('Invalid epoch');
  if (epoch !== sp.epoch) throw coded(409, 'The keys changed: get the new ones first', 'EPOCH', { epoch: sp.epoch });
  if (sp.rotateDue) throw coded(409, 'Waiting for a key rotation', 'ROTATE_PENDING', { keyring: sp.keyring });
  return epoch;
}
/** After a guarded write wrote nothing: why (401 / 403 / 409), else null. */
export async function whyWriteFailed(env, account, sp, tokenHash, epoch) {
  if (!(await env.DB.prepare('SELECT 1 FROM sessions WHERE token_hash = ?1').bind(tokenHash).first())) return new HttpError(401, 'Not signed in');
  let now;
  try { now = await resolveSpace(env, account, sp.kind === 'own' ? null : sp.id, { needMember: true }); } catch (e) { return e; }
  if (!now.canWrite) return NOT_IN();
  try { checkWriteEpoch(now, epoch === null ? undefined : epoch); } catch (e) { return e; }
  return null;
}

// ---------- the household as the caller sees it ----------
async function householdView(env, account, now) {
  const m = await membershipOf(env, account.id);
  if (!m) return null;
  const hid = m.household_id, owner = m.role === 'owner';
  const hh = await householdRow(env, hid);
  if (!hh) return null;
  const members = await membersOf(env, hid);
  // Keyrings the caller is entitled to: its own, hk, and (owners) ok + every member's account keyring.
  const rings = [{ kr: account.id, kind: 'acct', aid: account.id }, { kr: `hk:${hid}`, kind: 'hk', hid }];
  if (owner) {
    rings.push({ kr: `ok:${hid}`, kind: 'ok', hid });
    for (const x of members) if (x.account_id !== account.id) rings.push({ kr: x.account_id, kind: 'acct', aid: x.account_id });
  }
  const grants = (await env.DB.prepare('SELECT keyring, epoch, grantee FROM key_grants WHERE keyring IN (SELECT value FROM json_each(?1))')
    .bind(JSON.stringify(rings.map((r) => r.kr))).all()).results;
  const has = new Set(grants.map((g) => `${g.keyring}|${g.epoch}|${g.grantee}`));
  const holds = (k, e, who) => has.has(`${k.kr}|${e}|${who}`) || (k.kind === 'acct' && k.aid === who && e === 0);
  const keyrings = [], missing = [];
  for (const k of rings) {
    const st = await keyringState(env, k);
    if (!st) continue;
    const spaces = spacesOfKeyring(k, hh);
    keyrings.push({ id: k.kr, epoch: st.epoch, rotateDue: st.rotateDue, rotatedAt: st.rotatedAt, oldRows: await oldRowsOf(env, spaces, st.epoch) });
    const epochs = await retainedEpochs(env, k, st.epoch, hh);
    for (const e of epochs) {
      if (!holds(k, e, account.id)) continue;
      for (const g of entitledSet(k, members)) if (!holds(k, e, g)) missing.push({ keyring: k.kr, epoch: e, grantee: g });
    }
  }
  const out = {
    id: hid, createdAt: hh.created_at, role: m.role,
    spaces: { items: hh.items_space, done: hh.done_space, ...(owner ? { owners: hh.owners_space } : {}) },
    keyrings,
    members: members.map((x) => ({ accountId: x.account_id, username: x.username, displayName: x.display_name || null, inviteName: x.display_name ? null : (x.invite_name || null), role: x.role, joinedAt: x.joined_at, pub: x.pub || null })),
    missing,
  };
  if (owner) {
    const inv = (await env.DB.prepare(
      `SELECT i.*, a.username, a.display_name, k.pub FROM household_invites i LEFT JOIN accounts a ON a.id = i.account_id LEFT JOIN account_keys k ON k.account_id = i.account_id
        WHERE i.household_id = ?1 AND ((i.state = 'open' AND i.expires_at > ?2) OR (i.state = 'accepted' AND i.accepted_at > ?3)) ORDER BY i.created_at`,
    ).bind(hid, now, now - H.acceptedTtlMs).all()).results;
    out.invites = inv.map((i) => ({
      id: i.id, role: i.role, name: i.name, state: i.state, createdAt: i.created_at, expiresAt: i.expires_at,
      accountId: i.state === 'accepted' ? i.account_id : null, username: i.state === 'accepted' ? i.username || null : null, displayName: i.state === 'accepted' ? i.display_name || null : null,
      pub: i.state === 'accepted' ? i.pub || null : null, mac: i.state === 'accepted' ? i.mac : null,
    }));
  }
  return out;
}

// ---------- statements shared by membership changes ----------
/** Statements of a rotation to `fromEpoch + 1` granted to exactly `entitled` (checked here; guarded in SQL). */
function rotationStatements(env, k, rot, entitled, caller, now) {
  const want = new Set(entitled), got = new Set(rot.grants.map((g) => g.grantee));
  const missingG = [...want].filter((a) => !got.has(a)), extra = [...got].filter((a) => !want.has(a));
  if (missingG.length || extra.length) throw coded(400, 'The new keys must go to exactly the people entitled to them', 'GRANTS_INCOMPLETE', { keyring: k.kr, missing: missingG, extra });
  const e = rot.fromEpoch + 1;
  const upd = k.kind === 'acct'
    ? env.DB.prepare('UPDATE accounts SET epoch = epoch + 1, rotate_due = NULL, rotated_at = ?3 WHERE id = ?1 AND epoch = ?2').bind(k.aid, rot.fromEpoch, now)
    : env.DB.prepare(`UPDATE households SET ${k.kind}_epoch = ${k.kind}_epoch + 1, ${k.kind}_rotate_due = NULL, ${k.kind}_rotated_at = ?3, updated_at = ?3 WHERE id = ?1 AND ${k.kind}_epoch = ?2`).bind(k.hid, rot.fromEpoch, now);
  const data = JSON.stringify(rot.grants.map((g) => ({ g: g.grantee, w: g.wrapped })));
  return [
    upd, abortUnless(env),
    env.DB.prepare(`INSERT INTO key_grants (keyring, epoch, grantee, sender, wrapped, created_at)
      SELECT ?1, ?2, json_extract(value, '$.g'), ?3, json_extract(value, '$.w'), ?4 FROM json_each(?5) WHERE ${ENT('?1', "json_extract(value, '$.g')")}`)
      .bind(k.kr, e, caller, now, data),
    abortIf(env, '(SELECT COUNT(*) FROM key_grants WHERE keyring = ?1 AND epoch = ?2) != ?3', k.kr, e, rot.grants.length),
  ];
}
/** Mark keyrings rotate_due (accounts by id; hk / ok of household hid). */
function dueStatements(env, accounts, rings = [], hid = null) {
  const out = [];
  if (accounts.length) out.push(env.DB.prepare('UPDATE accounts SET rotate_due = 1 WHERE id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(accounts)));
  for (const r of rings) out.push(env.DB.prepare(`UPDATE households SET ${r}_rotate_due = 1 WHERE id = ?1`).bind(hid));
  return out;
}
/**
 * Apply the `rotations` a membership change needs: exactly the `required` keyrings (400 ROTATION_REQUIRED when one is
 * missing), each against its current epoch (409 EPOCH) and the entitled set after the change. `after` = the members
 * after the change.
 */
async function requiredRotations(env, rotations, required, after, caller, now) {
  const req = new Set(required.map((k) => k.kr));
  const given = new Set(rotations.map((r) => r.keyring));
  const missing = [...req].filter((x) => !given.has(x));
  if (missing.length) throw coded(400, 'This change needs new keys', 'ROTATION_REQUIRED', { keyrings: missing });
  const extra = [...given].filter((x) => !req.has(x));
  if (extra.length) throw bad('rotations: only the keyrings this change needs', { keyrings: extra });
  const stmts = [];
  for (const rot of rotations) {
    const k = keyringOf(rot.keyring);
    const st = await keyringState(env, k);
    if (!st) throw NOT_IN();
    if (st.epoch !== rot.fromEpoch) throw coded(409, 'Someone else changed the keys first', 'EPOCH', { keyring: k.kr, epoch: st.epoch });
    const ent = entitledSet(k, after);
    if (!ent.includes(caller)) throw coded(403, 'Only someone who keeps access can make the new keys', 'NOT_ENTITLED');
    stmts.push(...rotationStatements(env, k, rot, ent, caller, now));
  }
  return stmts;
}
/** Everything of household hid, deleted; account keyrings someone else could read are marked rotate_due. */
function deleteHouseholdStatements(env, hh, members) {
  const owners = members.filter((m) => m.role === 'owner');
  // An account's keyring was readable by someone else when it has an owner other than itself.
  const due = members.filter((m) => owners.some((o) => o.account_id !== m.account_id)).map((m) => m.account_id);
  const spaces = JSON.stringify([hh.items_space, hh.done_space, hh.owners_space]);
  return [
    env.DB.prepare('DELETE FROM records WHERE account_id IN (SELECT value FROM json_each(?1))').bind(spaces),
    env.DB.prepare('DELETE FROM hh_spaces WHERE household_id = ?1').bind(hh.id),
    env.DB.prepare('DELETE FROM household_invites WHERE household_id = ?1').bind(hh.id),
    env.DB.prepare('DELETE FROM key_grants WHERE keyring IN (?1, ?2)').bind(`hk:${hh.id}`, `ok:${hh.id}`),
    env.DB.prepare('DELETE FROM watches WHERE household_id = ?1').bind(hh.id),
    env.DB.prepare('DELETE FROM hh_reminders WHERE household_id = ?1').bind(hh.id),
    env.DB.prepare('DELETE FROM hh_reminder_items WHERE household_id = ?1').bind(hh.id),
    env.DB.prepare('DELETE FROM hh_reminder_done WHERE household_id = ?1').bind(hh.id),
    env.DB.prepare('DELETE FROM household_members WHERE household_id = ?1').bind(hh.id),
    env.DB.prepare('DELETE FROM households WHERE id = ?1').bind(hh.id),
    env.DB.prepare('DELETE FROM household_devices WHERE NOT EXISTS (SELECT 1 FROM household_members m WHERE m.account_id = household_devices.account_id)'),
    ...dueStatements(env, due),
    pruneGrants(env, members.map((m) => m.account_id)),
  ];
}

/**
 * Statements an account delete needs (own delete or the server owner's friend delete): its key pair, grants to and
 * from its keyring, its membership (keyrings it held marked rotate_due, as for leaving), its open invites and the
 * invites it accepted. A last owner with others in the household → 409 LAST_OWNER, unless `deleteHousehold` (the
 * friend delete), which deletes the household too. Also returns `guard`: statements to put FIRST in the batch.
 */
export async function accountDeleteStatements(env, aid, { deleteHousehold = false } = {}) {
  const m = await membershipOf(env, aid);
  const tail = [
    env.DB.prepare('DELETE FROM account_keys WHERE account_id = ?1').bind(aid),
    env.DB.prepare('DELETE FROM key_grants WHERE keyring = ?1 OR grantee = ?1').bind(aid),
    env.DB.prepare("DELETE FROM household_invites WHERE (created_by = ?1 AND state IN ('open', 'accepted')) OR account_id = ?1").bind(aid),
    env.DB.prepare('DELETE FROM watches WHERE watcher = ?1 OR keyring = ?1').bind(aid),
    env.DB.prepare('DELETE FROM watch_done WHERE watcher = ?1').bind(aid),
    env.DB.prepare('DELETE FROM hh_reminders WHERE owner = ?1 OR recipient = ?1').bind(aid),
  ];
  if (!m) return { guard: [abortIf(env, 'EXISTS (SELECT 1 FROM household_members WHERE account_id = ?1)', aid)], stmts: tail };
  const hh = await householdRow(env, m.household_id);
  const members = await membersOf(env, m.household_id);
  const owners = members.filter((x) => x.role === 'owner');
  const others = members.filter((x) => x.account_id !== aid);
  // The batch re-checks the household is exactly as read here (same people, same roles), so a race can't leave no owner.
  const guard = [sameMembers(env, m.household_id, members)];
  if (!others.length || (m.role === 'owner' && owners.length === 1)) {
    if (others.length && !deleteHousehold) throw LAST_OWNER();
    return { guard, stmts: [...deleteHouseholdStatements(env, hh, members), ...tail], deletesHousehold: true };
  }
  const due = m.role === 'owner' ? others.map((x) => x.account_id) : [];
  const rings = m.role === 'owner' ? ['hk', 'ok'] : ['hk'];
  return {
    guard,
    stmts: [
      env.DB.prepare('DELETE FROM household_members WHERE account_id = ?1').bind(aid),
      ...dueStatements(env, due, rings, m.household_id),
      ...tail,
      pruneGrants(env, others.map((x) => x.account_id)),
    ],
  };
}

/** Run an account delete's batch with its household part (guard first). A household that changed meanwhile → 409. */
export async function runAccountDelete(env, aid, base, opts = {}) {
  const h = await accountDeleteStatements(env, aid, opts);
  try { await env.DB.batch([...h.guard, ...h.stmts, ...base]); } catch (e) {
    if (isAbort(e)) throw coded(409, 'The household changed meanwhile – try again', 'CHANGED');
    throw e;
  }
  return h;
}

// ---------- routes ----------
/** Handle /api/household*. Returns a Response, or null for an unknown route. */
export async function householdRoute(request, env, now, path, ip) {
  const M = request.method;
  const ok = (data, status = 200) => json({ ...data, now }, status);
  const inv = /^\/api\/household\/invites\/([A-Za-z0-9_-]{22})(?:\/(peek|accept|decline|confirm|reject))?$/.exec(path);

  // Peek needs no session (the invitee may not have an account yet).
  if (inv && inv[2] === 'peek' && M === 'POST') {
    await rateLimit(env, 'hpeek:' + ip, H.rate.peek, now);
    const b = await readObject(request, H.smallBody);
    const row = await validInvite(env, inv[1], b.token, now);
    const inviter = await env.DB.prepare('SELECT a.id, a.username, a.display_name, k.pub FROM accounts a JOIN account_keys k ON k.account_id = a.id WHERE a.id = ?1').bind(row.created_by).first();
    if (!inviter) throw INVITE_INVALID();
    return ok({ role: row.role, name: row.name, inviter: { accountId: inviter.id, username: inviter.username, displayName: inviter.display_name || null, pub: inviter.pub }, expiresAt: row.expires_at });
  }

  const { tokenHash, account } = await authSession(request, env, now);
  const aid = account.id;
  const manage = () => rateLimit(env, 'hh:' + aid, H.rate.manage, now);
  const read = () => rateLimit(env, 'hhr:' + aid, H.rate.read, now);
  const keysRate = () => rateLimit(env, 'hkey:' + aid, H.rate.keys, now);
  const myKey = () => env.DB.prepare('SELECT pub, wrapped_priv FROM account_keys WHERE account_id = ?1').bind(aid).first();
  // Stage 4b (server 1.11.0): Watch, events, Nudge (server/src/watch.js).
  if (/^\/api\/household\/(watches|watched|watchers|events|nudge|nudge\/mute|assign|device|reminders|thanks)$/.test(path)) return watchRoute({ request, env, now, path, ip, account, ok });
  /** The caller's membership as an owner (403 NOT_IN_HOUSEHOLD otherwise). */
  const asOwner = async () => {
    const m = await membershipOf(env, aid);
    if (!m || m.role !== 'owner') throw NOT_IN();
    return m;
  };

  if (path === '/api/household/keys' && M === 'POST') {
    await keysRate();
    const b = await readObject(request, H.smallBody);
    const pub = pubOf(b.pub), wrappedPriv = wrappedPrivOf(b.wrappedPriv);
    if (account.kdf !== 2) throw coded(409, 'Finish the security update first', 'SECURITY_UPDATE_FIRST');
    await requireKeyAuth(env, account, b.keyAuth, ip, now);
    const r = await env.DB.prepare(`INSERT INTO account_keys (account_id, pub, wrapped_priv, created_at) SELECT ?1, ?2, ?3, ?4
      WHERE EXISTS (SELECT 1 FROM sessions WHERE token_hash = ?5) ON CONFLICT (account_id) DO NOTHING`).bind(aid, pub, wrappedPriv, now, tokenHash).run();
    if (!r.meta.changes) {
      if (await myKey()) throw coded(409, 'This account already has a key pair', 'KEY_EXISTS');
      throw new HttpError(401, 'Not signed in');
    }
    return ok({ ok: true });
  }

  if (path === '/api/household/keys/me' && M === 'GET') {
    await read();
    const k = await myKey();
    if (!k) throw coded(404, 'No key pair yet', 'NO_KEY_PAIR');
    return ok({ pub: k.pub, wrappedPriv: k.wrapped_priv });
  }

  if (path === '/api/household' && M === 'GET') {
    await read();
    return ok({ household: await householdView(env, account, now) });
  }

  if (path === '/api/household/grants' && M === 'GET') {
    await read();
    const rows = (await env.DB.prepare(`SELECT keyring, epoch, sender, wrapped FROM key_grants WHERE grantee = ?1 AND ${ENT('key_grants.keyring', '?1')}
      ORDER BY keyring, epoch`).bind(aid).all()).results;
    return ok({ grants: rows.map((g) => ({ keyring: g.keyring, epoch: g.epoch, sender: g.sender, wrapped: g.wrapped })) });
  }

  if (path === '/api/household/grants' && M === 'POST') {
    await keysRate();
    const gb = await readObject(request, H.body);
    const grants = grantList(gb.grants);
    await requireKeyAuth(env, account, gb.keyAuth, ip, now);
    if (!grants.length) return ok({ stored: 0 });
    const data = JSON.stringify(grants.map((g) => ({ k: g.keyring, e: g.epoch, g: g.grantee, w: g.wrapped })));
    const res = await env.DB.prepare(`INSERT OR IGNORE INTO key_grants (keyring, epoch, grantee, sender, wrapped, created_at)
      SELECT k, e, g, ?1, w, ?3 FROM (SELECT json_extract(value, '$.k') AS k, json_extract(value, '$.e') AS e, json_extract(value, '$.g') AS g,
        json_extract(value, '$.w') AS w FROM json_each(?2))
      WHERE ${ENT('k', 'g')} AND ${ENT('k', '?1')} AND ${HOLDS('k', 'e', '?1')} AND e <= ${CUR('k')}
        AND EXISTS (SELECT 1 FROM sessions WHERE token_hash = ?4)
      RETURNING keyring`).bind(aid, data, now, tokenHash).all();
    return ok({ stored: res.results.length });
  }

  if (path === '/api/household' && M === 'POST') {
    await manage();
    const b = await readObject(request, H.body);
    if (account.kdf !== 2) throw coded(409, 'Finish the security update first', 'SECURITY_UPDATE_FIRST');
    const hid = id22(b.id, 'id');
    const grants = grantList(b.grants);
    const want = [`hk:${hid}`, `ok:${hid}`];
    if (grants.length !== 2 || !want.every((k) => grants.some((g) => g.keyring === k && g.epoch === 0 && g.grantee === aid))) {
      throw coded(400, 'A new household needs your own grants of its two keys (epoch 0)', 'GRANTS_INCOMPLETE');
    }
    if (!(await myKey())) throw coded(409, 'Make your household key first', 'NO_KEY_PAIR');
    if (await membershipOf(env, aid)) throw coded(409, 'You are already in a household', 'IN_HOUSEHOLD');
    await requireKeyAuth(env, account, b.keyAuth, ip, now);
    const max = Number(env.MAX_HOUSEHOLDS) > 0 ? Number(env.MAX_HOUSEHOLDS) : Number(env.MAX_ACCOUNTS) > 0 ? Number(env.MAX_ACCOUNTS) : 10;
    const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM households').first();
    if (n >= max) throw new HttpError(503, 'Household limit reached');
    const items = randomId(16), done = randomId(16), owners = randomId(16);
    await guarded(env, [
      sessionLive(env, tokenHash),
      env.DB.prepare(`INSERT INTO households (id, created_by, created_at, updated_at, items_space, done_space, owners_space)
        SELECT ?1, ?2, ?3, ?3, ?4, ?5, ?6 WHERE NOT EXISTS (SELECT 1 FROM household_members WHERE account_id = ?2)
          AND NOT EXISTS (SELECT 1 FROM households WHERE id = ?1) AND EXISTS (SELECT 1 FROM account_keys WHERE account_id = ?2)`)
        .bind(hid, aid, now, items, done, owners),
      abortUnless(env),
      env.DB.prepare("INSERT INTO household_members (account_id, household_id, role, joined_at, added_by) VALUES (?1, ?2, 'owner', ?3, NULL)").bind(aid, hid, now),
      env.DB.prepare(`INSERT INTO hh_spaces (id, household_id, kind, keyring, updated_at) VALUES (?1, ?4, 'items', ?5, ?7), (?2, ?4, 'done', ?5, ?7), (?3, ?4, 'owners', ?6, ?7)`)
        .bind(items, done, owners, hid, `hk:${hid}`, `ok:${hid}`, now),
      env.DB.prepare('INSERT INTO key_grants (keyring, epoch, grantee, sender, wrapped, created_at) SELECT json_extract(value, \'$.k\'), 0, ?1, ?1, json_extract(value, \'$.w\'), ?2 FROM json_each(?3)')
        .bind(aid, now, JSON.stringify(grants.map((g) => ({ k: g.keyring, w: g.wrapped })))),
    ], async () => {
      if (await membershipOf(env, aid)) throw coded(409, 'You are already in a household', 'IN_HOUSEHOLD');
      if (await householdRow(env, hid)) throw coded(409, 'That household id is taken: try again', 'ID_TAKEN');
      if (!(await myKey())) throw coded(409, 'Make your household key first', 'NO_KEY_PAIR');
      throw new HttpError(401, 'Not signed in');
    });
    return ok({ household: await householdView(env, account, now) }, 201);
  }

  if (path === '/api/household/invites' && M === 'POST') {
    await manage();
    const b = await readObject(request, H.smallBody);
    const role = roleOf(b.role), name = nameOf(b.name), tokenHashB = b32(b.tokenHash, 'tokenHash');
    const m = await asOwner();
    await requireKeyAuth(env, account, b.keyAuth, ip, now);
    const hid = m.household_id;
    const [mem, open] = await env.DB.batch([
      env.DB.prepare('SELECT COUNT(*) AS n FROM household_members WHERE household_id = ?1').bind(hid),
      env.DB.prepare("SELECT COUNT(*) AS n FROM household_invites WHERE household_id = ?1 AND state = 'open' AND expires_at > ?2").bind(hid, now),
    ]);
    if (mem.results[0].n >= H.maxAccounts) throw coded(409, `A household has at most ${H.maxAccounts} people`, 'HOUSEHOLD_FULL');
    if (open.results[0].n >= H.maxOpenInvites) throw coded(409, 'Too many open invites: revoke some first', 'TOO_MANY_INVITES');
    await rateLimit(env, 'd:hinv:' + hid, H.rate.invitesPerDay, now);
    const id = randomId(16), expiresAt = now + H.inviteTtlMs;
    await guarded(env, [
      env.DB.prepare(`INSERT INTO household_invites (id, household_id, role, name, token_hash, created_by, created_at, expires_at, state)
        SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'open' WHERE EXISTS (SELECT 1 FROM household_members WHERE account_id = ?6 AND household_id = ?2 AND role = 'owner')
          AND EXISTS (SELECT 1 FROM sessions WHERE token_hash = ?9)`).bind(id, hid, role, name, tokenHashB, aid, now, expiresAt, tokenHash),
      abortUnless(env),
    ], async () => { await asOwner(); throw new HttpError(401, 'Not signed in'); });
    return ok({ id, expiresAt }, 201);
  }

  if (inv && !inv[2] && M === 'DELETE') {
    await manage();
    const m = await asOwner();
    const r = await env.DB.batch([
      env.DB.prepare("UPDATE household_invites SET state = 'revoked' WHERE id = ?1 AND household_id = ?2 AND state IN ('open', 'accepted')").bind(inv[1], m.household_id),
      pruneGrants(env),
    ]);
    if (!r[0].meta.changes) throw coded(404, 'No such open invite', 'NOT_FOUND');
    return ok({ ok: true });
  }

  if (inv && inv[2] === 'accept' && M === 'POST') {
    await rateLimit(env, 'hacc:' + aid, H.rate.accept, now);
    const b = await readObject(request, H.body);
    const mac = b32(b.mac, 'mac');
    const grants = grantList(b.grants);
    const row = await validInvite(env, inv[1], b.token, now);
    if (account.kdf !== 2) throw coded(409, 'Finish the security update first', 'SECURITY_UPDATE_FIRST');
    if (!(await myKey())) throw coded(409, 'Make your household key first', 'NO_KEY_PAIR');
    if (await membershipOf(env, aid)) throw coded(409, 'You are already in a household', 'IN_HOUSEHOLD');
    if (row.created_by === aid) throw INVITE_INVALID();
    await requireKeyAuth(env, account, b.keyAuth, ip, now);
    // Your account keyring, every epoch still in use, to the inviter only (the only owner you can verify yet).
    const k = { kr: aid, kind: 'acct', aid };
    const epochs = await retainedEpochs(env, k, account.epoch ?? 0, null);
    const okShape = grants.length === epochs.length && grants.every((g) => g.keyring === aid && g.grantee === row.created_by)
      && epochs.every((e) => grants.some((g) => g.epoch === e));
    if (!okShape) throw coded(400, 'Grant every epoch of your keys to the inviter', 'GRANTS_INCOMPLETE', { epochs });
    await guarded(env, [
      sessionLive(env, tokenHash),
      env.DB.prepare(`UPDATE household_invites SET state = 'accepted', account_id = ?2, mac = ?3, accepted_at = ?4
        WHERE id = ?1 AND state = 'open' AND expires_at > ?4 AND token_hash = ?5 AND NOT EXISTS (SELECT 1 FROM household_members WHERE account_id = ?2)`)
        .bind(row.id, aid, mac, now, row.token_hash),
      abortUnless(env),
      env.DB.prepare(`INSERT OR REPLACE INTO key_grants (keyring, epoch, grantee, sender, wrapped, created_at)
        SELECT ?1, json_extract(value, '$.e'), ?2, ?1, json_extract(value, '$.w'), ?3 FROM json_each(?4)`)
        .bind(aid, row.created_by, now, JSON.stringify(grants.map((g) => ({ e: g.epoch, w: g.wrapped })))),
    ], async () => {
      if (await membershipOf(env, aid)) throw coded(409, 'You are already in a household', 'IN_HOUSEHOLD');
      if (!(await env.DB.prepare('SELECT 1 FROM sessions WHERE token_hash = ?1').bind(tokenHash).first())) throw new HttpError(401, 'Not signed in');
      throw INVITE_INVALID();
    });
    return ok({ ok: true, state: 'accepted' });
  }

  if (inv && inv[2] === 'decline' && M === 'POST') {
    await rateLimit(env, 'hacc:' + aid, H.rate.accept, now);
    const b = await readObject(request, H.smallBody);
    const row = await validInvite(env, inv[1], b.token, now);
    const r = await env.DB.prepare("UPDATE household_invites SET state = 'declined' WHERE id = ?1 AND state = 'open' AND token_hash = ?2").bind(row.id, row.token_hash).run();
    if (!r.meta.changes) throw INVITE_INVALID();
    return ok({ ok: true });
  }

  if (inv && inv[2] === 'reject' && M === 'POST') {
    await manage();
    const m = await asOwner();
    const r = await env.DB.batch([
      env.DB.prepare("UPDATE household_invites SET state = 'rejected' WHERE id = ?1 AND household_id = ?2 AND state = 'accepted'").bind(inv[1], m.household_id),
      pruneGrants(env),
    ]);
    if (!r[0].meta.changes) throw coded(409, 'This invite is not waiting for a confirmation', 'INVITE_STATE');
    return ok({ ok: true });
  }

  if (inv && inv[2] === 'confirm' && M === 'POST') {
    await manage();
    const b = await readObject(request, H.body);
    const grants = grantList(b.grants);
    const m = await asOwner();
    await requireKeyAuth(env, account, b.keyAuth, ip, now);
    const hid = m.household_id;
    const row = await env.DB.prepare('SELECT * FROM household_invites WHERE id = ?1 AND household_id = ?2').bind(inv[1], hid).first();
    if (!row || row.state !== 'accepted' || !(row.accepted_at > now - H.acceptedTtlMs)) throw coded(409, 'This invite is not waiting for a confirmation', 'INVITE_STATE');
    const p = row.account_id;
    if (grants.some((g) => g.grantee !== p)) throw bad('grants: only to the person who accepted');
    const hh = await householdRow(env, hid);
    const need = [`hk:${hid}|${hh.hk_epoch}`, ...(row.role === 'owner' ? [`ok:${hid}|${hh.ok_epoch}`] : [])];
    const missingG = need.filter((x) => !grants.some((g) => `${g.keyring}|${g.epoch}` === x));
    if (missingG.length) throw coded(400, 'The new person needs the household keys', 'GRANTS_INCOMPLETE', { missing: missingG.map((x) => { const [keyring, e] = x.split('|'); return { keyring, epoch: Number(e), grantee: p }; }) });
    const data = JSON.stringify(grants.map((g) => ({ k: g.keyring, e: g.epoch, w: g.wrapped })));
    await guarded(env, [
      sessionLive(env, tokenHash),
      env.DB.prepare(`UPDATE household_invites SET state = 'confirmed' WHERE id = ?1 AND state = 'accepted' AND household_id = ?2
        AND EXISTS (SELECT 1 FROM household_members WHERE account_id = ?3 AND household_id = ?2 AND role = 'owner')
        AND NOT EXISTS (SELECT 1 FROM household_members WHERE account_id = ?4)
        AND EXISTS (SELECT 1 FROM accounts WHERE id = ?4) AND EXISTS (SELECT 1 FROM account_keys WHERE account_id = ?4)
        AND (SELECT COUNT(*) FROM household_members WHERE household_id = ?2) < ?5`).bind(row.id, hid, aid, p, H.maxAccounts),
      abortUnless(env),
      env.DB.prepare('INSERT INTO household_members (account_id, household_id, role, joined_at, added_by) VALUES (?1, ?2, ?3, ?4, ?5)').bind(p, hid, row.role, now, aid),
      env.DB.prepare(`INSERT OR IGNORE INTO key_grants (keyring, epoch, grantee, sender, wrapped, created_at)
        SELECT k, e, ?1, ?2, w, ?3 FROM (SELECT json_extract(value, '$.k') AS k, json_extract(value, '$.e') AS e, json_extract(value, '$.w') AS w FROM json_each(?4))
        WHERE ${ENT('k', '?1')} AND ${HOLDS('k', 'e', '?2')} AND e <= ${CUR('k')}`).bind(p, aid, now, data),
      // The new person holds hk (and, for an owner invite, ok) at the epochs current in this batch, not as read before.
      abortIf(env, `NOT EXISTS (SELECT 1 FROM key_grants WHERE keyring = ?1 AND grantee = ?2 AND epoch = ${CUR('?1')})`, `hk:${hid}`, p),
      ...(row.role === 'owner' ? [abortIf(env, `NOT EXISTS (SELECT 1 FROM key_grants WHERE keyring = ?1 AND grantee = ?2 AND epoch = ${CUR('?1')})`, `ok:${hid}`, p)] : []),
    ], async () => {
      await asOwner();
      if (await membershipOf(env, p)) throw coded(409, 'That person joined another household meanwhile', 'IN_HOUSEHOLD');
      const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM household_members WHERE household_id = ?1').bind(hid).first();
      if (n.n >= H.maxAccounts) throw coded(409, `A household has at most ${H.maxAccounts} people`, 'HOUSEHOLD_FULL');
      const st = await env.DB.prepare('SELECT state FROM household_invites WHERE id = ?1').bind(row.id).first();
      if (!st || st.state !== 'accepted') throw coded(409, 'This invite is not waiting for a confirmation', 'INVITE_STATE');
      const h2 = await householdRow(env, hid);
      if (h2.hk_epoch !== hh.hk_epoch) throw coded(409, 'The household keys changed meanwhile', 'EPOCH', { keyring: `hk:${hid}`, epoch: h2.hk_epoch });
      if (row.role === 'owner' && h2.ok_epoch !== hh.ok_epoch) throw coded(409, 'The household keys changed meanwhile', 'EPOCH', { keyring: `ok:${hid}`, epoch: h2.ok_epoch });
      throw coded(400, 'The new person needs the household keys you hold', 'GRANTS_INCOMPLETE');
    });
    return ok({ ok: true });
  }

  const mm = /^\/api\/household\/members\/([A-Za-z0-9_-]{22})(\/role)?$/.exec(path);
  if (mm && ((mm[2] && M === 'POST') || (!mm[2] && M === 'DELETE'))) {
    await manage();
    const target = mm[1];
    const b = await readObject(request, H.body);
    const m = await asOwner();
    await requireKeyAuth(env, account, b.keyAuth, ip, now);
    const hid = m.household_id;
    const members = await membersOf(env, hid);
    const t = members.find((x) => x.account_id === target);
    if (!t) throw coded(404, 'Not in this household', 'NOT_FOUND');
    const owners = members.filter((x) => x.role === 'owner');
    const rotations = rotationList(b.rotations);
    const hk = { kr: `hk:${hid}`, kind: 'hk', hid }, okr = { kr: `ok:${hid}`, kind: 'ok', hid };
    const accts = (except) => members.filter((x) => !except.includes(x.account_id)).map((x) => ({ kr: x.account_id, kind: 'acct', aid: x.account_id }));
    const guardOwner = `EXISTS (SELECT 1 FROM household_members WHERE account_id = ?3 AND household_id = ?2 AND role = 'owner')`;
    const ownersCount = `(SELECT COUNT(*) FROM household_members WHERE household_id = ?2 AND role = 'owner')`;
    let first, required = [], dueAcc = [], dueRings = [], after, extra = [];
    if (mm[2]) {
      const role = roleOf(b.role);
      if (role === t.role) return ok({ ok: true });
      after = members.map((x) => (x.account_id === target ? { ...x, role } : x));
      if (role === 'owner') {
        // Promote: only new grants (ok and every account keyring, from the acting owner; the rest by grant repair).
        const grants = grantList(b.grants);
        if (grants.some((g) => g.grantee !== target)) throw bad('grants: only to the person promoted');
        first = env.DB.prepare(`UPDATE household_members SET role = 'owner' WHERE account_id = ?1 AND household_id = ?2 AND role = 'member' AND ${guardOwner}`).bind(target, hid, aid);
        if (rotations.length) throw bad('A promotion needs no rotations');
        extra = grants.length ? [env.DB.prepare(`INSERT OR IGNORE INTO key_grants (keyring, epoch, grantee, sender, wrapped, created_at)
          SELECT k, e, ?1, ?2, w, ?3 FROM (SELECT json_extract(value, '$.k') AS k, json_extract(value, '$.e') AS e, json_extract(value, '$.w') AS w FROM json_each(?4))
          WHERE ${ENT('k', '?1')} AND ${HOLDS('k', 'e', '?2')} AND e <= ${CUR('k')}`).bind(target, aid, now, JSON.stringify(grants.map((g) => ({ k: g.keyring, e: g.epoch, w: g.wrapped }))))] : [];
      } else {
        if (owners.length <= 1) throw LAST_OWNER();
        first = env.DB.prepare(`UPDATE household_members SET role = 'member', mute_nudges = 0 WHERE account_id = ?1 AND household_id = ?2 AND role = 'owner' AND ${guardOwner} AND ${ownersCount} > 1`).bind(target, hid, aid);
        if (target === aid) {
          // Demoting yourself: you lose the owner key, so you can't make its next epoch: due for the remaining owners.
          dueRings = ['ok']; dueAcc = members.filter((x) => x.account_id !== aid).map((x) => x.account_id);
        } else required = [okr, ...accts([target])];
      }
    } else {
      if (target === aid) throw bad('Use leave to leave the household');
      after = members.filter((x) => x.account_id !== target);
      first = env.DB.prepare(`DELETE FROM household_members WHERE account_id = ?1 AND household_id = ?2 AND role = ?4 AND ${guardOwner}
        AND (role = 'member' OR ${ownersCount} > 1)`).bind(target, hid, aid, t.role);
      if (t.role === 'member') { required = [hk]; dueAcc = [target]; } else { required = [hk, okr, ...accts([target])]; dueAcc = [target]; }
    }
    const rotStmts = await requiredRotations(env, rotations, required, after, aid, now);
    await guarded(env, [
      sessionLive(env, tokenHash), first, abortUnless(env), ...extra, ...rotStmts, ...dueStatements(env, dueAcc, dueRings, hid),
      ...(mm[2] ? [] : [env.DB.prepare("UPDATE household_invites SET state = 'revoked' WHERE household_id = ?1 AND created_by = ?2 AND state IN ('open', 'accepted')").bind(hid, target)]),
      pruneGrants(env),
      env.DB.prepare('DELETE FROM household_devices WHERE NOT EXISTS (SELECT 1 FROM household_members m WHERE m.account_id = household_devices.account_id)'),
    ], async () => {
      await asOwner();
      const now2 = await membersOf(env, hid);
      const t2 = now2.find((x) => x.account_id === target);
      if (!t2) throw coded(404, 'Not in this household', 'NOT_FOUND');
      if (now2.filter((x) => x.role === 'owner').length <= 1 && t2.role === 'owner') throw LAST_OWNER();
    });
    return ok({ ok: true });
  }

  if (path === '/api/household/leave' && M === 'POST') {
    await manage();
    const b = await readObject(request, H.body);
    const rotations = rotationList(b.rotations);
    const m = await membershipOf(env, aid);
    if (!m) throw NOT_IN();
    // Members can't leave: only an owner removes them (#165, user 2026-12-09).
    if (m.role !== 'owner') throw coded(403, 'Only an owner can remove you from the household', 'MEMBER_CANNOT_LEAVE');
    await requireKeyAuth(env, account, b.keyAuth, ip, now);
    const hid = m.household_id;
    const members = await membersOf(env, hid);
    const owners = members.filter((x) => x.role === 'owner');
    const others = members.filter((x) => x.account_id !== aid);
    if (!others.length) {
      // The last person leaving = deleting the household (nobody else loses anything).
      const hh = await householdRow(env, hid);
      await guarded(env, [
        sessionLive(env, tokenHash),
        sameMembers(env, hid, members),
        ...deleteHouseholdStatements(env, hh, members),
      ], async () => { throw coded(409, 'The household changed meanwhile – try again', 'CHANGED'); });
      return ok({ ok: true, deleted: true });
    }
    if (m.role === 'owner' && owners.length === 1) throw LAST_OWNER();
    const after = others;
    const required = [{ kr: aid, kind: 'acct', aid }];
    const rotStmts = await requiredRotations(env, rotations, required, after, aid, now);
    const dueAcc = m.role === 'owner' ? others.map((x) => x.account_id) : [];
    const dueRings = m.role === 'owner' ? ['hk', 'ok'] : ['hk'];
    await guarded(env, [
      sessionLive(env, tokenHash),
      env.DB.prepare(`DELETE FROM household_members WHERE account_id = ?1 AND household_id = ?2 AND role = ?3
        AND (role = 'member' OR (SELECT COUNT(*) FROM household_members WHERE household_id = ?2 AND role = 'owner') > 1)`).bind(aid, hid, m.role),
      abortUnless(env),
      ...rotStmts,
      ...dueStatements(env, dueAcc, dueRings, hid),
      env.DB.prepare("UPDATE household_invites SET state = 'revoked' WHERE household_id = ?1 AND created_by = ?2 AND state IN ('open', 'accepted')").bind(hid, aid),
      pruneGrants(env),
      env.DB.prepare('DELETE FROM household_devices WHERE NOT EXISTS (SELECT 1 FROM household_members m WHERE m.account_id = household_devices.account_id)'),
    ], async () => {
      const now2 = await membersOf(env, hid);
      const me = now2.find((x) => x.account_id === aid);
      if (!me) throw NOT_IN();
      if (me.role === 'owner' && now2.filter((x) => x.role === 'owner').length <= 1) throw LAST_OWNER();
    });
    return ok({ ok: true });
  }

  if (path === '/api/household' && M === 'DELETE') {
    await manage();
    const b = await readObject(request, H.smallBody);
    const m = await asOwner();
    await strongConfirm(env, account, b, ip, now);
    const hh = await householdRow(env, m.household_id);
    const members = await membersOf(env, m.household_id);
    await guarded(env, [
      sessionLive(env, tokenHash),
      env.DB.prepare(`DELETE FROM households WHERE id = ?1 AND EXISTS (SELECT 1 FROM household_members WHERE account_id = ?2 AND household_id = ?1 AND role = 'owner')
        AND ${SAME_MEMBERS('?1', '?3')}`).bind(hh.id, aid, memberSet(members)),
      abortUnless(env),
      ...deleteHouseholdStatements(env, hh, members),
    ], async () => { await asOwner(); });
    return ok({ ok: true });
  }

  if (path === '/api/household/rotate' && M === 'POST') {
    await keysRate();
    const b = await readObject(request, H.body);
    const k = keyringOf(b.keyring);
    const fromEpoch = epochOf(b.fromEpoch, 'fromEpoch');
    const rot = { keyring: k.kr, fromEpoch, grants: grantList(b.grants, { withKeyring: false, withEpoch: false }) };
    const hid = k.kind === 'acct' ? (await membershipOf(env, k.aid))?.household_id : k.hid;
    const members = hid ? await membersOf(env, hid) : [];
    const st = await keyringState(env, k);
    if (!st) throw NOT_IN();
    const ent = k.kind === 'acct' && !hid ? [k.aid] : entitledSet(k, members);
    if (!ent.includes(aid)) throw coded(403, 'You don’t hold these keys', 'NOT_ENTITLED');
    if (st.epoch !== fromEpoch) throw coded(409, 'Someone else changed the keys first', 'EPOCH', { keyring: k.kr, epoch: st.epoch });
    // Your own keys outside a household: only while a rotation is due (after leaving or a removal), never at will.
    if (!hid && !st.rotateDue) throw coded(409, 'No new keys are needed', 'ROTATE_NOT_DUE');
    await requireKeyAuth(env, account, b.keyAuth, ip, now);
    const memberGuard = hid
      ? sameMembers(env, hid, members)
      : abortIf(env, 'EXISTS (SELECT 1 FROM household_members WHERE account_id = ?1) OR NOT EXISTS (SELECT 1 FROM accounts WHERE id = ?1 AND rotate_due IS NOT NULL)', k.aid);
    await guarded(env, [sessionLive(env, tokenHash), memberGuard, ...rotationStatements(env, k, rot, ent, aid, now), pruneGrants(env, [k.kr])], async () => {
      const s2 = await keyringState(env, k);
      if (s2 && s2.epoch !== fromEpoch) throw coded(409, 'Someone else changed the keys first', 'EPOCH', { keyring: k.kr, epoch: s2.epoch });
    });
    return ok({ epoch: fromEpoch + 1 });
  }

  return null;
}

/** An invite usable by its link holder (open, unexpired, the token matches), or one 403 INVITE_INVALID for every bad case. */
async function validInvite(env, id, token, now) {
  let given;
  try { given = b32(token, 'token'); } catch { throw INVITE_INVALID(); }
  const hash = await sha256b64(b64urlDecode(given));
  // The inviter must still be an owner of that household (a demoted or removed owner's links stop working).
  const row = await env.DB.prepare(`SELECT i.*, (SELECT role FROM household_members m WHERE m.account_id = i.created_by AND m.household_id = i.household_id) AS inviter_role
    FROM household_invites i WHERE i.id = ?1`).bind(id).first();
  const good = !!row && timingSafeEqual(row.token_hash, hash);
  if (!good || row.state !== 'open' || !(row.expires_at > now) || row.inviter_role !== 'owner') throw INVITE_INVALID();
  return row;
}

/**
 * Household ?1 may bring new accounts (decision 2026-12-07, "Only your households"): one of its owners has an account
 * of the server owner's own (not made with an invite code or a household invite: accounts.invited = 0).
 */
export const SIGNUP_OWNER = `SELECT 1 FROM household_members so JOIN accounts sa ON sa.id = so.account_id
  WHERE so.household_id = ?1 AND so.role = 'owner' AND sa.invited = 0`;
export const SIGNUP_NOT_ALLOWED = () => coded(403, 'This household can only add people who already have an account', 'INVITE_SIGNUP_NOT_ALLOWED');
/** A sign-up through a household invite link (`X-Household-Invite: <id>.<token>`): the invite row, or 403. */
export async function signupInvite(env, header, now, recheck = null) {
  if (recheck) {
    const r = await env.DB.prepare('SELECT household_id FROM household_invites WHERE id = ?1').bind(recheck).first();
    if (r && !(await env.DB.prepare(SIGNUP_OWNER).bind(r.household_id).first())) throw SIGNUP_NOT_ALLOWED();
    return null;
  }
  const m = /^([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(String(header || ''));
  if (!m) throw INVITE_INVALID();
  const row = await validInvite(env, m[1], m[2], now);
  if (row.signup_account) throw INVITE_INVALID();
  if (!(await env.DB.prepare(SIGNUP_OWNER).bind(row.household_id).first())) throw SIGNUP_NOT_ALLOWED();
  return row;
}

/** Daily purge: invites 30 days after expiry, pending grants of acceptances never confirmed, grants nobody may use. */
export async function purgeHousehold(env, now) {
  await env.DB.batch([
    env.DB.prepare("UPDATE household_invites SET state = 'rejected' WHERE state = 'accepted' AND accepted_at < ?1").bind(now - H.acceptedTtlMs),
    env.DB.prepare('DELETE FROM household_invites WHERE expires_at < ?1').bind(now - H.invitePurgeMs),
    pruneGrants(env),
    // Grants of epochs before the current one with no rows and no files of that epoch left.
    env.DB.prepare(`DELETE FROM key_grants WHERE epoch < ${CUR('key_grants.keyring')} AND (
      CASE WHEN substr(keyring, 1, 3) IN ('hk:', 'ok:') THEN NOT EXISTS (SELECT 1 FROM records r JOIN hh_spaces s ON s.id = r.account_id
             WHERE s.household_id = substr(key_grants.keyring, 4) AND s.keyring = key_grants.keyring AND r.epoch = key_grants.epoch)
           ELSE NOT EXISTS (SELECT 1 FROM records r WHERE r.account_id = key_grants.keyring AND r.epoch = key_grants.epoch AND r.private = 0)
            AND NOT EXISTS (SELECT 1 FROM files f WHERE f.account_id = key_grants.keyring AND f.epoch = key_grants.epoch) END)`),
  ]);
}
