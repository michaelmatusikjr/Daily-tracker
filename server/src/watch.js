// Households stage 4b (SYNC.md › Households › Stage 4, "Stage 4b as built"; server 1.11.0, migration 0009): Watch an item or a
// whole person, "done" and "past due" notifications, and Nudge. The server matches on opaque TAGS only (HMAC under a key the
// household holds) and forwards ciphertext: it never sees item names, titles or notification text.
//
//   PUT  /api/household/watches   { tz, watches: [{ id, keyring, epoch, tag, scope?, kinds, rule?, enc? }] }  full replace, ≤ 200
//   GET  /api/household/watched?keyring=<id>   → { epoch, tags }   tags of other people's watches on that keyring (the caller must hold it)
//   POST /api/household/events    { events: [{ keyring, epoch, tags[1..2], date, id, enc }] }   → { watchers, delivered }
//   POST /api/household/nudge     { to, epoch, id, enc }   (owners only)  → { delivered }
//   POST /api/household/assign    { to, epoch, id, enc }   (owners only; #170, server 1.13.0)  → { delivered }   "X assigned you Y": own limits, not blocked by Nudge mute
//   POST /api/household/nudge/mute { mute }   → { ok, muteNudges }
//   POST /api/household/device    { deviceId, token }   → { ok }   ties this push device to the session's account (devices made with the
//                                  register key have no account; household pushes go to the account's devices)
//   GET  /api/household/watchers  → { watchers: [{ accountId, username, displayName, items, person }], muteNudges }
//   PUT  /api/household/reminders { tz, items: [{ item, rev, reminders: [{ id, to, keyring, epoch, tag, encEpoch, ptag, rule, enc }] }] }
//        (owners only; server 2.0.0, migration 0010)  full replace per item  → { ok, items, rows, stale }   household task reminders for the assignees
//   GET  /api/household/reminders  (owners)  → { items: [{ item, rev, count }] }
//   POST /api/household/thanks    { to, epoch, id, enc, kind: 'thanks' | 'dofor', keyring? (default `to`; or 'hk:<household id>') }  (any member to any member; sealed under the household keyring; the server adds the proven sender as plaintext hh.from; server 2.0.0)  → { delivered }
//
// Cron: `watchCron` sends the past-due pushes (at due time + grace, unless that date was marked done by an event); `remindCron` sends the
// household reminders an owner's device scheduled (SYNC.md › 2.0 household reminders). Every household push carries a non-secret `kind`.
import { b64Exact } from './account.js';
import { HttpError, readObject, rateLimit, rateBump, sha256Hex, timingSafeEqual } from './util.js';
import { isDateKey, isValidTimeZone, nextFire, wallTime, addDays } from './recur.js';
import { importVapidKeys, sendPush } from './webpush.js';
import { ENT, CUR, HOLDS, keyringOf, membershipOf } from './household.js';

export const WATCH_LIMITS = {
  maxWatches: 200,
  body: 256 * 1024,
  smallBody: 16 * 1024,
  maxEnc: 2048,                 // base64url characters of one encrypted text (iv + AES-GCM of { title, body })
  maxDates: 400,
  maxGraceMin: 240,
  defaultGraceMin: 15,
  maxLinkedDevices: 5,          // devices.account_id + household_devices per account (as maxDevicesPerAccount)
  eventPushPerHour: 30,         // event pushes from one sender to one watcher
  maxEvents: 10,                // per request
  lateWindowMs: 15 * 60000,     // past-due pushes more than 15 min late are skipped, never sent late (as for reminders)
  newWatchGraceMs: 60000,
  doneKeepMs: 3 * 86400000,     // watch_done rows are purged after 3 days
  cronBatch: 200,
  concurrency: 6,
  rate: { watches: 120, events: 600 },       // per hour, per account
  nudge: { perPair: 3, perRecipientDay: 20 },
  assign: { perPair: 30, perRecipientDay: 200 },   // #170: assignment pushes (separate from Nudge; no mute)
  thanks: { perPair: 20, perRecipientDay: 100 },   // 2.0: "Thank you" replies (any member to any member)
  dofor: { perPair: 30, perRecipientDay: 200 },    // 2.0: "<doer> did <task> for you"
  maxRemindItems: 30,           // items per PUT /reminders
  maxRemindersPerItem: 12,
  maxRemindRows: 400,           // per household
  rate_remind: 120,             // PUT /reminders per hour per account
};
const L = WATCH_LIMITS;
const bad = (m, extra) => new HttpError(400, m, extra);
const coded = (status, message, code, extra = {}) => new HttpError(status, message, { code, ...extra });
const NOT_IN = () => coded(403, 'Not in this household', 'NOT_IN_HOUSEHOLD');
const ID64 = /^[A-Za-z0-9_-]{1,64}$/;
const ID22 = /^[A-Za-z0-9_-]{22}$/;
const KINDS = ['done', 'pastdue'];
const RECUR_TYPES = ['none', 'daily', 'weekdays', 'weekly', 'monthly', 'interval'];
const encOf = (v, name) => {
  if (typeof v !== 'string' || v.length < 24 || v.length > L.maxEnc || !/^[A-Za-z0-9_-]+$/.test(v)) throw bad(`${name} must be base64url text (24–${L.maxEnc} characters)`);
  return v;
};
const dateList = (v, name) => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > L.maxDates || !v.every(isDateKey)) throw bad(`${name} must be a list of up to ${L.maxDates} YYYY-MM-DD dates`);
  return [...new Set(v)].sort();
};

