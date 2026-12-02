// "Continue with Google" buttons (SYNC.md › Google sign-in). Google Identity Services is loaded lazily, only when
// a button is about to be shown and the device is online; the app never needs it otherwise. If the script can't
// load (offline, blocked, another address than the one registered in Google Cloud), the button simply stays hidden
// and the other ways to sign in are unchanged. Popup mode needs no redirect URI.
import { ls, DEMO } from './demo.js';
import { h } from './ui.js';
import * as S from './sync.js';
import { GOOGLE_CLIENT_ID, GOOGLE_ORIGINS } from './pushConfig.js';

const GSI_URL = 'https://accounts.google.com/gsi/client';
const TEST_KEY = 'dailyTracker:googleTest'; // tests: offer Google on any address (the script is stubbed)
const FRESH_MS = 4 * 60000;                 // a challenge is renewed before the server's expiry

/** Google sign-in is set up for this app address (online or not). */
export function googleConfigured() {
  if (DEMO) return false; // the practice copy never loads anything from Google
  if (!GOOGLE_CLIENT_ID || !S.accountsAvailable()) return false;
  let test = false;
  try { test = ls.getItem(TEST_KEY) === '1'; } catch { /* ignore */ }
  return test || GOOGLE_ORIGINS.includes(location.origin);
}
/** A Google button can be shown right now. */
export const googleOffered = () => googleConfigured() && navigator.onLine !== false;

let gsiP = null;
function loadGsi() {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (gsiP) return gsiP;
  gsiP = new Promise((resolve, reject) => {
    const sc = document.createElement('script');
    sc.src = GSI_URL; sc.async = true;
    const t = setTimeout(() => reject(new Error('Google took too long to load')), 10000);
    sc.onload = () => { clearTimeout(t); if (window.google?.accounts?.id) resolve(); else reject(new Error('Google didn’t load')); };
    sc.onerror = () => { clearTimeout(t); reject(new Error('Google didn’t load')); };
    document.head.append(sc);
  });
  // A failed load can be tried again later (e.g. back online).
  gsiP.catch(() => { gsiP = null; document.querySelectorAll(`script[src="${GSI_URL}"]`).forEach((el) => el.remove()); });
  return gsiP;
}

const mounts = [];   // { slot, host, msg, onToken, text }
let ch = null, chAt = 0, chP = null; // the current challenge (the nonce Google puts in the token)
let timer = null, clickedAt = 0;

/** Fetch a fresh challenge and (re)initialise Google with it as the nonce. */
function prepare(force = false) {
  if (!force && ch && Date.now() - chAt < FRESH_MS) return Promise.resolve(ch);
  if (chP) return chP;
  chP = (async () => {
    if (!googleOffered()) throw new Error('offline');
    await loadGsi();
    const o = await S.googleOptions();
    ch = o; chAt = Date.now();
    window.google.accounts.id.initialize({ client_id: o.clientId || GOOGLE_CLIENT_ID, nonce: o.nonce, callback: onCredential, ux_mode: 'popup', auto_select: false, context: 'signin' });
    return o;
  })().finally(() => { chP = null; });
  return chP;
}

const live = (m) => m.slot.isConnected;
function prune() { for (let i = mounts.length - 1; i >= 0; i--) if (!live(mounts[i])) mounts.splice(i, 1); }
/** The button the person just used: the newest one on screen that isn't behind a sheet or dialog. */
function topMount() { prune(); for (let i = mounts.length - 1; i >= 0; i--) if (!mounts[i].slot.hidden && !mounts[i].slot.closest('[inert]')) return mounts[i]; return mounts[mounts.length - 1] || null; }

function render(m) {
  if (!live(m) || !window.google?.accounts?.id) return;
  m.host.replaceChildren();
  window.google.accounts.id.renderButton(m.host, { type: 'standard', theme: 'outline', size: 'large', text: m.text, shape: 'pill', logo_alignment: 'left', width: Math.max(220, Math.min(400, m.slot.clientWidth || 320)) });
  m.slot.hidden = false;
}
function hideAll() { prune(); for (const m of mounts) m.slot.hidden = true; }
/** New challenge (the last one was used, or is getting old), then draw every button again. */
function refresh() {
  if (clickedAt) return; // the popup is open: its token will carry the current challenge's nonce, so keep that challenge
  prune();
  if (!mounts.length) return;
  prepare(true).then(() => mounts.forEach(render)).catch(hideAll);
}

function onCredential(resp) {
  const c = ch;
  ch = null; clickedAt = 0;
  const m = topMount();
  if (!c || !m || !resp?.credential) { refresh(); return; }
  m.msg.textContent = '';
  Promise.resolve()
    .then(() => m.onToken({ challengeId: c.challengeId, idToken: resp.credential }))
    .catch((e) => { if (live(m)) m.msg.textContent = e?.message || 'Something went wrong'; })
    .finally(refresh);
}

function tick() {
  prune();
  if (!mounts.length) { clearInterval(timer); timer = null; return; }
  if (ch && !clickedAt && Date.now() - chAt >= FRESH_MS) refresh();
}
function ensureTimer() { if (!timer) timer = setInterval(tick, 30000); }

// The popup can fail silently (e.g. some Home Screen apps): when the app comes back to the front after a
// Google button was used and no answer arrived, say so; the other ways to sign in are right there.
window.addEventListener('blur', () => {
  const f = document.activeElement;
  if (f && f.tagName === 'IFRAME' && mounts.some((m) => m.host.contains(f))) clickedAt = Date.now();
});
window.addEventListener('focus', () => {
  if (!clickedAt) return;
  const at = clickedAt;
  setTimeout(() => {
    if (clickedAt !== at) return;
    clickedAt = 0;
    const m = topMount();
    if (m && live(m) && !m.msg.textContent) m.msg.textContent = 'Google sign-in didn’t finish. Try again, or use another way below.';
  }, 3000);
});
window.addEventListener('offline', hideAll);
window.addEventListener('online', () => { prune(); if (mounts.length) refresh(); });

/**
 * Show a "Continue with Google" button in `slot` (hidden until it's ready). onToken({ challengeId, idToken }) runs
 * when the person picked their Google account; a thrown error is shown under the button. Returns an unmount function.
 */
export function mountGoogle(slot, { onToken, text = 'continue_with', divider = false, note = null } = {}) {
  if (!slot) return () => {};
  slot.hidden = true;
  if (!googleOffered()) return () => {};
  const m = { slot, onToken, text, host: h('div.google-btn'), msg: h('p.form-error.google-msg', { role: 'alert' }) };
  slot.replaceChildren(...[m.host, note ? h('p.field-hint.google-note', note) : null, m.msg, divider ? h('p.google-or', h('span', 'or')) : null].filter(Boolean));
  mounts.push(m);
  ensureTimer();
  prepare().then(() => render(m)).catch(() => { slot.hidden = true; });
  return () => { const i = mounts.indexOf(m); if (i >= 0) mounts.splice(i, 1); slot.hidden = true; };
}
