// "Use your own server" (#46): back up -> create a free server (copy an AI prompt that guides it) -> connect the app ->
// create an account there and import the backup. No live switching of sync between servers. Also the one-time
// "your account was removed" notice (a friend the owner removed) and the sign-in hint that link here.
// All text goes through h() / text nodes (never innerHTML).
import { h, openSheet, toast, confirmDialog } from './ui.js';
import { icon } from './icons.js';
import { pushConfig, setPushServer, disablePush, pushEnabled } from './push.js';
import { fmtDateShort, toKey } from './dates.js';
import * as S from './sync.js';
import { openCreateSheet } from './account.js';
import { ctx } from './ctx.js';
import { confirmSignOutLoss } from './householdUi.js';

const LS_BACKUP = 'dailyTracker:ownServerBackup'; // per device: when the walkthrough's backup was last saved (ms)
const LS_REMOVED = S.REMOVED_KEY; // per device: { username, at, shown } after the owner removed this account (written by sync.js)
const lsGet = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const lsSet = (k, v) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };

/** The text a person pastes into an AI assistant. Checked against server/README.md and server/wrangler.toml. */
export function aiSetupPrompt(origin = location.origin) {
  const appUrl = `${origin}${location.pathname.replace(/[^/]*$/, '')}`;
  return [
    'You are helping a non-technical person set up their own free server for the "ToozDaily" web app. The server sends reminders when the app is closed and syncs their data between devices. Everything is free: Cloudflare\'s free plan is enough. Go one step at a time, use plain words, explain what each button or command does, and wait for me to say "done" (or paste what I see) before the next step. If something fails, ask me for the exact error message and help me fix it. Never ask me to paste a secret into this chat: the private key and the register key are only typed into my own terminal or the app.',
    '',
    `The app runs at ${appUrl} (its web address, without the path, is ${origin}). The server code is open source: https://github.com/michaelmatusikjr/Daily-tracker, in the "server" folder. Its step-by-step guide is server/README.md in that repository. Follow it, with these notes:`,
    '',
    '1. Create a free Cloudflare account at https://dash.cloudflare.com/sign-up (no credit card needed).',
    '2. Install Node.js 20 or newer from https://nodejs.org (the LTS button). If I do not have a computer terminal handy, help me use a free cloud terminal such as GitHub Codespaces instead.',
    '3. Get the server folder: download the repository from GitHub (green "Code" button, Download ZIP, then unzip it), or clone it. Open a terminal inside the "server" folder and run: npm install',
    '4. Log in to Cloudflare: npx wrangler login (it opens a browser; I click Allow).',
    '5. Make my keys: npm run setup-keys. It prints a VAPID public key (not secret), a VAPID private key (SECRET) and a register key (SECRET). Tell me to copy all three into a safe place such as a password manager, and to keep the terminal open until I have.',
    '6. Create the database: npx wrangler d1 create daily-tracker-push. Then help me copy the "database_id" it prints into server/wrangler.toml, replacing the existing database_id value. Then create the tables: npm run db:init',
    `7. Edit the [vars] section of server/wrangler.toml: set VAPID_PUBLIC_KEY to my public key from step 5; set VAPID_SUBJECT to "mailto:" followed by an email address I read; set ALLOWED_ORIGINS to exactly ${origin} (no trailing slash, no path); MAX_DEVICES and MAX_ACCOUNTS can stay or be raised if more people will use it.`,
    '8. Deploy: npx wrangler deploy. It prints my Worker address like https://daily-tracker-push.NAME.workers.dev (if it asks me to choose a workers.dev subdomain, help me do that in the Cloudflare dashboard under Workers & Pages, then run the deploy again).',
    '9. Store the two secrets, one command each, pasting the value when the terminal asks (never into a file or this chat): npx wrangler secret put VAPID_PRIVATE_KEY, then npx wrangler secret put REGISTER_KEY. Then help me open <my Worker address>/api/health in a browser: after a minute it should show "ok":true. If a value says false, tell me which step to redo (vapidPrivate or registerKey: step 9, db: step 6).',
    '10. Finish: remind me I need three things for the app: the Worker address (step 8), the VAPID public key (step 5) and the register key (step 5). In the app I open Settings > Advanced > Use your own server, paste the address and public key, tap Connect, then tap Create account on my server (the register key is asked for there), and finally import my backup.',
    '',
    'Please start with step 1 and ask me whether I already have a Cloudflare account.',
  ].join('\n');
}