/** The past-due rule (same shape as a reminder rule, plus graceMin) → cleaned { time, graceMin, recur, date, exceptions, skipDates, until, fireTime }. */
export function validateWatchRule(r, name = 'rule') {
  if (!r || typeof r !== 'object' || Array.isArray(r)) throw bad(`${name} must be an object`);
  if (typeof r.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(r.time)) throw bad(`${name}.time must be HH:MM`);
  const graceMin = r.graceMin === undefined ? L.defaultGraceMin : r.graceMin;
  if (!Number.isInteger(graceMin) || graceMin < 0 || graceMin > L.maxGraceMin) throw bad(`${name}.graceMin must be 0–${L.maxGraceMin}`);
  const rc = r.recur || { type: 'none' };
  if (!rc || typeof rc !== 'object' || !RECUR_TYPES.includes(rc.type)) throw bad(`${name}.recur.type is invalid`);
  const recur = { type: rc.type };
  let date = null;
  if (rc.type === 'none') {
    if (!isDateKey(r.date)) throw bad(`${name}.date (YYYY-MM-DD) is required for one-off rules`);
    date = r.date;
  } else {
    if (!isDateKey(rc.start)) throw bad(`${name}.recur.start must be YYYY-MM-DD`);
    recur.start = rc.start;
    if (rc.type === 'weekly') {
      const days = rc.days ?? [];
      if (!Array.isArray(days) || days.length > 7 || !days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) throw bad(`${name}.recur.days must be weekday numbers 0–6`);
      recur.days = [...new Set(days)].sort();
    }
    if (rc.type === 'interval') {
      if (!Number.isInteger(rc.interval) || rc.interval < 1 || rc.interval > 366) throw bad(`${name}.recur.interval must be 1–366`);
      recur.interval = rc.interval;
    }
  }
  if (r.until !== undefined && r.until !== null && !isDateKey(r.until)) throw bad(`${name}.until must be YYYY-MM-DD`);
  // The push goes out at due time + grace, capped at 23:59 (a rule never crosses midnight).
  const [hh, mm] = r.time.split(':').map(Number);
  const m = Math.min(hh * 60 + mm + graceMin, 1439);
  const fireTime = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return { time: r.time, graceMin, fireTime, recur, date, exceptions: dateList(r.exceptions, `${name}.exceptions`), skipDates: dateList(r.skipDates, `${name}.skipDates`), until: r.until || null };
}
/** A stored rule (+ tz) as nextFire() wants it: fires at fireTime on the occurrence's own date. */
const schedRule = (def) => ({ time: def.fireTime, offsetDays: 0, recur: def.recur, date: def.date, exceptions: def.exceptions, skipDates: def.skipDates, until: def.until });

export function validateWatches(body) {
  if (!isValidTimeZone(body.tz)) throw bad('tz must be an IANA time zone');
  if (!Array.isArray(body.watches) || body.watches.length > L.maxWatches) throw bad(`watches must be a list of at most ${L.maxWatches}`);
  const seen = new Set();
  const list = body.watches.map((w, i) => {
    const name = `watches[${i}]`;
    if (!w || typeof w !== 'object' || Array.isArray(w)) throw bad(`${name} must be an object`);
    if (typeof w.id !== 'string' || !ID64.test(w.id)) throw bad(`${name}.id is invalid`);
    if (seen.has(w.id)) throw bad(`${name}: duplicate id`);
    seen.add(w.id);
    const keyring = keyringOf(w.keyring).kr;
    if (!Number.isSafeInteger(w.epoch) || w.epoch < 0) throw bad(`${name}.epoch is invalid`);
    const tag = b64Exact(w.tag, 32, `${name}.tag`);
    const scope = w.scope === undefined ? 'item' : w.scope;
    if (scope !== 'item' && scope !== 'person') throw bad(`${name}.scope must be item or person`);
    if (!Array.isArray(w.kinds) || !w.kinds.length || w.kinds.length > 2 || !w.kinds.every((k) => KINDS.includes(k)) || new Set(w.kinds).size !== w.kinds.length) throw bad(`${name}.kinds is invalid`);
    const kinds = KINDS.filter((k) => w.kinds.includes(k));
    let rule = null, enc = null;
    if (kinds.includes('pastdue')) {
      if (scope === 'person') throw bad(`${name}: a person watch is for done only`);
      rule = validateWatchRule(w.rule, `${name}.rule`);
      enc = encOf(w.enc, `${name}.enc`);
    } else if ((w.rule !== undefined && w.rule !== null) || (w.enc !== undefined && w.enc !== null)) throw bad(`${name}: rule and enc are for past-due watches only`);
    return { id: w.id, keyring, epoch: w.epoch, tag, scope, kinds, rule, enc };
  });
  return { tz: body.tz, watches: list };
}

// ---------- push helpers ----------
async function vapidOf(env) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return null;
  try { return { vapid: await importVapidKeys(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY), subject: env.VAPID_SUBJECT || 'mailto:admin@example.invalid' }; } catch { return null; }
}
const goneDelete = (env, id) => [
  env.DB.prepare('DELETE FROM rules WHERE device_id = ?1').bind(id),
  env.DB.prepare('DELETE FROM fired WHERE device_id = ?1').bind(id),
  env.DB.prepare('DELETE FROM household_devices WHERE device_id = ?1').bind(id),
  env.DB.prepare('DELETE FROM devices WHERE id = ?1').bind(id),
];
/**
 * Send `jobs` = [{ dev: { id, endpoint, p256dh, auth }, payload }] with a small worker pool. → { ok, failed, gone: [device ids] }.
 * A failed send is not retried (a notification is time-bound); a gone device (404 / 410) is deleted by the caller.
 */
async function sendAll(env, jobs, { fetchImpl = fetch } = {}) {
  const out = { ok: 0, failed: 0, gone: new Set() };
  if (!jobs.length) return out;
  const v = await vapidOf(env);
  if (!v) { out.failed = jobs.length; return out; }
  const authCache = new Map();
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const j = jobs[next++];
      if (out.gone.has(j.dev.id)) continue;
      try {
        const res = await sendPush({ endpoint: j.dev.endpoint, p256dh: j.dev.p256dh, auth: j.dev.auth }, j.payload, { vapid: v.vapid, subject: v.subject, authCache, fetchImpl });
        if (res.gone) out.gone.add(j.dev.id); else if (res.ok) out.ok++; else out.failed++;
      } catch (e) { out.failed++; console.error('household push failed', e?.message); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(L.concurrency, jobs.length) }, worker));
  return out;
}
async function devicesOf(env, accountIds) {
  if (!accountIds.length) return new Map();
  // The account's own devices plus the register-key devices it tied to itself (household_devices; devices.account_id stays untouched).
  const rows = (await env.DB.prepare(
    `SELECT id, account_id, endpoint, p256dh, auth FROM devices WHERE account_id IN (SELECT value FROM json_each(?1))
     UNION
     SELECT d.id, h.account_id, d.endpoint, d.p256dh, d.auth FROM household_devices h JOIN devices d ON d.id = h.device_id
      WHERE h.account_id IN (SELECT value FROM json_each(?1))
        AND EXISTS (SELECT 1 FROM household_members m WHERE m.account_id = h.account_id)`,
  ).bind(JSON.stringify(accountIds)).all()).results;
  const m = new Map();
  for (const r of rows) (m.get(r.account_id) || m.set(r.account_id, []).get(r.account_id)).push(r);
  return m;
}
/** The push payload of a household notification. `kind` is not secret (the server knows which route sent it): the service worker shows a kind-specific text when it can't decrypt. */
export const PUSH_KINDS = ['done', 'pastdue', 'nudge', 'assign', 'reminder', 'thanks', 'dofor'];
// `from` (thanks / dofor only): the sender's account id, set by the SERVER from the session (the ciphertext's own sender name is never trusted).
const householdPayload = (kr, e, id, enc, tag, kind, from = null) => ({ hh: { kr, e, id, enc, kind, ...(from ? { from } : {}) }, url: './#today', tag });

