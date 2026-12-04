// Small building blocks shared by the account screens (js/account.js, js/secUpdate.js, js/deviceLink.js).
// All text goes through h() (never innerHTML).
import { h, openSheet, toast, choose } from './ui.js';
import { icon } from './icons.js';
import { infoBtn } from './info.js';
import { biometric } from './platform.js';

export function field(label, input, hint = null) {
  return h('label.field.acct-field', h('span.field-label', label), input, hint ? h('span.field-hint', hint) : null);
}
export const pwInput = (label, auto = 'current-password') => h('input.input', { type: 'password', autocomplete: auto, 'aria-label': label, spellcheck: false });
export const userInput = (value = '') => h('input.input', { type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: false, maxlength: 40, 'aria-label': 'Username', value });
export const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);

/** One ⓘ wherever passkeys are offered (#139). */
export const passkeyInfo = () => {
  const b = biometric();
  return infoBtn('About passkeys', [
    `A passkey signs you in with ${b.apple ? 'Face ID or Touch ID' : b.name === 'passkey' ? 'your device’s screen lock' : b.name} instead of typing. It can also unlock your data on your devices; the key to your data never leaves them, it stays end-to-end encrypted.`,
    b.apple ? 'Your Apple devices share it through iCloud Keychain, so your other iPhone, iPad or Mac can sign in with it too.' : 'A passkey saved in your phone’s or browser’s password manager works on your other devices too.',
    'Your password always works as well.',
  ]);
};
/** The line under every "Sign in with passkey" / "Add a passkey" button (#139). */
export const passkeyHint = () => h('span.field-hint.acct-passkey-hint', biometric().hint);

/** Run an async action with the button disabled and a busy label; errors go to errEl. */
export async function busy(btn, label, errEl, fn) {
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

/**
 * One secret field that can switch between ways to unlock (modes: 'password', 'passphrase', 'recovery'),
 * with a "Use … instead" link for each other one.
 */
export const SECRET_LABEL = { password: 'Password', passphrase: 'Old passphrase', recovery: 'Recovery key' };
export const SECRET_WORD = { password: 'password', passphrase: 'old passphrase', recovery: 'recovery key' };
export function secretPicker(modes) {
  let mode = modes[0];
  const inputs = {
    password: pwInput('Password'), passphrase: pwInput('Passphrase'),
    recovery: h('input.input.mono', { type: 'text', autocomplete: 'off', spellcheck: false, 'aria-label': 'Recovery key', placeholder: 'XXXX XXXX …' }),
  };
  const label = h('span.field-label');
  const links = h('div.acct-secret-links');
  const fieldEl = h('label.field.acct-field', label, ...modes.map((m) => inputs[m]));
  const show = () => {
    label.textContent = SECRET_LABEL[mode];
    for (const m of modes) inputs[m].hidden = m !== mode;
    links.replaceChildren(...modes.filter((m) => m !== mode).map((m) => h('button.link-btn', { type: 'button', onclick: () => { mode = m; show(); inputs[m].focus(); } }, `Use ${SECRET_WORD[m]} instead`)));
  };
  show();
  return { field: fieldEl, links, get: () => ({ [mode]: inputs[mode].value }), empty: () => !inputs[mode].value.trim(), mode: () => mode, focus: () => inputs[mode].focus() };
}

/** A small password prompt (resolves with the password, or null when cancelled). */
export function askPassword(text, title = 'Confirm it’s you') {
  return new Promise((resolve) => {
    const pw = pwInput('Password');
    pw.setAttribute('autofocus', '');
    let value = null;
    const ok = h('button.btn.primary', { type: 'button', onclick: () => { value = pw.value || null; sheet.close(); } }, 'Continue');
    const sheet = openSheet({
      title, cls: 'acct',
      content: h('form.form', { onsubmit: (e) => { e.preventDefault(); ok.click(); }, novalidate: true }, h('p.set-desc', text), field('Password', pw), h('button', { type: 'submit', hidden: true })),
      footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel'), ok],
      onClose: () => resolve(value),
    });
  });
}

/** The user's warning when there is no recovery key and no passkey that unlocks (#138). */
export const NO_RECOVERY_WARNING = 'If you forget your password and lose your recovery key, your data is permanently lost.';
/** Skip without a recovery key: warn (unless a passkey unlocks the data). Resolves true to continue. */
export async function confirmSkipRecovery(hasPrfPasskey) {
  if (hasPrfPasskey) return true;
  return (await choose('Continue without a recovery key?', NO_RECOVERY_WARNING, [
    { value: true, label: 'Continue anyway', style: 'danger' },
    { value: false, label: 'Back', style: 'ghost' },
  ])) === true;
}

/**
 * A recovery key, shown once: Copy, and continuing needs the "I've saved it" box. onSaved() runs after the
 * acknowledgement (it may send the key to the account; an error is shown and the sheet stays). Resolves true when saved.
 */
export function showRecoveryKey(text, { intro = 'If you forget your password, this key is the only way back into your data. Save it somewhere safe (a password manager, or on paper). It’s shown only now.', onSaved = async () => {}, cancel = null } = {}) {
  return new Promise((resolve) => {
    const box = h('input', { type: 'checkbox', id: 'rec-saved' });
    const next = h('button.btn.primary', { type: 'button', disabled: true }, 'Continue');
    box.addEventListener('change', () => { next.disabled = !box.checked; });
    const err = h('p.form-error', { role: 'alert' });
    const copy = h('button.btn.secondary.small', { type: 'button', onclick: async () => {
      try { await navigator.clipboard.writeText(text); toast('Recovery key copied', { force: true }); } catch { toast('Couldn’t copy – select the key and copy it', { force: true }); }
    } }, icon('copy', { size: 16 }), 'Copy');
    let done = false;
    next.onclick = async () => {
      if (!box.checked) return;
      const ok = await busy(next, 'Saving…', err, async () => { await onSaved(); return true; });
      if (!ok) return;
      done = true; sheet.close(); resolve(true);
    };
    const sheet = openSheet({
      title: 'Your recovery key', cls: 'acct',
      content: [h('p.set-desc', intro), h('p.recovery-key.mono', { 'aria-label': 'Recovery key' }, text), h('div.set-actions', copy),
        h('label.check-row', { for: 'rec-saved' }, box, h('span', 'I’ve saved my recovery key')), err],
      footer: [cancel ? h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, cancel) : h('span'), next],
      onClose: () => { if (!done) resolve(false); },
    });
  });
}
