// Account sub-pages: sign-in methods, devices, username.
import { askPassword, busy, field, passkeyHint, passkeyInfo, pwInput, userInput } from '../acctUi.js';
import { confirmDialog, h, openSheet, toast } from '../ui.js';
import { ctx } from '../ctx.js';
import { askGoogle, googleConfigured, googleOnly, mountGoogle } from '../google.js';
import { icon } from '../icons.js';
import * as S from '../sync.js';
import { dateOf } from './shared.js';
import { credentialsRow, loadInfo, withProof } from './panel.js';
import { openAddPasskey } from './manage.js';

/** Settings › Account › Ways to sign in (username, password, Google, passkeys). */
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
/** The sub-pages need a signed-in account; otherwise point back to the Account page, which has the way in. */
function subPageGate() {
  const st = S.hasAccount() ? S.syncStatus() : null;
  if (S.hasAccount() && st?.kind !== 'expired') return null;
  return h('section.set-group', h('div.card.set-card', h('p.set-desc.pad', S.hasAccount() ? 'Sign in again on the Account page first.' : 'You’re not signed in.')));
}

function methodsBlock(info, rerender) {
  // Google-only: Google is the one way in, so there's nothing to add or remove here.
  if (info.googleOnly || googleOnly()) {
    return h('div.set-row.col.acct-block.acct-methods', h('ul.acct-list.acct-method-list', { role: 'list' },
      h('li.acct-method', { 'data-method': 'google' }, h('div.set-text', h('span', 'Google'),
        h('span.set-desc', info.google ? 'Connected: continue with Google to sign in' : 'Not connected yet. An owner of your household can link it.')))));
  }
  const rows = [];
  // Google.
  if (info.google || googleConfigured()) {
    rows.push(h('li.acct-method', { 'data-method': 'google' },
      h('div.set-text', h('span', 'Google'), h('span.set-desc', info.google ? 'Connected: continue with Google to sign in' : 'Not connected')),
      info.google
        ? h('button.btn.ghost.small', { type: 'button', id: 'acct-google-remove', onclick: (e) => disconnectGoogle(e.currentTarget, info, rerender) }, 'Disconnect')
        : info.hasPassword !== false ? h('button.btn.ghost.small', { type: 'button', id: 'acct-google-add', onclick: () => connectGoogle(rerender) }, 'Connect') : null));
  }
  // Passkeys.
  const pkList = h('ul.acct-list.acct-passkey-list', { role: 'list' }, (info.passkeys || []).map((k) => h('li', { 'data-passkey': k.id },
    h('div.set-text', h('span', k.name), h('span.set-desc', `Added ${dateOf(k.createdAt)}`)),
    h('button.btn.ghost.small', { type: 'button', 'aria-label': `Remove passkey ${k.name}`, onclick: (e) => removePasskeyFlow(e.currentTarget, k, info, rerender) }, 'Remove'))));
  const addBtn = S.passkeysSupported() ? h('button.btn.secondary.small', { type: 'button', id: 'acct-faceid-add', onclick: (e) => openAddPasskey(rerender, e.currentTarget) }, icon('key', { size: 16 }), 'Add a passkey') : null;
  rows.push(h('li.acct-method.col', { 'data-method': 'passkeys' },
    h('div.set-text', h('span', 'Passkeys', passkeyInfo()), info.passkeys?.length ? null : h('span.set-desc', 'None yet')),
    info.passkeys?.length ? pkList : null,
    addBtn ? h('div.set-actions', addBtn, passkeyHint()) : null));
  return h('div.set-row.col.acct-block.acct-methods', h('ul.acct-list.acct-method-list', { role: 'list' }, rows));
}

export function devicesBlock(info, rerender, label = true) {
  return h('div.set-row.col.acct-block',
    label ? h('span.set-label', 'Signed-in devices') : null,
    h('ul.acct-list.acct-devices', { role: 'list' }, info.sessions.map((d) => h('li',
      h('div.set-text', h('span', d.deviceName), h('span.set-desc', d.current ? 'This device' : `Last used ${dateOf(d.lastSeen)}`)),
      d.current ? null : h('button.btn.ghost.small', { type: 'button', 'aria-label': `Sign out ${d.deviceName}`, onclick: () => signOutDevice(d, rerender) }, 'Sign out')))));
}

export async function signOutDevice(d, rerender) {
  if (!(await confirmDialog(`Sign out ${d.deviceName}?`, 'That device stops syncing until someone signs in there again. Its data stays on it.', { ok: 'Sign out', danger: true }))) return;
  try { await S.signOutDevice(d.id); toast('Signed out that device', { force: true }); } catch (x) { toast(x.message, { force: true }); }
  rerender();
}

