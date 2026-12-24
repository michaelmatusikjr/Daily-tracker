// Add a passkey, change the password, sign out and delete the account.
import { busy, field, pwInput } from '../acctUi.js';
import { choose, confirmDialog, h, openSheet, toast } from '../ui.js';
import { confirmSignOutLoss } from '../householdUi.js';
import { ctx } from '../ctx.js';
import { getProfiles } from '../store.js';
import { googleOnly, mountGoogle } from '../google.js';
import * as S from '../sync.js';
import { cachedInfo, noPassword, withProof } from './panel.js';
import { openForgot } from './flows.js';

export async function openAddPasskey(rerender, btn) {
  // Long after signing in the server wants proof too (asked before the passkey prompt).
  if (await withProof(btn, cachedInfo() || {}, 'Adding…', 'Enter your password to add a passkey.', 'Continue with Google to add a passkey.', (proof) => S.addPasskey(proof))) toast('Passkey added', { force: true });
  rerender();
}

export function openChangePassword() {
  // Within 15 minutes of a strong sign-in (a passkey) the old password isn't needed.
  const fresh = S.freshSession();
  const cur = pwInput('Current password'), next = pwInput('New password', 'new-password'), next2 = pwInput('Confirm new password', 'new-password');
  cur.setAttribute('autofocus', '');
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'button' }, 'Change password');
  const submit = async () => {
    if (!cur.value && !fresh) { err.textContent = 'Enter your current password.'; return; }
    if (next.value.length < 10) { err.textContent = 'The new password needs at least 10 characters.'; return; }
    if (next.value !== next2.value) { err.textContent = 'The new passwords don’t match.'; return; }
    const r = await busy(btn, 'Changing…', err, async () => { await S.changePassword({ current: cur.value || null, next: next.value }); return true; });
    if (!r) return;
    sheet.close();
    toast('Password changed. Your other devices sign in again with it.', { force: true, duration: 6000 });
  };
  btn.onclick = submit;
  const sheet = openSheet({
    title: 'Change password', cls: 'acct', cancel: true,
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); submit(); }, novalidate: true },
      field('Current password', cur, fresh ? 'Not needed: you signed in a few minutes ago.' : null), field('New password', next, 'At least 10 characters.'), field('Confirm new password', next2), err,
      h('button.link-btn', { type: 'button', id: 'chpw-forgot', onclick: () => { sheet.close(); openForgot(); } }, 'Forgot password?'),
      h('button', { type: 'submit', hidden: true })),
    footer: [h('span'), btn],
  });
}

export async function openSignOut() {
  const synced = S.syncedIds().map((id) => getProfiles().find((p) => p.id === id)?.name).filter(Boolean);
  const what = synced.length ? `${synced.join(', ')} ${synced.length === 1 ? 'is' : 'are'} in your account.` : '';
  const keepNote = synced.length ? ' If you keep copies, edits you make to them while signed out (deleted tasks and other items too) sync to your account when you sign in again. Deleting a whole kept copy only removes it from this device.' : '';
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
  if (c === 'remove') {
    toast('Checking that everything is uploaded…', { force: true });
    const why = await S.checkRemove();
    if (why) {
      c = await cantRemove(why);
      if (!c) return;
    }
  }
  if (c === 'remove') {
    const names = synced.length ? synced.join(', ') : 'Your account’s data';
    if (!(await confirmDialog('Remove from this device?', `Everything in ${names} has been uploaded. ${synced.length === 1 ? 'It is' : 'They are'} removed from this device, stay in your account and come back when you sign in again.`, { ok: 'Remove', danger: true }))) return;
  }
  let r = await S.signOut({ remove: c === 'remove' });
  if (!r.ok) {
    const again = await cantRemove(r.reason);
    if (!again) { ctx.rerender?.(); return; }
    c = 'keep';
    r = await S.signOut({ remove: false });
  }
  toast(c === 'remove' ? 'Signed out and removed from this device' : 'Signed out. Your data stays on this device.', { force: true });
  ctx.rerender?.();
}

export async function openDeleteAccount() {
  if (!(await confirmDialog('Delete your account?', 'All synced data is deleted from the server, and every device is signed out. The copies on your devices stay on your devices only.', { ok: 'Continue', danger: true }))) return;
  if (noPassword() || googleOnly()) {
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
