// The reminder server's address, public key and register key (this device's own): the form, for Settings › Advanced and the Guide.
import { h, openSheet, toast } from './ui.js';
import { ctx } from './ctx.js';
import { pushConfigured, pushConfig, setPushConfig, pushEnabled, disablePush } from './push.js';

/** `saved`: runs after a save or clear that worked. */
function serverForm(saved = () => {}) {
  const cfg = pushConfig();
  const url = h('input.input', { type: 'url', value: cfg.serverUrl, placeholder: 'https://daily-tracker-push.you.workers.dev', 'aria-label': 'Push server URL', autocomplete: 'off', spellcheck: false });
  const key = h('input.input', { type: 'text', value: cfg.publicKey, placeholder: 'VAPID public key', 'aria-label': 'VAPID public key', autocomplete: 'off', spellcheck: false });
  const rkey = h('input.input', { type: 'password', value: cfg.registerKey, placeholder: 'Register key (from npm run setup-keys)', 'aria-label': 'Register key', autocomplete: 'off', spellcheck: false });
  const err = h('p.form-error', { role: 'alert' });
  const save = async (clear = false) => {
    try {
      const was = pushEnabled();
      const next = clear ? { serverUrl: '', publicKey: '', registerKey: '' } : { serverUrl: url.value, publicKey: key.value, registerKey: rkey.value };
      const cur = pushConfig();
      setPushConfig(next);
      const now = pushConfig();
      // Only a different server or key turns push off (the device is registered with the old one).
      const turnedOff = was && (now.serverUrl !== cur.serverUrl || now.publicKey !== cur.publicKey);
      if (turnedOff) await disablePush();
      let msg = 'Saved';
      if (turnedOff) msg = 'Saved. Turn closed-app reminders on again to use the new server.';
      else if (!was && pushConfigured()) msg = 'Saved. You can now turn on closed-app reminders.';
      if (clear && !turnedOff) msg = 'Push server settings cleared';
      saved();
      toast(msg, { force: true });
      ctx.rerender();
    } catch (e) { err.textContent = e.message; }
  };
  return { save, overridden: cfg.overridden, fields: [
    h('label.field-label', 'Server URL'), url,
    h('label.field-label', 'VAPID public key'), key,
    h('label.field-label', 'Register key'), rkey,
    h('p.set-desc', 'The register key lets this device sign up with your server; without it nobody else can use your server. It stays on this device.'), err] };
}

export function pushServerRows() {
  const { save, overridden, fields } = serverForm();
  return [h('details.push-advanced', { open: ctx.ui.pushAdvancedOpen || null, ontoggle: (e) => { ctx.ui.pushAdvancedOpen = e.target.open; } },
    h('summary', 'Advanced: push server'),
    h('p.set-desc', 'Optional. With a server, reminders arrive even when the app is closed. To move to your own free server, use the walkthrough below (it backs up your data first).'),
    ...fields,
    h('div.set-actions',
      h('button.btn.secondary.small', { type: 'button', onclick: () => save(false) }, 'Save'),
      overridden ? h('button.btn.ghost.small', { type: 'button', onclick: () => save(true) }, 'Clear') : null))];
}

export function openPushServer() {
  const { save, overridden, fields } = serverForm(() => sheet.close());
  const sheet = openSheet({ title: 'Reminder server', content: h('div.form', h('p.set-desc', 'With a server, reminders arrive even when the app is closed.'), fields), cancel: true, footer: [
    overridden ? h('button.btn.secondary', { type: 'button', onclick: () => save(true) }, 'Clear') : null,
    h('button.btn.primary', { type: 'button', onclick: () => save(false) }, 'Save')] });
}
