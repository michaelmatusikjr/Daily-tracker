// Settings › Account (SYNC.md › Client flows): create / sign in / passkeys / recovery, the profile picker, sign-in
// methods, username, password, devices, sign out and delete. The Security update is in js/secUpdate.js, approving
// devices in js/deviceLink.js. All text goes through h() (never innerHTML).
import { h, openSheet, toast, confirmDialog, choose } from './ui.js';
import { icon } from './icons.js';
import { getProfiles, getActiveProfile, updateProfile, readProfileForSync, removePlaceholderProfile, isFreshInstall, switchProfile, deleteProfile, addProfile, replaceState, readProfileState, profileHasContent } from './store.js';
import { pushConfig } from './push.js';
import { signInHint } from './ownServer.js';
import { infoBtn } from './info.js';
import { fmtDateShort, toKey } from './dates.js';
import * as S from './sync.js';
import { avatarEl, openProfileEditor } from './profiles.js';
import { photosOfProfiles, reassignProfileFiles, exportFiles } from './attachments.js';
import { ctx } from './ctx.js';
import { mountGoogle, googleConfigured } from './google.js';
import { biometric } from './platform.js';
import { field, pwInput, userInput, cap, busy, secretPicker, SECRET_WORD, askPassword, passkeyInfo, passkeyHint, confirmSkipRecovery, showRecoveryKey } from './acctUi.js';
import { openSecurityUpdate, setUpdateHooks, finishUpdateButton } from './secUpdate.js';
import * as HH from './household.js';
import { openApproveSignIn, approveBlock } from './deviceLink.js';
import { confirmSignOutLoss, acceptNow } from './householdUi.js';

const nameKey = (n) => String(n || '').trim().toLowerCase();
const dateOf = (ms) => (Number.isFinite(ms) ? fmtDateShort(toKey(new Date(ms))) : '');

// The passkey offer after a sign-in (#140): answered once per account and device.
const OFFER_KEY = 'dailyTracker:faceIdOffer'; // { accountId: 1 } once the post-sign-in offer was answered on this device
function offerAnswered(id) { try { return !!JSON.parse(localStorage.getItem(OFFER_KEY) || '{}')[id]; } catch { return false; } }
function rememberOffer() {
  const id = S.syncState().accountId;
  if (!id) return;
  try { const m = JSON.parse(localStorage.getItem(OFFER_KEY) || '{}'); m[id] = 1; localStorage.setItem(OFFER_KEY, JSON.stringify(m)); } catch { /* ignore */ }
}
/**
 * Offer "Add a passkey" after a sign-in only when: a platform authenticator; the data key on hand; not answered for this
 * account here; the session didn't start with a passkey; not unlocked by a passkey; and none of the account's passkeys
 * was registered or used on this device (SYNC.md › Client flows › Passkey offer).
 */
async function shouldOfferPasskey() {
  const s = S.syncState();
  if (!S.passkeysSupported() || S.unlockedWithPasskey() || s.via === 'passkey' || offerAnswered(s.accountId)) return false;
  if (!(await S.hasLocalKey())) return false;
  if (!(await S.platformAuthenticator())) return false;
  const mine = new Set(S.devicePasskeys());
  if (mine.size) {
    const info = await S.accountInfo().catch(() => null);
    if (!info || (info.passkeys || []).some((k) => mine.has(k.id))) return false;
  }
  return true;
}

let lastPasskeyPrf = false; // the passkey added in this sign-up unlocks the data (no warning when skipping the recovery key)
/** "Add a passkey?" (new accounts, and sign-ins that pass shouldOfferPasskey). */
async function offerPasskey() {
  rememberOffer();
  const yes = await confirmDialog('Add a passkey?', `Sign in on your devices without typing your password. ${biometric().hint}.`, { ok: 'Add a passkey' });
  if (!yes) { ctx.rerender?.(); return; }
  try {
    const r = await S.addPasskey({});
    lastPasskeyPrf = !!r.prf;
    toast(r.prf ? 'Passkey added' : 'Passkey added. New devices will ask for your password once.', { force: true, duration: 6000 });
  } catch (e) { toast(e.message, { force: true }); }
  ctx.rerender?.();
}

