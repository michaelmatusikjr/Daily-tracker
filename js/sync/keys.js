// The account server's generation and the password salt lookup.
import * as C from '../syncCrypto.js';
import { FETCH_TIMEOUT, readState, serverUrl } from './state.js';
import { api } from './api.js';

// ---------- the account server's generation (docs/sync/password.md) ----------
// This app speaks the server's API 3 (no encryption keys). An older server answers without appApi 3: nothing is offered.
let apiGen = null;
let asking = null; // callers at the same moment share one request
export async function serverGen() {
  const url = readState().serverUrl || serverUrl();
  if (apiGen && apiGen.url === url) return apiGen.v;
  if (asking?.url !== url || Date.now() - asking.at > FETCH_TIMEOUT) {
    const mine = asking = { url, at: Date.now(), p: askGen(url).finally(() => { if (asking === mine) asking = null; }) };
  }
  return asking.p;
}
async function askGen(url) {
  const r = await api('GET', '/api/health', undefined, { url });
  apiGen = { url, v: r && r.appApi === 3 ? 3 : 0 };
  try { localStorage.setItem(GO_KEY, r && r.googleOnly ? '1' : '0'); } catch { /* private mode */ }
  return apiGen.v;
}
// The server's Google-only switch (passwords and passkeys off), kept from the last health check. null: never asked.
const GO_KEY = 'dailyTracker:googleOnly';
export function googleOnlyKnown() { try { const v = localStorage.getItem(GO_KEY); return v === '1' ? true : v === '0' ? false : null; } catch { return null; } }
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
