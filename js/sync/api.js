// Calls to the account server, with the server clock offset.
import { FETCH_TIMEOUT, readState, serverUrl } from './state.js';
import { accountRemoved, sessionEnded } from './accountMgmt.js';

// ---------- server calls ----------
/** The server refuses older apps (409 UPDATE_APP) unless this matches its API generation. */
export const APP_API = '3';
export class SyncError extends Error { constructor(status, message, code = null) { super(message); this.status = status; this.code = code; } }
export let clockOffset = Number(readState().offset) || 0;
export const serverNow = () => Date.now() + clockOffset;
function noteNow(now) {
  if (!Number.isFinite(now)) return;
  const o = now - Date.now();
  clockOffset = Math.abs(o - clockOffset) > 300000 ? o : Math.round(clockOffset * 0.7 + o * 0.3);
}

export async function api(method, path, body, { token = null, headers = {}, url = null, raw, timeout = FETCH_TIMEOUT, signal = null } = {}) {
  const base = url || readState().serverUrl || serverUrl();
  if (!base) throw new SyncError(0, 'No server is set up');
  const h = { ...headers, 'X-App-Api': APP_API };
  if (raw !== undefined) h['Content-Type'] = 'text/plain';
  else if (body !== undefined) h['Content-Type'] = 'application/json';
  if (token) h.Authorization = 'Bearer ' + token;
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeout) : null;
  const onAbort = () => ctl?.abort();
  signal?.addEventListener?.('abort', onAbort);
  let res;
  try {
    res = await fetch(base + path, { method, headers: h, body: raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body), mode: 'cors', credentials: 'omit', signal: ctl?.signal });
  } catch {
    throw new SyncError(0, navigator.onLine === false ? 'offline' : 'network');
  } finally { clearTimeout(timer); signal?.removeEventListener?.('abort', onAbort); }
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (data && Number.isFinite(data.now)) noteNow(data.now);
  if (!res.ok) { const err = new SyncError(res.status, data?.error || `HTTP ${res.status}`, typeof data?.code === 'string' ? data.code : null); err.data = data; throw err; }
  return data || {};
}
/** Signed-in call; a 401 means the session is gone: signed out, local data kept. */
export async function authed(method, path, body, opts = {}) {
  const s = readState();
  if (!s.token) throw new SyncError(401, 'Not signed in');
  try { return await api(method, path, body, { ...opts, token: s.token }); } catch (e) {
    if (e.status === 401 && readState().token === s.token) sessionEnded();
    // Account removed by the owner: handled once, after whatever runs lets go of the sync lock.
    if (e.status === 410 && e.code === 'ACCOUNT_REMOVED' && readState().token === s.token) accountRemoved();
    throw e;
  }
}

export function plainError(e) {
  const m = String(e?.message || e || '');
  if (e?.status === 0) return m === 'offline' ? 'You’re offline' : 'Can’t reach the server';
  if (/Origin not allowed/.test(m)) return `The server doesn’t allow this app’s address (${location.origin})`;
  if (/Too many/.test(m)) return 'Too many attempts – try again later';
  if (e?.status >= 500 && !/Account limit|REGISTER_KEY/.test(m)) return 'The server had a problem – try again shortly';
  return m || 'Something went wrong';
}

export function deviceName() {
  const ua = navigator.userAgent || '';
  const dev = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Device';
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\/|CriOS/.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${dev} · ${br}`;
}
