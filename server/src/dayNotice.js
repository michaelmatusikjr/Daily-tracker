// Daily task lists (docs/sync/day-notices.md): built here, so they are right even when no phone was opened that day.
import { b64urlDecode, b64urlEncode, utf8 } from './b64.js';
import { HttpError, json, readObject, rateLimit } from './util.js';
import { authSession } from './account.js';
import { addDays, isValidTimeZone, localToUTC, wallTime } from './recur.js';
import { devicesOf, goneDelete, sendAll } from './pushOut.js';
import { listText, openTasks } from './dayList.js';

export const DAY_LIMITS = { batch: 50, late: 15 * 60000, maxRecords: 20000 };
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

export function nextNotice(am, pm, tz, after) {
  let best = null;
  const today = wallTime(after, tz).key;
  for (const k of [today, addDays(today, 1)]) {
    for (const [kind, hm] of [['am', am], ['pm', pm]]) {
      if (!hm) continue;
      const at = localToUTC(k, hm, tz);
      if (at > after && (!best || at < best.at)) best = { at, kind, date: k };
    }
  }
  return best;
}

export async function dayNoticesRoute(request, env, now) {
  if (request.method !== 'PUT') throw new HttpError(405, 'Method not allowed');
  const { account } = await authSession(request, env, now);
  await rateLimit(env, 'dayn:' + account.id, 60, now);
  const b = await readObject(request, 1024);
  const t = (v, name) => { if (v !== null && !(typeof v === 'string' && HM.test(v))) throw new HttpError(400, `${name} must be HH:MM or null`); return v; };
  const am = t(b.am ?? null, 'am'), pm = t(b.pm ?? null, 'pm');
  if (!isValidTimeZone(b.tz)) throw new HttpError(400, 'tz must be a time zone');
  if (!am && !pm) {
    await env.DB.prepare('DELETE FROM day_notices WHERE account_id = ?1').bind(account.id).run();
    return json({ ok: true, next: null, now });
  }
  const old = await env.DB.prepare('SELECT am, pm, tz, next_at FROM day_notices WHERE account_id = ?1').bind(account.id).first();
  if (old && old.am === am && old.pm === pm && old.tz === b.tz && old.next_at > now) return json({ ok: true, next: old.next_at, now });
  const n = nextNotice(am, pm, b.tz, now);
  await env.DB.prepare(
    `INSERT INTO day_notices (account_id, am, pm, tz, next_at, next_kind, next_date, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
     ON CONFLICT (account_id) DO UPDATE SET am = ?2, pm = ?3, tz = ?4, next_at = ?5, next_kind = ?6, next_date = ?7, updated_at = ?8`,
  ).bind(account.id, am, pm, b.tz, n.at, n.kind, n.date, now).run();
  return json({ ok: true, next: n.at, now });
}