/** A household reminder rule: { time (the fire time), offsetDays -1..1, recur, date, exceptions, skipDates, until }; fire time = time + offsetDays like a reminder rule. */
export function validateRemindRule(r, name = 'rule') {
  if (!r || typeof r !== 'object' || Array.isArray(r)) throw bad(`${name} must be an object`);
  if (typeof r.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(r.time)) throw bad(`${name}.time must be HH:MM`);
  const offsetDays = r.offsetDays === undefined ? 0 : r.offsetDays;
  if (!Number.isInteger(offsetDays) || offsetDays < -1 || offsetDays > 1) throw bad(`${name}.offsetDays must be -1, 0 or 1`);
  const base = validateWatchRule({ ...r, graceMin: 0 }, name);
  return { time: r.time, offsetDays, recur: base.recur, date: base.date, exceptions: base.exceptions, skipDates: base.skipDates, until: base.until };
}
const ptagOf = (v, name) => {
  if (typeof v !== 'string' || !/^fam:[A-Za-z0-9_-]{1,40}$/.test(v)) throw bad(`${name} must be fam:<item id>`);
  return v;
};
export function validateReminders(body) {
  if (!isValidTimeZone(body.tz)) throw bad('tz must be an IANA time zone');
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > L.maxRemindItems) throw bad(`items must be a list of 1–${L.maxRemindItems}`);
  const seenItems = new Set(), seenIds = new Set();
  const items = body.items.map((it, i) => {
    const name = `items[${i}]`;
    if (!it || typeof it !== 'object' || Array.isArray(it)) throw bad(`${name} must be an object`);
    if (typeof it.item !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(it.item)) throw bad(`${name}.item is invalid`);
    if (seenItems.has(it.item)) throw bad(`${name}: duplicate item`);
    seenItems.add(it.item);
    if (!Number.isSafeInteger(it.rev) || it.rev < 0) throw bad(`${name}.rev is invalid`);
    if (!Array.isArray(it.reminders) || it.reminders.length > L.maxRemindersPerItem) throw bad(`${name}.reminders must be a list of at most ${L.maxRemindersPerItem}`);
    const reminders = it.reminders.map((r, j) => {
      const rn = `${name}.reminders[${j}]`;
      if (!r || typeof r !== 'object' || Array.isArray(r)) throw bad(`${rn} must be an object`);
      if (typeof r.id !== 'string' || !ID64.test(r.id)) throw bad(`${rn}.id is invalid`);
      if (seenIds.has(r.id)) throw bad(`${rn}: duplicate id`);
      seenIds.add(r.id);
      if (typeof r.to !== 'string' || !ID22.test(r.to)) throw bad(`${rn}.to is invalid`);
      const keyring = keyringOf(r.keyring).kr;
      if (!Number.isSafeInteger(r.epoch) || r.epoch < 0) throw bad(`${rn}.epoch is invalid`);
      if (!Number.isSafeInteger(r.encEpoch) || r.encEpoch < 0) throw bad(`${rn}.encEpoch is invalid`);
      const ptag = ptagOf(r.ptag, `${rn}.ptag`);
      if (ptag !== `fam:${it.item}`) throw bad(`${rn}.ptag must name the item`);
      return { id: r.id, to: r.to, keyring, epoch: r.epoch, tag: b64Exact(r.tag, 32, `${rn}.tag`), encEpoch: r.encEpoch, ptag, rule: validateRemindRule(r.rule, `${rn}.rule`), enc: encOf(r.enc, `${rn}.enc`) };
    });
    return { item: it.item, rev: it.rev, reminders };
  });
  return { tz: body.tz, items };
}

