// Encrypted record sync (docs/sync/records.md, server-api.md): opaque records { rid, t, dev, blob }. A write wins when its
// (t, dev) is greater than the stored one; every accepted write gets a higher `seq`, the cursor for the next pull.
import { HttpError, json, readObject, rateLimit } from './util.js';
import { authSession } from './account.js';
import { resolveSpace, accessSql, epochSql, checkWriteEpoch, whyWriteFailed } from './household.js';
import { convertRoute, sampleRoute } from './plainSwitch.js';

export const SYNC_LIMITS = {
  pushRecords: 500,
  blobChars: 256 * 1024,
  pushBody: 4 * 1024 * 1024,
  pullDefault: 500, pullMax: 1000,
  pullChars: 4 * 1024 * 1024,
  maxRecords: 200000,
  maxBytes: 200 * 1024 * 1024,
  futureMs: 86400000,                // t may be at most 1 day ahead of the server clock
  chunkChars: 900 * 1024,
  rate: { push: 600, pull: 1200, convert: 20 },
  convertBody: 24 * 1024 * 1024,
};
const S = SYNC_LIMITS;
const bad = (m) => new HttpError(400, m);
const RID = /^[A-Za-z0-9_-]{43}$/;
const DEV = /^[A-Za-z0-9_-]{22}$/;
const isBlob = (v) => typeof v === 'string' && v.length >= 38 && v.length <= S.blobChars && v.length % 4 !== 1 && /^[A-Za-z0-9_-]+$/.test(v);
const newer = (t1, d1, t2, d2) => t1 > t2 || (t1 === t2 && d1 > d2);

/**
 * Validate a push body: duplicates (same rid) reduced to the latest. `replaces`: the older-epoch row this record
 * re-encrypts. `private: true`: an account-private record (own account only).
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

/** SQL: space ?1 (in table T) is switched (yes) or not yet (!yes). */
const plainSql = (T, yes) => `EXISTS (SELECT 1 FROM ${T} xz WHERE xz.id = ?1 AND xz.plain_at IS ${yes ? 'NOT ' : ''}NULL)`;
async function whyPlainFailed(env, account, sp, tokenHash) {
  if (!(await env.DB.prepare('SELECT 1 FROM sessions WHERE token_hash = ?1').bind(tokenHash).first())) return new HttpError(401, 'Not signed in');
  try { if (!(await resolveSpace(env, account, sp.kind === 'own' ? null : sp.id, { needMember: true })).canWrite) return new HttpError(403, 'Not in this household', { code: 'NOT_IN_HOUSEHOLD' }); } catch (e) { return e; }
  return null;
}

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

