// Account management: create, sign in, sign out, delete.
import { deleteProfileFiles } from '../attachments.js';
import { disablePush } from '../push.js';
import { getProfiles, hashOf, removeProfileLocal } from '../store.js';
import { setHouseholdKeys } from '../pushKey.js';
import * as C from '../syncCrypto.js';
import * as F from '../fileSync.js';
import * as HH from '../household.js';
import { changed, deviceId, isSignedIn, logoutBody, patchState, readState, writeState } from './state.js';
import { api, authed, plainError } from './api.js';
import { flatten } from './flatten.js';
import { clearShadows, dropKept, loadShadow, set_ridCache } from './shadows.js';
import { debounceTimer, epoch, preserveForAccount, retryTimer, scheduleSync, set_epoch, set_keysMem, syncNow, syncedProfiles, withLock } from './cycle.js';
import { set_flowKey } from './status.js';
import { finishSetup } from './keys.js';
import { noteSalt } from './approveWrap.js';
import { set_holdForUpdate, set_signinCtx } from './signIn.js';
import { authKeyOf, set_pendingUnlock } from './passkeys.js';
import { googleError } from './google.js';
import { linkO } from './approve.js';

// ---------- account management ----------
export async function accountInfo() {
  let r;
  try { r = await authed('GET', '/api/account'); } catch (e) { throw new Error(plainError(e)); }
  if (r && typeof r.invited === 'boolean' && r.invited !== !!readState().invited) patchState({ invited: r.invited });
  if (r && typeof r.username === 'string' && r.username && r.username !== readState().username) patchState({ username: r.username });
  if (r && r.displayName !== undefined && !readState().pendingDisplayName && (r.displayName || null) !== (readState().displayName || null)) patchState({ displayName: r.displayName || null });
  if (r) await noteSalt(r.pwSalt, r.kdf);
  // Finished on another device (another unlock is in the account): nothing is pending here any more.
  if (r && readState().setupPending && (r.passphrase === true || r.hasPassword === true || (r.passkeys || []).some((k) => k.prf))) await finishSetup();
  return r;
}
export async function signOutDevice(id) {
  try { return await authed('DELETE', '/api/account/session/' + encodeURIComponent(id)); } catch (e) { throw new Error(plainError(e)); }
}

/** Set when the owner removed this account; read by the one-time notice (js/ownServer.js). */
export const REMOVED_KEY = 'dailyTracker:accountRemoved';
let removing = false;
/**
 * 410 ACCOUNT_REMOVED: synced profiles become device-only (nothing local is ever deleted). Sync and closed-app
 * reminders go off; local reminders keep working. A one-time notice is left for the UI.
 */
