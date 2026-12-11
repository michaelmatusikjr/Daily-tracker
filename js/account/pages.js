// Account sub-pages: sign-in methods, devices, recovery key, username, unlock.
import { approveBlock } from '../deviceLink.js';
import { askPassword, busy, field, passkeyHint, passkeyInfo, pwInput, secretPicker, showRecoveryKey, userInput } from '../acctUi.js';
import { confirmDialog, h, openSheet, toast } from '../ui.js';
import { ctx } from '../ctx.js';
import { googleConfigured, mountGoogle } from '../google.js';
import { icon } from '../icons.js';
import * as S from '../sync.js';
import { dateOf, passkeyUnlockBtn, unlockModes, unlockText } from './shared.js';
import { cachedInfo, credentialsRow, loadInfo, openUpdateFromSettings, withProof } from './panel.js';
import { afterUnlock, signedIn } from './flows.js';
import { openAddPasskey } from './manage.js';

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
export function openUsername(rerender) {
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

export function unlockForm(rerender) {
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

export async function syncOne(p, err, rerender) {
  if (!S.canSyncProfiles()) { err.textContent = 'Your account hasn’t finished downloading yet. Try again once it has synced.'; return; }
  if (!(await S.syncProfiles([p.id]))) { err.textContent = 'Your account hasn’t finished downloading yet. Try again once it has synced.'; return; }
  toast('Your data will sync to your account', { force: true }); rerender();
}