// ---------- routes ----------
/** /api/household/{watches,watched,watchers,events,nudge,nudge/mute}; the caller is authenticated by householdRoute. */
export async function watchRoute({ request, env, now, path, ip, account, ok, fetchImpl }) {
  const M = request.method;
  const aid = account.id;
  const read = () => rateLimit(env, 'hhr:' + aid, 1200, now);

  if (path === '/api/household/watches' && M === 'PUT') {
    await rateLimit(env, 'hw:' + aid, L.rate.watches, now);
    const m = await membershipOf(env, aid);
    if (!m) throw NOT_IN();
    const { tz, watches } = validateWatches(await readObject(request, L.body));
    // The watcher must be entitled to each keyring and hold its epoch (and the epoch can't be in the future).
    if (watches.length) {
      const rows = (await env.DB.prepare(
        `SELECT id FROM (SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.k') AS k, json_extract(value, '$.e') AS e FROM json_each(?1))
          WHERE NOT COALESCE(${ENT('k', '?2')} AND ${HOLDS('k', 'e', '?2')} AND e <= ${CUR('k')}, 0)`,
      ).bind(JSON.stringify(watches.map((w) => ({ id: w.id, k: w.keyring, e: w.epoch }))), aid).all()).results;
      if (rows.length) throw coded(403, 'You can only watch what you can read', 'NOT_ENTITLED', { ids: rows.map((r) => r.id) });
    }
    const old = (await env.DB.prepare('SELECT id, created_at FROM watches WHERE watcher = ?1').bind(aid).all()).results;
    const known = new Map(old.map((r) => [r.id, r.created_at]));
    const doneRows = (await env.DB.prepare('SELECT watch_id, date FROM watch_done WHERE watcher = ?1').bind(aid).all()).results;
    const doneBy = new Map();
    for (const r of doneRows) (doneBy.get(r.watch_id) || doneBy.set(r.watch_id, new Set()).get(r.watch_id)).add(r.date);
    const stmts = [env.DB.prepare('DELETE FROM watches WHERE watcher = ?1').bind(aid)];
    for (const w of watches) {
      let nextAt = null, nextDate = null;
      const def = w.rule ? { ...w.rule, tz } : null;
      if (def) {
        const from = known.has(w.id) ? now - L.lateWindowMs : now - L.newWatchGraceMs;
        const nx = nextFire(schedRule(def), tz, from, { fired: doneBy.get(w.id) || null });
        if (nx) { nextAt = nx.at; nextDate = nx.date; }
      }
      stmts.push(env.DB.prepare(
        'INSERT INTO watches (watcher, id, household_id, keyring, epoch, tag, scope, kinds, rule, enc, next_at, next_date, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)',
      ).bind(aid, w.id, m.household_id, w.keyring, w.epoch, w.tag, w.scope, JSON.stringify(w.kinds), def ? JSON.stringify(def) : null, w.enc, nextAt, nextDate, known.get(w.id) ?? now));
    }
    await env.DB.batch(stmts);
    return ok({ ok: true, count: watches.length });
  }

  if (path === '/api/household/watched' && M === 'GET') {
    await read();
    const kr = keyringOf(new URL(request.url).searchParams.get('keyring')).kr;
    const row = await env.DB.prepare(`SELECT ${ENT('?1', '?2')} AS ent, ${CUR('?1')} AS cur`).bind(kr, aid).first();
    if (!row?.ent || row.cur === null) throw NOT_IN();
    const tags = (await env.DB.prepare(
      `SELECT DISTINCT tag FROM watches w WHERE w.keyring = ?1 AND w.watcher != ?2 AND ${ENT('w.keyring', 'w.watcher')} LIMIT 1000`,
    ).bind(kr, aid).all()).results.map((r) => r.tag);
    // 2.0: a household reminder listens for completions of its item too (it is cancelled for that day).
    const mine = await membershipOf(env, aid);
    if (mine) {
      const rt = (await env.DB.prepare('SELECT DISTINCT tag FROM hh_reminders WHERE household_id = ?1 AND keyring = ?2 LIMIT 1000').bind(mine.household_id, kr).all()).results.map((r) => r.tag);
      for (const t of rt) if (!tags.includes(t)) tags.push(t);
    }
    return ok({ epoch: row.cur, tags });
  }

  if (path === '/api/household/watchers' && M === 'GET') {
    await read();
    const m = await membershipOf(env, aid);
    if (!m) throw NOT_IN();
    const rows = (await env.DB.prepare(
      `SELECT w.watcher AS aid, a.username, a.display_name, SUM(CASE WHEN w.scope = 'item' AND w.kinds LIKE '%"done"%' THEN 1 ELSE 0 END) AS items, MAX(CASE WHEN w.scope = 'person' THEN 1 ELSE 0 END) AS person
         FROM watches w JOIN accounts a ON a.id = w.watcher
        WHERE w.keyring = ?1 AND w.watcher != ?1 AND ${ENT('w.keyring', 'w.watcher')} GROUP BY w.watcher ORDER BY a.username`,
    ).bind(aid).all()).results;
    const me = await env.DB.prepare('SELECT mute_nudges FROM household_members WHERE account_id = ?1').bind(aid).first();
    return ok({ watchers: rows.map((r) => ({ accountId: r.aid, username: r.username, displayName: r.display_name || null, items: r.items || 0, person: !!r.person })), muteNudges: !!me?.mute_nudges });
  }

  if (path === '/api/household/events' && M === 'POST') {
    await rateLimit(env, 'hev:' + aid, L.rate.events, now);
    const m = await membershipOf(env, aid);
    if (!m) throw NOT_IN();
    const b = await readObject(request, L.smallBody * 4);
    if (!Array.isArray(b.events) || !b.events.length || b.events.length > L.maxEvents) throw bad(`events must be a list of 1–${L.maxEvents}`);
    const today = wallTime(now, 'UTC').key;
    const events = b.events.map((e, i) => {
      const name = `events[${i}]`;
      if (!e || typeof e !== 'object') throw bad(`${name} must be an object`);
      const keyring = keyringOf(e.keyring).kr;
      if (!Number.isSafeInteger(e.epoch) || e.epoch < 0) throw bad(`${name}.epoch is invalid`);
      if (!Array.isArray(e.tags) || e.tags.length < 1 || e.tags.length > 2) throw bad(`${name}.tags must be 1 or 2 tags`);
      const tags = [...new Set(e.tags.map((t, j) => b64Exact(t, 32, `${name}.tags[${j}]`)))];
      if (!isDateKey(e.date) || e.date < addDays(today, -3) || e.date > addDays(today, 2)) throw bad(`${name}.date must be a recent YYYY-MM-DD date`);
      if (typeof e.id !== 'string' || !ID22.test(e.id)) throw bad(`${name}.id is invalid`);
      return { keyring, epoch: e.epoch, tags, date: e.date, id: e.id, itemTag: tags[0], enc: encOf(e.enc, `${name}.enc`) };
    });
    // The sender must be entitled to each keyring, at its current epoch.
    for (const e of events) {
      const row = await env.DB.prepare(`SELECT ${ENT('?1', '?2')} AS ent, ${CUR('?1')} AS cur`).bind(e.keyring, aid).first();
      if (!row?.ent || row.cur === null) throw NOT_IN();
      if (row.cur !== e.epoch) throw coded(409, 'The keys changed – try again', 'EPOCH', { keyring: e.keyring, epoch: row.cur });
    }
    const notify = []; // { watcher, payload }
    for (const e of events) {
      const ws = (await env.DB.prepare(
        `SELECT w.watcher, w.id, w.scope, w.kinds FROM watches w WHERE w.keyring = ?1 AND w.watcher != ?2
            AND w.tag IN (SELECT value FROM json_each(?3)) AND ${ENT('w.keyring', 'w.watcher')}`,
      ).bind(e.keyring, aid, JSON.stringify(e.tags)).all()).results;
      const per = new Map(); // one push per watcher and event
      for (const w of ws) {
        let fresh = true;
        if (w.scope === 'person') {
          // A person watch notifies once per item and date too (a random tag can't make it spam).
          const r = await env.DB.prepare("INSERT OR IGNORE INTO watch_done (watcher, watch_id, date, kind, at) VALUES (?1, ?2, ?3, ?4, ?5)").bind(w.watcher, w.id, e.date, 'p:' + e.itemTag, now).run();
          fresh = !!r.meta.changes;
        } else {
          // The completion is recorded for every watch of the item (it cancels the past-due push); an item is notified once
          // per date (un-check and check again the same day: no second note).
          const r = await env.DB.prepare("INSERT OR IGNORE INTO watch_done (watcher, watch_id, date, kind, at) VALUES (?1, ?2, ?3, 'done', ?4)").bind(w.watcher, w.id, e.date, now).run();
          fresh = !!r.meta.changes;
        }
        if (fresh && !per.has(w.watcher) && JSON.parse(w.kinds).includes('done')) {
          per.set(w.watcher, false);
          // 2.1 (#172 item 14): one push per watcher and event id. A family completion posts the same id on the household keyring
          // (item followers) and on the doer's keyring (person watches); a watcher of both got two pushes, and iOS doesn't collapse
          // them by tag. Checked before the rate count, so a repeat post doesn't use up the hourly allowance (QA L1).
          const r = await env.DB.prepare("INSERT OR IGNORE INTO watch_done (watcher, watch_id, date, kind, at) VALUES (?1, '#ev', ?2, ?3, ?4)").bind(w.watcher, e.date, 'e:' + e.id, now).run();
          // At most 30 event pushes an hour from one sender to one watcher.
          if (r.meta.changes && (await rateBump(env, `evp:${aid}:${w.watcher}`, now)) <= L.eventPushPerHour) per.set(w.watcher, true);
        }
      }
      for (const [watcher, send] of per) if (send) notify.push({ watcher, payload: householdPayload(e.keyring, e.epoch, e.id, e.enc, `hh:${e.id}`, 'done', aid) }); // 2.1 (#172 item 18): `from` = the proven poster
      // 2.0: a completion cancels the household reminders of that item (that person's, for Everyone) on that day.
      await env.DB.prepare(
        `INSERT OR IGNORE INTO hh_reminder_done (household_id, id, date, at)
         SELECT household_id, id, ?3, ?4 FROM hh_reminders WHERE household_id = ?5 AND keyring = ?1 AND tag IN (SELECT value FROM json_each(?2))`,
      ).bind(e.keyring, JSON.stringify(e.tags), e.date, now, m.household_id).run();
    }
    const devs = await devicesOf(env, [...new Set(notify.map((n) => n.watcher))]);
    const jobs = [];
    for (const n of notify) for (const d of devs.get(n.watcher) || []) jobs.push({ dev: d, payload: n.payload });
    const res = await sendAll(env, jobs, { fetchImpl });
    if (res.gone.size) await env.DB.batch([...res.gone].flatMap((id) => goneDelete(env, id)));
    return ok({ watchers: new Set(notify.map((n) => n.watcher)).size, delivered: res.ok });
  }

  if (path === '/api/household/nudge' && M === 'POST') {
    const m = await membershipOf(env, aid);
    if (!m || m.role !== 'owner') throw coded(403, 'Only owners can nudge', 'NOT_OWNER');
    const b = await readObject(request, L.smallBody);
    if (typeof b.to !== 'string' || !ID22.test(b.to)) throw bad('Invalid to');
    if (!Number.isSafeInteger(b.epoch) || b.epoch < 0) throw bad('Invalid epoch');
    if (typeof b.id !== 'string' || !ID22.test(b.id)) throw bad('Invalid id');
    const enc = encOf(b.enc, 'enc');
    if (b.to === aid) throw bad('You can’t nudge yourself');
    const to = await env.DB.prepare(
      `SELECT m.mute_nudges, m.role, a.epoch FROM household_members m JOIN accounts a ON a.id = m.account_id WHERE m.account_id = ?1 AND m.household_id = ?2`,
    ).bind(b.to, m.household_id).first();
    if (!to) throw coded(404, 'That person isn’t in your household', 'NOT_IN_HOUSEHOLD');
    if (to.epoch !== b.epoch) throw coded(409, 'The keys changed – try again', 'EPOCH', { keyring: b.to, epoch: to.epoch });
    // Members can't opt out of nudges (#166): only an owner's mute counts.
    if (to.mute_nudges && to.role === 'owner') throw coded(409, 'This person has turned nudges off', 'MUTED');
    // Limits count every accepted attempt (also when the person has no device with notifications).
    if ((await rateBump(env, `nudge:${aid}:${b.to}`, now)) > L.nudge.perPair) throw coded(429, 'You nudged them a few times already – try again later', 'NUDGE_LIMIT');
    if ((await rateBump(env, `d:nudgeto:${b.to}`, now)) > L.nudge.perRecipientDay) throw coded(429, 'They have been nudged enough for today', 'NUDGE_LIMIT');
    const devs = (await devicesOf(env, [b.to])).get(b.to) || [];
    const res = await sendAll(env, devs.map((d) => ({ dev: d, payload: householdPayload(b.to, b.epoch, b.id, enc, `nudge:${b.to}`, 'nudge', aid) })), { fetchImpl });
    if (res.gone.size) await env.DB.batch([...res.gone].flatMap((id) => goneDelete(env, id)));
    return ok({ delivered: res.ok });
  }

  if (path === '/api/household/assign' && M === 'POST') {
    // #170: "<owner> assigned you <item>". Same checks as Nudge (owner, recipient in the household, current epoch), but its own
    // limits and no mute: being assigned something is not a nudge.
    const m = await membershipOf(env, aid);
    if (!m || m.role !== 'owner') throw coded(403, 'Only owners can assign', 'NOT_OWNER');
    const b = await readObject(request, L.smallBody);
    if (typeof b.to !== 'string' || !ID22.test(b.to)) throw bad('Invalid to');
    if (!Number.isSafeInteger(b.epoch) || b.epoch < 0) throw bad('Invalid epoch');
    if (typeof b.id !== 'string' || !ID22.test(b.id)) throw bad('Invalid id');
    const enc = encOf(b.enc, 'enc');
    if (b.to === aid) throw bad('You can’t notify yourself');
    const to = await env.DB.prepare(
      `SELECT a.epoch FROM household_members m JOIN accounts a ON a.id = m.account_id WHERE m.account_id = ?1 AND m.household_id = ?2`,
    ).bind(b.to, m.household_id).first();
    if (!to) throw coded(404, 'That person isn’t in your household', 'NOT_IN_HOUSEHOLD');
    if (to.epoch !== b.epoch) throw coded(409, 'The keys changed – try again', 'EPOCH', { keyring: b.to, epoch: to.epoch });
    if ((await rateBump(env, `assign:${aid}:${b.to}`, now)) > L.assign.perPair) throw coded(429, 'Too many assignment notices this hour', 'ASSIGN_LIMIT');
    if ((await rateBump(env, `d:assignto:${b.to}`, now)) > L.assign.perRecipientDay) throw coded(429, 'Too many assignment notices for them today', 'ASSIGN_LIMIT');
    const devs = (await devicesOf(env, [b.to])).get(b.to) || [];
    const res = await sendAll(env, devs.map((d) => ({ dev: d, payload: householdPayload(b.to, b.epoch, b.id, enc, `assign:${b.id}`, 'assign', aid) })), { fetchImpl });
    if (res.gone.size) await env.DB.batch([...res.gone].flatMap((id) => goneDelete(env, id)));
    return ok({ delivered: res.ok });
  }

  if (path === '/api/household/thanks' && M === 'POST') {
    // 2.0: "<doer> did <task> for you" (kind dofor) and the reply "Thank you" (kind thanks). Any household member to any other member
    // (not the owner-only Nudge rule), their own limits. The text is sealed under the HOUSEHOLD keyring's notifyKey (every member can read it) or the
    // recipient's own; either way the sender is proven only by the server: it puts the sender's account id (`hh.from`, plaintext) next to the ciphertext.
    const m = await membershipOf(env, aid);
    if (!m) throw NOT_IN();
    const b = await readObject(request, L.smallBody);
    if (b.kind !== 'thanks' && b.kind !== 'dofor') throw bad('kind must be thanks or dofor');
    if (typeof b.to !== 'string' || !ID22.test(b.to)) throw bad('Invalid to');
    if (!Number.isSafeInteger(b.epoch) || b.epoch < 0) throw bad('Invalid epoch');
    if (typeof b.id !== 'string' || !ID22.test(b.id)) throw bad('Invalid id');
    const enc = encOf(b.enc, 'enc');
    if (b.to === aid) throw bad('You can’t notify yourself');
    const to = await env.DB.prepare(
      `SELECT a.epoch FROM household_members m JOIN accounts a ON a.id = m.account_id WHERE m.account_id = ?1 AND m.household_id = ?2`,
    ).bind(b.to, m.household_id).first();
    if (!to) throw coded(404, 'That person isn’t in your household', 'NOT_IN_HOUSEHOLD');
    // The text is sealed under the HOUSEHOLD keyring (`keyring: 'hk:<household id>'`; every member holds it, a member holds no other member's own keys) or
    // under the recipient's own keyring (the default).
    let kr = b.to, cur = to.epoch;
    if (b.keyring !== undefined && b.keyring !== b.to) {
      kr = keyringOf(b.keyring).kr;
      if (kr !== `hk:${m.household_id}`) throw bad('Invalid keyring');
      cur = (await env.DB.prepare(`SELECT ${CUR('?1')} AS cur`).bind(kr).first())?.cur;
    }
    if (cur !== b.epoch) throw coded(409, 'The keys changed – try again', 'EPOCH', { keyring: kr, epoch: cur });
    const lim = L[b.kind];
    if ((await rateBump(env, `${b.kind}:${aid}:${b.to}`, now)) > lim.perPair) throw coded(429, 'Too many notices this hour', 'THANKS_LIMIT');
    if ((await rateBump(env, `d:${b.kind}to:${b.to}`, now)) > lim.perRecipientDay) throw coded(429, 'Too many notices for them today', 'THANKS_LIMIT');
    const devs = (await devicesOf(env, [b.to])).get(b.to) || [];
    const res = await sendAll(env, devs.map((d) => ({ dev: d, payload: householdPayload(kr, b.epoch, b.id, enc, `${b.kind}:${b.id}`, b.kind, aid) })), { fetchImpl });
    if (res.gone.size) await env.DB.batch([...res.gone].flatMap((id) => goneDelete(env, id)));
    return ok({ delivered: res.ok });
  }

  if (path === '/api/household/reminders' && M === 'GET') {
    await read();
    const m = await membershipOf(env, aid);
    if (!m || m.role !== 'owner') throw coded(403, 'Only owners can schedule household reminders', 'NOT_OWNER');
    const rows = (await env.DB.prepare('SELECT i.item AS item, i.rev AS rev, (SELECT COUNT(*) FROM hh_reminders r WHERE r.household_id = i.household_id AND r.item = i.item) AS n FROM hh_reminder_items i WHERE i.household_id = ?1 ORDER BY i.item LIMIT 1000').bind(m.household_id).all()).results;
    return ok({ items: rows.map((r) => ({ item: r.item, rev: r.rev, count: r.n })) });
  }

  if (path === '/api/household/reminders' && M === 'PUT') {
    await rateLimit(env, 'hrem:' + aid, L.rate_remind, now);
    const m = await membershipOf(env, aid);
    if (!m || m.role !== 'owner') throw coded(403, 'Only owners can schedule household reminders', 'NOT_OWNER');
    const { tz, items } = validateReminders(await readObject(request, L.body));
    const hid = m.household_id;
    // Recipients: other members of this household, at their current account epoch.
    const recips = [...new Set(items.flatMap((it) => it.reminders.map((r) => r.to)))];
    const cur = new Map();
    if (recips.length) {
      const rows = (await env.DB.prepare('SELECT m.account_id AS id, a.epoch FROM household_members m JOIN accounts a ON a.id = m.account_id WHERE m.household_id = ?1 AND m.account_id IN (SELECT value FROM json_each(?2))').bind(hid, JSON.stringify(recips)).all()).results;
      for (const r of rows) cur.set(r.id, r.epoch);
    }
    for (const it of items) for (const r of it.reminders) {
      if (r.to === aid) throw bad('Reminders for yourself are not scheduled here');
      if (!cur.has(r.to)) throw coded(404, 'That person isn’t in your household', 'NOT_IN_HOUSEHOLD');
      if (cur.get(r.to) !== r.encEpoch) throw coded(409, 'The keys changed – try again', 'EPOCH', { keyring: r.to, epoch: cur.get(r.to) });
    }
    // The sender must be entitled to each completion keyring and hold its epoch (as for watches).
    const keyrings = items.flatMap((it) => it.reminders.map((r) => ({ id: r.id, k: r.keyring, e: r.epoch })));
    if (keyrings.length) {
      const bad_ = (await env.DB.prepare(
        `SELECT id FROM (SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.k') AS k, json_extract(value, '$.e') AS e FROM json_each(?1))
          WHERE NOT COALESCE(${ENT('k', '?2')} AND ${HOLDS('k', 'e', '?2')} AND e <= ${CUR('k')}, 0)`,
      ).bind(JSON.stringify(keyrings), aid).all()).results;
      if (bad_.length) throw coded(403, 'You can only schedule what you can read', 'NOT_ENTITLED', { ids: bad_.map((r) => r.id) });
    }
    // The item's last accepted rev lives in hh_reminder_items (so an empty list, a delete, still guards against an older device).
    const have = (await env.DB.prepare('SELECT item, COUNT(*) AS n FROM hh_reminders WHERE household_id = ?1 GROUP BY item').bind(hid).all()).results;
    const haveBy = new Map(have.map((r) => [r.item, r.n]));
    const revBy = new Map((await env.DB.prepare('SELECT item, rev FROM hh_reminder_items WHERE household_id = ?1 AND item IN (SELECT value FROM json_each(?2))').bind(hid, JSON.stringify(items.map((x) => x.item))).all()).results.map((r) => [r.item, r.rev]));
    // One query each for the rows of all the request's items and for the completions of all its rows (D1 subrequest budget).
    const known = new Map((await env.DB.prepare('SELECT id, created_at FROM hh_reminders WHERE household_id = ?1 AND item IN (SELECT value FROM json_each(?2))').bind(hid, JSON.stringify(items.map((x) => x.item))).all()).results.map((r) => [r.id, r.created_at]));
    const allIds = items.flatMap((x) => x.reminders.map((r) => r.id));
    const doneBy = new Map();
    if (allIds.length) for (const d of (await env.DB.prepare('SELECT id, date FROM hh_reminder_done WHERE household_id = ?1 AND id IN (SELECT value FROM json_each(?2))').bind(hid, JSON.stringify(allIds)).all()).results) (doneBy.get(d.id) || doneBy.set(d.id, new Set()).get(d.id)).add(d.date);
    const stale = [];
    let total = have.reduce((a, r) => a + r.n, 0);
    const stmts = [];
    for (const it of items) {
      const oldRev = revBy.get(it.item);
      if (oldRev !== undefined && oldRev > it.rev) { stale.push(it.item); continue; }
      total += it.reminders.length - (haveBy.get(it.item) || 0);
      if (total > L.maxRemindRows) throw coded(409, 'Too many household reminders', 'REMIND_LIMIT');
      stmts.push(env.DB.prepare('INSERT INTO hh_reminder_items (household_id, item, rev) VALUES (?1, ?2, ?3) ON CONFLICT (household_id, item) DO UPDATE SET rev = excluded.rev').bind(hid, it.item, it.rev));
      stmts.push(env.DB.prepare('DELETE FROM hh_reminders WHERE household_id = ?1 AND item = ?2').bind(hid, it.item));
      for (const r of it.reminders) {
        const def = { ...r.rule, tz };
        const from = known.has(r.id) ? now - L.lateWindowMs : now - L.newWatchGraceMs;
        const nx = nextFire({ time: def.time, offsetDays: def.offsetDays, recur: def.recur, date: def.date, exceptions: def.exceptions, skipDates: def.skipDates, until: def.until }, tz, from, { fired: doneBy.get(r.id) || null });
        stmts.push(env.DB.prepare(
          'INSERT INTO hh_reminders (household_id, id, item, owner, recipient, keyring, epoch, tag, enc_epoch, ptag, rule, enc, rev, next_at, next_date, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)',
        ).bind(hid, r.id, it.item, aid, r.to, r.keyring, r.epoch, r.tag, r.encEpoch, r.ptag, JSON.stringify(def), r.enc, it.rev, nx ? nx.at : null, nx ? nx.date : null, known.get(r.id) ?? now));
      }
    }
    if (stmts.length) await env.DB.batch(stmts);
    return ok({ ok: true, items: items.length - stale.length, rows: items.reduce((a, it) => a + it.reminders.length, 0), stale });
  }

  if (path === '/api/household/device' && M === 'POST') {
    await rateLimit(env, 'hh:' + aid, 120, now);
    const b = await readObject(request, L.smallBody);
    if (typeof b.deviceId !== 'string' || !/^[A-Za-z0-9_-]{16,40}$/.test(b.deviceId) || typeof b.token !== 'string' || !/^[A-Za-z0-9_-]{20,100}$/.test(b.token)) throw bad('Invalid device');
    const row = await env.DB.prepare('SELECT token_hash FROM devices WHERE id = ?1').bind(b.deviceId).first();
    // The device's own token proves this is the caller's device (the session proves the account).
    if (!row || !timingSafeEqual(row.token_hash, await sha256Hex(b.token))) throw new HttpError(403, 'Unknown device');
    // devices.account_id is not touched (an account delete would remove the phone's row and reminders): the tie is its own table.
    const dev = await env.DB.prepare('SELECT account_id FROM devices WHERE id = ?1').bind(b.deviceId).first();
    if (dev?.account_id && dev.account_id !== aid) throw new HttpError(403, 'Unknown device');
    if (!dev?.account_id) {
      const have = await env.DB.prepare('SELECT 1 AS x FROM household_devices WHERE device_id = ?1 AND account_id = ?2').bind(b.deviceId, aid).first();
      if (!have) {
        const mine = await env.DB.prepare('SELECT (SELECT COUNT(*) FROM devices WHERE account_id = ?1) + (SELECT COUNT(*) FROM household_devices WHERE account_id = ?1) AS n').bind(aid).first();
        if (mine.n >= L.maxLinkedDevices) throw coded(409, 'This account already has the most devices with notifications; remove one first', 'DEVICE_LIMIT');
        await env.DB.prepare('INSERT OR REPLACE INTO household_devices (device_id, account_id, created_at) VALUES (?1, ?2, ?3)').bind(b.deviceId, aid, now).run();
      }
    }
    return ok({ ok: true });
  }

  if (path === '/api/household/nudge/mute' && M === 'POST') {
    await rateLimit(env, 'hh:' + aid, 120, now);
    const b = await readObject(request, L.smallBody);
    if (typeof b.mute !== 'boolean') throw bad('mute must be true or false');
    const me = await env.DB.prepare('SELECT role FROM household_members WHERE account_id = ?1').bind(aid).first();
    if (!me) throw NOT_IN();
    if (me.role !== 'owner' && b.mute) throw coded(403, 'Only owners can turn nudges off', 'NOT_OWNER');
    const r = await env.DB.prepare('UPDATE household_members SET mute_nudges = ?2 WHERE account_id = ?1').bind(aid, b.mute ? 1 : 0).run();
    if (!r.meta.changes) throw NOT_IN();
    return ok({ ok: true, muteNudges: b.mute });
  }
  return null;
}

