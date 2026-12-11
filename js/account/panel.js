// The Account panel: signed-out and signed-in views, name and picture, account details.
import { askPassword, busy } from '../acctUi.js';
import { avatarEl, openProfileEditor } from '../profiles.js';
import { biometric } from '../platform.js';
import { ctx } from '../ctx.js';
import { finishUpdateButton, openSecurityUpdate } from '../secUpdate.js';
import { getActiveProfile, getProfiles, readProfileForSync } from '../store.js';
import { h, openSheet, toast } from '../ui.js';
import { icon } from '../icons.js';
import { infoBtn } from '../info.js';
import { mountGoogle } from '../google.js';
import * as S from '../sync.js';
import { openUsername, syncOne, unlockForm } from './pages.js';
import { openCreate, openSignIn } from './flows.js';
import { openChangePassword, openDeleteAccount, openSignOut } from './manage.js';

// ---------------- The panel (Settings section and the Account sheet) ----------------
/** Settings › Account. null when no server is set up (the app stays fully local). */
export function accountSection({ deletable = false } = {}) {
  if (!S.accountsAvailable()) return null;
  return h('section.set-group.acct-group', { id: 'set-account' }, h('h2.set-title', 'Account'), h('div.card.set-card.acct-card', accountPanel({ deletable })));
}

/** "On this device only" label → this sheet. */
export function openAccountSheet() {
  const sheet = openSheet({ title: 'Account', content: h('div.acct-sheet', accountPanel({ onNavigate: () => sheet.close() })), cls: 'acct' });
  return sheet;
}

function accountPanel({ onNavigate = null, deletable = false } = {}) {
  const root = h('div.acct-panel');
  // Full render only when what's shown changes shape; otherwise just the status line (no refetch).
  const sig = () => { const s = S.syncState(); const st = S.syncStatus(); return JSON.stringify([S.hasAccount(), s.username, s.displayName || null, st?.kind === 'busy' ? 'ok' : st?.kind, s.synced, !!s.pulled, S.cantSyncNote(), getProfiles().map((p) => [p.id, p.name])]); };
  let last = null;
  const render = () => { last = sig(); root.replaceChildren(...(S.hasAccount() ? signedInView(render, deletable) : signedOutView(deletable))); };
  render();
  // Keep the status fresh while it's on screen.
  const off = S.onSyncChange(() => {
    if (!root.isConnected) { off(); return; }
    // Don't wipe what someone is typing (inline rename / unlock).
    if (root.contains(document.activeElement) && document.activeElement.matches('input, textarea')) return;
    if (sig() !== last) { render(); return; }
    const line = root.querySelector('.acct-status');
    const next = statusLine();
    if (line && next) line.replaceWith(next);
  });
  void onNavigate;
  return root;
}


function signedOutView(deletable = false) {
  // One "Sign in" entry (#141): the sign-in sheet holds every way in (passkey, Google, password, approval, recovery key).
  return [
    nameAndPicture(() => ctx.rerender(), { signedIn: false }),
    h('div.set-row.col',
      h('div.set-text',
        h('span.set-label', 'Sync across your devices', infoBtn('How sync works', ['An account keeps your data on a server so every device you sign in on shows the same data, and a lost phone loses nothing.', 'Your data is encrypted on your phone before it is uploaded: the server only holds scrambled data it can’t read. Your password (or a passkey, another signed-in device, or your recovery key) is what unlocks it.', 'Creating an account on this server needs an invite from its owner. You can also use your own free server (Settings › Advanced).'])),
        h('span.set-desc', 'One account for your household holds your data and keeps it the same on every device. It’s end-to-end encrypted: only your devices can read it.')),
      h('div.set-actions.acct-actions',
        h('button.btn.primary', { type: 'button', id: 'acct-signin', onclick: () => openSignIn() }, 'Sign in'),
        h('button.btn.secondary', { type: 'button', id: 'acct-create', onclick: () => openCreate() }, 'Create account')),
      h('button.link-btn.acct-link', { type: 'button', id: 'acct-have-invite', onclick: () => ctx.startInviteFlow?.({}) }, 'I have an invite code')),
  ].filter(Boolean);
}

function statusLine() {
  const st = S.syncTrouble(); // nothing about sync shows while it works (#159)
  if (!st || st.kind === 'cant') return null; // the details are in cantSyncLine()
  const kids = [h('span', st.text)];
  if (st.kind === 'update') kids.push(h('button.btn.primary.small', { type: 'button', onclick: () => location.reload() }, icon('refresh', { size: 16 }), 'Reload'));
  if (st.kind === 'paused') kids.push(finishUpdateButton(() => ctx.rerender?.()));
  // Not syncing: "Try again" retries (no standing button while it works).
  if (st.kind === 'error' || st.kind === 'offline') kids.push(h('button.btn.ghost.small', { type: 'button', id: 'acct-sync-retry', onclick: async (e) => { await busy(e.currentTarget, 'Trying…', null, () => S.syncNow()); ctx.rerender?.(); } }, icon('refresh', { size: 16 }), 'Try again'));
  return h(`p.acct-status.${st.kind}`, { role: 'status', 'aria-live': 'polite' }, ...kids);
}

