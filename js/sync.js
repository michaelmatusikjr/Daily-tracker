// Accounts and sync (SYNC.md; photos: js/fileSync.js). One household account holds any number of profiles; each
// synced profile is flattened into small records ("<pid>/task/<id>", …) that are encrypted on the
// device and pushed to the Worker. Latest edit wins per record ((t, dev) compared).
//
// Data safety rules this file keeps:
//  - Nothing is ever deleted because it is missing: only explicit tombstones (a record with v = null)
//    delete, and a profile disappears only through a remote "<pid>/meta" tombstone.
//  - A profile whose data can't be read (or whose data key is missing) is never diffed, so it can
//    never produce tombstones; remote changes for it wait (full re-pull once it is readable again).
//  - Remote values are validated with the store's normalizers; a record that fails is skipped.
//  - Applying remote data saves first; when the save fails nothing else (shadow, cursor) moves on.
//  - Local edits are diffed (synchronously) right before remote records are applied, so an edit is
//    never folded into the shadow without being queued for upload.
import { PUSH_SERVER_URL } from './pushConfig.js';
import { pushConfig, disablePush, scheduleSync as schedulePush, registerKeyMeta, applyRegisterKey, restampRegisterKey, setRegisterKeyStamper, validRegisterKey, setRegisterKey } from './push.js';
import { reschedule } from './notify.js';
import { setHouseholdKeys } from './pushKey.js';
import {
  SCHEMA_VERSION, getProfiles, getActiveProfile, subscribe, readProfileForSync, applyRemoteProfile, addRemoteProfile,
  updateProfileRemote, removeProfileLocal, reIdProfile, migrate, normalize, defaultState, defaultSettings,
  readPreMigration, clearPreMigration, migrateExercise, normalizers, normWorkoutLines, normSleepEntry, normNlogEntry, NLOG_ID_RE, normBibleDay, RUN_RE, hashStr, hashOf, uid, ensureStored, readProfileState, mutateProfileData,
  switchProfile, setRetired, getRetired,
  RETIRED_SETTINGS,
} from './store.js';
import * as CB from './combine.js';
import { PLAN_DAYS } from './bibleLogic.js';
import { isValidKey } from './dates.js';
import * as C from './syncCrypto.js';
import { deleteProfileFiles, copyProfileFiles, deleteFiles } from './attachments.js';
import * as F from './fileSync.js';
import * as HH from './household.js';

const STATE_KEY = 'dailyTracker:sync';
const DEBOUNCE_MS = 1500;
const EVERY_MS = 60000;
const BACKOFF = [5000, 30000, 120000, 600000];
const PUSH_MAX = 500;
const PUSH_BYTES = 3.5 * 1024 * 1024;
const BLOB_MAX = 262144;
const FETCH_TIMEOUT = 30000;
// Top-level settings that belong to this device, not the profile (never synced).
export const DEVICE_ONLY_SETTINGS = new Set(['notifications', 'onboarded']);
// The one account-level record (not part of any profile): the reminders register key (SYNC.md).
export const ACCT_REGISTER_KEY = 'acct/registerKey';
// Households: the public keys this account's devices verified (an account-private record, js/household.js).
export const ACCT_HH_TRUST = 'acct/hh/trust';
// Household tab choices (stage 4a; account-private): who is shown, and which items are hidden from the Household tab.
export const ACCT_HH_SHOW = 'acct/hh/show';
export const ACCT_HH_HIDDEN = 'acct/hh/hidden';
// Stage 4b: the watch list (private; latest edit wins; mirrored to the server by js/watch.js).
export const ACCT_HH_WATCHES = 'acct/hh/watches';
// #169: this person's follow choices for household items: [{ t: 'f', id, on, kinds? }] (js/watch.js `followOf`); latest edit wins.
export const ACCT_HH_FOLLOW = 'acct/hh/follow';
// #171 item 10: the completions this person already answered or skipped with a thank-you: [{ k: '<item>|<date>|<doer>', at }] (js/thanks.js); latest edit wins.
export const ACCT_HH_THANKED = 'acct/hh/thanked';
// #171.3: this person's own order of the household's people (account ids; account-private, latest edit wins).
export const ACCT_HH_ORDER = 'acct/hh/order';
const HH_PREFS = { show: ACCT_HH_SHOW, hidden: ACCT_HH_HIDDEN, watches: ACCT_HH_WATCHES, follow: ACCT_HH_FOLLOW, order: ACCT_HH_ORDER, thanked: ACCT_HH_THANKED };
const HH_PREF_OF_KEY = Object.fromEntries(Object.entries(HH_PREFS).map(([n, k]) => [k, n]));
// One profile per account (#151): a combine in progress on one of this account's devices (account-private).
export const ACCT_COMBINE = 'acct/combine';

// ---------- persisted state (localStorage, shared by tabs) ----------
// { dev, accountId, username, token, sessionId, serverUrl, synced: [pid], cursor, full, fresh: {pid: 1},
//   deletes: {pid: t}, waitReadable: {pid: 1}, merge: {pid: 1}, offset, lastOk, error, paused: {sv}, expired,
//   locked, signingOut, pulled (a full pull completed for this account), known: {pid: name | null}
//   (profiles the account has a meta record for; null = deleted), kept: {pid: accountId} (copies kept
//   at sign-out, each with its preserved shadow in IndexedDB under "kept:<pid>"; kept across sign-outs),
//   keptDeletes: {pid: {a: accountId, t}} (profile deletes still to push when signing in to that account
//   again), refusedDeletes: {pid: 1} (profile deletes the server refused twice: still pending),
//   cantSync: {tooLarge, refused, deletes} (counts of what can't be uploaded, for Settings › Account),
//   resumed: {pid: 1} (kept copies resumed at sign-in whose first full pull hasn't been applied yet: an
//   account delete of one leaves it here as device-only instead of deleting it), rkp: [t, dev] (newest private
//   register key record known to be in the account; `rk` the same for the shared record, read only with a server
//   before 1.9.0), legacyRk: [t, dev, epoch] (a
//   shared `acct/registerKey` written before 1.37, still to be tombstoned), behind (the last pull didn't apply everything), skipped (a pulled record couldn't be read or
//   validated: photo clean-up in the account waits) }
// Until this page has applied one complete pull, assume it's behind (a reload or another tab must not
// forget a `behind` that couldn't be written because storage was full).
let behindMem = true;
function readState() { try { const s = JSON.parse(localStorage.getItem(STATE_KEY) || 'null'); return s && typeof s === 'object' ? s : {}; } catch { return {}; } }
function writeState(s) { try { localStorage.setItem(STATE_KEY, JSON.stringify(s)); return true; } catch { return false; } }
/** Read-modify-write (another tab may have written in between). */
function patchState(patch) { const s = { ...readState(), ...(typeof patch === 'function' ? patch(readState()) : patch) }; writeState(s); return s; }
export const syncState = readState;

function deviceId() {
  let s = readState();
  if (!/^[A-Za-z0-9_-]{22}$/.test(s.dev || '')) s = patchState({ dev: C.b64u(C.randomBytes(16)) });
  return s.dev;
}

const listeners = new Set();
export function onSyncChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const changed = () => listeners.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
/** Photo sync (js/fileSync.js) tells the Account UI that its notes changed. */
export const notifySyncChange = () => changed();

// ---------- who is signed in / what syncs ----------
export function serverUrl() {
  try { return pushConfig().serverUrl; } catch { return String(PUSH_SERVER_URL || '').replace(/\/+$/, ''); }
}
/** Accounts need a server (the reminders one). Without one the app stays fully local and says nothing. */
export const accountsAvailable = () => !!serverUrl();
/** The logout call's body: the push device of this browser, so the server unties it from the account (household pushes). */
function logoutBody() {
  try { const d = JSON.parse(localStorage.getItem('dailyTracker:push') || 'null')?.deviceId; return typeof d === 'string' && d ? { deviceId: d } : {}; } catch { return {}; }
}
export const isSignedIn = () => !!readState().token;
/** Signed in to an account on this device (also while the session expired or keys are locked). */
export const hasAccount = () => !!readState().accountId;
export const isSynced = (pid) => hasAccount() && (readState().synced || []).includes(pid);
/** Shown as "On this device only": every profile that isn't synced (also before anyone signed in). */
export const isDeviceOnly = (pid) => accountsAvailable() && !isSynced(pid);
export const syncedIds = () => (hasAccount() ? (readState().synced || []).filter((id) => getProfiles().some((p) => p.id === id)) : []);

const nameKey = (n) => String(n || '').trim().toLowerCase();
/** The synced profile (other than exceptId) whose name matches, or null. Names are unique in an account. */
export function accountNameClash(name, exceptId = null) {
  const k = nameKey(name);
  const ids = new Set(syncedIds());
  const local = getProfiles().find((p) => p.id !== exceptId && ids.has(p.id) && nameKey(p.name) === k);
  if (local) return local;
  // Account profiles that aren't on this device (e.g. couldn't be stored here).
  for (const [pid, n] of Object.entries(readState().known || {})) {
    if (pid !== exceptId && !ids.has(pid) && typeof n === 'string' && nameKey(n) === k) return { id: pid, name: n };
  }
  return null;
}
/** Device profiles can be added to the account only once the account was downloaded completely. */
export const canSyncProfiles = () => { const s = readState(); return !!s.token && !s.locked && !s.paused && !!s.pulled; };

// ---------- server calls ----------
export class SyncError extends Error { constructor(status, message, code = null) { super(message); this.status = status; this.code = code; } }
let clockOffset = Number(readState().offset) || 0;
const serverNow = () => Date.now() + clockOffset;
function noteNow(now) {
  if (!Number.isFinite(now)) return;
  const o = now - Date.now();
  clockOffset = Math.abs(o - clockOffset) > 300000 ? o : Math.round(clockOffset * 0.7 + o * 0.3);
}