export async function syncRoute(request, env, now, path, url) {
  const M = request.method;
  const ok = (data) => json({ ...data, now });
  if (path === '/api/sync/e2e-sample' && M === 'GET') return sampleRoute(request, env, now, S);
  if (path === '/api/sync/convert' && M === 'POST') return convertRoute(request, env, now, url, { ...S, RID, DEV, isBlob, chunks });

  if (path === '/api/sync/pull' && M === 'GET') {
    // No sync pause here: pull keeps working, so nobody is kept from getting their data onto a device.
    const { account } = await authSession(request, env, now);
    const epochs = url.searchParams.get('epochs') === '1';
    const sp = await resolveSpace(env, account, url.searchParams.get('space'), { needMember: !epochs });
    if (!epochs && (sp.kind !== 'own' || sp.epoch > 0 || sp.member || sp.rotateDue)) throw new HttpError(409, 'Update the app to continue', { code: 'UPDATE_APP' });
    // A switched space's rows are readable JSON: only an app that knows that (plain=1) may get them.
    const plainOk = url.searchParams.get('plain') === '1';
    if (sp.plainAt && !plainOk) throw new HttpError(409, 'Update the app to continue', { code: 'UPDATE_APP' });
    await rateLimit(env, sp.kind === 'own' ? 'pull:' + account.id : `pull:${account.id}:${sp.id}`, S.rate.pull, now);
    const since = Number(url.searchParams.get('since') ?? 0);
    const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : S.pullDefault;
    if (!Number.isSafeInteger(since) || since < 0) throw bad('since must be a sequence number');
    if (!Number.isInteger(limit) || limit < 1 || limit > S.pullMax) throw bad(`limit must be 1–${S.pullMax}`);
    // Private rows (acct/*) go only to the account itself, and only to apps that know them (epochs=1).
    const priv = epochs && sp.kind === 'own' ? '' : ' AND private = 0';
    const [acc, sizes, old] = await env.DB.batch([
      env.DB.prepare(`SELECT seq FROM ${sp.table} WHERE id = ?1`).bind(sp.id),
      env.DB.prepare(`SELECT seq, length(blob) AS n FROM records WHERE account_id = ?1 AND seq > ?2${priv} ORDER BY seq LIMIT ?3`).bind(sp.id, since, limit),
      env.DB.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1 AND epoch < ?2 AND private = 0').bind(sp.id, epochs && !sp.plainAt ? sp.epoch : 0),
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
    const extra = epochs ? { epoch: sp.epoch, rotateDue: sp.rotateDue, oldRows: old.results[0]?.n || 0, ...(plainOk ? { plain: !!sp.plainAt } : {}) } : {};
    return ok({ records, seq: more ? cutoff : Math.max(accSeq, cutoff), more, username: account.username, displayName: account.display_name || null, ...extra });
  }

  if (path === '/api/sync/push' && M === 'POST') {
    const { tokenHash, account } = await authSession(request, env, now);
    const sp = await resolveSpace(env, account, url.searchParams.get('space'));
    if (!sp.canWrite) throw new HttpError(403, 'Not in this household', { code: 'NOT_IN_HOUSEHOLD' });
    await rateLimit(env, sp.kind === 'own' ? 'push:' + account.id : `push:${account.id}:${sp.id}`, S.rate.push, now);
    const body = await readObject(request, S.pushBody);
    const records = validatePush(body, now);
    if (sp.kind !== 'own' && records.some((r) => r.private)) throw new HttpError(403, 'Private records only in your own account', { code: 'NOT_IN_HOUSEHOLD' });
    // A switched space takes only readable writes (plain: true), under no keyring epoch; an encrypted one only encrypted writes.
    const plain = !!sp.plainAt;
    if (body.plain !== undefined && body.plain !== true) throw bad('plain must be true when given');
    if (plain && body.plain !== true) throw new HttpError(409, 'Update the app to continue', { code: 'UPDATE_APP' });
    if (!plain && body.plain === true) throw new HttpError(409, 'This space isn’t switched yet', { code: 'NOT_PLAIN' });
    if (plain && records.some((r) => r.replaces)) throw bad('Nothing to replace in a switched space');
    if (!plain && body.epoch === undefined && sp.kind === 'own') sp.member = await env.DB.prepare('SELECT role FROM household_members WHERE account_id = ?1').bind(account.id).first();
    const legacy = !plain && body.epoch === undefined;
    const epoch = plain ? 0 : checkWriteEpoch(sp, body.epoch);
    const aid = sp.id;
    const counters = sp.kind === 'own' ? account : await env.DB.prepare(`SELECT seq, records, bytes FROM ${sp.table} WHERE id = ?1`).bind(aid).first();
    if (!counters) throw new HttpError(403, 'Not in this household', { code: 'NOT_IN_HOUSEHOLD' });
    if (!records.length) return ok({ seq: counters.seq, accepted: 0, stale: [] });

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
    // A compaction batch may go over the limits by at most what the replaced rows hold (deleted in the same batch).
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

    // One transaction: every statement needs this session to still exist with write access (?9) and the keyring to still be
    // at this epoch (?8): a push racing a sign-out, restart, removal or rotation either commits first or writes nothing.
    const T = sp.table;
    const live = `${accessSql(sp.kind, '?9', '?1')} AND ${plain ? plainSql(T, true) : `${epochSql(sp.kind, '?1', '?8')} AND ${plainSql(T, false)}`}${legacy ? ' AND NOT EXISTS (SELECT 1 FROM household_members WHERE account_id = ?1)' : ''}`;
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
      // Compaction: the older-epoch row goes only once a row for the new rid exists.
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
    if (!results[results.length - 1].results.length) {
      const sw = await env.DB.prepare(`SELECT plain_at FROM ${T} WHERE id = ?1`).bind(aid).first();
      if (sw && !!sw.plain_at !== plain) throw new HttpError(409, 'The space changed meanwhile – try again', { code: 'CHANGED' });
      throw (plain ? await whyPlainFailed(env, account, sp, tokenHash) : await whyWriteFailed(env, account, sp, tokenHash, legacy ? null : epoch)) || new HttpError(409, 'The space changed meanwhile – try again', { code: 'CHANGED' });
    }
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
