// The account server's generation and the password salt lookup.
import * as C from '../syncCrypto.js';
import { readState, serverUrl } from './state.js';
import { api } from './api.js';

// ---------- the account server's generation (docs/sync/password.md) ----------
// This app speaks the server's API 3 (no encryption keys). An older server answers without appApi 3: nothing is offered.
let apiGen = null;
export async function serverGen() {
  const url = readState().serverUrl || serverUrl();
  if (apiGen && apiGen.url === url) return apiGen.v;
  const r = await api('GET', '/api/health', undefined, { url });
  apiGen = { url, v: r && r.appApi === 3 ? 3 : 0 };
  return apiGen.v;
}
const isCurrent = async () => (await serverGen()) === 3;
/** Server feature checks: false offline or on an older server. */
export async function householdApi() { try { return await isCurrent(); } catch { return false; } }
export const displayNameApi = householdApi;
export const householdWatchApi = householdApi;
export const householdRemindApi = householdApi;
export const householdThanksApi = householdApi;
export const checkServer = householdApi;
/** null when it can't be known right now (offline, a server error). */
export async function householdApiKnown() { try { return await isCurrent(); } catch { return null; } }

export async function lookupSalt(uname) {
  if (!(await isCurrent())) throw new Error('The server needs updating before this version of the app can sign in.');
  const r = await api('POST', '/api/account/salt', { username: uname });
  C.saltBytes(r.salt);
  return { salt: r.salt };
}