async function api(method, path, body, { token = null, headers = {}, url = null, raw, timeout = FETCH_TIMEOUT, signal = null } = {}) {
  const base = url || readState().serverUrl || serverUrl();
  if (!base) throw new SyncError(0, 'No server is set up');
  const h = { ...headers };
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
async function authed(method, path, body, opts = {}) {
  const s = readState();
  if (!s.token) throw new SyncError(401, 'Not signed in');
  try { return await api(method, path, body, { ...opts, token: s.token }); } catch (e) {
    if (e.status === 401 && readState().token === s.token) sessionEnded();
    // The owner removed this account from the server (#46): handled once, after whatever is running lets go of the sync lock.
    if (e.status === 410 && e.code === 'ACCOUNT_REMOVED' && readState().token === s.token) accountRemoved();
    throw e;
  }
}

/** Plain words for errors shown in the Account UI. */
export function plainError(e) {
  const m = String(e?.message || e || '');
  if (e?.status === 0) return m === 'offline' ? 'You’re offline' : 'Can’t reach the server';
  if (/Origin not allowed/.test(m)) return `The server doesn’t allow this app’s address (${location.origin})`;
  if (/Too many/.test(m)) return 'Too many attempts – try again later';
  if (e?.status >= 500 && !/Account limit|REGISTER_KEY/.test(m)) return 'The server had a problem – try again shortly';
  return m || 'Something went wrong';
}

function deviceName() {
  const ua = navigator.userAgent || '';
  const dev = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Device';
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\/|CriOS/.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${dev} · ${br}`;
}

// ---------- flatten ----------
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
export { hashOf }; // defined in store.js (the pre-migration stash needs it too)

/**
 * A profile as records: Map k → v. The meta record holds only the name and avatar: the profile list's
 * order is per device (cosmetic), so reordering never writes a meta record – a meta record with a newer
 * time than a profile delete therefore always means a real edit (rename/avatar), see SYNC.md.
 */
export function flatten(pid, meta, s) {
  const m = new Map();
  m.set(`${pid}/meta`, { name: meta.name, avatar: meta.avatar });
  for (const t of s.tasks) m.set(`${pid}/task/${t.id}`, t);
  for (const x of s.habits) m.set(`${pid}/habit/${x.id}`, x);
  s.categories.forEach((c, i) => m.set(`${pid}/cat/${c.id}`, { id: c.id, name: c.name, color: c.color, order: i }));
  for (const e of s.exercises) m.set(`${pid}/ex/${e.id}`, e);
  for (const w of s.workouts) m.set(`${pid}/wo/${w.id}`, w);
  for (const [hid, days] of Object.entries(s.logs || {})) for (const [d, v] of Object.entries(days || {})) m.set(`${pid}/log/${hid}/${d}`, v);
  for (const [hid, days] of Object.entries(s.autoHabit || {})) for (const d of Object.keys(days || {})) m.set(`${pid}/auto/${hid}/${d}`, true);
  for (const [d, e] of Object.entries(s.journal || {})) m.set(`${pid}/journal/${d}`, e);
  for (const [d, e] of Object.entries(s.sleep || {})) m.set(`${pid}/sleep/${d}`, e);
  for (const [id, e] of Object.entries(s.nlog || {})) m.set(`${pid}/nlog/${id}`, e); // notification history (#170)
  // Bible plan ticks (#101): one record per run and plan day. The current run's ticks are under its run id (habit.bible.run), ended runs'
  // under theirs, so ending, starting or picking up a run never rewrites a tick record (only the habit record changes).
  const runOf = new Map((s.habits || []).map((x) => [x.id, x.bible?.run || 'r0']));
  for (const [hid, days] of Object.entries(s.bible || {})) for (const [n, v] of Object.entries(days || {})) m.set(`${pid}/btick/${hid}/${runOf.get(hid) || 'r0'}/${n}`, v);
  for (const [hid, runs] of Object.entries(s.bibleRuns || {})) for (const [run, days] of Object.entries(runs || {})) for (const [n, v] of Object.entries(days || {})) m.set(`${pid}/btick/${hid}/${run}/${n}`, v);
  for (const [k, v] of Object.entries(s.settings || {})) if (!DEVICE_ONLY_SETTINGS.has(k) && v !== undefined) m.set(`${pid}/set/${k}`, v);
  return m;
}

const KEY_RE = /^([A-Za-z0-9_-]{1,40})\/(meta|task|habit|cat|ex|wo|log|auto|journal|sleep|bible|btick|set|nlog)(?:\/(.+))?$/;
const DATED_RE = /^(.+)\/(\d{4}-\d{2}-\d{2})$/;
/** k → { pid, kind, id, date } or null. */
export function parseKey(k) {
  const m = typeof k === 'string' ? KEY_RE.exec(k) : null;
  if (!m) return null;
  const [, pid, kind, rest] = m;
  if (kind === 'meta') return rest === undefined ? { pid, kind } : null;
  if (!rest) return null;
  if (kind === 'log' || kind === 'auto') {
    const d = DATED_RE.exec(rest);
    return d && isValidKey(d[2]) ? { pid, kind, id: d[1], date: d[2] } : null;
  }
  if (kind === 'journal' || kind === 'sleep') return isValidKey(rest) ? { pid, kind, date: rest } : null;
  if (kind === 'nlog') return NLOG_ID_RE.test(rest) ? { pid, kind, id: rest } : null; // #170: one record per notification
  const okDay = (d) => Number(d) >= 1 && Number(d) <= PLAN_DAYS && String(Number(d)) === d;
  // `bible/<hid>/<day>`: written by schema 11–12 apps (before plan runs); read as the ticks of run 'r0' (see legacyBibleAlias).
  if (kind === 'bible') { const b = /^(.+)\/(\d{1,3})$/.exec(rest); return b && okDay(b[2]) ? { pid, kind, id: b[1], day: b[2] } : null; }
  if (kind === 'btick') { const b = /^(.+)\/([A-Za-z0-9_-]{1,40})\/(\d{1,3})$/.exec(rest); return b && RUN_RE.test(b[2]) && okDay(b[3]) ? { pid, kind, id: b[1], run: b[2], day: b[3] } : null; }
  return { pid, kind, id: rest };
}

/**
 * Bible plan ticks before plan runs (#101): apps with schema 11–12 write `<pid>/bible/<hid>/<day>`. They know no runs, so their ticks are
 * the run that existed before 1.27.0, 'r0' (the migration gives that id to every habit's plan then). Such a record is read as
 * `<pid>/btick/<hid>/r0/<day>` (latest edit wins across both keys); this app's shadow entries for the old key are renamed the same way.
 */
function legacyBibleAlias(p) {
  const q = { pid: p.pid, kind: 'btick', id: p.id, run: 'r0', day: p.day };
  return { k: `${p.pid}/btick/${p.id}/r0/${p.day}`, p: q };
}
const LEGACY_BIBLE_RE = /^([A-Za-z0-9_-]{1,40})\/bible\/(.+)\/(\d{1,3})$/;
/** Rename a shadow's `bible/<hid>/<day>` entries to `btick/<hid>/r0/<day>` (the same value, time and pending flag). */
function renameLegacyBible(sh) {
  let n = 0;
  for (const k of Object.keys(sh)) {
    const m = LEGACY_BIBLE_RE.exec(k);
    if (!m) continue;
    const ak = `${m[1]}/btick/${m[2]}/r0/${m[3]}`, e = sh[k], a = sh[ak];
    if (!a || newer(e[1], e[2], a[1], a[2])) sh[ak] = e;
    delete sh[k]; n++;
  }
  return n > 0;
}

const COLL = { task: 'tasks', habit: 'habits', ex: 'exercises', wo: 'workouts' };
/**
 * Validate a remote value with the import normalizers. Values written by an older schema are
 * migrated first. Returns { ok, v } (v = null for a tombstone).
 */
export function validateValue(p, v, sv) {
  if (v === null) return { ok: true, v: null };
  const version = Number.isInteger(sv) && sv >= 1 ? sv : SCHEMA_VERSION;
  try {
    switch (p.kind) {
      case 'meta': {
        if (!isObj(v) || typeof v.name !== 'string' || !v.name.trim()) return { ok: false };
        // A merge marker (#151) is kept only when it is valid as a whole; otherwise the record is an ordinary meta.
        const mg = validMarker(v.merged, p.pid);
        return { ok: true, v: { name: v.name.trim().slice(0, 40), avatar: normalizers.avatar(v.avatar), ...(mg ? { merged: mg } : {}) } }; // an older record's `order` is ignored
      }
      case 'task': case 'habit': case 'ex': case 'wo': {
        if (!isObj(v) || v.id !== p.id) return { ok: false };
        const coll = COLL[p.kind];
        const data = { version, [coll]: [v] };
        if (p.kind === 'wo') data.exercises = [{ id: v.exerciseId, name: 'x', type: 'strength' }];
        const out = migrate(data)[coll].find((x) => x.id === p.id);
        return out ? { ok: true, v: out } : { ok: false };
      }
      case 'cat': {
        if (!isObj(v) || v.id !== p.id || typeof v.name !== 'string' || !v.name.trim()) return { ok: false };
        return { ok: true, v: { id: p.id, name: v.name.trim().slice(0, 40), color: /^#[0-9a-f]{6}$/i.test(v.color) ? v.color : '#64748b', order: Number.isFinite(v.order) ? v.order : 0 } };
      }
      case 'log': return Number.isFinite(v) && v > 0 ? { ok: true, v: Math.min(v, 9999) } : { ok: false };
      case 'auto': return v === true ? { ok: true, v: true } : { ok: false };
      case 'journal': {
        const j = migrate({ version, journal: { [p.date]: v } }).journal[p.date];
        // An older app's mood-only entry has nothing left once the mood is gone: treat it as deleted so sync settles.
        if (!j && version < 11) return { ok: true, v: null };
        return j ? { ok: true, v: j } : { ok: false };
      }
      case 'sleep': { const e = normSleepEntry(v); return e ? { ok: true, v: e } : { ok: false }; }
      case 'nlog': { const e = normNlogEntry(v); return e ? { ok: true, v: e } : { ok: false }; }
      case 'bible': case 'btick': {
        // A record from a v1.24.0 device (sv < 12) has one tick per passage: marked, and expanded to chapter rows by normalize() once the habit's plan is known.
        const e = normBibleDay(isObj(v) && Array.isArray(v.legacy) ? v.legacy : v);
        return e ? { ok: true, v: version < 12 || (isObj(v) && v.legacy) ? { legacy: e } : e } : { ok: false };
      }
      case 'set': {
        if (p.id === 'workoutHabit') {
          // Shape only: whether the habits exist is checked by normalize() after the records are applied (no habits are known here).
          // Schema 14: a list of lines { habitId, types }. A record from an older app is the single link { habitId, types } (line 1),
          // or 1.24.0's { habitIds, filter }, passed on as a list of candidates: normalize() keeps the first habit that exists.
          if (!isObj(v) && !Array.isArray(v)) return { ok: false };
          const w = normWorkoutLines(v);
          return { ok: true, v: w.fromList ? { habitIds: w.candidates, types: w.types } : w.lines };
        }
        if (DEVICE_ONLY_SETTINGS.has(p.id) || !(p.id in defaultSettings())) return { ok: false };
        const s = migrate({ version, settings: { [p.id]: v } }).settings[p.id];
        return s === undefined ? { ok: false } : { ok: true, v: s };
      }
      default: return { ok: false };
    }
  } catch { return { ok: false }; }
}

const PID_RE = /^[A-Za-z0-9_-]{1,40}$/;
/** A merge marker's `merged` (SYNC.md › One profile per account), or null when anything in it is off. */
export function validMarker(m, pid) {
  if (!isObj(m) || !PID_RE.test(m.into) || m.into === pid || typeof m.id !== 'string' || m.id.length > 40 || !Number.isFinite(m.at)) return null;
  if (typeof m.label !== 'string' || !m.label.trim() || m.label.length > 60) return null;
  if (m.cat !== null && !(typeof m.cat === 'string' && PID_RE.test(m.cat))) return null;
  if (!Number.isFinite(m.orderOff) || !Number.isFinite(m.todayOff)) return null;
  const okMap = (o, val) => isObj(o) && Object.keys(o).length <= 500 && Object.entries(o).every(([k, v]) => PID_RE.test(k) && val(v));
  if (!okMap(m.cats, (v) => typeof v === 'string' && PID_RE.test(v))) return null;
  if (!okMap(m.exNames, (v) => typeof v === 'string' && v.trim() && v.length <= 60)) return null;
  return { into: m.into, id: m.id, at: m.at, label: m.label, cat: m.cat, cats: { ...m.cats }, exNames: { ...m.exNames }, orderOff: m.orderOff, todayOff: m.todayOff };
}

/** A fresh base for a profile rebuilt from the account: no example categories, onboarded. */
function emptyBase() {
  const s = defaultState();
  s.categories = [];
  s.settings.onboarded = true;
  return s;
}

/**
 * A habit record from a schema 11–12 app (no plan runs) over this device's habit (#101): it knows only run 'r0', so the local run id,
 * `from`, `firstStart` (when the plan is the same) and the ended runs are kept instead of being dropped.
 */
export function keepLocalRuns(local, v) {
  if (!local || (!local.bibleHistory?.length && (!local.bible || (local.bible.run === 'r0' && !local.bible.from)))) return v;
  const out = { ...v };
  if (local.bibleHistory?.length) out.bibleHistory = local.bibleHistory;
  if (out.bible && local.bible && out.bible.plan === local.bible.plan) {
    out.bible = { ...out.bible, run: local.bible.run };
    if (local.bible.from) out.bible.from = local.bible.from;
    if (local.bible.firstStart) out.bible.firstStart = local.bible.firstStart;
  }
  return out;
}
/** Apply validated records ({ p, v }) to a copy of state s. Returns the normalized result. */
function applyRecords(s, recs) {
  const next = JSON.parse(JSON.stringify(s));
  // Bible ticks by run (#101): label this device's ticks with the runs they belong to now (before any habit record moves a habit to
  // another run), apply the tick records by run, and let normalize() put the habit's current run (after the records) in `bible`.
  let ticks = null;
  if (recs.some((r) => r.p.kind === 'btick' || r.p.kind === 'habit')) {
    ticks = {};
    const runOf = new Map(next.habits.map((x) => [x.id, x.bible?.run || 'r0']));
    for (const [hid, runs] of Object.entries(next.bibleRuns || {})) ticks[hid] = JSON.parse(JSON.stringify(runs || {}));
    for (const [hid, days] of Object.entries(next.bible || {})) {
      const run = runOf.get(hid) || 'r0';
      ticks[hid] = ticks[hid] || {};
      ticks[hid][run] = { ...(ticks[hid][run] || {}), ...days };
    }
  }
  const maps = {};
  const mapOf = (coll) => maps[coll] || (maps[coll] = new Map(next[coll].map((x, i) => [x.id, { x, i }])));
  const catOrder = new Map();
  for (const rec of recs) {
    const { p } = rec;
    let { v } = rec;
    if (p.kind === 'habit' && v && Number.isInteger(rec.sv) && rec.sv < 13) v = keepLocalRuns(mapOf('habits').get(p.id)?.x, v);
    // An exercise record from an older app (schema < 17) has no implement: it was filled in as Barbell. Keep the implement this device
    // has (the older app cannot change it); an older app that switched the type to bodyweight or cardio is a real change and applies.
    if (p.kind === 'ex' && v && Number.isInteger(rec.sv) && rec.sv < 17 && v.type === 'strength' && v.implement === 'barbell') {
      const local = mapOf('exercises').get(p.id)?.x;
      if (local && local.type === 'strength' && local.implement && local.implement !== 'bodyweight') v = { ...v, implement: local.implement };
    }
    if (COLL[p.kind] || p.kind === 'cat') {
      const coll = COLL[p.kind] || 'categories';
      const m = mapOf(coll);
      if (v === null) m.delete(p.id);
      else {
        const cur = m.get(p.id);
        const val = p.kind === 'cat' ? { id: v.id, name: v.name, color: v.color } : v;
        if (p.kind === 'cat') catOrder.set(p.id, v.order);
        m.set(p.id, { x: val, i: cur ? cur.i : Infinity });
      }
    } else if (p.kind === 'log' || p.kind === 'auto') {
      const field = p.kind === 'log' ? 'logs' : 'autoHabit';
      const days = next[field][p.id] || (next[field][p.id] = {});
      if (v === null) { delete days[p.date]; if (!Object.keys(days).length && p.kind === 'auto') delete next[field][p.id]; }
      else days[p.date] = v;
    } else if (p.kind === 'journal') {
      if (v === null) delete next.journal[p.date]; else next.journal[p.date] = v;
    } else if (p.kind === 'sleep') {
      if (v === null) delete next.sleep[p.date]; else next.sleep[p.date] = v;
    } else if (p.kind === 'nlog') {
      next.nlog = next.nlog || {};
      if (v === null) delete next.nlog[p.id]; else next.nlog[p.id] = v;
    } else if (p.kind === 'btick') {
      const runs = ticks[p.id] || (ticks[p.id] = {});
      const days = runs[p.run] || (runs[p.run] = {});
      if (v === null) { delete days[p.day]; if (!Object.keys(days).length) delete runs[p.run]; } else days[p.day] = v;
    } else if (p.kind === 'set') {
      if (v === null) next.settings[p.id] = defaultSettings()[p.id]; else next.settings[p.id] = v;
    }
  }
  for (const [coll, m] of Object.entries(maps)) {
    const list = [...m.values()].map((e, n) => ({ ...e, n }));
    list.sort((a, b) => (a.i === b.i ? a.n - b.n : a.i - b.i));
    next[coll] = list.map((e) => e.x);
  }
  if (catOrder.size) {
    const ord = (c, i) => (catOrder.has(c.id) ? catOrder.get(c.id) : i);
    next.categories = next.categories.map((c, i) => ({ c, o: ord(c, i), i })).sort((a, b) => a.o - b.o || a.i - b.i).map((x) => x.c);
  }
  if (ticks) { next.bible = {}; next.bibleRuns = ticks; } // normalize() moves each habit's current run into `bible`
  return normalize(next);
}

// ---------- shadows (IndexedDB dailyTracker-sync › shadow, one entry per profile) ----------
// { [k]: [hash | null, t, dev, pending 0/1] }
const loadShadow = (pid) => C.idb('shadow', 'readonly', (s) => s.get(pid)).then((x) => (isObj(x) ? x : {}));
const saveShadow = (pid, sh) => C.idb('shadow', 'readwrite', (s) => s.put(sh, pid));
const dropShadow = (pid) => C.idb('shadow', 'readwrite', (s) => s.delete(pid)).catch(() => {});
// Shadows preserved at a "Keep copies" sign-out live in the same store under "kept:<pid>" (pids never
// contain ':'): { accountId, shadow, merge?, wait? }. Clearing the live shadows never touches them.
const KEPT = 'kept:';
const loadKept = (pid) => C.idb('shadow', 'readonly', (s) => s.get(KEPT + pid)).then((x) => (isObj(x) ? x : null)).catch(() => null);
const saveKept = (pid, rec) => C.idb('shadow', 'readwrite', (s) => s.put(rec, KEPT + pid));
const dropKept = (pid) => C.idb('shadow', 'readwrite', (s) => s.delete(KEPT + pid)).catch(() => {});
const clearShadows = () => C.idb('shadow', 'readwrite', (s) => {
  s.delete(IDBKeyRange.upperBound(KEPT, true)); // every key before "kept:"
  return s.delete(IDBKeyRange.lowerBound('kept;')); // …and after "kept:\uffff"
}).catch(() => {});
const newer = (t1, d1, t2, d2) => t1 > t2 || (t1 === t2 && String(d1) > String(d2));

// rid cache (k ↔ rid) for this page and these keys.
let ridCache = { keysRef: null, byK: new Map(), byRid: new Map() };
async function ridFor(keys, k) {
  if (ridCache.keysRef !== keys) ridCache = { keysRef: keys, byK: new Map(), byRid: new Map() };
  let r = ridCache.byK.get(k);
  if (!r) { r = await C.ridOf(keys.macKey, k); ridCache.byK.set(k, r); ridCache.byRid.set(r, k); }
  return r;
}

// ---------- keyring epochs (SYNC.md › Households › Epochs) ----------
// The account keyring's epoch 0 = the keys every account has (keys.encKey / keys.macKey): nothing changes for an
// account that never joins a household. Later epochs come from grants (stage 2) and live in IndexedDB `kr:<accountId>`.
let epochMem = { accountId: null, map: new Map() }; // epoch → { encKey, macKey } (same object every time: rid cache identity)
async function epochKeysOf(keys, e) {
  if (!e) return keys;
  if (epochMem.accountId !== keys.accountId) epochMem = { accountId: keys.accountId, map: new Map() };
  if (epochMem.map.has(e)) return epochMem.map.get(e);
  const kr = await C.loadKeyring(keys.accountId);
  const k = kr?.epochs?.[e];
  if (!k?.encKey || !k?.macKey) return null;
  epochMem.map.set(e, k);
  return k;
}
/** rid of k under epoch keys ek: the cached path for epoch 0 (the account's own keys), computed for later epochs. */
const ridUnder = (keys, ek, k) => (ek === keys ? ridFor(keys, k) : C.ridOf(ek.macKey, k));
/**
 * The account keyring's epoch from a pull: never lower than one this device saw (a server rollback is refused, nothing is
 * applied or pushed). Only epochs above 0 are remembered (`hh.maxSeen`), so nothing is written for other accounts.
 */
function noteAcctEpoch(e) {
  const s = readState();
  const seen = s.hh?.maxSeen?.[s.accountId] || 0;
  if (e < seen) throw new SyncError(409, 'The server sent older keys than this device has seen. Try again later.', 'EPOCH_ROLLBACK');
  if (e > seen) patchState((x) => ({ hh: { ...(x.hh || {}), maxSeen: { ...(x.hh?.maxSeen || {}), [x.accountId]: e } } }));
}

/**
 * Store epoch `e` of keyring `kr` on this device (from a grant, stage 2). For this account's own keyring, rows of that
 * epoch were passed over until now: the next cycle pulls everything again (QA M3, Stage 1 as built #13).
 */
export async function storeKeyringEpoch(kr, e, es, opts = {}) {
  const keys = await C.storeEpoch(kr, e, es, opts);
  if (epochMem.accountId === kr) epochMem.map.delete(e);
  const s = readState();
  if (s.accountId === kr) { patchState({ full: true }); scheduleSync(0); }
  return keys;
}

// ---------- the sync cycle ----------
let epoch = 0;
let running = null;
let again = false;
let debounceTimer = null, retryTimer = null, attempt = 0;
let keysMem = null; // { accountId, encKey, macKey, check, wrappedPw }
let progress = null; // { phase, n } while downloading/uploading
let lastError = null; // plain words for the last failed cycle (also offline), for sign-in
const triedRefused = new Set(); // refused records (k) / profile deletes (pid) already tried again since the app started
class Aborted extends Error {}

async function getKeys() {
  const s = readState();
  if (keysMem && keysMem.accountId === s.accountId) return keysMem;
  const k = await C.loadKeys();
  keysMem = k && k.accountId === s.accountId ? k : null;
  return keysMem;
}

/** Run fn while holding the cross-tab sync lock (navigator.locks, else a localStorage lease). */
async function withLock(fn) {
  if (navigator.locks?.request) return navigator.locks.request('dailyTracker-sync', fn);
  const LEASE = 'dailyTracker:sync:lease';
  const me = uid();
  for (let i = 0; i < 120; i++) {
    let l = null;
    try { l = JSON.parse(localStorage.getItem(LEASE) || 'null'); } catch { /* ignore */ }
    if (!l || l.until < Date.now() || l.id === me) {
      try { localStorage.setItem(LEASE, JSON.stringify({ id: me, until: Date.now() + 90000 })); } catch { /* ignore */ }
      await new Promise((r) => setTimeout(r, 50));
      try { l = JSON.parse(localStorage.getItem(LEASE) || 'null'); } catch { l = null; }
      if (l?.id === me) {
        try { return await fn(); } finally { try { if (JSON.parse(localStorage.getItem(LEASE) || 'null')?.id === me) localStorage.removeItem(LEASE); } catch { /* ignore */ } }
      }
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new SyncError(0, 'Another window is syncing');
}

/** Ask for a sync soon (debounced). */
export function scheduleSync(delay = DEBOUNCE_MS) {
  if (!isSignedIn()) return;
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => { syncNow().catch(() => {}); }, delay);
}

/** Sync now (pull, then push). Resolves true when everything is up to date. */
export async function syncNow() {
  if (!isSignedIn()) return false;
  clearTimeout(debounceTimer);
  if (running) { again = true; return running; }
  running = (async () => {
    let ok = false;
    try {
      do { again = false; ok = await withLock(() => cycle()); } while (again && isSignedIn());
    } finally { running = null; }
    return ok;
  })();
  return running;
}

function checkAlive(my, token) {
  const s = readState();
  if (my !== epoch || s.token !== token || s.signingOut) throw new Aborted();
}

// Called after each sync cycle that reached the server (the device-approval check uses it); a complete one passes
// { ok: true, startedAt }: everything edited on this device before startedAt is on the server now.
const cycleHooks = new Set();
export function onSyncCycle(fn) { cycleHooks.add(fn); return () => cycleHooks.delete(fn); }

async function cycle() {
  const my = epoch;
  const startedAt = Date.now(); // hooks: every local edit made before this was part of the cycle (js/watch.js sends done notifications only then)
  let s = readState();
  if (!s.token || s.signingOut) return false;
  const token = s.token;
  if (s.paused) {
    if (s.paused.sv <= SCHEMA_VERSION) s = patchState({ paused: null });
    else { changed(); return false; }
  }
  const keys = await getKeys();
  checkAlive(my, token);
  if (!keys) { if (!s.locked) patchState({ locked: true }); changed(); return false; }
  // A Security update is being decided right after signing in, or an empty-account restart's answer was lost: wait.
  if (holdForUpdate) return false;
  if (CB.combineGate()) return false; // #151: a combine is being written (this tab or another): nothing may sync meanwhile
  if (restartInFlight) return false; // this device's restart is being sent: nothing may push or decide it meanwhile
  if (keys.rekey) { await resolveRekey().catch(() => {}); return false; }
  const dev = deviceId();
  try {
    const result = await runCycle(my, token, keys, dev);
    checkAlive(my, token);
    // Then every other space this device has access to (household spaces, other accounts' profiles), each isolated:
    // nothing there ever fails or blocks the own account's cycle.
    try { await HH.afterOwn({ my, token, keys, dev, epoch: result.acctEpoch, own: result.own, alive: () => checkAlive(my, token) }); } catch (e) {
      if (e instanceof Aborted) return false;
      console.warn('Household sync:', e?.message || e);
    }
    attempt = 0; clearTimeout(retryTimer); lastError = null;
    patchState({ lastOk: Date.now(), error: null, offline: false, offset: clockOffset, syncPause: null });
    progress = null; changed();
    cycleHooks.forEach((fn) => { try { fn({ ok: true, startedAt }); } catch { /* ignore */ } });
    if (result.appliedOther) { schedulePush(); reschedule(); }
    retryPendingDisplayName().catch(() => {});
    // One after another (each may write the keys record); none waits for the others to start and none blocks the cycle.
    (async () => {
      try { if (!keys.pEnc) await ensurePrivateKeys(); } catch { /* retried at the next cycle */ } // the account-private record keys, once the dataKey is on hand
      try { if (!keys.notifyKey) await ensureNotifyKeys(); } catch { /* ignore */ } // stage 4b: the own keyring's notify / watch keys
      try { if (!keys.priv) await ensureKeyPair(); } catch { /* ignore */ } // households: the account key pair (no wait, no UI)
    })();
    F.scheduleFilePass(0); // photos upload / download in the background, never blocking records
    return true;
  } catch (e) {
    progress = null;
    if (e instanceof Aborted) return false;
    if (e?.paused) { changed(); return false; }
    if (e?.status === 401 || (e?.status === 410 && e.code === 'ACCOUNT_REMOVED')) { changed(); return false; }
    // Sync paused until the Security update / Choose a password is done (7 days after it was first shown): local data
    // and the outbox stay; the regular cycle tries again, and the update resumes it at once.
    if (e?.status === 403 && (e.code === 'SECURITY_UPDATE_REQUIRED' || e.code === 'PASSWORD_REQUIRED')) {
      if (readState().token === token) patchState({ syncPause: e.code, error: null, offline: false });
      changed();
      cycleHooks.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
      return false;
    }
    const offline = e?.status === 0;
    lastError = plainError(e);
    if (readState().token === token) patchState({ error: offline ? null : plainError(e), offline, offset: clockOffset });
    console.warn('Sync failed:', e?.message || e);
    changed();
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => scheduleSync(0), BACKOFF[Math.min(attempt++, BACKOFF.length - 1)]);
    return false;
  }
}

/** Profiles that sync, readable or not: { pid, meta, data|null }. */
function syncedProfiles(s) {
  const ids = new Set(s.synced || []);
  const list = getProfiles().filter((p) => ids.has(p.id));
  return list.map((p) => ({ pid: p.id, meta: p, data: readProfileForSync(p.id) }));
}

async function runCycle(my, token, keys, dev) {
  // Copies kept at a sign-out from this same account carry on with their preserved shadows.
  await resumeKept(my, token);
  let s = readState();
  const appliedOther = { v: false };
  // Synced profiles that vanished from this device without an explicit delete are downloaded again.
  const local = new Set(getProfiles().map((p) => p.id));
  const missing = (s.synced || []).filter((id) => !local.has(id) && !(s.deletes || {})[id]);
  if (missing.length) s = patchState((x) => ({ fresh: { ...(x.fresh || {}), ...Object.fromEntries(missing.map((id) => [id, 1])) }, full: true }));
  // Recovered profiles (placeholder name/avatar) get the account's real meta: pull everything once.
  // Only readable ones: an unreadable profile is skipped by the pull, so its flag couldn't clear and
  // every cycle would pull everything again.
  if (getProfiles().some((p) => p.recovered && (s.synced || []).includes(p.id) && !(s.waitReadable || {})[p.id] && readProfileForSync(p.id))) s = patchState({ full: true });
  // A profile that was unreadable while remote changes arrived and is readable again: what's on this
  // device now is unknown (not what the shadow describes), so never diff it against the old shadow
  // (that could tombstone the account's data). Merge instead: empty shadow, full pull, remote wins
  // where both have a record, records only here are uploaded, nothing is deleted.
  // "Start fresh" on a synced profile (older versions marked it `fresh`): what's on this device now
  // (possibly new edits) is merged with the account's copy, never replaced by it.
  const freshHere = Object.keys(s.fresh || {}).filter((id) => local.has(id));
  if (freshHere.length) {
    for (const id of freshHere) await dropShadow(id);
    s = patchState((x) => ({ full: true, merge: { ...(x.merge || {}), ...Object.fromEntries(freshHere.map((id) => [id, 1])) }, fresh: Object.fromEntries(Object.entries(x.fresh || {}).filter(([id]) => !freshHere.includes(id))) }));
  }
  const nowReadable = Object.keys(s.waitReadable || {}).filter((id) => readProfileForSync(id));
  if (nowReadable.length) {
    for (const id of nowReadable) await dropShadow(id);
    s = patchState((x) => ({ full: true, merge: { ...(x.merge || {}), ...Object.fromEntries(nowReadable.map((id) => [id, 1])) }, waitReadable: Object.fromEntries(Object.entries(x.waitReadable || {}).filter(([id]) => !nowReadable.includes(id))) }));
  }

  // ---- timestamp local edits first, before any network call: an edit made offline keeps (about) its
  // edit time instead of the time the device came back online ----
  let shadows = await loadShadows(readState());
  checkAlive(my, token);
  const touched = diffAll(readState(), shadows, dev);
  for (const pid of touched) await saveShadow(pid, shadows.get(pid));
  checkAlive(my, token);
  // ---- pull (all pages), then apply; a partial pull that finds new profiles is followed by a full one ----
  let acctEpoch = 0, own = { rotateDue: false, oldRows: 0 };
  for (let round = 0; round < 3; round++) {
    s = readState();
    const full = !!s.full || !(s.cursor > 0);
    const { records, seq, epoch: e, rotateDue, oldRows } = await pullAll(my, token, full ? 0 : s.cursor);
    acctEpoch = e; own = { rotateDue, oldRows };
    checkAlive(my, token);
    const incoming = await decryptAll(my, token, keys, records, full);
    checkAlive(my, token);
    if (full) await moveClashingProfiles(my, token, incoming);
    shadows = await loadShadows(readState());
    checkAlive(my, token);
    // ---- synchronous: diff local edits, then apply remote ones (no await in between) ----
    // A full pull that passed over rows of an epoch this device doesn't hold yet (QA M3) is not complete: nothing is
    // built or replaced from it and `full` stays set (receiving the epoch pulls everything again: storeKeyringEpoch).
    const res = applyIncoming(incoming, full && !incoming.noKeys, dev, shadows, appliedOther);
    const retired = retireMerged(res, incoming, shadows, dev, appliedOther); // #151: merged-away profiles go into their target
    reassertPassed(incoming, shadows, res, dev);
    applyAcct(incoming);
    applyHhTrust(incoming);
    applyHhPrefs(incoming);
    if (incoming.combine) patchState({ combineSeen: incoming.combine });
    // Records that couldn't be read or validated: what they refer to (e.g. photos) is unknown, so
    // photo clean-up in the account waits until a full pull reads everything (SYNC.md › Phase 2).
    if (incoming.skipped) patchState({ skipped: true });
    else if (full && res.cursorOk) patchState({ skipped: false });
    // `behind`: this device may lack records the account has (something couldn't be stored here, or a
    // further full pull is still needed). Cleared only by a pull that applied everything; photo
    // clean-up in the account waits for it (gcReady).
    behindMem = !res.cursorOk || !!res.needFull || !!incoming.skipped; // also in memory: the write fails when storage is full
    // If even that write fails (storage full), clear lastOk instead – a smaller write that succeeds –
    // so gcReady is false in every tab.
    if (!writeState({ ...readState(), behind: behindMem }) && behindMem) writeState({ ...readState(), lastOk: null });
    for (const pid of res.dropped) await dropShadow(pid);
    for (const pid of res.dirty) await saveShadow(pid, shadows.get(pid));
    for (const pid of res.keptGone) await dropKept(pid);
    for (const [, T, photos] of retired.photos) if (photos.size) await movePhotos(photos, T);
    checkAlive(my, token);
    // The cursor only moves on when everything that arrived was stored.
    if (res.cursorOk) {
      if (full && incoming.noKeys) patchState({ full: true });
      else patchState(res.needFull ? { full: true, ...(full ? {} : { cursor: seq }) } : { cursor: seq, full: false });
    }
    // A complete download: from now on this device's own profiles may be added to the account.
    if (full && res.cursorOk && !incoming.noKeys) patchState({ pulled: true });
    // A complete full pull under the PRIVATE keys (householdReady, QA H1): decrypted with a keys object that held them, nothing
    // passed over or unreadable. `check` ties it to those keys; any cycle that started before they existed can't set it.
    if (full && res.cursorOk && !incoming.noKeys && !res.needFull && !incoming.skipped && keys.pEnc && keys.pMac && keys.check) patchState({ privPulled: keys.check });
    if (!res.needFull || !res.cursorOk || incoming.noKeys) break;
  }
  // Households (js/household.js): new keys from grants, and the own keyring's due rotation, before pushing under the
  // current epoch. Isolated: a failure here never stops the own account's sync (the push then waits as before).
  try { acctEpoch = await HH.beforeOwnPush({ my, token, keys, dev, epoch: acctEpoch, ...own, alive: () => checkAlive(my, token) }); } catch (e) {
    if (e instanceof Aborted) throw e;
    console.warn('Household keys:', e?.message || e);
  }
  await pushPending(my, token, keys, dev, shadows, acctEpoch);
  return { appliedOther: appliedOther.v, acctEpoch, own };
}

/**
 * Signing in to an account again: each copy kept at sign-out from this account resumes with the shadow
 * preserved then (so edits made while signed out are diffed normally and pending ones are uploaded;
 * latest edit wins against the account, never "account wins"). A kept marker without a preserved shadow
 * (older data) is dropped: if the account has that profile id, the copy then stays here under a new id
 * (see moveClashingProfiles), so nothing is lost. Profile deletes still pending at sign-out are restored.
 */
const pick = (o, ids) => Object.fromEntries(Object.entries(o).filter(([id]) => ids.includes(id)));
async function resumeKept(my, token) {
  const s = readState();
  const acc = s.accountId;
  const kept = s.kept || {}, kd = s.keptDeletes || {};
  // #151: merge markers kept from another account are dropped (that account keeps the profiles; combining again there is idempotent).
  if (acc && Object.values(s.retiredOut || {}).some((o) => o.a !== acc)) patchState((x) => ({ retiredOut: Object.fromEntries(Object.entries(x.retiredOut || {}).filter(([, o]) => o.a === acc)) }));
  const mine = Object.keys(kept).filter((pid) => kept[pid] === acc);
  const myDel = Object.keys(kd).filter((pid) => kd[pid] && kd[pid].a === acc);
  if (!acc || (!mine.length && !myDel.length)) return;
  const local = new Set(getProfiles().map((p) => p.id));
  const synced = new Set(s.synced || []);
  const add = [], merge = {}, wait = {}, dels = {};
  for (const pid of mine) {
    const rec = await loadKept(pid);
    if (!rec || rec.accountId !== acc || !isObj(rec.shadow) || !local.has(pid) || synced.has(pid)) continue;
    await saveShadow(pid, rec.shadow);
    add.push(pid);
    if (rec.merge) merge[pid] = 1;
    if (rec.wait) wait[pid] = 1;
  }
  for (const pid of myDel) {
    if (local.has(pid) || synced.has(pid)) continue;
    const rec = await loadKept(pid);
    if (rec && rec.accountId === acc && isObj(rec.shadow)) await saveShadow(pid, rec.shadow);
    dels[pid] = kd[pid].t;
  }
  checkAlive(my, token);
  let live = add;
  patchState((x) => {
    // A Reset / Start fresh / delete (forgetKept) may have landed during the awaits above: only resume
    // copies whose marker still exists, so an emptied copy can never tombstone the account.
    live = add.filter((pid) => (x.kept || {})[pid] === acc);
    const k = { ...(x.kept || {}) }, d = { ...(x.keptDeletes || {}) };
    for (const pid of mine) if (k[pid] === acc) delete k[pid];
    for (const pid of myDel) if (d[pid]?.a === acc) delete d[pid];
    return {
      kept: k, keptDeletes: d, full: true, privPulled: null,
      synced: [...new Set([...(x.synced || []), ...live])],
      // Until a full pull has been applied: a delete from the account doesn't delete these copies here.
      resumed: { ...(x.resumed || {}), ...Object.fromEntries(live.map((pid) => [pid, 1])) },
      merge: { ...(x.merge || {}), ...pick(merge, live) }, waitReadable: { ...(x.waitReadable || {}), ...pick(wait, live) },
      deletes: { ...dels, ...(x.deletes || {}) },
    };
  });
  for (const pid of add) if (!live.includes(pid)) await dropShadow(pid);
  for (const pid of [...mine, ...myDel]) await dropKept(pid);
}

/**
 * Before leaving an account (Keep copies sign-out, or signing in to another account while this one's
 * session ended): preserve each synced profile's shadow (with its pending outbox) and the pending
 * profile deletes, marked with this account's id. Returns { kept, keptDeletes } for the state; a
 * profile whose shadow couldn't be preserved gets no marker (it is then never merged, only copied).
 */
async function preserveForAccount(s) {
  const kept = {}, keptDeletes = {};
  if (!s.accountId) return { kept, keptDeletes };
  const local = new Set(getProfiles().map((p) => p.id));
  const merge = s.merge || {}, fresh = s.fresh || {}, wait = s.waitReadable || {};
  for (const pid of s.synced || []) {
    if (!local.has(pid)) continue;
    try {
      const shadow = await loadShadow(pid);
      await saveKept(pid, { accountId: s.accountId, shadow, ...(merge[pid] || fresh[pid] ? { merge: 1 } : {}), ...(wait[pid] ? { wait: 1 } : {}) });
      kept[pid] = s.accountId;
    } catch { /* no marker: never merged later */ }
  }
  for (const [pid, t] of Object.entries(s.deletes || {})) {
    if (local.has(pid)) continue;
    try {
      const shadow = await loadShadow(pid).catch(() => ({}));
      await saveKept(pid, { accountId: s.accountId, shadow });
    } catch { /* the tombstone time falls back to the delete time */ }
    keptDeletes[pid] = { a: s.accountId, t };
  }
  return { kept, keptDeletes };
}

/**
 * Edit time: (offset-corrected) now, or 1 more than the record's previous time, so a new edit always
 * wins over the previous one – even when that one has a time ahead of now (e.g. a device whose clock
 * was fast) – up to 23 hours ahead (the server refuses times more than a day ahead). Only when the
 * previous time is beyond that does the edit get now (it may then lose to that record).
 */
const FUTURE_CAP = 23 * 3600000;
function nextT(e) {
  const now = Math.round(serverNow());
  const after = (e ? e[1] : 0) + 1;
  return after > now + FUTURE_CAP ? now : Math.max(now, after);
}
// Register key edits are stamped with this clock and device id (push.js keeps the key).
setRegisterKeyStamper((prevT) => ({ t: nextT([null, prevT || 0]), dev: deviceId() }));

/**
 * Hashes of the records the schema 11 → 12 migration rewrites, as they were before it (set/workoutHabit, bible/…, auto/…), or null.
 * When the shadow still holds exactly that hash, a different value now comes from the migration, not from an edit.
 */
function preMigHashes(pid) {
  const b = readPreMigration(pid);
  if (!b) return null;
  const m = new Map();
  if (isObj(b.workoutHabit)) m.set(`${pid}/set/workoutHabit`, hashOf(b.workoutHabit));
  if (isObj(b.workoutRecords)) m.set(`${pid}/set/workoutRecords`, hashOf(b.workoutRecords)); // schema 15 drops marathons
  // Schema 16 adds `implement` (bodyweight type → strength): each exercise's hash before, and the hash the migration alone makes of it (`exMigrated`).
  // A change counts as the migration only when the record is exactly that; a real edit made right after the upgrade is not hidden by it.
  m.exMigrated = new Map();
  if (Array.isArray(b.exercises)) for (const e of b.exercises) if (isObj(e) && typeof e.id === 'string') { m.set(`${pid}/ex/${e.id}`, hashOf(e)); const x = migrateExercise(e); if (x) m.exMigrated.set(`${pid}/ex/${e.id}`, hashOf(x)); }
  if (isObj(b.bible)) for (const [hid, days] of Object.entries(b.bible)) if (isObj(days)) for (const [n, v] of Object.entries(days)) m.set(`${pid}/btick/${hid}/r0/${n}`, hashOf(v)); // see legacyBibleAlias
  // Schema 16 drops task `priority`: a task counts as unedited only when its current value is the old one minus `priority`.
  if (isObj(b.taskHashes)) {
    m.stripped = new Map();
    for (const [id, hh] of Object.entries(b.taskHashes)) {
      if (!Array.isArray(hh)) continue;
      m.set(`${pid}/task/${id}`, hh[0]); m.stripped.set(`${pid}/task/${id}`, hh[1]);
    }
  }
  if (isObj(b.autoHabit)) for (const [hid, days] of Object.entries(b.autoHabit)) if (isObj(days)) for (const d of Object.keys(days)) m.set(`${pid}/auto/${hid}/${d}`, hashOf(true));
  return m;
}
/**
 * A habit record that differs from its shadow only by what the schema 12 → 13 migration adds (#101): `bible.run` 'r0' (and no other run
 * fields, no ended runs) or a Past plans entry for 1.24–1.25 leftover ticks (run 'r0', plan unknown). Such a change is not an edit: it
 * keeps the shadow's time, so a newer run change from another device wins over a device that upgrades late.
 */
function isRunMigrationOnly(k, v, shadowHash) {
  if (!/\/habit\//.test(k) || !isObj(v)) return false;
  const hist = v.bibleHistory || [];
  if (v.bible && (v.bible.run !== 'r0' || v.bible.from || v.bible.firstStart)) return false;
  if (!hist.every((r) => r.run === 'r0' && r.plan === null)) return false;
  if (!v.bible && !hist.length) return false;
  const pre = { ...v };
  delete pre.bibleHistory;
  if (v.bible) { const { run, ...b } = v.bible; pre.bible = b; } // eslint-disable-line no-unused-vars
  return hashOf(pre) === shadowHash;
}
/** Record local edits of one profile in its shadow (new/changed → pending, gone → pending tombstone). */
function diffProfile(pid, meta, data, sh, dev) {
  let changedHere = renameLegacyBible(sh); // the shadow is saved with the new keys
  const pre = flatten(pid, meta, data);
  const old = preMigHashes(pid);
  // A recovered profile (index rebuilt with placeholder name/avatar) never produces a meta record
  // while the account's copy is known (its shadow): the account's name/avatar must not be overwritten.
  const mk = `${pid}/meta`, skipMeta = !!meta.recovered && !!sh[mk];
  for (const [k, v] of pre) {
    if (skipMeta && k === mk) continue;
    const h = hashOf(v), e = sh[k];
    if (!e || e[0] !== h) {
      // Changed only by the migration: keep the old time (still pending), so a newer remote edit wins instead of being overwritten.
      // A setting this device never synced whose value is just the default (a key a migration added, e.g. set/exerciseOrder) is not an edit either: time 0, so any remote value wins.
      const dflt = old && !e && k.startsWith(`${pid}/set/`) && hashOf(defaultSettings()[k.slice(pid.length + 5)]) === h;
      sh[k] = (old && e && old.get(k) === e[0] && (!old.stripped?.has(k) || old.stripped.get(k) === h) && (!old.exMigrated?.has(k) || old.exMigrated.get(k) === h)) || (e && isRunMigrationOnly(k, v, e[0])) ? [h, e[1], e[2], 1] : dflt ? [h, 0, '', 1] : [h, nextT(e), dev, 1];
      changedHere = true;
    }
  }
  for (const k of Object.keys(sh)) if (!(skipMeta && k === mk) && !pre.has(k) && sh[k][0] !== null) { sh[k] = [null, old && old.get(k) === sh[k][0] ? sh[k][1] : nextT(sh[k]), old && old.get(k) === sh[k][0] ? sh[k][2] : dev, 1]; changedHere = true; }
  if (old) clearPreMigration(pid); // its job is done once the shadow has seen the migrated values
  return changedHere;
}
/** Diff every readable synced profile (never an unreadable or to-be-downloaded one). Returns the pids changed. */
function diffAll(s, shadows, dev) {
  const out = new Set();
  const fresh = s.fresh || {}, merge = s.merge || {};
  for (const prof of syncedProfiles(s)) {
    if (!prof.data || fresh[prof.pid] || merge[prof.pid]) continue;
    const sh = shadows.get(prof.pid) || {};
    shadows.set(prof.pid, sh);
    if (diffProfile(prof.pid, prof.meta, prof.data, sh, dev)) out.add(prof.pid);
  }
  return out;
}

/**
 * Before applying a full pull: a device-only profile with the id of an account profile (copies kept
 * from this same account were resumed before, see resumeKept) stays on this device under a new id. Its photos are copied (not moved),
 * so the account's copy keeps them too.
 */
async function moveClashingProfiles(my, token, incoming) {
  const s = readState();
  const synced = new Set(s.synced || []), deletes = s.deletes || {};
  for (const r of incoming.values()) {
    if (r.p.kind !== 'meta' || r.v === null) continue;
    const pid = r.p.pid;
    if (synced.has(pid) || deletes[pid] || !getProfiles().some((p) => p.id === pid)) continue;
    await reIdWithPhotos(pid);
    checkAlive(my, token);
  }
}
/** Give a device profile a new id; its photos are copied to the new id. Returns the new id or null. */
async function reIdWithPhotos(pid) {
  const nid = 'p' + uid();
  const data = readProfileState(pid);
  let map = new Map();
  try { map = await copyProfileFiles(data, nid); } catch { map = new Map(); }
  if (!reIdProfile(pid, nid)) { deleteFiles([...map.values()]).catch(() => {}); return null; }
  if (map.size && !mutateProfileData(nid, (st) => { for (const t of st.tasks) for (const a of t.attachments || []) if (map.has(a.id)) a.id = map.get(a.id); })) {
    deleteFiles([...map.values()]).catch(() => {}); // the copy keeps pointing at the original files
  }
  patchState((x) => { const k = { ...(x.kept || {}) }; delete k[pid]; return { kept: k }; });
  await dropKept(pid);
  return nid;
}

async function loadShadows(s) {
  const m = new Map();
  for (const pid of s.synced || []) m.set(pid, await loadShadow(pid));
  return m;
}

async function pullAll(my, token, since) {
  const all = [];
  let seq = since;
  let spaceEpoch = 0; // the account keyring's current epoch (an older server: always 0)
  let rotateDue = false, oldRows = 0;
  for (let page = 0; page < 10000; page++) {
    const r = await authed('GET', `/api/sync/pull?since=${seq}&limit=1000&epochs=1`);
    if (Number.isSafeInteger(r.epoch) && r.epoch >= 0) spaceEpoch = r.epoch;
    rotateDue = r.rotateDue === true; oldRows = Number.isSafeInteger(r.oldRows) ? r.oldRows : 0;
    // A rename on another device (#142) arrives with the pull.
    if (typeof r.username === 'string' && r.username && r.username !== readState().username && readState().token === token) { patchState({ username: r.username }); changed(); }
    // The display name (#150) set on another device arrives the same way (null = none; an older server sends nothing).
    if (r.displayName !== undefined && !readState().pendingDisplayName && (r.displayName || null) !== (readState().displayName || null) && readState().token === token) { patchState({ displayName: typeof r.displayName === 'string' && r.displayName ? r.displayName : null }); changed(); }
    checkAlive(my, token);
    const recs = Array.isArray(r.records) ? r.records : [];
    all.push(...recs);
    if (recs.length) { progress = { phase: 'down', n: all.length }; changed(); }
    if (!Number.isSafeInteger(r.seq) || r.seq < seq) throw new SyncError(500, 'Bad answer from the server');
    seq = r.seq;
    if (!r.more) break;
  }
  noteAcctEpoch(spaceEpoch);
  return { records: all, seq, epoch: spaceEpoch, rotateDue, oldRows };
}

/** Decrypt what's needed. Returns Map k → { p, v, t, dev } (latest per key), or throws { paused }. */
async function decryptAll(my, token, keys, records, full) {
  const s = readState();
  const fresh = s.fresh || {};
  const shadowCache = new Map();
  const shadowFor = async (pid) => { if (!shadowCache.has(pid)) shadowCache.set(pid, await loadShadow(pid).catch(() => ({}))); return shadowCache.get(pid); };
  const out = new Map();
  let maxSv = 0, skipped = 0, noKeys = 0;
  for (const r of records) {
    if (!r || typeof r.rid !== 'string' || typeof r.blob !== 'string') continue;
    // Written by someone else (an owner, stage 2): `writer` is that account (null / absent: this account's own devices).
    const writer = typeof r.writer === 'string' && r.writer ? r.writer : null;
    if (r.private === true) {
      // An account-private record (acct/*, QA H2): under keys only this account's dataKey makes. Without them yet: passed
      // over (not "skipped": they are derived at the next unlock, which then pulls everything again).
      if (writer || !keys.pEnc || !keys.pMac) continue;
      const rec = await C.decryptRecord(keys.pEnc, r.rid, r.blob);
      if (!rec || typeof rec.k !== 'string' || !rec.k.startsWith('acct/') || rec.t !== r.t || rec.dev !== r.dev || (await C.ridOf(keys.pMac, rec.k)) !== r.rid) {
        console.warn('Sync: skipped a record that could not be read');
        skipped++;
        continue;
      }
      if (rec.k === ACCT_HH_TRUST) {
        // The household public keys this account's devices verified (js/household.js): private, so only this account writes it.
        const v = rec.v === undefined ? null : rec.v;
        if (v !== null && !isObj(v)) { skipped++; continue; }
        if (!out.hhTrust || newer(rec.t, rec.dev, out.hhTrust.t, out.hhTrust.dev)) out.hhTrust = { v, t: rec.t, dev: rec.dev };
        continue;
      }
      if (HH_PREF_OF_KEY[rec.k]) {
        // Household tab choices (stage 4a) and the watch list (stage 4b): an array or null, latest edit wins.
        const v = rec.v === undefined ? null : rec.v;
        if (v !== null && !Array.isArray(v)) { skipped++; continue; }
        const name = HH_PREF_OF_KEY[rec.k];
        out.hhPrefs = out.hhPrefs || {};
        if (!out.hhPrefs[name] || newer(rec.t, rec.dev, out.hhPrefs[name].t, out.hhPrefs[name].dev)) out.hhPrefs[name] = { v, t: rec.t, dev: rec.dev };
        continue;
      }
      if (rec.k === ACCT_COMBINE) {
        // A combine in progress on another device (#151): the Combine sheet waits for it.
        const v = rec.v === undefined ? null : rec.v;
        if (v !== null && !isObj(v)) { skipped++; continue; }
        if (!out.combine || newer(rec.t, rec.dev, out.combine.t, out.combine.dev)) out.combine = { v, t: rec.t, dev: rec.dev };
        continue;
      }
      if (rec.k !== ACCT_REGISTER_KEY) continue; // a later version's account record: not for this app
      const v = rec.v === undefined ? null : rec.v;
      if (v !== null && !validRegisterKey(v)) { console.warn('Sync: skipped a record that failed validation', 'acct'); skipped++; continue; }
      if (v !== null && (!out.acctPriv || newer(rec.t, rec.dev, out.acctPriv.t, out.acctPriv.dev))) out.acctPriv = { v, t: rec.t, dev: rec.dev };
      continue;
    }
    // Each row under its epoch's keys (rows without an epoch: an older server, epoch 0). No keys for it: unreadable here.
    const re = Number.isSafeInteger(r.epoch) && r.epoch > 0 ? r.epoch : 0;
    const ek = await epochKeysOf(keys, re);
    if (!ek) { console.warn('Sync: skipped a record of keys this device doesn’t have yet'); skipped++; noKeys++; continue; }
    // Known key and not newer than what we have: skip without decrypting (our own echoes, mostly).
    const known = re === 0 && ridCache.keysRef === keys ? ridCache.byRid.get(r.rid) : null;
    if (known && !full) {
      const pk = parseKey(known);
      const e = pk && !fresh[pk.pid] ? (await shadowFor(pk.pid))[known] : null;
      if (e && !newer(r.t, r.dev, e[1], e[2])) continue;
    }
    const rec = await C.decryptRecord(ek.encKey, r.rid, r.blob);
    if (!rec || typeof rec.k !== 'string' || rec.t !== r.t || rec.dev !== r.dev || (await ridUnder(keys, ek, rec.k)) !== r.rid) {
      console.warn('Sync: skipped a record that could not be read');
      skipped++;
      continue;
    }
    // Owner-write rules on the receiving side (QA M2): another account's writes count only for the kinds owners may edit
    // (task/, habit/, log/, and fam/ from stage 3). Anything else (meta and its tombstone, acct/*, settings, journal…) is
    // passed over: never applied, never deleted on the server, never "skipped" (it isn't this account's data).
    if (writer && !ownerWritable(rec.k)) {
      console.warn('Sync: ignored a record another account may not write');
      // Remembered so this device can re-assert its own value (reassertPassed, Stage 1 as built #22). acct/* never (no shadow).
      const pp = parseKey(rec.k);
      const cur = pp && out.passed?.get(rec.k);
      if (pp && (!cur || newer(rec.t, rec.dev, cur.t, cur.dev))) (out.passed ||= new Map()).set(rec.k, { t: rec.t, dev: rec.dev });
      continue;
    }
    if (Number.isInteger(rec.sv) && rec.sv > SCHEMA_VERSION) { maxSv = Math.max(maxSv, rec.sv); continue; }
    // Family records (households stage 3: Only items and their ticks) are read by js/household.js from its own pull of this
    // space; here they are neither profile data nor "skipped" (the sv check above still pauses an older app on them).
    if (rec.k.startsWith('fam/')) continue;
    if (rec.k === ACCT_REGISTER_KEY) {
      // The register key as written by apps before 1.37 (under the account keyring, which owners hold: QA H2). Still
      // read (latest edit wins), then moved to the private record and tombstoned here (pushPending). A tombstone is ignored.
      const v = rec.v === undefined ? null : rec.v;
      if (v !== null && !validRegisterKey(v)) { console.warn('Sync: skipped a record that failed validation', 'acct'); skipped++; continue; }
      if (!out.legacy || newer(rec.t, rec.dev, out.legacy.t, out.legacy.dev)) out.legacy = { v, t: rec.t, dev: rec.dev, epoch: re };
      if (v !== null && (!out.acct || newer(rec.t, rec.dev, out.acct.t, out.acct.dev))) out.acct = { v, t: rec.t, dev: rec.dev };
      continue;
    }
    if (rec.k.startsWith('acct/')) continue; // a later version's account record: not for this app
    let p = parseKey(rec.k);
    if (!p) { console.warn('Sync: skipped a record with an unknown key'); skipped++; continue; }
    if (p.kind === 'set' && RETIRED_SETTINGS.has(p.id)) continue; // a removed setting (an older device may still write it): ignored, not "skipped"
    const val = validateValue(p, rec.v === undefined ? null : rec.v, rec.sv);
    if (!val.ok) { console.warn('Sync: skipped a record that failed validation', p.kind); skipped++; continue; }
    let k = rec.k;
    if (p.kind === 'bible') {
      // A plan-tick record from a schema 11–12 app = run 'r0' (#101); this app never writes one (any newer one is ignored).
      if (Number.isInteger(rec.sv) && rec.sv >= 13) continue;
      ({ k, p } = legacyBibleAlias(p));
    }
    const prev = out.get(k);
    if (!prev || newer(rec.t, rec.dev, prev.t, prev.dev)) out.set(k, { p, v: val.v, t: rec.t, dev: rec.dev, sv: rec.sv });
    if (out.size % 500 === 0) checkAlive(my, token);
  }
  if (maxSv) {
    // Written by a newer app version: stop syncing until this app is updated (nothing applied).
    patchState({ paused: { sv: maxSv } });
    const err = new Error('paused'); err.paused = true; throw err;
  }
  out.skipped = skipped;
  out.noKeys = noKeys;
  return out;
}
/**
 * Re-assert passed-over rows (Stage 1 as built #22, after QA M2): for each row another writer put on a key that owners may
 * not write (meta / its tombstone, settings, journal, …), this device marks its OWN shadow entry for that key pending with
 * t = row.t + 1, so its current value (or deletion) is uploaded again and wins (latest edit wins). Only when the row is newer
 * than that entry and the device has a shadow entry for the key; otherwise nothing: no data is invented, nothing deleted, and the
 * other writer's row is neither applied nor removed. `acct/*` rows are never re-asserted (no shadow entry exists; the register
 * key lives in the account-private record). Returns the number of entries marked.
 */
export function reassertPassed(incoming, shadows, res, dev) {
  let n = 0;
  if (!incoming?.passed) return n;
  for (const [k, row] of incoming.passed) {
    const p = parseKey(k);
    const sh = p && shadows.get(p.pid);
    const e = sh && sh[k];
    if (!e || (res.dropped && res.dropped.has(p.pid))) continue;
    // Only when the other writer's row is newer than this device's own entry (its own newer edit already wins on the
    // server, and a full pull must not repeat the push): then t = row.t + 1 (no "now": nothing to repeat next time).
    if (!newer(row.t, row.dev, e[1], e[2])) continue;
    e[1] = row.t + 1; e[2] = dev; e[3] = 1; // a tombstone entry (e[0] === null: deleted here) is re-asserted too
    res.dirty.add(p.pid); n++;
  }
  return n;
}

/**
 * Whether this device may start a household action that wraps or exposes the own keyring (create, accept, grants of the own
 * keyring; Stage 1 as built #22, QA H2). Needs: server 1.9.0, the private keys on this device, a full pull with them completed
 * (`privPulled` = the keys' `check`, set only by a complete full pull decrypted with the private keys), and the register key off the shared keys (`legacyRk` null).
 * Resolves `{ ok: true }` or `{ ok: false, reason }`.
 */
export async function householdReady() {
  // Stage 2 must run this guard and the create / accept / own-keyring grant call under the same withLock (no gap between).
  const s0 = readState();
  const stored = await C.loadKeys().catch(() => null); // fresh from storage: another path may have saved the private keys since the cache was filled
  const ok = await householdApi();
  const s = readState(); // state may have moved during the awaits: everything is checked on this copy
  if (!s.token || !s.accountId || s.token !== s0.token || s.accountId !== s0.accountId) return { ok: false, reason: 'NOT_SIGNED_IN' };
  const keys = stored && stored.accountId === s.accountId ? stored : null;
  if (!keys) return { ok: false, reason: 'NOT_SIGNED_IN' };
  if (s.locked || s.paused) return { ok: false, reason: 'LOCKED_OR_PAUSED' };
  if (!ok) return { ok: false, reason: 'SERVER_TOO_OLD' };
  if (!keys.pEnc || !keys.pMac) return { ok: false, reason: 'NO_PRIVATE_KEYS' };
  if (!keys.check || s.privPulled !== keys.check || s.skipped) return { ok: false, reason: 'NOT_PULLED', ...(s.skipped ? { skipped: true } : {}) };
  if (s.legacyRk) return { ok: false, reason: 'LEGACY_REGISTER_KEY' };
  return { ok: true };
}

/**
 * Compaction of one older-epoch row (Stage 1 as built #5 / #22): the push record for the current epoch's keys. A shared
 * `acct/registerKey` row is NOT re-encrypted: it becomes a tombstone (v null, t = max(now, old t + 1)) under the current
 * epoch with `replaces` = the old rid. Any other key returns null (the caller re-encrypts its decrypted value as usual).
 * `old` = { rid, t, k }. Not wired into a compaction run yet (stage 2 builds it).
 */
export async function compactionRegisterKeyTombstone(keys, ek, old, dev, now = Math.round(serverNow())) {
  if (!old || old.k !== ACCT_REGISTER_KEY || typeof old.rid !== 'string') return null;
  const rid = await ridUnder(keys, ek, ACCT_REGISTER_KEY);
  if (rid === old.rid) return null; // same epoch: an ordinary tombstone push, nothing to replace
  const t = Math.max(now, (Number.isFinite(old.t) ? old.t : 0) + 1);
  const blob = await C.encryptRecord(ek.encKey, rid, { k: ACCT_REGISTER_KEY, v: null, t, dev, sv: SCHEMA_VERSION });
  return { rid, t, dev, blob, replaces: old.rid };
}

/** Record keys another account (an owner) may write into this one (SYNC.md › Households: what an owner's device writes). */
function ownerWritable(k) {
  if (typeof k !== 'string') return false;
  if (k.startsWith('fam/')) return true;
  const p = parseKey(k);
  return !!p && (p.kind === 'task' || p.kind === 'habit' || p.kind === 'log');
}

/**
 * The account's register key: take it when it is newer than this device's (latest edit wins; the
 * key keeps its edit time). `rkp` is the newest private record (t, dev) known to be in the account.
 */
function applyAcct(incoming) {
  // The legacy shared record (before 1.37): remembered until this device has tombstoned it (pushPending).
  if (incoming.legacy) patchState({ legacyRk: incoming.legacy.v !== null ? [incoming.legacy.t, incoming.legacy.dev, incoming.legacy.epoch] : null });
  const priv = incoming.acctPriv, old = incoming.acct;
  const acct = priv && (!old || !newer(old.t, old.dev, priv.t, priv.dev)) ? priv : old || null;
  if (!acct) return;
  const s = readState();
  if (s.invited) return; // an invited account never takes a register key from its records
  // `rkp` = the newest private record known to be in the account (a legacy one never counts: it must move).
  if (priv && (!s.rkp || newer(priv.t, priv.dev, s.rkp[0], s.rkp[1]))) patchState({ rkp: [priv.t, priv.dev] });
  // `rk` = the same for the shared record, used only while the server is older than 1.9.0 (pushPending).
  if (old && (!s.rk || newer(old.t, old.dev, s.rk[0], s.rk[1]))) patchState({ rk: [old.t, old.dev] });
  const mine = registerKeyMeta();
  if (!mine.key && !mine.t) { applyRegisterKey(acct.v, acct.t, acct.dev); return; }
  if (newer(acct.t, acct.dev, mine.t, mine.dev)) applyRegisterKey(acct.v, acct.t, acct.dev);
}

/**
 * The household trust record (private, acct/hh/trust): `hhTrust` = { v, t, dev } in state, latest edit wins. A local edit
 * waiting to be pushed (`hhTrustOut`) that is older than what arrived is dropped (the newer one is taken instead).
 */
function applyHhTrust(incoming) {
  const r = incoming.hhTrust;
  if (!r) return;
  const s = readState();
  const cur = s.hhTrust;
  if (cur && !newer(r.t, r.dev, cur.t, cur.dev)) return;
  const out = s.hhTrustOut && !newer(r.t, r.dev, s.hhTrustOut.t, s.hhTrustOut.dev) ? s.hhTrustOut : null;
  patchState({ hhTrust: { v: r.v, t: r.t, dev: r.dev }, hhTrustOut: out });
}
/** The Household tab choices (private, acct/hh/show and acct/hh/hidden): `hhPrefs[name]` = { v, t, dev }, latest edit wins; an own edit not pushed yet (`hhPrefsOut[name]`) older than what arrived is dropped. */
function applyHhPrefs(incoming) {
  const r = incoming.hhPrefs;
  if (!r) return;
  for (const name of Object.keys(HH_PREFS)) {
    const x = r[name];
    if (!x) continue;
    const s = readState();
    const cur = (s.hhPrefs || {})[name];
    if (cur && !newer(x.t, x.dev, cur.t, cur.dev)) continue;
    const outs = { ...(s.hhPrefsOut || {}) };
    if (outs[name] && newer(x.t, x.dev, outs[name].t, outs[name].dev)) delete outs[name];
    patchState({ hhPrefs: { ...(s.hhPrefs || {}), [name]: { v: x.v, t: x.t, dev: x.dev } }, hhPrefsOut: outs });
  }
}
/** The Household tab choices: { show: [{aid}] | null, hidden: [ref] | null, watches: [watch] | null, follow: [{t,id,on,kinds}] | null, order: [account id] | null } (null = never set). */
export function getHhPrefs() {
  const p = readState().hhPrefs || {};
  const cap = (v, ok) => (Array.isArray(v) ? v.filter(ok).slice(0, 500) : null);
  const person = (x) => !!x && typeof x === 'object' && typeof x.aid === 'string' && x.aid.length > 0 && x.aid.length <= 80;
  const ref = (x) => typeof x === 'string' && x.length > 0 && x.length <= 300;
  const watch = (x) => !!x && typeof x === 'object' && typeof x.id === 'string' && x.id.length > 0 && x.id.length <= 64 && (x.scope === 'item' || x.scope === 'person');
  const fol = (x) => !!x && typeof x === 'object' && x.t === 'f' && typeof x.id === 'string' && x.id.length > 0 && x.id.length <= 40 && typeof x.on === 'boolean';
  const thx = (x) => !!x && typeof x === 'object' && typeof x.k === 'string' && x.k.length > 0 && x.k.length <= 120 && Number.isFinite(x.at);
  const aidStr = (x) => typeof x === 'string' && x.length > 0 && x.length <= 80;
  return { show: cap(p.show?.v, person), hidden: cap(p.hidden?.v, ref), watches: cap(p.watches?.v, watch), follow: cap(p.follow?.v, fol), order: cap(p.order?.v, aidStr), thanked: cap(p.thanked?.v, thx) };
}
/** Edit one choice on this device (name 'show' | 'hidden' | 'watches' | 'follow' | 'thanked'; v an array, or null to clear): pushed as a private record by the next cycle. */
export function setHhPref(name, v) {
  if (!HH_PREFS[name]) return null;
  const s = readState();
  const prevT = Math.max(s.hhPrefs?.[name]?.t || 0, s.hhPrefsOut?.[name]?.t || 0);
  const rec = { v, t: nextT([null, prevT]), dev: deviceId() };
  patchState({ hhPrefs: { ...(s.hhPrefs || {}), [name]: rec }, hhPrefsOut: { ...(s.hhPrefsOut || {}), [name]: rec } });
  scheduleSync();
  return rec;
}
/** Household trust record edit on this device (js/household.js): pushed as a private record by the next cycle. */
export function setHhTrust(v) {
  const s = readState();
  const prevT = Math.max(s.hhTrust?.t || 0, s.hhTrustOut?.t || 0);
  const rec = { v, t: nextT([null, prevT]), dev: deviceId() };
  patchState({ hhTrust: rec, hhTrustOut: rec });
  return rec;
}

// ---------- one profile per account (#151): merge markers ----------
/**
 * The merge markers this device knows after this pull: { merged, live: Map P → { m, t, dev }, ownPending: Set, repair, dropOut,
 * notes, voidLocal }. A live meta newer than a marker makes the profile live again (Undo). In a cycle of markers the newest
 * (t, dev) is void (the first combine wins; an own marker not pushed yet counts as the newest).
 */
function learnMarkers(incoming, s) {
  const merged = { ...(s.merged || {}) };
  const out = s.retiredOut || {};
  const dropOut = [], notes = [], unretire = [];
  let repair = null, voidLocal = false;
  for (const r of incoming.values()) {
    if (r.p.kind !== 'meta') continue;
    const P = r.p.pid, m = r.v && r.v.merged, cur = merged[P];
    if (m) {
      if (!cur || newer(r.t, r.dev, cur.t, cur.dev)) merged[P] = { m, t: r.t, dev: r.dev, name: r.v.name, avatar: r.v.avatar };
      // Another device merged P too (into something else, or our own echo): our marker isn't pushed again.
      if (out[P] && (merged[P].m.id !== out[P].marker.id)) dropOut.push(P);
    } else if (r.v && cur && !out[P] && newer(r.t, r.dev, cur.t, cur.dev)) { delete merged[P]; unretire.push(P); }
  }
  const tOf = (P) => (out[P] && !dropOut.includes(P) && merged[P]?.m.id === out[P].marker.id && !merged[P].t ? [Infinity, ''] : [merged[P].t, String(merged[P].dev)]);
  const voids = new Set();
  for (const P0 of Object.keys(merged)) {
    const path = [], seen = new Set();
    let cur = P0;
    while (merged[cur] && !voids.has(cur) && !seen.has(cur)) { seen.add(cur); path.push(cur); cur = merged[cur].m.into; }
    if (!seen.has(cur) || !merged[cur]) continue;
    const cyc = path.slice(path.indexOf(cur));
    let worst = cyc[0];
    for (const x of cyc) { const a = tOf(x), b = tOf(worst); if (a[0] > b[0] || (a[0] === b[0] && a[1] > b[1])) worst = x; }
    voids.add(worst);
  }
  for (const P of voids) {
    const e = merged[P];
    if (out[P] && !dropOut.includes(P) && !e.t) dropOut.push(P); // ours, never pushed: just not sent
    else (repair ||= {})[P] = { v: { name: e.name, avatar: e.avatar }, t: e.t + 1, dev: e.dev }; // the same repair on every device
    delete merged[P]; unretire.push(P); voidLocal = true;
  }
  if (unretire.length) setRetired(Object.fromEntries(unretire.map((P) => [P, { into: getRetired()[P]?.into || 'x', at: Date.now(), gone: true }])));
  const live = new Map(Object.entries(merged));
  return { merged, live, ownPending: new Set(Object.keys(out).filter((P) => !dropOut.includes(P))), repair, dropOut, notes, voidLocal };
}
/** The profile a merged-away pid ends in (following live markers), or null. */
function markerTarget(live, P) {
  let cur = P;
  const seen = new Set();
  while (live.has(cur)) { if (seen.has(cur)) return null; seen.add(cur); cur = live.get(cur).m.into; }
  return cur === P ? null : cur;
}
const ID_KINDS = new Set(['task', 'habit', 'ex', 'wo', 'log', 'auto', 'btick', 'cat']);
/**
 * Redirect items { P, m, k, v, t, dev, pending } into target T's data and shadow (SYNC.md › Redirect). Id kinds win or lose by
 * their own (t, dev) against T's entry and are marked pending with it; journal / sleep are applied and stamped by the diff.
 * Returns false when T can't be read or written (then nothing changed).
 */
function redirectBatch(T, items, shadows, dev) {
  const tData = readProfileForSync(T);
  const tProf = getProfiles().find((p) => p.id === T);
  if (!tData || !tProf) return false;
  const shT = shadows.get(T) || {};
  shadows.set(T, shT);
  diffProfile(T, tProf, tData, shT, dev); // edits made here first
  let cur = tData;
  const recs = [], stamp = new Map();
  const newerThan = (it, k) => { const e = shT[k]; return !e || newer(it.t, it.dev, e[1], e[2]); };
  for (const it of items) {
    const kind = parseKey(it.k)?.kind;
    if (!kind) continue;
    if (kind === 'journal' || kind === 'sleep') {
      const date = parseKey(it.k).date;
      if (!it.pending && !(newerThan(it, `${T}/journal/${date}`) && newerThan(it, `${T}/sleep/${date}`))) continue;
      const out = CB.redirectRecord(it.P, it.m, it.k, it.v, cur);
      const p = out && parseKey(out.k);
      if (!p) continue;
      const val = validateValue(p, out.v, SCHEMA_VERSION);
      if (val.ok) cur = applyRecords(cur, [{ p, v: val.v }]);
      continue;
    }
    if (!ID_KINDS.has(kind)) continue;
    const out = CB.redirectRecord(it.P, it.m, it.k, it.v, cur);
    const p = out && parseKey(out.k);
    if (!p) continue;
    const e = shT[out.k];
    if (e && !newer(it.t, it.dev, e[1], e[2])) continue; // T's copy is as new or newer: it wins (latest edit wins)
    const prev = stamp.get(out.k);
    if (prev && !newer(it.t, it.dev, prev[0], prev[1])) continue;
    const val = validateValue(p, out.v, SCHEMA_VERSION);
    if (!val.ok) continue;
    recs.push({ p, v: val.v });
    stamp.set(out.k, [it.t, it.dev, !!(e && e[0] !== null)]);
  }
  if (recs.length) cur = applyRecords(cur, recs);
  if (cur === tData) return true;
  if (!applyRemoteProfile(T, cur)) return false;
  CB.noteRemoteApplied(T);
  const flat = flatten(T, tProf, cur);
  for (const [k, [t, d, had]] of stamp) shT[k] = flat.has(k) ? [hashOf(flat.get(k)), t, d, 1] : [null, t, d, had ? 1 : 0];
  diffProfile(T, tProf, cur, shT, dev); // journal / sleep (and the profile category) get fresh times now
  return true;
}
/**
 * A workout in progress in a retired source (device-only key dailyTracker:active:P) moves to T, its exercise id mapped
 * along the merge chain, when T has none; else it stays (under P's key) and a note says so. Returns that note or null.
 */
function moveActiveWorkout(P, T, mk) {
  try {
    const pk = 'dailyTracker:active:' + P, tk = 'dailyTracker:active:' + T;
    const raw = localStorage.getItem(pk);
    if (!raw) return null;
    const a = JSON.parse(raw);
    if (localStorage.getItem(tk) || !a || typeof a.exerciseId !== 'string') return { workout: true, from: mk.live.get(P)?.m?.label || '', name: getProfiles().find((p) => p.id === T)?.name || '' };
    let id = a.exerciseId, cur = P, guard = 0;
    while (cur !== T && guard++ < 20) { const m = mk.live.get(cur)?.m; if (!m) return null; id = CB.mergedId(cur, 'ex', id); cur = m.into; }
    localStorage.setItem(tk, JSON.stringify({ ...a, exerciseId: id }));
    localStorage.removeItem(pk);
  } catch { /* storage full: the workout stays under P's key */ }
  return null;
}
/**
 * After applying a pull: every live marker's source is retired here (SYNC.md › Retiring a source on another device): its
 * records and rows go into the target, then it is removed (photos follow). Rows of profiles retired earlier are redirected too.
 * Synchronous; returns { photos: [[P, T, Map photoId → taskId]] } for the caller to move afterwards.
 */
function retireMerged(res, incoming, shadows, dev, appliedOther) {
  const mk = res.mk;
  const out = { photos: [] };
  if (!mk || !mk.live.size) return out;
  let s = readState();
  const synced = new Set(s.synced || []);
  const local = () => new Set(getProfiles().map((p) => p.id));
  const store = getRetired();
  const patch = {};
  for (const [P, e] of mk.live) if (!store[P] || store[P].into !== e.m.into || store[P].id !== e.m.id) patch[P] = { into: e.m.into, at: e.m.at, id: e.m.id };
  if (Object.keys(patch).length) setRetired(patch);
  const usable = (T) => local().has(T) && synced.has(T) && !(s.fresh || {})[T] && !(s.merge || {})[T] && !(s.waitReadable || {})[T] && !!readProfileForSync(T);
  // Each source's items, grouped by final target.
  const byT = new Map();
  const add = (T, it) => { if (!byT.has(T)) byT.set(T, []); byT.get(T).push(it); };
  const retireNow = [];
  for (const [P, e] of mk.live) {
    const T = markerTarget(mk.live, P);
    if (!T) continue;
    const rows = (res.byPid?.get(P) || []).filter((r) => r.p.kind !== 'meta');
    const isLocal = local().has(P) && synced.has(P);
    if (!isLocal && !rows.length) continue;
    if (!usable(T)) { res.needFull = true; continue; } // wait: the target is downloaded / readable first, never drop P before
    const m = { ...e.m, into: T === e.m.into ? T : e.m.into };
    for (const r of rows) add(T, { P, m: e.m, k: r.k, v: r.v, t: r.t, dev: r.dev, pending: false });
    if (isLocal) {
      const pData = readProfileForSync(P);
      const prof = getProfiles().find((p) => p.id === P);
      const shP = shadows.get(P) || {};
      const flat = pData ? flatten(P, prof, pData) : new Map();
      if (pData) diffProfile(P, prof, pData, shP, dev);
      // P unreadable here: its shadow alone says nothing about what it holds (no tombstones from it); only the incoming
      // rows above are redirected, and its raw data stays in the backups (removeProfileLocal keepBackups).
      for (const k of pData ? new Set([...flat.keys(), ...Object.keys(shP)]) : []) {
        const kind = parseKey(k)?.kind;
        if (!kind || kind === 'meta' || kind === 'set') continue;
        const x = shP[k];
        if (!x) continue;
        add(T, { P, m: e.m, k, v: flat.has(k) ? flat.get(k) : null, t: x[1], dev: x[2], pending: x[3] !== 0 });
      }
      retireNow.push({ P, T, data: pData, m });
    }
  }
  // Chains (P → Q → T): items of P are redirected into Q's ids first, then into T's: mapped once per hop.
  for (const [T, items] of byT) {
    const hop = items.map((it) => {
      if (it.m.into === T) return it;
      let cur = it, guard = 0;
      while (cur && cur.m.into !== T && guard++ < 20) {
        const r = CB.redirectRecord(cur.P, cur.m, cur.k, cur.v, null);
        const nextP = cur.m.into, nm = mk.live.get(nextP)?.m;
        cur = r && nm ? { ...cur, P: nextP, m: nm, k: r.k, v: r.v } : null;
      }
      return cur;
    }).filter(Boolean);
    if (!redirectBatch(T, hop, shadows, dev)) { res.cursorOk = false; continue; }
    res.dirty.add(T);
    appliedOther.v = true;
  }
  // Then the local sources go (their records are in the target now).
  const activeWas = getActiveProfile()?.id;
  for (const { P, T, data } of retireNow) {
    if (!res.dirty.has(T)) continue;
    if (data?.settings?.notifications) mutateProfileData(T, (st) => { st.settings.notifications = true; });
    if (activeWas === P) switchProfile(T);
    const wNote = moveActiveWorkout(P, T, mk);
    const photos = new Map();
    for (const t of data?.tasks || []) for (const a of t.attachments || []) photos.set(a.id, CB.mergedId(P, 'task', t.id));
    const unreadable = !data;
    if (!removeProfileLocal(P, { keepBackups: unreadable })) { res.cursorOk = false; continue; }
    out.photos.push([P, T, photos]);
    synced.delete(P); shadows.delete(P); res.dropped.add(P); res.dirty.delete(P);
    s = patchState((x) => ({ synced: (x.synced || []).filter((id) => id !== P), known: { ...(x.known || {}), [P]: null }, combineNotes: activeWas === P || wNote ? [...(x.combineNotes || []), ...(activeWas === P ? [{ into: T, name: getProfiles().find((p) => p.id === T)?.name || '' }] : []), ...(wNote ? [wNote] : [])].slice(-10) : x.combineNotes }));
  }
  return out;
}

/**
 * The synchronous part of a cycle: diff local edits into the shadows, then apply remote records that
 * are newer. Returns { needFull, cursorOk, dirty: Set pid, dropped: Set pid }.
 */
function applyIncoming(incoming, full, dev, shadows, appliedOther) {
  const s = readState();
  const synced = new Set(s.synced || []);
  const fresh = { ...(s.fresh || {}) };
  const waitReadable = { ...(s.waitReadable || {}) };
  const merge = { ...(s.merge || {}) };
  const kept = { ...(s.kept || {}) };
  const resumed = { ...(s.resumed || {}) };
  const known = full ? {} : { ...(s.known || {}) };
  for (const r of incoming.values()) if (r.p.kind === 'meta') known[r.p.pid] = r.v && !r.v.merged ? r.v.name : null;
  for (const P of Object.keys(s.retiredOut || {})) known[P] = null; // combined here, marker still to be pushed
  const dirty = new Set(), dropped = new Set(), keptGone = new Set();
  let needFull = false, cursorOk = true;
  // #151: merge markers. A merged-away profile is never built, renamed or downloaded (retireMerged moves its records into
  // the target); a pending delete of a merge target or of a merged source is dropped (SYNC.md › One profile per account).
  const mk = learnMarkers(incoming, s);
  const retiring = (pid) => mk.live.has(pid);
  const deletes = { ...(s.deletes || {}) };
  for (const pid of Object.keys(deletes)) {
    const target = [...mk.live.values()].some((x) => x.m.into === pid);
    if (target || retiring(pid)) {
      delete deletes[pid];
      if (target) { needFull = true; mk.notes.push({ kept: pid, name: (s.known || {})[pid] || known[pid] || '' }); }
    }
  }
  const byPid = new Map();
  for (const [k, r] of incoming) {
    const e = { ...r, k };
    if (!byPid.has(r.p.pid)) byPid.set(r.p.pid, []);
    byPid.get(r.p.pid).push(e);
  }
  const localIds = () => new Set(getProfiles().map((p) => p.id));
  const forget = (pid) => { synced.delete(pid); delete fresh[pid]; delete waitReadable[pid]; shadows.delete(pid); dropped.add(pid); dirty.delete(pid); };

  /** Shadow after applying: applied keys take the remote (t, dev); normalization drift is never pushed. */
  const settle = (sh, post, applied) => {
    for (const [k, v] of post) {
      const h = hashOf(v), a = applied.get(k), e = sh[k];
      // A bible record from a pre-schema-12 device was expanded here with this device's plan: send the expanded form once (as sv 12), so every device converges on it.
      if (a && a.p.kind === 'btick' && Number.isInteger(a.sv) && a.sv < 12) sh[k] = [h, nextT([null, a.t]), dev, 1];
      else if (a) sh[k] = [h, a.t, a.dev, 0];
      else if (!e) sh[k] = [h, 0, '', 0];
      else if (e[0] !== h) sh[k] = [h, e[1], e[2], e[3]];
    }
    for (const k of Object.keys(sh)) if (!post.has(k) && (applied.has(k) || sh[k][0] !== null)) delete sh[k];
  };
  const dataOf = (recs) => recs.filter((r) => r.p.kind !== 'meta');

  /** Create (or rebuild) a profile from the account's records. Only on a full pull, so nothing is missing. */
  const build = (pid, recs, meta) => {
    const data = applyRecords(emptyBase(), dataOf(recs));
    const exists = localIds().has(pid);
    const ok = exists ? applyRemoteProfile(pid, data) && (!meta || updateProfileRemote(pid, meta.v)) : addRemoteProfile({ id: pid, name: meta.v.name, avatar: meta.v.avatar, data });
    if (!ok) { cursorOk = false; return false; }
    synced.add(pid); delete fresh[pid];
    if (kept[pid]) { delete kept[pid]; keptGone.add(pid); } // syncs to this account now
    const sh = {};
    const applied = new Map(recs.map((r) => [r.k, r]));
    const prof = getProfiles().find((p) => p.id === pid);
    settle(sh, flatten(pid, prof, data), applied);
    shadows.set(pid, sh); dirty.add(pid);
    appliedOther.v = true;
    return true;
  };

  // 1. Profiles to rebuild from the account (they went missing here, or their data was reset).
  for (const pid of Object.keys(fresh)) {
    if (!synced.has(pid)) { delete fresh[pid]; continue; }
    if (!full) { needFull = true; continue; }
    const recs = byPid.get(pid) || [];
    const meta = recs.find((r) => r.p.kind === 'meta');
    if (retiring(pid)) { delete fresh[pid]; if (!localIds().has(pid)) forget(pid); continue; } // merged away: retireMerged
    if (meta && meta.v === null) {
      const unreadable = localIds().has(pid) && !readProfileForSync(pid);
      if (localIds().has(pid) && !removeProfileLocal(pid, { keepBackups: unreadable })) { cursorOk = false; continue; }
      if (!unreadable) deleteProfileFiles(pid);
      forget(pid); appliedOther.v = true; continue;
    }
    if (!meta && !localIds().has(pid)) { forget(pid); continue; } // not in the account: nothing to download
    if (localIds().has(pid)) { merge[pid] = 1; delete fresh[pid]; dropped.add(pid); shadows.set(pid, {}); continue; } // merged in step 3
    build(pid, recs, meta);
  }

  // 2. Account profiles this device doesn't sync yet: download them.
  for (const [pid, recs] of byPid) {
    if (synced.has(pid) || deletes[pid] || retiring(pid) || mk.ownPending.has(pid)) continue;
    const meta = recs.find((r) => r.p.kind === 'meta');
    if (!meta || meta.v === null || meta.v.merged) continue; // deleted, merged away, or data without a profile: nothing to create
    if (!full) { needFull = true; continue; }
    if (localIds().has(pid)) {
      // A device-only profile with the same id (a copy kept from another account, a kept copy without
      // a preserved shadow, or the same backup imported on two devices) stays here under a new id
      // (normally done before, with its photos copied). Kept copies are never merged account-wins.
      const nid = 'p' + uid();
      if (!reIdProfile(pid, nid)) { cursorOk = false; continue; }
      delete kept[pid]; keptGone.add(pid);
    }
    build(pid, recs, meta);
  }

  // 3. Synced profiles: local edits first, then newer remote records.
  for (const pid of [...synced]) {
    if (fresh[pid] || dirty.has(pid)) continue;
    if (!localIds().has(pid)) continue; // handled next cycle (downloaded again)
    const recs = byPid.get(pid) || [];
    if (retiring(pid)) continue; // merged away: its records go into the target (retireMerged)
    const sh = shadows.get(pid) || {};
    shadows.set(pid, sh);
    const metaRec = recs.find((r) => r.p.kind === 'meta');
    if (metaRec && metaRec.v === null && (!sh[metaRec.k] || newer(metaRec.t, metaRec.dev, sh[metaRec.k][1], sh[metaRec.k][2]))) {
      if (resumed[pid]) {
        // A copy the user chose to keep at sign-out, deleted from the account (on another device) while
        // signed out: it may hold edits made since, so it stays here as a device-only profile (with its
        // photos) and stops syncing. Synced again later, it gets a new id (the account deleted this one).
        forget(pid);
        continue;
      }
      // Deleted in the account (on another device): delete it here too, with its photos. Unreadable
      // data keeps its raw backup (it can't be known what it holds).
      const unreadable = !readProfileForSync(pid);
      if (!removeProfileLocal(pid, { keepBackups: unreadable })) { cursorOk = false; continue; }
      if (!unreadable) deleteProfileFiles(pid);
      forget(pid);
      appliedOther.v = true;
      continue;
    }
    const data = readProfileForSync(pid);
    if (!data) { if (recs.length) waitReadable[pid] = 1; continue; } // unreadable: never diffed, never applied
    const prof = getProfiles().find((p) => p.id === pid);
    if (merge[pid]) {
      // Readable again (see runCycle): apply everything the account has, then upload what's only here.
      if (!full) { needFull = true; continue; }
      const dataRecs = dataOf(recs);
      const next = dataRecs.length ? applyRecords(data, dataRecs) : data;
      if (dataRecs.length && !applyRemoteProfile(pid, next)) { cursorOk = false; continue; }
      const metaR = recs.find((r) => r.p.kind === 'meta' && r.v);
      if (metaR) updateProfileRemote(pid, metaR.v);
      const post = flatten(pid, getProfiles().find((p) => p.id === pid), next);
      for (const r of recs) if (post.has(r.k)) sh[r.k] = [hashOf(post.get(r.k)), r.t, r.dev, 0];
      diffProfile(pid, getProfiles().find((p) => p.id === pid), next, sh, dev);
      delete merge[pid];
      dirty.add(pid);
      if (pid !== getActiveProfile()?.id) appliedOther.v = true;
      continue;
    }
    // Edits made while the pull was in flight are recorded before anything remote is applied.
    const changedHere = diffProfile(pid, prof, data, sh, dev);
    // A recovered profile takes the account's meta even if it isn't newer than the shadow.
    // A record too large to sync (state 2) keeps the local value: a smaller remote edit of it would otherwise replace a combined
    // note that exists only here (#151 QA N2). The remote edit stays on the server.
    const win = recs.filter((r) => { const e = sh[r.k]; return !e || (e[3] !== 2 && newer(r.t, r.dev, e[1], e[2])) || (prof.recovered && r.p.kind === 'meta' && r.v); });
    if (changedHere) dirty.add(pid);
    if (!win.length) continue;
    let next = data;
    const applied = new Map();
    const dataWin = dataOf(win);
    if (dataWin.length) {
      next = applyRecords(data, dataWin);
      if (!applyRemoteProfile(pid, next)) { cursorOk = false; continue; } // storage full: try again later
      dataWin.forEach((r) => applied.set(r.k, r));
      if (dataWin.some((r) => r.dev !== dev)) CB.noteRemoteApplied(pid); // another device changed it: no Undo of a combine into it
      if (pid !== getActiveProfile()?.id) appliedOther.v = true;
    }
    const metaWin = win.find((r) => r.p.kind === 'meta');
    if (metaWin) {
      if (updateProfileRemote(pid, metaWin.v)) applied.set(metaWin.k, metaWin); else cursorOk = false;
    }
    settle(sh, flatten(pid, getProfiles().find((p) => p.id === pid), next), applied);
    dirty.add(pid);
  }

  for (const id of Object.keys(merge)) if (!synced.has(id)) delete merge[id];
  for (const id of Object.keys(kept)) if (!localIds().has(id) || synced.has(id)) { delete kept[id]; keptGone.add(id); }
  // Resumed copies are ordinary synced profiles once a full pull was applied to them.
  for (const id of Object.keys(resumed)) if (!synced.has(id) || (full && cursorOk)) delete resumed[id];
  patchState({ synced: [...synced], fresh, waitReadable, merge, kept, known, resumed, deletes, merged: mk.merged, ...(mk.repair ? { metaRepair: { ...(s.metaRepair || {}), ...mk.repair } } : {}), ...(mk.dropOut.length ? { retiredOut: Object.fromEntries(Object.entries(s.retiredOut || {}).filter(([P]) => !mk.dropOut.includes(P))) } : {}), ...(mk.notes.length ? { combineNotes: [...(s.combineNotes || []), ...mk.notes].slice(-10) } : {}) });
  if (mk.voidLocal) needFull = true;
  return { needFull, cursorOk, dirty, dropped, keptGone, mk, byPid };
}

/** Photos of a merged-away profile's tasks belong to the target now (same ids; `taskId` = the mapped task). */
async function movePhotos(map, T) {
  try { const { assignFiles } = await import('./attachments.js'); for (const [id, taskId] of map) await assignFiles([id], taskId, T); } catch { /* best effort: opening them still works by id */ }
}

/** Upload every pending record (in batches). Shadows are updated as batches are accepted. */
async function pushPending(my, token, keys, dev, shadows, acctEpoch = 0) {
  const s = readState();
  const items = [];
  for (const prof of syncedProfiles(s)) {
    if (!prof.data) continue; // unreadable: its pending edits wait
    const sh = shadows.get(prof.pid) || await loadShadow(prof.pid);
    shadows.set(prof.pid, sh);
    renameLegacyBible(sh);
    const flat = flatten(prof.pid, prof.meta, prof.data);
    for (const [k, e] of Object.entries(sh)) {
      // Refused twice before (pending = 3): tried again once per app start, otherwise set aside.
      if (e[3] === 3 && !triedRefused.has(k)) triedRefused.add(k);
      else if (e[3] !== 1) continue;
      // A recovered profile's placeholder name/avatar never goes over the account's real one.
      if (k === `${prof.pid}/meta` && prof.meta.recovered && typeof (s.known || {})[prof.pid] === 'string') continue;
      const v = e[0] === null ? null : flat.get(k);
      if (e[0] !== null && (v === undefined || hashOf(v) !== e[0])) continue; // edited again: next cycle
      items.push({ pid: prof.pid, k, v, t: e[1], dev: e[2] });
    }
  }
  const refusedDel = s.refusedDeletes || {};
  for (const [pid, t0] of Object.entries(s.deletes || {})) {
    // Refused twice before: still pending (shown in Settings › Account); tried again once per app start.
    if (refusedDel[pid]) { if (triedRefused.has(pid)) continue; triedRefused.add(pid); }
    // The tombstone must be newer than the last meta record this device knew (its shadow is kept
    // until the delete is uploaded): t = max(now, meta t + 1).
    const mt = (await loadShadow(pid).catch(() => ({})))[`${pid}/meta`]?.[1] || 0;
    let t = t0;
    if (t <= mt) {
      t = mt + 1;
      patchState((x) => ((x.deletes || {})[pid] === t0 ? { deletes: { ...x.deletes, [pid]: t } } : {}));
    }
    items.push({ pid, k: `${pid}/meta`, v: null, t, dev, del: true });
  }
  // The register key, when this device's copy is newer than the account's (it keeps its edit time): as an
  // account-private record (QA H2), under keys only this account's dataKey makes. Without them yet: waits (next unlock).
  // Only against a server that stores private records (1.9.0, `householdApi`): an older one would keep a private record
  // as an ordinary row nobody can read, so the shared record (as before 1.37) stays the account's copy and is never
  // tombstoned. Not known right now (an error asking): the register key waits for the next cycle.
  const acctItems = [];
  const rk = registerKeyMeta();
  const hhServer = await householdApiKnown();
  let privAt = s.rkp || null;
  if (hhServer === false && rk.key && !s.invited && (!s.rk || newer(rk.t, rk.dev || dev, s.rk[0], s.rk[1]))) {
    if (!rk.dev) restampRegisterKey(rk.t, dev);
    acctItems.push({ acct: true, k: ACCT_REGISTER_KEY, v: rk.key, t: rk.t, dev: rk.dev || dev });
  }
  if (hhServer && rk.key && !s.invited && keys.pEnc && (!s.rkp || newer(rk.t, rk.dev || dev, s.rkp[0], s.rkp[1]))) {
    if (!rk.dev) restampRegisterKey(rk.t, dev); // a key from before it synced: name this device
    acctItems.push({ acct: true, priv: true, k: ACCT_REGISTER_KEY, v: rk.key, t: rk.t, dev: rk.dev || dev });
    privAt = [rk.t, rk.dev || dev];
  }
  // Migration (QA H2): the shared record an app before 1.37 wrote is tombstoned once the private one holds a key at
  // least as new (in the account already, or in this same push, which the server applies atomically). Only under
  // the epoch it was written in (the same rid). Apps before 1.37 ignore tombstones of it and keep their local key.
  const lg = s.legacyRk;
  if (hhServer && Array.isArray(lg) && lg[2] === acctEpoch && (s.invited || (privAt && !newer(lg[0], lg[1], privAt[0], privAt[1])))) {
    acctItems.push({ acct: true, legacyTomb: true, k: ACCT_REGISTER_KEY, v: null, t: Math.max(Math.round(serverNow()), lg[0] + 1), dev });
  }
  // The household trust record (private; only with the private keys and a 1.9.0 server).
  if (hhServer && keys.pEnc && s.hhTrustOut && typeof s.hhTrustOut.t === 'number') {
    acctItems.push({ acct: true, priv: true, trust: true, k: ACCT_HH_TRUST, v: s.hhTrustOut.v, t: s.hhTrustOut.t, dev: s.hhTrustOut.dev });
  }
  for (const [name, key] of Object.entries(HH_PREFS)) {
    const o = (s.hhPrefsOut || {})[name];
    if (hhServer && keys.pEnc && o && typeof o.t === 'number') acctItems.push({ acct: true, priv: true, pref: name, k: key, v: o.v, t: o.t, dev: o.dev });
  }
  // #151: the combine intent (account-private), then the merge markers: only once no combined profile has anything pending (1)
  // left (its copies go up first), all of this account's markers in one push; and the repairs of void markers.
  if (hhServer && keys.pEnc && s.combineIntentOut && typeof s.combineIntentOut.t === 'number') {
    acctItems.push({ acct: true, priv: true, intent: true, k: ACCT_COMBINE, v: s.combineIntentOut.v, t: s.combineIntentOut.t, dev: s.combineIntentOut.dev });
  }
  const outM = Object.entries(s.retiredOut || {}).filter(([, o]) => o.a === s.accountId);
  let markersWait = false;
  if (outM.length) {
    const targets = new Set(outM.map(([, o]) => o.into));
    markersWait = [...targets].some((T) => Object.values(shadows.get(T) || {}).some((e) => e[3] === 1));
    if (!markersWait) {
      const now = Math.round(serverNow());
      for (const [P, o] of outM) acctItems.push({ pid: P, marker: true, k: `${P}/meta`, v: { name: o.name, avatar: o.avatar, merged: o.marker }, t: Math.max(now, (o.mt || 0) + 1), dev });
    }
  }
  for (const [P, r] of Object.entries(s.metaRepair || {})) acctItems.push({ pid: P, repair: true, k: `${P}/meta`, v: r.v, t: r.t, dev: r.dev });
  items.unshift(...acctItems); // first: one push (atomic on the server)
  if (!items.length) { noteCantSync(shadows); return; }
  // Writes always use the keyring's current epoch (encrypted now, at push time: the outbox is plaintext bookkeeping, so a
  // 409 EPOCH / ROTATE_PENDING leaves every record pending for the next cycle; SYNC.md › Households › Epochs).
  const ek = await epochKeysOf(keys, acctEpoch);
  // A read-only epoch (an own-keyring key from a former owner, household.js) is never written under.
  if (!ek || ek.ro) throw new SyncError(409, 'Waiting for this account’s new keys', 'NO_EPOCH_KEYS');
  progress = { phase: 'up', n: 0, of: items.length }; changed();
  let batch = [], bytes = 0, done = 0;
  const encode = async (it) => {
    if (it.priv) {
      const rid = await C.ridOf(keys.pMac, it.k);
      const blob = await C.encryptRecord(keys.pEnc, rid, { k: it.k, v: it.v, t: it.t, dev: it.dev, sv: SCHEMA_VERSION });
      return { rid, t: it.t, dev: it.dev, blob, private: true };
    }
    const rid = await ridUnder(keys, ek, it.k);
    const blob = await C.encryptRecord(ek.encKey, rid, { k: it.k, v: it.v, t: it.t, dev: it.dev, sv: SCHEMA_VERSION });
    return { rid, t: it.t, dev: it.dev, blob };
  };
  /**
   * The server refused records[i] (e.g. a time too far ahead): give it a new time once, else set it
   * aside – a record as "can't sync" (pending = 3, like too large: kept here, counted, shown), a profile
   * delete stays pending (refusedDeletes) and is shown, never silently dropped.
   */
  const fixRefused = async (i, retried) => {
    const b = batch[i];
    /** Remove batch[i], and with a private register-key record also the legacy tombstone that relies on it (QA re-check 2). */
    const removeIt = () => {
      const keep = [], r = new Set();
      batch.forEach((x, j) => {
        if (j === i || (b.priv && x.legacyTomb)) return;
        if (j !== i && retried.has(j)) r.add(keep.length);
        keep.push(x);
      });
      batch = keep; retried.clear(); for (const j of r) retried.add(j);
    };
    const sh = b.acct ? null : shadows.get(b.pid);
    if (retried.has(i)) {
      console.warn('Sync: the server refused a record; it stays on this device', b.k.split('/')[1]);
      if (b.acct) { /* tried again when it changes or the app starts */ }
      else if (b.del) patchState((x) => ({ refusedDeletes: { ...(x.refusedDeletes || {}), [b.pid]: 1 } }));
      else if (sh?.[b.k] && sh[b.k][1] === b.t) { sh[b.k][3] = 3; await saveShadow(b.pid, sh); }
      removeIt();
      return;
    }
    retried.add(i);
    const t = Math.round(serverNow());
    if (b.legacyTomb || b.trust || b.pref || b.intent || b.marker || b.repair) { batch.splice(i, 1); retried.delete(i); return; } // tried again next cycle
    if (b.acct) {
      const m = registerKeyMeta();
      if (m.key !== b.v || m.t !== b.t) { removeIt(); return; } // changed meanwhile
      restampRegisterKey(t, dev);
    } else if (b.del) patchState((x) => ((x.deletes || {})[b.pid] === b.t ? { deletes: { ...x.deletes, [b.pid]: t } } : {}));
    else if (sh?.[b.k] && sh[b.k][1] === b.t && sh[b.k][2] === b.dev) { sh[b.k] = [sh[b.k][0], t, dev, sh[b.k][3]]; await saveShadow(b.pid, sh); }
    else { batch.splice(i, 1); retried.delete(i); return; } // changed meanwhile: next cycle
    const it = { ...b, t, dev };
    batch[i] = { ...it, rec: await encode(it) };
  };
  const flush = async () => {
    if (!batch.length) return;
    const retried = new Set();
    let res;
    for (;;) {
      if (!batch.length) return;
      try { res = await authed('POST', '/api/sync/push', { epoch: acctEpoch, records: batch.map((b) => b.rec) }); break; } catch (e) {
        const m = e?.status === 400 && /records\[(\d+)\]/.exec(e.message || '');
        const i = m ? Number(m[1]) : -1;
        if (!(i >= 0 && i < batch.length)) throw e;
        checkAlive(my, token);
        await fixRefused(i, retried);
        checkAlive(my, token);
      }
    }
    checkAlive(my, token);
    void res;
    const touched = new Set();
    const st = readState();
    const dels = { ...(st.deletes || {}) };
    const refusedD = { ...(st.refusedDeletes || {}) };
    for (const b of batch) {
      // A legacy tombstone accepted or stale: done either way (a newer legacy write comes back with the next pull).
      if (b.legacyTomb) { patchState((x) => (Array.isArray(x.legacyRk) && x.legacyRk[0] < b.t ? { legacyRk: null } : {})); continue; }
      if (b.trust) { patchState((x) => (x.hhTrustOut && x.hhTrustOut.t === b.t && x.hhTrustOut.dev === b.dev ? { hhTrustOut: null } : {})); continue; }
      if (b.pref) { patchState((x) => { const o = { ...(x.hhPrefsOut || {}) }; if (o[b.pref] && o[b.pref].t === b.t && o[b.pref].dev === b.dev) delete o[b.pref]; return { hhPrefsOut: o }; }); continue; }
      if (b.intent) { patchState((x) => (x.combineIntentOut && x.combineIntentOut.t === b.t ? { combineIntentOut: null } : {})); continue; }
      if (b.repair) { patchState((x) => { const r = { ...(x.metaRepair || {}) }; if (r[b.pid]?.t === b.t) delete r[b.pid]; return { metaRepair: r }; }); continue; }
      if (b.marker) { markerAccepted(b); continue; }
      if (b.acct) { const m = registerKeyMeta(); if (m.key === b.v && m.t === b.t) patchState(b.priv ? { rkp: [b.t, b.dev] } : { rk: [b.t, b.dev] }); continue; }
      if (b.del) { delete refusedD[b.pid]; if (dels[b.pid] === b.t) { delete dels[b.pid]; if (!(st.synced || []).includes(b.pid)) await dropShadow(b.pid); } continue; }
      const sh = shadows.get(b.pid);
      const e = sh?.[b.k];
      // Accepted or stale (the server kept a newer copy, which the next pull brings): no longer pending.
      if (e && e[1] === b.t && e[2] === b.dev) { if (e[0] === null) delete sh[b.k]; else e[3] = 0; touched.add(b.pid); }
    }
    for (const pid of touched) await saveShadow(pid, shadows.get(pid));
    checkAlive(my, token);
    patchState({ deletes: dels, refusedDeletes: refusedD });
    done += batch.length;
    progress = { phase: 'up', n: done, of: items.length }; changed();
    batch = []; bytes = 0;
  };
  for (const it of items) {
    const rec = await encode(it);
    const { blob } = rec;
    if (blob.length > BLOB_MAX) {
      console.warn('Sync: a record is too large to upload and stays on this device', it.k.split('/')[1]);
      const e = shadows.get(it.pid)?.[it.k];
      if (e) { e[3] = 2; await saveShadow(it.pid, shadows.get(it.pid)); }
      continue;
    }
    const n = blob.length + 120;
    if (batch.length >= PUSH_MAX || (batch.length && bytes + n > PUSH_BYTES)) await flush();
    batch.push({ ...it, rec });
    bytes += n;
  }
  await flush();
  noteCantSync(shadows);
  if (markersWait) scheduleSync(500); // the combined profile's copies are up: the markers go next
}
/** A merge marker was accepted (or the server kept a newer meta): no longer to push; the combine is done once all are. */
function markerAccepted(b) {
  let doneId = null;
  patchState((x) => {
    const o = { ...(x.retiredOut || {}) };
    const mine = o[b.pid];
    if (!mine) return {};
    delete o[b.pid];
    const merged = { ...(x.merged || {}) };
    if (!merged[b.pid] || merged[b.pid].m.id === mine.marker.id) merged[b.pid] = { m: mine.marker, t: b.t, dev: b.dev, name: mine.name, avatar: mine.avatar };
    const left = Object.values(o).some((v) => v.marker.id === mine.marker.id);
    if (!left) doneId = mine.marker.id;
    const intent = !left && x.combineIntent?.v?.id === mine.marker.id ? { v: { ...x.combineIntent.v, state: 'done' }, t: nextT([null, x.combineIntent.t]), dev: deviceId() } : null;
    return { retiredOut: o, merged, ...(intent ? { combineIntent: intent, combineIntentOut: intent } : {}) };
  });
  if (doneId) CB.markDone(doneId);
}

/** Count what can't be uploaded (too large, refused twice) for Settings › Account. */
function noteCantSync(shadows) {
  const s = readState();
  const out = { tooLarge: 0, refused: 0, deletes: Object.keys(s.refusedDeletes || {}).filter((pid) => (s.deletes || {})[pid]).length };
  for (const pid of s.synced || []) {
    for (const e of Object.values(shadows.get(pid) || {})) { if (e[3] === 2) out.tooLarge++; else if (e[3] === 3) out.refused++; }
  }
  const prev = s.cantSync || {};
  if (prev.tooLarge !== out.tooLarge || prev.refused !== out.refused || prev.deletes !== out.deletes) { patchState({ cantSync: out }); changed(); }
}
/** Plain words for what can't be uploaded (null when everything can). */
export function cantSyncNote() {
  const c = { ...(readState().cantSync || {}) };
  const parts = [];
  c.tooLarge = c.tooLarge || 0; c.refused = c.refused || 0;
  if (c.tooLarge) parts.push(`${c.tooLarge.toLocaleString()} item${c.tooLarge === 1 ? ' is' : 's are'} too large to sync`);
  if (c.refused) parts.push(`${c.refused.toLocaleString()} item${c.refused === 1 ? ' was' : 's were'} refused by the server`);
  if (c.deletes) parts.push(`${c.deletes === 1 ? 'a deletion was' : `${c.deletes} profile deletions were`} refused by the server`);
  const photos = F.photoNote();
  if (!parts.length) return photos;
  const tail = [];
  if (c.tooLarge) tail.push(`Too-large items stay on this device only (editing one tries again).`);
  if (c.refused || c.deletes) tail.push(`What the server refused is kept here and tried again when the app starts.`);
  return `Couldn’t sync: ${parts.join(', ')}. ${tail.join(' ')}${photos ? ' ' + photos : ''}`;
}
// ---------- state changes from the UI ----------
/**
 * Start syncing these device profiles. Only after the account was downloaded completely (so it is
 * known which profiles it has). A profile whose id the account already has is merged (the account's
 * records win, records only here are uploaded); one whose id the account deleted gets a new id first.
 * Anything else starts from an empty shadow: everything is uploaded. Returns false when refused.
 */
export async function syncProfiles(ids) {
  let s = readState();
  if (!s.accountId || !canSyncProfiles()) return false;
  const add = [], merged = [];
  for (const id0 of ids) {
    let id = id0;
    if (!getProfiles().some((p) => p.id === id) || (readState().synced || []).includes(id)) continue;
    const known = s.known || {};
    if (Object.prototype.hasOwnProperty.call(known, id)) {
      if (known[id] === null) { id = await reIdWithPhotos(id); if (!id) continue; } // deleted in the account: a new profile
      else { merged.push(id); continue; }
    }
    add.push(id);
  }
  add.forEach(ensureStored);
  for (const id of [...add, ...merged]) { await dropShadow(id); await dropKept(id); } // start from an empty shadow
  const now = [...add, ...merged];
  s = patchState((x) => ({
    // It syncs to this account now: a marker (and shadow) kept from another account no longer applies.
    kept: Object.fromEntries(Object.entries(x.kept || {}).filter(([id]) => !now.includes(id))),
    synced: [...new Set([...(x.synced || []), ...add, ...merged])],
    ...(merged.length ? { full: true, merge: { ...(x.merge || {}), ...Object.fromEntries(merged.map((id) => [id, 1])) } } : {}),
  }));
  changed();
  scheduleSync(0);
  return true;
}

/**
 * These device profiles' data was replaced or cleared wholesale (an import, "Reset data" or "Start
 * fresh" while signed out, or the profile was deleted): a copy kept from an account no longer matches
 * its preserved shadow, so it is never resumed (on signing in again it stays here under a new id beside
 * the account's copy – nothing in the account is reverted or tombstoned).
 */
export async function forgetKept(ids) {
  const s = readState();
  const hit = ids.filter((id) => (s.kept || {})[id]);
  if (!hit.length) return;
  patchState((x) => ({ kept: Object.fromEntries(Object.entries(x.kept || {}).filter(([id]) => !hit.includes(id))) }));
  for (const id of hit) await dropKept(id);
}

/** The user deleted a synced profile: delete it from the account (and so every device). */
export function profileDeleted(pid) {
  const s = readState();
  if (!(s.synced || []).includes(pid)) return;
  // The shadow stays until the tombstone is uploaded (its meta time makes the tombstone newer).
  patchState((x) => ({ synced: (x.synced || []).filter((id) => id !== pid), deletes: { ...(x.deletes || {}), [pid]: Math.round(serverNow()) }, fresh: Object.fromEntries(Object.entries(x.fresh || {}).filter(([k]) => k !== pid)), merge: Object.fromEntries(Object.entries(x.merge || {}).filter(([k]) => k !== pid)) }));
  changed();
  scheduleSync(0);
}

/**
 * A synced profile's unreadable data was reset on this device ("Start fresh"): merge the account's
 * copy into it (account wins, new edits made here are uploaded) instead of uploading the empty data.
 */
export function profileReset(pid) {
  if (!isSynced(pid)) return false;
  patchState((x) => ({ merge: { ...(x.merge || {}), [pid]: 1 }, full: true, waitReadable: Object.fromEntries(Object.entries(x.waitReadable || {}).filter(([k]) => k !== pid)) }));
  dropShadow(pid);
  scheduleSync(0);
  return true;
}

// ---------- status ----------
export function syncProgress() { return progress; }

/** { kind, text } for Settings › Account (null when signed out). */
export function syncStatus() {
  const s = readState();
  if (!s.accountId) return null;
  if (s.paused) return { kind: 'update', text: 'Update the app to keep syncing. Another device uses a newer version.' };
  if (s.expired || !s.token) return { kind: 'expired', text: 'You were signed out of your account. Sign in again to keep syncing – everything is still on this device.' };
  if (s.locked) return { kind: 'locked', text: 'Enter your password or recovery key to finish signing in on this device.' };
  if (s.syncPause) return { kind: 'paused', text: s.syncPause === 'PASSWORD_REQUIRED' ? 'Uploading is paused until you choose a password. Everything stays on this device.' : 'Uploading is paused until you finish the security update. Everything stays on this device.' };
  if (progress?.phase === 'down') return { kind: 'busy', text: `Downloading… ${progress.n.toLocaleString()} item${progress.n === 1 ? '' : 's'}` };
  if (progress?.phase === 'up') return { kind: 'busy', text: `Uploading… ${progress.n.toLocaleString()} of ${progress.of.toLocaleString()}` };
  if (navigator.onLine === false || s.offline) return { kind: 'offline', text: 'Offline – changes will sync' };
  if (s.error) return { kind: 'error', text: `Couldn’t sync: ${s.error}. Retrying automatically.` };
  if (!s.lastOk) return { kind: 'busy', text: 'Syncing…' };
  return { kind: 'ok', text: syncedAgo(s.lastOk) };
}
/** Only when sync is NOT working (#159): { kind, text } for error / offline / paused / signed out / locked / update-the-app, else null. */
export function syncTrouble() {
  const st = syncStatus();
  if (st && !['ok', 'busy'].includes(st.kind)) return st;
  if (!st) return null;
  const s = readState();
  // A stall without an error (QA L1): online but nothing reached the server for a day.
  if (st.kind === 'ok' && s.lastOk && Date.now() - s.lastOk > 24 * 3600000) return { kind: 'error', text: `Hasn’t synced since ${syncedAgo(s.lastOk).replace(/^Synced /, '')}. Retrying automatically.` };
  const c = s.cantSync || {};
  if (c.tooLarge || c.refused || c.deletes) return { kind: 'cant', text: 'Some changes can’t sync. See Settings › Account.' };
  return null;
}
function syncedAgo(at) {
  const d = Date.now() - at;
  if (d < 90000) return 'Synced just now';
  if (d < 3600000) return `Synced ${Math.round(d / 60000)} min ago`;
  const dt = new Date(at);
  const today = new Date().toDateString() === dt.toDateString();
  const time = dt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return today ? `Synced at ${time}` : `Synced ${dt.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
}

// ---------- signing in / out ----------
let flowKey = null, flowTimer = null; // dataKey bytes, only for the minutes right after signing in
function holdKey(dk) {
  flowKey = dk;
  clearTimeout(flowTimer);
  flowTimer = setTimeout(() => { flowKey?.fill(0); flowKey = null; if (signinCtx) signinCtx.password = null; }, 15 * 60000);
}
export const hasFlowKey = () => !!flowKey;

// ---------- the account server's generation (SYNC.md › Password for all) ----------
// accountApi 2 (server 1.8.0): random per-wrap salts, the salt lookup, the Security update, approve from another
// device, rename, optional recovery key. An older server (a friend's own server not updated): legacy mode, L(name)
// salts everywhere, none of the new things offered.
let apiGen = null; // { url, v }
async function serverGen() {
  const url = readState().serverUrl || serverUrl();
  if (apiGen && apiGen.url === url) return apiGen.v;
  const r = await api('GET', '/api/health', undefined, { url });
  apiGen = { url, v: r && r.accountApi === 2 ? 2 : 1, hh: !!r && r.householdApi === 1, dn: !!r && r.displayNameApi === 1, hw: !!r && r.householdWatchApi === 1, hr: !!r && r.householdRemindApi === 1, ht: !!r && r.householdThanksApi === 1 };
  return apiGen.v;
}
/** The account server has households (server 1.9.0, `householdApi: 1`); offline or an older server: false. */
export async function householdApi() { try { await serverGen(); return !!apiGen?.hh; } catch { return false; } }
/** The account server has display names (server 1.10.0, `displayNameApi: 1`); offline or an older server: false. */
export async function displayNameApi() { try { await serverGen(); return !!apiGen?.dn; } catch { return false; } }
/** The account server has Watch and Nudge (server 1.11.0, `householdWatchApi: 1`); offline or an older server: false. */
export async function householdWatchApi() { try { await serverGen(); return !!apiGen?.hw; } catch { return false; } }
/** The account server schedules household reminders (server 2.0.0, `householdRemindApi: 1`) / has the thanks route (`householdThanksApi: 1`); offline or older: false. */
export async function householdRemindApi() { try { await serverGen(); return !!apiGen?.hr; } catch { return false; } }
export async function householdThanksApi() { try { await serverGen(); return !!apiGen?.ht; } catch { return false; } }
/** As householdApi, but null when it can't be known right now (offline, a server error). */
async function householdApiKnown() { try { await serverGen(); return !!apiGen?.hh; } catch { return null; } }

// ---------- the account key pair (SYNC.md › Households › Migration of existing accounts) ----------
// After any unlock (the dataKey on hand: sign-in, unlock, sign-up, or this device's approve wrap) a device makes sure the
// account has its ECDH key pair: made here and sent once (409 KEY_EXISTS: another device was first, use that one), then
// the private key is unwrapped, checked against the server's pub and kept NON-extractable in keys › current › priv.
// Nothing visible; failures are retried at the next page load. kdf 1 accounts get theirs after the Security update.
const kpTried = new Set(); // accountIds this page already tried
let kpBusy = null;
export function ensureKeyPair(dk = null) {
  // A run already busy (a sync cycle starts one without a dataKey): a caller's dataKey runs after it, never dropped (QA F1).
  if (dk && kpBusy) return kpBusy.then(() => ensureKeyPair(dk));
  if (!kpBusy) kpBusy = keyPairOnce(dk).catch((e) => { console.warn('Household key:', e?.message || e); }).finally(() => { kpBusy = null; });
  return kpBusy;
}
/**
 * The account-private record keys (QA H2) for keys stored before 1.37, once the dataKey is on hand; then a full pull.
 * `dk`: a dataKey the caller just unlocked (households: the password typed at the prompt), checked against the keys here.
 */
let pkBusy = null;
export function ensurePrivateKeys(dk = null) {
  if (dk && pkBusy) return pkBusy.then(() => ensurePrivateKeys(dk));
  if (!pkBusy) pkBusy = privateKeysOnce(dk).catch((e) => { console.warn('Private keys:', e?.message || e); }).finally(() => { pkBusy = null; });
  return pkBusy;
}
async function privateKeysOnce(given = null) {
  const s = readState();
  const keys = await getKeys();
  if (!s.token || !keys || keys.pEnc || keys.accountId !== s.accountId) return;
  if (!(await householdApi())) return; // private records need server 1.9.0
  const dk = given && (await checkMatches(given, keys)) ? given : await keyOnHand().catch(() => null);
  if (!dk) return; // waits for the next unlock
  const pk = await C.privateKeys(dk);
  const k2 = await getKeys();
  if (!k2 || k2.pEnc || k2.accountId !== keys.accountId || k2.check !== keys.check || readState().accountId !== keys.accountId) return;
  k2.pEnc = pk.encKey; k2.pMac = pk.macKey;
  await C.saveKeys(k2);
  patchState({ full: true, privPulled: null });
  scheduleSync(0);
}
/** Devices with keys from before 1.43: the own keyring's epoch-0 notify / watch keys, once the dataKey is on hand (nothing to pull). */
let nkBusy = null;
export function ensureNotifyKeys(dk = null) {
  if (!nkBusy) nkBusy = notifyKeysOnce(dk).catch((e) => { console.warn('Notify keys:', e?.message || e); }).finally(() => { nkBusy = null; });
  return nkBusy;
}
async function notifyKeysOnce(given = null) {
  const s = readState();
  const keys = await getKeys();
  if (!s.token || !keys || keys.notifyKey || keys.accountId !== s.accountId) return;
  const dk = given && (await checkMatches(given, keys)) ? given : await keyOnHand().catch(() => null);
  if (!dk) return; // waits for the next unlock
  const nk = await C.epochKeys(await C.epochSecret0(dk));
  const k2 = await getKeys();
  if (!k2 || k2.notifyKey || k2.accountId !== keys.accountId || k2.check !== keys.check || readState().accountId !== keys.accountId) return;
  k2.notifyKey = nk.notifyKey; k2.watchKey = nk.watchKey;
  await C.saveKeys(k2);
  changed();
}
async function keyPairOnce(given = null) {
  const s = readState();
  const keys = await getKeys();
  if (!s.token || !keys || keys.priv || (!given && kpTried.has(keys.accountId)) || keys.accountId !== s.accountId) return;
  if (!(await householdApi())) return;
  const dk = given && (await checkMatches(given, keys)) ? given : await keyOnHand().catch(() => null);
  if (!dk) return; // waits for the next unlock
  const aid = keys.accountId, token = s.token;
  kpTried.add(aid);
  // Offline, a server error or a rate limit: tried again at the next sync (anything else: at the next page load).
  try { await keyPairFor(aid, token, dk, keys); } catch (e) { if (e instanceof SyncError && (e.status === 0 || e.status >= 500 || e.status === 429)) kpTried.delete(aid); throw e; }
}
async function keyPairFor(aid, token, dk, keys) {
  const still = () => readState().token === token && readState().accountId === aid;
  let me = null;
  try { me = await authed('GET', '/api/household/keys/me'); } catch (e) { if (e.status !== 404) throw e; }
  if (!still()) return;
  if (!me) {
    const kp = await C.newAccountKeyPair(dk, aid);
    try {
      await authed('POST', '/api/household/keys', { pub: kp.pub, wrappedPriv: kp.wrappedPriv, keyAuth: await C.keyAuth(dk) });
      me = { pub: kp.pub, wrappedPriv: kp.wrappedPriv };
    } catch (e) {
      if (e.code === 'SECURITY_UPDATE_FIRST') return; // after the Security update (tried again at the next page load)
      if (e.code !== 'KEY_EXISTS') throw e;
      me = await authed('GET', '/api/household/keys/me');
    }
  }
  if (!still() || typeof me?.pub !== 'string' || typeof me?.wrappedPriv !== 'string') return;
  let priv = null;
  try { priv = await C.unwrapAccountPriv(dk, aid, me.wrappedPriv, me.pub); } catch (e) { if (e?.code !== 'KEY_MISMATCH') throw e; }
  if (!priv) {
    // Never used: a key the server answers that this account's dataKey didn't make, or whose pub isn't its own.
    patchState({ hhKeyError: true });
    console.warn('Your household key doesn’t match');
    changed();
    return;
  }
  const k2 = await getKeys();
  if (!still() || !k2 || k2.accountId !== aid || k2.check !== keys.check) return;
  k2.priv = priv; k2.pub = me.pub;
  await C.saveKeys(k2);
  if (readState().hhKeyError) patchState({ hhKeyError: false });
}
/** The account server knows the 1.8.0 sign-in (a cached answer; false until it was asked once). */
export const serverV2 = () => !!apiGen && apiGen.url === (readState().serverUrl || serverUrl()) && apiGen.v === 2;
/** Ask the server once which sign-in it speaks (offline: false). */
export async function checkServer() { try { return (await serverGen()) === 2; } catch { return false; } }

/** Password salt of a username: the lookup on a 1.8.0 server, else L(name). */
async function lookupSalt(uname) {
  if ((await serverGen()) !== 2) return { salt: await C.legacySalt(uname), recSalt: null, legacy: true };
  const r = await api('POST', '/api/account/salt', { username: uname });
  C.saltBytes(r.salt);
  return { salt: r.salt, recSalt: typeof r.recSalt === 'string' ? r.recSalt : null, legacy: false };
}

// ---------- unlock setup (SYNC.md › Face ID first; only setups already pending are honoured) ----------
// An account made with Google and no passphrase by 1.25–1.32 has only the recovery wrap until a passkey with PRF, a
// passphrase or (since 1.33) a password is attached. Until then this device keeps the dataKey wrapped with a
// NON-extractable local key (keys record › setup), dropped once the account has another wrap, or after 7 days.
const SETUP_TTL = 7 * 24 * 3600 * 1000;
async function setupWrapOf(dk, at = Date.now()) { return { ...(await C.localWrap(dk)), at }; }
const PENDING_KEY = 'pendingSetup';
const loadPending = () => C.idb('keys', 'readonly', (st) => st.get(PENDING_KEY)).catch(() => null);
const clearPending = () => C.idb('keys', 'readwrite', (st) => st.delete(PENDING_KEY)).catch(() => {});
async function holdSetupKey(dk, at = Date.now()) {
  patchState({ setupPending: true });
  const keys = await getKeys();
  if (keys) { keys.setup = await setupWrapOf(dk, at); await C.saveKeys(keys).catch(() => {}); }
  changed();
}
/** The dataKey from the local setup wrap (checked against this device's key), or null. */
async function setupKey() {
  if (!readState().setupPending) return null;
  const keys = await getKeys();
  if (!keys?.setup) return null;
  if (!keys.setup.at) { keys.setup.at = Date.now(); await C.saveKeys(keys).catch(() => {}); }
  if (Date.now() - keys.setup.at > SETUP_TTL) { delete keys.setup; await C.saveKeys(keys).catch(() => {}); return null; }
  const dk = await C.unwrap(keys.setup.kek, keys.setup.wrap).catch(() => null);
  return dk && (await checkMatches(dk, keys)) ? dk : null;
}
async function finishSetup() {
  const keys = await getKeys();
  if (keys?.setup) { delete keys.setup; await C.saveKeys(keys).catch(() => {}); }
  await clearPending();
  if (readState().setupPending) { patchState({ setupPending: false }); changed(); }
}
/** Signed in to an account whose only unlock besides the recovery key isn't set up yet (made by 1.25–1.32). */
export const unlockSetupPending = () => isSignedIn() && !!readState().setupPending;
async function checkMatches(dk, keys) {
  const { macKey } = await C.dataKeys(dk);
  return (await C.keyCheck(macKey)) === keys.check;
}

// ---------- approve wrap (SYNC.md › Approve from another device: what O needs locally) ----------
// keys › current › approve = { kek, wrap }: the dataKey under a non-extractable key made on this device, stored
// whenever the dataKey is in memory on a signed-in device; removed with the keys. The per-device switch
// (per account in localStorage `dailyTracker:approveOff`, a device setting like devicePasskeys: it survives sign-out
// and switching accounts) turns it off and deletes the wrap.
const APPROVE_OFF = 'dailyTracker:approveOff';
function approveOffFor(accountId) {
  if (!accountId) return false;
  try { return JSON.parse(localStorage.getItem(APPROVE_OFF) || '{}')[accountId] === true; } catch { return false; }
}
function setApproveOff(accountId, off) {
  if (!accountId) return;
  try {
    const m = JSON.parse(localStorage.getItem(APPROVE_OFF) || '{}');
    if (off) m[accountId] = true; else delete m[accountId];
    localStorage.setItem(APPROVE_OFF, JSON.stringify(m));
  } catch { /* ignore */ }
}
{ const st = readState(); if (st.approveOff && st.accountId) { setApproveOff(st.accountId, true); patchState({ approveOff: undefined }); } } // 1.34 betas kept it in sync state
export const approveOn = () => !approveOffFor(readState().accountId);
/** This device can approve new devices right now (it holds the approve wrap and the switch is on). */
export async function canApprove() { return isSignedIn() && approveOn() && !readState().locked && !!(await getKeys())?.approve; }
async function approveKey() {
  const keys = await getKeys();
  if (!keys?.approve) return null;
  const dk = await C.unwrap(keys.approve.kek, keys.approve.wrap).catch(() => null);
  return dk && (await checkMatches(dk, keys)) ? dk : null;
}
/** The dataKey this device holds right now (just signed in, the approve wrap, an unfinished setup), checked; or null. */
async function keyOnHand() {
  const keys = await getKeys();
  if (flowKey && keys && (await checkMatches(flowKey, keys))) return flowKey;
  return (await approveKey()) || (await setupKey());
}
export async function hasLocalKey() { return !!(await keyOnHand()); }
/** Is this session young enough that keyAuth alone proves it's the owner (server: < 15 min; a minute's margin)? */
export const freshSession = () => Date.now() - (readState().sessionAt || 0) < 14 * 60000;
/**
 * The proof for a passkey change on a switched account (QA change 3): the password's authKey, or keyAuth while the
 * session is fresh. Throws NEED_PROOF (before any passkey prompt) when neither is possible.
 */
async function passkeyProof(dk, authKey) {
  if (authKey) return { authKey };
  if ((await getKeys())?.kdf !== 2) return {};
  if (dk && freshSession()) return keyAuthBody(dk);
  throw new SyncError(403, 'Enter your password to change passkeys.', 'NEED_PROOF');
}
/** The per-device switch "This device can approve new devices". Turning it on needs the dataKey (unlockWith when not on hand). */
export async function setApprove(on, unlockWith = {}) {
  const keys = await getKeys();
  if (!keys) throw new Error('This device can’t unlock your data yet.');
  if (!on) { delete keys.approve; await C.saveKeys(keys); setApproveOff(keys.accountId, true); changed(); return; }
  const dk = await verifiedDataKey(unlockWith);
  setApproveOff(keys.accountId, false);
  keys.approve = await C.localWrap(dk);
  await C.saveKeys(keys);
  changed();
}

// How this session was unlocked: 'prf' when a passkey's PRF output unlocked it (no need to offer a passkey again).
let unlockedBy = null;
export const unlockedWithPasskey = () => unlockedBy === 'prf';

let paP = null;
/** A platform authenticator (Face ID, Touch ID, Windows Hello, the phone's fingerprint or face) is available. */
export function platformAuthenticator() {
  if (!passkeysSupported()) return Promise.resolve(false);
  if (!paP) {
    const ask = Promise.resolve().then(() => PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable?.()).then(Boolean).catch(() => false);
    paP = Promise.race([ask, new Promise((r) => setTimeout(() => r(false), 2000))]);
  }
  return paP;
}

// Passkeys registered or used on this device, per account (the passkey offer's rule, SYNC.md › Client flows).
const DEVICE_PK = 'dailyTracker:devicePasskeys';
export function devicePasskeys(accountId = readState().accountId) { try { const m = JSON.parse(localStorage.getItem(DEVICE_PK) || '{}'); return Array.isArray(m[accountId]) ? m[accountId] : []; } catch { return []; } }
function rememberDevicePasskey(accountId, id) {
  if (!accountId || !id) return;
  try { const m = JSON.parse(localStorage.getItem(DEVICE_PK) || '{}'); m[accountId] = [...new Set([...(Array.isArray(m[accountId]) ? m[accountId] : []), id])].slice(-20); localStorage.setItem(DEVICE_PK, JSON.stringify(m)); } catch { /* ignore */ }
}

/**
 * Store the account's keys on this device. A different dataKey for the same account (the empty-account restart on
 * another device, SYNC.md › Key change for the same account): the keys are replaced, the photo state of the account
 * dropped (fids depend on macKey), a full pull follows and everything already uploaded is marked pending again, so
 * edits made here while offline upload under the new key.
 */
async function storeKeys(accountId, dataKey, { wrappedPw = null, wrappedGp = null, pwSalt = null, kdf = null } = {}) {
  const { encKey, macKey } = await C.dataKeys(dataKey);
  const check = await C.keyCheck(macKey);
  const prev = await C.loadKeys();
  const changedKey = !!(prev && prev.accountId === accountId && prev.check && prev.check !== check);
  const rec = { accountId, encKey, macKey, check, ...(wrappedPw ? { wrappedPw } : {}), ...(wrappedGp ? { wrappedGp } : {}), ...(pwSalt ? { pwSalt } : {}), ...(kdf ? { kdf } : {}) };
  const st = readState();
  if (st.setupPending && st.accountId === accountId) rec.setup = await setupWrapOf(dataKey, keysMem?.setup?.at || Date.now());
  if (!approveOffFor(accountId)) rec.approve = await C.localWrap(dataKey);
  // The account key pair (households) stays with the same keys; it is only made / fetched by ensureKeyPair.
  if (prev && prev.accountId === accountId && !changedKey && prev.priv) { rec.priv = prev.priv; rec.pub = prev.pub; }
  // The account-private record keys (acct/*, QA H2). First time on this device for the same keys: private rows pulled
  // before were passed over, so everything is pulled once more.
  const pk = await C.privateKeys(dataKey);
  rec.pEnc = pk.encKey; rec.pMac = pk.macKey;
  // The own keyring's epoch-0 notify and watch keys (stage 4b: Watch tags and notification text), made from the same dataKey.
  const nk = await C.epochKeys(await C.epochSecret0(dataKey));
  rec.notifyKey = nk.notifyKey; rec.watchKey = nk.watchKey;
  if (prev && prev.accountId === accountId && !changedKey && !prev.pEnc) patchState({ full: true, privPulled: null });
  else if (!prev || prev.accountId !== accountId || changedKey || !prev.pEnc) patchState({ full: true, privPulled: null });
  if (changedKey) await keyChangeReset(accountId);
  await C.saveKeys(rec);
  keysMem = rec;
  holdKey(dataKey);
}
async function keyChangeReset(accountId) {
  await F.stopFiles();
  await C.idb('shadow', 'readwrite', (s) => s.delete('files:' + accountId)).catch(() => {});
  const s = readState();
  for (const pid of s.synced || []) {
    const sh = await loadShadow(pid).catch(() => ({}));
    for (const e of Object.values(sh)) if (Array.isArray(e)) e[3] = 1;
    await saveShadow(pid, sh);
  }
  for (const [pid, a] of Object.entries(s.kept || {})) {
    if (a !== accountId) continue;
    const rec = await loadKept(pid);
    if (!rec || !isObj(rec.shadow)) continue;
    for (const e of Object.values(rec.shadow)) if (Array.isArray(e)) e[3] = 1;
    await saveKept(pid, rec).catch(() => {});
  }
  ridCache = { keysRef: null, byK: new Map(), byRid: new Map() };
  patchState({ cursor: 0, full: true, privPulled: null, rk: null, rkp: null, legacyRk: null, skipped: false });
  F.resumeFiles();
}
/** Keep the signed-in account's pwSalt / kdf (from a sign-in answer or GET /api/account) with its keys. */
async function noteSalt(pwSalt, kdf, { verified = false } = {}) {
  const keys = await getKeys();
  if (!keys || (!pwSalt && !kdf)) return;
  // Unswitched keys only become "switched" once they are known to be the account's (a restart elsewhere replaces the
  // dataKey: stamping old keys kdf 2 would make them look valid for good).
  if (kdf === 2 && keys.kdf !== 2 && !verified) return;
  if ((pwSalt && keys.pwSalt !== pwSalt) || (kdf && keys.kdf !== kdf)) {
    if (pwSalt) keys.pwSalt = pwSalt;
    if (kdf) keys.kdf = kdf;
    await C.saveKeys(keys).catch(() => {});
  }
}
/** This device's keys can be used for a sign-in answer `r` of the same account (no restart may have replaced them). */
function keysStillValid(have, r) {
  if (!have || have.accountId !== r.accountId) return false;
  if (r.kdf === undefined) return true;                // an older server: keys never change
  if (r.kdf === 1) return have.kdf !== 2;              // still unswitched: the dataKey can't have changed
  return have.kdf === 2 && have.pwSalt === r.pwSalt;  // switched: same password wrap as when these keys were stored
}
/**
 * keysStillValid, or (a switched account whose password salt changed: a password change elsewhere keeps the dataKey,
 * a restart doesn't) the account's own records decrypt with the keys here. An empty account can't tell: unlock again.
 */
/** Do the account's first records decrypt with these keys? false for an empty account or any error (can't tell). */
async function recordsOpenWith(keys, token) {
  if (!keys?.encKey || !token) return false;
  try {
    const p = await api('GET', '/api/sync/pull?since=0&limit=20&epochs=1', undefined, { token });
    // Epoch-0 rows only: they are what the dataKey's own keys open (later epochs come from grants).
    const recs = (Array.isArray(p.records) ? p.records : []).filter((x) => x && x.blob && !(x.epoch > 0) && !x.private);
    if (!recs.length) return false;
    for (const rec of recs) if ((await C.decryptRecord(keys.encKey, rec.rid, rec.blob)) === null) return false;
    return true;
  } catch { return false; }
}
async function keysStillUsable(have, r) {
  if (keysStillValid(have, r)) return true;
  if (!have || have.accountId !== r.accountId || r.kdf !== 2 || have.kdf !== 2) return false;
  if (!(await recordsOpenWith(have, r.token))) return false;
  have.pwSalt = r.pwSalt;
  if (r.wrappedPw) have.wrappedPw = r.wrappedPw;
  await C.saveKeys(have).catch(() => {});
  return true;
}

/** Before signing in to an account: leave the previous one's sync state behind (data stays). */
async function resetForAccount(accountId) {
  const s = readState();
  if (s.accountId && s.accountId !== accountId) {
    // The previous account's profiles stay here as copies kept from it (with their shadows), exactly
    // like "Keep copies": signing in to it again later carries on where it stopped.
    await F.stopFiles();
    const pres = await preserveForAccount(s);
    await clearShadows();
    await C.clearKeys().catch(() => {});
    await HH.wipeLocal().catch(() => {}); // other people's data never stays when switching accounts
    keysMem = null;
    const local = new Set(getProfiles().map((p) => p.id));
    const kept = { ...Object.fromEntries(Object.entries(s.kept || {}).filter(([id]) => local.has(id))), ...pres.kept };
    writeState({ dev: s.dev || deviceId(), kept, keptDeletes: { ...(s.keptDeletes || {}), ...pres.keptDeletes } });
  }
}

function startSession(r, username, { created = false, via = null } = {}) {
  const prev = readState();
  const same = prev.accountId === r.accountId;
  patchState({
    accountId: r.accountId, username: r.username || username, displayName: typeof r.displayName === 'string' && r.displayName ? r.displayName : null, token: r.token, sessionId: r.sessionId,
    serverUrl: serverUrl(), expired: false, locked: false, error: null, signingOut: false, paused: null, syncPause: null,
    via, // how this session started: 'google', 'passkey', 'link', 'password', 'recovery', 'create'
    sessionAt: Date.now(), // a session < 15 min old counts as a proof for confirm-type changes (with keyAuth)
    lockWith: null, lockGp: null, lockPrf: null, lockPwSalt: null, lockKdf: null, // what can unlock a locked sign-in (see unlock)
    invited: !!r.invited, // made with an invite code: never uploads nor applies the owner's register key
    ...(same ? {} : { synced: [], cursor: 0, full: true, privPulled: null, fresh: {}, merge: {}, deletes: {}, waitReadable: {}, lastOk: null, pulled: created, known: {}, refusedDeletes: {}, cantSync: null, resumed: {}, rk: null, rkp: null, legacyRk: null, skipped: false, behind: false, hh: null, spaces: null, hhTrust: null, hhTrustOut: null, hhPrefs: null, hhPrefsOut: null, pendingDisplayName: null, keepProfileName: null, displayNameRefusal: null, hhView: null, hhUnverified: null, hhWaiting: null, hhNotices: null, hhGone: null, hhCompact: null }),
  });
  unlockedBy = null;
  epoch++;
  F.resumeFiles();
  changed();
}

/** True when the signed-in account was made with an invite code (it never gets the owner's register key). */
export const isInvitedAccount = () => !!readState().invited;

// ---------- what a sign-in leaves for the Security update (SYNC.md › The one-time switch) ----------
// In memory only: { accountId, via, kdf, hasData, hasPassword, passphrase, password (typed, kdf 1), wrappedPw,
// prf: { id, out } (this sign-in's PRF output), link: { linkId, linkSecret }, recAuth (a kdf 2 recovery unlock) }.
let signinCtx = null;
function setCtx(accountId, r, extra = {}) {
  signinCtx = { accountId, kdf: r.kdf ?? null, hasData: r.hasData !== false, hasPassword: r.hasPassword !== false, passphrase: !!r.passphrase, wrappedPw: r.wrappedPw || null, ...extra };
}
/** After a sign-in: what comes before the first download. { update: { restart, hasPassword } } on an unswitched account. */
function updateAfterSignIn() {
  const c = signinCtx;
  if (!c || c.kdf !== 1 || c.accountId !== readState().accountId) return null;
  return { restart: !c.hasData, hasPassword: c.hasPassword };
}
/** The sign-in context, for the Security update screen (null when it isn't this account's). */
export function signinInfo() {
  const c = signinCtx;
  if (!c || c.accountId !== readState().accountId) return null;
  return { via: c.via, kdf: c.kdf, hasData: c.hasData, hasPassword: c.hasPassword, typedPassword: !!c.password, prf: !!c.prf, link: !!c.link, recovered: !!c.recAuth };
}
// While a Security update / restart is being decided right after signing in, sync waits (memory only).
let holdForUpdate = false;
export function holdSync(on) { holdForUpdate = !!on; if (!on) scheduleSync(0); }
async function afterLogin() {
  const u = updateAfterSignIn();
  if (u) { holdForUpdate = true; return { ok: false, pulled: false, update: u }; }
  return firstSync();
}

/** A new recovery key: { text } (shown once; nothing is sent until it is used). */
export function makeRecoveryKey() { const b = C.randomBytes(32); const text = C.formatRecovery(b); b.fill(0); return text; }
async function recoveryWrap(text, dk) {
  const bytes = C.parseRecovery(text);
  if (!bytes) throw new Error('That doesn’t look like a recovery key (52 letters and digits).');
  const recSalt = C.newSalt();
  const { recAuth, recKek } = await C.fromRecoverySalt(recSalt, bytes);
  const wrappedRec = await C.wrap(recKek, dk);
  const back = await C.unwrap(recKek, wrappedRec);
  if (!back || back.some((x, i) => x !== dk[i])) throw new Error('Couldn’t make the recovery key – try again.');
  bytes.fill(0);
  return { recAuth, wrappedRec, recSalt };
}
async function passwordWrap(password, dk) {
  const pwSalt = C.newSalt();
  const { authKey, kek } = await C.fromPasswordSalt(pwSalt, password);
  const wrappedPw = await C.wrap(kek, dk);
  const back = await C.unwrap(kek, wrappedPw);
  if (!back || back.some((x, i) => x !== dk[i])) throw new Error('Couldn’t wrap your key – try again.');
  return { pwSalt, newAuthKey: authKey, newWrappedPw: wrappedPw };
}
const createHeaders = (registerKey, inviteCode, hhHeader = null) => (hhHeader ? { 'X-Household-Invite': hhHeader } : inviteCode ? { 'X-Invite-Code': String(inviteCode).trim() } : { 'X-Register-Key': String(registerKey || '').trim() });
function createError(e, inviteCode, hh = false) {
  if (e.status === 403 && e.code === 'INVITE_SIGNUP_NOT_ALLOWED') return 'This household can only add people who already have an account. Sign in with your account, then open the link again.';
  if (e.status === 403 && hh) return 'This invite link isn’t valid any more (it may have been used, revoked or expired). Ask for a new one.';
  if (e.status === 403) return inviteCode ? 'That invite code isn’t valid any more (it may have been used, revoked or expired). Ask for a new one.' : 'The register key doesn’t match the server’s.';
  if (e.status === 409 && e.code === 'UPDATE_APP') return 'The server needs a newer app version. Reload the app.';
  if (e.status === 409) return /Google/.test(e.message) ? 'This Google account already has an account here. Sign in with Google instead.' : 'That username is taken.';
  if (/Account limit/.test(e.message)) return 'The server has its maximum number of accounts.';
  return googleError(e);
}

/**
 * Create an account. On a 1.8.0 server: random salts, no recovery key yet (it's offered after the passkey step,
 * addRecoveryKey); returns { recovery: null }. On an older server: as before, the recovery key is made and returned.
 */
export async function createAccount({ username, password, registerKey, inviteCode = '', householdInvite = null }) {
  // A household invite link (SYNC.md › Households › Invites): `householdInvite` = the link's fragment; the account is made
  // with X-Household-Invite instead of a register key or invite code. Joining itself follows (household.js acceptInvite).
  const hhHeader = householdInvite ? await HH.signupHeader(householdInvite) : null;
  if (hhHeader) { registerKey = ''; inviteCode = ''; }
  const uname = C.normUsername(username);
  if (!uname) throw new Error('Username: 3–40 letters, digits, dots, dashes or underscores.');
  if (String(password).length < 10) throw new Error('The password needs at least 10 characters.');
  let v2;
  try { v2 = (await serverGen()) === 2; } catch (e) { throw new Error(plainError(e)); }
  const dataKey = C.randomBytes(32);
  let body, recText = null, pw;
  if (v2) {
    pw = await passwordWrap(password, dataKey);
    body = { username: uname, authKey: pw.newAuthKey, wrappedPw: pw.newWrappedPw, pwSalt: pw.pwSalt, keyAuth: await C.keyAuth(dataKey), deviceName: deviceName() };
  } else {
    const rec = C.randomBytes(32);
    const { authKey, kek } = await C.fromPassword(uname, password);
    const { recAuth, recKek } = await C.fromRecovery(uname, rec);
    pw = { newWrappedPw: await C.wrap(kek, dataKey), pwSalt: await C.legacySalt(uname) };
    body = { username: uname, authKey, wrappedPw: pw.newWrappedPw, wrappedRec: await C.wrap(recKek, dataKey), recAuth, deviceName: deviceName() };
    recText = C.formatRecovery(rec);
    rec.fill(0);
  }
  let r;
  try { r = await api('POST', '/api/account/create', body, { headers: createHeaders(registerKey, inviteCode, hhHeader) }); } catch (e) { throw new Error(createError(e, inviteCode, !!hhHeader)); }
  await resetForAccount(r.accountId);
  await storeKeys(r.accountId, dataKey, { wrappedPw: pw.newWrappedPw, pwSalt: pw.pwSalt, kdf: v2 ? 2 : 1 });
  startSession(r, uname, { created: true, via: 'create' });
  signinCtx = null;
  // The register key just typed is this device's (and so the account's) reminders key, unless one is set.
  // An account made with an invite code never gets one: the owner's key is not shared.
  if (!inviteCode && !hhHeader && !registerKeyMeta().key) setRegisterKey(registerKey);
  return { recovery: recText };
}

/** Sign in with username + password. Resolves like firstSync, or { update } for an unswitched account. */
export async function signIn({ username, password }) {
  const uname = C.normUsername(username);
  if (!uname) throw new Error('Wrong username or password');
  let lk;
  try { lk = await lookupSalt(uname); } catch (e) { throw new Error(plainError(e)); }
  const { authKey, kek } = await C.fromPasswordSalt(lk.salt, password);
  let r;
  try { r = await api('POST', '/api/account/login', { username: uname, authKey, deviceName: deviceName() }); } catch (e) {
    throw new SyncError(e.status, e.status === 401 ? 'Wrong username or password' : plainError(e), e.status === 401 ? 'WRONG_LOGIN' : null);
  }
  const dk = await C.unwrap(kek, r.wrappedPw);
  if (!dk) throw new Error('Couldn’t unlock your data with that password.');
  await resetForAccount(r.accountId);
  await storeKeys(r.accountId, dk, { wrappedPw: r.wrappedPw, pwSalt: r.pwSalt || lk.salt, kdf: r.kdf || 1 });
  startSession(r, uname, { via: 'password' });
  setCtx(r.accountId, r, { via: 'password', password: r.kdf === 1 ? String(password) : null });
  return afterLogin();
}

/**
 * The recovery key against the account: recover/start with the legacy recAuth (L(typed name)) and, on a 1.8.0
 * server, recAuth2 (from the looked-up recSalt). Returns { dk, kdf, proofs } or throws.
 */
async function recoveryStart(uname, text) {
  const recBytes = C.parseRecovery(text);
  if (!recBytes) throw new Error('That doesn’t look like a recovery key (52 letters and digits).');
  let lk;
  try { lk = await lookupSalt(uname); } catch (e) { throw new Error(plainError(e)); }
  const leg = await C.fromRecovery(uname, recBytes);
  const proofs = { recAuth: leg.recAuth };
  if (lk.recSalt) proofs.recAuth2 = (await C.fromRecoverySalt(lk.recSalt, recBytes)).recAuth;
  let start;
  try { start = await api('POST', '/api/account/recover/start', { username: uname, ...proofs }); } catch (e) {
    throw new Error(e.status === 401 ? 'Wrong username or recovery key' : plainError(e));
  }
  const salt = typeof start.recSalt === 'string' ? start.recSalt : await C.legacySalt(uname);
  const { recKek } = await C.fromRecoverySalt(salt, recBytes);
  const dk = await C.unwrap(recKek, start.wrappedRec);
  if (!dk) throw new Error('Couldn’t unlock your data with that recovery key.');
  return { dk, kdf: start.kdf ?? null, proofs, recBytes };
}

/** Recovery key + new password (signs every other device out; on an unswitched account it is its Security update). */
export async function recoverAccount({ username, recovery, newPassword }) {
  const uname = C.normUsername(username);
  if (!uname) throw new Error('Wrong username or recovery key');
  if (String(newPassword).length < 10) throw new Error('The new password needs at least 10 characters.');
  const { dk, kdf, proofs, recBytes } = await recoveryStart(uname, recovery);
  let body, pwSalt, newWrappedPw;
  if (kdf === null) {
    const { authKey, kek } = await C.fromPassword(uname, newPassword);
    newWrappedPw = await C.wrap(kek, dk);
    pwSalt = await C.legacySalt(uname);
    body = { username: uname, ...proofs, newAuthKey: authKey, newWrappedPw, deviceName: deviceName() };
  } else {
    const pw = await passwordWrap(newPassword, dk);
    ({ pwSalt, newWrappedPw } = pw);
    body = { username: uname, ...proofs, newAuthKey: pw.newAuthKey, newWrappedPw, pwSalt, deviceName: deviceName() };
    // Switching a kdf 1 account needs the data-key verifier (QA change 1); harmless on kdf 2.
    if (kdf === 1) body.keyAuth = await C.keyAuth(dk);
    // An unswitched account: the reset is its Security update; the recovery key just used is kept (re-wrapped).
    if (kdf === 1) body.recovery = { mode: 'rewrap', ...(await recoveryWrap(C.formatRecovery(recBytes), dk)) };
  }
  recBytes.fill(0);
  let r;
  try { r = await api('POST', '/api/account/recover/finish', body); } catch (e) {
    if (e.status === 409 && e.code === 'ALREADY_SWITCHED') throw new Error('Your account was just updated on another device. Try again.');
    throw new Error(e.status === 401 ? 'Wrong username or recovery key' : plainError(e));
  }
  await resetForAccount(r.accountId);
  await storeKeys(r.accountId, dk, { wrappedPw: newWrappedPw, pwSalt: r.pwSalt || pwSalt, kdf: r.kdf || (kdf === null ? 1 : 2) });
  startSession(r, uname, { via: 'recovery' });
  signinCtx = null;
  const out = await firstSync();
  return { ...out, googleRemoved: !!r.googleRemoved }; // recovery also removes Google sign-in (a stolen session may have linked its own)
}

/**
 * After signing in: download everything. Resolves { ok, pulled, error } – error is a plain reason when
 * the download didn't finish (this device's profiles can't be added to the account until it has).
 */
async function firstSync() {
  holdForUpdate = false;
  const ok = await syncNow();
  const s = readState();
  return { ok, pulled: !!s.pulled, error: ok && s.pulled ? null : lastError || s.error || (s.paused ? 'another device uses a newer app version' : s.syncPause ? 'sync is paused until the security update is done' : 'the download didn’t finish') };
}
/** Try the download again (Retry after a failed sign-in sync; also after the Security update). */
export const retryFirstSync = () => firstSync();

// ---------- passkeys ----------
export const passkeysSupported = () => !!(window.PublicKeyCredential && navigator.credentials?.create && navigator.credentials?.get);

/** JSON for the server: base64url fields only, and never the PRF output (it must stay on the device). */
function credJSON(cred) {
  const r = cred.response;
  const out = { id: cred.id, rawId: C.b64u(cred.rawId), type: cred.type, response: { clientDataJSON: C.b64u(r.clientDataJSON) } };
  if (r.attestationObject) out.response.attestationObject = C.b64u(r.attestationObject);
  if (r.authenticatorData) out.response.authenticatorData = C.b64u(r.authenticatorData);
  if (r.signature) out.response.signature = C.b64u(r.signature);
  if (r.userHandle && r.userHandle.byteLength) out.response.userHandle = C.b64u(r.userHandle);
  if (typeof r.getTransports === 'function') { try { out.response.transports = r.getTransports(); } catch { /* ignore */ } }
  return out;
}
const prfOut = (cred) => { try { const p = cred.getClientExtensionResults?.()?.prf; return p?.results?.first ? new Uint8Array(p.results.first) : null; } catch { return null; } };
const prfEnabled = (cred) => { try { return !!cred.getClientExtensionResults?.()?.prf?.enabled; } catch { return false; } };
/** The PRF salt for a new wrap on the signed-in account: random on kdf 2, none (legacy L(name)) on kdf 1. */
async function prfWrapFor(prf, dk) {
  const keys = await getKeys();
  if (keys?.kdf === 2) { const prfSalt = C.newSalt(); return { wrappedPrf: await C.wrap(await C.fromPrfSalt(prfSalt, prf), dk), prfSalt }; }
  return { wrappedPrf: await C.wrap(await C.fromPrf(readState().username, prf), dk) };
}
const prfKekOf = async (salt, uname, prf) => (salt ? C.fromPrfSalt(salt, prf) : C.fromPrf(uname, prf));

let pendingUnlock = null; // { accountId, username, wrappedPw, pwSalt, … } after a passkey or Google sign-in that couldn't unlock

/** Sign in with a passkey. Resolves { ok } / { update } or { needsUnlock: true, username } (no PRF: ask for the password once). */
export async function passkeySignIn() {
  if (!passkeysSupported()) throw new Error('This browser doesn’t support passkeys.');
  let o;
  try { o = await api('POST', '/api/passkey/login/options', {}); } catch (e) { throw new Error(plainError(e)); }
  let cred;
  try {
    cred = await navigator.credentials.get({ publicKey: {
      challenge: C.unb64u(o.options.challenge), rpId: o.options.rpId, allowCredentials: [], userVerification: 'required', timeout: o.options.timeout,
      extensions: { prf: { eval: { first: C.PRF_INPUT } } },
    } });
  } catch (e) { throw new Error(e?.name === 'NotAllowedError' ? 'Passkey sign-in was cancelled.' : 'Couldn’t use a passkey here.'); }
  if (!cred) throw new Error('Passkey sign-in was cancelled.');
  let r;
  try { r = await api('POST', '/api/passkey/login', { challengeId: o.challengeId, credential: credJSON(cred), deviceName: deviceName() }); } catch (e) {
    throw new Error(e.status === 401 ? 'That passkey isn’t linked to an account on this server.' : plainError(e));
  }
  const uname = r.username;
  await resetForAccount(r.accountId);
  rememberDevicePasskey(r.accountId, cred.id);
  const have = await C.loadKeys();
  const prf = prfOut(cred);
  let dk = null;
  if (prf && r.wrappedPrf) dk = await C.unwrap(await prfKekOf(r.prfSalt, uname, prf), r.wrappedPrf);
  const ctx = { via: 'passkey', prf: prf ? { id: cred.id, out: prf } : null };
  if (dk) {
    await storeKeys(r.accountId, dk, { wrappedPw: r.wrappedPw, pwSalt: r.pwSalt, kdf: r.kdf || 1 });
    startSession(r, uname, { via: 'passkey' }); unlockedBy = 'prf';
    setCtx(r.accountId, r, { ...ctx, prfUnlocked: true });
    return afterLogin();
  }
  // Already unlocked on this device (same account, keys still the account's): nothing more to ask.
  if (await keysStillUsable(have, r)) {
    keysMem = have; startSession(r, uname, { via: 'passkey' }); await noteSalt(r.pwSalt, r.kdf);
    setCtx(r.accountId, r, ctx);
    return afterLogin();
  }
  pendingUnlock = { accountId: r.accountId, username: uname, wrappedPw: r.wrappedPw, pwSalt: r.pwSalt || null, kdf: r.kdf ?? null, wrappedGp: r.wrappedGp || null, credId: cred.id, prf, r };
  startSession(r, uname, { via: 'passkey' });
  patchState({ locked: true, lockWith: lockWithOf(r), lockGp: r.wrappedGp || null, lockPwSalt: r.pwSalt || null, lockKdf: r.kdf || null });
  changed();
  return { needsUnlock: true, username: uname };
}

/** What can unlock this sign-in: { pw, gp, prf } (an account made with Google may have no password yet). */
const lockWithOf = (r) => ({ pw: r.hasPassword !== false, gp: !!r.wrappedGp, prf: !!(r.prfKeys && r.prfKeys.length) });

/** Finish a passkey or Google sign-in with the password, the old Google passphrase, or the recovery key. */
/** The account's kdf for keys stored at unlock: from this sign-in, the lock (kept across a reload), or the server. */
async function knownKdf(mine, s, fromRecovery = null) {
  const k = mine?.kdf || fromRecovery || s.lockKdf;
  if (k) return k;
  try { const r = await authed('GET', '/api/account'); if (r?.kdf) return r.kdf; } catch { /* offline: below */ }
  return 1; // an older server (no kdf): unswitched
}
export async function unlock({ password = null, passphrase = null, recovery = null }) {
  const s = readState();
  const uname = s.username;
  const mine = pendingUnlock?.accountId === s.accountId ? pendingUnlock : null;
  let dk = null, wrappedPw = mine ? mine.wrappedPw : null, recAuth = null, stKdf = null;
  const pwSalt = mine?.pwSalt || s.lockPwSalt || null;
  const wrappedGp = mine?.wrappedGp || s.lockGp || null;
  if (passphrase !== null) {
    if (!wrappedGp) throw new Error('Sign in with Google again to use your passphrase.');
    dk = await C.unwrap(await C.fromPassphrase(uname, passphrase), wrappedGp);
    if (!dk) throw new Error('Wrong passphrase');
  } else if (password !== null) {
    if (!wrappedPw) return relogin(password); // e.g. after a reload: fetch it with a short sign-in
    const { kek } = pwSalt ? await C.fromPasswordSalt(pwSalt, password) : await C.fromPassword(uname, password);
    dk = await C.unwrap(kek, wrappedPw);
    if (!dk) throw new Error('Wrong password');
  } else {
    const st = await recoveryStart(uname, recovery).catch((e) => { throw new Error(/username or recovery/.test(e.message) ? 'Wrong recovery key' : e.message); });
    dk = st.dk; stKdf = st.kdf || null;
    st.recBytes.fill(0);
    if (st.kdf === 2) recAuth = st.proofs.recAuth2;
  }
  const r = mine?.r || {};
  const kdf = await knownKdf(mine, s, stKdf);
  await storeKeys(s.accountId, dk, { wrappedPw, wrappedGp, pwSalt: pwSalt || (kdf === 2 ? null : await C.legacySalt(uname)), kdf });
  // This passkey can unlock by itself next time ("Set up passkey unlock on this device"; the first wrap needs no proof).
  const pu = pendingUnlock;
  pendingUnlock = null;
  if (pu?.prf && pu.credId && pu.kdf !== 1) { try { await authed('POST', '/api/passkey/prf', { id: pu.credId, ...(await prfWrapFor(pu.prf, dk)), ...(await keyAuthBody(dk)) }); } catch { /* optional */ } }
  patchState({ locked: false, lockWith: null, lockGp: null, lockPrf: null, lockPwSalt: null, lockKdf: null });
  setCtx(s.accountId, { ...r, wrappedPw }, { via: s.via, password: password !== null && kdf === 1 ? String(password) : null, prf: pu?.prf ? { id: pu.credId, out: pu.prf } : null, recAuth });
  changed();
  const out = await afterLogin();
  return { ...out, recovered: recovery !== null, passphraseUsed: passphrase !== null };
}

/**
 * Unlock a Google sign-in on a new device with a passkey: a WebAuthn get with PRF, limited to the account's PRF
 * passkeys (allowCredentials), and the matching passkey's wrap is opened locally. Nothing is sent.
 */
export const NO_PRF = 'This device couldn’t unlock your data with a passkey (it may need a newer system, such as iOS 18). Use your password or recovery key.';
export async function unlockWithPasskey() {
  const s = readState();
  const mine = pendingUnlock?.accountId === s.accountId ? pendingUnlock : null;
  const prfKeys = mine?.prfKeys || s.lockPrf || [];
  if (!prfKeys.length || !passkeysSupported()) throw new Error(NO_PRF);
  let cred;
  try {
    cred = await navigator.credentials.get({ publicKey: {
      challenge: C.randomBytes(32), allowCredentials: prfKeys.map((k) => ({ type: 'public-key', id: C.unb64u(k.id) })),
      userVerification: 'required', timeout: 120000, extensions: { prf: { eval: { first: C.PRF_INPUT } } },
    } });
  } catch (e) { throw new Error(e?.name === 'NotAllowedError' ? 'That was cancelled, or this device has no passkey for your account. Try again, or use your password.' : 'Couldn’t use a passkey here.'); }
  const prf = cred && prfOut(cred);
  if (!prf) throw new Error(NO_PRF);
  const k = prfKeys.find((x) => x.id === cred.id);
  const dk = k ? await C.unwrap(await prfKekOf(k.prfSalt, s.username, prf), k.wrappedPrf) : null;
  if (!dk) throw new Error('That passkey can’t unlock your data. Use your password or recovery key.');
  rememberDevicePasskey(s.accountId, cred.id);
  await storeKeys(s.accountId, dk, { wrappedPw: mine?.wrappedPw || null, wrappedGp: mine?.wrappedGp || s.lockGp || null, pwSalt: mine?.pwSalt || s.lockPwSalt || null, kdf: await knownKdf(mine, s) });
  const r = mine?.r || {};
  pendingUnlock = null;
  patchState({ locked: false, lockWith: null, lockGp: null, lockPrf: null, lockPwSalt: null, lockKdf: null });
  unlockedBy = 'prf';
  setCtx(s.accountId, r, { via: s.via, prf: { id: cred.id, out: prf } });
  changed();
  return afterLogin();
}
async function relogin(password) {
  const s = readState();
  let lk;
  try { lk = s.lockPwSalt ? { salt: s.lockPwSalt } : await lookupSalt(s.username); } catch (e) { throw new Error(plainError(e)); }
  const { authKey, kek } = await C.fromPasswordSalt(lk.salt, password);
  let r;
  try { r = await api('POST', '/api/account/login', { username: s.username, authKey, deviceName: deviceName() }); } catch (e) { throw new Error(e.status === 401 ? 'Wrong password' : plainError(e)); }
  const dk = await C.unwrap(kek, r.wrappedPw);
  if (!dk || r.accountId !== s.accountId) throw new Error('Wrong password');
  // Keep the new session, end the passkey one.
  const old = s.token;
  await storeKeys(r.accountId, dk, { wrappedPw: r.wrappedPw, pwSalt: r.pwSalt || lk.salt, kdf: r.kdf || 1 });
  startSession(r, s.username, { via: s.via || 'password' });
  api('POST', '/api/account/logout', logoutBody(), { token: old }).catch(() => {});
  setCtx(r.accountId, r, { via: 'password', password: r.kdf === 1 ? String(password) : null });
  return afterLogin();
}

/** The signed-in account's password salt: kept with the keys, else GET /api/account, else L(name) (older server). */
async function currentPwSalt() {
  const keys = await getKeys();
  if (keys?.pwSalt) return keys.pwSalt;
  try {
    const r = await authed('GET', '/api/account');
    if (typeof r.pwSalt === 'string') { await noteSalt(r.pwSalt, r.kdf); return r.pwSalt; }
  } catch (e) { if (e.status === 0) throw new Error(plainError(e)); }
  return C.legacySalt(readState().username);
}
/** The password's authKey for a proof (rename, delete, recovery key, …). */
async function authKeyOf(password) { return (await C.fromPasswordSalt(await currentPwSalt(), password)).authKey; }

/** The dataKey for wrapping (adding a passkey / changing the password), checked against this device's keys. */
async function dataKeyFromPassword(password) {
  const s = readState();
  const keys = await getKeys();
  const salt = await currentPwSalt();
  const { authKey, kek } = await C.fromPasswordSalt(salt, password);
  let dk = keys?.wrappedPw ? await C.unwrap(kek, keys.wrappedPw) : null;
  if (!dk) {
    // The password may have been changed on another device: get the current wrap with a short sign-in.
    let r;
    try { r = await api('POST', '/api/account/login', { username: s.username, authKey, deviceName: deviceName() }); } catch (e) { throw new Error(e.status === 401 ? 'Wrong password' : plainError(e)); }
    api('POST', '/api/account/logout', logoutBody(), { token: r.token }).catch(() => {});
    dk = await C.unwrap(kek, r.wrappedPw);
    if (!dk) throw new Error('Wrong password');
    if (keys) { keys.wrappedPw = r.wrappedPw; await C.saveKeys(keys).catch(() => {}); }
  }
  if (keys && !(await checkMatches(dk, keys))) throw new Error('That password unlocks a different key than this device uses.');
  return { dk, authKey };
}

/** Add a passkey for this account. unlockWith: needed only when the key isn't on hand (for PRF). */
export async function addPasskey({ name = deviceName(), password = null, unlockWith = null } = {}) {
  if (!passkeysSupported()) throw new Error('This browser doesn’t support passkeys.');
  let dk = await keyOnHand();
  let authKey = null;
  if (password) { const x = await dataKeyFromPassword(password); dk = dk || x.dk; authKey = x.authKey; }
  if (!dk && unlockWith && Object.values(unlockWith).some(Boolean)) dk = await verifiedDataKey(unlockWith);
  const proof = await passkeyProof(dk, authKey);
  let o;
  try { o = await authed('POST', '/api/passkey/register/options', {}); } catch (e) { throw new Error(plainError(e)); }
  const op = o.options;
  let cred;
  try {
    cred = await navigator.credentials.create({ publicKey: {
      ...op, challenge: C.unb64u(op.challenge), user: { ...op.user, id: C.unb64u(op.user.id) },
      excludeCredentials: (op.excludeCredentials || []).map((c) => ({ ...c, id: C.unb64u(c.id) })),
      extensions: { prf: { eval: { first: C.PRF_INPUT } } },
    } });
  } catch (e) {
    if (e?.name === 'InvalidStateError') throw new Error('This device already has a passkey for your account.');
    throw new Error(e?.name === 'NotAllowedError' ? 'Adding the passkey was cancelled.' : 'Couldn’t create a passkey here.');
  }
  let prf = prfOut(cred);
  let wrap = prf && dk ? await prfWrapFor(prf, dk) : null;
  let r;
  const regBody = { challengeId: o.challengeId, credential: credJSON(cred), name: String(name).slice(0, 60), ...proof };
  // The server accepts a passkey with an unlock wrap only on a young session (or with a proof). Otherwise register it
  // plain and attach the first wrap right after (the server allows a first wrap on its own).
  let lateWrap = null;
  try { r = await authed('POST', '/api/passkey/register', { ...regBody, ...(wrap || {}) }); } catch (e) {
    if (e.status !== 403 || !wrap) throw new Error(plainError(e));
    lateWrap = wrap; wrap = null;
    try { r = await authed('POST', '/api/passkey/register', regBody); } catch (e2) { throw new Error(plainError(e2)); }
  }
  const id = r.id || cred.id;
  rememberDevicePasskey(readState().accountId, id);
  let usesPrf = !!wrap;
  if (lateWrap) { try { await authed('POST', '/api/passkey/prf', { id, ...lateWrap, ...proof }); usesPrf = true; } catch { /* the password unlocks new devices instead */ } }
  // Some authenticators only give PRF output when signing in: ask once more to set it up.
  if (!usesPrf && dk && prfEnabled(cred)) {
    try {
      const a = await navigator.credentials.get({ publicKey: {
        challenge: C.randomBytes(32), rpId: op.rp.id, allowCredentials: [{ type: 'public-key', id: cred.rawId }], userVerification: 'required',
        extensions: { prf: { eval: { first: C.PRF_INPUT } } },
      } });
      prf = a && prfOut(a);
      if (prf) { await authed('POST', '/api/passkey/prf', { id, ...(await prfWrapFor(prf, dk)), ...proof }); usesPrf = true; }
    } catch { /* fine: the password unlocks new devices instead */ }
  }
  if (usesPrf) await finishSetup();
  return { ok: true, prf: usesPrf };
}
/**
 * "Set up passkey unlock on this device" for a passkey that signs in only (its PRF wrap was cleared by the Security
 * update, or it never had one): one tap, then the first wrap (needs no proof).
 */
export async function setupPasskeyUnlock(id, unlockWith = {}) {
  let dk = await keyOnHand(), authKey = null;
  if (unlockWith?.password) { const x = await dataKeyFromPassword(unlockWith.password); dk = dk || x.dk; authKey = x.authKey; }
  if (!dk) dk = await verifiedDataKey(unlockWith);
  const proof = await passkeyProof(dk, authKey);
  const prf = await tapPasskeyPrf([id]);
  if (!prf) throw new Error(NO_PRF);
  try { await authed('POST', '/api/passkey/prf', { id: prf.id, ...(await prfWrapFor(prf.out, dk)), ...proof }); } catch (e) {
    if (e.status === 403) throw new SyncError(403, 'Enter your password to change passkeys.', 'NEED_PROOF');
    throw new Error(plainError(e));
  }
  await finishSetup();
}
/** One WebAuthn get with PRF, limited to these passkeys. { id, out } or null (no PRF here). Throws when cancelled. */
export async function tapPasskeyPrf(ids) {
  if (!passkeysSupported() || !ids.length) return null;
  let cred;
  try {
    cred = await navigator.credentials.get({ publicKey: {
      challenge: C.randomBytes(32), allowCredentials: ids.map((id) => ({ type: 'public-key', id: C.unb64u(id) })),
      userVerification: 'required', timeout: 120000, extensions: { prf: { eval: { first: C.PRF_INPUT } } },
    } });
  } catch (e) { throw new Error(e?.name === 'NotAllowedError' ? 'That was cancelled.' : 'Couldn’t use a passkey here.'); }
  const out = cred && prfOut(cred);
  return out ? { id: cred.id, out } : null;
}
/** Remove a passkey. A legacy password-less account's last unlock besides the recovery key needs recoveryOnly (after a warning). */
export async function removePasskey(id, { recoveryOnly = false, password = null, google = null } = {}) {
  try { await authed('DELETE', '/api/passkey/' + encodeURIComponent(id) + (recoveryOnly ? '?recoveryOnly=1' : ''), await proofFor({ password }, google)); } catch (e) {
    if (e.status === 409) throw new SyncError(409, 'This passkey is the last way to unlock your data besides your recovery key.', 'LAST_UNLOCK');
    if (e.status === 403) throw new SyncError(403, google ? 'That Google account isn’t linked to this account.' : password ? 'Wrong password' : 'Confirm it’s you first.', 'NEED_PROOF');
    throw new Error(plainError(e));
  }
}

// ---------- Google sign-in (SYNC.md › Google sign-in; Password for all) ----------
// Google proves who the person is; the data key stays end-to-end encrypted: on a new device it is unwrapped with a
// passkey, the password, approval from another device, or the recovery key. The server never holds anything that can decrypt.
export const GOOGLE_NO_ACCOUNT = 'Couldn’t sign in with that Google account. If it isn’t linked yet, sign in with your username and password, then add Google sign-in in Settings › Account.';
function googleError(e) {
  if (e?.status === 400 && /challenge|ticket/i.test(e.message)) return 'Google sign-in took too long – try again.';
  return plainError(e);
}
/** A single-use challenge for the next Google button: { challengeId, nonce, clientId }. */
export function googleOptions() { return api('POST', '/api/google/options', {}); }

/**
 * Sign in with a Google ID token. Resolves like passkeySignIn. A valid token with no account linked throws a SyncError
 * with code GOOGLE_NOT_LINKED and `.signupTicket` (the Create account sheet attaches Google with it).
 */
export async function googleSignIn({ challengeId, idToken }) {
  let r;
  try { r = await api('POST', '/api/google/login', { challengeId, idToken, deviceName: deviceName() }); } catch (e) {
    if (e.status === 404 && e.code === 'GOOGLE_NOT_LINKED' && typeof e.data?.signupTicket === 'string') {
      const x = new SyncError(404, 'No account is linked to this Google account yet.', 'GOOGLE_NOT_LINKED');
      x.signupTicket = e.data.signupTicket;
      throw x;
    }
    throw new Error(e.status === 401 ? GOOGLE_NO_ACCOUNT : googleError(e));
  }
  const uname = r.username;
  await resetForAccount(r.accountId);
  // An account made here (1.25–1.32) whose create answer never arrived: adopt its pending setup.
  const adopted = await adoptPendingSetup(r, uname);
  if (adopted) return adopted;
  const have = await C.loadKeys();
  if (await keysStillUsable(have, r)) {
    if (r.wrappedGp && have.wrappedGp !== r.wrappedGp) { have.wrappedGp = r.wrappedGp; await C.saveKeys(have).catch(() => {}); }
    keysMem = have; startSession(r, uname, { via: 'google' }); await noteSalt(r.pwSalt, r.kdf);
    setCtx(r.accountId, r, { via: 'google' });
    return afterLogin();
  }
  // A new device: a passkey first (the account's PRF passkeys), then the password, approval, the recovery key.
  const prfKeys = Array.isArray(r.prfKeys) ? r.prfKeys.filter((k) => k && typeof k.id === 'string' && typeof k.wrappedPrf === 'string') : [];
  pendingUnlock = { accountId: r.accountId, username: uname, wrappedPw: r.wrappedPw || null, pwSalt: r.pwSalt || null, kdf: r.kdf ?? null, wrappedGp: r.wrappedGp || null, google: true, prfKeys, r };
  startSession(r, uname, { via: 'google' });
  patchState({ locked: true, lockWith: lockWithOf({ ...r, prfKeys }), lockGp: r.wrappedGp || null, lockPrf: prfKeys.length ? prfKeys : null, lockPwSalt: r.pwSalt || null, lockKdf: r.kdf || null });
  changed();
  return { needsUnlock: true, username: uname, google: true, faceId: prfKeys.length > 0 && passkeysSupported() };
}

/** Resume a Face ID-first sign-up from 1.25–1.32 that didn't finish here: { ok, resumed, recovery, setup } or null. */
async function adoptPendingSetup(r, uname) {
  const pend = await loadPending();
  if (!pend || pend.username !== C.normUsername(r.username || uname)) return null;
  if (!(Date.now() - pend.createdAt < SETUP_TTL)) { await clearPending(); return null; }
  if (r.hasPassword !== false || r.wrappedGp || (Array.isArray(r.prfKeys) && r.prfKeys.length)) return null;
  const dk = await C.unwrap(pend.kek, pend.wrap).catch(() => null);
  const rec = await C.unwrap(pend.kek, pend.wrapRec).catch(() => null);
  if (!dk || !rec) return null;
  const { macKey } = await C.dataKeys(dk);
  if ((await C.keyCheck(macKey)) !== pend.check) return null;
  await storeKeys(r.accountId, dk, { pwSalt: r.pwSalt, kdf: r.kdf || 1 });
  startSession(r, r.username || uname, { created: true, via: 'google' });
  await holdSetupKey(dk, pend.createdAt);
  setCtx(r.accountId, r, { via: 'google' });
  const text = C.formatRecovery(rec);
  rec.fill(0);
  return { ok: true, resumed: true, recovery: text, setup: true };
}

/**
 * Create an account with Google attached (1.8.0 servers): a password too (Google and the password are equal ways in).
 * Google is proven by a fresh token ({ challengeId, idToken }) or the ticket an unlinked Google sign-in got.
 */
export async function createAccountWithGoogle({ challengeId = null, idToken = null, signupTicket = null, username, password, registerKey = '', inviteCode = '' }) {
  const uname = C.normUsername(username);
  if (!uname) throw new Error('Username: 3–40 letters, digits, dots, dashes or underscores.');
  if (String(password).length < 10) throw new Error('The password needs at least 10 characters.');
  const dataKey = C.randomBytes(32);
  const pw = await passwordWrap(password, dataKey);
  const g = signupTicket ? { signupTicket } : { challengeId, idToken };
  let r;
  try { r = await api('POST', '/api/google/create', { ...g, username: uname, authKey: pw.newAuthKey, wrappedPw: pw.newWrappedPw, pwSalt: pw.pwSalt, keyAuth: await C.keyAuth(dataKey), deviceName: deviceName() }, { headers: createHeaders(registerKey, inviteCode) }); } catch (e) {
    throw new Error(createError(e, inviteCode));
  }
  await resetForAccount(r.accountId);
  await storeKeys(r.accountId, dataKey, { wrappedPw: pw.newWrappedPw, pwSalt: pw.pwSalt, kdf: 2 });
  startSession(r, uname, { created: true, via: 'google' });
  signinCtx = null;
  if (!inviteCode && registerKey && !registerKeyMeta().key) setRegisterKey(registerKey);
  return { recovery: null };
}

/**
 * This account's dataKey for wrapping it again, checked against this device's keys (`check`), so a wrong key can
 * never be wrapped into the account. From what's on hand, the password, the old passphrase or the recovery key.
 */
async function verifiedDataKey({ password = null, passphrase = null, recovery = null } = {}) {
  const onHand = await keyOnHand();
  if (onHand) return onHand;
  if (password) return (await dataKeyFromPassword(password)).dk;
  const s = readState();
  const keys = await getKeys();
  if (!keys) throw new Error('This device can’t unlock your data yet.');
  let dk = null;
  if (passphrase) {
    if (!keys.wrappedGp) throw new Error('Use your password or recovery key here.');
    dk = await C.unwrap(await C.fromPassphrase(s.username, passphrase), keys.wrappedGp);
    if (!dk) throw new Error('Wrong passphrase');
  } else if (recovery) {
    const st = await recoveryStart(s.username, recovery).catch((e) => { throw new Error(/username or recovery/.test(e.message) ? 'Wrong recovery key' : e.message); });
    st.recBytes.fill(0);
    dk = st.dk;
  } else throw new Error('Enter your password or recovery key.');
  if (!(await checkMatches(dk, keys))) throw new Error('That unlocks a different key than this device uses.');
  return dk;
}
/** True when nothing secret needs typing to wrap the data key right now (it is on hand). */
export const canWrapWithoutSecret = () => !!flowKey;
/** Can this device check a passphrase locally (it knows the old passphrase wrap)? */
export async function knowsPassphraseWrap() { return !!(await getKeys())?.wrappedGp; }

async function saveWrap(field, value) {
  const keys = await getKeys();
  if (keys) { if (value === undefined) delete keys[field]; else keys[field] = value; await C.saveKeys(keys).catch(() => {}); }
}

/**
 * What proves this is the account's owner (link Google / unlink / passkey removal): nothing in the 15 minutes after
 * signing in (the server skips it for a young session), else the password's authKey, or for an account without a
 * password a fresh Google token.
 */
async function proofFor({ password = null } = {}, google = null) {
  if (google) return { google: { challengeId: google.challengeId, idToken: google.idToken } };
  if (password) return { authKey: (await dataKeyFromPassword(password)).authKey };
  return keyAuthBody();
}
/** { keyAuth } when the data key is on hand (a fresh session plus keyAuth is a proof, QA change 3), else {}. */
async function keyAuthBody(dk = null) {
  // Only switched accounts have a verifier on the server (an unswitched one gets its first at the Security update).
  if ((await getKeys())?.kdf !== 2) return {};
  const k = dk || (await keyOnHand().catch(() => null));
  return k ? { keyAuth: await C.keyAuth(k) } : {};
}

/** Settings › Sign-in methods › Google › Connect: continue with Google only (the password stays the way to unlock). */
export async function linkGoogle({ challengeId, idToken, password = null }) {
  try { await authed('POST', '/api/google/link', { challengeId, idToken, ...(await proofFor({ password })) }); } catch (e) {
    if (e.status === 409) throw new Error(/Another Google/.test(e.message) ? 'Another Google account is linked. Disconnect it first.' : 'That Google account is already linked to another account.');
    if (e.status === 403) throw new SyncError(403, /password/i.test(e.message) ? 'Confirm with your password first.' : 'Google sign-in didn’t work – try again.', /password/i.test(e.message) ? 'NEED_PROOF' : null);
    throw new Error(googleError(e));
  }
}
/** Disconnect Google (refused while the account has no password). */
export async function unlinkGoogle({ password = null } = {}) {
  try { await authed('DELETE', '/api/google', await proofFor({ password })); } catch (e) {
    if (e.status === 403) throw new SyncError(403, password ? 'Wrong password' : 'Confirm it’s you first.', 'NEED_PROOF');
    throw new Error(e.status === 409 ? 'Choose a password first: without Google, it’s how you sign in.' : plainError(e));
  }
  await saveWrap('wrappedGp', undefined);
}

// ---------- the Security update (SYNC.md › The one-time switch) ----------
/** Tell the server the Security update / Choose a password was shown (starts the 7-day "Not now" once). */
export async function updateShown() {
  try { return await authed('POST', '/api/account/kdf/shown', {}); } catch { return null; }
}
/**
 * Run the Security update (switch) or the empty-account restart in one request. Collected first by the UI:
 * password (the current one, typed now or at sign-in) or newPassword (a password-less account, a forgotten password
 * after approval / a PRF passkey); recovery { mode: 'rewrap' | 'new' | 'none', text }; prfs: [{ id, out }] PRF outputs
 * to re-make wraps for (this sign-in's is added automatically); google: a fresh Google token (password-less proof).
 */
export async function securityUpdate({ restart = false, password = null, newPassword = null, recovery = { mode: 'none' }, prfs = [], google = null, unlockWith = {} } = {}) {
  const s = readState();
  const keys = await getKeys();
  if (!keys) throw new Error('This device can’t unlock your data yet.');
  const ctx = signinCtx && signinCtx.accountId === s.accountId ? signinCtx : null;
  const current = password ?? ctx?.password ?? null;
  const pwText = newPassword ?? current;
  if (!pwText) throw new Error('Enter your password.');
  if (newPassword !== null && String(newPassword).length < 10) throw new Error('The password needs at least 10 characters.');
  // An earlier restart whose answer never came is settled first: a second one must never replace its key.
  if (keys.rekey) {
    const was = await resolveRekey();
    if (was === 'undecided') throw new SyncError(0, 'Couldn’t reach the server to finish the last attempt. Try again when you’re online.', 'UNDECIDED');
    if (was === 'adopted') { changed(); return { ok: true, restarted: true, earlier: true }; }
  }
  // The dataKey: the account's (switch), or a brand-new one (restart).
  let dk;
  if (restart) dk = C.randomBytes(32);
  else {
    dk = await keyOnHand();
    if (!dk && current) dk = await legacyKeyFromPassword(current, ctx);
    if (!dk && Object.values(unlockWith || {}).some(Boolean)) dk = await verifiedDataKey(unlockWith);
    if (!dk) throw new Error('This device can’t unlock your data yet. Sign in again.');
  }
  // The proof: the current password (legacy authKey) keeps sessions; otherwise a reset.
  let proof;
  if (current && newPassword === null) proof = { authKey: (await C.fromPassword(s.username, current)).authKey };
  else if (ctx?.link) proof = { linkId: ctx.link.linkId, linkSecret: ctx.link.linkSecret };
  else if (google) proof = { google: { challengeId: google.challengeId, idToken: google.idToken } };
  else if (ctx?.prfUnlocked) proof = { prf: true };
  else proof = { fresh: true };
  const pw = await passwordWrap(pwText, dk);
  const rec = recovery?.mode === 'rewrap' || recovery?.mode === 'new' ? await recoveryWrap(recovery.text, dk) : null;
  const recBody = { mode: rec ? recovery.mode : 'none', ...(rec || {}) };
  if (recovery?.mode === 'rewrap') {
    const b = C.parseRecovery(recovery.text);
    recBody.oldRecAuth = (await C.fromRecovery(s.username, b)).recAuth;
    b.fill(0);
  }
  const outs = [...(ctx?.prf ? [ctx.prf] : []), ...prfs].filter((p, i, a) => p && a.findIndex((q) => q.id === p.id) === i);
  const prf = [];
  for (const p of outs) { const prfSalt = C.newSalt(); prf.push({ id: p.id, wrappedPrf: await C.wrap(await C.fromPrfSalt(prfSalt, p.out), dk), prfSalt }); }
  const body = { proof, newAuthKey: pw.newAuthKey, newWrappedPw: pw.newWrappedPw, pwSalt: pw.pwSalt, keyAuth: await C.keyAuth(dk), recovery: recBody, prf };
  if (restart) await quiesceForRestart();
  try {
    const path = restart ? '/api/account/kdf/restart' : '/api/account/kdf/switch';
    if (!restart) await authed('POST', path, body);
    else {
      // A restart waits for any running sync cycle (any tab) and holds the sync lock until its answer is in. The new
      // dataKey is kept on this device before the request (a lost answer is resolved later, see resolveRekey).
      restartInFlight = true;
      try {
        await withLock(async () => {
          const k2 = await getKeys();
          k2.rekey = { ...(await C.localWrap(dk)), pwSalt: pw.pwSalt, wrappedPw: pw.newWrappedPw, at: Date.now() };
          await C.saveKeys(k2);
          keysMem = k2;
          await authed('POST', path, body);
        });
      } finally { restartInFlight = false; }
    }
  } catch (e) {
    if (restart) {
      const lost = e.status === 0 || e.status >= 500;
      if (lost || (e.status === 409 && e.code === 'ALREADY_SWITCHED')) {
        // No answer (or "already switched", which a retry of our own lost restart could also get): the restart may or may not be in. Ask the server; keep the new key until that is known.
        const was = await resolveRekey().catch(() => 'undecided');
        if (was === 'adopted') { resumeAfterRestart(); changed(); return { ok: true, restarted: true }; }
        resumeAfterRestart();
        if (was === 'undecided') throw new SyncError(0, 'Couldn’t reach the server. The update finishes once you’re back online (sync waits until then).', 'UNDECIDED');
        if (!lost) return { ok: true, already: true }; // another device's update won; resolveRekey checked the keys
        throw new Error(plainError(e));
      }
      // A definite refusal: the new key never became the account's.
      await dropRekey();
      resumeAfterRestart();
    }
    if (e.status === 409 && e.code === 'ALREADY_SWITCHED') {
      // Done on another device meanwhile: nothing chosen here was saved (a recovery key shown here doesn't work).
      await refreshAccountKeys();
      return { ok: true, already: true };
    }
    if (e.status === 409 && e.code === 'HAS_DATA') throw new SyncError(409, 'Your account has data now: finish the security update instead.', 'HAS_DATA');
    if (e.status === 403) throw new SyncError(403, /recovery/i.test(e.message) ? 'That recovery key isn’t right.' : /Google/i.test(e.message) ? 'Confirm with Google.' : /approve/i.test(e.message) ? e.message : 'Wrong password', /recovery/i.test(e.message) ? 'WRONG_RECOVERY' : /Google/i.test(e.message) ? 'NEED_GOOGLE' : 'WRONG_PASSWORD');
    throw new Error(plainError(e));
  }
  if (restart) await dropRekey();
  await storeKeys(s.accountId, dk, { wrappedPw: pw.newWrappedPw, pwSalt: pw.pwSalt, kdf: 2, wrappedGp: null });
  if (restart) resumeAfterRestart();
  if (ctx) { ctx.kdf = 2; ctx.password = null; ctx.link = null; }
  await finishSetup();
  patchState({ syncPause: null });
  changed();
  return { ok: true, restarted: restart };
}
/** The dataKey of an unswitched account from its current password (legacy salt; a short sign-in when the wrap isn't here). */
async function legacyKeyFromPassword(password, ctx) {
  const s = readState();
  const keys = await getKeys();
  const { authKey, kek } = await C.fromPassword(s.username, password);
  let wrappedPw = ctx?.wrappedPw || keys?.wrappedPw || null;
  let dk = wrappedPw ? await C.unwrap(kek, wrappedPw) : null;
  if (!dk) {
    let r;
    try { r = await api('POST', '/api/account/login', { username: s.username, authKey, deviceName: deviceName() }); } catch (e) { throw new Error(e.status === 401 ? 'Wrong password' : plainError(e)); }
    api('POST', '/api/account/logout', logoutBody(), { token: r.token }).catch(() => {});
    wrappedPw = r.wrappedPw;
    dk = await C.unwrap(kek, wrappedPw);
    if (!dk) throw new Error('Wrong password');
  }
  if (keys && !(await checkMatches(dk, keys))) throw new Error('That password unlocks a different key than this device uses.');
  return dk;
}
let restartInFlight = false; // this device's own restart request is on its way (sync and resolveRekey wait)
let restartHeld = false;
/** Before a restart: no push or photo upload of this device may land after it under the old key (QA 3). */
async function quiesceForRestart() {
  restartHeld = !holdForUpdate;
  holdForUpdate = true;
  await F.stopFiles().catch(() => {});
}
function resumeAfterRestart() {
  if (restartHeld) { restartHeld = false; holdForUpdate = false; }
  F.resumeFiles();
  scheduleSync(0);
}
async function dropRekey() { const k = await getKeys(); if (k?.rekey) { delete k.rekey; await C.saveKeys(k).catch(() => {}); } }
/**
 * A restart whose answer was lost: the server is asked which keys it has. Its password salt is ours → the restart is
 * in: the new dataKey (kept locally) is adopted. Still unswitched → it never happened. Until resolved, sync waits.
 */
export async function resolveRekey() {
  if (restartInFlight) return 'undecided'; // only an answer that came after the request finished decides it
  const keys = await getKeys();
  if (!keys?.rekey) return 'none';
  let r;
  // No answer (offline, 5xx) or this session ended (401: a later change elsewhere): undecided, the key is kept. A new
  // sign-in stores the account's own keys (storeKeys replaces the record), which settles it.
  try { r = await authed('GET', '/api/account'); } catch { return 'undecided'; }
  const rk = (await getKeys())?.rekey;
  if (!rk) return 'none';
  let out;
  if (r.kdf === 2 && r.pwSalt === rk.pwSalt) {
    const dk = await C.unwrap(rk.kek, rk.wrap).catch(() => null);
    if (!dk) return 'undecided';
    await dropRekey();
    await storeKeys(keys.accountId, dk, { wrappedPw: rk.wrappedPw, pwSalt: rk.pwSalt, kdf: 2 });
    out = 'adopted';
  } else {
    // Still unswitched (it never happened), or switched with another salt (another device's update won): not ours.
    await dropRekey();
    if (r.kdf === 2) await refreshAccountKeys();
    out = 'none';
  }
  scheduleSync(0);
  return out;
}
/** Refresh pwSalt / kdf of the keys from the server (after a switch done elsewhere, or a lost answer). */
async function refreshAccountKeys() {
  try {
    const r = await authed('GET', '/api/account');
    const keys = await getKeys();
    const verified = r.kdf === 2 && keys?.kdf !== 2 ? await recordsOpenWith(keys, readState().token) : false;
    await noteSalt(r.pwSalt, r.kdf, { verified });
  } catch { /* next time */ }
}

// ---------- recovery key, password, username (Settings › Account) ----------
/** Add or replace the recovery key (text from makeRecoveryKey, shown and acknowledged first). */
export async function addRecoveryKey({ text, password = null, unlockWith = {} }) {
  const dk = password ? (await dataKeyFromPassword(password)).dk : await verifiedDataKey(unlockWith);
  const rec = await recoveryWrap(text, dk);
  try { await authed('POST', '/api/account/recovery', { ...rec, ...(password ? { authKey: await authKeyOf(password) } : await keyAuthBody(dk)) }); } catch (e) {
    if (e.status === 403) throw new SyncError(403, password ? 'Wrong password' : 'Confirm with your password.', 'NEED_PROOF');
    if (e.status === 409 && e.code === 'SECURITY_UPDATE_FIRST') throw new Error('Finish the security update first.');
    throw new Error(plainError(e));
  }
}
export async function removeRecoveryKey({ password = null } = {}) {
  try { await authed('DELETE', '/api/account/recovery', password ? { authKey: await authKeyOf(password) } : await keyAuthBody()); } catch (e) {
    if (e.status === 403) throw new SyncError(403, password ? 'Wrong password' : 'Confirm with your password.', 'NEED_PROOF');
    if (e.status === 404) return;
    throw new Error(plainError(e));
  }
}
export async function changePassword({ current, next }) {
  if (String(next).length < 10) throw new Error('The new password needs at least 10 characters.');
  const keys = await getKeys();
  const v2 = keys?.kdf === 2 && (await serverGen().catch(() => 1)) === 2;
  const { dk, authKey } = await dataKeyFromPassword(current);
  let body, pwSalt;
  if (v2) { const pw = await passwordWrap(next, dk); pwSalt = pw.pwSalt; body = { authKey, ...pw }; } else {
    const n = await C.fromPassword(readState().username, next);
    body = { authKey, newAuthKey: n.authKey, newWrappedPw: await C.wrap(n.kek, dk) };
  }
  try { await authed('POST', '/api/account/password', body); } catch (e) {
    if (e.status === 409 && e.code === 'SECURITY_UPDATE_FIRST') throw new Error('Finish the security update first.');
    if (e.status === 409 && e.code === 'ALREADY_SWITCHED') { await refreshAccountKeys(); throw new Error('Your account was updated on another device. Sign in again with your password, then try again.'); }
    throw new Error(e.status === 403 ? 'Wrong password' : plainError(e));
  }
  if (keys) { keys.wrappedPw = body.newWrappedPw; if (pwSalt) keys.pwSalt = pwSalt; delete keys.wrappedGp; await C.saveKeys(keys).catch(() => {}); }
}
/**
 * Set a new password without the old one (kdf 2): after approval from another device (link proof), a recovery-key
 * unlock (recAuth) or a sign-in with a PRF passkey (prf). The dataKey is on hand.
 */
export async function resetPassword({ next }) {
  if (String(next).length < 10) throw new Error('The new password needs at least 10 characters.');
  const s = readState();
  const ctx = signinCtx && signinCtx.accountId === s.accountId ? signinCtx : null;
  const dk = await keyOnHand();
  if (!dk) throw new Error('This device can’t unlock your data yet.');
  const ka = await C.keyAuth(dk);
  const proof = ctx?.link ? { linkId: ctx.link.linkId, linkSecret: ctx.link.linkSecret, keyAuth: ka } : ctx?.recAuth ? { recAuth: ctx.recAuth } : ctx?.prfUnlocked ? { prf: true, keyAuth: ka } : null;
  if (!proof) throw new Error('Use Change password with your current password.');
  const pw = await passwordWrap(next, dk);
  try { await authed('POST', '/api/account/password', { proof, ...pw }); } catch (e) { throw new Error(e.status === 403 ? 'This approval has expired. Change your password in Settings › Account.' : plainError(e)); }
  const keys = await getKeys();
  if (keys) { keys.wrappedPw = pw.newWrappedPw; keys.pwSalt = pw.pwSalt; delete keys.wrappedGp; await C.saveKeys(keys).catch(() => {}); }
  if (ctx) { ctx.link = null; ctx.recAuth = null; }
}
/** Can a new password be set here without the old one (see resetPassword)? */
export function canResetPassword() {
  const c = signinCtx;
  return !!(c && c.accountId === readState().accountId && c.kdf === 2 && (c.link || c.recAuth || c.prfUnlocked));
}
/** Set or clear (empty) the display name (#150): cosmetic, session only, no password. Resolves the saved name or null. */
export async function setDisplayName(name) {
  const n = typeof name === 'string' ? name.normalize('NFC').replace(/ {2,}/g, ' ').trim() : '';
  // The same rules as the server (a friendly message instead of its 400).
  if (n) {
    if ([...n].length > 40) throw new Error('A name can be up to 40 characters.');
    if (/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u.test(n) || /[^\S ]/u.test(n) || /[\u3164\u115F\u1160\uFFA0\u2800\u034F\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/u.test(n)) throw new Error('That name has invisible or blank-looking characters.');
    if (!/[\p{L}\p{N}]/u.test(n)) throw new Error('A name needs at least one letter or digit.');
    if (/\p{M}{5,}/u.test(n)) throw new Error('That name has too many combining marks.');
  }
  let r;
  try { r = await authed('POST', '/api/account/display-name', { displayName: n || null }); } catch (e) {
    // Offline or the server had a problem: the new name is kept and sent with a later sync (a 400 is the server refusing it: nothing is kept).
    if (e?.status === 0 || e?.status >= 500 || e?.status === 429) {
      patchState({ displayName: n || null, pendingDisplayName: { v: n || null } });
      changed();
      return n || null;
    }
    throw new Error(plainError(e));
  }
  const saved = typeof r?.displayName === 'string' && r.displayName ? r.displayName : null;
  patchState({ displayName: saved, pendingDisplayName: null, keepProfileName: null });
  changed();
  return saved;
}
/** The reason a retried name was refused (shown once), or null. */
export function takeDisplayNameRefusal() { const r = readState().displayNameRefusal || null; if (r) patchState({ displayNameRefusal: null }); return r; }
/** A display name that the server hasn't taken yet (offline when it was changed): it is sent again after the next sync. */
export const displayNamePending = () => !!readState().pendingDisplayName;
async function retryPendingDisplayName() {
  const pend = readState().pendingDisplayName;
  if (!pend) return;
  const token = readState().token;
  try {
    const r = await authed('POST', '/api/account/display-name', { displayName: pend.v || null });
    if (readState().token !== token) return;
    patchState({ displayName: typeof r?.displayName === 'string' && r.displayName ? r.displayName : null, pendingDisplayName: null });
    changed();
  } catch (e) {
    // Refused for good: the profile keeps the name it has (the server's name comes back with the next pull, but isn't copied over it), and the reason is shown once.
    if (e?.status === 400 && readState().token === token) { patchState({ pendingDisplayName: null, keepProfileName: pend.v || null, displayNameRefusal: plainError(e) }); changed(); }
  }
}
/** The name to show for the signed-in account: the display name, else the username. */
export function shownAccountName(s = readState()) { return s.displayName || s.username || ''; }
/** Change the sign-in username (#142). Everything on the device is keyed by account id: only the name changes. */
export async function changeUsername({ username, password }) {
  const uname = C.normUsername(username);
  if (!uname) throw new Error('Username: 3–40 letters, digits, dots, dashes or underscores.');
  let r;
  try { r = await authed('POST', '/api/account/username', { username: uname, authKey: await authKeyOf(password) }); } catch (e) {
    if (e.status === 403) throw new Error('Wrong password');
    if (e.status === 409 && e.code === 'SECURITY_UPDATE_FIRST') throw new Error('Finish the security update first.');
    if (e.status === 409) throw new Error('Username is taken');
    if (e.status === 429) throw new Error('Too many username changes today. Try again tomorrow.');
    throw new Error(plainError(e));
  }
  const name = r.username || uname;
  patchState({ username: name });
  // Best effort: the name password managers show on the passkeys.
  try {
    const s = readState();
    if (typeof PublicKeyCredential !== 'undefined' && PublicKeyCredential.signalCurrentUserDetails) {
      PublicKeyCredential.signalCurrentUserDetails({ rpId: location.hostname, userId: s.accountId, name, displayName: name }).catch(() => {});
    }
  } catch { /* ignore */ }
  changed();
  return name;
}

// ---------- approve from another device (SYNC.md › Approve from another device) ----------
// N (this device, signed out): start → poll → code → approved. In memory only; a reload starts over.
let linkN = null; // { linkId, priv, pubN, nonceN, secret, uname, expiresAt, code, pubO }
/** N: start a link for `username`. Resolves { linkId, expiresAt }. */
export async function linkStart(username) {
  const uname = C.normUsername(username);
  if (!uname) throw new Error('Enter your username.');
  const { priv, pub } = await C.linkKeys();
  const nonceN = C.b64u(C.randomBytes(16)), secret = C.b64u(C.randomBytes(32));
  let r;
  try { r = await api('POST', '/api/link/start', { username: uname, commit: await C.linkCommit(pub, nonceN), secretHash: await C.linkSecretHash(secret), deviceName: deviceName() }); } catch (e) {
    throw new Error(e.status === 404 ? 'This server can’t approve devices yet.' : plainError(e));
  }
  linkN = { linkId: r.linkId, priv, pubN: pub, nonceN, secret, uname, expiresAt: r.expiresAt, code: null, pubO: null };
  return { linkId: r.linkId, expiresAt: r.expiresAt };
}
export function linkCancel() { linkN = null; }
/**
 * N: one poll. Resolves { state: 'waiting' } / { state: 'code', code } / { state: 'denied' | 'expired' } /
 * { state: 'approved', …firstSync or { update } }.
 */
export async function linkPoll() {
  const L = linkN;
  if (!L) return { state: 'expired' };
  let r;
  try { r = await api('POST', `/api/link/${L.linkId}/poll`, { linkSecret: L.secret }); } catch (e) {
    if (e.status === 404) return { state: 'expired' };
    throw e;
  }
  if (linkN !== L) return { state: 'expired' };
  if (r.state === 'offer' && !L.code) {
    // The reveal names the pubO the code is computed with: a newer offer meanwhile → 409 OFFER_CHANGED, poll again.
    try { await api('POST', `/api/link/${L.linkId}/reveal`, { linkSecret: L.secret, pubN: L.pubN, nonceN: L.nonceN, pubO: r.pubO }); } catch (e) {
      if (e.status === 409 && e.code === 'OFFER_CHANGED') return { state: 'waiting' };
      throw e;
    }
    if (linkN !== L) return { state: 'expired' };
    L.pubO = r.pubO;
    L.code = await C.linkCode(L.linkId, L.pubN, L.pubO, L.nonceN);
    return { state: 'code', code: L.code };
  }
  if (r.state === 'approved') return linkFinish(L, r);
  if (r.state === 'denied' || r.state === 'expired' || r.state === 'collected') { linkN = null; return { state: r.state === 'collected' ? 'expired' : r.state }; }
  return L.code ? { state: 'code', code: L.code } : { state: 'waiting' };
}
async function linkFinish(L, r) {
  linkN = null;
  // The key O sent is for the public key N saw at the code step (a different pubO here means someone swapped it).
  if (L.pubO && r.pubO && r.pubO !== L.pubO) throw new Error('The approval didn’t match. Nothing was changed. Try again.');
  const dk = await C.linkUnwrap(L.priv, L.pubO || r.pubO, L.linkId, r.wrapped);
  const bye = () => api('POST', '/api/account/logout', logoutBody(), { token: r.token }).catch(() => {});
  if (!dk) { bye(); throw new Error('The approval couldn’t be read. Nothing was changed. Try again.'); }
  // Verify the key before keeping it: the account's first records must decrypt with it (an empty account is fine).
  const { encKey } = await C.dataKeys(dk);
  try {
    const p = await api('GET', '/api/sync/pull?since=0&limit=20', undefined, { token: r.token });
    for (const rec of (Array.isArray(p.records) ? p.records : []).filter((x) => x && x.blob)) {
      if ((await C.decryptRecord(encKey, rec.rid, rec.blob)) === null) { bye(); throw new Error('The approval gave a key that doesn’t open your data. Nothing was changed.'); }
    }
  } catch (e) {
    if (!(e instanceof SyncError) || e.status !== 403) throw e instanceof SyncError ? new Error(plainError(e)) : e;
    // Sync paused (Security update / Choose a password not done): the typed code already bound the key to O.
  }
  await resetForAccount(r.accountId);
  await storeKeys(r.accountId, dk, { pwSalt: r.pwSalt, kdf: r.kdf || 1 });
  startSession(r, r.username || L.uname, { via: 'link' });
  setCtx(r.accountId, { ...r, hasData: true, hasPassword: true }, { via: 'link', link: { linkId: L.linkId, linkSecret: L.secret } });
  // On an unswitched account the reset after approval is the Security update (with the link proof).
  if (r.kdf === 1) {
    try { const a = await authed('GET', '/api/account'); signinCtx.hasData = a.hasData !== false; signinCtx.hasPassword = a.hasPassword !== false; signinCtx.recovery = !!a.recovery; } catch { /* keep the defaults */ }
  }
  const out = await afterLogin();
  return { state: 'approved', ...out };
}

// O (this device, signed in and unlocked): the pending requests, offer, code, approve, deny.
const linkO = new Map(); // linkId → { priv, pubO }
/** O: open requests for this account ([] when this device can't approve or the server doesn't know links). */
export async function linkPending() {
  if (!(await canApprove())) return [];
  try { const r = await authed('GET', '/api/link/pending'); return Array.isArray(r.links) ? r.links : []; } catch { return []; }
}
/** O: answer a pending request. The commitment seen now is pinned: the reveal is checked against it, never a later fetch. */
export async function linkOffer(link) {
  if (!link || typeof link.commit !== 'string') throw new Error('This request has expired.');
  const dk = await approveKey();
  if (!dk) throw new Error('This device can’t approve right now. Unlock it in Settings › Account.');
  const { priv, pub } = await C.linkKeys(); // a new key pair for every offer
  try { await authed('POST', `/api/link/${link.id}/offer`, { pubO: pub, keyAuth: await C.keyAuth(dk) }); } catch (e) { throw linkOError(e, 'This request was already answered or has expired.'); }
  linkO.set(link.id, { priv, pubO: pub, commit: link.commit });
}
/** O: the code for a request N has revealed (commitment checked), or null while waiting. Throws on a mismatch. */
export async function linkCodeFor(link) {
  const o = linkO.get(link.id);
  if (!o || !link.pubN || !link.nonceN) return null;
  if ((await C.linkCommit(link.pubN, link.nonceN)) !== o.commit) { await linkDeny(link.id).catch(() => {}); throw new Error('That request didn’t check out and was refused. Nothing was sent.'); }
  o.link = link;
  return C.linkCode(link.id, link.pubN, o.pubO, link.nonceN);
}
export async function linkApprove(id) {
  const o = linkO.get(id);
  if (!o?.link) throw new Error('This request has expired.');
  const dk = await approveKey();
  if (!dk) throw new Error('This device can’t approve right now. Unlock it in Settings › Account.');
  const wrapped = await C.linkWrap(o.priv, o.link.pubN, id, dk);
  try { await authed('POST', `/api/link/${id}/approve`, { wrapped, keyAuth: await C.keyAuth(dk) }); } catch (e) { throw linkOError(e, 'This request has expired or was answered.'); } finally { linkO.delete(id); }
}
/** O's offer/approve errors: an unswitched account must finish its Security update first (QA change 5). */
function linkOError(e, gone) {
  if (e.status === 409 && e.code === 'SECURITY_UPDATE_FIRST') return new SyncError(409, 'Finish the security update on this device first, then approve.', 'SECURITY_UPDATE_FIRST');
  return new Error(e.status === 409 ? gone : e.status === 403 ? 'This device can’t approve: its key doesn’t match the account. Sign in again.' : plainError(e));
}
export async function linkDeny(id) {
  linkO.delete(id);
  try { await authed('POST', `/api/link/${id}/deny`, {}); } catch (e) { if (e.status !== 409) throw new Error(plainError(e)); }
}
/** Where this device has a platform passkey for the account: ask for it (user verification) before approving. */
export async function confirmWithDevicePasskey() {
  const ids = devicePasskeys();
  if (!ids.length || !passkeysSupported() || !(await platformAuthenticator())) return true;
  try {
    await navigator.credentials.get({ publicKey: { challenge: C.randomBytes(32), allowCredentials: ids.map((id) => ({ type: 'public-key', id: C.unb64u(id) })), userVerification: 'required', timeout: 120000 } });
    return true;
  } catch { return false; }
}

// ---------- account management ----------
export async function accountInfo() {
  let r;
  try { r = await authed('GET', '/api/account'); } catch (e) { throw new Error(plainError(e)); }
  if (r && typeof r.invited === 'boolean' && r.invited !== !!readState().invited) patchState({ invited: r.invited });
  if (r && typeof r.username === 'string' && r.username && r.username !== readState().username) patchState({ username: r.username });
  if (r && r.displayName !== undefined && !readState().pendingDisplayName && (r.displayName || null) !== (readState().displayName || null)) patchState({ displayName: r.displayName || null });
  if (r) await noteSalt(r.pwSalt, r.kdf);
  // Finished on another device (a password, a passphrase or a passkey unlock is in the account): nothing is pending here any more.
  if (r && readState().setupPending && (r.passphrase === true || r.hasPassword === true || (r.passkeys || []).some((k) => k.prf))) await finishSetup();
  return r;
}
export async function signOutDevice(id) {
  try { return await authed('DELETE', '/api/account/session/' + encodeURIComponent(id)); } catch (e) { throw new Error(plainError(e)); }
}

/** localStorage: set when the owner removed this device's account; the one-time notice reads it (js/ownServer.js). */
export const REMOVED_KEY = 'dailyTracker:accountRemoved';
let removing = false;
/**
 * The server answered 410 ACCOUNT_REMOVED (the owner deleted this account). Synced profiles become plain
 * device-only profiles: nothing local is ever deleted. Sync and closed-app reminders are switched off; local
 * reminders keep working. A one-time notice is left for the UI.
 */
function accountRemoved() {
  if (removing) return;
  removing = true;
  HH.sessionGone();
  const { accountId, username } = readState();
  patchState({ token: null, expired: true });
  epoch++;
  changed();
  setTimeout(async () => {
    try {
      await signOut({ remove: false }); // waits for the sync lock; copies stay on this device
      const st = readState();
      const gone = Object.keys(st.kept || {}).filter((id) => st.kept[id] === accountId);
      const goneDel = Object.keys(st.keptDeletes || {}).filter((id) => st.keptDeletes[id]?.a === accountId);
      patchState({ kept: Object.fromEntries(Object.entries(st.kept || {}).filter(([id]) => !gone.includes(id))), keptDeletes: Object.fromEntries(Object.entries(st.keptDeletes || {}).filter(([id]) => !goneDel.includes(id))) });
      for (const id of [...gone, ...goneDel]) await dropKept(id);
      try { let prev = null; try { prev = JSON.parse(localStorage.getItem(REMOVED_KEY) || 'null'); } catch { /* ignore */ } if (!prev || prev.shown) localStorage.setItem(REMOVED_KEY, JSON.stringify({ username: username || '', at: Date.now(), shown: false })); } catch { /* ignore */ }
      try { await disablePush(); } catch { /* closed-app reminders off; local ones keep working */ }
    } finally { removing = false; changed(); }
  }, 0);
}

/** The session is gone (401): signed out, everything kept so signing in again carries on. */
function sessionEnded() {
  HH.sessionGone(); // another person's open profile is closed (no edits are queued without a session)
  patchState({ token: null, expired: true });
  epoch++;
  changed();
}

/**
 * What on this device isn't in the account yet: { pending, tooLarge, unreadable: [names], deletes }.
 * Compares every synced profile with its shadow (so edits not yet diffed count too).
 */
async function unsyncedReport() {
  const s = readState();
  const refusedDel = s.refusedDeletes || {};
  const out = { pending: 0, tooLarge: 0, refused: 0, unreadable: [], deletes: Object.keys(s.deletes || {}).filter((pid) => !refusedDel[pid]).length, refusedDeletes: Object.keys(s.deletes || {}).filter((pid) => refusedDel[pid]).length };
  for (const prof of syncedProfiles(s)) {
    if (!prof.data) { out.unreadable.push(prof.meta.name); continue; }
    if ((s.merge || {})[prof.pid] || (s.waitReadable || {})[prof.pid] || (s.fresh || {})[prof.pid]) { out.pending++; continue; }
    const sh = await loadShadow(prof.pid);
    const flat = flatten(prof.pid, prof.meta, prof.data);
    for (const [k, v] of flat) {
      const e = sh[k];
      if (!e || e[0] !== hashOf(v) || e[3] === 1) out.pending++;
      else if (e[3] === 2) out.tooLarge++;
      else if (e[3] === 3) out.refused++;
    }
    for (const [k, e] of Object.entries(sh)) {
      if (flat.has(k)) continue;
      if (e[0] !== null || e[3] === 1) out.pending++;
      else if (e[3] === 2) out.tooLarge++;
      else if (e[3] === 3) out.refused++;
    }
  }
  return out;
}
/**
 * Can the account's profiles be removed from this device right now? { blocker, photos, ids, seen }.
 * `blocker`: a reason it can't be done at all (null when it can). `photos`/`ids`: photos on this device that are not in the
 * account (the warning "N photos haven't synced and will be lost", #130); `seen`: every photo of those profiles on this device.
 */
async function removeCheck() {
  const s = readState();
  const res = (blocker, ph = null) => ({ blocker, photos: ph ? ph.pending + ph.tooLarge + ph.full : 0, ids: ph ? ph.ids : [], seen: ph ? ph.seen : [] });
  if (!s.token) return res('You were signed out of your account, so this device can’t make sure everything was uploaded. Sign in again first, or keep the copies on this device.');
  if (s.locked) return res('This device can’t sync until you finish signing in, so it can’t make sure everything was uploaded. Keep the copies on this device instead.');
  if (Object.keys(s.retiredOut || {}).length) return res('Combining hasn’t finished uploading yet. Try again once everything has synced, or keep the copies on this device.');
  const r = await unsyncedReport();
  const n = r.pending + r.deletes;
  if (r.unreadable.length) return res(`${r.unreadable.join(', ')} can’t be read on this device, so it isn’t known what would be lost. Keep the copies on this device instead.`);
  if (n) return res(`${n.toLocaleString()} change${n === 1 ? '' : 's'} on this device ${n === 1 ? 'hasn’t' : 'haven’t'} been uploaded yet${s.offline || navigator.onLine === false ? ' (you’re offline)' : ''}. Removing now would lose ${n === 1 ? 'it' : 'them'}. Try again once everything has synced, or keep the copies on this device.`);
  const stuck = [];
  if (r.tooLarge) stuck.push(`${r.tooLarge.toLocaleString()} item${r.tooLarge === 1 ? ' is' : 's are'} too large to sync`);
  if (r.refused) stuck.push(`${r.refused.toLocaleString()} item${r.refused === 1 ? ' was' : 's were'} refused by the server`);
  if (r.refusedDeletes) stuck.push(`${r.refusedDeletes === 1 ? 'a deletion was' : `${r.refusedDeletes} profile deletions were`} refused by the server`);
  if (stuck.length) {
    const one = r.tooLarge + r.refused + r.refusedDeletes === 1;
    const text = `${stuck.join(', ')}. ${one ? 'It isn’t' : 'They aren’t'} in the account, so removing now would lose ${one ? 'it' : 'them'}. Keep the copies on this device instead.`;
    return res(text[0].toUpperCase() + text.slice(1));
  }
  // Photos of these profiles' tasks that are on this device but not (yet) in the account. Asked of the server each time (not a
  // cached answer); when it can't be asked, every such photo counts. They are a warning, not a refusal: the person may remove anyway.
  return res(null, await F.unsyncedPhotos());
}
const coversAll = (ids, lose) => { const ok = new Set(Array.isArray(lose) ? lose : []); return (ids || []).every((id) => ok.has(id)); };
const photosWarning = (c) => `${c.photos.toLocaleString()} photo${c.photos === 1 ? ' hasn’t' : 's haven’t'} synced and will be lost.`;
/**
 * Before "Remove from this device": sync (records, then photos), then report what would be lost. Resolves null (safe), a string
 * (a reason it can't be done) or { photos, ids, text }: photos that haven't synced (the person may "Remove anyway": signOut's `lose`).
 */
export async function checkRemove() {
  if (isSignedIn()) {
    await syncNow().catch(() => false);
    await F.runFilePass({ uploadOnly: true }).catch(() => {});
  }
  const c = await removeCheck();
  if (c.blocker) return c.blocker;
  return c.photos ? { photos: c.photos, ids: c.ids, text: photosWarning(c) } : null;
}

/**
 * Sign out. remove = false: the account's profiles stay here as device-only profiles; each one's shadow
 * (with its pending outbox) and pending profile deletes are preserved for this account, so signing in
 * to it again resumes them (normal diff and latest edit wins; see resumeKept).
 * remove = true: they're removed from this device – only when everything is uploaded, otherwise
 * nothing happens and { ok: false, reason } comes back. Account data is never touched.
 */
export async function signOut({ remove = false, lose = null } = {}) {
  // Other people's profiles (households): every space is synced first; what still can't be sent is lost with the copies
  // (the UI asks first: household.js signOutCheck).
  if (!remove && isSignedIn() && !readState().signingOut && (await HH.hasLocalData().catch(() => false))) await syncNow().catch(() => false);
  if (remove) {
    const why = await checkRemove();
    if (typeof why === 'string') return { ok: false, reason: why };
    if (why && !coversAll(why.ids, lose)) return { ok: false, reason: why.text, warn: { photos: why.photos, ids: why.ids } };
  }
  const s = patchState({ signingOut: true });
  epoch++;
  clearTimeout(debounceTimer); clearTimeout(retryTimer);
  const ids = [...(s.synced || [])];
  let blocked = null, removed = false;
  const cleanup = async () => {
    if (s.token) await api('POST', '/api/account/logout', logoutBody(), { token: s.token }).catch(() => {});
    if (!remove) pres = await preserveForAccount(readState());
    await clearShadows();
    await C.clearKeys().catch(() => {});
    await HH.wipeLocal().catch(() => {});
    // Household pushes: the service worker's keys go (nobody else can read them) and this device is untied from the account
    // (the logout call above does it on the server; the mark makes the next account tie it again).
    await setHouseholdKeys(null).catch(() => {});
    // The notification inbox (#170) goes with the removed profile, as Erase this device does.
    if (remove) await new Promise((res) => { try { const r = indexedDB.deleteDatabase('dailyTracker-notifs'); const t = setTimeout(res, 2500); r.onsuccess = r.onerror = () => { clearTimeout(t); res(); }; } catch { res(); } });
    try { localStorage.removeItem('dailyTracker:watchDevice'); localStorage.removeItem('dailyTracker:watchSent'); localStorage.removeItem('dailyTracker:watchOut'); } catch { /* ignore */ }
  };
  const finish = async () => {
    if (remove) {
      // Checked again while holding the lock: an edit or photo may have landed since. Only what the person agreed to lose goes.
      const c = await removeCheck();
      if (c.blocker) { blocked = { reason: c.blocker }; return; }
      if (!coversAll(c.ids, lose)) { blocked = { reason: photosWarning(c), warn: { photos: c.photos, ids: c.ids } }; return; }
      await F.stopFiles(); // photo transfers stop before their per-account state is cleared
      // The last look, right before the profiles go: a new edit or photo from another tab refuses. The profiles' stored text is
      // snapshotted before the report and compared (synchronously, with no await before the removal) so an edit that lands
      // while the report runs is caught too. The logout call and shadow cleanup come after the removal (cleanup()).
      const rawNow = () => [localStorage.getItem('dailyTracker:profiles'), ...ids.map((id) => localStorage.getItem('dailyTracker:data:' + id))].join('\u0001');
      const snap = rawNow();
      const last = await unsyncedReport();
      const seen = new Set(c.seen);
      const fresh = (await F.localPhotoIds()).filter((id) => !seen.has(id));
      if (last.pending || last.deletes || last.unreadable.length || last.tooLarge || last.refused || last.refusedDeletes || fresh.length || rawNow() !== snap) {
        blocked = { reason: 'Something changed on this device while signing out (a new edit or photo). Nothing was removed. Try again.' };
        return;
      }
      for (const id of ids) if (removeProfileLocal(id)) deleteProfileFiles(id);
      removed = true;
    } else await F.stopFiles();
    await cleanup();
  };
  let pres = { kept: {}, keptDeletes: {} };
  try { await withLock(finish); } catch {
    if (remove && !removed) blocked = { reason: 'Another window is syncing. Try again in a moment.' };
    else { try { await F.stopFiles(); await cleanup(); } catch { /* ignore */ } }
  }
  if (blocked) { patchState({ signingOut: false }); epoch++; F.resumeFiles(); changed(); scheduleSync(0); return { ok: false, ...blocked }; }
  keysMem = null; flowKey = null; pendingUnlock = null; signinCtx = null; holdForUpdate = false; linkO.clear();
  ridCache = { keysRef: null, byK: new Map(), byRid: new Map() };
  const local = new Set(getProfiles().map((p) => p.id));
  const st = readState();
  // Keep: each synced profile is remembered as kept from this account, with its preserved shadow.
  const kept = { ...Object.fromEntries(Object.entries(st.kept || {}).filter(([id]) => local.has(id) && !ids.includes(id))), ...pres.kept };
  // #151: merge markers not pushed yet stay for this account (pushed after the kept copies resume when signing in to it again).
  const retiredOut = Object.fromEntries(Object.entries(st.retiredOut || {}).filter(([, o]) => o.a === st.accountId && kept[o.into] === st.accountId));
  writeState({ dev: s.dev || deviceId(), kept, keptDeletes: { ...(st.keptDeletes || {}), ...pres.keptDeletes }, ...(Object.keys(retiredOut).length ? { retiredOut } : {}) });
  if (remove) for (const id of ids) dropKept(id);
  changed();
  return { ok: true };
}

/** Delete the account (needs the password). Local copies stay as device-only profiles. */
export async function deleteAccount(password, { google = null } = {}) {
  const s = readState();
  let body;
  if (google) body = { google: { challengeId: google.challengeId, idToken: google.idToken } };
  else body = { authKey: await authKeyOf(password) };
  try { await authed('DELETE', '/api/account', body); } catch (e) { throw new Error(e.status === 403 ? (google ? 'That Google account isn’t linked to this account.' : 'Wrong password') : googleError(e)); }
  await signOut({ remove: false });
  // The account is gone: its copies are plain device-only profiles (nothing to resume).
  const st = readState();
  const gone = Object.keys(st.kept || {}).filter((id) => st.kept[id] === s.accountId);
  const goneDel = Object.keys(st.keptDeletes || {}).filter((id) => st.keptDeletes[id]?.a === s.accountId);
  patchState({ kept: Object.fromEntries(Object.entries(st.kept || {}).filter(([id]) => !gone.includes(id))), keptDeletes: Object.fromEntries(Object.entries(st.keptDeletes || {}).filter(([id]) => !goneDel.includes(id))) });
  for (const id of [...gone, ...goneDel]) await dropKept(id);
}

// ---------- for photo sync (js/fileSync.js) ----------
/**
 * The signed-in session for a photo pass: { accountId, token, keys, epoch } or null.
 * `check`: for the read-only "is every photo uploaded?" check, which signOut({ remove }) repeats while
 * already signing out; without it that check couldn't ask the server and counted every photo as pending.
 */
export async function fileContext({ check = false } = {}) {
  const s = readState();
  if (!s.token || s.locked || s.paused || (s.signingOut && !check) || !s.accountId) return null;
  const my = epoch, token = s.token;
  const keys = await getKeys();
  if (!keys || my !== epoch || readState().token !== token) return null;
  // Photos and epochs (households): the own keyring's current epoch (the highest a pull reported) and the keys of every
  // epoch this device holds, newest first (epoch 0 = the account's own keys).
  const cur = s.hh?.maxSeen?.[s.accountId] || 0;
  const epochs = [];
  if (cur > 0) {
    const kr = await C.loadKeyring(s.accountId).catch(() => null);
    for (const e of Object.keys(kr?.epochs || {}).map(Number).filter((e) => e > 0 && e <= cur).sort((a, b) => b - a)) epochs.push({ e, keys: kr.epochs[e] });
  }
  epochs.push({ e: 0, keys });
  return { accountId: s.accountId, token, keys, epoch: my, check, cur, epochs };
}
/** Is that session still the current one (no sign-out / account switch / expiry since)? A check context survives "signing out". */
export function fileAlive(fc) {
  const s = readState();
  return !!fc && fc.epoch === epoch && s.token === fc.token && s.accountId === fc.accountId && (!s.signingOut || !!fc.check);
}
/** A signed-in call for photo transfers (raw text bodies for chunks, a longer timeout). */
export function fileCall(fc, method, path, body, opts = {}) {
  if (!fileAlive(fc)) return Promise.reject(new SyncError(401, 'Not signed in'));
  return authed(method, path, body, { timeout: 90000, ...opts });
}
/**
 * Photos the synced profiles' tasks refer to: [{ pid, taskId, id, uploaded }], one per (pid, id).
 * `uploaded`: the task's record is in the account as it is now (its photos may be uploaded then).
 */
export async function photoRefs() {
  const s = readState();
  const out = [];
  for (const prof of syncedProfiles(s)) {
    if (!prof.data) continue;
    let sh = {};
    try { sh = await loadShadow(prof.pid); } catch { sh = {}; }
    const seen = new Set();
    for (const t of prof.data.tasks || []) {
      if (!t.attachments?.length) continue;
      const e = sh[`${prof.pid}/task/${t.id}`];
      const uploaded = !!e && e[3] === 0 && e[0] === hashOf(t);
      for (const a of t.attachments) {
        if (seen.has(a.id)) { if (uploaded) out.find((r) => r.pid === prof.pid && r.id === a.id).uploaded = true; continue; }
        seen.add(a.id);
        out.push({ pid: prof.pid, taskId: t.id, id: a.id, uploaded, rec: e ? String(e[0]) : '' });
      }
    }
  }
  return out;
}
/**
 * May a photo file in the account be deleted for not being referenced? Only when this device knows
 * every record the account has and has nothing of its own still to upload (SYNC.md › Phase 2):
 * signed in and unlocked, a full pull completed and nothing skipped, the last cycle just succeeded,
 * no pending edits / profile deletes / merges / rebuilds / resumed or kept copies of this account,
 * nothing set aside (too large / refused), every account profile on this device, synced and
 * readable, and every profile on this device readable.
 */
export async function gcReady() {
  const s = readState();
  if (!s.token || s.locked || s.paused || s.signingOut || s.expired || !s.pulled || s.full || s.skipped || s.behind || behindMem || s.error || s.offline) return false;
  if (!s.lastOk || Date.now() - s.lastOk > 5 * 60000) return false;
  const any = (o) => Object.keys(o || {}).length > 0;
  if (any(s.deletes) || any(s.merge) || any(s.fresh) || any(s.waitReadable) || any(s.resumed) || any(s.retiredOut) || any(s.metaRepair)) return false;
  if (Object.values(s.kept || {}).includes(s.accountId) || Object.values(s.keptDeletes || {}).some((x) => x?.a === s.accountId)) return false;
  const local = getProfiles();
  if (local.some((p) => !readProfileState(p.id))) return false;
  const synced = new Set(s.synced || []);
  const localIds = new Set(local.map((p) => p.id));
  for (const [pid, name] of Object.entries(s.known || {})) if (name !== null && (!synced.has(pid) || !localIds.has(pid))) return false;
  for (const pid of synced) if (!localIds.has(pid)) return false;
  const r = await unsyncedReport();
  return !r.pending && !r.deletes && !r.tooLarge && !r.refused && !r.refusedDeletes && !r.unreadable.length;
}

// ---------- for households (js/household.js) ----------
/** Internals household.js builds on (not for the UI). */
export const hhInternals = {
  api, authed, householdWatchApi, householdRemindApi, householdThanksApi, getKeys, keyOnHand, verifiedDataKey, deviceId, readState, patchState, changed, withLock,
  editTime: (prevT) => nextT([null, prevT || 0]), serverNow: () => Math.round(serverNow()), epochKeysOf, newer,
  applyRecords, emptyBase, ownerWritable, aborted: (e) => e instanceof Aborted, authKeyOf,
};

/** The combine notes were shown (js/combineUi.js). */
export function clearCombineNotes() { if ((readState().combineNotes || []).length) patchState({ combineNotes: [] }); }
// ---------- one profile per account (#151): the sync side of js/combine.js ----------
const SEED_KINDS = new Set(['task', 'habit', 'ex', 'wo', 'log', 'auto', 'btick']);
CB.setCombineSync({
  info(pid) {
    const s = readState();
    const synced = !!s.accountId && (s.synced || []).includes(pid);
    return { synced, deviceOnly: accountsAvailable() && !synced, kept: !synced && !!(s.kept || {})[pid] };
  },
  accountId: () => readState().accountId || null,
  /** Why combining these profiles isn't possible right now (plain words), or null. */
  blocked(ids) {
    const s = readState();
    const syncedHere = ids.filter((id) => s.accountId && (s.synced || []).includes(id));
    if (!s.token || !s.accountId) {
      if (ids.some((id) => (s.kept || {})[id])) return 'Sign in to combine a profile kept from your account.';
      return null;
    }
    if (ids.some((id) => (s.kept || {})[id] && !syncedHere.includes(id))) return 'Sign in to combine a profile kept from your account.';
    if (!syncedHere.length) return null;
    if (navigator.onLine === false || s.offline) return 'You’re offline. Combining needs a connection to your account.';
    if (s.locked) return 'Finish signing in on this device first.';
    if (s.paused) return 'Update the app first: another device uses a newer version.';
    if (!s.pulled || s.full) return 'Your account hasn’t finished downloading yet. Try again once it has synced.';
    const busy = (o) => ids.some((id) => (o || {})[id]);
    if (busy(s.fresh) || busy(s.merge) || busy(s.waitReadable) || Object.keys(s.deletes || {}).length) return 'Your account is still syncing. Try again in a moment.';
    if (Object.keys(s.retiredOut || {}).length) return 'Combining hasn’t finished uploading yet. Try again in a moment.';
    const c = s.combineSeen?.v;
    if (c && c.state === 'started' && c.by !== deviceId() && Date.now() - (c.at || 0) < 3600000) return 'Your profiles are being combined on another device.';
    return null;
  },
  syncNow: () => syncNow(),
  locked: (fn) => withLock(fn),
  keptOf: (ids) => Object.fromEntries(ids.filter((id) => (readState().kept || {})[id]).map((id) => [id, readState().kept[id]])),
  /** Edits not yet in the shadows are recorded (inside the lock), then copies of the synced participants' shadows. */
  async prepare(ids) {
    const s = readState();
    const dev = deviceId();
    const shadows = await loadShadows(s);
    const touched = diffAll(s, shadows, dev);
    for (const pid of touched) await saveShadow(pid, shadows.get(pid));
    const out = {};
    for (const pid of ids) if ((s.synced || []).includes(pid)) out[pid] = JSON.parse(JSON.stringify(shadows.get(pid) || {}));
    // The intent (account-private; owners never see it), so other devices wait.
    const v = { id: null, by: dev, at: Date.now(), target: null, sources: ids, state: 'started' };
    const rec = { v, t: nextT([null, s.combineIntent?.t || 0]), dev };
    patchState({ combineIntent: rec, combineIntentOut: rec });
    return out;
  },
  /** The target's shadow seeded with the moved records' own times (SYNC.md › The combining device › Write). */
  async seed(state, snap, plan) {
    const T = state.target;
    const dev = deviceId();
    const sh = JSON.parse(JSON.stringify(snap.shadows?.[T] || {}));
    const meta = plan.meta ? { ...snap.profiles.find((x) => x.id === T).meta, ...plan.meta } : snap.profiles.find((x) => x.id === T).meta;
    const flat = flatten(T, meta, plan.data);
    for (const P of state.sources) {
      if (!state.synced.includes(P)) continue;
      const m = plan.markers[P];
      for (const [k0, e] of Object.entries(snap.shadows?.[P] || {})) {
        const kind = parseKey(k0)?.kind;
        if (!SEED_KINDS.has(kind)) continue;
        const k = CB.redirectKey(P, m, k0);
        if (!k || (sh[k] && sh[k][0] !== null)) continue;
        // T has a tombstone for it (deleted after an Undo, then combined again): a fresh time, so the copy beats it.
        if (flat.has(k)) sh[k] = sh[k] ? [hashOf(flat.get(k)), Math.max(e[1], sh[k][1]) + 1, dev, 1] : [hashOf(flat.get(k)), e[1], e[2], 1]; // just past the tombstone, not 'now': an offline edit made later still wins (QA N1)
        else if (e[0] === null && !sh[k]) sh[k] = [null, e[1], e[2], 1];
      }
    }
    await saveShadow(T, sh);
  },
  /** A write that was given up: T's shadow back to the snapshot's copy (nothing was pushed: the gate holds sync). */
  async unseed(state, snap) {
    if (snap.shadows?.[state.target]) await saveShadow(state.target, JSON.parse(JSON.stringify(snap.shadows[state.target])));
  },
  /** The synchronous sync-state step of the write (with commitCombine). */
  written(state, plan, snap) {
    const s = readState();
    if (!s.accountId || s.accountId !== state.accountId) return;
    const dev = deviceId();
    const out = { ...(s.retiredOut || {}) }, merged = { ...(s.merged || {}) }, known = { ...(s.known || {}) };
    for (const P of state.sources) {
      if (!state.synced.includes(P)) continue;
      const meta = snap.profiles.find((x) => x.id === P).meta;
      const mt = snap.shadows?.[P]?.[`${P}/meta`]?.[1] || 0;
      out[P] = { into: state.target, marker: plan.markers[P], mt, a: s.accountId, name: meta.name, avatar: meta.avatar };
      merged[P] = { m: plan.markers[P], t: 0, dev, name: meta.name, avatar: meta.avatar };
      known[P] = null;
    }
    const intent = s.combineIntent ? { v: { ...s.combineIntent.v, id: state.id, target: state.target, sources: state.sources }, t: nextT([null, s.combineIntent.t]), dev } : null;
    patchState((x) => ({
      synced: (x.synced || []).filter((id) => !state.sources.includes(id)),
      kept: Object.fromEntries(Object.entries(x.kept || {}).filter(([id]) => id !== state.target && !state.sources.includes(id))),
      retiredOut: out, merged, known,
      ...(intent ? { combineIntent: intent, combineIntentOut: intent } : {}),
    }));
    changed();
  },
  async finish(state) {
    for (const P of [state.target, ...state.sources]) await dropKept(P);
    for (const P of state.sources) await dropShadow(P);
    const s = readState();
    if (!Object.values(s.retiredOut || {}).some((o) => o.marker.id === state.id)) CB.markDone(state.id);
  },
  /** Undo (SYNC.md › Undo): T keeps its shadow (the next diff reverts), sources get their snapshot shadows back. */
  async undo(state, snap) {
    const s = readState();
    if (!s.accountId || s.accountId !== state.accountId) return;
    const T = state.target;
    const sh = await loadShadow(T).catch(() => ({}));
    const before = snap.shadows?.[T] || {};
    for (const [k, e] of Object.entries(sh)) if (e[3] === 1 && !before[k] && !k.endsWith('/meta')) {
      // Seeded and never uploaded: just forgotten. Uploaded already (pending 0): the next diff tombstones it.
      delete sh[k];
    }
    await saveShadow(T, sh);
    const dev = deviceId();
    const out = { ...(s.retiredOut || {}) }, merged = { ...(s.merged || {}) }, known = { ...(s.known || {}) };
    const back = [];
    for (const P of state.sources) {
      if (!state.synced.includes(P)) continue;
      const psh = JSON.parse(JSON.stringify(snap.shadows?.[P] || {}));
      const pushedAt = !out[P] && merged[P] ? merged[P].t : 0;
      if (pushedAt) { const k = `${P}/meta`; const meta = snap.profiles.find((x) => x.id === P).meta; psh[k] = [hashOf({ name: meta.name, avatar: meta.avatar }), Math.max(Math.round(serverNow()), pushedAt + 1), dev, 1]; }
      await saveShadow(P, psh);
      delete out[P]; delete merged[P];
      known[P] = snap.profiles.find((x) => x.id === P).meta.name;
      back.push(P);
    }
    const intent = s.combineIntent ? { v: { ...s.combineIntent.v, state: 'undone' }, t: nextT([null, s.combineIntent.t]), dev } : null;
    patchState((x) => ({ synced: [...new Set([...(x.synced || []), ...back])], retiredOut: out, merged, known, ...(intent ? { combineIntent: intent, combineIntentOut: intent } : {}) }));
    changed();
  },
  after: () => { changed(); scheduleSync(0); F.scheduleFilePass(1000); },
  /** A combine that was prepared but not written: the intent says so (other devices stop waiting). */
  abort() {
    const s = readState();
    if (s.combineIntent?.v?.state !== 'started' || s.combineIntent.v.by !== deviceId()) return;
    const rec = { v: { ...s.combineIntent.v, state: 'undone' }, t: nextT([null, s.combineIntent.t]), dev: deviceId() };
    patchState({ combineIntent: rec, combineIntentOut: rec });
  },
});

// ---------- wiring ----------
let started = false;
export function initSync() {
  if (started) return;
  started = true;
  deviceId();
  const s = readState();
  if (s.paused && s.paused.sv <= SCHEMA_VERSION) patchState({ paused: null });
  if (s.signingOut) signOut({ remove: false }); // a sign-out interrupted by a reload: finish it
  subscribe((st, info = {}) => { if (!info.remote) scheduleSync(); });
  window.addEventListener('online', () => { patchState({ offline: false }); scheduleSync(0); F.scheduleFilePass(1000); });
  window.addEventListener('offline', () => changed());
  // Shown: sync. Hidden: sync now too, so edits are timestamped (and sent) before the app may be closed.
  document.addEventListener('visibilitychange', () => { if (isSignedIn()) syncNow().catch(() => {}); });
  window.addEventListener('storage', (e) => { if (e.key === STATE_KEY) { keysMem = null; changed(); } });
  setInterval(() => { if (document.visibilityState === 'visible') scheduleSync(0); }, EVERY_MS);
  scheduleSync(300);
}
