// One-time code (server 2.9.0, docs/sync/plain-switch.md): the encryption switch rewrites one space's encrypted rows as
// readable ones in a single transaction. Remove in the cleanup release, once every account and household space has
// plain_at set (SELECT COUNT(*) FROM accounts WHERE plain_at IS NULL, and the same for hh_spaces).
import { HttpError, json, readObject, rateLimit } from './util.js';
import { authSession } from './account.js';
import { resolveSpace, accessSql } from './household.js';

const bad = (m) => new HttpError(400, m);
const CHANGED = () => new HttpError(409, 'The space changed meanwhile – try again', { code: 'CHANGED' });

/**
 * POST /api/sync/convert?space= { seq, records: [{ rid, t, dev, blob, private?, from }], skip: [rid] }
 * `from`: the encrypted row the readable record was read from (same t, dev, private; its writer is kept). Every encrypted
 * row must be named once, as a `from` or in `skip` (unreadable or superseded), and `seq` must still be the space's seq:
 * the device saw exactly what is there. The encrypted rows move to records_e2e unchanged.
 */
export async function convertRoute(request, env, now, url, L) {
  const { tokenHash, account } = await authSession(request, env, now);
  const sp = await resolveSpace(env, account, url.searchParams.get('space'), { needMember: true });
  // The own account converts itself (only it reads its private rows); household spaces are converted by an owner.
  if (sp.kind === 'acct' || (sp.kind !== 'own' && sp.member?.role !== 'owner')) throw new HttpError(403, 'Only the account itself or a household owner can switch this', { code: 'NOT_IN_HOUSEHOLD' });
  await rateLimit(env, `convert:${account.id}:${sp.id}`, L.rate.convert, now);
  if (sp.plainAt) throw new HttpError(409, 'Already switched', { code: 'PLAIN' });
  const body = await readObject(request, L.convertBody);
  if (!Number.isSafeInteger(body.seq) || body.seq < 0) throw bad('seq must be a sequence number');
  if (!Array.isArray(body.records) || body.records.length > L.maxRecords) throw bad('records must be an array');
  if (!Array.isArray(body.skip) || body.skip.length > L.maxRecords) throw bad('skip must be an array');
  const T = sp.table;
  const [cnt, rows] = await env.DB.batch([
    env.DB.prepare(`SELECT seq FROM ${T} WHERE id = ?1`).bind(sp.id),
    env.DB.prepare('SELECT rid, t, dev, private FROM records WHERE account_id = ?1').bind(sp.id),
  ]);
  if (!cnt.results[0] || cnt.results[0].seq !== body.seq) throw CHANGED();
  const old = new Map(rows.results.map((r) => [r.rid, r]));
  const rids = new Set(), named = new Set();
  let bytes = 0;
  const recs = body.records.map((r, i) => {
    const no = (m) => bad(`records[${i}]: ${m}`);
    if (!r || typeof r !== 'object') throw no('must be an object');
    if (typeof r.rid !== 'string' || !L.RID.test(r.rid) || rids.has(r.rid) || old.has(r.rid)) throw no('invalid rid');
    if (typeof r.dev !== 'string' || !L.DEV.test(r.dev)) throw no('invalid dev');
    if (!L.isBlob(r.blob)) throw no('invalid blob');
    if (r.private !== undefined && r.private !== true) throw no('private must be true when given');
    if (r.private && sp.kind !== 'own') throw no('private records only in your own account');
    const o = typeof r.from === 'string' ? old.get(r.from) : null;
    if (!o || named.has(r.from)) throw no('invalid from');
    if (o.t !== r.t || o.dev !== r.dev || !!o.private !== !!r.private) throw no('must keep its row’s time, device and kind');
    rids.add(r.rid); named.add(r.from);
    bytes += r.blob.length;
    return { rid: r.rid, t: r.t, dev: r.dev, blob: r.blob, p: r.private ? 1 : 0, from: r.from };
  });
  for (const [i, x] of body.skip.entries()) {
    if (typeof x !== 'string' || !old.has(x) || named.has(x)) throw bad(`skip[${i}]: invalid rid`);
    named.add(x);
  }
  if (named.size !== old.size) throw new HttpError(409, 'Not every row was named', { code: 'CHANGED' });

  // One transaction, every statement guarded: this session may still convert, the space is unswitched and unchanged (?8 seq).
  const guard = `${accessSql(sp.kind === 'own' ? 'own' : 'items', '?9', '?1')} AND EXISTS (SELECT 1 FROM ${T} xg WHERE xg.id = ?1 AND xg.seq = ?8 AND xg.plain_at IS NULL)`;
  const stmts = [
    env.DB.prepare(`INSERT OR REPLACE INTO records_e2e (account_id, rid, seq, t, dev, blob, epoch, writer, private, moved_at)
      SELECT account_id, rid, seq, t, dev, blob, epoch, writer, private, ?2 FROM records WHERE account_id = ?1 AND ${guard}`)
      .bind(sp.id, now, null, null, null, null, null, body.seq, tokenHash),
    env.DB.prepare(`DELETE FROM records WHERE account_id = ?1 AND ${guard}`).bind(sp.id, null, null, null, null, null, null, body.seq, tokenHash),
  ];
  let offset = 0;
  for (const part of L.chunks(recs)) {
    stmts.push(env.DB.prepare(
      `INSERT INTO records (account_id, rid, seq, t, dev, blob, epoch, writer, private)
       SELECT ?1, json_extract(value, '$.rid'), ?8 + ?3 + key + 1, json_extract(value, '$.t'), json_extract(value, '$.dev'), json_extract(value, '$.blob'), 0,
              (SELECT e.writer FROM records_e2e e WHERE e.account_id = ?1 AND e.rid = json_extract(value, '$.from')), json_extract(value, '$.p')
         FROM json_each(?2) WHERE ${guard}`,
    ).bind(sp.id, JSON.stringify(part), offset, null, null, null, null, body.seq, tokenHash));
    offset += part.length;
  }
  stmts.push(env.DB.prepare(`UPDATE ${T} SET seq = seq + ?2, records = ?3, bytes = ?4, plain_at = ?5, updated_at = ?5 WHERE id = ?1 AND ${guard} RETURNING seq`)
    .bind(sp.id, recs.length, recs.length, bytes, now, null, null, body.seq, tokenHash));
  const res = await env.DB.batch(stmts);
  const done = res[res.length - 1].results[0];
  if (!done) {
    if (!(await env.DB.prepare('SELECT 1 FROM sessions WHERE token_hash = ?1').bind(tokenHash).first())) throw new HttpError(401, 'Not signed in');
    throw CHANGED();
  }
  return json({ seq: done.seq, converted: recs.length, moved: old.size, plain: true, now });
}
