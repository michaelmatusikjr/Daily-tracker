// The one-time Security update (SYNC.md › Password for all › The one-time switch): an unswitched (kdf 1) account moves
// to random per-wrap salts in ONE request, after the app collected everything (password, passkey tap, recovery key).
// An account with no synced data restarts its keys instead (only the password, if needed, and the recovery offer show).
// A password-less account's "Choose a password" is its Security update. "Not now" for 7 days (the server's clock,
// started by POST /api/account/kdf/shown); then uploading pauses until it is done. All text goes through h().
import { h, openSheet, toast, isSheetOpen } from './ui.js';
import { icon } from './icons.js';
import * as S from './sync.js';
import { fmtDateShort, toKey } from './dates.js';
import { mountGoogle } from './google.js';
import { biometric } from './platform.js';
import { field, pwInput, busy, secretPicker, SECRET_WORD, confirmSkipRecovery, showRecoveryKey, passkeyInfo } from './acctUi.js';

const hooks = { openRecovery: null };
/** account.js gives the "Forgot your password?" way (the recovery key sheet). */
export function setUpdateHooks(h2) { Object.assign(hooks, h2); }

const dateOf = (ms) => fmtDateShort(toKey(new Date(ms)));
function dueNote(dueAt, hasPassword) {
  if (!Number.isFinite(dueAt)) return null;
  const what = hasPassword ? 'the security update' : 'a password';
  if (Date.now() >= dueAt) return h('p.acct-due.paused', { role: 'status' }, `Uploading is paused until you finish ${what === 'a password' ? 'choosing a password' : what}. Everything stays on this device.`);
  return h('p.acct-due', `“Not now” works until ${dateOf(dueAt)}. After that, uploading pauses until it’s done.`);
}

/** One step = one sheet. Resolves the step's value, or null when the person chose "Not now" (or closed it). */
function step({ title, content, primary, later = 'Not now', extra = [] }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { done = true; sheet.close(); resolve(v); };
    const err = h('p.form-error', { role: 'alert' });
    const btn = h('button.btn.primary', { type: 'button', id: 'secu-next' }, primary.label);
    btn.onclick = async () => { const v = await busy(btn, primary.busy || 'Checking…', err, () => primary.run()); if (v !== undefined && v !== false) finish(v); };
    const sheet = openSheet({
      title, cls: 'acct secu',
      content: h('form.form', { onsubmit: (e) => { e.preventDefault(); btn.click(); }, novalidate: true }, ...content(finish), err, h('button', { type: 'submit', hidden: true })),
      footer: [...extra.map((x) => h('button.btn.ghost', { type: 'button', id: x.id, onclick: async () => { const v = await x.run(); if (v !== undefined) finish(v); } }, x.label)),
        later ? h('button.btn.ghost', { type: 'button', id: 'secu-later', onclick: () => finish(null) }, later) : null, btn].filter(Boolean),
      onClose: () => { if (!done) resolve(null); },
    });
  });
}

let running = false;
/**
 * The Security update / restart / Choose a password. restart: the account has no synced data (new keys). afterSignIn:
 * shown right after a sign-in (the download waits for it). onDone({ done }) runs once, whatever happens.
 */
export async function openSecurityUpdate({ restart = false, info = null, onDone = () => {} } = {}) {
  if (running) { onDone({ done: false }); return; }
  running = true;
  let result = { done: false };
  try { result = await flow({ restart, info }); } catch (e) { toast(e?.message || 'Something went wrong', { force: true, duration: 6000 }); } finally { running = false; }
  onDone(result);
}

