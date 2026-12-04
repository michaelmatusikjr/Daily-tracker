// Settings › Account (SYNC.md › Client flows): create / sign in / passkeys / recovery, the profile
// picker, devices, password, sign out and delete. All text goes through h() (never innerHTML).
import { h, openSheet, toast, confirmDialog, choose, isSheetOpen } from './ui.js';
import { icon } from './icons.js';
import { getProfiles, getActiveProfile, updateProfile, readProfileForSync, removePlaceholderProfile, isFreshInstall, switchProfile, addProfile } from './store.js';
import { pushConfig, pushConfigured, pushEnabled } from './push.js';
import { isOwner, inviteRow } from './invites.js';
import { friendsBlock } from './friends.js';
import { signInHint } from './ownServer.js';
import { infoBtn } from './info.js';
import { fmtDateShort, toKey } from './dates.js';
import * as S from './sync.js';
import { avatarEl, performDeleteProfile, openProfileEditor, confirmDeleteProfile } from './profiles.js';
import { photosOfProfiles } from './attachments.js';
import { ctx } from './ctx.js';
import { mountGoogle, googleConfigured } from './google.js';
import { biometric } from './platform.js';

const nameKey = (n) => String(n || '').trim().toLowerCase();
const dateOf = (ms) => (Number.isFinite(ms) ? fmtDateShort(toKey(new Date(ms))) : '');

function field(label, input, hint = null) {
  return h('label.field.acct-field', h('span.field-label', label), input, hint ? h('span.field-hint', hint) : null);
}
const pwInput = (label, auto = 'current-password') => h('input.input', { type: 'password', autocomplete: auto, 'aria-label': label, spellcheck: false });

// What the Google sign-in passphrase is for (one ⓘ wherever it's chosen).
const passphraseInfo = () => infoBtn('What the passphrase is for', [
  'Google proves it’s you, but Google never gets the key to your data. Your data stays end-to-end encrypted.',
  'The passphrase unlocks your data when you sign in with Google on a new device. A device that’s already set up doesn’t ask for it.',
  'It can be the same as your password. If you forget it, your recovery key still works.',
]);

// Face ID first (#88): one ⓘ wherever Face ID / passkey sign-in is offered.
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const faceIdInfo = () => {
  const b = biometric();
  return infoBtn(`About ${b.name} sign-in`, [
    `${cap(b.name)} unlocks your data on your devices. The key to your data never leaves them: it stays end-to-end encrypted.`,
    b.apple ? 'Your Apple devices share it through iCloud Keychain, so your other iPhone, iPad or Mac can sign in with it too.' : 'A passkey saved in your phone’s or browser’s password manager works on your other devices too.',
    'Your recovery key is the backup.',
  ]);
};
const OFFER_KEY = 'dailyTracker:faceIdOffer'; // { accountId: 1 } once the post-sign-in offer was answered on this device
function offerAnswered(id) { try { return !!JSON.parse(localStorage.getItem(OFFER_KEY) || '{}')[id]; } catch { return false; } }
function rememberOffer() {
  const id = S.syncState().accountId;
  if (!id) return;
  try { const m = JSON.parse(localStorage.getItem(OFFER_KEY) || '{}'); m[id] = 1; localStorage.setItem(OFFER_KEY, JSON.stringify(m)); } catch { /* ignore */ }
}
/** The "Turn on Face ID sign-in" offer after a sign-in: a platform authenticator, the data key on hand, not unlocked by a passkey already. */
async function shouldOfferFaceId() {
  if (!S.passkeysSupported() || S.unlockedWithPasskey() || S.unlockSetupPending() || offerAnswered(S.syncState().accountId)) return false;
  if (!(await S.hasLocalKey())) return false;
  return S.platformAuthenticator();
}

/**
 * "Turn on Face ID sign-in": one tap creates a passkey with PRF and attaches the wrap. `required` (a Google account
 * made without a passphrase): declining, or a device that gives no PRF output, leads to choosing a passphrase.
 * onDone() runs once, however the sheet ends.
 */
function openFaceIdSheet({ required = false, onDone = () => {} } = {}) {
  const b = biometric();
  const err = h('p.form-error', { role: 'alert' });
  let finished = false;
  const end = (then) => { finished = true; sheet.close(); then(); };
  const go = h('button.btn.primary.acct-faceid', { type: 'button', id: 'acct-faceid-on' }, icon('key', { size: 16 }), b.turnOn);
  go.onclick = async () => {
    // The device's setup key ran out (7 days): the recovery key (or passphrase) is asked for, then the passkey is added.
    if (!(await S.hasLocalKey())) { end(() => { openAddPasskey(() => onDone()); }); return; }
    const r = await busy(go, 'Waiting…', err, () => S.addPasskey({}));
    if (!r) return;
    rememberOffer();
    if (r.prf) { end(() => { toast(`${b.on}. It unlocks your data on your devices.`, { force: true, duration: 6000 }); onDone(); }); return; }
    if (required) { end(() => openPassphrase({ setup: true, note: 'This device made a passkey, but it can’t unlock your data with it (that needs a newer system, such as iOS 18). Choose a passphrase instead: it unlocks your data when you sign in with Google on a new device.', onDone })); return; }
    end(() => { toast('Passkey added. New devices will ask for your password once.', { force: true, duration: 6000 }); onDone(); });
  };
  const text = required
    ? `Use ${b.name} to sign in and to unlock your data on your devices. It replaces a passphrase.`
    : `Next time, sign in and unlock your data with ${b.name} instead of typing.`;
  const sheet = openSheet({
    title: b.turnOn, cls: 'acct',
    content: [h('p.set-desc', text, faceIdInfo()), h('div.set-actions', go), err],
    footer: required
      ? [h('button.btn.ghost', { type: 'button', id: 'acct-faceid-passphrase', onclick: () => end(() => openPassphrase({ setup: true, onDone })) }, 'Use a passphrase instead')]
      : [h('button.btn.ghost', { type: 'button', id: 'acct-faceid-later', onclick: () => { rememberOffer(); end(onDone); } }, 'Not now')],
    // Dismissed: an optional offer counts as "not now"; a required one stays pending (Settings, and the next app start, offer it again).
    onClose: () => { if (finished) return; finished = true; if (!required) rememberOffer(); onDone(); },
  });
}

/** App start: an account whose unlock setup didn't finish (app closed mid-way) is asked again, once per start. */
export function resumeUnlockSetup() {
  if (!S.unlockSetupPending() || isSheetOpen() || document.querySelector('.onboarding')) return;
  openFaceIdSheet({ required: true, onDone: () => ctx.rerender?.() });
}

/** Settings › Account & sync while the unlock setup is unfinished. */
function setupBlock(rerender) {
  const b = biometric();
  return h('div.set-row.col.acct-block.acct-setup-pending',
    h('span.set-label', `Finish setting up ${b.name}`, faceIdInfo()),
    h('span.set-desc', `Right now only your recovery key can unlock your data on a new device. Turn on ${b.name}, or choose a passphrase.`),
    h('div.set-actions',
      h('button.btn.primary.small', { type: 'button', id: 'acct-setup-faceid', onclick: () => openFaceIdSheet({ required: true, onDone: rerender }) }, icon('key', { size: 16 }), b.turnOn),
      h('button.btn.secondary.small', { type: 'button', onclick: () => openPassphrase({ setup: true, onDone: rerender }) }, 'Use a passphrase')));
}

/**
 * One secret field that can switch between ways to unlock (modes: 'password', 'passphrase', 'recovery'),
 * with a "Use … instead" link for each other one.
 */
