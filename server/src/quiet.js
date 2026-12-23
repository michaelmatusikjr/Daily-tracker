// Devices that stop opening the app (docs/sync/server-api.md › Quiet devices).
import { b64urlEncode, utf8 } from './b64.js';
import { goneDelete, sendAll } from './pushOut.js';
import { isValidTimeZone, wallTime } from './recur.js';

const DAY = 86400000;
const QUIET = { warnMs: 56 * DAY, removeMs: 60 * DAY, noticeMs: 3 * DAY, fromHour: 10, toHour: 20 };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function lastAlert(lastSeen, now, tz) {
  const [, m, d] = wallTime(Math.max(lastSeen + QUIET.removeMs, now + QUIET.noticeMs), tz).key.split('-').map(Number);
  return { title: 'Open ToozDaily to keep notifications', body: `It hasn’t been opened on this device for ${Math.floor((now - lastSeen) / DAY)} days. Notifications here stop on ${MONTHS[m - 1]} ${d} unless you open it.` };
}

// A sign-up whose answer got lost leaves a second row for a phone in use: no alert for it, it just goes.
const DUPLICATE = 'EXISTS (SELECT 1 FROM devices n WHERE n.endpoint = devices.endpoint AND n.last_seen > devices.last_seen)';

/** warned_at: when the alert was delivered (counts only while later than last_seen); negative = a try at that time, not delivered. */
export async function quietCron(env, now = Date.now(), { fetchImpl } = {}) {
  const out = { sent: 0, failed: 0 };
  if (new Date(now).getUTCMinutes() !== 0) return out;
  const due = (await env.DB.prepare(`SELECT id, endpoint, p256dh, auth, tz, last_seen, warned_at FROM devices WHERE last_seen < ?1 AND (warned_at IS NULL OR warned_at <= last_seen) AND NOT ${DUPLICATE}`)
    .bind(now - QUIET.warnMs).all()).results;
  for (const dev of due) {
    const tz = isValidTimeZone(dev.tz) ? dev.tz : 'UTC';
    const hour = Number(wallTime(now, tz).hm.slice(0, 2));
    if (hour < QUIET.fromHour || hour >= QUIET.toHour || dev.warned_at === -now) continue;
    // Claimed first: a second cron run can't send it twice.
    const claim = await env.DB.prepare('UPDATE devices SET warned_at = ?2 WHERE id = ?1 AND last_seen = ?3 AND warned_at IS ?4').bind(dev.id, -now, dev.last_seen, dev.warned_at).run();
    if (!claim.meta?.changes) continue;
    // Household form: a service worker from before this alert existed shows its text too.
    const enc = b64urlEncode(utf8(JSON.stringify(lastAlert(dev.last_seen, now, tz))));
    const payload = { hh: { kr: '', e: 0, id: 'quiet', enc, kind: 'quiet' }, url: './#today', tag: 'quiet' };
    const res = await sendAll(env, [{ dev, payload }], { fetchImpl, ttl: QUIET.noticeMs / 1000 });
    out.sent += res.ok; out.failed += res.failed;
    if (res.gone.size) await env.DB.batch(goneDelete(env, dev.id));
    else if (res.ok) await env.DB.prepare('UPDATE devices SET warned_at = ?2 WHERE id = ?1 AND warned_at = ?3').bind(dev.id, now, -now).run();
  }
  return out;
}

export async function purgeQuiet(env, now = Date.now()) {
  const where = `last_seen < ?1 AND ((warned_at > last_seen AND warned_at <= ?2) OR ${DUPLICATE})`;
  const args = [now - QUIET.removeMs, now - QUIET.noticeMs];
  await env.DB.batch([
    ...['rules', 'fired', 'household_devices'].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE device_id IN (SELECT id FROM devices WHERE ${where})`).bind(...args)),
    env.DB.prepare(`DELETE FROM devices WHERE ${where}`).bind(...args),
  ]);
}