export function accountRemoved() {
  if (removing) return;
  removing = true;
  HH.sessionGone();
  const { accountId, username } = readState();
  patchState({ token: null, expired: true });
  set_epoch(epoch + 1);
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

/** Session gone (401): signed out, everything kept so signing in again carries on. */
export function sessionEnded() {
  HH.sessionGone(); // another person's open profile is closed (no edits are queued without a session)
  patchState({ token: null, expired: true });
  set_epoch(epoch + 1);
  changed();
}

/** { pending, tooLarge, unreadable: [names], deletes }. Compares each synced profile with its shadow, so undiffed edits count. */
export async function unsyncedReport() {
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
 * { blocker, photos, ids, seen }: blocker is a reason it can't be done (null when it can); photos/ids are
 * photos here that aren't in the account (the "will be lost" warning); seen is every photo of those profiles here.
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
  // Asked of the server each time; when it can't be asked, every such photo counts. A warning, not a refusal.
  return res(null, await F.unsyncedPhotos());
}
const coversAll = (ids, lose) => { const ok = new Set(Array.isArray(lose) ? lose : []); return (ids || []).every((id) => ok.has(id)); };
const photosWarning = (c) => `${c.photos.toLocaleString()} photo${c.photos === 1 ? ' hasn’t' : 's haven’t'} synced and will be lost.`;
/**
 * Sync records then photos, then report: null (safe), a string (a reason it can't be done), or { photos, ids, text }
 * (unsynced photos; the person may "Remove anyway": signOut's `lose`).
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
 * remove = false: profiles stay as device-only copies with their shadows, outbox and pending deletes preserved for
 * this account, so signing in again resumes them. remove = true: removed only when everything is uploaded, else
 * { ok: false, reason }. Account data is never touched.
 */
export async function signOut({ remove = false, lose = null } = {}) {
  // Other people's profiles: every space syncs first; what still can't be sent is lost with the copies (the UI asks first).
  if (!remove && isSignedIn() && !readState().signingOut && (await HH.hasLocalData().catch(() => false))) await syncNow().catch(() => false);
  if (remove) {
    const why = await checkRemove();
    if (typeof why === 'string') return { ok: false, reason: why };
    if (why && !coversAll(why.ids, lose)) return { ok: false, reason: why.text, warn: { photos: why.photos, ids: why.ids } };
  }
  const s = patchState({ signingOut: true });
  set_epoch(epoch + 1);
  clearTimeout(debounceTimer); clearTimeout(retryTimer);
  const ids = [...(s.synced || [])];
  let blocked = null, removed = false;
  const cleanup = async () => {
    if (s.token) await api('POST', '/api/account/logout', logoutBody(), { token: s.token }).catch(() => {});
    if (!remove) pres = await preserveForAccount(readState());
    await clearShadows();
    await C.clearKeys().catch(() => {});
    await HH.wipeLocal().catch(() => {});
    // The service worker's household push keys go, and the mark makes the next account tie this device again.
    await setHouseholdKeys(null).catch(() => {});
    // The notification inbox goes with the removed profile, as Erase this device does.
    if (remove) await new Promise((res) => { try { const r = indexedDB.deleteDatabase('dailyTracker-notifs'); const t = setTimeout(res, 2500); r.onsuccess = r.onerror = () => { clearTimeout(t); res(); }; } catch { res(); } });
    try { localStorage.removeItem('dailyTracker:watchDevice'); localStorage.removeItem('dailyTracker:watchDeviceErr'); localStorage.removeItem('dailyTracker:watchSent'); localStorage.removeItem('dailyTracker:watchOut'); } catch { /* ignore */ }
  };
  const finish = async () => {
    if (remove) {
      // Checked again under the lock: an edit or photo may have landed. Only what the person agreed to lose goes.
      const c = await removeCheck();
      if (c.blocker) { blocked = { reason: c.blocker }; return; }
      if (!coversAll(c.ids, lose)) { blocked = { reason: photosWarning(c), warn: { photos: c.photos, ids: c.ids } }; return; }
      await F.stopFiles(); // photo transfers stop before their per-account state is cleared
      // Last look right before removal: a new edit or photo from another tab refuses. Stored text is snapshotted before
      // the report and compared with no await before the removal. Logout and shadow cleanup come after (cleanup()).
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
  if (blocked) { patchState({ signingOut: false }); set_epoch(epoch + 1); F.resumeFiles(); changed(); scheduleSync(0); return { ok: false, ...blocked }; }
  set_keysMem(null); set_flowKey(null); set_pendingUnlock(null); set_signinCtx(null); set_holdForUpdate(false); linkO.clear();
  set_ridCache({ keysRef: null, byK: new Map(), byRid: new Map() });
  const local = new Set(getProfiles().map((p) => p.id));
  const st = readState();
  const kept = { ...Object.fromEntries(Object.entries(st.kept || {}).filter(([id]) => local.has(id) && !ids.includes(id))), ...pres.kept };
  // Unpushed merge markers stay for this account and go up after the kept copies resume.
  const retiredOut = Object.fromEntries(Object.entries(st.retiredOut || {}).filter(([, o]) => o.a === st.accountId && kept[o.into] === st.accountId));
  writeState({ dev: s.dev || deviceId(), kept, keptDeletes: { ...(st.keptDeletes || {}), ...pres.keptDeletes }, ...(Object.keys(retiredOut).length ? { retiredOut } : {}) });
  if (remove) for (const id of ids) dropKept(id);
  changed();
  return { ok: true };
}

/** Needs the password. Local copies stay as device-only profiles. */
export async function deleteAccount(password, { google = null } = {}) {
  const s = readState();
  let body;
  if (google) body = { google: { challengeId: google.challengeId, idToken: google.idToken } };
  else body = { authKey: await authKeyOf(password) };
  try { await authed('DELETE', '/api/account', body); } catch (e) { throw new Error(e.status === 403 ? (google ? 'That Google account isn’t linked to this account.' : 'Wrong password') : googleError(e)); }
  await signOut({ remove: false });
  const st = readState();
  const gone = Object.keys(st.kept || {}).filter((id) => st.kept[id] === s.accountId);
  const goneDel = Object.keys(st.keptDeletes || {}).filter((id) => st.keptDeletes[id]?.a === s.accountId);
  patchState({ kept: Object.fromEntries(Object.entries(st.kept || {}).filter(([id]) => !gone.includes(id))), keptDeletes: Object.fromEntries(Object.entries(st.keptDeletes || {}).filter(([id]) => !goneDel.includes(id))) });
  for (const id of [...gone, ...goneDel]) await dropKept(id);
}