const SECRET_LABEL = { password: 'Password', passphrase: 'Passphrase', recovery: 'Recovery key' };
const SECRET_WORD = { password: 'password', passphrase: 'passphrase', recovery: 'recovery key' };
function secretPicker(modes) {
  let mode = modes[0];
  const inputs = {
    password: pwInput('Password'), passphrase: pwInput('Passphrase'),
    recovery: h('input.input.mono', { type: 'text', autocomplete: 'off', spellcheck: false, 'aria-label': 'Recovery key', placeholder: 'XXXX XXXX …' }),
  };
  const label = h('span.field-label');
  const links = h('div.acct-secret-links');
  const field = h('label.field.acct-field', label, ...modes.map((m) => inputs[m]));
  const show = () => {
    label.textContent = SECRET_LABEL[mode];
    for (const m of modes) inputs[m].hidden = m !== mode;
    links.replaceChildren(...modes.filter((m) => m !== mode).map((m) => h('button.link-btn', { type: 'button', onclick: () => { mode = m; show(); inputs[m].focus(); } }, `Use ${SECRET_WORD[m]} instead`)));
  };
  show();
  return { field, links, get: () => ({ [mode]: inputs[mode].value }), empty: () => !inputs[mode].value.trim(), mode: () => mode, focus: () => inputs[mode].focus() };
}
/** Ways to unlock a signed-in but locked device (passkey without PRF, or Google on a new device). */
function unlockModes() {
  const s = S.syncState();
  const lw = s.lockWith;
  if (!lw) return ['password', 'recovery'];
  const google = s.via === 'google';
  const order = google ? ['passphrase', 'password'] : ['password', 'passphrase'];
  return [...order.filter((m) => (m === 'password' ? lw.pw : lw.gp)), 'recovery'];
}
function unlockText(modes) {
  const s = S.syncState();
  if (s.via === 'google' && s.lockWith?.prf && S.passkeysSupported()) {
    const alt = modes[0] === 'recovery' ? 'your recovery key' : `your ${SECRET_WORD[modes[0]]}`;
    return `Signed in with Google as ${s.username}. Unlock your encrypted data on this device with ${biometric().name}, or enter ${alt}.`;
  }
  if (s.via === 'google') return `Signed in with Google as ${s.username}. Enter your ${SECRET_WORD[modes[0]]} once on this device to unlock your encrypted data.`;
  if (modes[0] === 'password') return `Signed in as ${s.username}. This passkey can’t unlock your encrypted data by itself, so enter your password once on this device.`;
  return `Signed in as ${s.username}. This passkey can’t unlock your encrypted data by itself, so enter your ${SECRET_WORD[modes[0]]} once on this device.`;
}
/** "Unlock with Face ID" for a Google sign-in on a new device whose account has Face ID passkeys. */
function faceIdUnlockBtn(err, onOk, id = 'acct-unlock-faceid') {
  if (!S.syncState().lockWith?.prf || !S.passkeysSupported()) return null;
  return h('button.btn.primary.acct-faceid', { type: 'button', id, onclick: async (e) => {
    const r = await busy(e.currentTarget, 'Waiting…', err, () => S.unlockWithPasskey());
    if (r) onOk(r);
  } }, icon('key', { size: 16 }), biometric().unlock);
}
/** After unlocking a Google sign-in with the recovery key (passphrase forgotten): offer a new passphrase, then go on. */
function afterUnlock(r, hadPassphrase) {
  if (r.recovered && hadPassphrase) { openPassphrase({ reset: true, onDone: () => afterSignIn({ created: false, error: r.error }) }); return; }
  afterSignIn({ created: false, error: r.error });
}

/** Run an async action with the button disabled and a busy label; errors go to errEl. */
async function busy(btn, label, errEl, fn) {
  const old = [...btn.childNodes];
  btn.disabled = true;
  btn.replaceChildren(label);
  if (errEl) errEl.textContent = '';
  try { return await fn(); } catch (e) {
    if (errEl) errEl.textContent = e?.message || 'Something went wrong';
    else toast(e?.message || 'Something went wrong', { force: true, duration: 6000 });
    return undefined;
  } finally { btn.disabled = false; btn.replaceChildren(...old); }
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
  const sig = () => { const s = S.syncState(); const st = S.syncStatus(); return JSON.stringify([S.hasAccount(), s.username, st?.kind === 'busy' ? 'ok' : st?.kind, s.synced, !!s.pulled, S.cantSyncNote(), getProfiles().map((p) => [p.id, p.name])]); };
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
  return [
    h('div.set-row.col.acct-block', h('span.set-label', 'Profiles'), profileList(() => ctx.rerender(), { signedIn: false, deletable }), deletable ? profileFoot() : null),
    h('div.set-row.col',
      h('div.set-text',
        h('span.set-label', 'Sync across your devices', infoBtn('How sync works', ['An account keeps your profiles on a server so every device you sign in on shows the same data, and a lost phone loses nothing.', 'Your data is encrypted on your phone before it is uploaded: the server only holds scrambled data it can’t read. Your password (or recovery key) is what unlocks it, so keep your recovery key safe.', 'Creating an account on this server needs an invite from its owner. You can also use your own free server (Settings › Advanced).'])),
        h('span.set-desc', 'One account for your household holds your profiles and keeps them the same on every device. It’s end-to-end encrypted: only your devices can read it.')),
      // Face ID first (#88): the biometric sign-in leads, when this browser has passkeys at all.
      S.passkeysSupported() ? h('div.set-actions.acct-actions', h('button.btn.primary.acct-faceid', { type: 'button', id: 'acct-signin-faceid', onclick: (e) => passkeyFlow(e.currentTarget) }, icon('key', { size: 16 }), biometric().signIn)) : null,
      h('div.set-actions.acct-actions',
        h('button.btn.secondary', { type: 'button', onclick: () => openSignIn() }, 'Sign in'),
        h('button.btn.secondary', { type: 'button', onclick: () => openCreate() }, 'Create account')),
      h('button.link-btn.acct-link', { type: 'button', onclick: () => openRecovery() }, 'Forgot password? Use recovery key'),
      h('button.link-btn.acct-link', { type: 'button', id: 'acct-have-invite', onclick: () => ctx.startInviteFlow?.({}) }, 'I have an invite code')),
    inviteRow(),
  ].filter(Boolean);
}

function statusLine() {
  const st = S.syncStatus();
  if (!st) return null;
  const kids = [h('span', st.text)];
  if (st.kind === 'update') kids.push(h('button.btn.primary.small', { type: 'button', onclick: () => location.reload() }, icon('refresh', { size: 16 }), 'Reload'));
  return h(`p.acct-status.${st.kind}`, { role: 'status', 'aria-live': 'polite' }, ...kids);
}

/** What can't be uploaded (too large, refused by the server): it stays on this device only. */
function cantSyncLine() {
  const t = S.cantSyncNote();
  return t ? h('p.acct-cantsync', { role: 'status' }, t) : null;
}

function signedInView(rerender, deletable = false) {
  const s = S.syncState();
  const st = S.syncStatus();
  const out = [];
  out.push(h('div.set-row.acct-head',
    h('span.acct-user', icon('user', { size: 20 })),
    h('div.set-text', h('span.set-label', s.username || 'Account'), statusLine(), cantSyncLine()),
    st && ['ok', 'error', 'offline'].includes(st.kind) ? h('button.btn.ghost.small', { type: 'button', onclick: async (e) => { await busy(e.currentTarget, 'Syncing…', null, () => S.syncNow()); rerender(); } }, icon('refresh', { size: 16 }), 'Sync now') : null));
  if (st?.kind === 'expired') {
    out.push(h('div.set-actions.pad',
      h('button.btn.primary.small', { type: 'button', onclick: () => openSignIn({ username: s.username }) }, 'Sign in again'),
      S.passkeysSupported() ? h('button.btn.secondary.small', { type: 'button', onclick: (e) => passkeyFlow(e.currentTarget) }, icon('key', { size: 16 }), 'Passkey') : null,
      h('button.btn.ghost.small', { type: 'button', onclick: () => openSignOut() }, 'Sign out')));
    out.push(profilesBlock(rerender, deletable));
    return out;
  }
  if (st?.kind === 'locked') { out.push(unlockForm(rerender)); return out; }
  if (S.unlockSetupPending()) out.push(setupBlock(rerender));
  out.push(profilesBlock(rerender, deletable));
  out.push(detailsBlock(rerender));
  if (pushConfigured() && !pushEnabled()) {
    out.push(h('div.set-row.col.acct-block',
      h('span.set-label', 'Get set up'),
      h('span.set-desc', 'Closed-app reminders aren’t on for this device yet. The setup guide turns them on in a few taps and sends a test notification.'),
      h('div.set-actions', h('button.btn.secondary.small', { type: 'button', id: 'acct-setup', onclick: () => ctx.startInviteFlow?.({ start: 'notify' }) }, icon('bell', { size: 16 }), 'Set up notifications'))));
  }
  const fr = friendsBlock(rerender);
  if (fr) out.push(fr);
  const inv = inviteRow();
  if (inv) out.push(inv);
  out.push(h('div.set-actions.pad.acct-bottom',
    h('button.btn.secondary.small', { type: 'button', id: 'acct-pw-btn', onclick: () => (noPassword() ? openAddPassword() : openChangePassword()) }, noPassword() ? 'Add a password' : 'Change password'),
    h('button.btn.secondary.small', { type: 'button', onclick: () => openSignOut() }, icon('logOut', { size: 16 }), 'Sign out'),
    h('button.btn.danger-ghost.small', { type: 'button', onclick: () => openDeleteAccount() }, 'Delete account')));
  return out;
}

