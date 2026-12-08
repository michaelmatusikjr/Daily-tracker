// Settings › Account & sync › Friends (#46, owners only: this device has the server's register key).
// The accounts made from this owner's invites: username, last sync, storage, "Inactive" after 60 days, and an explicit
// "Delete account". The server only knows ciphertext, so the delete confirm lists exactly what it can see.
// All text goes through h() (never innerHTML).
import { h, openSheet, toast } from './ui.js';
import { fmtBytes } from './attachments.js';
import { isSignedIn as signedIn } from './sync.js';
import { isOwner, listFriends, friendDetail, deleteFriend, ownerError } from './invites.js';

let cache = null; // last answer, kept at most a minute (the owner's calls share a 120/hour limit)
let cacheAt = 0;
const FRESH_MS = 60000; // Settings re-renders on every toggle: reuse the answer instead of asking again

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
/** "just now", "2 min ago", "2 days ago" from the server's clock. */
export function agoText(at, now) {
  const d = Math.max(0, now - at);
  if (d < 90000) return 'just now';
  if (d < 3600000) return `${Math.round(d / 60000)} min ago`;
  if (d < 86400000) return `${Math.round(d / 3600000)} h ago`;
  return `${Math.floor(d / 86400000)} day${Math.floor(d / 86400000) === 1 ? '' : 's'} ago`;
}

/** The friend list card row (owners only; null for everyone else). */
export function friendsBlock(rerender = () => {}) {
  // Signed in, a register key on this device, and the account is the owner's (an invited account never sees the list; #132).
  if (!signedIn() || !isOwner()) return null;
  const list = h('ul.friend-list', { role: 'list' });
  const total = h('span.set-desc.friend-total');
  const note = h('p.set-desc');
  const box = h('div.set-row.col.acct-block', { id: 'friends-block' },
    h('div.set-text', h('span.set-label', 'Friends'), total),
    list, note,
    h('p.set-desc', 'Inactive = no sync for 60 days. Revoking an invite never deletes the account.'));
  const fill = (r) => {
    const fr = r.friends || [];
    total.textContent = fr.length ? `${fmtBytes(fr.reduce((a, f) => a + (f.bytes || 0), 0))} in all` : '';
    note.textContent = fr.length ? '' : 'No friends have joined yet.';
    list.replaceChildren(...fr.map((f) => h('li', { 'data-friend': f.username },
      h('span.friend-ic', { 'aria-hidden': 'true' }, ((f.displayName || f.username)[0] || '?').toUpperCase()),
      h('div.set-text', h('span.set-label', f.displayName || f.username, f.inactive ? h('span.badge-inactive', 'Inactive') : null),
        f.displayName ? h('span.set-desc.friend-handle', `@${f.username}`) : null,
        h('span.set-desc', `Synced ${agoText(f.lastSync, r.now)} · ${fmtBytes(f.bytes || 0)}`),
        h('span.set-desc.friend-secu', { 'data-secu': f.kdf === 2 ? 'done' : 'pending' }, `Security update: ${f.kdf === 2 ? 'done' : 'not yet'}`)),
      h('button.btn.danger-ghost.small', { type: 'button', 'aria-label': `Delete ${f.displayName || f.username}’s account`, onclick: (e) => confirmDelete(f, r.now, e.currentTarget, rerender) }, 'Delete account'))));
  };
  if (cache) fill(cache); else note.textContent = 'Loading…';
  if (cache && Date.now() - cacheAt < FRESH_MS) return box;
  listFriends().then((r) => { cache = r; cacheAt = Date.now(); fill(r); }).catch((e) => { if (!cache) note.textContent = `Couldn’t load your friends: ${ownerError(e)}`; });
  return box;
}

/** What the delete removes, as plain lines (only what the server really knows). */
export function removalLines(d) {
  const lines = [`The account and its sign-ins (${plural(d.signIns, 'signed-in device')}${d.passkeys ? `, ${plural(d.passkeys, 'passkey')}` : ''})`];
  lines.push(`All synced data (${plural(d.records, 'encrypted item')}, ${fmtBytes(Math.max(0, (d.bytes || 0) - (d.photoBytes || 0)))})`); // accounts.bytes already counts the photos
  if (d.photos) lines.push(`${plural(d.photos, 'photo')} (${fmtBytes(d.photoBytes || 0)})`);
  if (d.pushDevices || d.reminderRules) lines.push(`${plural(d.pushDevices, 'device')}’ closed-app reminders and ${plural(d.reminderRules, 'reminder schedule')}`);
  return lines;
}

async function confirmDelete(f, now, btn, rerender) {
  btn.disabled = true;
  let d;
  try { d = (await friendDetail(f.id)).friend; } catch (e) { toast(`Couldn’t load ${f.displayName || f.username}’s account: ${ownerError(e)}`, { force: true }); btn.disabled = false; return; }
  btn.disabled = false;
  const days = d.daysSinceSync;
  const go = h('button.btn.danger.block', { type: 'button', id: 'friend-delete-confirm', onclick: async () => {
    go.disabled = true; go.textContent = 'Deleting…';
    try {
      await deleteFriend(f.id);
      cache = null; cacheAt = 0;
      sheet.close();
      toast(`${f.displayName || f.username}’s account was deleted`, { force: true });
      rerender();
    } catch (e) {
      go.disabled = false; go.textContent = `Delete ${f.displayName || f.username}’s account`;
      if (e?.status === 404) { cache = null; cacheAt = 0; sheet.close(); rerender(); return; }
      err.textContent = ownerError(e);
    }
  } }, `Delete ${f.displayName || f.username}’s account`);
  const err = h('p.form-error', { role: 'alert' });
  const sheet = openSheet({
    title: `Delete ${f.displayName || f.username}’s account?`, cls: 'dialog',
    content: [
      !d.inactive ? h('p.remove-warn', { id: 'friend-active-warning' }, `${f.displayName || f.username} synced ${days <= 0 ? 'today' : `${plural(days, 'day')} ago`} – they’re still using it.`) : null,
      h('p.dialog-msg', 'This removes from your server:'),
      h('ul.remove-list', removalLines(d).map((t) => h('li', t))),
      h('p.dialog-msg', 'Their data stays on their own phone. Next time they open the app it tells them, once, that the account was removed. This can’t be undone.'),
      err,
      h('div.dialog-actions', go, h('button.btn.ghost.block', { type: 'button', onclick: () => sheet.close() }, 'Cancel')),
    ],
  });
}