// ---------- cron: past-due pushes ----------
/** Send the past-due notifications due in (now − 15 min, now], then move each watch's next_at on. */
export async function watchCron(env, now, { fetchImpl = fetch } = {}) {
  const stats = { sent: 0, failed: 0, skipped: 0 };
  const due = (await env.DB.prepare(
    `SELECT w.*, ${ENT('w.keyring', 'w.watcher')} AS ent,
            EXISTS (SELECT 1 FROM watch_done d WHERE d.watcher = w.watcher AND d.watch_id = w.id AND d.date = w.next_date) AS done
       FROM watches w WHERE w.next_at IS NOT NULL AND w.next_at <= ?1 ORDER BY w.next_at LIMIT ?2`,
  ).bind(now, L.cronBatch).all()).results;
  if (!due.length) return stats;
  const send = due.filter((w) => w.ent && !w.done && w.next_at > now - L.lateWindowMs && w.enc);
  stats.skipped = due.length - send.length;
  // Mark first, send after: a failing batch can never repeat pushes every minute (a push lost beats one sent over and over).
  const stmts = [];
  for (const w of due) {
    if (!w.ent) { stmts.push(env.DB.prepare('DELETE FROM watches WHERE watcher = ?1 AND id = ?2').bind(w.watcher, w.id)); continue; }
    let nx = null;
    try {
      const def = JSON.parse(w.rule);
      nx = nextFire(schedRule(def), def.tz, Math.max(w.next_at, now - L.lateWindowMs), { fired: new Set([w.next_date]) });
    } catch (e) { console.error('watch next failed', w.id, e?.message); }
    stmts.push(
      env.DB.prepare("INSERT OR REPLACE INTO watch_done (watcher, watch_id, date, kind, at) VALUES (?1, ?2, ?3, 'sent', ?4)").bind(w.watcher, w.id, w.next_date, w.next_at),
      env.DB.prepare('UPDATE watches SET next_at = ?3, next_date = ?4 WHERE watcher = ?1 AND id = ?2').bind(w.watcher, w.id, nx ? nx.at : null, nx ? nx.date : null),
    );
  }
  await env.DB.batch(stmts);
  const devs = await devicesOf(env, [...new Set(send.map((w) => w.watcher))]);
  const jobs = [];
  for (const w of send) for (const d of devs.get(w.watcher) || []) jobs.push({ dev: d, payload: householdPayload(w.keyring, w.epoch, w.id, w.enc, `hh:pd:${w.id}:${w.next_date}`, 'pastdue') });
  const res = await sendAll(env, jobs, { fetchImpl });
  stats.sent = res.ok; stats.failed = res.failed;
  if (res.gone.size) await env.DB.batch([...res.gone].flatMap((id) => goneDelete(env, id)));
  return stats;
}

