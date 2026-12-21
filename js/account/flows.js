// Create an account, sign in, forgot password.
import { busy, field, passkeyHint, pwInput, userInput } from '../acctUi.js';
import { acceptNow } from '../householdUi.js';
import { biometric } from '../platform.js';
import { choose, h, openSheet, toast } from '../ui.js';
import { ctx } from '../ctx.js';
import { getActiveProfile, getProfiles, isFreshInstall, readProfileForSync } from '../store.js';
import { hiddenUsername } from '../syncCrypto.js';
import { icon } from '../icons.js';
import { googleOffered, googleOnly, mountGoogle } from '../google.js';
import { pushConfig } from '../push.js';
import { signInHint } from '../ownServer.js';
import * as HH from '../household.js';
import * as S from '../sync.js';
import { afterSignIn, openPicker } from './afterSignIn.js';

/** `ticket`: an unlinked Google sign-in's sign-up ticket. */
export function openCreate({ inviteCode = '', householdInvite = null, onCancel = null, ticket = null, note = null } = {}) {
  const gOnly = googleOnly(); // Google-only server: the account is made with Google, no password, and a name in place of a username
  const user = gOnly ? h('input.input', { type: 'text', autocomplete: 'name', maxlength: 40, 'aria-label': 'Your name', value: isFreshInstall() ? '' : getActiveProfile()?.name || '' }) : userInput('');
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
  let google = ticket ? { signupTicket: ticket } : null;
  const gslot = h('div.acct-google-slot', { id: 'google-slot-create', hidden: true, 'data-google-slot': 'create' });
  const gDone = h('p.set-desc.acct-google-done', { hidden: !google }, gOnly ? 'Google is attached: you’ll continue with Google to sign in.' : 'Google is attached: you can continue with Google to sign in. Choose a password too, as a second way in.');
  let unmountG = () => {};
  const useGoogle = (t) => { google = t; if (gOnly && !user.value.trim()) user.value = googleName(t); unmountG(); gslot.hidden = true; gDone.hidden = false; err.textContent = ''; (gOnly ? btn : pw).focus(); };
  const submit = async () => {
    if (!user.value.trim()) { err.textContent = gOnly ? 'Type your name.' : 'Choose a username.'; return; }
    if (gOnly && !google) { err.textContent = 'Continue with Google first: it’s how you’ll sign in.'; return; }
    if (!gOnly && pw.value.length < 10) { err.textContent = 'The password needs at least 10 characters.'; return; }
    if (!gOnly && pw.value !== pw2.value) { err.textContent = 'The passwords don’t match.'; return; }
    const typed = inv && !invField.hidden ? inv.value.trim() : '';
    // A pasted household invite link works as the invite code: the account joins that household.
    let hhInv = householdInvite;
    let joinAfter = null;
    if (!inviteCode && !hhInv && typed) {
      const hl = HH.inviteFromText(typed);
      if (!hl && /#hh=/i.test(typed)) { err.textContent = 'That invite link is incomplete. Copy the whole link and try again.'; return; }
      if (hl) {
        if (google && !gOnly) { err.textContent = 'A household invite can’t be used with Google sign-up yet. Cancel, then create the account with a username and password.'; return; }
        try { await HH.peekInvite(hl); } catch (e) { err.textContent = e?.message || 'This invite link can’t be verified.'; return; }
        hhInv = hl; joinAfter = hl;
      }
    }
    if (hhInv && google && !gOnly) { err.textContent = 'A household invite can’t be used with Google sign-up yet. Cancel, then create the account with a username and password.'; return; }
    const code = inviteCode || (hhInv ? '' : typed);
    if (!code && !hhInv && reg && !reg.value.trim()) { err.textContent = inv ? 'Enter the server’s register key or an invite code.' : 'Enter the server’s register key.'; return; }
    const args = { username: gOnly ? hiddenUsername(user.value) : user.value, password: gOnly ? null : pw.value, registerKey: reg && !hhInv ? reg.value : '', inviteCode: code, ...(hhInv ? { householdInvite: hhInv } : {}) };
    const make = (a) => (google ? S.createAccountWithGoogle({ ...google, ...a }) : S.createAccount(a));
    // A hidden username that happens to be taken is the app's problem, not the person's: try another once.
    const r = await busy(btn, 'Creating…', err, () => make(args).catch((e) => { if (gOnly && /taken/i.test(e?.message)) return make({ ...args, username: hiddenUsername(user.value) }); throw e; }));
    if (!r) {
      // The Google answer can be used once: a failed attempt needs Google again.
      if (google && !ticket && /Google|took too long/.test(err.textContent)) { const m = err.textContent; google = null; gDone.hidden = true; unmountG = mountGoogle(gslot, { divider: !gOnly, text: 'signup_with', onToken: useGoogle }); err.textContent = m; }
      return;
    }
    created = true;
    sheet.close();
    if (gOnly) S.setDisplayName(user.value.trim()).catch((e) => toast(`Your account is ready, but that name wasn’t saved: ${e.message} Change it in Settings › Account & sync.`, { force: true, duration: 8000 }));
    // Made with a pasted household link: ask to join now (the owner then confirms).
    pendingJoin = joinAfter;
    afterSignIn({ created: true });
  };
  btn.onclick = submit;
  const sheet = openSheet({
    title: 'Create account', cls: 'acct',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); submit(); }, novalidate: true },
      note ? h('p.set-desc.acct-create-note', note) : null,
      h('p.set-desc', 'Your data is kept in your account on the server, so every device you sign in on shows the same data.'),
      gslot, gDone,
      gOnly ? field('Your name', user, 'Your household sees this name. You can change it later.') : field('Username', user, '3–40 letters, digits, dots, dashes or underscores.'),
      gOnly ? null : field('Password', pw, 'At least 10 characters. It never leaves this device.'), gOnly ? null : field('Confirm password', pw2),
      regField, invField, useInvite,
      err, h('button', { type: 'submit', hidden: true })),
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel'), btn],
    onClose: () => { if (!created) onCancel?.(); },
  });
  if (!google && (!householdInvite || gOnly)) S.checkServer().then((v2) => { if (v2 && sheet && !created) unmountG = mountGoogle(gslot, { divider: !gOnly, text: 'signup_with', onToken: useGoogle }); });
}