/** Each profile with "Synced" or "On this device only" + "Sync to account". */
function profileList(rerender, { signedIn = true, deletable = false } = {}) {
  const active = getActiveProfile();
  return h('ul.acct-profiles', { role: 'list' }, getProfiles().map((p) => {
    const synced = signedIn && S.isSynced(p.id);
    const readable = !!readProfileForSync(p.id);
    const li = h('li.acct-prof');
    const err = h('p.form-error', { role: 'alert' });
    const syncBtn = h('button.btn.secondary.small', { type: 'button', onclick: () => syncOne(p, li, err, rerender) }, icon('cloud', { size: 16 }), 'Sync to account');
    const avail = S.accountsAvailable();
    const canSync = signedIn && !synced && readable && S.canSyncProfiles();
    li.append(...[avatarEl(p, 32), h('div.acct-prof-text',
      h('span.acct-prof-name', p.name, p.id === active?.id ? h('span.acct-prof-current', ' · current') : null),
      avail && synced ? h('span.badge.ok.small-badge', icon('cloud', { size: 13 }), 'Synced') : null),
    h('button.btn.ghost.small.acct-prof-edit', { type: 'button', 'aria-label': `Edit ${p.name}`, onclick: () => openProfileEditor(p) }, icon('edit', { size: 16 }), 'Edit'),
    deletable ? h('button.btn.ghost.small.acct-prof-del', { type: 'button', 'aria-label': `Delete ${p.name}`, disabled: getProfiles().length < 2 || null, title: getProfiles().length < 2 ? 'Keep at least one profile' : null, onclick: () => confirmDeleteProfile(p) }, icon('trash', { size: 16 }), 'Delete') : null,
    // Not in the account: its own line under the profile (the tag, and "Sync to account" when possible).
    avail && !synced ? h('div.acct-prof-local', h('span.device-only-tag', icon('phone', { size: 13 }), 'On this device only'), canSync ? syncBtn : null) : null,
    err].filter(Boolean));
    return li;
  }));
}

/** Profiles (no account server set up): the same list, without sync labels. */
export function profilesSection({ deletable = false } = {}) {
  const signedIn = deletable && S.hasAccount();
  return h('section.set-group', h('h2.set-title', 'Profiles'), h('div.card.set-card',
    h('div.set-row.col.acct-block', profileList(() => ctx.rerender(), { signedIn, deletable })),
    deletable ? h('div.set-actions.pad', h('button.btn.secondary.small', { type: 'button', id: 'prof-add', onclick: () => openProfileEditor(null) }, icon('plus', { size: 16 }), 'Add profile')) : null,
    deletable ? h('p.set-desc.pad', getProfiles().length < 2 ? 'Keep at least one profile, so this one can’t be deleted.' : 'Deleting a profile removes all of its tasks, habits, workouts, journal and settings. It can’t be recovered; export a backup first if you might need it.') : null));
}

/** Add profile + the delete note, under the profile list on Settings › Account & sync (#87). */
function profileFoot() {
  return h('div.acct-prof-foot',
    h('div.set-actions.pad', h('button.btn.secondary.small', { type: 'button', id: 'prof-add', onclick: () => openProfileEditor(null) }, icon('plus', { size: 16 }), 'Add profile')),
    h('p.set-desc.pad', getProfiles().length < 2 ? 'Keep at least one profile, so this one can’t be deleted.' : 'Deleting a profile removes all of its tasks, habits, workouts, journal and settings. It can’t be recovered; export a backup first if you might need it.'));
}

function profilesBlock(rerender, deletable = false) {
  const list = profileList(rerender, { deletable });
  const waiting = S.isSignedIn() && !S.syncState().locked && !S.syncState().pulled && getProfiles().some((p) => !S.isSynced(p.id));
  return h('div.set-row.col.acct-block', h('span.set-label', 'Profiles'), list,
    waiting ? h('p.set-desc', 'Your account hasn’t finished downloading to this device yet. Once it has, you can add this device’s profiles to it.') : null,
    deletable ? profileFoot() : null);
}

/** The last account details say this account has no password (made with Google). */
const noPassword = () => infoCache?.user === S.syncState().username && infoCache?.info?.hasPassword === false;

/** Settings › Account: Google sign-in on/off and its passphrase. */
function googleBlock(info, rerender) {
  if (!info.google && !googleConfigured()) return null;
  const b = biometric();
  const hasPrf = (info.passkeys || []).some((k) => k.prf);
  const hasGp = info.passphrase !== false; // older servers don't say: assume one
  const desc = !info.google
    ? 'Sign in with your Google account as well as your password. Your data stays end-to-end encrypted: a passphrase you choose unlocks it on new devices.'
    : hasPrf ? `On. Sign in with your Google account; a new device unlocks your data with ${b.name}${hasGp ? ' or your passphrase' : ''}.`
      : hasGp ? 'On. Sign in with your Google account; a new device asks for your passphrase once.' : 'On. Sign in with your Google account.';
  // The passphrase is a secondary, backup way to unlock (Face ID first).
  const pass = !info.google ? null : h('div.acct-passphrase',
    h('span.set-desc', hasGp ? `Passphrase: on, as a backup for devices that can’t use ${b.name}.` : `Passphrase: off. ${hasPrf ? `${cap(b.name)} unlocks your data on a new device.` : ''}`.trim()),
    h('div.set-actions', hasGp
      ? [h('button.btn.ghost.small', { type: 'button', id: 'acct-google-pass', onclick: () => openPassphrase({ info, onDone: rerender }) }, 'Change passphrase'),
        h('button.btn.ghost.small', { type: 'button', id: 'acct-pass-remove', onclick: (e) => removePassphraseFlow(e.currentTarget, info, rerender) }, 'Remove passphrase')]
      : h('button.btn.ghost.small', { type: 'button', id: 'acct-pass-add', onclick: () => openPassphrase({ info, onDone: rerender }) }, 'Add a passphrase')));
  return h('div.set-row.col.acct-block.acct-google',
    h('span.set-label', 'Google sign-in', passphraseInfo()),
    h('span.set-desc', desc),
    pass,
    h('div.set-actions', info.google
      ? [h('button.btn.ghost.small', { type: 'button', id: 'acct-google-remove', onclick: async (e) => {
          const b = e.currentTarget; // gone once the click event is over (after the await)
          if (info.hasPassword === false) { toast('Add a password first: without Google, it’s how you sign in.', { force: true, duration: 6000 }); return; }
          if (!(await confirmDialog('Remove Google sign-in?', 'You’ll sign in with your username and password (or a passkey). Your data isn’t changed.', { ok: 'Remove', danger: true }))) return;
          const password = S.canWrapWithoutSecret() ? null : await askPassword('Enter your password to remove Google sign-in.');
          if (!S.canWrapWithoutSecret() && !password) return;
          const ok = await busy(b, 'Removing…', null, async () => { await S.unlinkGoogle({ password }); return true; });
          if (ok) toast('Google sign-in removed', { force: true });
          rerender();
        } }, 'Remove Google sign-in')]
      : googleConfigured() ? h('button.btn.secondary.small', { type: 'button', id: 'acct-google-add', onclick: () => openPassphrase({ info, link: true, onDone: rerender }) }, 'Add Google sign-in') : null));
}

/** Remove the passphrase: only while a Face ID passkey can unlock (or a password), with a warning; proof as for changing it. */
async function removePassphraseFlow(btn, info, rerender) {
  const b = biometric();
  if (!(info.passkeys || []).some((k) => k.prf) && info.hasPassword === false) {
    toast(`Turn on ${b.name} sign-in first: without a passphrase, it’s how a new device unlocks your data.`, { force: true, duration: 6000 });
    return;
  }
  if (!(await confirmDialog('Remove the passphrase?', `A new device then unlocks your data with ${b.name}${info.hasPassword === false ? '' : ' or your password'}. A device that can’t use ${b.name} needs your recovery key.`, { ok: 'Remove', danger: true }))) return;
  const done = () => { toast('Passphrase removed', { force: true }); rerender(); };
  // No proof first (a session under 15 minutes needs none); when the server wants one, the password or Google.
  if (await withProof(btn, info, 'Removing…', 'Enter your password to remove the passphrase.', 'Continue with Google to remove the passphrase.', async (proof) => { await S.removePassphrase(proof); return true; })) done();
}

