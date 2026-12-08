// Invite codes (backlog #35): the owner hands a friend a single-use code instead of the register key.
// The code is only ever shown once, at creation; the server keeps HMAC-SHA-256(REGISTER_KEY, code), so a
// copy of the database can't be used to guess codes offline (rotating the register key voids open codes).
import { deleteAccountStatements } from './account.js';
import { runAccountDelete, membershipOf } from './household.js';
import { HttpError, json, readObject, sha256Hex, timingSafeEqual, randomId, rateLimit, rateBump, rateCheck } from './util.js';

export const INVITE_LIMITS = {
  ttlMs: 30 * 86400000,       // an unused code expires after 30 days
  maxOpen: 50,                // most unused, unexpired codes at once
  smallBody: 2 * 1024,
  codeChars: 8,               // 8 × 5 bits = 40 bits of entropy
  rate: { owner: 120, ownerFail: 10, check: 20 }, // per hour, per IP
};
const L = INVITE_LIMITS;
// 32 symbols, no 0/O/1/I, so a code can be read aloud or typed from a screenshot.
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const CODE_RE = /^[2-9A-HJ-NP-Z]{8}$/;
const INVALID = 'Invalid or expired invite code';

/** A fresh random code like "7K3Q-X9PM" (rejection-free: 256 % 32 = 0). */
export function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(L.codeChars));
  const s = [...bytes].map((b) => ALPHABET[b & 31]).join('');
  return s.slice(0, 4) + '-' + s.slice(4);
}
/** Canonical form of what a person typed ("7k3q x9pm" → "7K3QX9PM"), or null if it can't be a code. */
export function normCode(v) {
  if (typeof v !== 'string' || v.length > 40) return null;
  const s = v.toUpperCase().replace(/[\s-]+/g, '');
  return CODE_RE.test(s) ? s : null;
}
export async function codeHash(env, norm) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(env.REGISTER_KEY)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('invite:' + norm));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The hash of a usable code, or 403 (one message for unknown, used, revoked and expired). */
export async function findInvite(env, raw, now) {
  const norm = normCode(raw);
  if (!norm) throw new HttpError(403, INVALID);
  const hash = await codeHash(env, norm);
  const row = await env.DB.prepare('SELECT 1 AS ok FROM invites WHERE code_hash = ?1 AND used_at IS NULL AND revoked = 0 AND expires_at > ?2').bind(hash, now).first();
  if (!row) throw new HttpError(403, INVALID);
  return hash;
}

/** Owner calls need X-Register-Key. Failures are counted separately (10/hour/IP) so the key can't be guessed. */
export async function requireOwner(request, env, now, ip) {
  if (!env.REGISTER_KEY) throw new HttpError(503, 'Server not set up: REGISTER_KEY is missing');
  await rateCheck(env, 'invf:' + ip, L.rate.ownerFail, now);
  await rateLimit(env, 'invo:' + ip, L.rate.owner, now);
  const given = request.headers.get('X-Register-Key') || '';
  if (!timingSafeEqual(await sha256Hex(given), await sha256Hex(env.REGISTER_KEY))) {
    await rateBump(env, 'invf:' + ip, now);
    throw new HttpError(403, 'Wrong register key');
  }
}

// ---- Friends (backlog #46): the accounts made from this owner's invites. Owner-only (X-Register-Key). ----
export const INACTIVE_AFTER_MS = 60 * 86400000;
const friendRow = (a, now) => ({
  id: a.id, username: a.username, displayName: a.display_name || null, createdAt: a.created_at, lastSync: a.updated_at,
  bytes: a.bytes, records: a.records, active: now - a.updated_at < INACTIVE_AFTER_MS,
  inactive: now - a.updated_at >= INACTIVE_AFTER_MS, daysSinceSync: Math.max(0, Math.floor((now - a.updated_at) / 86400000)),
  // 1.8.0: 2 = the one-time Security update is done, 1 = not yet (the owner's Friends list shows it).
  kdf: a.kdf ?? 1,
});

// Revoked wins (a used invite can be revoked too: it only changes the list, the friend's account is untouched); usedAt/username stay.
const statusOf = (r, now) => (r.revoked ? 'revoked' : r.used_at ? 'used' : r.expires_at <= now ? 'expired' : 'unused');
const publicRow = (r, now) => ({
  id: r.id, name: r.name, createdAt: r.created_at, expiresAt: r.expires_at, usedAt: r.used_at || null,
  username: r.used_at ? r.username || r.kept_name || null : null, displayName: r.used_at ? r.display_name || null : null, accountDeleted: !!(r.used_at && !r.username && r.kept_name), status: statusOf(r, now),
});