// ---------- the list ----------
const ridOf = async (k) => {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(`daily-tracker/plain/p|${k}`)));
  return b64urlEncode(h);
};
// A record whose key doesn't match its rid is passed over (as on the phones).
async function rowsOf(env, spaceId, owner, prefix) {
  const rows = (await env.DB.prepare('SELECT rid, t, dev, blob, writer FROM records WHERE account_id = ?1 AND private = 0 LIMIT ?2')
    .bind(spaceId, DAY_LIMITS.maxRecords).all()).results;
  const out = [];
  for (const r of rows) {
    // CPU: read the key from the blob's first bytes (the app writes k first) and parse only the records wanted.
    let head = '';
    try { head = new TextDecoder().decode(b64urlDecode(r.blob.slice(0, 240))); } catch { /* fall back to a full parse */ }
    const hk = /^\{"k":"([^"\\]{1,170})"/.exec(head);
    if (hk && !prefix.some((p) => p.test(hk[1]))) continue;
    let rec;
    try { rec = JSON.parse(new TextDecoder().decode(b64urlDecode(r.blob))); } catch { continue; }
    if (!rec || typeof rec.k !== 'string' || rec.v == null || !prefix.some((p) => p.test(rec.k)) || rec.t !== r.t || rec.dev !== r.dev) continue;
    if ((await ridOf(rec.k)) !== r.rid) continue;
    out.push({ k: rec.k, v: rec.v, author: r.writer || owner });
  }
  return out;
}
const OWN = [/^[A-Za-z0-9_-]{1,40}\/task\//, /^fam\//];
export async function listFor(env, aid, day) {
  const own = (await rowsOf(env, aid, aid, OWN)).filter((r) => r.k.startsWith('fam/') || r.author === aid);
  const mem = await env.DB.prepare('SELECT household_id FROM household_members WHERE account_id = ?1').bind(aid).first();
  if (!mem) return openTasks({ me: aid, day, own });
  const people = (await env.DB.prepare('SELECT account_id, role FROM household_members WHERE household_id = ?1').bind(mem.household_id).all()).results;
  const hh = { id: mem.household_id, members: new Set(people.map((p) => p.account_id)), owners: new Set(people.filter((p) => p.role === 'owner').map((p) => p.account_id)) };
  const spaces = (await env.DB.prepare("SELECT id, kind FROM hh_spaces WHERE household_id = ?1 AND kind IN ('items', 'done')").bind(mem.household_id).all()).results;
  let items = [], done = [];
  for (const s of spaces) {
    // A row with no writer has no author here and counts for nothing.
    const rows = await rowsOf(env, s.id, null, s.kind === 'items' ? [/^item\//, /^meta$/] : [/^done\//]);
    if (s.kind === 'items') items = items.concat(rows); else done = done.concat(rows);
  }
  return openTasks({ me: aid, day, own, items, done, hh });
}

// ---------- cron ----------
export async function dayCron(env, now = Date.now(), { fetchImpl } = {}) {
  const out = { sent: 0, failed: 0, gone: 0, skippedLate: 0 };
  const due = (await env.DB.prepare('SELECT account_id, am, pm, tz, next_at, next_kind, next_date FROM day_notices WHERE next_at <= ?1 ORDER BY next_at LIMIT ?2')
    .bind(now, DAY_LIMITS.batch).all()).results;
  const send = [];
  for (const r of due) {
    // Moved on first (compare-and-set): a second cron run can't send the same list twice.
    const n = isValidTimeZone(r.tz) ? nextNotice(r.am, r.pm, r.tz, now) : null;
    const res = n
      ? await env.DB.prepare('UPDATE day_notices SET next_at = ?2, next_kind = ?3, next_date = ?4 WHERE account_id = ?1 AND next_at = ?5').bind(r.account_id, n.at, n.kind, n.date, r.next_at).run()
      : await env.DB.prepare('DELETE FROM day_notices WHERE account_id = ?1 AND next_at = ?2').bind(r.account_id, r.next_at).run();
    if (!res.meta?.changes) continue;
    if (now - r.next_at > DAY_LIMITS.late) { out.skippedLate++; continue; }
    send.push(r);
  }
  if (!send.length) return out;
  const devs = await devicesOf(env, send.map((r) => r.account_id));
  const jobs = [];
  for (const r of send) {
    const mine = devs.get(r.account_id) || [];
    if (!mine.length) continue;
    let rows;
    try { rows = await listFor(env, r.account_id, r.next_date); } catch (e) { console.error('day list failed', e?.message); continue; }
    if (!rows.length) continue;
    // Tapping opens the day card (js/dayLists.js).
    const enc = b64urlEncode(utf8(JSON.stringify({ ...listText(r.next_kind, rows), url: `#open/day/${r.next_date}` })));
    // One tag per day: the afternoon list replaces the morning one.
    const payload = { hh: { kr: '', e: 0, id: `day:${r.next_kind}:${r.next_date}`, enc, kind: 'day' }, url: './#today', tag: `day:${r.next_date}` };
    for (const d of mine) jobs.push({ dev: d, payload });
  }
  const res = await sendAll(env, jobs, { fetchImpl });
  out.sent = res.ok; out.failed = res.failed; out.gone = res.gone.size;
  if (res.gone.size) await env.DB.batch([...res.gone].flatMap((id) => goneDelete(env, id)));
  return out;
}

export async function purgeDayNotices(env) {
  await env.DB.prepare('DELETE FROM day_notices WHERE NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = day_notices.account_id)').run();
}