/** The first name Google put in its sign-in answer, to fill in the name field; '' when there's none. */
function googleName(t) {
  try {
    const b = atob(String(t?.idToken || '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/'));
    const p = JSON.parse(new TextDecoder().decode(Uint8Array.from(b, (c) => c.charCodeAt(0))));
    return String(p.given_name || p.name || '').slice(0, 40);
  } catch { return ''; }
}

export let createdHook = null;
export function openCreateWithInvite({ code, householdInvite = null, onDone, onCancel }) {
  const fresh = isFreshInstall();
  // A brand-new install continues like the first screen's sign-in: the tour comes first, then the picker.
  if (fresh) { firstFlow = { onDone: (r) => onDone(r) }; createdHook = null; } else { firstFlow = null; createdHook = () => onDone({ offerPicker: false }); }
  openCreate({ inviteCode: code, householdInvite, onCancel: () => { firstFlow = null; createdHook = null; onCancel?.(); } });
}
export const openCreateSheet = () => openCreate();
export const openSignInSheet = () => openSignIn();

// First screen of a brand-new install: signing in replaces the untouched placeholder profile.
export let firstFlow = null;
export function openFirstSignIn({ onDone, onInvite = null }) { firstFlow = { onDone }; openSignIn({ first: true, onInvite }); }
export async function firstPasskeySignIn(btn, { onDone }) {
  firstFlow = { onDone };
  const r = await busy(btn, 'Waiting…', null, () => S.passkeySignIn());
  if (!r) { firstFlow = null; return; }
  signedIn(r);
}
export function cancelFirstSignIn() { firstFlow = null; stopFirstWait?.(); }
export function resumeFirstSignIn({ onDone }) { firstFlow = { onDone }; stopFirstWait?.(); afterSignIn({ created: false }); }
export let stopFirstWait = null;
export function offerSyncPicker() {
  const candidates = getProfiles().filter((p) => !S.isSynced(p.id) && readProfileForSync(p.id));
  if (candidates.length && S.canSyncProfiles()) openPicker(candidates, { preselect: false, onDone: () => ctx.rerender?.() });
}