/** What can't be uploaded (too large, refused by the server): it stays on this device only. */
function cantSyncLine() {
  const t = S.cantSyncNote();
  return t ? h('p.acct-cantsync', { role: 'status' }, t) : null;
}

function signedInView(rerender, deletable = false) {
  const st = S.syncStatus();
  const out = [];
  const info = cachedInfo();
  // #159: nothing sits above the profile row, and no sync button or "last synced" on this page. A warning block (above Sign out)
  // shows only when sync is NOT working: offline, error, paused, signed out, update the app, can't upload.
  const syncBlock = () => {
    const kids = [statusLine(), cantSyncLine(),
      info?.kdf === 1 && st?.kind !== 'paused' && st?.kind !== 'expired' && st?.kind !== 'locked' ? h('div.set-actions.acct-update-row', finishUpdateButton(rerender)) : null].filter(Boolean);
    return kids.length ? h('div.set-row.col.acct-syncblock', kids) : null;
  };
  if (st?.kind === 'expired') {
    { const b = syncBlock(); if (b) out.push(b); }
    out.push(h('div.set-actions.pad',
      h('button.btn.primary.small', { type: 'button', onclick: () => openSignIn({ username: S.syncState().username }) }, 'Sign in again'),
      h('button.btn.ghost.small', { type: 'button', onclick: () => openSignOut() }, 'Sign out')));
    return out;
  }
  if (st?.kind === 'locked') { const b = syncBlock(); if (b) out.push(b); out.push(unlockForm(rerender)); return out; }
  out.push(nameAndPicture(rerender));
  out.push(navRows(rerender));
  const sb = syncBlock();
  if (sb) out.push(sb);
  out.push(h('div.set-actions.pad.acct-bottom',
    h('button.btn.secondary.small', { type: 'button', onclick: () => openSignOut() }, icon('logOut', { size: 16 }), 'Sign out'),
    h('button.btn.danger-ghost.small', { type: 'button', onclick: () => openDeleteAccount() }, 'Delete account')));
  return out;
}

/** Username · Change and Change password (#142, #140). A password-less account (made with Google before 1.33): Choose a password. */
export function credentialsRow(rerender) {
  const s = S.syncState();
  const info = cachedInfo();
  const noPw = info?.hasPassword === false;
  return h('div.set-row.col.acct-block.acct-cred',
    h('div.acct-cred-line',
      h('div.set-text', h('span.set-label', 'Username'), h('span.set-desc', { id: 'acct-username' }, s.username || '')),
      h('button.btn.ghost.small', { type: 'button', id: 'acct-username-btn', onclick: () => openUsername(rerender) }, 'Change')),
    h('div.acct-cred-line',
      h('div.set-text', h('span.set-label', 'Password'), h('span.set-desc', noPw ? 'Not set yet' : 'Unlocks your data on new devices')),
      h('button.btn.ghost.small', { type: 'button', id: 'acct-pw-btn', onclick: () => (noPw || info?.kdf === 1 ? openUpdateFromSettings(rerender) : openChangePassword()) }, noPw ? 'Choose a password' : 'Change password')));
}
export async function openUpdateFromSettings(rerender) {
  const info = await S.accountInfo().catch((e) => { toast(e.message, { force: true }); return null; });
  if (info) openSecurityUpdate({ restart: !info.hasData, info, onDone: () => rerender() });
}

/** Name & picture (account = profile): your picture and name, the way to change them, and "Sync to account" when this device's data isn't in the account yet. */
function nameAndPicture(rerender, { signedIn = true } = {}) {
  const p = getActiveProfile();
  const synced = signedIn && S.isSynced(p.id);
  const readable = !!readProfileForSync(p.id);
  const avail = S.accountsAvailable();
  const err = h('p.form-error', { role: 'alert' });
  const s = S.syncState();
  const shown = signedIn ? (s.displayName || p.name) : p.name;
  const canSync = signedIn && !synced && readable && S.canSyncProfiles() && !getProfiles().some((x) => x.id !== p.id && S.isSynced(x.id));
  const waiting = signedIn && S.isSignedIn() && !s.locked && !s.pulled && !synced;
  return h('div.set-row.col.acct-block.acct-nameblock',
    h('div.acct-cred-line',
      avatarEl(p, 40),
      h('div.set-text', h('span.set-label', 'Name & picture'), h('span.set-desc', { id: 'acct-name' }, shown), signedIn && s.username ? h('span.set-desc.acct-handle', { id: 'acct-handle' }, `@${s.username}`) : null),
      h('button.btn.ghost.small', { type: 'button', id: 'acct-name-btn', onclick: () => openProfileEditor(p, { onDone: () => rerender() }) }, 'Change')),
    avail && signedIn && !synced ? h('div.acct-prof-local', h('span.device-only-tag', icon('phone', { size: 13 }), 'On this device only'), canSync ? h('button.btn.secondary.small', { type: 'button', onclick: () => syncOne(p, err, rerender) }, icon('cloud', { size: 16 }), 'Sync to account') : null) : null,
    waiting ? h('p.set-desc', 'Your account hasn’t finished downloading to this device yet. Once it has, you can add this device’s data to it.') : null,
    err);
}