/**
 * Run `run(proof)` with no proof first; when the server answers "confirm it's you" (code NEED_PROOF), ask for the
 * password, or for an account without a password a fresh Google sign-in, and run it again with that.
 * Resolves true when `run` finished (returned true).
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

/** A small password prompt (resolves with the password, or null when cancelled). */
function askPassword(text) {
  return new Promise((resolve) => {
    const pw = pwInput('Password');
    pw.setAttribute('autofocus', '');
    let value = null;
    const ok = h('button.btn.primary', { type: 'button', onclick: () => { value = pw.value || null; sheet.close(); } }, 'Continue');
    const sheet = openSheet({
      title: 'Confirm it’s you', cls: 'acct',
      content: h('form.form', { onsubmit: (e) => { e.preventDefault(); ok.click(); }, novalidate: true }, h('p.set-desc', text), field('Password', pw), h('button', { type: 'submit', hidden: true })),
      footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel'), ok],
      onClose: () => resolve(value),
    });
  });
}

/** What can prove it's this account's data key on this device (none needed right after signing in). */
async function wrapModes(info) {
  if (S.canWrapWithoutSecret()) return [];
  // With a password, the server also wants it as proof (not just to unwrap): nothing else will do here.
  if (info?.hasPassword !== false) return ['password'];
  const modes = [];
  if (info?.google && (await S.knowsPassphraseWrap())) modes.push('passphrase');
  modes.push('recovery');
  return modes;
}

/**
 * Choose a Google passphrase: link Google (link: then Continue with Google), change it, or set a new one after
 * the recovery key unlocked this device (reset). The data key is checked against this device's before wrapping.
 */
async function openPassphrase({ info = infoCache?.info, link = false, reset = false, setup = false, note = null, onDone = null } = {}) {
  // setup: the step after "Use a passphrase instead" (or no PRF) for a Google account made without one; the data
  // key is on this device (just created, or the unlock setup's local wrap), so nothing is asked to unlock it.
  if (setup && !S.unlockSetupPending()) setup = false;
  const modes = reset || (setup && (await S.hasLocalKey())) ? [] : await wrapModes(info);
  const pick = modes.length ? secretPicker(modes) : null;
  const pp = pwInput('New passphrase', 'new-password'), pp2 = pwInput('Confirm passphrase', 'new-password');
  const err = h('p.form-error', { role: 'alert' });
  // A Google-only account (no password) proves it with a fresh Google sign-in when it changes the passphrase.
  const needGoogle = !link && !reset && (setup ? info?.hasPassword !== true : info?.hasPassword === false) && !S.canWrapWithoutSecret();
  const btn = link || needGoogle ? null : h('button.btn.primary', { type: 'button' }, 'Save passphrase');
  let done = false;
  const check = () => {
    if (pick && pick.empty()) return `Enter your ${SECRET_WORD[pick.mode()]}.`;
    if (pp.value.length < S.PASSPHRASE_MIN) return `The passphrase needs at least ${S.PASSPHRASE_MIN} characters.`;
    if (pp.value !== pp2.value) return 'The passphrases don’t match.';
    return null;
  };
  const finish = (msg) => { done = true; sheet.close(); toast(msg, { force: true, duration: 6000 }); onDone?.(); };
  if (btn) btn.onclick = async () => {
    const bad = check();
    if (bad) { err.textContent = bad; return; }
    const ok = await busy(btn, 'Saving…', err, async () => { await S.setGooglePassphrase({ passphrase: pp.value, unlockWith: pick ? pick.get() : {} }); return true; });
    if (ok) finish('Passphrase saved. Use it when you sign in with Google on a new device.');
  };
  const gslot = h('div.acct-google-slot', { id: 'google-slot-link', hidden: true, 'data-google-slot': 'link' });
  const intro = link
    ? 'Choose a passphrase, then continue with Google to link your Google account.'
    : reset ? 'You unlocked this device with your recovery key. Choose a new passphrase for signing in with Google on new devices.'
      : setup ? (note || 'A passphrase unlocks your data when you sign in with Google on a new device.')
        : 'Your new passphrase unlocks your data when you sign in with Google on a new device.';
  // Never an account whose only wrap is the recovery key, unless the person says so after a clear warning.
  const skip = !setup ? null : h('button.btn.ghost', { type: 'button', id: 'acct-pass-skip', onclick: async () => {
    const b = biometric();
    if (!(await confirmDialog('Use only your recovery key?', `Without ${b.name} or a passphrase, a new device can unlock your data only with your recovery key. If you lose it, your data can’t be recovered. You can turn on ${b.name} or add a passphrase later in Settings › Account & sync.`, { ok: 'Use only the recovery key', danger: true }))) return;
    await S.acceptRecoveryOnly();
    done = true; sheet.close(); onDone?.();
  } }, 'Skip');
  const sheet = openSheet({
    title: link ? 'Add Google sign-in' : reset ? 'New passphrase' : setup ? 'Choose a passphrase' : (info && info.passphrase === false) ? 'Add a passphrase' : 'Change passphrase', cls: 'acct',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); btn?.click(); }, novalidate: true },
      h('p.set-desc', intro, passphraseInfo()),
      pick ? [h('p.field-hint', 'First, unlock your data on this device:'), pick.field, pick.links] : null,
      field('New passphrase', pp, `At least ${S.PASSPHRASE_MIN} characters. Use a passphrase you don’t use anywhere else; it never leaves this device.`),
      field('Confirm passphrase', pp2), err, gslot,
      link && !navigator.onLine ? h('p.set-desc', 'You’re offline. Linking Google needs a connection.') : null,
      h('button', { type: 'submit', hidden: true })),
    footer: setup ? [skip, btn].filter(Boolean) : btn ? [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, reset ? 'Not now' : 'Cancel'), btn] : [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel')],
    onClose: () => { if (!done && (reset || setup)) onDone?.(); },
  });
  if (link || needGoogle) {
    mountGoogle(gslot, { onToken: async (t) => {
      const bad = check();
      if (bad) throw new Error(bad);
      if (needGoogle) { await S.setGooglePassphrase({ passphrase: pp.value, unlockWith: pick ? pick.get() : {}, google: t }); finish('Passphrase saved. Use it when you sign in with Google on a new device.'); return; }
      await S.linkGoogle({ ...t, passphrase: pp.value, unlockWith: pick ? pick.get() : {} });
      finish('Google sign-in added. On a new device, continue with Google and enter your passphrase once.');
    } });
  }
}

/** An account made with Google: add a password (confirmed with Google, since there's no current password). */
async function openAddPassword() {
  const info = infoCache?.info;
  const modes = await wrapModes(info);
  const pick = modes.length ? secretPicker(modes) : null;
  const next = pwInput('New password', 'new-password'), next2 = pwInput('Confirm new password', 'new-password');
  const err = h('p.form-error', { role: 'alert' });
  const gslot = h('div.acct-google-slot', { id: 'google-slot-password', hidden: true, 'data-google-slot': 'password' });
  const sheet = openSheet({
    title: 'Add a password', cls: 'acct',
    content: h('form.form', { onsubmit: (e) => e.preventDefault(), novalidate: true },
      h('p.set-desc', 'With a password you can also sign in with your username, and remove Google sign-in if you want. Confirm with Google to save it.'),
      pick ? [h('p.field-hint', 'First, unlock your data on this device:'), pick.field, pick.links] : null,
      field('New password', next, 'At least 10 characters.'), field('Confirm new password', next2), err, gslot,
      navigator.onLine ? null : h('p.set-desc', 'You’re offline. Adding a password needs a connection.')),
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel')],
  });
  mountGoogle(gslot, { onToken: async (t) => {
    if (pick && pick.empty()) throw new Error(`Enter your ${SECRET_WORD[pick.mode()]}.`);
    if (next.value.length < 10) throw new Error('The new password needs at least 10 characters.');
    if (next.value !== next2.value) throw new Error('The new passwords don’t match.');
    await S.addPassword({ next: next.value, google: t, unlockWith: pick ? pick.get() : {} });
    sheet.close();
    toast('Password added. Your other devices were signed out.', { force: true, duration: 6000 });
    ctx.rerender?.();
  } });
}

