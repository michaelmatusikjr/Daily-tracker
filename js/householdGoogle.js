// An owner links another person's Google (docs/sync/google.md): Google's account chooser, since the one-tap button
// on a phone only offers the owner's own account.
import { h, openSheet, toast } from './ui.js';
import { swapHash } from './backStep.js';
import { askPassword } from './acctUi.js';
import { askGoogle, googleOffered, googleOnly } from './google.js';
import { GOOGLE_CLIENT_ID } from './pushConfig.js';
import * as S from './sync.js';
import * as HH from './household.js';
import { ctx } from './ctx.js';

const KEY = 'dailyTracker:googleLink';
const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const MAX_MS = 10 * 60000; // the server's Google challenge lasts 10 minutes
export const googleReturnUri = () => location.origin + location.pathname.replace(/[^/]*$/, '');

async function toGoogle(aid, name) {
  const o = await S.googleOptions();
  const state = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  localStorage.setItem(KEY, JSON.stringify({ aid, name, challengeId: o.challengeId, state, at: Date.now(), guide: location.hash === '#guide' }));
  const q = new URLSearchParams({ client_id: o.clientId || GOOGLE_CLIENT_ID, redirect_uri: googleReturnUri(), response_type: 'id_token', scope: 'openid', nonce: o.nonce, state, prompt: 'select_account' });
  location.assign(AUTH + '?' + q);
}

export function openLinkGoogle(aid, name, linked) {
  const msg = h('p.form-error', { role: 'alert' });
  const go = h('button.btn.primary', { type: 'button', id: 'hh-google-go', disabled: !googleOffered(), onclick: async () => {
    go.disabled = true; msg.textContent = '';
    try { await toGoogle(aid, name); } catch (e) { msg.textContent = e?.message || 'Google didn’t open – try again.'; go.disabled = false; }
  } }, 'Choose Google account');
  const sheet = openSheet({
    title: linked ? `New Google account for ${name}` : `Link Google for ${name}`, cls: 'acct',
    content: [
      h('p.set-desc', `Google opens next. Pick ${name}’s account, or tap “Use another account” and sign in as ${name}. Then you come back here.`),
      linked ? h('p.set-desc', `This replaces the Google account ${name} signs in with now.`) : null,
      googleOffered() ? null : h('p.set-desc', 'Google sign-in needs a connection.'),
      msg,
    ],
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel'), go],
  });
}

/** At start-up, before routing: take Google's answer out of the address. */
export function takeGoogleReturn() {
  if (!/^#(.*&)?(id_token|error|state)=/.test(location.hash || '')) return null;
  const q = new URLSearchParams(location.hash.slice(1));
  let p = null;
  try { p = JSON.parse(localStorage.getItem(KEY) || 'null'); localStorage.removeItem(KEY); } catch { /* ignore */ }
  const back = p?.guide ? '#guide' : p?.aid ? '#settings/household/' + p.aid : '#settings/household';
  if (!swapHash(location.pathname + location.search + back)) location.hash = back;
  if (!p || q.get('state') !== p.state || Date.now() - p.at > MAX_MS) return { aid: p?.aid, guide: p?.guide, error: 'Google sign-in didn’t finish. Try again.' };
  if (!q.get('id_token')) return { aid: p.aid, guide: p.guide, error: q.get('error') === 'access_denied' ? 'Google sign-in was canceled.' : 'Google sign-in didn’t work – try again.' };
  return { ...p, idToken: q.get('id_token') };
}

// The challenge is used only once the owner's proof passes, so after a password the same Google answer is sent again.
export async function finishGoogleReturn(r) {
  if (!r) return;
  if (r.guide && r.aid) import('./guide/index.js').then((m) => m.openHousePerson(r.aid)).catch(() => {});
  if (r.error) { toast(r.error, { force: true, duration: 6000 }); return; }
  const google = { challengeId: r.challengeId, idToken: r.idToken };
  let password = null, owner = null;
  for (let i = 0; i < 4; i++) {
    try { await S.linkMemberGoogle(r.aid, { google, password, owner }); break; } catch (e) {
      if (e?.code !== 'NEED_PROOF' || i === 3) { toast(e?.message || 'Google sign-in didn’t work – try again.', { force: true, duration: 6000 }); return; }
      if (googleOnly()) {
        // The owner's own Google this time (Google-only: no passwords).
        owner = await askGoogle(`${owner ? 'That isn’t your Google account. ' : ''}Continue with your own Google to link ${r.name}’s.`);
        if (!owner) return;
        continue;
      }
      password = await askPassword(`${password ? 'Wrong password. ' : ''}Enter your own password to link ${r.name}’s Google.`);
      if (!password) return;
    }
  }
  await HH.refresh().catch(() => null);
  toast(`${r.name} can now sign in with Google.`, { force: true, duration: 6000 });
  ctx.rerender?.();
}

const card = (title, ...rows) => h('section.set-group', h('h2.set-title', title), h('div.card.set-card', rows));

export function googleSection(p, name, owner) {
  if (typeof p.google !== 'boolean') return null;
  const can = owner && !p.me;
  const desc = p.google ? 'Linked' : p.me ? 'Not linked yet. Add it in Settings › Account.' : 'Not linked yet';
  return card('Google sign-in', h('div.set-row', h('span.set-text', h('span.set-label', 'Google sign-in'), h('span.set-desc', { id: 'hh-google-state' }, desc)),
    can ? h('button.btn.secondary.small', { type: 'button', id: 'hh-link-google', onclick: () => openLinkGoogle(p.accountId, name, p.google) }, p.google ? 'Replace' : 'Link Google') : null));
}
export function googleSummary(people) {
  const known = people.filter((p) => typeof p.google === 'boolean');
  const n = known.filter((p) => p.google).length;
  if (!known.length || n === known.length) return null;
  return card('Google sign-in', h('div.set-row', h('span.set-text', h('span.set-label', { id: 'hh-google-count' }, `${n} of ${known.length} people linked`),
    h('span.set-desc', 'Tap a person to link their Google account.'))));
}