const stamp = (ms) => { const d = new Date(ms); return `${fmtDateShort(toKey(d))}, ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`; };

async function leaveAccountFirst() {
  if (!S.hasAccount()) return true;
  const ok = await confirmDialog('Sign out of your current account?', 'To use another server, this device first signs out of its current account. Your data stays on this device as a copy, and nothing is deleted. You will sign up on the new server in step 4.', { ok: 'Sign out and continue' });
  if (!ok) return false;
  if (!(await confirmSignOutLoss())) return false;
  const r = await S.signOut({ remove: false });
  if (!r.ok) { toast(r.reason || 'Couldn’t sign out', { force: true }); return false; }
  return true;
}

// ---------- the steps ----------
export const backupText = () => { const at = Number(lsGet(LS_BACKUP)) || 0; return at ? `Backup saved ${stamp(at)}` : ''; };
export async function backUpFirst(exportData) { if (await exportData()) { lsSet(LS_BACKUP, Date.now()); ctx.rerender?.(); } }
export async function copyPrompt() {
  try { await navigator.clipboard.writeText(aiSetupPrompt()); toast('Prompt copied. Paste it into an AI assistant.', { force: true }); } catch { toast('Couldn’t copy – open “Show the prompt” and copy it from there', { force: true }); }
}
const promptText = () => h('pre.mono.own-pre', { style: { whiteSpace: 'pre-wrap', fontSize: '12px', overflowWrap: 'anywhere' } }, aiSetupPrompt());
export const showPrompt = () => openSheet({ title: 'Setup prompt', content: promptText(), footer: [h('button.btn.primary', { type: 'button', onclick: copyPrompt }, 'Copy')] });

/** The address and key fields, and `connect`. `done` runs once connected. */
function connectForm(done = () => {}) {
  const cfg = pushConfig();
  const url = h('input.input', { type: 'url', value: cfg.overridden ? cfg.serverUrl : '', placeholder: 'https://daily-tracker-push.you.workers.dev', 'aria-label': 'Server address', autocomplete: 'off', spellcheck: false, id: 'own-url' });
  const key = h('input.input', { type: 'text', value: cfg.overridden ? cfg.publicKey : '', placeholder: 'Public key', 'aria-label': 'Public key', autocomplete: 'off', spellcheck: false, id: 'own-key' });
  const err = h('p.form-error', { role: 'alert' });
  const connect = async () => {
    err.textContent = '';
    if (!url.value.trim() || !key.value.trim()) { err.textContent = 'Enter both the server address and the public key.'; return; }
    try {
      // Validate before signing anything out.
      const next = { serverUrl: url.value, publicKey: key.value }; // the old server's register key is never carried over
      if (!(await leaveAccountFirst())) return;
      const was = pushEnabled();
      setPushServer(next);
      if (was) await disablePush();
      done();
      toast('Connected. Next: create your account on your server (step 4).', { force: true, duration: 6000 });
      ctx.rerender?.();
    } catch (e) { err.textContent = e.message; }
  };
  return { fields: [h('label.field-label', 'Server address'), url, h('label.field-label', 'Public key'), key, err], connect };
}
export function openConnect() {
  const { fields, connect } = connectForm(() => sheet.close());
  const sheet = openSheet({ title: 'Connect this app', cancel: true, content: h('div.form', fields), footer: [h('button.btn.primary', { type: 'button', id: 'own-connect', onclick: connect }, 'Connect')] });
}
export async function useDefaultServer() {
  if (!(await confirmDialog('Go back to the default server?', 'This device stops using your own server and uses the app’s default server again. If you are signed in to an account on your own server, you are signed out first (your data stays on this device). The register key entered on this device is removed.', { ok: 'Go back', danger: true }))) return;
  if (!(await leaveAccountFirst())) return;
  const was = pushEnabled();
  setPushServer({});
  if (was) await disablePush();
  toast('Using the default server again', { force: true });
  ctx.rerender?.();
}