/** Ways to unlock a signed-in but locked device (passkey without PRF, or Google on a new device). */
function unlockModes() {
  const s = S.syncState();
  const lw = s.lockWith;
  if (!lw) return ['password', 'recovery'];
  return [...(lw.pw ? ['password'] : []), ...(lw.gp ? ['passphrase'] : []), 'recovery'];
}
function unlockText(modes) {
  const s = S.syncState();
  const first = SECRET_WORD[modes[0]];
  if (s.via === 'google' && s.lockWith?.prf && S.passkeysSupported()) return `Signed in with Google as ${s.username}. Unlock your encrypted data on this device with your passkey, or enter your ${first}.`;
  if (s.via === 'google') return `Signed in with Google as ${s.username}. Enter your ${first} once on this device to unlock your encrypted data.`;
  return `Signed in as ${s.username}. This passkey can’t unlock your encrypted data by itself, so enter your ${first} once on this device.`;
}
/** "Unlock with passkey" for a Google sign-in on a new device whose account has passkeys that unlock. */
function passkeyUnlockBtn(err, onOk, id = 'acct-unlock-faceid') {
  if (!S.syncState().lockWith?.prf || !S.passkeysSupported()) return null;
  return h('button.btn.primary.acct-faceid', { type: 'button', id, onclick: async (e) => {
    const r = await busy(e.currentTarget, 'Waiting…', err, () => S.unlockWithPasskey());
    if (r) onOk(r);
  } }, icon('key', { size: 16 }), biometric().unlock);
}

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
function credentialsRow(rerender) {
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
async function openUpdateFromSettings(rerender) {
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
const cachedInfo = () => (infoCache && infoCache.id === S.syncState().accountId ? infoCache.info : null);
/** The last account details say this account has no password (made with Google before 1.33). */
const noPassword = () => cachedInfo()?.hasPassword === false;

/**
 * Run `run(proof)` with no proof first; when the server answers "confirm it's you" (code NEED_PROOF), ask for the
 * password, or for an account without a password a fresh Google sign-in, and run it again with that.
 */
async function withProof(btn, info, label, passwordText, googleText, run) {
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
function loadInfo(rerender, fill, onError) {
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

/** Settings › Account › Ways to sign in (username, password, Google, passkeys, recovery key, approving devices). */
export function accountSignInPage() {
  const gate = subPageGate(); if (gate) return gate;
  const rerender = () => ctx.rerender();
  const box = h('div.acct-details');
  loadInfo(rerender, (info) => box.replaceChildren(methodsBlock(info, rerender)), (e) => box.replaceChildren(h('p.set-desc.pad', `Couldn’t load sign-in methods: ${e.message}`)));
  if (!box.firstChild) box.append(h('p.set-desc.pad', 'Loading sign-in methods…'));
  return h('section.set-group.acct-group', h('h2.set-title', 'Ways to sign in'), h('div.card.set-card.acct-card', credentialsRow(rerender), box));
}
/** Settings › Account › Signed-in devices. */
export function accountDevicesPage() {
  const gate = subPageGate(); if (gate) return gate;
  const rerender = () => ctx.rerender();
  const box = h('div.acct-details');
  loadInfo(rerender, (info) => box.replaceChildren(devicesBlock(info, rerender)), (e) => box.replaceChildren(h('p.set-desc.pad', `Couldn’t load your devices: ${e.message}`)));
  if (!box.firstChild) box.append(h('p.set-desc.pad', 'Loading devices…'));
  return h('section.set-group.acct-group', h('h2.set-title', 'Signed-in devices'), h('div.card.set-card.acct-card', box));
}
/** The sub-pages need a signed-in, unlocked account; otherwise point back to the Account page, which has the way in. */
function subPageGate() {
  const st = S.hasAccount() ? S.syncStatus() : null;
  if (S.hasAccount() && st?.kind !== 'expired' && st?.kind !== 'locked') return null;
  return h('section.set-group', h('div.card.set-card', h('p.set-desc.pad', S.hasAccount() ? 'Sign in again (or unlock) on the Account page first.' : 'You’re not signed in.')));
}

function methodsBlock(info, rerender) {
  const v2 = info.kdf !== undefined;
  const switched = info.kdf === 2 || !v2;
  const mine = new Set(S.devicePasskeys());
  const rows = [];
  // Google.
  if (info.google || googleConfigured()) {
    rows.push(h('li.acct-method', { 'data-method': 'google' },
      h('div.set-text', h('span', 'Google'), h('span.set-desc', info.google ? 'Connected: continue with Google to sign in' : 'Not connected')),
      info.google
        ? h('button.btn.ghost.small', { type: 'button', id: 'acct-google-remove', onclick: (e) => disconnectGoogle(e.currentTarget, info, rerender) }, 'Disconnect')
        : info.hasPassword !== false ? h('button.btn.ghost.small', { type: 'button', id: 'acct-google-add', onclick: () => connectGoogle(info, rerender) }, 'Connect') : null));
  }
  // Passkeys.
  const pkList = h('ul.acct-list.acct-passkey-list', { role: 'list' }, (info.passkeys || []).map((k) => h('li', { 'data-passkey': k.id },
    h('div.set-text', h('span', k.name), h('span.set-desc', `${k.prf ? 'Unlocks your data' : 'Sign-in only'} · added ${dateOf(k.createdAt)}`)),
    !k.prf && switched && mine.has(k.id) ? h('button.btn.ghost.small', { type: 'button', 'data-setup-unlock': k.id, onclick: async (e) => {
      const ok = await busy(e.currentTarget, 'Waiting…', null, async () => {
        if ((await S.hasLocalKey()) && S.freshSession()) { await S.setupPasskeyUnlock(k.id); return true; }
        const password = await askPassword('Enter your password to let this passkey unlock your data.');
        if (!password) return false;
        await S.setupPasskeyUnlock(k.id, { password }); return true;
      });
      if (ok) toast('This passkey now unlocks your data', { force: true });
      rerender();
    } }, 'Set up passkey unlock on this device') : null,
    h('button.btn.ghost.small', { type: 'button', 'aria-label': `Remove passkey ${k.name}`, onclick: (e) => removePasskeyFlow(e.currentTarget, k, info, rerender) }, 'Remove'))));
  const addBtn = S.passkeysSupported() ? h('button.btn.secondary.small', { type: 'button', id: 'acct-faceid-add', onclick: () => openAddPasskey(rerender) }, icon('key', { size: 16 }), 'Add a passkey') : null;
  rows.push(h('li.acct-method.col', { 'data-method': 'passkeys' },
    h('div.set-text', h('span', 'Passkeys', passkeyInfo()), info.passkeys?.length ? null : h('span.set-desc', 'None yet')),
    info.passkeys?.length ? pkList : null,
    addBtn ? h('div.set-actions', addBtn, passkeyHint()) : null));
  // Recovery key (#138: optional).
  if (v2) {
    rows.push(h('li.acct-method', { 'data-method': 'recovery' },
      h('div.set-text', h('span', 'Recovery key'), h('span.set-desc', info.recovery ? 'Saved' : 'None')),
      info.kdf === 2 ? h('div.set-actions',
        h('button.btn.ghost.small', { type: 'button', id: info.recovery ? 'acct-rec-replace' : 'acct-rec-add', onclick: () => recoveryFlow({ replace: !!info.recovery, info, rerender }) }, info.recovery ? 'Replace' : 'Add a recovery key'),
        info.recovery ? h('button.btn.ghost.small', { type: 'button', id: 'acct-rec-remove', onclick: (e) => removeRecoveryFlow(e.currentTarget, info, rerender) }, 'Remove') : null) : null));
    // This device can approve new devices.
    rows.push(h('li.acct-method.col', { 'data-method': 'approve' }, approveBlock(rerender)));
  }
  // The old passphrase, only while one exists (it goes with the Security update).
  if (info.passphrase) rows.push(h('li.acct-method', { 'data-method': 'passphrase' }, h('div.set-text', h('span', 'Old passphrase'), h('span.set-desc', 'Replaced by your password'))));
  return h('div.set-row.col.acct-block.acct-methods', h('ul.acct-list.acct-method-list', { role: 'list' }, rows));
}

function devicesBlock(info, rerender) {
  return h('div.set-row.col.acct-block',
    h('span.set-label', 'Signed-in devices'),
    h('ul.acct-list.acct-devices', { role: 'list' }, info.sessions.map((d) => h('li',
      h('div.set-text', h('span', d.deviceName), h('span.set-desc', d.current ? 'This device' : `Last used ${dateOf(d.lastSeen)}`)),
      d.current ? null : h('button.btn.ghost.small', { type: 'button', 'aria-label': `Sign out ${d.deviceName}`, onclick: async () => {
        if (!(await confirmDialog(`Sign out ${d.deviceName}?`, 'That device stops syncing until someone signs in there again. Its data stays on it.', { ok: 'Sign out', danger: true }))) return;
        try { await S.signOutDevice(d.id); toast('Signed out that device', { force: true }); } catch (x) { toast(x.message, { force: true }); }
        rerender();
      } }, 'Sign out')))));
}

async function removePasskeyFlow(b, k, info, rerender) {
  // A legacy password-less account: its last unlock besides the recovery key (the server refuses it otherwise).
  const prfCount = (info.passkeys || []).filter((x) => x.prf).length;
  const last = k.prf && prfCount === 1 && info.hasPassword === false && info.passphrase === false;
  const lastText = `“${k.name}” is the only way besides your recovery key to unlock your data on a new device. Choose a password first to keep another way in.`;
  if (!(await confirmDialog(last ? 'Remove your only passkey?' : 'Remove this passkey?', last ? lastText : `“${k.name}” won’t sign in to your account any more.`, { ok: last ? 'Remove anyway' : 'Remove', danger: true }))) return;
  const ok = await withProof(b, info, 'Removing…', 'Enter your password to remove this passkey.', 'Continue with Google to remove this passkey.', async (proof) => {
    try { await S.removePasskey(k.id, { recoveryOnly: last, ...proof }); } catch (x) {
      if (x?.code !== 'LAST_UNLOCK') throw x;
      if (!(await confirmDialog('Remove your only passkey?', lastText, { ok: 'Remove anyway', danger: true }))) return false;
      await S.removePasskey(k.id, { recoveryOnly: true, ...proof });
    }
    return true;
  });
  if (ok) toast('Passkey removed', { force: true });
  rerender();
}

/** Connect Google: continue with Google only (#138; the password stays what unlocks the data). */
async function connectGoogle(info, rerender) {
  // Long after signing in the server wants the password first (asked before Google, so its one-time answer isn't wasted).
  const needPw = !S.freshSession() || !(await S.hasLocalKey());
  const password = needPw ? await askPassword('Enter your password to connect Google.') : null;
  if (needPw && !password) return;
  const gslot = h('div.acct-google-slot', { id: 'google-slot-link', hidden: true, 'data-google-slot': 'link' });
  const sheet = openSheet({
    title: 'Connect Google', cls: 'acct',
    content: [h('p.set-desc', 'Sign in with your Google account as well as your password. Your data stays end-to-end encrypted: Google never gets the key to it.'), gslot,
      navigator.onLine ? null : h('p.set-desc', 'You’re offline. Connecting Google needs a connection.')],
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel')],
  });
  mountGoogle(gslot, { onToken: async (t) => {
    await S.linkGoogle({ ...t, password });
    sheet.close();
    toast('Google connected. You can continue with Google to sign in.', { force: true, duration: 6000 });
    rerender();
  } });
  void info;
}

async function disconnectGoogle(b, info, rerender) {
  if (info.hasPassword === false) { toast('Choose a password first: without Google, it’s how you sign in.', { force: true, duration: 6000 }); return; }
  if (!(await confirmDialog('Disconnect Google?', 'You’ll sign in with your username and password (or a passkey). Your data isn’t changed.', { ok: 'Disconnect', danger: true }))) return;
  const ok = await withProof(b, info, 'Removing…', 'Enter your password to disconnect Google.', '', async (proof) => { await S.unlinkGoogle(proof); return true; });
  if (ok) toast('Google sign-in removed', { force: true });
  rerender();
}

/** Add or replace the recovery key: shown once, acknowledged, then sent (proof: a fresh session, else the password). */
async function recoveryFlow({ replace, info, rerender }) {
  if (replace && !(await confirmDialog('Replace your recovery key?', 'Your old recovery key will stop working.', { ok: 'Replace', danger: true }))) return;
  let password = null;
  if (!(await S.hasLocalKey())) {
    password = await askPassword('Enter your password to make a recovery key.');
    if (!password) return;
  }
  const text = S.makeRecoveryKey();
  const saved = await showRecoveryKey(text, { cancel: 'Cancel', onSaved: async () => {
    try { await S.addRecoveryKey({ text, password }); } catch (e) {
      if (e?.code !== 'NEED_PROOF' || password) throw e;
      password = await askPassword('Enter your password to save the recovery key.');
      if (!password) throw new Error('Saving the recovery key needs your password.');
      await S.addRecoveryKey({ text, password });
    }
  } });
  if (saved) toast(replace ? 'New recovery key saved. The old one no longer works.' : 'Recovery key saved', { force: true, duration: 6000 });
  void info;
  rerender();
}
async function removeRecoveryFlow(b, info, rerender) {
  const prf = (info.passkeys || []).some((k) => k.prf);
  if (!(await confirmDialog('Remove your recovery key?', prf ? 'It stops working. Your password and your passkeys still unlock your data.' : `It stops working. ${'If you forget your password and lose your recovery key, your data is permanently lost.'.replace('and lose your recovery key', 'with no recovery key')}`, { ok: 'Remove', danger: true }))) return;
  const ok = await withProof(b, info, 'Removing…', 'Enter your password to remove the recovery key.', '', async (proof) => { await S.removeRecoveryKey(proof); return true; });
  if (ok) toast('Recovery key removed', { force: true });
  rerender();
}

/** Set, change or clear the display name (#150): one field, no password. Household members see it; sign-in stays the username. */
/** Change the username (#142): the new name and the current password. */
function openUsername(rerender) {
  const info = cachedInfo();
  if (info?.kdf === 1) { toast('Finish the security update first: then you can change your username.', { force: true, duration: 6000 }); openUpdateFromSettings(rerender); return; }
  if (info && info.kdf === undefined) { toast('Your server needs an update before usernames can change.', { force: true, duration: 6000 }); return; }
  const user = userInput('');
  user.setAttribute('autofocus', '');
  user.setAttribute('aria-label', 'New username');
  const pw = pwInput('Current password');
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'button' }, 'Change username');
  const submit = async () => {
    if (!user.value.trim()) { err.textContent = 'Enter the new username.'; return; }
    if (!pw.value) { err.textContent = 'Enter your password.'; return; }
    const name = await busy(btn, 'Changing…', err, () => S.changeUsername({ username: user.value, password: pw.value }));
    if (!name) return;
    sheet.close();
    toast(`Your username is now ${name}. Use it to sign in.`, { force: true, duration: 6000 });
    rerender();
  };
  btn.onclick = submit;
  const sheet = openSheet({
    title: 'Change username', cls: 'acct',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); submit(); }, novalidate: true },
      h('p.set-desc', `Now: ${S.syncState().username}. Your other devices stay signed in and show the new name.`),
      field('New username', user, '3–40 letters, digits, dots, dashes or underscores.'), field('Current password', pw), err,
      h('button', { type: 'submit', hidden: true })),
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel'), btn],
  });
}

