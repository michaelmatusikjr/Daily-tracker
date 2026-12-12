// Household error texts and the server-error mapping.
import * as S from '../sync.js';
import { HouseholdError, I } from './core.js';

export const plain = {
  INVITE_INVALID: 'This invite link isn’t valid any more (it may have been used, revoked or expired). Ask for a new one.',
  IN_HOUSEHOLD: 'This account is already in a household.',
  LAST_OWNER: 'Make someone else an owner first, or delete the household.',
  NOT_IN_HOUSEHOLD: 'You’re not in this household any more.',
  TOO_MANY_INVITES: 'Too many open invites: revoke some first.',
  HOUSEHOLD_FULL: 'A household has at most 12 people.',
  INVITE_STATE: 'This invite isn’t waiting for a confirmation any more.',
  INVITE_SIGNUP_NOT_ALLOWED: 'This household can only add people who already have an account.',
  UPDATE_APP: 'Update Daily Tracker on this device first.',
};
export function serverError(e) {
  if (e instanceof HouseholdError) return e;
  if (e?.code && plain[e.code]) return new HouseholdError(e.code, plain[e.code], { status: e.status, data: e.data });
  if (e?.status === 403 && /wrong password/i.test(e.message || '')) return new HouseholdError('WRONG_PASSWORD', 'Wrong password', { status: 403 });
  if (e?.status === 403 && /password/i.test(e.message || '')) return new HouseholdError('NEED_PASSWORD', 'Confirm with your password.', { status: 403 });
  if (e?.status === 503) return new HouseholdError('LIMIT', 'The server can’t take more households.', { status: 503 });
  return new HouseholdError(e?.code || 'ERROR', S.plainError(e), { status: e?.status, data: e?.data });
}
export const call = async (method, path, body) => { try { return await I().authed(method, path, body); } catch (e) { throw serverError(e); } };