/** Daily purge: watch_done after 3 days, and watches whose watcher can no longer read their keyring (left, removed, demoted). */
export async function purgeWatches(env, now) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM watch_done WHERE at < ?1').bind(now - L.doneKeepMs),
    env.DB.prepare('DELETE FROM household_devices WHERE NOT EXISTS (SELECT 1 FROM household_members m WHERE m.account_id = household_devices.account_id) OR NOT EXISTS (SELECT 1 FROM devices d WHERE d.id = household_devices.device_id)'),
    env.DB.prepare(`DELETE FROM watches WHERE NOT ${ENT('watches.keyring', 'watches.watcher')}`),
    env.DB.prepare('DELETE FROM watch_done WHERE NOT EXISTS (SELECT 1 FROM watches w WHERE w.watcher = watch_done.watcher AND w.id = watch_done.watch_id)'),
    // 2.0: household reminders whose owner is no longer an owner or whose recipient left; their done marks after 3 days
    env.DB.prepare(`DELETE FROM hh_reminders WHERE NOT EXISTS (SELECT 1 FROM household_members o WHERE o.account_id = hh_reminders.owner AND o.household_id = hh_reminders.household_id AND o.role = 'owner')
      OR NOT EXISTS (SELECT 1 FROM household_members p WHERE p.account_id = hh_reminders.recipient AND p.household_id = hh_reminders.household_id)`),
    env.DB.prepare('DELETE FROM hh_reminder_done WHERE at < ?1').bind(now - L.doneKeepMs),
    env.DB.prepare('DELETE FROM hh_reminder_done WHERE NOT EXISTS (SELECT 1 FROM hh_reminders r WHERE r.household_id = hh_reminder_done.household_id AND r.id = hh_reminder_done.id)'),
  ]);
}