/** /api/invites*. Returns a Response or null. */
export async function invitesRoute(request, env, now, path, ip) {
  const M = request.method;
  const ok = (data, status = 200) => json({ ...data, now }, status);

  // Is this code usable? Open to anyone (the wizard checks before account creation), rate limited, valid/invalid only.
  if (path === '/api/invites/check' && M === 'POST') {
    if (!env.REGISTER_KEY) throw new HttpError(503, 'Server not set up: REGISTER_KEY is missing');
    await rateLimit(env, 'invc:' + ip, L.rate.check, now);
    const b = await readObject(request, L.smallBody);
    try { await findInvite(env, b.code, now); } catch (e) { if (e.status === 403) return ok({ valid: false }); throw e; }
    return ok({ valid: true });
  }

  // The owner's friend list: accounts created with an invite (invited = 1). The owner's own account (made with the
  // register key) is never listed and can never be deleted here.
  if (path === '/api/invites/friends' && M === 'GET') {
    await requireOwner(request, env, now, ip);
    const { results } = await env.DB.prepare('SELECT id, username, display_name, created_at, updated_at, bytes, records, kdf FROM accounts WHERE invited = 1 ORDER BY updated_at DESC LIMIT 200').all();
    return ok({ friends: results.map((a) => friendRow(a, now)), inactiveAfterDays: 60 });
  }
  const fm = /^\/api\/invites\/friends\/([A-Za-z0-9_-]{22})$/.exec(path);
  if (fm && (M === 'GET' || M === 'DELETE')) {
    await requireOwner(request, env, now, ip);
    const aid = fm[1];
    const a = await env.DB.prepare('SELECT id, username, display_name, created_at, updated_at, bytes, records, invited, kdf FROM accounts WHERE id = ?1').bind(aid).first();
    if (!a) throw new HttpError(404, 'No such account');
    if (!a.invited) throw new HttpError(403, 'This is not a friend’s account: the owner’s own account can’t be removed here', { code: 'NOT_A_FRIEND' });
    if (M === 'GET') {
      // Everything the delete confirm lists. The server can't see profiles or task names: they are inside encrypted records.
      const [pk, ss, fl, dv, rl] = await env.DB.batch([
        env.DB.prepare('SELECT COUNT(*) AS n FROM passkeys WHERE account_id = ?1').bind(aid),
        env.DB.prepare('SELECT COUNT(*) AS n FROM sessions WHERE account_id = ?1').bind(aid),
        env.DB.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM files WHERE account_id = ?1').bind(aid),
        env.DB.prepare('SELECT COUNT(*) AS n FROM devices WHERE account_id = ?1').bind(aid),
        env.DB.prepare('SELECT COUNT(*) AS n FROM rules WHERE device_id IN (SELECT id FROM devices WHERE account_id = ?1)').bind(aid),
      ]);
      const hm = await membershipOf(env, aid);
      // household: 'owner' / 'member' / null; the delete then also takes the household when the friend is its last owner.
      return ok({ friend: { ...friendRow(a, now), household: hm ? hm.role : null, passkeys: pk.results[0].n, signIns: ss.results[0].n, photos: fl.results[0].n, photoBytes: fl.results[0].bytes, pushDevices: dv.results[0].n, reminderRules: rl.results[0].n } });
    }
    await runAccountDelete(env, aid, deleteAccountStatements(env, aid, { tombstone: true, now }), { deleteHousehold: true });
    return ok({ ok: true, removed: a.username });
  }

  if (path === '/api/invites' && M === 'POST') {
    await requireOwner(request, env, now, ip);
    const b = await readObject(request, L.smallBody);
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    if (name.length > 40 || /[\u0000-\u001f\u007f]/.test(name)) throw new HttpError(400, 'Name must be at most 40 characters');
    const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM invites WHERE used_at IS NULL AND revoked = 0 AND expires_at > ?1').bind(now).first();
    if (n >= L.maxOpen) throw new HttpError(409, 'Too many open invites: revoke some first');
    const id = randomId(12), code = newCode();
    await env.DB.prepare('INSERT INTO invites (id, code_hash, name, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5)')
      .bind(id, await codeHash(env, normCode(code)), name, now, now + L.ttlMs).run();
    return ok({ id, code, name, createdAt: now, expiresAt: now + L.ttlMs, usedAt: null, username: null, status: 'unused' }, 201);
  }

  if (path === '/api/invites' && M === 'GET') {
    await requireOwner(request, env, now, ip);
    const { results } = await env.DB.prepare(
      `SELECT i.*, i.username AS kept_name, a.username, a.display_name FROM invites i LEFT JOIN accounts a ON a.id = i.account_id ORDER BY i.created_at DESC LIMIT 200`,
    ).all();
    return ok({ invites: results.map((r) => publicRow(r, now)) });
  }

  const m = /^\/api\/invites\/([A-Za-z0-9_-]{1,40})$/.exec(path);
  if (m && M === 'DELETE') {
    await requireOwner(request, env, now, ip);
    // ?purge=1 deletes a REVOKED invite for good (the owner's "Delete" swipe); nothing else can be deleted this way.
    if (new URL(request.url).searchParams.get('purge') === '1') {
      const row = await env.DB.prepare('SELECT revoked FROM invites WHERE id = ?1').bind(m[1]).first();
      if (!row) throw new HttpError(404, 'No such invite');
      if (!row.revoked) throw new HttpError(409, 'Only a revoked invite can be deleted');
      await env.DB.prepare('DELETE FROM invites WHERE id = ?1 AND revoked = 1').bind(m[1]).run();
      return ok({ ok: true });
    }
    // Revoke: any status, idempotent. For a used invite this only marks the list entry: the friend's account and devices are not touched.
    const r = await env.DB.prepare('UPDATE invites SET revoked = 1 WHERE id = ?1').bind(m[1]).run();
    if (!r.meta.changes) throw new HttpError(404, 'No such invite');
    return ok({ ok: true });
  }
  return null;
}
