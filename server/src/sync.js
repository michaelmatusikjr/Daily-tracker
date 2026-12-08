// Encrypted record sync (SYNC.md › Records, Server API). The server stores opaque records
// { rid, t, dev, blob } per account. A write wins when its (t, dev) is greater than the stored one
// (compare t, then dev as a string). Every accepted write gets a new, higher account `seq`, so a
// device pulls "everything after the last seq I saw".
import { HttpError, json, readObject, rateLimit } from './util.js';
import { authSession, syncGate } from './account.js';
import { resolveSpace, accessSql, epochSql, checkWriteEpoch, whyWriteFailed } from './household.js';

export const SYNC_LIMITS = {
  pushRecords: 500,                  // records per push
  blobChars: 256 * 1024,             // base64url characters per blob
  pushBody: 4 * 1024 * 1024,
  pullDefault: 500, pullMax: 1000,   // records per pull page
  pullChars: 4 * 1024 * 1024,        // blob characters per pull page (at least one record)
  maxRecords: 200000,                // per account (tombstones included)
  maxBytes: 200 * 1024 * 1024,       // blob characters per account
  futureMs: 86400000,                // t may be at most 1 day ahead of the server clock
  chunkChars: 900 * 1024,            // records per SQL statement are passed as JSON chunks of this size
  rate: { push: 600, pull: 1200 },   // per hour, per account
};
const S = SYNC_LIMITS;
const bad = (m) => new HttpError(400, m);
const RID = /^[A-Za-z0-9_-]{43}$/;   // 32 bytes (HMAC-SHA-256)
const DEV = /^[A-Za-z0-9_-]{22}$/;   // 16 bytes
// Smallest blob: iv (12) + GCM tag (16) = 28 bytes = 38 characters.
const isBlob = (v) => typeof v === 'string' && v.length >= 38 && v.length <= S.blobChars && v.length % 4 !== 1 && /^[A-Za-z0-9_-]+$/.test(v);
/** Is (t1, d1) later than (t2, d2)? */
const newer = (t1, d1, t2, d2) => t1 > t2 || (t1 === t2 && d1 > d2);

/**
 * Validate a push body. Returns the records with duplicates (same rid) reduced to the latest. `replaces` (compaction,
 * SYNC.md › Households › Re-encryption): the rid of an older-epoch row this record re-encrypts. `private: true`: an
 * account-private record (acct/*, under keys derived from the dataKey that are never shared; own account only).
 */
export function validatePush(body, now) {
  if (!Array.isArray(body.records)) throw bad('records must be an array');
  if (body.records.length > S.pushRecords) throw bad(`At most ${S.pushRecords} records per push`);
  const byRid = new Map();
  const olds = new Set();
  body.records.forEach((r, i) => {
    const no = (m) => bad(`records[${i}]: ${m}`);
    if (!r || typeof r !== 'object') throw no('must be an object');
    if (typeof r.rid !== 'string' || !RID.test(r.rid)) throw no('invalid rid');
    if (!Number.isSafeInteger(r.t) || r.t < 0 || r.t > now + S.futureMs) throw no('t must be a time in ms, not in the future');
    if (typeof r.dev !== 'string' || !DEV.test(r.dev)) throw no('invalid dev');
    if (!isBlob(r.blob)) throw no(`blob must be base64url, at most ${S.blobChars} characters`);
    if (r.replaces !== undefined && (typeof r.replaces !== 'string' || !RID.test(r.replaces) || r.replaces === r.rid || olds.has(r.replaces))) throw no('invalid replaces');
    if (r.private !== undefined && r.private !== true) throw no('private must be true when given');
    if (r.private && r.replaces !== undefined) throw no('a private record replaces nothing');
    if (r.replaces !== undefined) olds.add(r.replaces);
    const prev = byRid.get(r.rid);
    if (prev && !!prev.private !== !!r.private) throw no('the same rid both private and not');
    if (!prev || newer(r.t, r.dev, prev.t, prev.dev)) byRid.set(r.rid, { rid: r.rid, t: r.t, dev: r.dev, blob: r.blob, ...(r.private ? { private: true } : {}), ...(r.replaces !== undefined ? { replaces: r.replaces } : prev?.replaces ? { replaces: prev.replaces } : {}) });
    else if (r.replaces !== undefined && !prev.replaces) prev.replaces = r.replaces;
  });
  return [...byRid.values()];
}

