// Households (docs/sync/households-server.md, household-api.md). The server enforces who may read and write which space
// and the membership rules. Every membership change is ONE D1 batch whose first statement is guarded in SQL; when the guard doesn't apply,
// `abortUnless` fails the batch, so nothing of it is written, and the request is diagnosed again for a precise 409.
import { b64urlDecode, b64urlEncode } from './b64.js';
import { HttpError, json, readObject, rateLimit, randomId, timingSafeEqual } from './util.js';
import { authSession, strongConfirm, b64Exact, passwordCols, key32, googleIdentity, googleOnly } from './account.js';
import { watchRoute } from './watch.js';
import { noticesRoute } from './notices.js';

export const HH_LIMITS = {
  maxAccounts: 12,                   // accounts per household
  maxOpenInvites: 10,
  inviteTtlMs: 7 * 86400000,         // an invite link works for 7 days
  acceptedTtlMs: 7 * 86400000,       // an accepted invite can be confirmed for 7 days after acceptance
  invitePurgeMs: 30 * 86400000,      // invites are deleted 30 days after they expired
  body: 192 * 1024,
  smallBody: 8 * 1024,
  space: {                           // per household space: records (tombstones included) / blob characters
    items: { maxRecords: 5000, maxBytes: 10 * 1024 * 1024 },
    done: { maxRecords: 200000, maxBytes: 50 * 1024 * 1024 },
    owners: { maxRecords: 2000, maxBytes: 2 * 1024 * 1024 },
  },
  rate: {                            // per hour unless 'd:' (per UTC day)
    manage: 120,                     // per account: create, invites, role, remove, leave, delete
    read: 1200,                      // per account: GET /api/household (each household sync cycle)
    invitesPerDay: 20,               // per household
    accept: 20,                      // per account: accept / decline
    peek: 30,                        // per IP
    resetPerDay: 10,                 // per household: an owner resets someone's password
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
const id22 = (v, name) => { if (!isId(v)) throw bad(`Invalid ${name}`); return v; };
const b32 = (v, name) => b64Exact(v, 32, name);
const roleOf = (v) => { if (v !== 'owner' && v !== 'member') throw bad('role must be owner or member'); return v; };
function nameOf(v) {
  const s = typeof v === 'string' ? v.trim() : v === undefined ? '' : null;
  if (s === null || s.length > 40 || /[\u0000-\u001f\u007f]/.test(s)) throw bad('name must be at most 40 characters');
  return s;
}
/** A keyring name → { kr, kind: 'acct' | 'hk' | 'ok', aid?, hid? } (watches still name the space they are about this way). */
export function keyringOf(v) {
  if (isId(v)) return { kr: v, kind: 'acct', aid: v };
  const m = typeof v === 'string' ? /^(hk|ok):([A-Za-z0-9_-]{22})$/.exec(v) : null;
  if (!m) throw bad('Invalid keyring');
  return { kr: v, kind: m[1], hid: m[2] };
}
async function sha256b64(bytes) { return b64urlEncode(await crypto.subtle.digest('SHA-256', bytes)); }

// ---------- SQL fragments (K, W: SQL expressions for keyring, account) ----------
/** W is entitled to keyring K right now. */
export const ENT = (K, W) => `(CASE
  WHEN substr(${K}, 1, 3) = 'hk:' THEN EXISTS (SELECT 1 FROM household_members em WHERE em.account_id = ${W} AND em.household_id = substr(${K}, 4))
  WHEN substr(${K}, 1, 3) = 'ok:' THEN EXISTS (SELECT 1 FROM household_members em WHERE em.account_id = ${W} AND em.household_id = substr(${K}, 4) AND em.role = 'owner')
  ELSE (${W} = ${K} AND EXISTS (SELECT 1 FROM accounts ea WHERE ea.id = ${K}))
    OR EXISTS (SELECT 1 FROM household_members eo JOIN household_members et ON et.household_id = eo.household_id
               WHERE eo.account_id = ${W} AND eo.role = 'owner' AND et.account_id = ${K}) END)`;
/** Makes the whole batch fail (and roll back) unless the previous statement changed a row. */
const abortUnless = (env) => env.DB.prepare("INSERT INTO meta (key, value) SELECT 'hh-abort', NULL WHERE changes() = 0");
/** Makes the whole batch fail when `cond` (SQL over ?1..) holds. */
const abortIf = (env, cond, ...args) => env.DB.prepare(`INSERT INTO meta (key, value) SELECT 'hh-abort', NULL WHERE ${cond}`).bind(...args);
const sessionLive = (env, tokenHash) => abortIf(env, 'NOT EXISTS (SELECT 1 FROM sessions WHERE token_hash = ?1)', tokenHash);
/** SQL (order-independent): household H's members are exactly the JSON list J of "account_id:role". */
const SAME_MEMBERS = (H, J) => `((SELECT COUNT(*) FROM household_members WHERE household_id = ${H}) = json_array_length(${J})
  AND NOT EXISTS (SELECT 1 FROM json_each(${J}) sj WHERE NOT EXISTS (SELECT 1 FROM household_members sm
    WHERE sm.household_id = ${H} AND sm.account_id || ':' || sm.role = sj.value)))`;
/** The JSON list SAME_MEMBERS compares with, from member rows read before. */
const memberSet = (members) => JSON.stringify(members.map((m) => `${m.account_id}:${m.role}`));
/** Makes the batch fail unless household hid's members are exactly `members` (same accounts, same roles). */
export const sameMembers = (env, hid, members) => abortIf(env, `NOT ${SAME_MEMBERS('?1', '?2')}`, hid, memberSet(members));
const isAbort = (e) => /NOT NULL constraint failed: meta\.value/i.test(String(e?.message || e));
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
/** Whom a "did it for you" names: the sender, or the helper an owner says did it (`b.by`). m: the sender's membership. */
export async function doerNamed(env, m, b, aid) {
  if (b.by === undefined || b.by === aid) return aid;
  if (b.kind !== 'dofor' || typeof b.by !== 'string' || !ID.test(b.by) || b.by === b.to) throw bad('Invalid by');
  if (m.role !== 'owner') throw coded(403, 'Only owners can say who else did it', 'NOT_OWNER');
  const there = await env.DB.prepare('SELECT 1 FROM household_members WHERE account_id = ?1 AND household_id = ?2').bind(b.by, m.household_id).first();
  if (!there) throw coded(404, 'That person isn’t in your household', 'NOT_IN_HOUSEHOLD');
  return b.by;
}
async function membersOf(env, hid) {
  return (await env.DB.prepare(
    `SELECT m.account_id, m.role, m.joined_at, a.username, a.display_name, a.google_sub IS NOT NULL AS google,
       (SELECT i.name FROM household_invites i WHERE i.account_id = m.account_id AND i.household_id = m.household_id AND i.state = 'confirmed' ORDER BY i.created_at DESC LIMIT 1) AS invite_name
       FROM household_members m JOIN accounts a ON a.id = m.account_id WHERE m.household_id = ?1 ORDER BY m.joined_at, m.account_id`,
  ).bind(hid).all()).results;
}
const householdRow = (env, hid) => env.DB.prepare('SELECT * FROM households WHERE id = ?1').bind(hid).first();
// ---------- space access (used by sync.js) ----------
/**
 * Resolve `?space=` for the signed-in account, or throw 403 NOT_IN_HOUSEHOLD (the same for unknown spaces).
 */
export async function resolveSpace(env, account, space, { needMember = false } = {}) {
  const own = space === null || space === undefined || space === '' || space === account.id;
  if (own) {
    const member = needMember ? await membershipOf(env, account.id) : undefined;
    return { id: account.id, kind: 'own', table: 'accounts', keyring: account.id, target: account, canWrite: true, writer: null, member };
  }
  if (!isId(space)) throw NOT_IN();
  const [me, tgt, sp] = await env.DB.batch([
    env.DB.prepare('SELECT household_id, role FROM household_members WHERE account_id = ?1').bind(account.id),
    env.DB.prepare('SELECT a.*, m.household_id AS hh FROM accounts a JOIN household_members m ON m.account_id = a.id WHERE a.id = ?1').bind(space),
    env.DB.prepare('SELECT id, kind, household_id FROM hh_spaces WHERE id = ?1').bind(space),
  ]);
  const m = me.results[0];
  if (!m) throw NOT_IN();
  const t = tgt.results[0];
  if (t) {
    if (m.role !== 'owner' || t.hh !== m.household_id) throw NOT_IN();
    return { id: space, kind: 'acct', table: 'accounts', keyring: space, target: t, canWrite: true, writer: account.id, hid: m.household_id, member: m };
  }
  const s = sp.results[0];
  if (!s || s.household_id !== m.household_id) throw NOT_IN();
  if (s.kind === 'owners' && m.role !== 'owner') throw NOT_IN();
  const ring = s.kind === 'owners' ? 'ok' : 'hk';
  return {
    id: space, kind: s.kind, table: 'hh_spaces', keyring: `${ring}:${s.household_id}`,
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
/** After a guarded write wrote nothing: why (401 / 403 / 409), else null. */
export async function whyWriteFailed(env, account, sp, tokenHash) {
  if (!(await env.DB.prepare('SELECT 1 FROM sessions WHERE token_hash = ?1').bind(tokenHash).first())) return new HttpError(401, 'Not signed in');
  let now;
  try { now = await resolveSpace(env, account, sp.kind === 'own' ? null : sp.id, { needMember: true }); } catch (e) { return e; }
  if (!now.canWrite) return NOT_IN();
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
  const out = {
    id: hid, createdAt: hh.created_at, role: m.role,
    spaces: { items: hh.items_space, done: hh.done_space, ...(owner ? { owners: hh.owners_space } : {}) },
    members: members.map((x) => ({ accountId: x.account_id, username: x.username, displayName: x.display_name || null, inviteName: x.display_name ? null : (x.invite_name || null), role: x.role, joinedAt: x.joined_at, ...(owner ? { google: !!x.google } : {}) })),
  };
  if (owner) {
    const inv = (await env.DB.prepare(
      `SELECT i.*, a.username, a.display_name FROM household_invites i LEFT JOIN accounts a ON a.id = i.account_id
        WHERE i.household_id = ?1 AND ((i.state = 'open' AND i.expires_at > ?2) OR (i.state = 'accepted' AND i.accepted_at > ?3)) ORDER BY i.created_at`,
    ).bind(hid, now, now - H.acceptedTtlMs).all()).results;
    out.invites = inv.map((i) => ({
      id: i.id, role: i.role, name: i.name, state: i.state, createdAt: i.created_at, expiresAt: i.expires_at,
      accountId: i.state === 'accepted' ? i.account_id : null, username: i.state === 'accepted' ? i.username || null : null, displayName: i.state === 'accepted' ? i.display_name || null : null,
    }));
  }
  return out;
}

// ---------- statements shared by membership changes ----------
function deleteHouseholdStatements(env, hh, members) {
  const spaces = JSON.stringify([hh.items_space, hh.done_space, hh.owners_space]);
  return [
    env.DB.prepare('DELETE FROM records WHERE account_id IN (SELECT value FROM json_each(?1))').bind(spaces),
    env.DB.prepare('DELETE FROM hh_spaces WHERE household_id = ?1').bind(hh.id),
    env.DB.prepare('DELETE FROM household_invites WHERE household_id = ?1').bind(hh.id),
    env.DB.prepare('DELETE FROM watches WHERE household_id = ?1').bind(hh.id),
    env.DB.prepare('DELETE FROM hh_reminders WHERE household_id = ?1').bind(hh.id),
    env.DB.prepare('DELETE FROM hh_reminder_items WHERE household_id = ?1').bind(hh.id),
    env.DB.prepare('DELETE FROM hh_reminder_done WHERE household_id = ?1').bind(hh.id),
    env.DB.prepare('DELETE FROM household_members WHERE household_id = ?1').bind(hh.id),
    env.DB.prepare('DELETE FROM households WHERE id = ?1').bind(hh.id),
    env.DB.prepare('DELETE FROM household_devices WHERE NOT EXISTS (SELECT 1 FROM household_members m WHERE m.account_id = household_devices.account_id)'),
  ];
}

/**
 * Statements an account delete needs. A last owner with others in the household → 409 LAST_OWNER, unless
 * `deleteHousehold` (the friend delete). Also returns `guard`: statements to put FIRST in the batch.
 */
export async function accountDeleteStatements(env, aid, { deleteHousehold = false } = {}) {
  const m = await membershipOf(env, aid);
  const tail = [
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
  return { guard, stmts: [env.DB.prepare('DELETE FROM household_members WHERE account_id = ?1').bind(aid), ...tail] };
}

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
    const inviter = await env.DB.prepare('SELECT id, username, display_name FROM accounts WHERE id = ?1').bind(row.created_by).first();
    if (!inviter) throw INVITE_INVALID();
    return ok({ role: row.role, name: row.name, inviter: { accountId: inviter.id, username: inviter.username, displayName: inviter.display_name || null }, expiresAt: row.expires_at });
  }

  const { tokenHash, account } = await authSession(request, env, now);
  const aid = account.id;
  const manage = () => rateLimit(env, 'hh:' + aid, H.rate.manage, now);
  const read = () => rateLimit(env, 'hhr:' + aid, H.rate.read, now);
  if (path === '/api/household/notices') return noticesRoute({ request, env, now, account, ok });
  if (/^\/api\/household\/(watches|watched|watchers|events|nudge|nudge\/mute|assign|device|reminders|thanks)$/.test(path)) return watchRoute({ request, env, now, path, ip, account, ok });
  /** The caller's membership as an owner (403 NOT_IN_HOUSEHOLD otherwise). */
  const asOwner = async () => {
    const m = await membershipOf(env, aid);
    if (!m || m.role !== 'owner') throw NOT_IN();
    return m;
  };

  if (path === '/api/household' && M === 'GET') {
    await read();
    return ok({ household: await householdView(env, account, now) });
  }

  if (path === '/api/household' && M === 'POST') {
    await manage();
    const b = await readObject(request, H.body);
    const hid = id22(b.id, 'id');
    if (await membershipOf(env, aid)) throw coded(409, 'You are already in a household', 'IN_HOUSEHOLD');
    const max = Number(env.MAX_HOUSEHOLDS) > 0 ? Number(env.MAX_HOUSEHOLDS) : Number(env.MAX_ACCOUNTS) > 0 ? Number(env.MAX_ACCOUNTS) : 10;
    const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM households').first();
    if (n >= max) throw new HttpError(503, 'Household limit reached');
    const items = randomId(16), done = randomId(16), owners = randomId(16);
    await guarded(env, [
      sessionLive(env, tokenHash),
      env.DB.prepare(`INSERT INTO households (id, created_by, created_at, updated_at, items_space, done_space, owners_space)
        SELECT ?1, ?2, ?3, ?3, ?4, ?5, ?6 WHERE NOT EXISTS (SELECT 1 FROM household_members WHERE account_id = ?2)
          AND NOT EXISTS (SELECT 1 FROM households WHERE id = ?1)`)
        .bind(hid, aid, now, items, done, owners),
      abortUnless(env),
      env.DB.prepare("INSERT INTO household_members (account_id, household_id, role, joined_at, added_by) VALUES (?1, ?2, 'owner', ?3, NULL)").bind(aid, hid, now),
      env.DB.prepare(`INSERT INTO hh_spaces (id, household_id, kind, keyring, updated_at) VALUES (?1, ?4, 'items', ?5, ?7), (?2, ?4, 'done', ?5, ?7), (?3, ?4, 'owners', ?6, ?7)`)
        .bind(items, done, owners, hid, `hk:${hid}`, `ok:${hid}`, now),
    ], async () => {
      if (await membershipOf(env, aid)) throw coded(409, 'You are already in a household', 'IN_HOUSEHOLD');
      if (await householdRow(env, hid)) throw coded(409, 'That household id is taken: try again', 'ID_TAKEN');
      throw new HttpError(401, 'Not signed in');
    });
    return ok({ household: await householdView(env, account, now) }, 201);
  }

  if (path === '/api/household/invites' && M === 'POST') {
    await manage();
    const b = await readObject(request, H.smallBody);
    const role = roleOf(b.role), name = nameOf(b.name), tokenHashB = b32(b.tokenHash, 'tokenHash');
    const m = await asOwner();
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
    const r = await env.DB.prepare("UPDATE household_invites SET state = 'revoked' WHERE id = ?1 AND household_id = ?2 AND state IN ('open', 'accepted')").bind(inv[1], m.household_id).run();
    if (!r.meta.changes) throw coded(404, 'No such open invite', 'NOT_FOUND');
    return ok({ ok: true });
  }

  if (inv && inv[2] === 'accept' && M === 'POST') {
    await rateLimit(env, 'hacc:' + aid, H.rate.accept, now);
    const b = await readObject(request, H.smallBody);
    const row = await validInvite(env, inv[1], b.token, now);
    if (await membershipOf(env, aid)) throw coded(409, 'You are already in a household', 'IN_HOUSEHOLD');
    if (row.created_by === aid) throw INVITE_INVALID();
    await guarded(env, [
      sessionLive(env, tokenHash),
      env.DB.prepare(`UPDATE household_invites SET state = 'accepted', account_id = ?2, accepted_at = ?3
        WHERE id = ?1 AND state = 'open' AND expires_at > ?3 AND token_hash = ?4 AND NOT EXISTS (SELECT 1 FROM household_members WHERE account_id = ?2)`)
        .bind(row.id, aid, now, row.token_hash),
      abortUnless(env),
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
    const r = await env.DB.prepare("UPDATE household_invites SET state = 'rejected' WHERE id = ?1 AND household_id = ?2 AND state = 'accepted'").bind(inv[1], m.household_id).run();
    if (!r.meta.changes) throw coded(409, 'This invite is not waiting for a confirmation', 'INVITE_STATE');
    return ok({ ok: true });
  }

  if (inv && inv[2] === 'confirm' && M === 'POST') {
    await manage();
    const m = await asOwner();
    const hid = m.household_id;
    const row = await env.DB.prepare('SELECT * FROM household_invites WHERE id = ?1 AND household_id = ?2').bind(inv[1], hid).first();
    if (!row || row.state !== 'accepted' || !(row.accepted_at > now - H.acceptedTtlMs)) throw coded(409, 'This invite is not waiting for a confirmation', 'INVITE_STATE');
    const p = row.account_id;
    await guarded(env, [
      sessionLive(env, tokenHash),
      env.DB.prepare(`UPDATE household_invites SET state = 'confirmed' WHERE id = ?1 AND state = 'accepted' AND household_id = ?2
        AND EXISTS (SELECT 1 FROM household_members WHERE account_id = ?3 AND household_id = ?2 AND role = 'owner')
        AND NOT EXISTS (SELECT 1 FROM household_members WHERE account_id = ?4)
        AND EXISTS (SELECT 1 FROM accounts WHERE id = ?4)
        AND (SELECT COUNT(*) FROM household_members WHERE household_id = ?2) < ?5`).bind(row.id, hid, aid, p, H.maxAccounts),
      abortUnless(env),
      env.DB.prepare('INSERT INTO household_members (account_id, household_id, role, joined_at, added_by) VALUES (?1, ?2, ?3, ?4, ?5)').bind(p, hid, row.role, now, aid),
    ], async () => {
      await asOwner();
      if (await membershipOf(env, p)) throw coded(409, 'That person joined another household meanwhile', 'IN_HOUSEHOLD');
      const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM household_members WHERE household_id = ?1').bind(hid).first();
      if (n.n >= H.maxAccounts) throw coded(409, `A household has at most ${H.maxAccounts} people`, 'HOUSEHOLD_FULL');
      const st = await env.DB.prepare('SELECT state FROM household_invites WHERE id = ?1').bind(row.id).first();
      if (!st || st.state !== 'accepted') throw coded(409, 'This invite is not waiting for a confirmation', 'INVITE_STATE');
      if (!(await env.DB.prepare('SELECT 1 FROM accounts WHERE id = ?1').bind(p).first())) throw INVITE_INVALID();
    });
    return ok({ ok: true });
  }

  const mm = /^\/api\/household\/members\/([A-Za-z0-9_-]{22})(\/role)?$/.exec(path);
  if (mm && ((mm[2] && M === 'POST') || (!mm[2] && M === 'DELETE'))) {
    await manage();
    const target = mm[1];
    const b = await readObject(request, H.smallBody);
    const m = await asOwner();
    const hid = m.household_id;
    const members = await membersOf(env, hid);
    const t = members.find((x) => x.account_id === target);
    if (!t) throw coded(404, 'Not in this household', 'NOT_FOUND');
    const owners = members.filter((x) => x.role === 'owner');
    const guardOwner = `EXISTS (SELECT 1 FROM household_members WHERE account_id = ?3 AND household_id = ?2 AND role = 'owner')`;
    const ownersCount = `(SELECT COUNT(*) FROM household_members WHERE household_id = ?2 AND role = 'owner')`;
    let first;
    if (mm[2]) {
      const role = roleOf(b.role);
      if (role === t.role) return ok({ ok: true });
      if (role === 'owner') {
        first = env.DB.prepare(`UPDATE household_members SET role = 'owner' WHERE account_id = ?1 AND household_id = ?2 AND role = 'member' AND ${guardOwner}`).bind(target, hid, aid);
      } else {
        if (owners.length <= 1) throw LAST_OWNER();
        first = env.DB.prepare(`UPDATE household_members SET role = 'member', mute_nudges = 0 WHERE account_id = ?1 AND household_id = ?2 AND role = 'owner' AND ${guardOwner} AND ${ownersCount} > 1`).bind(target, hid, aid);
      }
    } else {
      if (target === aid) throw bad('Use leave to leave the household');
      first = env.DB.prepare(`DELETE FROM household_members WHERE account_id = ?1 AND household_id = ?2 AND role = ?4 AND ${guardOwner}
        AND (role = 'member' OR ${ownersCount} > 1)`).bind(target, hid, aid, t.role);
    }
    await guarded(env, [
      sessionLive(env, tokenHash), first, abortUnless(env),
      ...(mm[2] ? [] : [env.DB.prepare("UPDATE household_invites SET state = 'revoked' WHERE household_id = ?1 AND created_by = ?2 AND state IN ('open', 'accepted')").bind(hid, target)]),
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

  // An owner sets a member's forgotten password; the member is signed out everywhere.
  const pw = /^\/api\/household\/members\/([A-Za-z0-9_-]{22})\/password$/.exec(path);
  if (pw && M === 'POST') {
    if (googleOnly(env)) throw coded(410, 'Passwords are off: link their Google instead', 'GOOGLE_ONLY');
    await manage();
    const target = pw[1];
    const b = await readObject(request, H.smallBody);
    const newAuthKey = key32(b.newAuthKey, 'newAuthKey'), pwSalt = key32(b.pwSalt, 'pwSalt');
    const m = await asOwner();
    if (target === aid) throw bad('Change your own password in Settings');
    const t = await env.DB.prepare('SELECT role FROM household_members WHERE account_id = ?1 AND household_id = ?2').bind(target, m.household_id).first();
    if (!t) throw coded(404, 'Not in this household', 'NOT_FOUND');
    // Never an owner: a co-owner can't take over another owner's account.
    if (t.role !== 'member') throw coded(403, 'Only a member’s password can be reset', 'NOT_A_MEMBER');
    await strongConfirm(env, account, b, ip, now);
    await rateLimit(env, 'd:hreset:' + m.household_id, H.rate.resetPerDay, now);
    const cols = await passwordCols(newAuthKey, pwSalt);
    const set = Object.keys(cols).map((c, i) => `${c} = ?${i + 4}`).join(', ');
    const inSame = `EXISTS (SELECT 1 FROM household_members o JOIN household_members x ON x.household_id = o.household_id
      WHERE o.account_id = ?2 AND o.role = 'owner' AND x.account_id = ?1 AND x.role = 'member')`;
    await guarded(env, [
      sessionLive(env, tokenHash),
      env.DB.prepare(`UPDATE accounts SET ${set}, updated_at = ?3 WHERE id = ?1 AND ${inSame}`).bind(target, aid, now, ...Object.values(cols)),
      abortUnless(env),
      env.DB.prepare('DELETE FROM sessions WHERE account_id = ?1').bind(target),
    ], async () => { await asOwner(); throw coded(404, 'Not in this household', 'NOT_FOUND'); });
    return ok({ ok: true });
  }

  // An owner links a member's Google account (or replaces a lost one): Google becomes the member's way in.
  const gl = /^\/api\/household\/members\/([A-Za-z0-9_-]{22})\/google$/.exec(path);
  if (gl && M === 'POST') {
    await manage();
    const target = gl[1];
    const b = await readObject(request, H.smallBody);
    const m = await asOwner();
    if (target === aid) throw bad('Link your own Google in Settings');
    const t = await env.DB.prepare('SELECT role FROM household_members WHERE account_id = ?1 AND household_id = ?2').bind(target, m.household_id).first();
    if (!t) throw coded(404, 'Not in this household', 'NOT_FOUND');
    // Co-owners too (Mick, Dec 12): either owner can link the other's Google. The owner's own Google proof is b.proof.
    await strongConfirm(env, account, { authKey: b.authKey, google: b.proof }, ip, now);
    await rateLimit(env, 'd:hreset:' + m.household_id, H.rate.resetPerDay, now);
    const subHash = await googleIdentity(env, b.google || {}, now);
    if (!subHash) throw coded(403, 'Google sign-in didn’t work – try again', 'GOOGLE_FAILED');
    if (account.google_sub === subHash) throw coded(409, 'That’s your own Google account. Sign in with theirs.', 'GOOGLE_IN_USE');
    const inSame = `EXISTS (SELECT 1 FROM household_members o JOIN household_members x ON x.household_id = o.household_id
      WHERE o.account_id = ?2 AND o.role = 'owner' AND x.account_id = ?1)`;
    const free = 'NOT EXISTS (SELECT 1 FROM accounts WHERE google_sub = ?3 AND id != ?1)';
    let r;
    try { r = await env.DB.prepare(`UPDATE accounts SET google_sub = ?3, updated_at = ?4 WHERE id = ?1 AND ${inSame} AND ${free}`).bind(target, aid, subHash, now).run(); } catch (e) {
      if (/UNIQUE/i.test(String(e?.message))) throw coded(409, 'That Google account is already linked to another account', 'GOOGLE_IN_USE');
      throw e;
    }
    if (!r.meta.changes) {
      if (await env.DB.prepare('SELECT 1 FROM accounts WHERE google_sub = ?1 AND id != ?2').bind(subHash, target).first()) throw coded(409, 'That Google account is already linked to another account', 'GOOGLE_IN_USE');
      throw coded(404, 'Not in this household', 'NOT_FOUND');
    }
    return ok({ ok: true });
  }

  if (path === '/api/household/leave' && M === 'POST') {
    await manage();
    const m = await membershipOf(env, aid);
    if (!m) throw NOT_IN();
    // Members can't leave: only an owner removes them (#165, user 2026-12-09).
    if (m.role !== 'owner') throw coded(403, 'Only an owner can remove you from the household', 'MEMBER_CANNOT_LEAVE');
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
    if (owners.length === 1) throw LAST_OWNER();
    await guarded(env, [
      sessionLive(env, tokenHash),
      env.DB.prepare(`DELETE FROM household_members WHERE account_id = ?1 AND household_id = ?2 AND role = ?3
        AND (role = 'member' OR (SELECT COUNT(*) FROM household_members WHERE household_id = ?2 AND role = 'owner') > 1)`).bind(aid, hid, m.role),
      abortUnless(env),
      env.DB.prepare("UPDATE household_invites SET state = 'revoked' WHERE household_id = ?1 AND created_by = ?2 AND state IN ('open', 'accepted')").bind(hid, aid),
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

  return null;
}

/** One 403 INVITE_INVALID for every bad case. */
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

/** Household ?1 may bring new accounts: one of its owners has an account of the server owner's own (accounts.invited = 0). */
export const SIGNUP_OWNER = `SELECT 1 FROM household_members so JOIN accounts sa ON sa.id = so.account_id
  WHERE so.household_id = ?1 AND so.role = 'owner' AND sa.invited = 0`;
export const SIGNUP_NOT_ALLOWED = () => coded(403, 'This household can only add people who already have an account', 'INVITE_SIGNUP_NOT_ALLOWED');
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

export async function purgeHousehold(env, now) {
  await env.DB.batch([
    env.DB.prepare("UPDATE household_invites SET state = 'rejected' WHERE state = 'accepted' AND accepted_at < ?1").bind(now - H.acceptedTtlMs),
    env.DB.prepare('DELETE FROM household_invites WHERE expires_at < ?1').bind(now - H.invitePurgeMs),
  ]);
}