/** A Google sign-in's answer: signed in, or an unlinked Google account → Create account with its ticket. */
async function googleFlow(t, close) {
  let r;
  try { r = await S.googleSignIn(t); } catch (e) {
    if (e?.code === 'GOOGLE_NOT_LINKED') { close(); openCreate({ ticket: e.signupTicket, note: 'No account is linked to this Google account yet. Create one:', onCancel: () => { firstFlow = null; } }); return; }
    throw e;
  }
  close();
  signedIn(r);
}

/** Google-only: the sign-in sheet is the Google button (UI/UX review issue 18: one main way in). */
function openGoogleSignIn({ first = false, onInvite = null } = {}) {
  const gslot = h('div.acct-google-slot', { id: 'google-slot-signin', hidden: true, 'data-google-slot': 'signin' });
  const sheet = openSheet({
    title: 'Sign in', cls: 'acct',
    content: [
      h('p.set-desc', 'Continue with the Google account linked to your Daily Tracker account.'), gslot,
      googleOffered() ? null : h('p.set-desc', { id: 'signin-google-off' }, navigator.onLine === false ? 'You’re offline. Signing in needs a connection.' : 'Google sign-in isn’t available here.'),
      ctx.startInviteFlow ? h('button.link-btn', { type: 'button', id: 'signin-invite', onclick: () => { sheet.close(); if (first) { firstFlow = null; onInvite ? onInvite() : ctx.startInviteFlow({}); } else ctx.startInviteFlow({}); } }, 'I have an invite') : null,
    ],
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel')],
  });
  mountGoogle(gslot, { onToken: (t) => googleFlow(t, () => sheet.close()) });
}

export function openSignIn({ username = '', first = false, onInvite = null } = {}) {
  if (googleOnly()) { openGoogleSignIn({ first, onInvite }); return; }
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
        // A device whose session ended keeps the old name: a rename elsewhere is the likely cause.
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
      S.passkeysSupported() ? h('div.acct-passkey-signin',
        h('button.btn.primary.acct-faceid.acct-faceid-big', { type: 'button', id: 'signin-faceid', onclick: async (e) => {
          const r = await busy(e.currentTarget, 'Waiting…', err, () => S.passkeySignIn());
          if (!r) return;
          sheet.close();
          signedIn(r);
        } }, icon('key', { size: 16 }), biometric().signIn), passkeyHint()) : null,
      S.passkeysSupported() ? h('p.google-or', h('span', 'or')) : null,
      gslot,
      field('Username', user), field('Password', pw), err, hint,
      h('button.link-btn', { type: 'button', id: 'signin-forgot', onclick: () => openForgot() }, 'Forgot password?'),
      ctx.startInviteFlow ? h('button.link-btn', { type: 'button', id: 'signin-invite', onclick: () => { sheet.close(); if (first) { firstFlow = null; onInvite ? onInvite() : ctx.startInviteFlow({}); } else ctx.startInviteFlow({}); } }, 'I have an invite') : null,
      h('button', { type: 'submit', hidden: true })),
    footer: [h('span'), btn],
  });
  mountGoogle(gslot, { divider: true, onToken: (t) => googleFlow(t, () => sheet.close()) });
}
const C_norm = (u) => String(u || '').trim().toLowerCase();

export async function openForgot() {
  await choose('Forgot your password?', 'An owner of your household can set a new one for you in Settings › Household. Or sign in with a passkey, then change it in Settings › Account: for 15 minutes after that, your old password isn’t needed.', [
    { value: null, label: 'OK', style: 'primary' },
  ]);
}

export function mountFirstGoogle(slot, { onDone }) {
  return mountGoogle(slot, { onToken: async (t) => {
    firstFlow = { onDone };
    try { await googleFlow(t, () => {}); } catch (e) { firstFlow = null; throw e; }
  } });
}

export function signedIn(r) { afterSignIn({ created: false, error: r?.error }); }

/** After signing in or up: a new account gets the passkey offer and profile picker; a sign-in the picker, then the passkey offer. */
let pendingJoin = null;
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
