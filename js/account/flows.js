// Create an account, sign in, forgot password, approve from a device, new password, unlock, recovery.
import { SECRET_WORD, busy, confirmSkipRecovery, field, passkeyHint, passkeyInfo, pwInput, secretPicker, showRecoveryKey, userInput } from '../acctUi.js';
import { acceptNow } from '../householdUi.js';
import { biometric } from '../platform.js';
import { choose, h, openSheet, toast } from '../ui.js';
import { ctx } from '../ctx.js';
import { getProfiles, isFreshInstall, readProfileForSync } from '../store.js';
import { icon } from '../icons.js';
import { mountGoogle } from '../google.js';
import { openApproveSignIn } from '../deviceLink.js';
import { openSecurityUpdate, setUpdateHooks } from '../secUpdate.js';
import { pushConfig } from '../push.js';
import { signInHint } from '../ownServer.js';
import * as HH from '../household.js';
import * as S from '../sync.js';
import { lastPasskeyPrf, passkeyUnlockBtn, unlockModes, unlockText } from './shared.js';
import { afterSignIn, openPicker } from './afterSignIn.js';

// ---------------- Flows ----------------
/**
 * Create account (also the invite wizard): optional Continue with Google, username, password + confirm, invite code or
 * register key → passkey offer → recovery key (optional) → picker. `ticket`: an unlinked Google sign-in's sign-up ticket
 * (Google is attached already). No passphrase anywhere (#138).
 */
export function openCreate({ inviteCode = '', householdInvite = null, onCancel = null, ticket = null, note = null } = {}) {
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
export let createdHook = null;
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
export let firstFlow = null;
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
export let stopFirstWait = null; // listener that continues the first-screen flow once a download that was postponed completes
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

export function openSignIn({ username = '', first = false, onInvite = null } = {}) {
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
export function afterUnlock(r) {
  if (r.recovered && !r.update && S.canResetPassword()) { openNewPassword({ recovered: true, onDone: () => signedIn(r) }); return; }
  signedIn(r);
}

export function openRecovery(username = '') {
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
export function signedIn(r) {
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
export async function recoveryKeyStep() {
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
export async function joinPending() {
  const inv = pendingJoin;
  pendingJoin = null;
  if (!inv) return;
  const j = await acceptNow(inv);
  if (j.ok) toast(`${j.text}. They add you from their Settings › Household.`, { force: true, duration: 6000 });
  else await choose('Couldn’t join the household', `${j.text} Open the invite link again to retry.`, [{ value: null, label: 'OK', style: 'primary' }]);
}

export const set_createdHook = (v) => (createdHook = v);
export const set_firstFlow = (v) => (firstFlow = v);
export const set_stopFirstWait = (v) => (stopFirstWait = v);
