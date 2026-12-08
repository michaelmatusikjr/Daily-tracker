// Approve from another device (SYNC.md › Approve from another device). A signed-in, unlocked device (O) hands the
// dataKey to a new device (N) over an end-to-end channel: P-256 ECDH with a commitment and a 6-digit code the person
// types on O. The server only relays public keys, the commitment and AES-GCM ciphertext; it can't read the key.
//   N: start → poll (offer) → reveal → poll (approved: session + wrapped) ; O: pending → offer → approve | deny
import { b64urlDecode, b64urlEncode, concat } from './b64.js';
import { HttpError, json, readObject, timingSafeEqual, randomId, rateLimit } from './util.js';
import { authSession, newSession, normUsername, b64Exact, label, requireKeyAuth } from './account.js';
import { pwSaltOf } from './salts.js';

export const LINK_LIMITS = {
  ttlMs: 10 * 60000,          // a link expires 10 minutes after start
  collectMs: 2 * 60000,       // N must collect its session within 2 minutes of approval
  body: 4 * 1024,
  // per hour. No cap on open links per account: O sees every open request and can deny it (a cap would let anyone
  // who knows the name hide the real device's request).
  rate: { startIp: 5, startUser: 20, owner: 20, poll: 600, pending: 1200 },
};
const K = LINK_LIMITS;
const bad = (m) => new HttpError(400, m);
const NOT_FOUND = () => new HttpError(404, 'Link not found');
const OPEN = ['pending', 'offer', 'revealed'];
const LINK_ID = /^[A-Za-z0-9_-]{22}$/;
/** An uncompressed P-256 public key (65 bytes, 0x04 first), base64url. */
function pubKey(v, name) {
  b64Exact(v, 65, name);
  if (b64urlDecode(v)[0] !== 4) throw bad(`Invalid ${name}`);
  return v;
}
const sha256b64 = async (bytes) => b64urlEncode(await crypto.subtle.digest('SHA-256', bytes));