function unlockForm(rerender) {
  const modes = unlockModes();
  const pick = secretPicker(modes);
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary.small', { type: 'submit' }, 'Unlock');
  const form = h('form.set-row.col', { onsubmit: async (e) => {
    e.preventDefault();
    const r = await busy(btn, 'Unlocking…', err, () => S.unlock(pick.get()));
    if (r) { rerender(); afterUnlock(r); }
  } },
  h('span.set-desc', unlockText(modes)),
  passkeyUnlockBtn(err, (r) => { rerender(); signedIn(r); }, 'acct-unlock-faceid-inline'),
  pick.field, err, h('div.set-actions', btn, pick.links));
  return form;
}

async function syncOne(p, err, rerender) {
  if (!S.canSyncProfiles()) { err.textContent = 'Your account hasn’t finished downloading yet. Try again once it has synced.'; return; }
  if (!(await S.syncProfiles([p.id]))) { err.textContent = 'Your account hasn’t finished downloading yet. Try again once it has synced.'; return; }
  toast('Your data will sync to your account', { force: true }); rerender();
}


// ---------------- Flows ----------------
/**
 * Create account (also the invite wizard): optional Continue with Google, username, password + confirm, invite code or
 * register key → passkey offer → recovery key (optional) → picker. `ticket`: an unlinked Google sign-in's sign-up ticket
 * (Google is attached already). No passphrase anywhere (#138).
 */