async function syncOne(p, li, err, rerender) {
  const clash = S.accountNameClash(p.name, p.id);
  if (!clash) {
    if (!(await S.syncProfiles([p.id]))) { err.textContent = 'Your account hasn’t finished downloading yet. Try again once it has synced.'; return; }
    toast(`${p.name} will sync to your account`, { force: true }); rerender(); return;
  }
  // Names are unique in an account: rename first, inline.
  if (li.querySelector('.acct-rename')) return;
  const input = h('input.input', { type: 'text', maxlength: 40, value: p.name, 'aria-label': `New name for ${p.name}` });
  const go = async () => {
    const n = input.value.trim();
    if (!n) { err.textContent = 'Please enter a name.'; return; }
    if (S.accountNameClash(n, p.id)) { err.textContent = `Another profile in your account is called “${n}”. Choose a different name.`; return; }
    if (!S.canSyncProfiles()) { err.textContent = 'Your account hasn’t finished downloading yet. Try again once it has synced.'; return; }
    if (!updateProfile(p.id, { name: n })) { err.textContent = 'Couldn’t save – storage is full.'; return; }
    await S.syncProfiles([p.id]);
    toast(`${n} will sync to your account`, { force: true });
    rerender();
  };
  err.textContent = `Your account already has a profile called “${clash.name}”. Rename this one to sync it.`;
  li.append(h('form.acct-rename.inline-form', { onsubmit: (e) => { e.preventDefault(); go(); } }, input, h('button.btn.primary.small', { type: 'submit' }, 'Rename and sync')));
  input.focus();
}

/** Passkeys and signed-in devices (loaded from the server). */
// Last passkeys/devices answer, per account: every Settings re-render (any toggle) rebuilds this block,
// and showing "Loading…" until the server answers made everything below it jump (flicker on iOS).
let infoCache = null; // { user, json, info }
function detailsBlock(rerender) {
  const user = S.syncState().username;
  const cached = infoCache && infoCache.user === user ? infoCache : null;
  const box = h('div.acct-details');
  const fill = (info) => {
    // Face ID first (#88): passkeys lead the account details.
    const bio = biometric();
    const prfCount = info.passkeys.filter((k) => k.prf).length;
    const addBtn = S.passkeysSupported() ? h('button.btn.secondary.small', { type: 'button', id: 'acct-faceid-add', onclick: () => openAddPasskey(rerender) }, icon('key', { size: 16 }), 'Add a passkey') : null;
    if (addBtn) S.platformAuthenticator().then((pa) => { if (pa) addBtn.replaceChildren(icon('key', { size: 16 }), bio.turnOn); });
    const pk = h('div.set-row.col.acct-block.acct-passkeys',
      h('span.set-label', bio.name === 'passkey' ? 'Passkeys' : `${bio.name} & passkeys`, faceIdInfo()),
      h('span.set-desc', `Sign in and unlock your data with ${bio.name === 'passkey' ? 'Face ID, Touch ID or your device’s screen lock' : bio.name}.`),
      info.passkeys.length ? h('ul.acct-list', { role: 'list' }, info.passkeys.map((k) => h('li',
        h('div.set-text', h('span', k.name), h('span.set-desc', `Added ${dateOf(k.createdAt)}${k.prf ? ' · unlocks your data' : info.hasPassword === false ? ' · a new device also needs your passphrase or recovery key' : ' · needs your password on a new device'}`)),
        h('button.btn.ghost.small', { type: 'button', 'aria-label': `Remove passkey ${k.name}`, onclick: async (e) => {
          const b = e.currentTarget; // gone once the click event is over (after the await)
          // The last way to unlock besides the recovery key: say so plainly (the server refuses it otherwise).
          const last = k.prf && prfCount === 1 && info.hasPassword === false && info.passphrase === false;
          const lastText = `“${k.name}” is the only way besides your recovery key to unlock your data on a new device. Without it, a new device needs your recovery key; if you lose that too, your data can’t be recovered. Add a passphrase first to keep a backup.`;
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
        } }, 'Remove')))) : null,
      addBtn ? h('div.set-actions', addBtn) : null);
    const dv = h('div.set-row.col.acct-block',
      h('span.set-label', 'Signed-in devices'),
      h('ul.acct-list', { role: 'list' }, info.sessions.map((d) => h('li',
        h('div.set-text', h('span', d.deviceName), h('span.set-desc', d.current ? 'This device' : `Last used ${dateOf(d.lastSeen)}`)),
        d.current ? null : h('button.btn.ghost.small', { type: 'button', 'aria-label': `Sign out ${d.deviceName}`, onclick: async () => {
          if (!(await confirmDialog(`Sign out ${d.deviceName}?`, 'That device stops syncing until someone signs in there again. Its data stays on it.', { ok: 'Sign out', danger: true }))) return;
          try { await S.signOutDevice(d.id); toast('Signed out that device', { force: true }); } catch (x) { toast(x.message, { force: true }); }
          rerender();
        } }, 'Sign out')))));
    box.replaceChildren(...[pk, googleBlock(info, rerender), dv].filter(Boolean));
    // An account made with Google has no password until one is added.
    const pwBtn = box.closest('.acct-panel')?.querySelector('#acct-pw-btn');
    if (pwBtn) pwBtn.textContent = info.hasPassword === false ? 'Add a password' : 'Change password';
  };
  if (cached) fill(cached.info); else box.append(h('p.set-desc.pad', 'Loading passkeys and devices…'));
  // Always refresh in the background, but only touch the DOM when something changed.
  S.accountInfo().then((info) => {
    const json = JSON.stringify(info);
    const same = infoCache && infoCache.user === user && infoCache.json === json;
    infoCache = { user, json, info };
    if (!same || !cached) fill(info);
  }).catch((e) => { if (!cached) box.replaceChildren(h('p.set-desc.pad', `Couldn’t load passkeys and devices: ${e.message}`)); });
  return box;
}

function unlockForm(rerender) {
  const modes = unlockModes();
  const pick = secretPicker(modes);
  const hadGp = modes.includes('passphrase');
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary.small', { type: 'submit' }, 'Unlock');
  const form = h('form.set-row.col', { onsubmit: async (e) => {
    e.preventDefault();
    const r = await busy(btn, 'Unlocking…', err, () => S.unlock(pick.get()));
    if (r) { rerender(); afterUnlock(r, hadGp); }
  } },
  h('span.set-desc', S.syncState().via === 'google' ? unlockText(modes) : `This passkey can’t unlock your data on this device by itself. Enter your ${SECRET_WORD[modes[0]]} once (or your recovery key).`),
  faceIdUnlockBtn(err, (r) => { rerender(); afterSignIn({ created: false, error: r.error }); }, 'acct-unlock-faceid-inline'),
  pick.field, err, h('div.set-actions', btn, pick.links));
  return form;
}