/** Handle /api/link/*. Returns a Response, or null for an unknown route. */
export async function linkRoute(request, env, now, path, ip) {
  const M = request.method;
  const ok = (data, status = 200) => json({ ...data, now }, status);
  if (M !== 'POST' && M !== 'GET') return null;

  // ----- N (the new device, no session): start, poll, reveal. linkSecret proves it is the device that started. -----
  if (path === '/api/link/start' && M === 'POST') {
    await rateLimit(env, 'lsi:' + ip, K.rate.startIp, now);
    const b = await readObject(request, K.body);
    const username = normUsername(b.username);
    const commit = b64Exact(b.commit, 32, 'commit'), secretHash = b64Exact(b.secretHash, 32, 'secretHash');
    const deviceName = label(b.deviceName, 'deviceName');
    await rateLimit(env, 'lsu:' + username, K.rate.startUser, now); // unknown names count the same
    const id = randomId(16), expiresAt = now + K.ttlMs;
    // Same answer whatever the name: an unknown name gets a row nobody ever sees.
    await env.DB.prepare(`INSERT INTO links (id, account_id, commitment, secret_hash, device_name, state, created_at, expires_at)
      VALUES (?1, (SELECT a.id FROM accounts a WHERE a.username = ?2), ?3, ?4, ?5, 'pending', ?6, ?7)`).bind(id, username, commit, secretHash, deviceName, now, expiresAt).run();
    return ok({ linkId: id, expiresAt });
  }

  const m = /^\/api\/link\/([A-Za-z0-9_-]{22})\/(poll|reveal|offer|approve|deny)$/.exec(path);
  /** The link row for N's call: the right linkSecret, else 404 (same as an unknown id). */
  const forN = async (b) => {
    const secret = b64Exact(b.linkSecret, 32, 'linkSecret');
    const row = await env.DB.prepare('SELECT * FROM links WHERE id = ?1').bind(m[1]).first();
    if (!row || !timingSafeEqual(row.secret_hash, await sha256b64(b64urlDecode(secret)))) throw NOT_FOUND();
    return row;
  };

  if (m && m[2] === 'poll' && M === 'POST') {
    await rateLimit(env, 'lpoll:' + m[1], K.rate.poll, now);
    const row = await forN(await readObject(request, K.body));
    if (row.state === 'denied') return ok({ state: 'denied' });
    if (row.state === 'collected') return ok({ state: 'collected' });
    if (row.state === 'approved') {
      if (now - row.approved_at > K.collectMs) return ok({ state: 'expired' });
      // Collect: N's session is created now, once (the token is never stored, only its hash).
      const acc = await env.DB.prepare('SELECT * FROM accounts WHERE id = ?1').bind(row.account_id).first();
      if (!acc) return ok({ state: 'expired' });
      const s = await newSession(env, acc.id, row.device_name, now, 'link');
      const res = await env.DB.batch([
        env.DB.prepare("UPDATE links SET state = 'collected', collected_at = ?2 WHERE id = ?1 AND state = 'approved'").bind(row.id, now),
        s.stmtIf("EXISTS (SELECT 1 FROM links WHERE id = ?7 AND state = 'collected' AND collected_at = ?5)", row.id),
      ]);
      if (!res[0].meta.changes) return ok({ state: 'collected' });
      return ok({ state: 'approved', token: s.token, sessionId: s.id, accountId: acc.id, username: acc.username, displayName: acc.display_name || null, pwSalt: await pwSaltOf(acc), kdf: acc.kdf, invited: !!acc.invited, wrapped: row.wrapped, pubO: row.pub_o });
    }
    if (row.expires_at <= now) return ok({ state: 'expired' });
    if (row.state === 'offer') return ok({ state: 'offer', pubO: row.pub_o });
    return ok({ state: row.state }); // pending (also forever for an unknown name), revealed
  }

  if (m && m[2] === 'reveal' && M === 'POST') {
    await rateLimit(env, 'lpoll:' + m[1], K.rate.poll, now);
    const b = await readObject(request, K.body);
    const row = await forN(b);
    const pubN = pubKey(b.pubN, 'pubN'), nonceN = b64Exact(b.nonceN, 16, 'nonceN'), pubO = pubKey(b.pubO, 'pubO');
    // The server checks the commitment too (O checks it again and refuses a mismatch).
    if (await sha256b64(concat(b64urlDecode(pubN), b64urlDecode(nonceN))) !== row.commitment) throw bad('pubN and nonceN don’t match the commitment');
    // Only against the offer N computed its code with (another device of the account may have offered again meanwhile).
    const r = await env.DB.prepare("UPDATE links SET pub_n = ?2, nonce_n = ?3, state = 'revealed' WHERE id = ?1 AND state = 'offer' AND expires_at > ?4 AND pub_o = ?5").bind(row.id, pubN, nonceN, now, pubO).run();
    if (!r.meta.changes) {
      const cur = await env.DB.prepare('SELECT state, pub_o, expires_at FROM links WHERE id = ?1').bind(row.id).first();
      if (cur && cur.state === 'offer' && cur.expires_at > now && cur.pub_o !== pubO) throw new HttpError(409, 'The other device answered again: use its new key', { code: 'OFFER_CHANGED' });
      throw new HttpError(409, 'This link is no longer waiting for the code');
    }
    return ok({ ok: true });
  }

  // ----- O (signed in): pending, offer, approve, deny -----
  if (!(path === '/api/link/pending' && M === 'GET') && !(m && ['offer', 'approve', 'deny'].includes(m[2]) && M === 'POST')) return null;
  const { tokenHash, sessionId, account } = await authSession(request, env, now);
  const aid = account.id;

  if (path === '/api/link/pending') {
    await rateLimit(env, 'lpend:' + aid, K.rate.pending, now);
    const rows = (await env.DB.prepare("SELECT * FROM links WHERE account_id = ?1 AND state IN ('pending', 'offer', 'revealed') AND expires_at > ?2 ORDER BY created_at")
      .bind(aid, now).all()).results;
    return ok({
      links: rows.map((r) => ({
        // commit only before N revealed: O stores it before it offers and checks the reveal against its own copy.
        id: r.id, deviceName: r.device_name, createdAt: r.created_at, expiresAt: r.expires_at, state: r.state, commit: r.state === 'revealed' ? null : r.commitment,
        mine: r.approved_by_session === sessionId, pubN: r.state === 'revealed' ? r.pub_n : null, nonceN: r.state === 'revealed' ? r.nonce_n : null,
      })),
    });
  }

  await rateLimit(env, 'lnk:' + aid, K.rate.owner, now);
  const b = await readObject(request, K.body);
  const row = await env.DB.prepare('SELECT * FROM links WHERE id = ?1 AND account_id = ?2').bind(m[1], aid).first();
  if (!row) throw NOT_FOUND();
  if (!OPEN.includes(row.state) || row.expires_at <= now) throw new HttpError(409, 'This request has expired or was answered');

  if (m[2] === 'deny') {
    await env.DB.prepare("UPDATE links SET state = 'denied' WHERE id = ?1 AND state IN ('pending', 'offer', 'revealed')").bind(row.id).run();
    return ok({ ok: true });
  }
  // Offer and approve need the data-key verifier: O proves it holds the dataKey (a stolen session can't approve, nor
  // block a request by offering first). Unswitched accounts have none: Security update first.
  if (account.kdf !== 2 || !account.key_hash) throw new HttpError(409, 'Finish the security update first', { code: 'SECURITY_UPDATE_FIRST' });
  if (m[2] === 'offer') {
    const pubO = pubKey(b.pubO, 'pubO');
    await requireKeyAuth(env, account, b.keyAuth, ip, now);
    // The session that offers is the only one that may approve. Until N revealed, another session may offer again
    // (replacing the key; N's reveal names the key it used). The session must still exist (same transaction).
    const r = await env.DB.prepare(`UPDATE links SET pub_o = ?2, approved_by_session = ?3, state = 'offer' WHERE id = ?1 AND state IN ('pending', 'offer') AND expires_at > ?4
      AND EXISTS (SELECT 1 FROM sessions WHERE token_hash = ?5)`).bind(row.id, pubO, sessionId, now, tokenHash).run();
    if (!r.meta.changes) throw new HttpError(409, 'The new device already showed its code to another device');
    return ok({ ok: true });
  }
  // approve: only after N revealed its key, only by the offering session, once.
  const wrappedKey = b64Exact(b.wrapped, 60, 'wrapped');
  await requireKeyAuth(env, account, b.keyAuth, ip, now);
  if (row.state !== 'revealed') throw new HttpError(409, 'The new device hasn’t shown its code yet');
  if (row.approved_by_session !== sessionId) throw new HttpError(409, 'Another device already answered this request');
  const r = await env.DB.prepare("UPDATE links SET wrapped = ?2, state = 'approved', approved_at = ?3 WHERE id = ?1 AND state = 'revealed' AND approved_by_session = ?4 AND expires_at > ?3")
    .bind(row.id, wrappedKey, now, sessionId).run();
  if (!r.meta.changes) throw new HttpError(409, 'This request has expired or was answered');
  return ok({ ok: true });
}
