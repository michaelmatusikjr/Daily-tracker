// An owner sets a new password for another person in the household (Settings › Household › a person).
import { h, openSheet, toast } from './ui.js';
import { askPassword, busy, field, pwInput } from './acctUi.js';
import * as S from './sync.js';

export function openResetPassword(aid, name) {
  const next = pwInput('New password', 'new-password'), next2 = pwInput('Confirm new password', 'new-password');
  next.setAttribute('autofocus', '');
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'button', id: 'hh-reset-go' }, 'Set password');
  const submit = async () => {
    if (next.value.length < 10) { err.textContent = 'The new password needs at least 10 characters.'; return; }
    if (next.value !== next2.value) { err.textContent = 'The passwords don’t match.'; return; }
    // Long after signing in, the server wants the owner's own password too.
    const run = (password = null) => S.resetMemberPassword(aid, { next: next.value, password }).then(() => true);
    let need = false;
    let ok = await busy(btn, 'Setting…', err, () => run().catch((e) => { if (e?.code === 'NEED_PROOF') { need = true; return false; } throw e; }));
    if (!ok && need) {
      const password = await askPassword(`Enter your own password to set a new one for ${name}.`);
      if (!password) return;
      ok = await busy(btn, 'Setting…', err, () => run(password));
    }
    if (!ok) return;
    sheet.close();
    toast(`${name}’s password was changed and they were signed out. Tell them the new one.`, { force: true, duration: 7000 });
  };
  btn.onclick = submit;
  const sheet = openSheet({
    title: `New password for ${name}`, cls: 'acct',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); submit(); }, novalidate: true },
      h('p.set-desc', `${name} is signed out on every device and signs in again with this password. Their data isn’t changed. Tell them the new password yourself.`),
      field('New password', next, 'At least 10 characters.'), field('Confirm new password', next2), err,
      h('button', { type: 'submit', hidden: true })),
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel'), btn],
  });
}