// ---------------- Flows ----------------
function openCreate({ inviteCode = '', onCancel = null } = {}) {
  const user = h('input.input', { type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: false, maxlength: 40, 'aria-label': 'Username', autofocus: true });
  const pw = pwInput('Password', 'new-password'), pw2 = pwInput('Confirm password', 'new-password');
  const pp = pwInput('Passphrase', 'new-password'), pp2 = pwInput('Confirm passphrase', 'new-password');
  // With an invite code the server's register key is not needed (and never shared).
  const reg = inviteCode ? null : h('input.input', { type: 'password', autocomplete: 'off', spellcheck: false, 'aria-label': 'Register key', value: pushConfig().registerKey || '' });
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'button' }, 'Create account');
  let created = false;
  // Google instead of a password: Google proves who it is, a passphrase unlocks the data on new devices.
  let google = null; // { challengeId, idToken } once Google answered
  const gslot = h('div.acct-google-slot', { id: 'google-slot-create', hidden: true, 'data-google-slot': 'create' });
  const pwFields = h('div.acct-pw-fields', field('Password', pw, 'At least 10 characters. It never leaves this device.'), field('Confirm password', pw2));
  const ppFields = h('div.acct-pp-fields', { hidden: true },
    h('p.set-desc.acct-google-done', 'Google sign-in is ready. Choose a passphrase: it unlocks your data when you sign in with Google on a new device.', passphraseInfo()),
    field('Passphrase', pp, `At least ${S.PASSPHRASE_MIN} characters. Use a passphrase you don’t use anywhere else; it never leaves this device.`), field('Confirm passphrase', pp2),
    h('button.link-btn', { type: 'button', onclick: () => usePassword() }, 'Use a password instead'));
  // Face ID first (#88): with a platform authenticator, Google + Face ID replaces the passphrase (asked only as a fallback).
  const bio = biometric();
  let pa = false;
  S.platformAuthenticator().then((v) => { pa = v; });
  const faceFields = h('div.acct-face-fields', { hidden: true },
    h('p.set-desc.acct-google-done', `Google sign-in is ready. Next, you’ll turn on ${bio.name}: it unlocks your data on your devices, so you don’t need a passphrase.`, faceIdInfo()),
    h('button.link-btn', { type: 'button', id: 'acct-use-passphrase', onclick: () => { faceFields.hidden = true; ppFields.hidden = false; pp.focus(); } }, 'Use a passphrase instead'));
  let unmountG = () => {};
  const usePassword = () => { google = null; ppFields.hidden = true; faceFields.hidden = true; pwFields.hidden = false; unmountG = mountGoogle(gslot, { divider: true, onToken: useGoogle }); };
  const useGoogle = (t) => {
    google = t; unmountG(); gslot.hidden = true; pwFields.hidden = true; err.textContent = '';
    if (pa) { faceFields.hidden = false; ppFields.hidden = true; } else { ppFields.hidden = false; pp.focus(); }
  };
  const submit = async () => {
    if (!user.value.trim()) { err.textContent = 'Choose a username.'; return; }
    const faceFirst = !!google && !faceFields.hidden;
    if (google && !faceFirst) {
      if (pp.value.length < S.PASSPHRASE_MIN) { err.textContent = `The passphrase needs at least ${S.PASSPHRASE_MIN} characters.`; return; }
      if (pp.value !== pp2.value) { err.textContent = 'The passphrases don’t match.'; return; }
    } else if (!google) {
      if (pw.value.length < 10) { err.textContent = 'The password needs at least 10 characters.'; return; }
      if (pw.value !== pw2.value) { err.textContent = 'The passwords don’t match.'; return; }
    }
    if (reg && !reg.value.trim()) { err.textContent = 'Enter the server’s register key.'; return; }
    const viaGoogle = !!google;
    const r = await busy(btn, 'Creating…', err, () => (google
      ? S.createAccountWithGoogle({ ...google, username: user.value, passphrase: faceFirst ? null : pp.value, registerKey: reg ? reg.value : '', inviteCode })
      : S.createAccount({ username: user.value, password: pw.value, registerKey: reg ? reg.value : '', inviteCode })));
    if (!r) {
      // The Google answer can be used once: a failed attempt (e.g. too slow) needs Google again.
      if (google && /Google|took too long/.test(err.textContent)) { const m = err.textContent; usePassword(); err.textContent = m; }
      return;
    }
    created = true;
    sheet.close();
    showRecovery(r.recovery, { google: viaGoogle, setup: !!r.setup });
  };
  btn.onclick = submit;
  const sheet = openSheet({
    title: 'Create account', cls: 'acct',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); submit(); }, novalidate: true },
      h('p.set-desc', 'Your data is encrypted on this device before it’s uploaded. Only your devices can read it.'),
      field('Username', user, '3–40 letters, digits, dots, dashes or underscores.'),
      gslot, pwFields, faceFields, ppFields,
      reg ? field('Register key', reg, 'The key of your server (the same one as for reminders).') : null,
      err, h('button', { type: 'submit', hidden: true })),
    footer: [h('span'), btn],
    onClose: () => { if (!created) onCancel?.(); },
  });
  unmountG = mountGoogle(gslot, { divider: true, text: 'signup_with', onToken: useGoogle });
}

// A setup-wizard account step (js/setup.js): create the account with the invite code; `onDone` runs when
// the whole creation flow (recovery key, profile picker, passkey offer) is finished.
let createdHook = null;
/** onDone({ offerPicker }) runs when the flow ends; onCancel() when the sheet is closed without creating. */
export function openCreateWithInvite({ code, onDone, onCancel }) {
  const fresh = isFreshInstall();
  // A brand-new install continues like the first screen's sign-in: the tour comes first, then the picker.
  if (fresh) { firstFlow = { onDone: (r) => onDone(r) }; createdHook = null; } else { firstFlow = null; createdHook = () => onDone({ offerPicker: false }); }
  openCreate({ inviteCode: code, onCancel: () => { firstFlow = null; createdHook = null; onCancel?.(); } });
}
/** Create-account sheet with the register key field (own-server walkthrough). */
export const openCreateSheet = () => openCreate();
/** Plain sign-in sheet (the wizard's "I already have an account"). */
export const openSignInSheet = () => openSignIn();

/** The recovery key, shown once. Continuing needs the "I've saved it" box. */
function showRecovery(text, { google = false, setup = false } = {}) {
  const box = h('input', { type: 'checkbox', id: 'rec-saved' });
  const next = h('button.btn.primary', { type: 'button', disabled: true }, 'Continue');
  box.addEventListener('change', () => { next.disabled = !box.checked; });
  const keyEl = h('p.recovery-key.mono', { 'aria-label': 'Recovery key' }, text);
  const copy = h('button.btn.secondary.small', { type: 'button', onclick: async () => {
    try { await navigator.clipboard.writeText(text); toast('Recovery key copied', { force: true }); } catch { toast('Couldn’t copy – select the key and copy it', { force: true }); }
  } }, icon('copy', { size: 16 }), 'Copy');
  let done = false;
  // A Google account made without a passphrase: Face ID is set up next (or a passphrase), before anything else.
  const then = () => (setup ? openFaceIdSheet({ required: true, onDone: () => { faceIdDone = true; afterSignIn({ created: true }); } }) : afterSignIn({ created: true }));
  next.onclick = () => { if (!box.checked) return; done = true; sheet.close(); then(); };
  const sheet = openSheet({
    title: 'Your recovery key', cls: 'acct',
    content: [
      h('p.set-desc', setup
        ? `If you can’t use ${biometric().name} or a passphrase, this key is the only way back into your data. Save it somewhere safe (a password manager, or on paper). It’s shown only now.`
        : `If you forget your ${google ? 'passphrase' : 'password'}, this key is the only way back into your data. Save it somewhere safe (a password manager, or on paper). It’s shown only now.`),
      keyEl, h('div.set-actions', copy),
      h('label.check-row', { for: 'rec-saved' }, box, h('span', 'I’ve saved my recovery key')),
    ],
    footer: [h('span'), next],
    onClose: () => { if (!done) setTimeout(then, 300); },
  });
}
let faceIdDone = false; // the unlock setup already offered Face ID in this sign-up: no second offer after the picker

