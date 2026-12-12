// An owner links a member's Google account from Settings › Household › a person: the owner signs in with the member's Google.
import { h, openSheet, toast } from './ui.js';
import { askPassword } from './acctUi.js';
import { mountGoogle, googleOffered } from './google.js';
import * as S from './sync.js';
import * as HH from './household.js';
import { ctx } from './ctx.js';

export function openLinkGoogle(aid, name, linked) {
  const gslot = h('div.acct-google-slot', { id: 'google-slot-hhlink', hidden: true, 'data-google-slot': 'hhlink' });
  const sheet = openSheet({
    title: linked ? `New Google account for ${name}` : `Link Google for ${name}`, cls: 'acct',
    content: [
      h('p.set-desc', `Continue with ${name}’s Google account, not yours. In Google’s window, choose “Use another account” if it shows yours.`),
      linked ? h('p.set-desc', `This replaces the Google account ${name} signs in with now.`) : null,
      gslot,
      googleOffered() ? null : h('p.set-desc', 'Google sign-in needs a connection.'),
    ],
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel')],
  });
  // A Google token is single use: after asking for the owner's password, Google is tapped again.
  let password = null;
  mountGoogle(gslot, { onToken: async (google) => {
    try { await S.linkMemberGoogle(aid, { google, password }); } catch (e) {
      if (e?.code !== 'NEED_PROOF' || password) throw e;
      password = await askPassword(`Enter your own password, then continue with ${name}’s Google again.`);
      if (!password) throw new Error('Cancelled');
      throw new Error(`Now continue with ${name}’s Google again.`);
    }
    sheet.close();
    await HH.refresh().catch(() => null);
    toast(`${name} can now sign in with Google.`, { force: true, duration: 6000 });
    ctx.rerender?.();
  } });
}

const card = (title, ...rows) => h('section.set-group', h('h2.set-title', title), h('div.card.set-card', rows));

export function googleSection(p, name, owner) {
  if (typeof p.google !== 'boolean') return null;
  const can = owner && !p.me && p.role === 'member';
  const desc = p.google ? 'Linked' : p.me || p.role === 'owner' ? 'Not linked yet. Add it in their own Settings › Account.' : 'Not linked yet';
  return card('Google sign-in', h('div.set-row', h('span.set-text', h('span.set-label', 'Google sign-in'), h('span.set-desc', { id: 'hh-google-state' }, desc)),
    can ? h('button.btn.secondary.small', { type: 'button', id: 'hh-link-google', onclick: () => openLinkGoogle(p.accountId, name, p.google) }, p.google ? 'Replace' : 'Link Google') : null));
}
export function googleSummary(people) {
  const known = people.filter((p) => typeof p.google === 'boolean');
  const n = known.filter((p) => p.google).length;
  if (!known.length || n === known.length) return null;
  return card('Google sign-in', h('div.set-row', h('span.set-text', h('span.set-label', { id: 'hh-google-count' }, `${n} of ${known.length} people linked`),
    h('span.set-desc', 'Tap a member to link their Google account. Owners add theirs in Settings › Account.'))));
}
