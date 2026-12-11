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

/** The session is gone (401): signed out, everything kept so signing in again carries on. */
export function sessionEnded() {
  HH.sessionGone(); // another person's open profile is closed (no edits are queued without a session)
  patchState({ token: null, expired: true });
  set_epoch(epoch + 1);
  changed();
}

/**
 * What on this device isn't in the account yet: { pending, tooLarge, unreadable: [names], deletes }.
 * Compares every synced profile with its shadow (so edits not yet diffed count too).
 */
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
  if (blocked) { patchState({ signingOut: false }); set_epoch(epoch + 1); F.resumeFiles(); changed(); scheduleSync(0); return { ok: false, ...blocked }; }
  set_keysMem(null); set_flowKey(null); set_pendingUnlock(null); set_signinCtx(null); set_holdForUpdate(false); linkO.clear();
  set_ridCache({ keysRef: null, byK: new Map(), byRid: new Map() });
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