function openCreate({ inviteCode = '', householdInvite = null, onCancel = null, ticket = null, note = null } = {}) {
  const user = userInput('');
  user.setAttribute('autofocus', '');
  const pw = pwInput('Password', 'new-password'), pw2 = pwInput('Confirm password', 'new-password');
  // With an invite code the server's register key is not needed (and never shared).
  const reg = inviteCode || householdInvite ? null : h('input.input', { type: 'password', autocomplete: 'off', spellcheck: false, 'aria-label': 'Register key', value: pushConfig().registerKey || '' });
  const inv = inviteCode || householdInvite ? null : h('input.input', { type: 'text', autocomplete: 'off', spellcheck: false, autocapitalize: 'characters', 'aria-label': 'Invite code or link', placeholder: 'Code, or a household invite link' });
  const regField = reg ? field('Register key', reg, 'The key of your server (the same one as for reminders).') : null;
  const invField = inv ? h('div', { hidden: true }, field('Invite code or link', inv)) : null;
  const useInvite = inv ? h('button.link-btn', { type: 'button', id: 'acct-use-invite', onclick: () => { const on = invField.hidden; invField.hidden = !on; regField.hidden = on; useInvite.textContent = on ? 'Use the register key instead' : 'I have an invite code'; } }, 'I have an invite code') : null;
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'button' }, 'Create account');
  let created = false;
  // Google as well as the password (1.8.0 servers): { challengeId, idToken } or { signupTicket }.
  let google = ticket ? { signupTicket: ticket } : null;
  const gslot = h('div.acct-google-slot', { id: 'google-slot-create', hidden: true, 'data-google-slot': 'create' });
  const gDone = h('p.set-desc.acct-google-done', { hidden: !google }, 'Google is attached: you can continue with Google to sign in. Choose a password too: it unlocks your data on new devices.');
  let unmountG = () => {};
  const useGoogle = (t) => { google = t; unmountG(); gslot.hidden = true; gDone.hidden = false; err.textContent = ''; pw.focus(); };
  const submit = async () => {
    if (!user.value.trim()) { err.textContent = 'Choose a username.'; return; }
    if (pw.value.length < 10) { err.textContent = 'The password needs at least 10 characters.'; return; }
    if (pw.value !== pw2.value) { err.textContent = 'The passwords don’t match.'; return; }
    const typed = inv && !invField.hidden ? inv.value.trim() : '';
    // A pasted household invite link works as the invite code (#158): the account joins that household, no register key.
    let hhInv = householdInvite;
    let joinAfter = null; // a link pasted here (QA H1): the new account joins right after it's made
    if (!inviteCode && !hhInv && typed) {
      const hl = HH.inviteFromText(typed);
      if (!hl && /#hh=/i.test(typed)) { err.textContent = 'That invite link is incomplete. Copy the whole link and try again.'; return; }
      if (hl) {
        if (google) { err.textContent = 'A household invite can’t be used with Google sign-up yet. Cancel, then create the account with a username and password.'; return; }
        try { await HH.peekInvite(hl); } catch (e) { err.textContent = e?.message || 'This invite link can’t be verified.'; return; }
        hhInv = hl; joinAfter = hl;
      }
    }
    if (hhInv && google) { err.textContent = 'A household invite can’t be used with Google sign-up yet. Cancel, then create the account with a username and password.'; return; }
    const code = inviteCode || (hhInv ? '' : typed);
    if (!code && !hhInv && reg && !reg.value.trim()) { err.textContent = inv ? 'Enter the server’s register key or an invite code.' : 'Enter the server’s register key.'; return; }
    const args = { username: user.value, password: pw.value, registerKey: reg && !hhInv ? reg.value : '', inviteCode: code, ...(hhInv ? { householdInvite: hhInv } : {}) };
    const r = await busy(btn, 'Creating…', err, () => (google ? S.createAccountWithGoogle({ ...google, ...args }) : S.createAccount(args)));
    if (!r) {
      // The Google answer can be used once: a failed attempt needs Google again.
      if (google && !ticket && /Google|took too long/.test(err.textContent)) { const m = err.textContent; google = null; gDone.hidden = true; unmountG = mountGoogle(gslot, { divider: true, text: 'signup_with', onToken: useGoogle }); err.textContent = m; }
      return;
    }
    created = true;
    sheet.close();
    // The account was made with a pasted household link: ask to join now (the owner then confirms), like the setup wizard does.
    pendingJoin = joinAfter; // asked in afterSignIn, after the passkey and recovery key steps
    // An older server makes the recovery key with the account (required there): shown first, as before.
    if (r.recovery) { showRecoveryKey(r.recovery).then(() => afterSignIn({ created: true })); return; }
    afterSignIn({ created: true });
  };
  btn.onclick = submit;
  const sheet = openSheet({
    title: 'Create account', cls: 'acct',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); submit(); }, novalidate: true },
      note ? h('p.set-desc.acct-create-note', note) : null,
      h('p.set-desc', 'Your data is encrypted on this device before it’s uploaded. Only your devices can read it.'),
      gslot, gDone,
      field('Username', user, '3–40 letters, digits, dots, dashes or underscores.'),
      field('Password', pw, 'At least 10 characters. It never leaves this device.'), field('Confirm password', pw2),
      regField, invField, useInvite,
      err, h('button', { type: 'submit', hidden: true })),
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel'), btn],
    onClose: () => { if (!created) onCancel?.(); },
  });
  // Sign up with Google only where the server knows it (1.8.0).
  if (!google && !householdInvite) S.checkServer().then((v2) => { if (v2 && sheet && !created) unmountG = mountGoogle(gslot, { divider: true, text: 'signup_with', onToken: useGoogle }); });
}

// A setup-wizard account step (js/setup.js): create the account with the invite code; `onDone` runs when
// the whole creation flow (passkey offer, recovery key, profile picker) is finished.
let createdHook = null;
/** onDone({ offerPicker }) runs when the flow ends; onCancel() when the sheet is closed without creating. */
export function openCreateWithInvite({ code, householdInvite = null, onDone, onCancel }) {
  const fresh = isFreshInstall();
  // A brand-new install continues like the first screen's sign-in: the tour comes first, then the picker.
  if (fresh) { firstFlow = { onDone: (r) => onDone(r) }; createdHook = null; } else { firstFlow = null; createdHook = () => onDone({ offerPicker: false }); }
  openCreate({ inviteCode: code, householdInvite, onCancel: () => { firstFlow = null; createdHook = null; onCancel?.(); } });
}
/** Create-account sheet with the register key field (own-server walkthrough). */
export const openCreateSheet = () => openCreate();
/** Plain sign-in sheet (the wizard's "I already have an account"). */
export const openSignInSheet = () => openSignIn();

// First screen of a brand-new install: signing in replaces the untouched placeholder profile.
let firstFlow = null;
/** Open the sign-in sheet from the first screen; onDone({ offerPicker }) runs once the account is on this device. */
export function openFirstSignIn({ onDone, onInvite = null }) { firstFlow = { onDone }; openSignIn({ first: true, onInvite }); }
/** The first screen's own "Sign in with passkey". */
export async function firstPasskeySignIn(btn, { onDone }) {
  firstFlow = { onDone };
  const r = await busy(btn, 'Waiting…', null, () => S.passkeySignIn());
  if (!r) { firstFlow = null; return; }
  if (r.needsUnlock) openUnlock(); else signedIn(r);
}
/** The first screen was left another way (Get started): a later sign-in is an ordinary one. */
export function cancelFirstSignIn() { firstFlow = null; stopFirstWait?.(); }
/** Already signed in on a fresh install (e.g. after "Later" on the download dialog): continue the signed-in flow instead of asking again. */
export function resumeFirstSignIn({ onDone }) { firstFlow = { onDone }; stopFirstWait?.(); afterSignIn({ created: false }); }
let stopFirstWait = null; // listener that continues the first-screen flow once a download that was postponed completes
/** Offer this device's profiles for sync (the tour came first for an empty account). */
export function offerSyncPicker() {
  const candidates = getProfiles().filter((p) => !S.isSynced(p.id) && readProfileForSync(p.id));
  if (candidates.length && S.canSyncProfiles()) openPicker(candidates, { preselect: false, onDone: () => ctx.rerender?.() });
}

/** A Google sign-in's answer: unlock, Security update, or an unlinked Google account → Create account with its ticket. */
async function googleFlow(t, close) {
  let r;
  try { r = await S.googleSignIn(t); } catch (e) {
    if (e?.code === 'GOOGLE_NOT_LINKED') { close(); openCreate({ ticket: e.signupTicket, note: 'No account is linked to this Google account yet. Create one:', onCancel: () => { firstFlow = null; } }); return; }
    throw e;
  }
  close();
  if (r.resumed) { showRecoveryKey(r.recovery).then(() => signedIn({ update: { restart: false, hasPassword: false } })); return; }
  if (r.needsUnlock) openUnlock(); else signedIn(r);
}

