// Owners: devices for notices per person (GET /api/household/notices, 2.7.6).
// Counts only devices seen in the last 30 days, and reveals no device details; shown in Settings › Household.
import { HttpError, rateLimit } from './util.js';
import { membershipOf } from './household.js';

const RECENT = 30 * 86400000;

export async function noticesRoute({ request, env, now, account, ok }) {
  if (request.method !== 'GET') throw new HttpError(405, 'Method not allowed');
  await rateLimit(env, 'hhr:' + account.id, 120, now);
  const me = await membershipOf(env, account.id);
  if (!me || me.role !== 'owner') throw new HttpError(403, 'Only owners can see this', { code: 'NOT_OWNER' });
  const rows = (await env.DB.prepare(
    `SELECT m.account_id AS aid,
       (SELECT COUNT(*) FROM devices d WHERE d.account_id = m.account_id AND d.last_seen >= ?2)
       + (SELECT COUNT(*) FROM household_devices h JOIN devices d ON d.id = h.device_id WHERE h.account_id = m.account_id AND d.last_seen >= ?2) AS n
     FROM household_members m WHERE m.household_id = ?1`,
  ).bind(me.household_id, now - RECENT).all()).results;
  return ok({ people: rows.map((r) => ({ accountId: r.aid, devices: r.n || 0 })) });
}
