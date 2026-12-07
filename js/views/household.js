// Settings › Account › Household (backlog #149, stage 2; layout A "People list"): start a household, invite people by
// link, the owner's confirm, people and roles, leave / delete; the join sheet for a household link; the strip shown
// while someone else's profile is open; the Household section of the profile menu. All user text goes through h().
import { h, openSheet, toast, confirmDialog, choose } from '../ui.js';
import { icon } from '../icons.js';
import { ctx } from '../ctx.js';
import { field, busy, askPassword } from '../acctUi.js';
import { toKey, fmtDateShort } from '../dates.js';
import { isExternal, externalInfo, closeExternal, PROFILE_COLORS } from '../store.js';
import * as S from '../sync.js';
import * as HH from '../household.js';

const roleWord = (r) => (r === 'owner' ? 'Owner' : 'Member');
const dateOf = (ms) => (Number.isFinite(ms) ? fmtDateShort(toKey(new Date(ms))) : '');
const colorOf = (id) => PROFILE_COLORS[[...String(id || '')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % PROFILE_COLORS.length];
const initialsOf = (name) => (String(name || '?').trim().slice(0, 1) || '?').toUpperCase();
function personAvatar(m, size = 36) {
  return h('span.avatar.hh-avatar', { 'aria-hidden': 'true', style: { width: size + 'px', height: size + 'px', fontSize: Math.round(size * 0.42) + 'px', background: colorOf(m.accountId) } },
    h('span.avatar-initials', initialsOf(m.username)));
}

/** Run a household change; when it needs the password (no key on hand), ask once and try again. */
async function withKey(fn, why = 'Enter your password to confirm this household change.') {
  try { return await fn({}); } catch (e) {
    if (e?.code !== 'NEED_KEY') throw e;
    const password = await askPassword(why);
    if (!password) return undefined;
    return fn({ password });
  }
}

// ---------- the row on the Account page ----------
/** "Household" on Settings › Account (shown once the server is known to have households). */
export function householdNavRow() {
  const desc = h('span.set-desc', 'Share profiles with the people you live with');
  const el = h('button.set-row.acct-nav', { type: 'button', id: 'acct-household-row', hidden: true, onclick: () => ctx.go('settings/account/household') },
    h('span.set-text', h('span.set-label', 'Household'), desc), icon('chevronRight', { size: 18 }));
  HH.available().then(async (yes) => {
    if (!yes) return;
    el.hidden = false;
    const s = await HH.snapshot().catch(() => null);
    if (!s) return;
    if (s.inHousehold) desc.textContent = `${s.name || 'Your household'} · ${s.view.members.length} ${s.view.members.length === 1 ? 'person' : 'people'}`;
    else if (s.pending) desc.textContent = `Waiting for ${s.pending.inviter?.username || 'the owner'} to add you`;
    else if (HH.pendingLink()) desc.textContent = 'You have an invite to join';
  }).catch(() => {});
  return el;
}

// ---------- the page ----------
export function householdPage() {
  const box = h('div.hh-page');
  const rerender = () => { if (box.isConnected) fill(); };
  const off = HH.onHousehold(() => { if (!box.isConnected) { off(); return; } if (box.contains(document.activeElement) && document.activeElement.matches('input')) return; fill(); });
  let first = true;
  async function fill() {
    if (!S.hasAccount()) { box.replaceChildren(card(h('p.set-desc.pad', 'Sign in first (Settings › Account).'))); return; }
    if (!(await HH.available())) { box.replaceChildren(card(h('p.set-desc.pad', 'Households need the latest server. Your server doesn’t offer them yet.'))); return; }
    const s = await HH.snapshot();
    box.replaceChildren(...render(s, rerender));
    if (first) { first = false; HH.refresh().catch(() => {}); }
  }
  box.append(card(h('p.set-desc.pad', 'Loading…')));
  fill().catch((e) => box.replaceChildren(card(h('p.set-desc.pad', `Couldn’t load your household: ${e?.message || e}`))));
  return h('section.set-group.acct-group', { id: 'set-household' }, box);
}
const card = (...kids) => h('div.card.set-card.hh-card', ...kids);
const group = (title, ...kids) => h('div.hh-group', title ? h('h2.set-title', title) : null, card(...kids));

function render(s, rerender) {
  const out = [];
  if (s.keyError) out.push(h('div.card.warn-card', { id: 'hh-key-error' }, icon('alert', { size: 18 }), 'Your household key doesn’t match. Sign out and in again on this device, or use another device.'));
  if (s.gone) out.push(h('div.card.warn-card.hh-gone', icon('alert', { size: 18 }), h('span', 'You’re no longer in the household. Profiles of other people were removed from this device; your own are unchanged.'),
    h('button.btn.ghost.small', { type: 'button', onclick: () => { HH.dismissGone(); rerender(); } }, 'OK')));
  const link = HH.pendingLink();
  if (!s.inHousehold) {
    if (s.pending) {
      out.push(group('Household', h('div.set-row.col', h('div.set-text', h('span.set-label', `Waiting for ${s.pending.inviter?.username || 'the owner'}`),
        h('span.set-desc', `You accepted the invite. ${s.pending.inviter?.username || 'The owner'} adds you on their device; then this page shows the household.`)))));
    }
    if (link && !s.pending) out.push(group('Invite', joinCard(link, rerender)));
    if (!s.pending) {
      out.push(group(s.pending || link ? null : 'Household',
        h('div.set-row.col', h('div.set-text', h('span.set-label', 'Share with the people you live with'),
          h('span.set-desc', 'Everyone keeps their own account. Owners can see and edit everyone’s tasks, habits and checks; members see only their own. Everything stays end-to-end encrypted.')),
        h('div.set-actions', h('button.btn.primary', { type: 'button', id: 'hh-start', onclick: () => startFlow(rerender) }, 'Start a household'))),
        pasteRow(rerender)));
    }
    return out;
  }
  const v = s.view, owner = v.role === 'owner';
  const me = v.members.find((m) => m.accountId === s.me);
  // Header: the name.
  out.push(h('div.hh-head', h('h2.hh-name', s.name || 'Your household'),
    h('span.set-desc', `${v.members.length} ${v.members.length === 1 ? 'person' : 'people'} · you’re ${me?.role === 'owner' ? 'an owner' : 'a member'}`),
    owner ? h('button.btn.ghost.small', { type: 'button', id: 'hh-rename', onclick: () => renameFlow(s.name, rerender) }, icon('edit', { size: 16 }), 'Rename') : null));
  // Waiting for you.
  if (owner && s.mine.length) {
    out.push(group('Waiting for you', h('ul.hh-list', s.mine.map((inv) => h('li.hh-wait', { 'data-invite': inv.id },
      personAvatar(inv, 36),
      h('div.set-text', h('span.set-label', inv.username || 'Someone'), h('span.set-desc', `Accepted the invite${inv.name ? ` for ${inv.name}` : ''} as ${inv.role === 'owner' ? 'an owner' : 'a member'}`)),
      h('div.set-actions',
        h('button.btn.primary.small', { type: 'button', 'data-act': 'add', onclick: (e) => confirmFlow(inv, e.currentTarget, rerender) }, 'Add'),
        h('button.btn.ghost.small', { type: 'button', 'data-act': 'reject', onclick: (e) => rejectFlow(inv, e.currentTarget, rerender) }, 'Not them')))))));
  }
  const others = owner ? (v.invites || []).filter((i) => i.state === 'accepted' && !s.mine.some((m) => m.id === i.id)) : [];
  // People.
  const people = h('ul.hh-list.hh-people', v.members.map((m) => {
    const ok = s.verified[m.accountId];
    return h('li', h('button.hh-person', { type: 'button', 'data-aid': m.accountId, onclick: () => personSheet(m, s, rerender) },
      personAvatar(m),
      h('span.set-text', h('span.set-label', m.username, m.accountId === s.me ? h('span.set-desc', ' (you)') : null),
        !ok ? h('span.hh-unverified', icon('alert', { size: 13 }), 'Couldn’t verify') : null),
      h(`span.badge.hh-role${m.role === 'owner' ? '.ok' : ''}`, roleWord(m.role)),
      icon('chevronRight', { size: 18 })));
  }));
  out.push(group('People', people,
    others.map((i) => h('p.set-desc.pad.hh-other-wait', `${i.username || 'Someone'} accepted an invite: waiting for the owner who sent it to add them.`)),
    owner ? h('div.set-actions.pad', h('button.btn.secondary', { type: 'button', id: 'hh-invite', onclick: () => inviteFlow(rerender) }, icon('plus', { size: 16 }), 'Invite someone')) : null));
  // Open invites (owners).
  const open = owner ? (v.invites || []).filter((i) => i.state === 'open') : [];
  if (open.length) {
    out.push(group('Open invites', h('ul.hh-list', open.map((i) => h('li.hh-invite', { 'data-invite': i.id },
      h('div.set-text', h('span.set-label', i.name || 'Invite'), h('span.set-desc', `${roleWord(i.role)} · expires ${dateOf(i.expiresAt)}${s.inviteBy?.[i.id] && s.inviteBy[i.id] !== s.me ? ` · sent by ${v.members.find((m) => m.accountId === s.inviteBy[i.id])?.username || 'another owner'}` : ''}`)),
      h('div.set-actions',
        s.inviteBy?.[i.id] === s.me ? h('button.btn.ghost.small', { type: 'button', 'data-act': 'link', onclick: async () => { const l = await HH.inviteLinkOf(i.id); if (l) shareLink(l, i.name); else toast('That link is on the device that made the invite.', { force: true }); } }, 'Share link') : null,
        h('button.btn.ghost.small', { type: 'button', 'data-act': 'cancel', onclick: (e) => cancelInvite(i, e.currentTarget, rerender) }, 'Cancel')))))));
  }
  // Members: who can see your profiles.
  if (!owner) {
    const owners = v.members.filter((m) => m.role === 'owner');
    out.push(group('Who can see your profiles', h('p.set-desc.pad', { id: 'hh-who-sees' }, `${owners.map((m) => m.username).join(', ') || 'The owners'} can see and edit the tasks, habits and checks of your synced profiles. Profiles on this device only stay private.`)));
  }
  // Leave / delete.
  out.push(h('div.set-actions.pad.hh-bottom',
    h('button.btn.danger-ghost.small', { type: 'button', id: 'hh-leave', onclick: () => leaveFlow(s, rerender) }, icon('logOut', { size: 16 }), 'Leave household'),
    owner ? h('button.btn.danger-ghost.small', { type: 'button', id: 'hh-delete', onclick: () => deleteFlow(s, rerender) }, icon('trash', { size: 16 }), 'Delete household') : null));
  return out;
}

function pasteRow(rerender) {
  const inp = h('input.input', { type: 'url', id: 'hh-paste', autocomplete: 'off', spellcheck: false, placeholder: 'Paste an invite link', 'aria-label': 'Invite link' });
  const err = h('p.form-error', { role: 'alert' });
  const go = () => {
    const raw = inp.value.trim();
    const i = raw.indexOf('#');
    const parsed = HH.parseLink(i >= 0 ? raw.slice(i) : raw);
    if (!parsed) { err.textContent = 'That isn’t a household invite link.'; return; }
    HH.keepLink(parsed);
    rerender();
  };
  return h('div.set-row.col.hh-paste', h('div.set-text', h('span.set-label', 'Have an invite link?'), h('span.set-desc', 'Open it on this device, or paste it here.')),
    h('div.hh-paste-line', inp, h('button.btn.secondary.small', { type: 'button', onclick: go }, 'Open')), err);
}

// ---------- start, rename, invite ----------
function startFlow(rerender) {
  const name = h('input.input', { type: 'text', id: 'hh-name', maxlength: 40, autocomplete: 'off', placeholder: 'e.g. The Smiths', 'aria-label': 'Household name' });
  name.setAttribute('autofocus', '');
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'button', id: 'hh-create' }, 'Create');
  const submit = async () => {
    if (!name.value.trim()) { err.textContent = 'Give your household a name.'; return; }
    const r = await busy(btn, 'Creating…', err, () => withKey((o) => HH.createHousehold(name.value, o)));
    if (!r) return;
    sheet.close();
    toast('Household created', { force: true });
    rerender();
    inviteFlow(rerender, { first: true });
  };
  btn.onclick = submit;
  const sheet = openSheet({
    title: 'Start a household', cls: 'acct',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); submit(); }, novalidate: true },
      h('p.set-desc', 'You’ll be its owner. Next you invite the people you live with; each keeps their own account.'),
      field('Name', name), err, h('button', { type: 'submit', hidden: true })),
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel'), btn],
  });
}
function renameFlow(current, rerender) {
  const name = h('input.input', { type: 'text', maxlength: 40, value: current || '', 'aria-label': 'Household name' });
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'button' }, 'Save');
  btn.onclick = async () => { const r = await busy(btn, 'Saving…', err, () => HH.renameHousehold(name.value).then(() => true)); if (r) { sheet.close(); rerender(); } };
  const sheet = openSheet({ title: 'Rename household', cls: 'acct', content: h('form.form', { onsubmit: (e) => { e.preventDefault(); btn.click(); }, novalidate: true }, field('Name', name), err), footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel'), btn] });
}
function inviteFlow(rerender, { first = false } = {}) {
  const name = h('input.input', { type: 'text', id: 'hh-invite-name', maxlength: 40, autocomplete: 'off', placeholder: 'e.g. Sam', 'aria-label': 'Who is it for?' });
  let role = 'member';
  const roles = h('div.hh-roles', { role: 'radiogroup', 'aria-label': 'Role' },
    ...[['member', 'Member', 'Sees only their own profiles.'], ['owner', 'Owner', 'Sees and edits everyone’s tasks, habits and checks, and manages the household.']].map(([v, l, d]) =>
      h('label.check-row.hh-role-opt', h('input', { type: 'radio', name: 'hh-role', value: v, checked: v === role || null, onchange: () => { role = v; } }), h('span.set-text', h('span.set-label', l), h('span.set-desc', d)))));
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'button', id: 'hh-make-invite' }, 'Make invite link');
  btn.onclick = async () => {
    const r = await busy(btn, 'Making…', err, () => withKey((o) => HH.makeInvite({ name: name.value, role }, o)));
    if (!r) return;
    sheet.close();
    rerender();
    linkSheet(r, name.value.trim());
  };
  const sheet = openSheet({
    title: first ? 'Invite someone' : 'Invite someone', cls: 'acct',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); btn.click(); }, novalidate: true },
      h('p.set-desc', 'You’ll get a link to send them. It works once, for 7 days. When they’ve accepted, you add them here.'),
      field('Who is it for?', name, 'Only you see this name.'), roles, err),
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, first ? 'Later' : 'Cancel'), btn],
  });
}
function linkSheet(r, who) {
  const box = h('input.input.mono', { id: 'hh-link', type: 'text', readonly: true, value: r.link, 'aria-label': 'Invite link' });
  const sheet = openSheet({
    title: 'Invite link', cls: 'acct',
    content: [h('p.set-desc', `Send this link to ${who || 'them'} (a message, or show it in person). Anyone with it can ask to join, so send it only to them. It expires ${dateOf(r.expiresAt)}.`), box],
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Done'),
      h('button.btn.primary', { type: 'button', id: 'hh-share', onclick: () => shareLink(r.link, who) }, icon('share', { size: 16 }), 'Share')],
  });
}
async function shareLink(link, who) {
  if (navigator.share) {
    try { await navigator.share({ title: 'Join my household', text: `${who ? who + ', join' : 'Join'} my household in Daily Tracker:`, url: link }); return; } catch (e) { if (e?.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(link); toast('Link copied', { force: true }); } catch { toast('Couldn’t copy: select the link and copy it.', { force: true }); }
}
async function cancelInvite(i, btn, rerender) {
  if (!(await confirmDialog('Cancel this invite?', `The link for ${i.name || 'this invite'} stops working.`, { ok: 'Cancel invite', danger: true }))) return;
  const r = await busy(btn, 'Cancelling…', null, () => HH.revokeInvite(i.id).then(() => true));
  if (r) rerender();
}

// ---------- the owner's confirm ----------
async function confirmFlow(inv, btn, rerender) {
  const r = await busy(btn, 'Adding…', null, () => withKey((o) => HH.confirmAcceptance(inv, o).then(() => true)));
  if (r) { toast(`${inv.username} was added`, { force: true }); rerender(); }
}
async function rejectFlow(inv, btn, rerender) {
  if (!(await confirmDialog(`Not ${inv.username}?`, 'They won’t be added and the invite link stops working. You can send a new one.', { ok: 'Don’t add', danger: true }))) return;
  const r = await busy(btn, 'Working…', null, () => HH.rejectAcceptance(inv).then(() => true));
  if (r) rerender();
}
/** The prompt an owner sees once when someone accepted their invite (from the sync cycle). */
export function promptAcceptance(inv) {
  if (document.querySelector('.hh-accept-sheet')) return;
  const err = h('p.form-error', { role: 'alert' });
  const add = h('button.btn.primary', { type: 'button', id: 'hh-accept-add' }, 'Add');
  add.onclick = async () => { const r = await busy(add, 'Adding…', err, () => withKey((o) => HH.confirmAcceptance(inv, o).then(() => true))); if (r) { sheet.close(); toast(`${inv.username} was added`, { force: true }); ctx.rerender?.(); } };
  const no = h('button.btn.ghost', { type: 'button', onclick: async () => { const r = await busy(no, 'Working…', err, () => HH.rejectAcceptance(inv).then(() => true)); if (r) sheet.close(); } }, 'Not them');
  const sheet = openSheet({
    title: 'Add to your household?', cls: 'acct hh-accept-sheet',
    content: [h('p.set-desc', `${inv.username || 'Someone'} accepted the invite${inv.name ? ` for ${inv.name}` : ''} as ${inv.role === 'owner' ? 'an owner' : 'a member'}. Add them?`),
      h('p.field-hint', 'Only if this is the person you sent the link to.'), err],
    footer: [no, add],
  });
}

// ---------- a person ----------
function personSheet(m, s, rerender) {
  const v = s.view, owner = v.role === 'owner', self = m.accountId === s.me;
  const profiles = owner ? HH.externalProfiles().filter((p) => p.aid === m.accountId) : [];
  const err = h('p.form-error', { role: 'alert' });
  const kids = [
    h('div.hh-person-head', personAvatar(m, 48), h('div.set-text', h('span.set-label', m.username), h('span.set-desc', `${roleWord(m.role)} · joined ${dateOf(m.joinedAt)}`))),
    !s.verified[m.accountId] ? h('p.hh-unverified.pad', icon('alert', { size: 14 }), 'Couldn’t verify this person’s key on this device. No keys are given to them from here until it matches what an owner added.') : null,
  ];
  if (owner && !self) {
    kids.push(h('div.hh-sub', h('span.set-label', 'Profiles you see'),
      profiles.length ? h('ul.hh-list', profiles.map((p) => h('li', h('button.hh-prof', { type: 'button', onclick: () => { sheet.close(); openExternalProfile(p); } }, h('span', p.name), icon('chevronRight', { size: 16 })))))
        : h('p.set-desc', 'None yet. Their synced profiles appear here after the next sync.')));
  }
  const actions = [];
  if (owner) {
    const roleBtn = h('button.btn.secondary.small', { type: 'button', 'data-act': 'role' }, m.role === 'owner' ? (self ? 'Make me a member' : 'Make member') : 'Make owner');
    roleBtn.onclick = async () => {
      const to = m.role === 'owner' ? 'member' : 'owner';
      const msg = to === 'owner' ? `${m.username} will see and edit everyone’s tasks, habits and checks and manage the household.` : self ? 'You’ll no longer see other people’s profiles or manage the household.' : `${m.username} will no longer see other people’s profiles. New keys are made for everyone else.`;
      if (!(await confirmDialog(to === 'owner' ? `Make ${m.username} an owner?` : self ? 'Become a member?' : `Make ${m.username} a member?`, msg, { ok: 'Change' }))) return;
      const r = await busy(roleBtn, 'Changing…', err, () => withKey((o) => HH.setRole(m.accountId, to, o).then(() => true)));
      if (r) { sheet.close(); rerender(); }
    };
    actions.push(roleBtn);
    if (!self) {
      const rm = h('button.btn.danger-ghost.small', { type: 'button', 'data-act': 'remove' }, 'Remove');
      rm.onclick = async () => {
        if (!(await confirmDialog(`Remove ${m.username}?`, `${m.username} leaves the household. Their own profiles stay in their account; they no longer see anyone else’s, and nobody here sees theirs. New keys are made.`, { ok: 'Remove', danger: true }))) return;
        const r = await busy(rm, 'Removing…', err, () => withKey((o) => HH.removePerson(m.accountId, o).then(() => true)));
        if (r) { sheet.close(); toast(`${m.username} was removed`, { force: true }); rerender(); }
      };
      actions.push(rm);
    }
  }
  kids.push(actions.length ? h('div.set-actions', ...actions) : null, err);
  const sheet = openSheet({ title: self ? 'You' : m.username, cls: 'acct hh-person-sheet', content: kids.filter(Boolean) });
}

// ---------- leave / delete ----------
async function leaveFlow(s, rerender) {
  const owner = s.view.role === 'owner';
  const owners = s.view.members.filter((m) => m.role === 'owner').length;
  if (owner && owners <= 1 && s.view.members.length > 1) { await choose('Make someone else an owner first', 'A household needs an owner. Make someone else an owner, or delete the household.', [{ value: null, label: 'OK', style: 'primary' }]); return; }
  if (!(await confirmDialog('Leave the household?', 'Your profiles stay in your account. Nobody in the household sees them any more, and you no longer see anyone else’s.', { ok: 'Leave', danger: true }))) return;
  try { await withKey((o) => HH.leaveHousehold(o)); toast('You left the household', { force: true }); } catch (e) { toast(e?.message || 'Couldn’t leave', { force: true, duration: 6000 }); }
  rerender();
}
async function deleteFlow(s, rerender) {
  if (!(await confirmDialog('Delete the household?', 'Everyone leaves it. Each person’s own profiles stay in their own account; nobody sees anyone else’s any more.', { ok: 'Continue', danger: true }))) return;
  if (!(await confirmDialog('Are you sure?', 'This can’t be undone. You can start a new household later.', { ok: 'Delete household', danger: true }))) return;
  const run = async (password = null) => HH.deleteHousehold({ password });
  try {
    try { await run(); } catch (e) {
      if (e?.code !== 'NEED_KEY') throw e;
      const pw = await askPassword('Enter your password to delete the household.');
      if (!pw) return;
      await run(pw);
    }
    toast('Household deleted', { force: true });
  } catch (e) { toast(e?.message || 'Couldn’t delete', { force: true, duration: 6000 }); }
  rerender();
}

// ---------- the invitee ----------
function joinCard(link, rerender) {
  const box = h('div.set-row.col.hh-join', h('p.set-desc', 'Checking the invite…'));
  HH.peekLink(link).then((info) => {
    const err = h('p.form-error', { role: 'alert' });
    const join = h('button.btn.primary', { type: 'button', id: 'hh-join' }, 'Join');
    join.onclick = async () => {
      if (!(await confirmDialog(`Join ${info.inviter.username}’s household?`, joinText(info), { ok: 'Join' }))) return;
      const r = await busy(join, 'Joining…', err, () => withKey((o) => HH.joinLink(link, o)));
      if (r) { toast(`Accepted. ${info.inviter.username} adds you on their device.`, { force: true, duration: 6000 }); rerender(); }
    };
    const no = h('button.btn.ghost', { type: 'button', id: 'hh-decline', onclick: async () => { await busy(no, 'Declining…', err, () => HH.declineLink(link).then(() => true)); rerender(); } }, 'Decline');
    box.replaceChildren(h('div.set-text', h('span.set-label', `${info.inviter.username} invited you`), h('span.set-desc', joinText(info))), h('div.set-actions', no, join), err);
  }).catch((e) => {
    box.replaceChildren(h('p.set-desc', e?.message || 'This invite link can’t be used.'), h('div.set-actions', h('button.btn.ghost.small', { type: 'button', onclick: () => { HH.forgetLink(); rerender(); } }, 'Dismiss')));
  });
  return box;
}
const joinText = (info) => info.role === 'owner'
  ? `As an owner you’ll see and edit everyone’s tasks, habits and checks, and they (and the other owners) will see yours.`
  : `As a member, the household’s owners will see and edit the tasks, habits and checks of your synced profiles. You won’t see theirs.`;

/** A household link opened in the app (#hh=…): the join sheet (signed in) or the ways in (signed out). */
export function openJoinSheet(link) {
  if (!link) return;
  if (S.hasAccount()) { ctx.go('settings/account/household'); return; }
  const err = h('p.form-error', { role: 'alert' });
  const body = h('div', h('p.set-desc', 'Checking the invite…'));
  const sheet = openSheet({ title: 'Household invite', cls: 'acct hh-join-sheet', content: [body, err] });
  HH.peekLink(link).then((info) => {
    body.replaceChildren(
      h('p.set-desc', `${info.inviter.username} invited you to their household. ${joinText(info)}`),
      h('p.set-desc', 'Create an account, or sign in if you have one. Then you join on Settings › Account › Household.'),
      h('div.set-actions',
        h('button.btn.primary', { type: 'button', id: 'hh-join-create', onclick: async () => { sheet.close(); ctx.go('settings/account/household'); (await import('../account.js')).openCreateForHousehold(await HH.signupHeader(link)); } }, 'Create account'),
        h('button.btn.secondary', { type: 'button', id: 'hh-join-signin', onclick: async () => { sheet.close(); ctx.go('settings/account/household'); (await import('../account.js')).openSignInSheet(); } }, 'Sign in')));
  }).catch((e) => { body.replaceChildren(h('p.set-desc', e?.message || 'This invite link can’t be used.')); HH.forgetLink(); });
}

// ---------- someone else's profile ----------
export async function openExternalProfile(p) {
  // Today first (the app closes someone else's profile on any other screen), then the profile.
  if (!/^#(today|habits|habit|completed)\b/.test(location.hash)) { try { history.pushState(null, '', '#today'); } catch { /* ignore */ } }
  try { await HH.openPerson(p.aid, p.pid); ctx.rerender?.(); toast(`Viewing ${p.person ? p.person + '’s ' : ''}${p.name}`, { force: true }); } catch (e) { toast(e?.message || 'Couldn’t open it', { force: true }); }
}
/** The strip under the header while someone else's profile is open. */
export function externalStrip() {
  if (!isExternal()) return null;
  const x = externalInfo();
  return h('div.hh-strip', { id: 'hh-strip', role: 'status' },
    icon('user', { size: 16 }), h('span.hh-strip-text', `Viewing ${x.person ? x.person + ' · ' : ''}${x.name}`),
    h('button.btn.ghost.small', { type: 'button', id: 'hh-strip-back', onclick: () => closeExternal() }, 'Back to yours'));
}
/** The profile menu's Household section: other people's profiles, by person (owners). */
export function profileMenuSection(close) {
  const list = HH.externalProfiles();
  if (!list.length) return null;
  const by = new Map();
  for (const p of list) { const k = p.person || 'Someone'; if (!by.has(k)) by.set(k, []); by.get(k).push(p); }
  const cur = externalInfo();
  return h('div.hh-menu', h('h3.hh-menu-title', 'Household'),
    ...[...by].map(([person, ps]) => h('div.hh-menu-person', h('span.hh-menu-name', person),
      h('ul.profile-list', { role: 'list' }, ps.map((p) => h('li', h(`button.profile-item.hh-ext${cur && cur.aid === p.aid && cur.pid === p.pid ? '.active' : ''}`, {
        type: 'button', 'data-aid': p.aid, 'data-pid': p.pid, 'aria-label': `Open ${person}’s ${p.name}`,
        onclick: () => { close(); openExternalProfile(p); },
      }, h('span.avatar', { 'aria-hidden': 'true', style: { width: '36px', height: '36px', fontSize: '15px', background: p.avatar?.color || colorOf(p.aid) } }, p.avatar?.emoji ? h('span.avatar-emoji', p.avatar.emoji) : h('span.avatar-initials', initialsOf(p.name))),
      h('span.profile-text', h('span.profile-name', p.name)))))))));
}

// ---------- app start ----------
let inited = false;
/** Called once by app.js: links, the owner's acceptance prompt. */
export function initHousehold() {
  if (inited) return;
  inited = true;
  HH.onAcceptance((inv) => { if (!document.querySelector('.sheet-root')) promptAcceptance(inv); else toast(`${inv.username} accepted your household invite: add them in Settings › Account › Household.`, { force: true, duration: 8000 }); });
}
/** "#hh=…" in the address (at start or on hashchange): kept for this tab, then the join flow. */
export function takeLinkFromUrl({ open = true } = {}) {
  const link = HH.captureLink();
  if (link && open) setTimeout(() => openJoinSheet(link), 300);
  return link;
}