function openSignIn({ username = '', first = false, onInvite = null } = {}) {
  const user = userInput(username);
  if (!username) user.setAttribute('autofocus', '');
  const pw = pwInput('Password');
  if (username) pw.setAttribute('autofocus', '');
  const err = h('p.form-error', { role: 'alert' });
  const hint = h('div.signin-hint-box');
  const btn = h('button.btn.primary', { type: 'button' }, 'Sign in');
  const submit = async () => {
    hint.replaceChildren();
    if (!user.value.trim() || !pw.value) { err.textContent = 'Enter your username and password.'; return; }
    const r = await busy(btn, 'Signing in…', err, () => S.signIn({ username: user.value, password: pw.value }));
    if (!r) {
      // The same message for an unknown user and a wrong password (the server never says which).
      if (/username or password/i.test(err.textContent)) {
        const s = S.syncState();
        // A device whose session ended keeps the old name: a rename elsewhere is the likely cause (#142).
        if (s.expired && s.username && C_norm(user.value) === s.username) err.textContent += '. Changed your username? Use the new one.';
        hint.replaceChildren(signInHint(() => sheet.close()));
      }
      return;
    }
    sheet.close();
    signedIn(r);
  };
  btn.onclick = submit;
  const gslot = h('div.acct-google-slot', { id: 'google-slot-signin', hidden: true, 'data-google-slot': 'signin' });
  const sheet = openSheet({
    title: 'Sign in', cls: 'acct',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); submit(); }, novalidate: true },
      // Passkey first (#139), then Google, then username and password, then the ways back and an invite.
      S.passkeysSupported() ? h('div.acct-passkey-signin',
        h('button.btn.primary.acct-faceid.acct-faceid-big', { type: 'button', id: 'signin-faceid', onclick: async (e) => {
          const r = await busy(e.currentTarget, 'Waiting…', err, () => S.passkeySignIn());
          if (!r) return;
          sheet.close();
          if (r.needsUnlock) openUnlock(); else signedIn(r);
        } }, icon('key', { size: 16 }), biometric().signIn), passkeyHint()) : null,
      S.passkeysSupported() ? h('p.google-or', h('span', 'or')) : null,
      gslot,
      field('Username', user), field('Password', pw), err, hint,
      h('button.link-btn', { type: 'button', id: 'signin-forgot', onclick: () => { sheet.close(); openForgot(user.value); } }, 'Forgot password?'),
      h('button.link-btn', { type: 'button', id: 'signin-approve', onclick: () => { sheet.close(); approveSignIn(user.value); } }, 'Sign in with another device'),
      ctx.startInviteFlow ? h('button.link-btn', { type: 'button', id: 'signin-invite', onclick: () => { sheet.close(); if (first) { firstFlow = null; onInvite ? onInvite() : ctx.startInviteFlow({}); } else ctx.startInviteFlow({}); } }, 'I have an invite') : null,
      h('button', { type: 'submit', hidden: true })),
    footer: [h('span'), btn],
  });
  mountGoogle(gslot, { divider: true, onToken: (t) => googleFlow(t, () => sheet.close()) });
}
const C_norm = (u) => String(u || '').trim().toLowerCase();

/** "Forgot password?": approve from another device, or the recovery key. */
async function openForgot(username = '') {
  const c = await choose('Forgot your password?', 'Sign in by approving this device from another device where you’re signed in, or use your recovery key. Either way you then choose a new password.', [
    { value: 'approve', label: 'Approve from another device', style: 'primary' },
    { value: 'recovery', label: 'Use recovery key', style: 'secondary' },
    { value: null, label: 'Cancel', style: 'ghost' },
  ]);
  if (c === 'approve') approveSignIn(username);
  else if (c === 'recovery') openRecovery(username);
}
function approveSignIn(username = '') {
  openApproveSignIn({ username, onSignedIn: (r) => {
    // Approved: set a new password where that's possible (forgot it), or skip ("I remember my password").
    if (!r.update && S.canResetPassword()) { openNewPassword({ onDone: () => signedIn(r) }); return; }
    signedIn(r);
  } });
}

/** "Set a new password" after approval / a recovery-key unlock (no old password needed). Skippable. */
function openNewPassword({ onDone, recovered = false }) {
  const next = pwInput('New password', 'new-password'), next2 = pwInput('Confirm new password', 'new-password');
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'button' }, 'Save password');
  let done = false;
  btn.onclick = async () => {
    if (next.value.length < 10) { err.textContent = 'The new password needs at least 10 characters.'; return; }
    if (next.value !== next2.value) { err.textContent = 'The new passwords don’t match.'; return; }
    const ok = await busy(btn, 'Saving…', err, async () => { await S.resetPassword({ next: next.value }); return true; });
    if (!ok) return;
    done = true; sheet.close();
    toast('Password changed. Your other devices sign in again with it.', { force: true, duration: 6000 });
    onDone();
  };
  const sheet = openSheet({
    title: 'Set a new password', cls: 'acct',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); btn.click(); }, novalidate: true },
      h('p.set-desc', recovered ? 'You unlocked this device with your recovery key. Choose a new password if you forgot yours.' : 'This device is signed in. Forgot your password? Choose a new one now.'),
      field('New password', next, 'At least 10 characters.'), field('Confirm new password', next2), err, h('button', { type: 'submit', hidden: true })),
    footer: [h('button.btn.ghost', { type: 'button', id: 'newpw-skip', onclick: () => sheet.close() }, 'I remember my password'), btn],
    onClose: () => { if (!done) onDone(); },
  });
}

/** The first screen's own "Continue with Google" (a brand-new install): signing in replaces the untouched placeholder. */
export function mountFirstGoogle(slot, { onDone }) {
  return mountGoogle(slot, { onToken: async (t) => {
    firstFlow = { onDone };
    try { await googleFlow(t, () => {}); } catch (e) { firstFlow = null; throw e; }
  } });
}

function openUnlock() {
  const modes = unlockModes();
  const pick = secretPicker(modes);
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'button' }, 'Unlock');
  const submit = async () => {
    if (pick.empty()) { err.textContent = `Enter your ${SECRET_WORD[pick.mode()]}.`; return; }
    const r = await busy(btn, 'Unlocking…', err, () => S.unlock(pick.get()));
    if (!r) return;
    sheet.close();
    afterUnlock(r);
  };
  btn.onclick = submit;
  const pkBtn = passkeyUnlockBtn(err, (r) => { sheet.close(); signedIn(r); });
  const sheet = openSheet({
    title: 'Unlock your data', cls: 'acct',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); submit(); }, novalidate: true },
      h('p.set-desc', unlockText(modes), pkBtn ? passkeyInfo() : null),
      pkBtn, pkBtn ? h('p.google-or', h('span', 'or')) : null,
      pick.field, err, pick.links,
      h('button.link-btn', { type: 'button', id: 'unlock-approve', onclick: () => { sheet.close(); approveSignIn(S.syncState().username); } }, 'Approve from another device'),
      h('button', { type: 'submit', hidden: true })),
    footer: [h('span'), btn],
  });
  if (pkBtn) setTimeout(() => pkBtn.focus(), 50); else setTimeout(() => pick.focus(), 50);
}
/** After unlocking with the recovery key on a switched account: offer a new password, then go on. */
function afterUnlock(r) {
  if (r.recovered && !r.update && S.canResetPassword()) { openNewPassword({ recovered: true, onDone: () => signedIn(r) }); return; }
  signedIn(r);
}

function openRecovery(username = '') {
  const user = userInput(username);
  user.setAttribute('autofocus', '');
  const rec = h('textarea.input.mono', { rows: 2, autocomplete: 'off', spellcheck: false, autocapitalize: 'characters', 'aria-label': 'Recovery key' });
  const pw = pwInput('New password', 'new-password'), pw2 = pwInput('Confirm new password', 'new-password');
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'button' }, 'Recover');
  const submit = async () => {
    if (pw.value.length < 10) { err.textContent = 'The new password needs at least 10 characters.'; return; }
    if (pw.value !== pw2.value) { err.textContent = 'The passwords don’t match.'; return; }
    const r = await busy(btn, 'Recovering…', err, () => S.recoverAccount({ username: user.value, recovery: rec.value, newPassword: pw.value }));
    if (!r) return;
    sheet.close();
    toast(r.googleRemoved ? 'Password changed. Other devices were signed out. Google sign-in was removed; you can connect it again in Settings.' : 'Password changed. Other devices were signed out.', { force: true, duration: r.googleRemoved ? 9000 : 6000 });
    signedIn(r);
  };
  btn.onclick = submit;
  const sheet = openSheet({
    title: 'Use recovery key', cls: 'acct',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); submit(); }, novalidate: true },
      h('p.set-desc', 'Sets a new password. Every other device is signed out and needs the new password.'),
      field('Username', user), field('Recovery key', rec), field('New password', pw, 'At least 10 characters.'), field('Confirm new password', pw2), err,
      h('button', { type: 'submit', hidden: true })),
    footer: [h('span'), btn],
  });
}
setUpdateHooks({ openRecovery });

