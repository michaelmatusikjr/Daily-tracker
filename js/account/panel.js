// The Account panel: signed-out and signed-in views, name and picture, account details.
import { askPassword, busy } from '../acctUi.js';
import { avatarEl, openProfileEditor } from '../profiles.js';
import { biometric } from '../platform.js';
import { ctx } from '../ctx.js';
import { getActiveProfile, getProfiles, readProfileForSync } from '../store.js';
import { h, openSheet } from '../ui.js';
import { icon } from '../icons.js';
import { infoBtn } from '../info.js';
import { googleOnly, handlesShown, mountGoogle } from '../google.js';
import * as S from '../sync.js';
import { devicesBlock, openUsername, syncOne } from './pages.js';
import { openCreate, openSignIn } from './flows.js';
import { openChangePassword, openDeleteAccount, openSignOut } from './manage.js';

// ---------------- The panel (Settings section and the Account sheet) ----------------
/** Settings › Account. null when no server is set up (the app stays fully local). */
export function accountSection({ deletable = false } = {}) {
  if (!S.accountsAvailable()) return null;
  return h('div', { id: 'set-account' }, accountPanel({ deletable }));
}
const grp = (title, ...kids) => h('section.set-group.acct-group', title ? h('h2.set-title', title) : null, h('div.card.set-card.acct-card', ...kids));

export function openAccountSheet() {
  const sheet = openSheet({ title: 'Account', content: h('div.acct-sheet', accountPanel({ onNavigate: () => sheet.close() })), cls: 'acct' });
  return sheet;
}