// First screen of a brand-new install: signing in replaces the untouched placeholder profile.
let firstFlow = null;
/** Open the sign-in sheet from the first screen; onDone({ offerPicker }) runs once the account is on this device. */
export function openFirstSignIn({ onDone, onInvite = null }) { firstFlow = { onDone }; openSignIn({ first: true, onInvite }); }
/** The first screen's own "Sign in with Face ID". */
export async function firstPasskeySignIn(btn, { onDone }) {
  firstFlow = { onDone };
  const r = await busy(btn, 'Waiting…', null, () => S.passkeySignIn());
  if (!r) { firstFlow = null; return; }
  if (r.needsUnlock) openUnlock(); else afterSignIn({ created: false, error: r.error });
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

function openSignIn({ username = '', first = false, onInvite = null } = {}) {
  const user = h('input.input', { type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: false, maxlength: 40, 'aria-label': 'Username', value: username, autofocus: !username });
  const pw = pwInput('Password');
  if (username) pw.setAttribute('autofocus', '');
  const err = h('p.form-error', { role: 'alert' });
  const hint = h('div.signin-hint-box');
  const btn = h('button.btn.primary', { type: 'button' }, 'Sign in');
  const submit = async () => {
    hint.replaceChildren();
    if (!user.value.trim() || !pw.value) { err.textContent = 'Enter your username and password.'; return; }
    const r = await busy(btn, 'Signing in…', err, () => S.signIn({ username: user.value, password: pw.value }));
    // The same message for an unknown user and a wrong password (the server never says which); the hint points to the own-server walkthrough.
    if (!r) { if (/username or password/i.test(err.textContent)) hint.replaceChildren(signInHint(() => sheet.close())); return; }
    sheet.close();
    afterSignIn({ created: false, error: r.error });
  };
  btn.onclick = submit;
  // "Continue with Google" (shown only when Google sign-in is set up for this address and the device is online).
  const gslot = h('div.acct-google-slot', { id: 'google-slot-signin', hidden: true, 'data-google-slot': 'signin' });
  const sheet = openSheet({
    title: 'Sign in', cls: 'acct',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); submit(); }, novalidate: true },
      // Face ID first (#88), then Google, then username and password, then an invite.
      S.passkeysSupported() ? h('button.btn.primary.acct-faceid.acct-faceid-big', { type: 'button', id: 'signin-faceid', onclick: async (e) => {
        const r = await busy(e.currentTarget, 'Waiting…', err, () => S.passkeySignIn());
        if (!r) return;
        sheet.close();
        if (r.needsUnlock) openUnlock(); else afterSignIn({ created: false, error: r.error });
      } }, icon('key', { size: 16 }), biometric().signIn) : null,
      S.passkeysSupported() ? h('p.google-or', h('span', 'or')) : null,
      gslot,
      field('Username', user), field('Password', pw), err, hint,
      h('button.link-btn', { type: 'button', onclick: () => { sheet.close(); openRecovery(user.value); } }, 'Forgot password? Use recovery key'),
      ctx.startInviteFlow ? h('button.link-btn', { type: 'button', id: 'signin-invite', onclick: () => { sheet.close(); if (first) { firstFlow = null; onInvite ? onInvite() : ctx.startInviteFlow({}); } else ctx.startInviteFlow({}); } }, 'I have an invite') : null,
      h('button', { type: 'submit', hidden: true })),
    footer: [h('span'), btn],
  });
  mountGoogle(gslot, { divider: true, onToken: async (t) => {
    const r = await S.googleSignIn(t);
    sheet.close();
    if (r.resumed) { showRecovery(r.recovery, { google: true, setup: true }); return; }
    if (r.needsUnlock) openUnlock(); else afterSignIn({ created: false, error: r.error });
  } });
}

/** The first screen's own "Continue with Google" (a brand-new install): signing in replaces the untouched placeholder. */
export function mountFirstGoogle(slot, { onDone }) {
  return mountGoogle(slot, { onToken: async (t) => {
    firstFlow = { onDone };
    let r;
    try { r = await S.googleSignIn(t); } catch (e) { firstFlow = null; throw e; }
    if (r.resumed) { showRecovery(r.recovery, { google: true, setup: true }); return; }
    if (r.needsUnlock) openUnlock(); else afterSignIn({ created: false, error: r.error });
  } });
}

async function passkeyFlow(btn) {
  const r = await busy(btn, 'Waiting for passkey…', null, () => S.passkeySignIn());
  if (!r) return;
  if (r.needsUnlock) { openUnlock(); return; }
  afterSignIn({ created: false, error: r.error });
}

function openUnlock() {
  const modes = unlockModes();
  const pick = secretPicker(modes);
  const hadGp = modes.includes('passphrase');
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'button' }, 'Unlock');
  const submit = async () => {
    if (pick.empty()) { err.textContent = `Enter your ${SECRET_WORD[pick.mode()]}.`; return; }
    const r = await busy(btn, 'Unlocking…', err, () => S.unlock(pick.get()));
    if (!r) return;
    sheet.close();
    afterUnlock(r, hadGp);
  };
  btn.onclick = submit;
  const faceBtn = faceIdUnlockBtn(err, (r) => { sheet.close(); afterSignIn({ created: false, error: r.error }); });
  const sheet = openSheet({
    title: 'Unlock your data', cls: 'acct',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); submit(); }, novalidate: true },
      h('p.set-desc', unlockText(modes), faceBtn ? faceIdInfo() : modes[0] === 'passphrase' ? passphraseInfo() : null),
      faceBtn, faceBtn ? h('p.google-or', h('span', 'or')) : null,
      pick.field, err, pick.links, h('button', { type: 'submit', hidden: true })),
    footer: [h('span'), btn],
  });
  if (faceBtn) setTimeout(() => faceBtn.focus(), 50); else setTimeout(() => pick.focus(), 50);
}

