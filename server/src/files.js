// Encrypted task photos (docs/sync/photos.md): opaque files per account, fid → AES-GCM ciphertext in chunks. Uploads are
// all-or-nothing: chunks only become a file when the upload is committed with every chunk present, so a half upload is
// never visible. Files are immutable (an fid always means the same photo).
import { HttpError, json, readObject, readBytes, rateLimit, randomId } from './util.js';
import { authSession, syncGate } from './account.js';
import { SYNC_LIMITS } from './sync.js';
import { resolveSpace, accessSql, checkWriteEpoch } from './household.js';

export const FILE_LIMITS = {
  chunkChars: 512 * 1024,            // base64url characters per chunk (the last one may be shorter)
  maxChars: 16 * 1024 * 1024,
  minChars: 38,
  pendingUploads: 8,
  staleUploadMs: 3600000,
  abandonMs: 86400000,
  checkMax: 1000,
  deleteMax: 200,
  listMax: 1000,
  rate: { up: 4000, down: 8000, meta: 600 },
};
const F = FILE_LIMITS;
const bad = (m) => new HttpError(400, m);
const FID = /^[A-Za-z0-9_-]{43}$/;
const UPLOAD = /^[A-Za-z0-9_-]{22}$/;
const B64U = /^[A-Za-z0-9_-]+$/;
const chunksFor = (size) => Math.ceil(size / F.chunkChars);
const chunkLen = (size, n) => (n < chunksFor(size) - 1 ? F.chunkChars : size - (chunksFor(size) - 1) * F.chunkChars);

function fidList(v, max) {
  if (!Array.isArray(v)) throw bad('fids must be an array');
  if (v.length > max) throw bad(`At most ${max} fids`);
  v.forEach((x, i) => { if (typeof x !== 'string' || !FID.test(x)) throw bad(`fids[${i}]: invalid fid`); });
  return [...new Set(v)];
}