// ---------- cron: household reminders (2.0) ----------
/** Send the household reminders due in (now − 15 min, now], then move each row's next_at on. */
export async function remindCron(env, now, { fetchImpl = fetch } = {}) {
  const stats = { sent: 0, failed: 0, skipped: 0 };
  const due = (await env.DB.prepare(
    `SELECT r.*,
            (EXISTS (SELECT 1 FROM household_members o WHERE o.account_id = r.owner AND o.household_id = r.household_id AND o.role = 'owner')
             AND EXISTS (SELECT 1 FROM household_members p WHERE p.account_id = r.recipient AND p.household_id = r.household_id)) AS ent,
            EXISTS (SELECT 1 FROM hh_reminder_done d WHERE d.household_id = r.household_id AND d.id = r.id AND d.date = r.next_date) AS done
       FROM hh_reminders r WHERE r.next_at IS NOT NULL AND r.next_at <= ?1 ORDER BY r.next_at LIMIT ?2`,
  ).bind(now, L.cronBatch).all()).results;
  if (!due.length) return stats;
  const send = due.filter((r) => r.ent && !r.done && r.next_at > now - L.lateWindowMs);
  stats.skipped = due.length - send.length;
  // Mark first, send after (a failing batch can never repeat pushes every minute).
  const stmts = [];
  for (const r of due) {
    if (!r.ent) { stmts.push(env.DB.prepare('DELETE FROM hh_reminders WHERE household_id = ?1 AND id = ?2').bind(r.household_id, r.id)); continue; }
    let nx = null;
    try {
      const def = JSON.parse(r.rule);
      nx = nextFire({ time: def.time, offsetDays: def.offsetDays, recur: def.recur, date: def.date, exceptions: def.exceptions, skipDates: def.skipDates, until: def.until }, def.tz, Math.max(r.next_at, now - L.lateWindowMs), { fired: new Set([r.next_date]) });
    } catch (e) { console.error('household reminder next failed', r.id, e?.message); }
    stmts.push(env.DB.prepare('UPDATE hh_reminders SET next_at = ?3, next_date = ?4 WHERE household_id = ?1 AND id = ?2').bind(r.household_id, r.id, nx ? nx.at : null, nx ? nx.date : null));
    // A sent (or skipped) occurrence counts as fired: a re-upload within the late window can't send it again.
    if (r.next_date) stmts.push(env.DB.prepare('INSERT OR IGNORE INTO hh_reminder_done (household_id, id, date, at) VALUES (?1, ?2, ?3, ?4)').bind(r.household_id, r.id, r.next_date, now));
  }
  await env.DB.batch(stmts);
  const devs = await devicesOf(env, [...new Set(send.map((r) => r.recipient))]);
  const jobs = [];
  for (const r of send) for (const d of devs.get(r.recipient) || []) jobs.push({ dev: d, payload: householdPayload(r.recipient, r.enc_epoch, r.id, r.enc, `${r.ptag}:${r.next_date}`, 'reminder') });
  const res = await sendAll(env, jobs, { fetchImpl });
  stats.sent = res.ok; stats.failed = res.failed;
  if (res.gone.size) await env.DB.batch([...res.gone].flatMap((id) => goneDelete(env, id)));
  return stats;
}