/** Name & picture when no account server is set up (or nobody is signed in): the same row, no sync labels. */
export function profilesSection() {
  return h('section.set-group', h('h2.set-title', 'Name & picture'), h('div.card.set-card', nameAndPicture(() => ctx.rerender(), { signedIn: false })));
}

// Last account details answer, per account id (#142: matched on the id, not the username): every Settings re-render
// rebuilds the blocks below, and showing "Loading…" until the server answers made everything jump (flicker on iOS).
let infoCache = null; // { id, json, info }
export const cachedInfo = () => (infoCache && infoCache.id === S.syncState().accountId ? infoCache.info : null);
/** The last account details say this account has no password (made with Google before 1.33). */
export const noPassword = () => cachedInfo()?.hasPassword === false;

/**
 * Run `run(proof)` with no proof first; when the server answers "confirm it's you" (code NEED_PROOF), ask for the
 * password, or for an account without a password a fresh Google sign-in, and run it again with that.
 */
export async function withProof(btn, info, label, passwordText, googleText, run) {
  let need = false;
  const first = await busy(btn, label, null, async () => {
    try { return await run({}); } catch (e) { if (e?.code === 'NEED_PROOF') { need = true; return false; } throw e; }
  });
  if (first || !need) return !!first;
  if (info.hasPassword !== false) {
    const password = await askPassword(passwordText);
    if (!password) return false;
    return !!(await busy(btn, label, null, () => run({ password })));
  }
  return new Promise((resolve) => {
    let ok = false;
    const gslot = h('div.acct-google-slot', { id: 'google-slot-confirm', hidden: true, 'data-google-slot': 'confirm' });
    const sheet = openSheet({
      title: 'Confirm it’s you', cls: 'acct',
      content: [h('p.set-desc', googleText), gslot],
      footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel')],
      onClose: () => resolve(ok),
    });
    mountGoogle(gslot, { onToken: async (t) => { ok = !!(await run({ google: t })); sheet.close(); } });
  });
}

/**
 * Fetch the account details (sign-in methods, devices) and keep the cache fresh; `fill(info)` shows them. Only touches
 * the DOM when something changed; a change of the security state re-renders the whole page (the summary's update button).
 */
export function loadInfo(rerender, fill, onError) {
  const id = S.syncState().accountId;
  const cached = cachedInfo();
  if (cached) fill(cached);
  S.accountInfo().then((info) => {
    const json = JSON.stringify(info);
    const same = infoCache && infoCache.id === id && infoCache.json === json;
    const kdfChanged = infoCache?.info?.kdf !== info.kdf || infoCache?.info?.hasPassword !== info.hasPassword
      || (infoCache?.info?.displayName === undefined) !== (info.displayName === undefined); // the Name row (#150)
    infoCache = { id, json, info };
    if (!same || !cached) { if (kdfChanged && cached) rerender(); else fill(info); }
    else if (kdfChanged) rerender();
    if (!cached && (info.kdf === 1 || info.hasPassword === false || info.displayName === undefined)) rerender(); // the summary's "Finish the security update"; an older server hides the Name row (#150)
  }).catch((e) => { if (!cached) onError(e); });
}

/** One-line summary of the ways to sign in, from the cached details. */
function signInSummary(info) {
  if (!info) return 'Password, passkeys, recovery key';
  const parts = [info.hasPassword === false ? null : 'Password', (info.passkeys || []).length ? biometric().name === 'passkey' ? 'Passkey' : biometric().name : null, info.google ? 'Google' : null, info.recovery ? 'Recovery key' : null].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Choose a password';
}
function devicesSummary(info) {
  if (!info) return 'This device and others you sign in on';
  const n = (info.sessions || []).length - 1;
  return n <= 0 ? 'Only this device' : `This device and ${n} other${n === 1 ? '' : 's'}`;
}

/** A tappable row that opens an Account sub-page (a chevron like the other navigating rows in Settings). */
function navRow(id, label, route, summary) {
  const desc = h('span.set-desc', summary);
  const el = h('button.set-row.acct-nav', { type: 'button', id, onclick: () => ctx.go(route) },
    h('span.set-text', h('span.set-label', label), desc), icon('chevronRight', { size: 18 }));
  return { el, desc };
}
/** "Ways to sign in" and "Signed-in devices": one row each, with a summary that fills in when the details arrive. */
function navRows(rerender) {
  const a = navRow('acct-signin-row', 'Ways to sign in', 'settings/account/signin', signInSummary(cachedInfo()));
  const b = navRow('acct-devices-row', 'Signed-in devices', 'settings/account/devices', devicesSummary(cachedInfo()));
  loadInfo(rerender, (info) => { a.desc.textContent = signInSummary(info); b.desc.textContent = devicesSummary(info); }, () => {});
  return h('div.acct-navs', a.el, b.el);
}
