// Add a passkey, change the password, sign out and delete the account.
import { SECRET_WORD, askPassword, busy, cap, field, pwInput, secretPicker } from '../acctUi.js';
import { biometric } from '../platform.js';
import { choose, confirmDialog, h, openSheet, toast } from '../ui.js';
import { confirmSignOutLoss } from '../householdUi.js';
import { ctx } from '../ctx.js';
import { getProfiles } from '../store.js';
import { mountGoogle } from '../google.js';
import { photosOfProfiles } from '../attachments.js';
import * as S from '../sync.js';
import { noPassword } from './panel.js';
import { openRecovery } from './flows.js';

export async function openAddPasskey(rerender) {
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

export function openChangePassword() {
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

export async function openSignOut() {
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

export async function openDeleteAccount() {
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
