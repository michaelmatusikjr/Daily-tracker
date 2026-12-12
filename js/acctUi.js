// Building blocks shared by the account screens.
import { h, openSheet, toast } from './ui.js';
import { icon } from './icons.js';
import { infoBtn } from './info.js';
import { biometric } from './platform.js';

// ---------- fields ----------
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
    `A passkey signs you in with ${b.apple ? 'Face ID or Touch ID' : b.name === 'passkey' ? 'your device’s screen lock' : b.name} instead of typing.`,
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