/** Split records into JSON chunks small enough for one SQL parameter each. */
function chunks(records) {
  const out = [];
  let cur = [], size = 2;
  for (const r of records) {
    const n = r.blob.length + 120;
    if (cur.length && size + n > S.chunkChars) { out.push(cur); cur = []; size = 2; }
    cur.push(r); size += n;
  }
  if (cur.length) out.push(cur);
  return out;
}

/** Handle /api/sync/*. Returns a Response, or null for an unknown route. */
export async function syncRoute(request, env, now, path, url) {
  const M = request.method;
  const ok = (data) => json({ ...data, now });

  if (path === '/api/sync/pull' && M === 'GET') {
    // No sync pause here: pull keeps working, so nobody is kept from getting their data onto a device.
    const { account } = await authSession(request, env, now);
    // epochs=1 (app 1.37+): rows carry their epoch and writer. Required for other spaces, for an account whose keyring
    // moved past epoch 0 and for an account in a household (an older app must not misread rows or push stale keys).
    const epochs = url.searchParams.get('epochs') === '1';
    const sp = await resolveSpace(env, account, url.searchParams.get('space'), { needMember: !epochs });
    if (!epochs && (sp.kind !== 'own' || sp.epoch > 0 || sp.member || sp.rotateDue)) throw new HttpError(409, 'Update the app to continue', { code: 'UPDATE_APP' });
    await rateLimit(env, sp.kind === 'own' ? 'pull:' + account.id : `pull:${account.id}:${sp.id}`, S.rate.pull, now);
    const since = Number(url.searchParams.get('since') ?? 0);
    const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : S.pullDefault;
    if (!Number.isSafeInteger(since) || since < 0) throw bad('since must be a sequence number');
    if (!Number.isInteger(limit) || limit < 1 || limit > S.pullMax) throw bad(`limit must be 1–${S.pullMax}`);
    // Private rows (acct/*) go only to the account itself, and only to apps that know them (epochs=1): owners never see
    // them, and an app before 1.37 never meets a row it can't read.
    const priv = epochs && sp.kind === 'own' ? '' : ' AND private = 0';
    // One consistent read: the space's seq, and the sizes of the next page of records.
    const [acc, sizes, old] = await env.DB.batch([
      env.DB.prepare(`SELECT seq FROM ${sp.table} WHERE id = ?1`).bind(sp.id),
      env.DB.prepare(`SELECT seq, length(blob) AS n FROM records WHERE account_id = ?1 AND seq > ?2${priv} ORDER BY seq LIMIT ?3`).bind(sp.id, since, limit),
      env.DB.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1 AND epoch < ?2 AND private = 0').bind(sp.id, epochs ? sp.epoch : 0),
    ]);
    const accSeq = acc.results[0] ? acc.results[0].seq : 0;
    const rows = sizes.results;
    let take = 0, chars = 0;
    while (take < rows.length && (take === 0 || chars + rows[take].n <= S.pullChars)) chars += rows[take++].n;
    const cutoff = take ? rows[take - 1].seq : since;
    const more = take < rows.length || (rows.length === limit && cutoff < accSeq);
    let records = [];
    if (take) {
      records = (await env.DB.prepare(`SELECT rid, seq, t, dev, blob${epochs ? ', epoch, writer, private' : ''} FROM records WHERE account_id = ?1 AND seq > ?2 AND seq <= ?3${priv} ORDER BY seq`)
        .bind(sp.id, since, cutoff).all()).results;
      if (epochs) records = records.map(({ private: p, ...r }) => (p ? { ...r, private: true } : r));
    }
    // `seq` is the cursor for the next pull (`since`).
    // username: a rename on another device reaches this one with its next pull.
    const extra = epochs ? { epoch: sp.epoch, rotateDue: sp.rotateDue, oldRows: old.results[0]?.n || 0 } : {};
    return ok({ records, seq: more ? cutoff : Math.max(accSeq, cutoff), more, username: account.username, displayName: account.display_name || null, ...extra });
  }

  if (path === '/api/sync/push' && M === 'POST') {
    const { tokenHash, account } = await authSession(request, env, now);
    const sp = await resolveSpace(env, account, url.searchParams.get('space'));
    if (!sp.canWrite) throw new HttpError(403, 'Not in this household', { code: 'NOT_IN_HOUSEHOLD' });
    // Writes into another account obey that account's sync gates (and count against its quota, move its seq).
    if (sp.kind === 'own' || sp.kind === 'acct') syncGate(sp.target, now);
    await rateLimit(env, sp.kind === 'own' ? 'push:' + account.id : `push:${account.id}:${sp.id}`, S.rate.push, now);
    const body = await readObject(request, S.pushBody);
    const records = validatePush(body, now);
    if (sp.kind !== 'own' && records.some((r) => r.private)) throw new HttpError(403, 'Private records only in your own account', { code: 'NOT_IN_HOUSEHOLD' });
    if (body.epoch === undefined && sp.kind === 'own') sp.member = await env.DB.prepare('SELECT role FROM household_members WHERE account_id = ?1').bind(account.id).first();
    const legacy = body.epoch === undefined;
    const epoch = checkWriteEpoch(sp, body.epoch);
    const aid = sp.id;
    const counters = sp.kind === 'own' ? account : await env.DB.prepare(`SELECT seq, records, bytes FROM ${sp.table} WHERE id = ?1`).bind(aid).first();
    if (!counters) throw new HttpError(403, 'Not in this household', { code: 'NOT_IN_HOUSEHOLD' });
    if (!records.length) return ok({ seq: counters.seq, accepted: 0, stale: [] });

    // Storage limits: what this push would add (rows that would really be written).
    const rids = JSON.stringify(records.map((r) => r.rid));
    const old = new Map((await env.DB.prepare(
      'SELECT rid, t, dev, length(blob) AS n, private FROM records WHERE account_id = ?1 AND rid IN (SELECT value FROM json_each(?2))',
    ).bind(aid, rids).all()).results.map((r) => [r.rid, r]));
    let addRecords = 0, addBytes = 0;
    for (const r of records) {
      const o = old.get(r.rid);
      if (!o) { addRecords++; addBytes += r.blob.length; } else if (!!o.private === !!r.private && newer(r.t, r.dev, o.t, o.dev)) addBytes += r.blob.length - o.n;
    }
    const lim = sp.limits || { maxRecords: S.maxRecords, maxBytes: S.maxBytes };
    // A compaction batch (every record re-encrypts an older-epoch row of this space, each named by `replaces`) may go
    // over the limits by at most what those old rows hold (they are deleted in the same batch).
    const pairs = records.filter((r) => r.replaces);
    let extraRecords = 0, extraBytes = 0;
    if (pairs.length === records.length && epoch > 0) {
      const o = await env.DB.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(length(blob)), 0) AS b FROM records WHERE account_id = ?1 AND epoch < ?2 AND private = 0
        AND rid IN (SELECT value FROM json_each(?3))`).bind(aid, epoch, JSON.stringify(pairs.map((r) => r.replaces))).first();
      if (o && o.n === pairs.length) { extraRecords = o.n; extraBytes = o.b; }
    }
    if ((addRecords > 0 && counters.records + addRecords > lim.maxRecords + extraRecords) || (addBytes > 0 && counters.bytes + addBytes > lim.maxBytes + extraBytes)) {
      throw new HttpError(413, sp.table === 'hh_spaces' ? 'Household storage is full' : 'Account storage is full');
    }

    // One transaction (D1 batch): per chunk, update the counters, then upsert the records that win;
    // each record gets seq = (space seq before the push) + its position + 1; then move the space seq on.
    // Every statement needs this session to still exist and to still have write access to the space (?9), and the
    // space's keyring to still be at this epoch (?8): a push racing a sign-out, an empty-account restart, a removal
    // from the household or a key rotation either commits first or writes nothing.
    const T = sp.table;
    const live = `${accessSql(sp.kind, '?9', '?1')} AND ${epochSql(sp.kind, '?1', '?8')}${legacy ? ' AND NOT EXISTS (SELECT 1 FROM household_members WHERE account_id = ?1)' : ''}`;
    const stmts = [];
    let offset = 0;
    for (const part of chunks(records)) {
      const data = JSON.stringify(part.map((r) => ({ rid: r.rid, t: r.t, dev: r.dev, blob: r.blob, p: r.private ? 1 : 0 })));
      stmts.push(env.DB.prepare(
        `WITH j AS (SELECT json_extract(value, '$.rid') AS rid, json_extract(value, '$.t') AS t, json_extract(value, '$.dev') AS dev,
                           length(json_extract(value, '$.blob')) AS n, json_extract(value, '$.p') AS p FROM json_each(?2)),
              x AS (SELECT j.t, j.dev, j.n, j.p, r.t AS ot, r.dev AS odev, length(r.blob) AS olen, r.private AS op
                      FROM j LEFT JOIN records r ON r.account_id = ?1 AND r.rid = j.rid)
         UPDATE ${T} SET
           records = records + (SELECT COUNT(*) FROM x WHERE ot IS NULL),
           bytes = bytes + (SELECT COALESCE(SUM(n - COALESCE(olen, 0)), 0) FROM x WHERE ot IS NULL OR (op = p AND (t > ot OR (t = ot AND dev > odev))))
         WHERE id = ?1 AND ${live}`,
      ).bind(aid, data, null, null, null, null, sp.writer, epoch, tokenHash));
      stmts.push(env.DB.prepare(
        `INSERT INTO records (account_id, rid, seq, t, dev, blob, epoch, writer, private)
         SELECT ?1, json_extract(value, '$.rid'), (SELECT seq FROM ${T} WHERE id = ?1) + ?3 + key + 1,
                json_extract(value, '$.t'), json_extract(value, '$.dev'), json_extract(value, '$.blob'), ?8, ?7, json_extract(value, '$.p')
           FROM json_each(?2) WHERE EXISTS (SELECT 1 FROM ${T} WHERE id = ?1) AND ${live}
         ON CONFLICT (account_id, rid) DO UPDATE SET seq = excluded.seq, t = excluded.t, dev = excluded.dev, blob = excluded.blob,
              epoch = excluded.epoch, writer = excluded.writer
           WHERE records.private = excluded.private AND (excluded.t > records.t OR (excluded.t = records.t AND excluded.dev > records.dev))
         RETURNING rid`,
      ).bind(aid, data, offset, null, null, null, sp.writer, epoch, tokenHash));
      offset += part.length;
    }
    if (pairs.length) {
      // Compaction: per record, the older-epoch row it replaces goes only once a row for the new rid exists (written
      // now, or kept because it was newer). The counters drop first (same set), then the rows.
      const pj = JSON.stringify(pairs.map((r) => ({ rid: r.rid, old: r.replaces })));
      const d = `WITH p AS (SELECT json_extract(value, '$.rid') AS rid, json_extract(value, '$.old') AS old FROM json_each(?2)),
        d AS (SELECT o.rid, length(o.blob) AS n FROM p JOIN records o ON o.account_id = ?1 AND o.rid = p.old AND o.epoch < ?8 AND o.private = 0
               WHERE EXISTS (SELECT 1 FROM records nw WHERE nw.account_id = ?1 AND nw.rid = p.rid AND nw.epoch = ?8 AND nw.private = 0))`;
      stmts.push(env.DB.prepare(`${d} UPDATE ${T} SET records = MAX(0, records - (SELECT COUNT(*) FROM d)), bytes = MAX(0, bytes - (SELECT COALESCE(SUM(n), 0) FROM d))
        WHERE id = ?1 AND ${live}`).bind(aid, pj, null, null, null, null, null, epoch, tokenHash));
      stmts.push(env.DB.prepare(`${d} DELETE FROM records WHERE account_id = ?1 AND rid IN (SELECT rid FROM d) AND ${live} RETURNING rid`)
        .bind(aid, pj, null, null, null, null, null, epoch, tokenHash));
    }
    stmts.push(env.DB.prepare(`UPDATE ${T} SET seq = seq + ?2, updated_at = ?3 WHERE id = ?1 AND ${live} RETURNING seq`).bind(aid, offset, now, null, null, null, null, epoch, tokenHash));
    const results = await env.DB.batch(stmts);
    if (!results[results.length - 1].results.length) throw (await whyWriteFailed(env, account, sp, tokenHash, legacy ? null : epoch)) || new HttpError(409, 'The space changed meanwhile – try again', { code: 'CHANGED' });
    const accepted = new Set();
    const nChunks = (results.length - 1 - (pairs.length ? 2 : 0)) / 2;
    for (let i = 0; i < nChunks; i++) for (const r of results[2 * i + 1].results) accepted.add(r.rid);
    const seq = results[results.length - 1].results[0]?.seq ?? counters.seq;
    const out = { seq, accepted: accepted.size, stale: records.filter((r) => !accepted.has(r.rid)).map((r) => r.rid) };
    if (pairs.length) out.replaced = results[results.length - 2].results.map((r) => r.rid);
    return ok(out);
  }

  return null;
}