function accountPanel({ onNavigate = null, deletable = false } = {}) {
  const root = h('div.acct-panel');
  // Full render only when what's shown changes shape; otherwise just the status line.
  const sig = () => { const s = S.syncState(); const st = S.syncStatus(); return JSON.stringify([S.hasAccount(), s.username, s.displayName || null, st?.kind === 'busy' ? 'ok' : st?.kind, s.synced, !!s.pulled, S.cantSyncNote(), getProfiles().map((p) => [p.id, p.name])]); };
  let last = null;
  const render = () => { last = sig(); const v = S.hasAccount() ? signedInView(render, deletable) : signedOutView(deletable); root.replaceChildren(...(v.groups || [grp('Account', ...v)])); };
  render();
  const off = S.onSyncChange(() => {
    if (!root.isConnected) { off(); return; }
    // Don't wipe what someone is typing (inline rename).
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
  // One "Sign in" entry: the sign-in sheet holds every way in.
  return [
    nameAndPicture(() => ctx.rerender(), { signedIn: false }),
    h('div.set-row.col',
      h('div.set-text',
        h('span.set-label', 'Sync across your devices', infoBtn('How sync works', ['An account keeps your data on a server so every device you sign in on shows the same data, and a lost phone loses nothing.', 'Creating an account on this server needs an invite from its owner. You can also use your own free server (Settings › Advanced).'])),
        h('span.set-desc', googleOnly() ? 'One account for your household holds your data and keeps it the same on every device. You sign in with Google.' : 'One account for your household holds your data and keeps it the same on every device. Your password keeps other people out.')),
      h('div.set-actions.acct-actions',
        h('button.btn.primary', { type: 'button', id: 'acct-signin', onclick: () => openSignIn() }, 'Sign in'),
        h('button.btn.secondary', { type: 'button', id: 'acct-create', onclick: () => openCreate() }, 'Create account')),
      h('button.link-btn.acct-link', { type: 'button', id: 'acct-have-invite', onclick: () => ctx.startInviteFlow?.({}) }, 'I have an invite code')),
  ].filter(Boolean);
}

function statusLine() {
  const st = S.syncTrouble(); // nothing about sync shows while it works
  if (!st || st.kind === 'cant') return null;
  const kids = [h('span', st.text)];
  if (st.kind === 'update') kids.push(h('button.btn.primary.small', { type: 'button', onclick: () => location.reload() }, icon('refresh', { size: 16 }), 'Reload'));
  if (st.kind === 'error' || st.kind === 'offline') kids.push(h('button.btn.ghost.small', { type: 'button', id: 'acct-sync-retry', onclick: async (e) => { await busy(e.currentTarget, 'Trying…', null, () => S.syncNow()); ctx.rerender?.(); } }, icon('refresh', { size: 16 }), 'Try again'));
  return h(`p.acct-status.${st.kind}`, { role: 'status', 'aria-live': 'polite' }, ...kids);
}

/** What can't be uploaded stays on this device only. */
function cantSyncLine() {
  const t = S.cantSyncNote();
  return t ? h('p.acct-cantsync', { role: 'status' }, t) : null;
}

function signedInView(rerender, deletable = false) {
  const st = S.syncStatus();
  const out = [];
  // A warning block shows only when sync is NOT working.
  const syncBlock = () => {
    const kids = [statusLine(), cantSyncLine()].filter(Boolean);
    return kids.length ? h('div.set-row.col.acct-syncblock', kids) : null;
  };
  if (st?.kind === 'expired') {
    { const b = syncBlock(); if (b) out.push(b); }
    out.push(h('div.set-actions.pad',
      h('button.btn.primary.small', { type: 'button', onclick: () => openSignIn({ username: S.syncState().username }) }, 'Sign in again'),
      h('button.btn.ghost.small', { type: 'button', onclick: () => openSignOut() }, 'Sign out')));
    return out;
  }
  const sb = syncBlock();
  const bottom = h('div.set-actions.pad.acct-bottom',
    h('button.btn.secondary.small', { type: 'button', onclick: () => openSignOut() }, icon('logOut', { size: 16 }), 'Sign out'),
    h('button.btn.danger-ghost.small', { type: 'button', onclick: () => openDeleteAccount() }, 'Delete account'));
  // Google-only: sign-in and devices are short, so they sit on this page instead of their own screens.
  if (googleOnly()) return { groups: [grp('Account', nameAndPicture(rerender), sb), ...inlineGroups(rerender), grp(null, bottom)] };
  return [nameAndPicture(rerender), navRows(rerender), sb, bottom].filter(Boolean);
}

function inlineGroups(rerender) {
  const gdesc = h('span.set-desc', { id: 'acct-google-desc' }, 'Continue with Google to sign in');
  const dbox = h('div.acct-details', { id: 'acct-devices' }, h('p.set-desc.pad', 'Loading devices…'));
  loadInfo(rerender, (info) => {
    gdesc.textContent = info.google ? 'Connected. It’s how you sign in on a new device.' : 'Not connected yet. An owner of your household can link it.';
    dbox.replaceChildren(devicesBlock(info, rerender, false));
  }, (e) => dbox.replaceChildren(h('p.set-desc.pad', `Couldn’t load your devices: ${e.message}`)));
  return [
    grp('Sign in', h('div.set-row.acct-method', { id: 'acct-google-row', 'data-method': 'google' }, icon('google', { size: 22 }), h('div.set-text', h('span.set-label', 'Google'), gdesc))),
    grp('Signed-in devices', dbox),
  ];
}

export function credentialsRow(rerender) {
  if (googleOnly()) return null;
  const s = S.syncState();
  const info = cachedInfo();
  const noPw = info?.hasPassword === false;
  return h('div.set-row.col.acct-block.acct-cred',
    h('div.acct-cred-line',
      h('div.set-text', h('span.set-label', 'Username'), h('span.set-desc', { id: 'acct-username' }, s.username || '')),
      h('button.btn.ghost.small', { type: 'button', id: 'acct-username-btn', onclick: () => openUsername(rerender) }, 'Change')),
    info?.googleOnly || googleOnly() ? null : h('div.acct-cred-line',
      h('div.set-text', h('span.set-label', 'Password'), h('span.set-desc', noPw ? 'Not set yet' : 'Signs you in on new devices')),
      noPw ? null : h('button.btn.ghost.small', { type: 'button', id: 'acct-pw-btn', onclick: () => openChangePassword() }, 'Change password')));
}

/** Whether this device's data is still outside the account, and whether it can go in now. */
export function outsideAccount(p) {
  if (!S.hasAccount() || !S.accountsAvailable() || S.isSynced(p.id)) return null;
  return { canSync: !!readProfileForSync(p.id) && S.canSyncProfiles() && !getProfiles().some((x) => x.id !== p.id && S.isSynced(x.id)), waiting: S.isSignedIn() && !S.syncState().pulled };
}

function nameAndPicture(rerender, { signedIn = true } = {}) {
  const p = getActiveProfile();
  const out = signedIn ? outsideAccount(p) : null;
  const err = h('p.form-error', { role: 'alert' });
  const s = S.syncState();
  const shown = signedIn ? (s.displayName || p.name) : p.name;
  return h('div.set-row.col.acct-block.acct-nameblock',
    h('div.acct-cred-line',
      avatarEl(p, 40),
      signedIn && !handlesShown() ? h('div.set-text', h('span.set-label', { id: 'acct-name' }, shown), h('span.set-desc', 'Your name and picture'))
        : h('div.set-text', h('span.set-label', 'Name & picture'), h('span.set-desc', { id: 'acct-name' }, shown), signedIn && s.username ? h('span.set-desc.acct-handle', { id: 'acct-handle' }, `@${s.username}`) : null),
      h('button.btn.ghost.small', { type: 'button', id: 'acct-name-btn', onclick: () => openProfileEditor(p, { onDone: () => rerender() }) }, 'Change')),
    out ? h('div.acct-prof-local', h('span.device-only-tag', icon('phone', { size: 13 }), 'On this device only'), out.canSync ? h('button.btn.secondary.small', { type: 'button', onclick: () => syncOne(p, err, rerender) }, icon('cloud', { size: 16 }), 'Sync to account') : null) : null,
    out?.waiting ? h('p.set-desc', 'Your account hasn’t finished downloading to this device yet. Once it has, you can add this device’s data to it.') : null,
    err);
}

export function profilesSection() {
  return h('section.set-group', h('h2.set-title', 'Name & picture'), h('div.card.set-card', nameAndPicture(() => ctx.rerender(), { signedIn: false })));
}

// Last account details per account id: re-renders reuse them instead of flashing "Loading…" (flicker on iOS).
let infoCache = null; // { id, json, info }
export const cachedInfo = () => (infoCache && infoCache.id === S.syncState().accountId ? infoCache.info : null);
export const noPassword = () => cachedInfo()?.hasPassword === false;

/** Run `run(proof)` without proof; on NEED_PROOF ask for the password (or a fresh Google sign-in) and run it again. */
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

/** Fetch the account details and refresh the cache; re-render the page only when the security state changed. */
export function loadInfo(rerender, fill, onError) {
  const id = S.syncState().accountId;
  const cached = cachedInfo();
  if (cached) fill(cached);
  S.accountInfo().then((info) => {
    const json = JSON.stringify(info);
    const same = infoCache && infoCache.id === id && infoCache.json === json;
    const pwChanged = infoCache?.info?.hasPassword !== info.hasPassword;
    infoCache = { id, json, info };
    if (!same || !cached) { if (pwChanged && cached) rerender(); else fill(info); }
    else if (pwChanged) rerender();
    if (!cached && info.hasPassword === false) rerender();
  }).catch((e) => { if (!cached) onError(e); });
}

/** The account details, read again now. */
export async function readInfo() {
  const id = S.syncState().accountId, info = await S.accountInfo();
  infoCache = { id, json: JSON.stringify(info), info };
  return info;
}

export function signInSummary(info) {
  if (info?.googleOnly || googleOnly()) return 'Google';
  if (!info) return 'Password, passkeys, Google';
  const parts = [info.hasPassword === false ? null : 'Password', (info.passkeys || []).length ? biometric().name === 'passkey' ? 'Passkey' : biometric().name : null, info.google ? 'Google' : null].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Choose a password';
}
export function devicesSummary(info) {
  if (!info) return 'This device and others you sign in on';
  const n = (info.sessions || []).length - 1;
  return n <= 0 ? 'Only this device' : `This device and ${n} other${n === 1 ? '' : 's'}`;
}

function navRow(id, label, route, summary) {
  const desc = h('span.set-desc', summary);
  const el = h('button.set-row.acct-nav', { type: 'button', id, onclick: () => ctx.go(route) },
    h('span.set-text', h('span.set-label', label), desc), icon('chevronRight', { size: 18 }));
  return { el, desc };
}
function navRows(rerender) {
  const a = navRow('acct-signin-row', 'Ways to sign in', 'settings/account/signin', signInSummary(cachedInfo()));
  const b = navRow('acct-devices-row', 'Signed-in devices', 'settings/account/devices', devicesSummary(cachedInfo()));
  loadInfo(rerender, (info) => { a.desc.textContent = signInSummary(info); b.desc.textContent = devicesSummary(info); }, () => {});
  return h('div.acct-navs', a.el, b.el);
}