/**
 * A sign-in finished: an unswitched account first gets its Security update (or the empty-account restart), then the
 * download and the normal flow; "Not now" downloads right away.
 */
function signedIn(r) {
  if (r?.update) {
    openSecurityUpdate({ restart: r.update.restart, onDone: async () => {
      const x = await S.retryFirstSync();
      afterSignIn({ created: false, error: x.error });
    } });
    return;
  }
  afterSignIn({ created: false, error: r?.error });
}

/** The optional recovery key at sign-up (#138): Save (shown once, acknowledged, then sent) or Skip (with the warning). */
async function recoveryKeyStep() {
  for (;;) {
    const c = await choose('Recovery key', 'A recovery key gets you back into your data if you forget your password. Save one now (shown once), or skip and add one later in Settings › Account.', [
      { value: 'save', label: 'Save a recovery key', style: 'primary' },
      { value: 'skip', label: 'Skip', style: 'ghost' },
    ]);
    if (c === 'save') {
      const text = S.makeRecoveryKey();
      if (await showRecoveryKey(text, { cancel: 'Back', onSaved: () => S.addRecoveryKey({ text }) })) { toast('Recovery key saved', { force: true }); return; }
      continue;
    }
    if (await confirmSkipRecovery(lastPasskeyPrf)) return;
  }
}

/**
 * After signing in or up: the account's profiles are on this device now. A new account: passkey offer, then the
 * recovery key (#138), then which of this device's profiles to sync. A sign-in: the picker, then the passkey offer
 * (only when shouldOfferPasskey says so).
 */
let pendingJoin = null; // a household link pasted into Create account (QA H1)
async function joinPending() {
  const inv = pendingJoin;
  pendingJoin = null;
  if (!inv) return;
  const j = await acceptNow(inv);
  if (j.ok) toast(`${j.text}. They add you from their Settings › Household.`, { force: true, duration: 6000 });
  else await choose('Couldn’t join the household', `${j.text} Open the invite link again to retry.`, [{ value: null, label: 'OK', style: 'primary' }]);
}
function afterSignIn({ created, error = null }) {
  // The account must be downloaded completely before this device's profiles can be added to it.
  if (!created && !S.syncState().pulled) { openDownloadFailed(error, () => afterSignIn({ created })); return; }
  const first = firstFlow;
  firstFlow = null;
  const hook = createdHook;
  createdHook = null;
  const removed = first ? removePlaceholderProfile() : false;
  const before = async () => {
    if (!created) return;
    lastPasskeyPrf = false;
    if (S.passkeysSupported()) await offerPasskey();
    if (await S.checkServer()) await recoveryKeyStep();
  };
  const after = async () => { if (!created && (await shouldOfferPasskey())) await offerPasskey(); };
  before().catch(() => {}).then(() => joinPending().catch(() => {})).then(() => {
    if (first && !removed && getProfiles().length <= 1) { after().catch(() => {}).finally(() => { first.onDone({ offerPicker: true }); }); return; } // empty account: tour first
    let advanced = false; // runs once, whether the picker was finished or dismissed
    const then = async () => {
      if (advanced) return;
      advanced = true;
      try { await after(); } catch { /* the offer is optional */ }
      if (first) first.onDone({ offerPicker: false });
      else { ctx.rerender?.(); hook?.(); }
    };
    // The account already has its profile on this device: show it, tidy the device's own profiles (nothing hidden is left).
    if (!created && getProfiles().some((p) => S.isSynced(p.id))) { reconcileDeviceProfiles().catch(reconcileFailed).then(then); return; }
    const candidates = getProfiles().filter((p) => !S.isSynced(p.id) && readProfileForSync(p.id));
    if (!candidates.length) { then(); return; }
    openPicker(candidates, { preselect: created, onDone: then });
  });
}

export const reconcileFailed = () => toast('Couldn’t add this device’s data yet; it’s safe and you’ll be asked again.', { force: true, duration: 7000 });
/**
 * After a sign-in whose account has a profile (one profile per account): switch to it. A device profile without content is
 * dropped silently; one with content gets a choice: add it to the account's profile (default) or remove it from this device.
 */
let reconciling = null;
export function reconcileDeviceProfiles() {
  if (!reconciling) reconciling = reconcileNow().finally(() => { reconciling = null; });
  return reconciling;
}
async function reconcileNow() {
  const mine = getProfiles().find((p) => S.isSynced(p.id));
  if (!mine) return;
  if (getActiveProfile().id !== mine.id) switchProfile(mine.id);
  const keep = [];
  for (const p of getProfiles().filter((x) => x.id !== mine.id && !S.isSynced(x.id))) {
    if (!readProfileState(p.id)) continue; // unreadable: left alone (never deleted without asking)
    if (!profileHasContent(p.id)) deleteProfile(p.id);
    else keep.push(p);
  }
  if (keep.length) await new Promise((resolve) => openMergePicker(mine, keep, resolve));
}

/** Add a device profile's data to the account's profile (the import "Add" planner: nothing is lost, nothing is added twice). */
async function mergeIntoMine(mine, p) {
  const { planCombine } = await import('./combine.js');
  if (getActiveProfile().id !== mine.id) switchProfile(mine.id);
  const cur = readProfileState(mine.id), dev = readProfileState(p.id);
  if (!cur || !dev) return false;
  const next = planCombine({ target: { pid: mine.id, meta: { name: mine.name, avatar: mine.avatar }, data: cur }, sources: [{ pid: p.id, meta: { name: p.name, avatar: p.avatar }, data: dev }], settingsFrom: mine.id, notifications: !!cur.settings.notifications, id: 'import', at: 0, targetCategory: false, sourceCategory: false }).data;
  next.settings.onboarded = true;
  if (!replaceState(next)) return false;
  await reassignProfileFiles(p.id, mine.id).catch(() => {});
  return deleteProfile(p.id);
}