export async function filesRoute(request, env, now, path, url) {
  const M = request.method;
  const ok = (data) => json({ ...data, now });
  if (!path.startsWith('/api/files/')) return null;
  const { tokenHash, account: me } = await authSession(request, env, now);
  const sp = await resolveSpace(env, me, url.searchParams.get('space'), { files: true });
  const account = sp.target;
  const aid = sp.id;
  const sk = sp.kind === 'own' ? '' : ':' + aid;
  // Only uploads pause after "Not now"; check, list, download and delete keep working. Each upload write also needs the
  // session to still exist in the same statement.
  const gate = () => syncGate(account, now);
  const live = (n) => accessSql(sp.kind, `?${n}`, '?1');
  const gone = async () => !(await env.DB.prepare('SELECT 1 FROM sessions WHERE token_hash = ?1').bind(tokenHash).first());
  const rest = path.slice('/api/files/'.length).split('/');

  if (path === '/api/files/check' && M === 'POST') {
    await rateLimit(env, 'fmeta:' + me.id + sk, F.rate.meta, now);
    const fids = fidList((await readObject(request, 64 * 1024)).fids, F.checkMax);
    if (!fids.length) return ok({ have: [] });
    const rows = (await env.DB.prepare('SELECT fid FROM files WHERE account_id = ?1 AND fid IN (SELECT value FROM json_each(?2))')
      .bind(aid, JSON.stringify(fids)).all()).results;
    return ok({ have: rows.map((r) => r.fid) });
  }

  if (path === '/api/files/list' && M === 'GET') {
    await rateLimit(env, 'fmeta:' + me.id + sk, F.rate.meta, now);
    const after = url.searchParams.get('after') || '';
    const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : F.listMax;
    if (after && !FID.test(after)) throw bad('invalid after');
    if (!Number.isInteger(limit) || limit < 1 || limit > F.listMax) throw bad(`limit must be 1–${F.listMax}`);
    const rows = (await env.DB.prepare('SELECT fid, size, created_at, epoch FROM files WHERE account_id = ?1 AND fid > ?2 ORDER BY fid LIMIT ?3')
      .bind(aid, after, limit + 1).all()).results;
    const more = rows.length > limit;
    return ok({ files: rows.slice(0, limit).map((r) => ({ fid: r.fid, size: r.size, createdAt: r.created_at, epoch: r.epoch ?? 0 })), more });
  }

  if (path === '/api/files/upload' && M === 'POST') {
    gate();
    await rateLimit(env, 'fup:' + me.id + sk, F.rate.up, now);
    const b = await readObject(request, 4096);
    if (typeof b.fid !== 'string' || !FID.test(b.fid)) throw bad('invalid fid');
    if (!Number.isSafeInteger(b.size) || b.size < F.minChars || b.size > F.maxChars || b.size % 4 === 1) throw bad(`size must be ${F.minChars}–${F.maxChars} characters`);
    if (b.epoch === undefined && sp.kind === 'own') sp.member = await env.DB.prepare('SELECT role FROM household_members WHERE account_id = ?1').bind(aid).first();
    const epoch = checkWriteEpoch(sp, b.epoch);
    const [have, pend] = await env.DB.batch([
      env.DB.prepare('SELECT 1 AS x FROM files WHERE account_id = ?1 AND fid = ?2').bind(aid, b.fid),
      env.DB.prepare('SELECT upload, fid, size, created_at FROM file_uploads WHERE account_id = ?1 ORDER BY created_at').bind(aid),
    ]);
    if (have.results.length) return ok({ have: true });
    const drop = [];
    let pending = pend.results.filter((u) => { if (u.fid === b.fid) { drop.push(u.upload); return false; } return true; });
    while (pending.length >= F.pendingUploads && pending[0].created_at < now - F.staleUploadMs) drop.push(pending.shift().upload);
    if (pending.length >= F.pendingUploads) throw new HttpError(429, 'Too many uploads in progress, try again later');
    const pendingBytes = pending.reduce((n, u) => n + u.size, 0);
    if (account.bytes + pendingBytes + b.size > SYNC_LIMITS.maxBytes) throw new HttpError(413, 'Account storage is full');
    const upload = randomId(16);
    const stmts = [];
    for (const u of drop) {
      stmts.push(env.DB.prepare('DELETE FROM file_chunks WHERE account_id = ?1 AND upload = ?2').bind(aid, u));
      stmts.push(env.DB.prepare('DELETE FROM file_uploads WHERE account_id = ?1 AND upload = ?2').bind(aid, u));
    }
    // Limits are checked again inside the statement, so parallel starts can't overshoot.
    stmts.push(env.DB.prepare(`INSERT INTO file_uploads (account_id, upload, fid, size, chunks, created_at, epoch)
      SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?10
      WHERE (SELECT COUNT(*) FROM file_uploads WHERE account_id = ?1) < ?7
        AND (SELECT bytes FROM accounts WHERE id = ?1) + COALESCE((SELECT SUM(size) FROM file_uploads WHERE account_id = ?1), 0) + ?4 <= ?8
        AND ${live(9)}`)
      .bind(aid, upload, b.fid, b.size, chunksFor(b.size), now, F.pendingUploads, SYNC_LIMITS.maxBytes, tokenHash, epoch));
    stmts.push(env.DB.prepare('SELECT 1 AS x FROM file_uploads WHERE account_id = ?1 AND upload = ?2').bind(aid, upload));
    const res = await env.DB.batch(stmts);
    if (!res[res.length - 1].results.length) {
      if (await gone()) throw new HttpError(401, 'Not signed in');
      const q = await env.DB.prepare('SELECT (SELECT bytes FROM accounts WHERE id = ?1) + COALESCE((SELECT SUM(size) FROM file_uploads WHERE account_id = ?1), 0) AS used').bind(aid).first();
      if ((q?.used || 0) + b.size > SYNC_LIMITS.maxBytes) throw new HttpError(413, 'Account storage is full');
      throw new HttpError(429, 'Too many uploads in progress, try again later');
    }
    return ok({ upload, chunks: chunksFor(b.size), chunkChars: F.chunkChars });
  }

  if (rest[0] === 'upload' && rest.length === 3 && M === 'PUT') {
    gate();
    await rateLimit(env, 'fup:' + me.id + sk, F.rate.up, now);
    const upload = rest[1], n = Number(rest[2]);
    if (!UPLOAD.test(upload)) throw new HttpError(404, 'Upload not found');
    if (!/^\d{1,3}$/.test(rest[2])) throw bad('invalid chunk number');
    const u = await env.DB.prepare('SELECT size, chunks FROM file_uploads WHERE account_id = ?1 AND upload = ?2').bind(aid, upload).first();
    if (!u) throw new HttpError(404, 'Upload not found');
    if (n >= u.chunks) throw bad('invalid chunk number');
    const data = new TextDecoder().decode(await readBytes(request, F.chunkChars + 16));
    if (data.length !== chunkLen(u.size, n) || !B64U.test(data)) throw bad(`chunk ${n} must be ${chunkLen(u.size, n)} base64url characters`);
    const r = await env.DB.prepare(`INSERT INTO file_chunks (account_id, upload, n, data) SELECT ?1, ?2, ?3, ?4
      WHERE EXISTS (SELECT 1 FROM file_uploads WHERE account_id = ?1 AND upload = ?2) AND ${live(5)}
      ON CONFLICT (account_id, upload, n) DO UPDATE SET data = excluded.data`)
      .bind(aid, upload, n, data, tokenHash).run();
    if (!r.meta.changes) {
      if (await gone()) throw new HttpError(401, 'Not signed in');
      throw new HttpError(404, 'Upload not found');
    }
    return ok({ ok: true });
  }

  // A file another device committed first is kept as it is.
  if (rest[0] === 'upload' && rest.length === 3 && rest[2] === 'commit' && M === 'POST') {
    gate();
    await rateLimit(env, 'fup:' + me.id + sk, F.rate.up, now);
    const upload = rest[1];
    if (!UPLOAD.test(upload)) throw new HttpError(404, 'Upload not found');
    const [ur, cr, fr] = await env.DB.batch([
      env.DB.prepare('SELECT fid, size, chunks, epoch FROM file_uploads WHERE account_id = ?1 AND upload = ?2').bind(aid, upload),
      env.DB.prepare('SELECT COUNT(*) AS c, COALESCE(SUM(length(data)), 0) AS n FROM file_chunks WHERE account_id = ?1 AND upload = ?2').bind(aid, upload),
      env.DB.prepare('SELECT f.fid FROM files f JOIN file_uploads u ON u.account_id = f.account_id AND u.fid = f.fid WHERE u.account_id = ?1 AND u.upload = ?2').bind(aid, upload),
    ]);
    const u = ur.results[0];
    if (!u) throw new HttpError(404, 'Upload not found');
    const c = cr.results[0];
    if (c.c !== u.chunks || c.n !== u.size) throw new HttpError(409, 'Upload incomplete');
    const exists = fr.results.length > 0;
    if (!exists && account.bytes + u.size > SYNC_LIMITS.maxBytes) throw new HttpError(413, 'Account storage is full');
    const pendingUp = 'EXISTS (SELECT 1 FROM file_uploads WHERE account_id = ?1 AND upload = ?2)';
    // The quota is checked in the UPDATE itself and the file added only when it happened, in one transaction. The keyring
    // must still be at the upload's epoch (409 EPOCH).
    const u0 = u.epoch ?? 0;
    await env.DB.batch([
      env.DB.prepare(`UPDATE accounts SET bytes = bytes + ?3, updated_at = ?4 WHERE id = ?1 AND ${pendingUp}
        AND NOT EXISTS (SELECT 1 FROM files WHERE account_id = ?1 AND fid = ?5) AND bytes + ?3 <= ?6 AND ${live(7)}
        AND epoch = ?8 AND rotate_due IS NULL`)
        .bind(aid, upload, u.size, now, u.fid, SYNC_LIMITS.maxBytes, tokenHash, u0),
      env.DB.prepare(`INSERT INTO files (account_id, fid, upload, size, chunks, created_at, epoch) SELECT ?1, ?3, ?2, ?4, ?5, ?6, ?7 WHERE ${pendingUp} AND changes() > 0 ON CONFLICT (account_id, fid) DO NOTHING`)
        .bind(aid, upload, u.fid, u.size, u.chunks, now, u0),
      env.DB.prepare(`DELETE FROM file_chunks WHERE account_id = ?1 AND upload = ?2 AND NOT EXISTS (SELECT 1 FROM files WHERE account_id = ?1 AND upload = ?2) AND ${live(3)}`).bind(aid, upload, tokenHash),
      env.DB.prepare(`DELETE FROM file_uploads WHERE account_id = ?1 AND upload = ?2 AND ${live(3)}`).bind(aid, upload, tokenHash),
    ]);
    const done = await env.DB.prepare('SELECT 1 AS x FROM files WHERE account_id = ?1 AND fid = ?2').bind(aid, u.fid).first();
    if (!done && await gone()) throw new HttpError(401, 'Not signed in');
    if (!done) {
      const a = await env.DB.prepare('SELECT epoch, rotate_due FROM accounts WHERE id = ?1').bind(aid).first();
      if (a && a.epoch !== u0) throw new HttpError(409, 'The keys changed: upload again with the new ones', { code: 'EPOCH', epoch: a.epoch });
      if (a && a.rotate_due) throw new HttpError(409, 'Waiting for a key rotation', { code: 'ROTATE_PENDING', keyring: aid });
      if (sp.kind !== 'own') {
        try { await resolveSpace(env, me, aid, { files: true }); } catch (e) { throw e; }
      }
      throw new HttpError(413, 'Account storage is full');
    }
    return ok({ ok: true, have: true });
  }

  if (path === '/api/files/delete' && M === 'POST') {
    await rateLimit(env, 'fmeta:' + me.id + sk, F.rate.meta, now);
    const fids = fidList((await readObject(request, 64 * 1024)).fids, F.deleteMax);
    if (!fids.length) return ok({ deleted: [] });
    const j = JSON.stringify(fids);
    const sel = 'SELECT upload FROM files WHERE account_id = ?1 AND fid IN (SELECT value FROM json_each(?2))';
    // Another account's space: every statement also needs the access to still hold (a removal racing it writes nothing).
    const g = sp.kind === 'own' ? '' : ` AND ${live(4)}`;
    const res = await env.DB.batch([
      env.DB.prepare(`UPDATE accounts SET bytes = MAX(0, bytes - COALESCE((SELECT SUM(size) FROM files WHERE account_id = ?1 AND fid IN (SELECT value FROM json_each(?2))), 0)), updated_at = ?3 WHERE id = ?1${g}`).bind(aid, j, now, ...(g ? [tokenHash] : [])),
      env.DB.prepare(`DELETE FROM file_chunks WHERE account_id = ?1 AND upload IN (${sel})${g}`).bind(aid, j, ...(g ? [null, tokenHash] : [])),
      env.DB.prepare(`DELETE FROM files WHERE account_id = ?1 AND fid IN (SELECT value FROM json_each(?2))${g} RETURNING fid`).bind(aid, j, ...(g ? [null, tokenHash] : [])),
    ]);
    return ok({ deleted: res[2].results.map((r) => r.fid) });
  }

  if (rest.length === 2 && FID.test(rest[0]) && /^\d{1,3}$/.test(rest[1]) && M === 'GET') {
    await rateLimit(env, 'fdown:' + me.id + sk, F.rate.down, now);
    const row = await env.DB.prepare(
      'SELECT f.size, f.chunks, c.data FROM files f JOIN file_chunks c ON c.account_id = f.account_id AND c.upload = f.upload AND c.n = ?3 WHERE f.account_id = ?1 AND f.fid = ?2',
    ).bind(aid, rest[0], Number(rest[1])).first();
    if (!row) throw new HttpError(404, 'File not found');
    return ok({ fid: rest[0], n: Number(rest[1]), chunks: row.chunks, size: row.size, data: row.data });
  }

  return null;
}

export async function purgeFiles(env, now) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM file_uploads WHERE created_at < ?1').bind(now - F.abandonMs),
    env.DB.prepare(`DELETE FROM file_chunks WHERE
      NOT EXISTS (SELECT 1 FROM files f WHERE f.account_id = file_chunks.account_id AND f.upload = file_chunks.upload)
      AND NOT EXISTS (SELECT 1 FROM file_uploads u WHERE u.account_id = file_chunks.account_id AND u.upload = file_chunks.upload)`),
  ]);
}