async function flow({ restart, info }) {
  const si = S.signinInfo();
  if (!info) info = await S.accountInfo().catch(() => null);
  // Without the account's state, the recovery key (kept or not) can't be decided: never update blind.
  if (!info) throw new Error('Couldn’t reach the server. Try again.');
  if (info && info.kdf === 2) return { done: true };
  const hasPassword = info ? info.hasPassword !== false : si ? si.hasPassword : true;
  const due = await S.updateShown();
  const dueAt = hasPassword ? due?.kdfDueAt : (due?.pwDueAt ?? due?.kdfDueAt);
  const prfIds = (info?.passkeys || []).filter((k) => k.prf).map((k) => k.id);
  const b = biometric();
  const title = !hasPassword ? 'Choose a password' : restart ? 'Finish setting up' : 'Security update';
  const intro = !hasPassword
    ? 'Your account now needs a password, as well as Google. It unlocks your data on new devices and replaces the old passphrase.'
    : restart
      ? 'One last step after the update: your account gets new encryption keys. Nothing on this device changes.'
      : 'A one-time update to how your data’s keys are stored, so you can change your username later. Your data stays end-to-end encrypted and nothing on your devices changes.';
  const opts = { password: null, newPassword: null, unlockWith: {}, prfs: [], recovery: { mode: 'none' } };

  // 1. The password (the new password wrap can only be made from it).
  if (!si?.typedPassword) {
    if (hasPassword) {
      const pw = pwInput('Password');
      const ok = await step({
        title, primary: { label: 'Continue', run: async () => { if (!pw.value) throw new Error('Enter your password.'); opts.password = pw.value; return true; } },
        content: (finish) => [h('p.set-desc', intro), dueNote(dueAt, true), field('Password', pw, 'Your current password.'),
          h('button.link-btn', { type: 'button', id: 'secu-forgot', onclick: () => { finish('forgot'); } }, 'Forgot your password?')],
      });
      if (ok === 'forgot') { hooks.openRecovery?.(S.syncState().username); return { done: false }; }
      if (!ok) return { done: false };
    } else {
      const next = pwInput('New password', 'new-password'), next2 = pwInput('Confirm new password', 'new-password');
      const pick = (await S.hasLocalKey()) ? null : secretPicker([...((await S.knowsPassphraseWrap()) ? ['passphrase'] : []), 'recovery']);
      const ok = await step({
        title, primary: { label: 'Continue', run: async () => {
          if (pick && pick.empty()) throw new Error(`Enter your ${SECRET_WORD[pick.mode()]}.`);
          if (next.value.length < 10) throw new Error('The password needs at least 10 characters.');
          if (next.value !== next2.value) throw new Error('The passwords don’t match.');
          opts.newPassword = next.value; opts.unlockWith = pick ? pick.get() : {};
          return true;
        } },
        content: () => [h('p.set-desc', intro), dueNote(dueAt, false),
          pick ? [h('p.field-hint', 'First, unlock your data on this device:'), pick.field, pick.links] : null,
          field('New password', next, 'At least 10 characters. It never leaves this device.'), field('Confirm new password', next2)],
      });
      if (!ok) return { done: false };
    }
  }

  // 2. Passkeys (switch only): keep passkey unlock with one tap, unless this sign-in's passkey already did.
  if (!restart && !si?.prf && prfIds.length && S.passkeysSupported() && (await S.platformAuthenticator())) {
    const r = await step({
      title, later: null,
      primary: { label: 'Use passkey', busy: 'Waiting…', run: async () => { const p = await S.tapPasskeyPrf(prfIds); if (!p) throw new Error(S.NO_PRF); opts.prfs.push(p); return 'tapped'; } },
      extra: [{ id: 'secu-pk-skip', label: 'Skip', run: async () => 'skip' }],
      content: () => [h('p.set-desc', `Keep passkey unlock: use your passkey once, so it keeps unlocking your data on your devices.`, passkeyInfo()), h('p.field-hint', b.hint),
        h('p.set-desc', 'Skipped passkeys still sign you in; a device then asks for your password once.')],
    });
    if (r === null) return { done: false };
  }
  const prfKept = !!si?.prf || opts.prfs.length > 0;

  // 3. The recovery key.
  if (restart || info?.recovery) {
    const rec = await recoveryChoice({ restart, title, prfKept });
    if (!rec) return { done: false };
    opts.recovery = rec;
  }

  // 4. One request.
  return submit({ restart, opts, title, hasPassword });
}