/** Settings › Advanced › Use your own server. exportData / importFile are the ones in js/backup.js. */
export function ownServerPage({ exportData, importFile }) {
  const cfg = pushConfig();
  const saved = backupText();
  const { fields, connect: run } = connectForm();
  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: () => importFile(fileInput) });
  const li = (done, ...kids) => h(`li${done ? '.done' : ''}`, ...kids);
  const backBtn = h('button.btn.secondary.small', { type: 'button', id: 'own-backup', onclick: async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try { await backUpFirst(exportData); } finally { b.disabled = false; }
  } }, icon('download', { size: 16 }), saved ? 'Back up again' : 'Back up now');
  const connect = h('button.btn.primary.small', { type: 'button', id: 'own-connect', onclick: run }, 'Connect');
  const back = cfg.overridden ? h('div.set-actions.pad', h('button.btn.ghost', { type: 'button', id: 'own-default', onclick: useDefaultServer }, 'Go back to the default server')) : null;
  return h('section.set-group', h('div.card.set-card',
    h('p.set-desc.pad', 'Run your own free server for sync and closed-app reminders. Your data moves over with a backup: nothing is changed on your current server.'),
    h('ol.own-steps',
      li(!!saved, h('span.set-label', 'Back up your data'), h('span.set-desc', saved || 'Not saved yet'), h('div.set-actions', backBtn)),
      li(false, h('span.set-label', 'Create your free server'),
        h('span.set-desc', 'Paste this prompt into an AI assistant (Claude, ChatGPT…). It walks you through a free Cloudflare account step by step, about 20 minutes. Keep the private key and register key it creates safe; never paste them into the chat.'),
        h('div.set-actions', h('button.btn.primary.small', { type: 'button', id: 'own-copy', onclick: copyPrompt }, icon('copy', { size: 16 }), 'Copy AI setup prompt')),
        h('details.own-prompt', h('summary', 'Show the prompt'), promptText())),
      li(cfg.overridden, h('span.set-label', 'Connect this app'),
        fields,
        h('div.set-actions', connect)),
      li(false, h('span.set-label', 'Create your account, then import'),
        h('span.set-desc', 'Sign up on your server (it asks for the register key you made), then import the backup from step 1.'),
        h('div.set-actions',
          h('button.btn.secondary.small', { type: 'button', id: 'own-create', onclick: () => openCreateSheet() }, 'Create account'),
          h('button.btn.secondary.small', { type: 'button', id: 'own-import', onclick: () => fileInput.click() }, icon('upload', { size: 16 }), 'Import backup'), fileInput))),
    back));
}

/** The hint under a failed sign-in: the same for an unknown user and a wrong password (never says which). */
export function signInHint(onNavigate = null) {
  return h('p.field-hint.signin-hint', 'No account here? You need an invite from this server’s owner, or ',
    h('button.link-btn.inline', { type: 'button', id: 'signin-own-server', onclick: () => { onNavigate?.(); if (document.body.classList.contains('guide-on')) ctx.ui.guideBack = 'ownserver'; ctx.go('settings/ownserver'); } }, 'connect your own free server'), '.');
}

// ---------- the owner removed this account ----------
export const hasRemovedNotice = () => { const r = lsGet(LS_REMOVED); return !!r && !r.shown; };

/** Shows the one-time notice (once per device) when it is pending and no sheet is open. */
export function maybeShowRemovedNotice() {
  const r = lsGet(LS_REMOVED);
  if (!r || r.shown || document.querySelector('.sheet-backdrop, .onboarding, .ob-first')) return false;
  lsSet(LS_REMOVED, { ...r, shown: true });
  const sheet = openSheet({
    title: 'Your account was removed', cls: 'dialog',
    content: [
      h('p.dialog-msg', 'The owner of this server removed your account. Everything on this phone is still here: your data is now kept on this device only.'),
      h('ul.remove-list',
        h('li', h('b', 'Sync between devices: '), 'Off'),
        h('li', h('b', 'Reminders with the app closed: '), 'Off'),
        h('li', h('b', 'Reminders while the app is open: '), 'Still on')),
      h('p.dialog-msg', 'Want sync back? Set up your own free server. It takes about 20 minutes with an AI assistant’s help.'),
      h('div.dialog-actions',
        h('button.btn.primary.block', { type: 'button', id: 'removed-own-server', onclick: () => { sheet.close(); ctx.go('settings/ownserver'); } }, 'Use my own server'),
        h('button.btn.ghost.block', { type: 'button', id: 'removed-ok', onclick: () => sheet.close() }, 'OK')),
    ],
  });
  return true;
}
