// Web Push to a person's devices (household notices and the daily task lists): their devices, sending, gone devices.
import { importVapidKeys, sendPush } from './webpush.js';

const CONCURRENCY = 6;
export async function vapidOf(env) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return null;
  try { return { vapid: await importVapidKeys(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY), subject: env.VAPID_SUBJECT || 'mailto:admin@example.invalid' }; } catch { return null; }
}
export const goneDelete = (env, id) => [
  env.DB.prepare('DELETE FROM rules WHERE device_id = ?1').bind(id),
  env.DB.prepare('DELETE FROM fired WHERE device_id = ?1').bind(id),
  env.DB.prepare('DELETE FROM household_devices WHERE device_id = ?1').bind(id),
  env.DB.prepare('DELETE FROM devices WHERE id = ?1').bind(id),
];
/** A failed send is not retried (a notification is time-bound); a gone device (404 / 410) is deleted by the caller. */
export async function sendAll(env, jobs, { fetchImpl = fetch, ttl } = {}) {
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
        const res = await sendPush({ endpoint: j.dev.endpoint, p256dh: j.dev.p256dh, auth: j.dev.auth }, j.payload, { vapid: v.vapid, subject: v.subject, authCache, fetchImpl, ttl });
        if (res.gone) out.gone.add(j.dev.id); else if (res.ok) out.ok++; else out.failed++;
      } catch (e) { out.failed++; console.error('household push failed', e?.message); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, worker));
  return out;
}
export async function devicesOf(env, accountIds) {
  if (!accountIds.length) return new Map();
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