/** Remove a device profile (offering a backup file first); an Undo toast puts it back while the page is open. */
async function removeDeviceProfile(mine, p, again) {
  const dev = readProfileState(p.id);
  if (!dev) return false;
  const pick = await choose(`Remove ${p.name} from this device?`, 'Its data isn’t in your account. Removing it deletes it, and its photos, from this device. The backup file includes the photos.', [
    { value: 'export', label: 'Save a backup file first', style: 'primary' },
    { value: 'go', label: 'Remove', style: 'danger' },
    { value: null, label: 'Cancel', style: 'ghost' },
  ]);
  if (!pick) return false;
  if (pick === 'export') {
    const payload = { app: 'daily-tracker', data: dev };
    try {
      const ids = [...new Set((dev.tasks || []).flatMap((t) => (t.attachments || []).map((a) => a.id)))];
      if (ids.length) payload.attachments = await exportFiles(ids);
    } catch { /* photos that can't be read are left out of the file */ }
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    const a = h('a', { href: url, download: `daily-tracker-${p.name.replace(/[^\w-]+/g, '-')}.json` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  const snap = { name: p.name, avatar: p.avatar, data: JSON.parse(JSON.stringify(dev)), oldId: p.id };
  if (!deleteProfile(p.id)) return false;
  toast(`Removed ${snap.name} from this device`, { force: true, duration: 15000, action: 'Undo', onAction: async () => {
    const id = addProfile({ name: snap.name, avatar: snap.avatar, data: snap.data });
    if (!id) return;
    await reassignProfileFiles(snap.oldId, id).catch(() => {});
    switchProfile(mine.id);
    again?.();
  } });
  return true;
}

/** Signed in, but the account didn't download completely: say why, offer Retry. */
function openDownloadFailed(error, onPulled) {
  const msg = h('p.set-desc', `Signed in, but your account couldn’t be downloaded to this device: ${error || 'the download didn’t finish'}. This device’s own data can be added to the account once it has downloaded. It keeps trying automatically.`);
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'button' }, icon('refresh', { size: 16 }), 'Retry');
  let done = false;
  const proceed = () => { if (done) return; done = true; off(); sheet.close(); onPulled(); };
  const off = S.onSyncChange(() => { if (S.syncState().pulled) proceed(); });
  btn.onclick = async () => {
    const r = await busy(btn, 'Downloading…', err, () => S.retryFirstSync());
    if (r?.pulled) proceed();
    else if (r) err.textContent = `Still couldn’t download: ${r.error}`;
  };
  const sheet = openSheet({
    title: 'Download didn’t finish', cls: 'acct',
    content: [msg, err],
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Later'), btn],
    onClose: () => {
      off();
      if (done) return;
      if (firstFlow) {
        // First screen still up ("Later"): keep waiting for the automatic retry, then carry on from there.
        stopFirstWait?.();
        const wait = S.onSyncChange(() => { if (S.syncState().pulled) { wait(); stopFirstWait = null; onPulled(); } });
        stopFirstWait = wait;
        return;
      }
      done = true; ctx.rerender?.();
    },
  });
}

/** The choice for a device profile with content when the account already has its own profile. */
function openMergePicker(mine, rows0, onDone) {
  const rows = rows0.map((p) => {
    const group = 'merge-' + p.id;
    const opt = (value, label, checked) => h('label.check-row.picker-opt', h('input', { type: 'radio', name: group, value, checked }), h('span', label));
    const opts = h('div.picker-opts', { role: 'radiogroup', 'aria-label': `What to do with ${p.name}` }, opt('add', 'Add to my account', true), opt('remove', 'Remove from this device', false));
    return { p, li: h('li.picker-row', h('div.picker-head', avatarEl(p, 32), h('span.picker-name', p.name)), opts), choice: () => opts.querySelector('input:checked')?.value || 'add' };
  });
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'button' }, 'Done');
  let finished = false;
  btn.onclick = async () => {
    err.textContent = '';
    for (const r of rows) {
      if (r.choice() === 'add') {
        if (!(await mergeIntoMine(mine, r.p))) { err.textContent = 'Couldn’t add that data – this device’s storage may be full. Try again.'; return; }
      }
    }
    finished = true;
    sheet.close();
    const removes = rows.filter((r) => r.choice() === 'remove');
    for (const r of removes) await removeDeviceProfile(mine, r.p, () => reconcileDeviceProfiles().catch(reconcileFailed));
    if (rows.some((r) => r.choice() === 'add')) toast('Added to your account', { force: true });
    onDone?.();
  };
  const sheet = openSheet({
    title: 'Sync this device’s data?', cls: 'acct',
    content: [
      h('p.set-desc', 'This device has data that isn’t in your account. Add it to your account (nothing is lost, and nothing is added twice), or remove it from this device. “Decide later” keeps it safe on this device and asks again next time.'),
      h('ul.picker-list', { role: 'list' }, rows.map((r) => r.li)),
      err,
    ],
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Decide later'), btn],
    // Closed: "Decide later". Nothing is merged or removed; the account's data stays active and the sheet comes back at the next start.
    onClose: () => { if (finished) return; finished = true; onDone?.(); },
  });
}

/** For this device's data: Sync to account / Keep on this device only (default). */
function openPicker(candidates, { preselect, onDone }) {
  // Only reached when the account has no profile yet (otherwise openMergePicker).
  const mode = 'none';
  const rows = candidates.map((p, i) => {
    const group = 'pick-' + p.id;
    const opt = (value, label, checked) => h('label.check-row.picker-opt', h('input', { type: 'radio', name: group, value, checked }), h('span', label));
    const first = !!preselect && (preselect === true ? i === 0 : preselect === p.id);
    const opts = h('div.picker-opts', { role: 'radiogroup', 'aria-label': `What to do with ${p.name}` },
      mode === 'none' ? opt('sync', 'Sync to account', first) : null,
      opt('keep', 'Keep on this device only', !first || mode !== 'none'));
    const li = h('li.picker-row', h('div.picker-head', avatarEl(p, 32), h('span.picker-name', p.name)), opts);
    const choice = () => opts.querySelector('input:checked')?.value || 'keep';
    return { p, choice, li, opts };
  });
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'button' }, 'Done');
  let finished = false;
  btn.onclick = async () => {
    err.textContent = '';
    const chosen = rows.filter((r) => r.choice() === 'sync');
    if (chosen.length > 1) { err.textContent = 'An account holds one person’s data: choose Sync for just one.'; return; }
    if (chosen.length && !S.canSyncProfiles()) { err.textContent = 'Your account hasn’t finished downloading yet. Try again once it has synced.'; return; }
    if (chosen.length && !(await S.syncProfiles(chosen.map((r) => r.p.id)))) { err.textContent = 'Couldn’t add your data – try again once your account has synced.'; return; }
    finished = true;
    sheet.close();
    if (chosen.length) toast('Your data will sync to your account', { force: true });
    onDone?.();
  };
  const sheet = openSheet({
    title: 'Sync this device’s data?', cls: 'acct',
    content: [
      h('p.set-desc', 'Your account’s data is on this device now. Choose whether to add what this device already had to the account, or keep it on this device only (you can sync it later in Settings › Account).'),
      h('ul.picker-list', { role: 'list' }, rows.map((r) => r.li)),
      err,
    ],
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Not now'), btn],
    onClose: () => { if (!finished) onDone?.(); },
  });
}

/** Add a passkey from Settings. When the data key isn't on hand, a secret unlocks it so the passkey can unlock too. */
async function openAddPasskey(rerender) {
  const added = (r) => toast(r.prf ? 'Passkey added' : 'Passkey added. New devices will ask for your password once.', { force: true, duration: 6000 });
  if (await S.hasLocalKey()) {
    // Long after signing in the server wants the password too (asked before the passkey prompt).
    try { added(await S.addPasskey({})); } catch (e) {
      if (e?.code !== 'NEED_PROOF') { toast(e.message, { force: true }); rerender(); return; }
      const password = await askPassword('Enter your password to add a passkey.');
      if (password) { try { added(await S.addPasskey({ password })); } catch (e2) { toast(e2.message, { force: true }); } }
    }
    rerender();
    return;
  }
  // The new passkey's unlock wrap needs the data key: the password, or (a legacy account made with Google) the old passphrase or recovery key.
  const modes = noPassword() ? [...((await S.knowsPassphraseWrap()) ? ['passphrase'] : []), 'recovery'] : ['password', 'recovery'];
  const pick = secretPicker(modes);
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'button' }, 'Add passkey');
  const submit = async () => {
    if (pick.empty()) { err.textContent = `Enter your ${SECRET_WORD[pick.mode()]}.`; return; }
    const v = pick.get();
    const r = await busy(btn, 'Adding…', err, () => S.addPasskey(v.password ? { password: v.password } : { unlockWith: v }));
    if (!r) return;
    sheet.close();
    added(r);
    rerender();
  };
  btn.onclick = submit;
  const sheet = openSheet({
    title: 'Add a passkey', cls: 'acct',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); submit(); }, novalidate: true },
      h('p.set-desc', `Your ${SECRET_WORD[modes[0]]} lets the new passkey unlock your encrypted data on other devices.`),
      pick.field, pick.links, err, h('button', { type: 'submit', hidden: true })),
    footer: [h('span'), btn],
  });
  setTimeout(() => pick.focus(), 50);
}