function openRecovery(username = '') {
  const user = h('input.input', { type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: false, maxlength: 40, 'aria-label': 'Username', value: username, autofocus: true });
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
    toast(r.googleRemoved ? 'Password changed. Other devices were signed out. Google sign-in was removed; you can add it again in Settings.' : 'Password changed. Other devices were signed out.', { force: true, duration: r.googleRemoved ? 9000 : 6000 });
    afterSignIn({ created: false, error: r.error });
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

/**
 * After signing in or up: the account's profiles are on this device now. Ask which of this device's
 * own profiles to sync (rename step for name clashes), then offer a passkey (new accounts).
 */
function afterSignIn({ created, error = null }) {
  // The account must be downloaded completely before this device's profiles can be added to it
  // (otherwise it isn't known which profiles and names it already has).
  if (!created && !S.syncState().pulled) { openDownloadFailed(error, () => afterSignIn({ created })); return; }
  // First screen of a new install: the account's profiles replace the untouched placeholder.
  const first = firstFlow;
  firstFlow = null;
  const hook = createdHook;
  createdHook = null;
  const removed = first ? removePlaceholderProfile() : false;
  // A new account is offered a passkey in every flow (after the picker, before the first screen / wizard moves on).
  // Then "Turn on Face ID sign-in" after any sign-in on a device with a platform authenticator (once per account and
  // device; not when a passkey already unlocked it, nor right after the unlock setup); a new account without one
  // gets the plain passkey offer as before.
  const setupDone = faceIdDone;
  faceIdDone = false;
  const passkey = async () => {
    if (setupDone) return;
    if (await shouldOfferFaceId()) { await new Promise((res) => openFaceIdSheet({ onDone: res })); return; }
    if (created && S.passkeysSupported() && !S.unlockSetupPending()) await offerPasskey();
  };
  if (first && !removed && getProfiles().length <= 1) { passkey().finally(() => { first.onDone({ offerPicker: true }); }); return; } // empty account: tour first
  const candidates = getProfiles().filter((p) => !S.isSynced(p.id) && readProfileForSync(p.id));
  let advanced = false; // runs once, whether the picker was finished or dismissed
  const then = async () => {
    if (advanced) return;
    advanced = true;
    try { await passkey(); } catch { /* the offer is optional */ }
    if (first) first.onDone({ offerPicker: false });
    else { ctx.rerender?.(); hook?.(); }
  };
  if (!candidates.length) { then(); return; }
  openPicker(candidates, { preselect: created, onDone: then });
}

/** Signed in, but the account didn't download completely: say why, offer Retry. */
function openDownloadFailed(error, onPulled) {
  const msg = h('p.set-desc', `Signed in, but your account couldn’t be downloaded to this device: ${error || 'the download didn’t finish'}. This device’s own profiles can be added to the account once it has downloaded. It keeps trying automatically.`);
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

/** Per device profile: Sync to account / Keep on this device only (default) / Delete from this device. */
function openPicker(candidates, { preselect, onDone }) {
  const rows = candidates.map((p) => {
    const group = 'pick-' + p.id;
    const opt = (value, label, checked) => h('label.check-row.picker-opt', h('input', { type: 'radio', name: group, value, checked }), h('span', label));
    const opts = h('div.picker-opts', { role: 'radiogroup', 'aria-label': `What to do with ${p.name}` },
      opt('sync', 'Sync to account', !!preselect), opt('keep', 'Keep on this device only', !preselect), opt('delete', 'Delete from this device', false));
    const rename = h('input.input', { type: 'text', maxlength: 40, value: p.name, 'aria-label': `New name for ${p.name}` });
    const note = h('p.field-hint');
    const renameWrap = h('div.picker-rename', { hidden: true }, note, rename);
    const li = h('li.picker-row', h('div.picker-head', avatarEl(p, 32), h('span.picker-name', p.name)), opts, renameWrap);
    const choice = () => opts.querySelector('input:checked')?.value || 'keep';
    return { p, choice, rename, renameWrap, note, li, opts };
  });
  const err = h('p.form-error', { role: 'alert' });
  const refresh = () => {
    for (const r of rows) {
      const clash = r.choice() === 'sync' && S.accountNameClash(r.p.name, r.p.id);
      r.renameWrap.hidden = !clash && nameKey(r.rename.value) === nameKey(r.p.name);
      if (clash) r.note.textContent = `Your account already has “${clash.name}”. Rename this profile to sync it:`;
    }
  };
  rows.forEach((r) => r.opts.addEventListener('change', () => { err.textContent = ''; refresh(); }));
  refresh();
  const btn = h('button.btn.primary', { type: 'button' }, 'Done');
  let finished = false;
  btn.onclick = async () => {
    err.textContent = '';
    const chosen = rows.filter((r) => r.choice() === 'sync');
    const doomed = rows.filter((r) => r.choice() === 'delete');
    if (chosen.length && !S.canSyncProfiles()) { err.textContent = 'Your account hasn’t finished downloading yet. Try again once it has synced.'; return; }
    // The app always keeps at least one profile.
    const gone = new Set(doomed.map((r) => r.p.id));
    if (getProfiles().every((p) => gone.has(p.id))) { err.textContent = 'Keep at least one profile: choose Sync or Keep for one of them.'; return; }
    const taken = new Set(S.syncedIds().map((id) => nameKey(getProfiles().find((p) => p.id === id)?.name)));
    for (const r of chosen) {
      const n = (r.renameWrap.hidden ? r.p.name : r.rename.value).trim();
      if (!n) { err.textContent = 'Every profile needs a name.'; r.rename.focus(); return; }
      if (taken.has(nameKey(n))) { r.renameWrap.hidden = false; r.note.textContent = `“${n}” is already used in your account. Choose another name:`; err.textContent = 'Names must be unique in your account.'; r.rename.focus(); return; }
      taken.add(nameKey(n));
      r.newName = n;
    }
    if (doomed.length) {
      const names = doomed.map((r) => r.p.name);
      const who = names.length === 1 ? names[0] : names.join(', ');
      if (!(await confirmDialog(names.length === 1 ? `Delete ${who}?` : `Delete ${names.length} profiles?`, `All of ${names.length === 1 ? `${who}’s` : 'their'} tasks, habits, workouts, journal and settings will be removed from this device${names.length === 1 ? '' : `: ${who}`}.`, { ok: 'Continue', danger: true }))) return;
      if (!(await confirmDialog('Are you absolutely sure?', `This cannot be undone: ${who} ${names.length === 1 ? 'is' : 'are'} deleted from this device. Export a backup first if you might need ${names.length === 1 ? 'it' : 'them'}.`, { ok: names.length === 1 ? `Delete ${who}` : `Delete ${names.length} profiles`, danger: true }))) return;
    }
    for (const r of chosen) if (r.newName !== r.p.name && !updateProfile(r.p.id, { name: r.newName })) { err.textContent = 'Couldn’t rename – storage is full.'; return; }
    if (chosen.length && !(await S.syncProfiles(chosen.map((r) => r.p.id)))) { err.textContent = 'Couldn’t add the profiles – try again once your account has synced.'; return; }
    finished = true; // before the deletes: deleting the active profile closes sheets (onClose) mid-loop
    // Another tab may have synced a profile while this picker was open: "this device" deletes never reach the account.
    const kept = [];
    for (const r of doomed) { if (S.isSynced(r.p.id)) kept.push(r.p.name); else performDeleteProfile(r.p); }
    sheet.close();
    if (kept.length) toast(`${kept.join(', ')} ${kept.length === 1 ? 'is' : 'are'} now synced, so ${kept.length === 1 ? 'it was' : 'they were'} not deleted. Delete ${kept.length === 1 ? 'it' : 'them'} from the profile menu to remove from the account.`, { force: true, duration: 8000 });
    if (chosen.length) toast(`${chosen.length === 1 ? chosen[0].newName : `${chosen.length} profiles`} will sync to your account`, { force: true });
    onDone?.();
  };
  const sheet = openSheet({
    title: 'Sync this device’s profiles?', cls: 'acct',
    content: [
      h('p.set-desc', 'Profiles already in your account are on this device now. For each of this device’s profiles, choose to add it to the account, keep it on this device only (you can sync it later in Settings › Account), or delete it from this device.'),
      h('ul.picker-list', { role: 'list' }, rows.map((r) => r.li)),
      err,
    ],
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Not now'), btn],
    onClose: () => { if (!finished) onDone?.(); },
  });
}

async function offerPasskey() {
  const yes = await confirmDialog('Add a passkey?', 'Sign in on your other devices with Face ID, Touch ID or the screen lock instead of typing your password.', { ok: 'Add a passkey' });
  if (!yes) { ctx.rerender?.(); return; }
  try {
    const r = await S.addPasskey({});
    toast(r.prf ? 'Passkey added' : 'Passkey added. New devices will ask for your password once.', { force: true, duration: 6000 });
  } catch (e) { toast(e.message, { force: true }); }
  ctx.rerender?.();
}

async function openAddPasskey(rerender) {
  if (await S.hasLocalKey()) {
    S.addPasskey({}).then((r) => toast(r.prf ? 'Passkey added' : 'Passkey added. New devices will ask for your password once.', { force: true, duration: 6000 }))
      .catch((e) => toast(e.message, { force: true })).finally(() => rerender());
    return;
  }
  // The new passkey's PRF wrap needs the data key: the password, or (an account made with Google) the passphrase or recovery key.
  const info = infoCache?.info;
  const modes = info?.hasPassword === false ? [...((await S.knowsPassphraseWrap()) ? ['passphrase'] : []), 'recovery'] : ['password', 'recovery'];
  const pick = secretPicker(modes);
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'button' }, 'Add passkey');
  const submit = async () => {
    if (pick.empty()) { err.textContent = `Enter your ${SECRET_WORD[pick.mode()]}.`; return; }
    const r = await busy(btn, 'Adding…', err, () => S.addPasskey({ unlockWith: pick.get() }));
    if (!r) return;
    sheet.close();
    toast(r.prf ? 'Passkey added' : 'Passkey added. New devices will ask for your password once.', { force: true, duration: 6000 });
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
    toast('Password changed. Your other devices were signed out.', { force: true, duration: 6000 });
  };
  btn.onclick = submit;
  const sheet = openSheet({
    title: 'Change password', cls: 'acct',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); submit(); }, novalidate: true },
      field('Current password', cur), field('New password', next, 'At least 10 characters.'), field('Confirm new password', next2), err,
      h('button', { type: 'submit', hidden: true })),
    footer: [h('span'), btn],
  });
}

async function openSignOut() {
  const synced = S.syncedIds().map((id) => getProfiles().find((p) => p.id === id)?.name).filter(Boolean);
  const what = synced.length ? `${synced.join(', ')} ${synced.length === 1 ? 'is' : 'are'} in your account.` : '';
  const setupNote = S.unlockSetupPending() ? ` ${cap(biometric().name)} sign-in isn’t set up yet: after signing out, only your recovery key can unlock your data.` : '';
  const keepNote = (synced.length ? ' If you keep copies, edits you make to them while signed out (deleted tasks and other items too) sync to your account when you sign in again. Deleting a whole kept profile only removes it from this device.' : '') + setupNote;
  let c = await choose('Sign out?', `${what} Your account isn’t changed.${keepNote}`.trim(), [
    { value: 'keep', label: 'Keep copies on this device', style: 'primary' },
    { value: 'remove', label: 'Remove from this device', style: 'danger' },
    { value: null, label: 'Cancel', style: 'ghost' },
  ]);
  if (!c) return;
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
    const names = synced.length ? synced.join(', ') : 'The account’s profiles';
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
  toast(c === 'remove' ? 'Signed out and removed from this device' : 'Signed out. Your profiles stay on this device.', { force: true });
  ctx.rerender?.();
}

async function openDeleteAccount() {
  if (!(await confirmDialog('Delete your account?', 'All synced data is deleted from the server, and every device is signed out. The copies on your devices stay as device-only profiles.', { ok: 'Continue', danger: true }))) return;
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
      toast('Account deleted. Your profiles stay on this device.', { force: true });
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
    toast('Account deleted. Your profiles stay on this device.', { force: true });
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