async function recoveryChoice({ restart, title, prfKept }) {
  for (;;) {
    let typed = null;
    const keyIn = h('input.input.mono', { type: 'text', autocomplete: 'off', spellcheck: false, 'aria-label': 'Recovery key', placeholder: 'XXXX XXXX …' });
    const choice = await step({
      title: restart ? 'Recovery key' : title, later: null,
      primary: restart
        ? { label: 'Save a recovery key', run: async () => 'new' }
        : { label: 'Keep my recovery key', run: async () => { if (!keyIn.value.trim()) throw new Error('Type your recovery key, or choose another option.'); typed = keyIn.value; return 'rewrap'; } },
      extra: [...(restart ? [] : [{ id: 'secu-rec-new', label: 'Get a new recovery key', run: async () => 'new' }]), { id: 'secu-rec-skip', label: 'Skip', run: async () => 'skip' }],
      content: () => restart
        ? [h('p.set-desc', 'A recovery key gets you back in if you forget your password. Recommended: save one now (shown once).')]
        : [h('p.set-desc', 'Your recovery key: type it to keep it working, or get a new one (the old one then stops working).'), field('Recovery key', keyIn)],
    });
    if (choice === null) return null;
    if (choice === 'rewrap') return { mode: 'rewrap', text: typed };
    if (choice === 'skip') { if (await confirmSkipRecovery(prfKept)) return { mode: 'none' }; continue; }
    const text = S.makeRecoveryKey();
    const saved = await showRecoveryKey(text, { cancel: 'Back', intro: restart ? undefined : 'Your new recovery key. Your old one stops working once the update is done. Save it somewhere safe (a password manager, or on paper). It’s shown only now.' });
    if (saved) return { mode: 'new', text };
  }
}

async function submit({ restart, opts, title, hasPassword }) {
  for (;;) {
    let google = null;
    const r = await step({
      title, later: 'Not now',
      primary: { label: hasPassword ? 'Finish' : 'Save password', busy: 'Updating…', run: () => S.securityUpdate({ restart, ...opts, google }).catch((e) => {
        if (e?.code === 'HAS_DATA') return { hasData: true };
        if (e?.code === 'NEED_GOOGLE') return { needGoogle: true };
        throw e;
      }) },
      content: () => [h('p.set-desc', 'Everything is ready. This takes a moment.')],
    });
    if (!r) return { done: false };
    if (r.hasData) { restart = false; toast('Your account has data now: finishing the security update instead.', { force: true }); continue; }
    let res = r;
    if (r.needGoogle) {
      const t = await googleConfirm();
      if (!t) return { done: false };
      res = await S.securityUpdate({ restart, ...opts, google: t }).catch((e) => { toast(e?.message || 'Something went wrong', { force: true, duration: 6000 }); return null; });
      if (!res) return { done: false };
    }
    const lostRec = opts.recovery?.mode === 'new' || opts.recovery?.mode === 'rewrap';
    const msg = res.already
      ? `The update was already done on another device, so the choices made here weren’t saved.${lostRec || restart ? ' You can make a recovery key in Settings › Account.' : ''}`
      : res.earlier
        ? `Your account is set up (by the earlier attempt).${lostRec ? ' The recovery key shown just now wasn’t saved: make a new one in Settings › Account.' : ''}`
        : !hasPassword ? 'Password saved. Your other devices sign in again with it.' : restart ? 'Your account is set up.' : 'Security update done';
    toast(msg, { force: true, duration: res.already || res.earlier ? 8000 : 5000 });
    S.syncNow().catch(() => {});
    return { done: true };
  }
}

function googleConfirm() {
  return new Promise((resolve) => {
    let tok = null;
    const gslot = h('div.acct-google-slot', { id: 'google-slot-secu', hidden: true, 'data-google-slot': 'secu' });
    const sheet = openSheet({
      title: 'Confirm it’s you', cls: 'acct',
      content: [h('p.set-desc', 'Continue with Google to save your password.'), gslot],
      footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel')],
      onClose: () => resolve(tok),
    });
    mountGoogle(gslot, { onToken: async (t) => { tok = t; sheet.close(); } });
  });
}

let checkedThisStart = false;
/** App start on a device that was already signed in: an unswitched account is asked once per start. */
export async function startupAccountCheck() {
  if (checkedThisStart || !S.isSignedIn() || S.syncState().locked) return;
  if (isSheetOpen() || document.querySelector('.onboarding')) return;
  checkedThisStart = true;
  await S.resolveRekey().catch(() => {});
  let info;
  try { info = await S.accountInfo(); } catch { return; }
  if (info.kdf !== 1 || isSheetOpen()) return;
  openSecurityUpdate({ restart: !info.hasData, info, onDone: () => S.notifySyncChange() });
}
/** Settings / the paused status: "Finish the security update". */
export function finishUpdateButton(rerender = () => {}) {
  return h('button.btn.primary.small', { type: 'button', id: 'acct-finish-update', onclick: async (e) => {
    const btn = e.currentTarget;
    const info = await busy(btn, 'Loading…', null, () => S.accountInfo());
    if (info) openSecurityUpdate({ restart: !info.hasData, info, onDone: () => rerender() });
  } }, icon('key', { size: 16 }), 'Finish the security update');
}