function openChangePassword() {
  const cur = pwInput('Current password'), next = pwInput('New password', 'new-password'), next2 = pwInput('Confirm new password', 'new-password');
  cur.setAttribute('autofocus', '');
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'button' }, 'Change password');
  const submit = async () => {
    if (next.value.length < 10) { err.textContent = 'The new password needs at least 10 characters.'; return; }
    if (next.value !== next2.value) { err.textContent = 'The new passwords don’t match.'; return; }
    const r = await busy(btn, 'Changing…', err, async () => { await S.changePassword({ current: cur.value, next: next.value }); return true; });
    if (!r) return;
    sheet.close();
    toast('Password changed. Your other devices sign in again with it.', { force: true, duration: 6000 });
  };
  btn.onclick = submit;
  const sheet = openSheet({
    title: 'Change password', cls: 'acct',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); submit(); }, novalidate: true },
      field('Current password', cur), field('New password', next, 'At least 10 characters.'), field('Confirm new password', next2), err,
      h('button.link-btn', { type: 'button', id: 'chpw-forgot', onclick: () => { sheet.close(); openRecovery(S.syncState().username); } }, 'Forgot password? Use recovery key'),
      h('button', { type: 'submit', hidden: true })),
    footer: [h('span'), btn],
  });
}

async function openSignOut() {
  const synced = S.syncedIds().map((id) => getProfiles().find((p) => p.id === id)?.name).filter(Boolean);
  const what = synced.length ? `${synced.join(', ')} ${synced.length === 1 ? 'is' : 'are'} in your account.` : '';
  const setupNote = S.unlockSetupPending() ? ` ${cap(biometric().name)} sign-in isn’t set up yet: after signing out, only your recovery key can unlock your data.` : '';
  const keepNote = (synced.length ? ' If you keep copies, edits you make to them while signed out (deleted tasks and other items too) sync to your account when you sign in again. Deleting a whole kept copy only removes it from this device.' : '') + setupNote;
  let c = await choose('Sign out?', `${what} Your account isn’t changed.${keepNote}`.trim(), [
    { value: 'keep', label: 'Keep copies on this device', style: 'primary' },
    { value: 'remove', label: 'Remove from this device', style: 'danger' },
    { value: null, label: 'Cancel', style: 'ghost' },
  ]);
  if (!c) return;
  // Edits to other people's profiles (households) that haven't synced would be lost.
  if (!(await confirmSignOutLoss())) return;
  const cantRemove = (reason) => choose('Can’t remove yet', reason, [
    { value: 'keep', label: 'Keep copies on this device', style: 'primary' },
    { value: null, label: 'Cancel', style: 'ghost' },
  ]);
  // Photos that haven't synced are a warning, not a refusal (#130): "Remove anyway" loses exactly the ones listed, "Wait" stops.
  let lose = null;
  const warnPhotos = async (w) => {
    const pick = await choose('Photos haven’t synced', `${w.text} They are only on this device. Wait for them to upload, or remove anyway and lose ${w.photos === 1 ? 'it' : 'them'}.`, [
      { value: 'wait', label: 'Wait', style: 'primary' },
      { value: 'anyway', label: 'Remove anyway', style: 'danger' },
    ]);
    return pick === 'anyway' ? w.ids : null;
  };
  if (c === 'remove') {
    toast('Checking that everything is uploaded…', { force: true });
    const why = await S.checkRemove();
    if (typeof why === 'string') {
      c = await cantRemove(why);
      if (!c) return;
    } else if (why) {
      lose = await warnPhotos(why);
      if (!lose) { ctx.rerender?.(); return; }
    }
  }
  if (c === 'remove') {
    const ids = S.syncedIds();
    let photos = 0;
    try { photos = await photosOfProfiles(ids); } catch { /* ignore */ }
    const names = synced.length ? synced.join(', ') : 'Your account’s data';
    const photoNote = photos ? ` Their ${photos} photo${photos === 1 ? ' is' : 's are'} deleted from this device too${lose ? ` (${lose.length} of them ${lose.length === 1 ? 'was' : 'were'} never uploaded and ${lose.length === 1 ? 'is' : 'are'} lost)` : ` (${photos === 1 ? 'it stays' : 'they stay'} in your account)`}.` : '';
    const upNote = lose ? 'Everything else has been uploaded.' : `Everything in ${names} has been uploaded.`;
    if (!(await confirmDialog('Remove from this device?', `${upNote} ${synced.length === 1 ? 'It is' : 'They are'} removed from this device, stay in your account and come back when you sign in again.${photoNote}`, { ok: 'Remove', danger: true }))) return;
  }
  let r = await S.signOut({ remove: c === 'remove', lose });
  // Something new turned up while signing out (another window): warn again; only photos the person sees listed are ever lost.
  while (!r.ok && r.warn && c === 'remove') {
    lose = await warnPhotos({ text: r.reason, photos: r.warn.photos, ids: r.warn.ids });
    if (!lose) { ctx.rerender?.(); return; }
    r = await S.signOut({ remove: true, lose });
  }
  if (!r.ok) {
    const again = await cantRemove(r.reason);
    if (!again) { ctx.rerender?.(); return; }
    c = 'keep';
    r = await S.signOut({ remove: false });
  }
  toast(c === 'remove' ? 'Signed out and removed from this device' : 'Signed out. Your data stays on this device.', { force: true });
  ctx.rerender?.();
}

async function openDeleteAccount() {
  if (!(await confirmDialog('Delete your account?', 'All synced data is deleted from the server, and every device is signed out. The copies on your devices stay on your devices only.', { ok: 'Continue', danger: true }))) return;
  if (noPassword()) {
    // No password to confirm with: confirm with Google instead.
    const gslot = h('div.acct-google-slot', { id: 'google-slot-delete', hidden: true, 'data-google-slot': 'delete' });
    const sheet = openSheet({
      title: 'Are you absolutely sure?', cls: 'acct',
      content: [h('p.set-desc', 'This can’t be undone. Continue with Google to delete the account.'), gslot,
        navigator.onLine ? null : h('p.set-desc', 'You’re offline. Deleting the account needs a connection.')],
      footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel')],
    });
    mountGoogle(gslot, { onToken: async (t) => {
      await S.deleteAccount(null, { google: t });
      sheet.close();
      toast('Account deleted. Your data stays on this device.', { force: true });
      ctx.rerender?.();
    } });
    return;
  }
  const pw = pwInput('Password');
  pw.setAttribute('autofocus', '');
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.danger', { type: 'button' }, 'Delete account');
  const submit = async () => {
    if (!pw.value) { err.textContent = 'Enter your password.'; return; }
    const r = await busy(btn, 'Deleting…', err, async () => { await S.deleteAccount(pw.value); return true; });
    if (!r) return;
    sheet.close();
    toast('Account deleted. Your data stays on this device.', { force: true });
    ctx.rerender?.();
  };
  btn.onclick = submit;
  const sheet = openSheet({
    title: 'Are you absolutely sure?', cls: 'acct',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); submit(); }, novalidate: true },
      h('p.set-desc', 'This can’t be undone. Enter your password to delete the account.'), field('Password', pw), err, h('button', { type: 'submit', hidden: true })),
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel'), btn],
  });
}