export async function removePasskeyFlow(b, k, info, rerender) {
  if (!(await confirmDialog('Remove this passkey?', `“${k.name}” won’t sign in to your account any more.`, { ok: 'Remove', danger: true }))) return;
  const ok = await withProof(b, info, 'Removing…', 'Enter your password to remove this passkey.', 'Continue with Google to remove this passkey.', async (proof) => { await S.removePasskey(k.id, proof); return true; });
  if (ok) toast('Passkey removed', { force: true });
  rerender();
}

/** Connect Google as another way to sign in. */
export async function connectGoogle(rerender) {
  // Long after signing in the server wants the password first (asked before Google, so its one-time answer isn't wasted).
  const needPw = !S.freshSession();
  const password = needPw ? await askPassword('Enter your password to connect Google.') : null;
  if (needPw && !password) return;
  const gslot = h('div.acct-google-slot', { id: 'google-slot-link', hidden: true, 'data-google-slot': 'link' });
  const sheet = openSheet({
    title: 'Connect Google', cls: 'acct',
    content: [h('p.set-desc', 'Sign in with your Google account as well as your password. Google only confirms who you are.'), gslot,
      navigator.onLine ? null : h('p.set-desc', 'You’re offline. Connecting Google needs a connection.')],
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel')],
  });
  mountGoogle(gslot, { onToken: async (t) => {
    await S.linkGoogle({ ...t, password });
    sheet.close();
    toast('Google connected. You can continue with Google to sign in.', { force: true, duration: 6000 });
    rerender();
  } });
}

export async function disconnectGoogle(b, info, rerender) {
  if (info.hasPassword === false) { toast('Choose a password first: without Google, it’s how you sign in.', { force: true, duration: 6000 }); return; }
  if (!(await confirmDialog('Disconnect Google?', 'You’ll sign in with your username and password (or a passkey). Your data isn’t changed.', { ok: 'Disconnect', danger: true }))) return;
  const ok = await withProof(b, info, 'Removing…', 'Enter your password to disconnect Google.', '', async (proof) => { await S.unlinkGoogle(proof); return true; });
  if (ok) toast('Google sign-in removed', { force: true });
  rerender();
}

/** Set, change or clear the display name (#150): one field, no password. Household members see it; sign-in stays the username. */
/** Change the username (#142): the new name and the current password. */
export function openUsername(rerender) {
  const user = userInput('');
  user.setAttribute('autofocus', '');
  user.setAttribute('aria-label', 'New username');
  const gOnly = googleOnly();
  const pw = gOnly ? null : pwInput('Current password');
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'button' }, 'Change username');
  const submit = async () => {
    if (!user.value.trim()) { err.textContent = 'Enter the new username.'; return; }
    if (pw && !pw.value) { err.textContent = 'Enter your password.'; return; }
    let name = await busy(btn, 'Changing…', err, () => S.changeUsername({ username: user.value, password: pw ? pw.value : null }).catch((e) => {
      if (!pw && e?.code === 'NEED_PROOF') return 'proof';
      throw e;
    }));
    if (name === 'proof') {
      // A while after signing in, a Google-only account confirms with Google.
      err.textContent = '';
      const google = await askGoogle('Continue with Google to change your username.');
      if (!google) return;
      name = await busy(btn, 'Changing…', err, () => S.changeUsername({ username: user.value, google }));
    }
    if (!name) return;
    sheet.close();
    toast(gOnly ? `Your username is now ${name}.` : `Your username is now ${name}. Use it to sign in.`, { force: true, duration: 6000 });
    rerender();
  };
  btn.onclick = submit;
  const sheet = openSheet({
    title: 'Change username', cls: 'acct',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); submit(); }, novalidate: true },
      h('p.set-desc', `Now: ${S.syncState().username}. Your other devices stay signed in and show the new name.`),
      field('New username', user, '3–40 letters, digits, dots, dashes or underscores.'), pw ? field('Current password', pw) : null, err,
      h('button', { type: 'submit', hidden: true })),
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel'), btn],
  });
}

export async function syncOne(p, err, rerender) {
  if (!S.canSyncProfiles()) { err.textContent = 'Your account hasn’t finished downloading yet. Try again once it has synced.'; return; }
  if (!(await S.syncProfiles([p.id]))) { err.textContent = 'Your account hasn’t finished downloading yet. Try again once it has synced.'; return; }
  toast('Your data will sync to your account', { force: true }); rerender();
}
