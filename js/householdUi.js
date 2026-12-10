// Households UI (backlog #149, stage 2b): Settings › Household (one list page + a person page), the invite-link dialog,
// the profile menu's Household section, the header strip for another person's profile and the sign-out confirm.
// The data and crypto layer is js/household.js (API in its top comment); nothing here touches keys. All text goes through
// h() (never innerHTML). Wording follows SYNC.md › Households › "Profiles of other people on an owner's device" and
// "Invites, joining, roles, leaving".
import { openNotifications } from './notifyLog.js';
import { h, openSheet, toast, confirmDialog, choose, segmented, tabs, makeSortable } from './ui.js';
import { icon } from './icons.js';
import { ctx } from './ctx.js';
import * as S from './sync.js';
import * as HH from './household.js';
import * as W from './watch.js';
import * as F from './family.js';
import { openWatchKindsSheet } from './familyDetails.js';
import { avatarEl } from './profiles.js';
import { zoomable } from './assignUi.js';
import { askPassword, busy as busyBtn, field } from './acctUi.js';
import { copyText } from './invites.js';
import { getActiveProfile, PROFILE_COLORS } from './store.js';
import { isRecurring } from './logic.js';
import { historyPage, resetHistory } from './householdHistory.js';
import { sortPeople, saveOrder } from './householdOrder.js';
import { itemsPage, resetItems } from './householdItems.js';

// ---------- small helpers ----------
const errText = (e) => (e instanceof HH.HouseholdError ? e.message : e?.status !== undefined ? S.plainError(e) : String(e?.message || e || 'Something went wrong'));
const roleName = (r) => (r === 'owner' ? 'Owner' : 'Member');
const article = (r) => (r === 'owner' ? 'an owner' : 'a member');
const hashOf = (t) => [...String(t)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
const shown = HH.shownName;
const full = HH.withHandle;
/**
 * The photo / avatar of a household person (#169): their person card's (the household model, which the own account has too),
 * else the first profile of theirs this device holds (owners), else, for you, the active profile's.
 */
function avatarOf(p) {
  const card = F.model()?.people.get(p.accountId)?.avatar;
  if (card) return card;
  const pr = (p.profiles || []).find((x) => x.avatar);
  if (pr) return pr.avatar;
  return p.me ? getActiveProfile()?.avatar || null : null;
}
const personAvatar = (p, size = 40) => { const av = avatarOf(p); return zoomable(avatarEl({ name: p.username, avatar: av || { type: 'emoji', emoji: '', color: PROFILE_COLORS[hashOf(p.username) % PROFILE_COLORS.length] } }, size), av, shown(p)); }; // #163: a photo opens larger
const CANCELLED = Symbol('cancelled');

/** The page's one error line (shown under the list; cleared by the next successful action). */
let pageError = '';
let lastRefresh = 0;
const setError = (e) => { pageError = e ? (typeof e === 'string' ? e : errText(e)) : ''; };

/**
 * Run fn(unlockWith); when the data key isn't on this device right now (NEED_UNLOCK) ask for the password once and retry.
 * Resolves CANCELLED when the person closes the password sheet.
 */
async function withUnlock(fn) {
  try { return await fn({}); } catch (e) {
    if (e?.code !== 'NEED_UNLOCK') throw e;
    const password = await askPassword('Enter your password to continue. It unlocks your household keys on this device.');
    if (!password) return CANCELLED;
    return await fn({ password });
  }
}
/** Do an action, show its error in the page's error line, redraw. Resolves the result, or undefined on a failure. */
async function act(fn) {
  setError('');
  try {
    const r = await withUnlock(fn);
    if (r === CANCELLED) return undefined;
    ctx.rerender?.();
    return r === undefined ? true : r;
  } catch (e) { setError(e); ctx.rerender?.(); return undefined; }
}
const two = async (t1, m1, ok1, t2, m2, ok2) => (await confirmDialog(t1, m1, { ok: ok1, danger: true })) && (await confirmDialog(t2, m2, { ok: ok2, danger: true }));

/** A one-field sheet (a name). Resolves the trimmed text, or null when closed. */
function askName({ title, label, hint, value = '', ok, max = 40 }) {
  return new Promise((resolve) => {
    const input = h('input.input', { type: 'text', maxlength: max, value, autocomplete: 'off', 'aria-label': label, autofocus: true });
    let out = null;
    const go = h('button.btn.primary', { type: 'button', onclick: () => { out = input.value.trim(); sheet.close(); } }, ok);
    const sheet = openSheet({
      title, cls: 'acct',
      content: h('form.form', { onsubmit: (e) => { e.preventDefault(); go.click(); }, novalidate: true }, field(label, input, hint), h('button', { type: 'submit', hidden: true })),
      footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel'), go],
      onClose: () => resolve(out),
    });
  });
}

// ---------- Settings home row ----------
/** The row under the account card: shown when signed in and the server has households. null otherwise. */
export function householdCat(onClick) {
  if (!S.hasAccount()) return null;
  const st = HH.status();
  if (!st.available && !st.household && !st.joining && !st.gone) return null;
  const sub = st.household ? `${st.household.name || 'Your household'} · ${roleName(st.household.role).toLowerCase()}` : st.joining ? `Waiting for ${st.joining.inviterName || st.joining.inviter} to confirm` : 'Share with family or friends';
  return h('button.set-cat', { type: 'button', id: 'set-household-row', 'data-cat': 'household', onclick: onClick },
    h('span.set-cat-ic', icon('user', { size: 18 })), h('span.set-text', h('span.set-label', 'Household'), h('span.set-desc', sub)), icon('chevronRight', { size: 18 }));
}

// ---------- Settings › Household ----------
const section = (title, ...rows) => h('section.set-group', title ? h('h2.set-title', title) : null, h('div.card.set-card', rows.filter(Boolean)));
const errLine = () => h('p.form-error.hh-error', { role: 'alert', id: 'hh-error' }, pageError);

/** `arg` = null (the list) or an account id (a person's page). Returns the page's nodes. */
export function householdPage(arg = null) {
  if (!S.hasAccount()) return [section('Household', h('p.set-desc.pad', 'Sign in to an account (Settings › Account) to start or join a household.'))];
  // One refresh when the page opens (syncs, then the page redraws through onChange).
  if (Date.now() - lastRefresh > 20000) { lastRefresh = Date.now(); HH.refresh().then(() => { if (/^#settings\/household/.test(location.hash)) ctx.rerender?.(); }).catch(() => {}); }
  const st = HH.status();
  // #171.5: tabs People | History | Habits & Tasks (`#settings/household[/history | /items]`; neither word is an account id, those are 22 characters).
  if (arg === 'history') return st.household ? [hhTabBar('history'), ...historyPage()] : [section('History', h('p.set-desc.pad', 'Join or start a household to see its history.'))];
  if (arg === 'items') return st.household ? [hhTabBar('items'), ...itemsPage()] : [section('Habits & Tasks', h('p.set-desc.pad', 'Join or start a household to see its habits and tasks.'))];
  if (arg) return personPage(st, arg);
  const out = [];
  if (st.gone) {
    out.push(section(null, h('div.set-row.col', h('span.set-label', 'You’re no longer in the household'),
      h('span.set-desc', 'Your own data is untouched. Copies of other people’s data were removed from this device.'),
      h('div.set-actions', h('button.btn.secondary.small', { type: 'button', id: 'hh-gone-ok', onclick: () => { HH.ackGone(); ctx.rerender?.(); } }, 'OK')))));
  }
  for (const n of st.notices) {
    out.push(section(null, h('div.set-row.col', h('span.set-desc', n.text),
      h('div.set-actions', h('button.btn.ghost.small', { type: 'button', onclick: () => { HH.ackNotice(n.id); ctx.rerender?.(); } }, 'Dismiss')))));
  }
  if (!st.household) { out.push(...noHousehold(st)); return out; }
  out.push(...inHousehold(st));
  return out;
}

const hhTabBar = (cur) => h('div.hh-page-tabs', tabs([{ value: 'people', label: 'People' }, { value: 'history', label: 'History' }, { value: 'items', label: 'Habits & Tasks' }], cur,
  (v) => { if (v === 'history') resetHistory(); if (v === 'items') resetItems(); ctx.go(v === 'people' ? 'settings/household' : 'settings/household/' + v); }, { label: 'Household', idPrefix: 'hh-page-tab' }));

function noHousehold(st) {
  if (st.joining) {
    return [section('Household',
      h('div.set-row.col', h('span.set-label', `Waiting for ${st.joining.inviterName || st.joining.inviter} to confirm`),
        h('span.set-desc', `You accepted the invite as ${article(st.joining.role)}. ${st.joining.inviterName || st.joining.inviter} (or another owner) adds you from their Settings › Household. This page updates when they do.`)),
      errLine())];
  }
  const start = async () => {
    const name = await askName({ title: 'Start a household', label: 'Household name', hint: 'For example “Our family”. Only the people you invite see it.', ok: 'Start household', max: 60 });
    if (name === null) return;
    const r = await act((unlockWith) => HH.createHousehold({ name, unlockWith }));
    if (r) toast('Household started. Invite someone from this page.', { force: true });
  };
  return [section('Household',
    h('div.set-row.col',
      h('div.set-text', h('span.set-label', 'Share your data with people you trust'),
        h('span.set-desc', 'A household is a group of accounts. Owners can see and edit everyone’s tasks and habits, members only see who the owners are. Everything stays end-to-end encrypted. Everyone signs in on their own phone.')),
      h('div.set-actions', h('button.btn.primary', { type: 'button', id: 'hh-start', onclick: start }, icon('plus', { size: 18 }), 'Start a household'))),
    errLine(), st.error ? h('p.set-desc.pad', st.error) : null)];
}

function inHousehold(st) {
  const hh = st.household;
  const owner = hh.role === 'owner';
  const out = [];
  // People, in this person's own order (#171.3): the drag handles save it as an account-private record.
  const ordered = sortPeople(st.people);
  const canDrag = ordered.length > 1;
  const rows = ordered.map((p) => {
    const body = [personAvatar(p), h('span.set-text',
      h('span.set-label', shown(p), p.me ? h('span.hh-you', ' · you') : null),
      (p.displayName || p.inviteName) ? h('span.set-desc.hh-handle', `@${p.username}`) : null,
      h('span.set-desc', roleName(p.role), !p.verified ? h('span.hh-warn', ' · Couldn’t verify') : null)),
    ];
    const main = owner && !p.me
      ? h('button.set-row.acct-nav.hh-person', { type: 'button', 'data-aid': p.accountId, onclick: () => ctx.go('settings/household/' + encodeURIComponent(p.accountId)) }, ...body, icon('chevronRight', { size: 18 }))
      : h('div.set-row.hh-person', { 'data-aid': p.accountId }, ...body);
    return h('div.hh-person-line', { dataset: { id: p.accountId } }, main,
      canDrag ? h('button.drag-handle', { type: 'button', 'data-fk': 'hh-dh-' + p.accountId, 'aria-label': `Reorder ${shown(p)} (use arrow keys)` }, icon('grip', { size: 18 })) : null);
  });
  const peopleCard = h('div.card.set-card.hh-people', rows);
  if (canDrag) makeSortable(peopleCard, { onReorder: (ids) => { saveOrder(ids); ctx.rerender?.(); } });
  out.push(hhTabBar('people'));
  out.push(section(null, h('div.set-row.hh-head', h('span.set-text', h('span.set-label.hh-name', hh.name || 'Your household'), h('span.set-desc', `You are ${article(hh.role)}`)))));
  out.push(h('section.set-group', h('h2.set-title', 'People'), peopleCard, canDrag ? h('p.set-desc.pad.hh-order-note', 'Drag to put people in the order you like. It’s your own order, on your devices.') : null));
  if (st.unverified.length) out.push(section(null, h('p.set-desc.pad', `Couldn’t verify ${st.unverified.map((u) => full(st.people.find((p) => p.username === u) || { username: u })).join(', ')}. Nothing is shared with ${st.unverified.length === 1 ? 'them' : 'them'} until an owner invites them again.`)));
  if (!owner) {
    const names = st.canSeeMineNames;
    out.push(section('Who can see your data', h('p.set-desc.pad', { id: 'hh-canSee' }, names.length ? `These people can see your synced data: ${names.join(', ')}` : 'No one else can see your synced data right now.')));
  }
  const watchBox = watchSection(owner);
  if (watchBox) out.push(watchBox);
  if (owner) {
    // Waiting to join
    if (st.waiting.length) {
      out.push(section('Waiting to join', ...st.waiting.map((w) => h('div.set-row.col.hh-waiting', { 'data-id': w.id },
        h('span.set-label', `${full(w)} accepted the invite${w.name ? ` for ${w.name}` : ''} as ${w.role}. Add?`),
        !w.canConfirm ? h('span.set-desc', 'Only the owner who made this invite can add them.') : null,
        !w.verified ? h('span.set-desc.hh-warn', 'Couldn’t verify this person.') : null,
        h('div.set-actions',
          w.canConfirm ? h('button.btn.primary.small', { type: 'button', class: 'hh-add', onclick: async (e) => { const r = await act((unlockWith) => HH.confirmJoin(w.id, { unlockWith })); if (r) toast(`${full(w)} was added`, { force: true }); } }, 'Add') : null,
          h('button.btn.ghost.small', { type: 'button', class: 'hh-notthem', onclick: async () => { const r = await act(() => HH.rejectJoin(w.id)); if (r) toast('Not added', { force: true }); } }, 'Not them'))))));
    }
    // Open invites
    if (st.invites.length) {
      out.push(section('Open invites', ...st.invites.map((i) => h('div.set-row.hh-invite', { 'data-id': i.id },
        h('span.set-text', h('span.set-label', i.name || 'Invite'), h('span.set-desc', `${roleName(i.role)} · ${expiryText(i.expiresAt)}`)),
        h('button.btn.ghost.small', { type: 'button', class: 'hh-revoke', 'aria-label': `Revoke invite${i.name ? ' for ' + i.name : ''}`, onclick: async () => {
          if (!(await confirmDialog('Revoke this invite?', 'The link stops working. Anyone who hasn’t used it yet can’t join with it.', { ok: 'Revoke', danger: true }))) return;
          await act(() => HH.revokeInvite(i.id));
        } }, 'Revoke')))));
    }
    out.push(h('div.set-actions.hh-actions', h('button.btn.primary', { type: 'button', id: 'hh-invite', onclick: openInviteSheet }, icon('plus', { size: 18 }), 'Invite someone')));
  }
  out.push(errLine());
  if (st.error) out.push(h('p.set-desc.pad', st.error));
  if (st.needsUnlock) out.push(h('p.set-desc.pad', 'A household key update is waiting. It finishes the next time you unlock Daily Tracker on this device.'));
  // Leave / Delete
  const ownerCount = st.people.filter((p) => p.role === 'owner').length;
  // Members can't leave (#165): only an owner removes them.
  out.push(owner ? h('div.set-actions.pad.hh-bottom',
    h('button.btn.secondary.small', { type: 'button', id: 'hh-leave', onclick: () => leaveFlow(st, ownerCount) }, icon('logOut', { size: 16 }), 'Leave household'),
    h('button.btn.danger-ghost.small', { type: 'button', id: 'hh-delete', onclick: () => deleteFlow(st) }, 'Delete household'))
    : h('p.set-desc.pad.hh-member-note', { id: 'hh-member-note' }, 'To leave the household, ask an owner to remove you.'));
  return out;
}

// ---------- who watches you, and nudges (stage 4b) ----------
let watchCache = null; // { at, data }
/** "Who watches": the people who watch your items (members see who watches them), and the switch for nudges. Null without the 1.11.0 server. */
function watchSection(isOwner) {
  if (!W.available()) return null;
  const lines = h('div.hh-watchers', { id: 'hh-watchers' });
  const sw = h('span.hh-nudge-switch');
  const draw = (data) => {
    lines.replaceChildren(...(data.watchers.length
      ? data.watchers.map((w) => h('div.set-row.hh-watcher', { 'data-aid': w.accountId }, h('span.set-text', h('span.set-label', W.watcherLine(w)))))
      : [h('p.set-desc.pad', { id: 'hh-nobody' }, 'No one is watching your items right now.')]));
    sw.replaceChildren(h('button.switch', { type: 'button', role: 'switch', id: 'hh-nudge-switch', 'aria-checked': String(!data.muteNudges), 'aria-label': 'Let owners nudge me',
      onclick: async () => {
        const next = !(watchCache?.data.muteNudges);
        try { const m = await W.setMuteNudges(next); watchCache = { at: Date.now(), data: { ...(watchCache?.data || { watchers: [] }), muteNudges: m } }; draw(watchCache.data); } catch (e) { toast(errText(e), { force: true }); }
      } }, h('span.knob')));
  };
  if (watchCache) draw(watchCache.data); else lines.append(h('p.set-desc.pad', 'Checking who watches…'));
  if (!watchCache || Date.now() - watchCache.at > 15000) {
    W.whoWatches().then((data) => { watchCache = { at: Date.now(), data }; if (lines.isConnected) draw(data); }).catch(() => { if (!watchCache && lines.isConnected) lines.replaceChildren(h('p.set-desc.pad', 'Couldn’t check right now.')); });
  }
  // Members can't opt out of nudges (#166); owners keep the switch (another owner can nudge them).
  return section('Who watches', lines,
    isOwner ? h('div.set-row', h('span.set-text', h('span.set-label', 'Let owners nudge me'), h('span.set-desc', 'Another owner can send you a gentle reminder. Turn this off to stop them.')), sw) : null);
}

function expiryText(ms) {
  const d = Math.ceil((ms - Date.now()) / 86400000);
  return d <= 0 ? 'expires today' : d === 1 ? 'expires tomorrow' : `expires in ${d} days`;
}

async function leaveFlow(st, ownerCount) {
  const ok = await two('Leave the household?', 'You will no longer see the household, and its owners will no longer see your data. Your own data stays yours.', 'Continue',
    `Leave ${st.household.name || 'the household'}?`, 'You can only come back with a new invite.', 'Leave');
  if (!ok) return;
  const r = await act((unlockWith) => HH.leave({ unlockWith }));
  if (r) { toast('You left the household', { force: true }); ctx.go('settings'); }
}
async function deleteFlow(st) {
  const names = st.people.filter((p) => !p.me).map(full);
  const who = names.length ? `${names.join(', ')} ${names.length === 1 ? 'is' : 'are'} removed from it.` : 'Nobody else is in it.';
  const ok = await two(`Delete ${st.household.name || 'the household'}?`, `${who} Everyone’s own data stays theirs. Shared household items are deleted for good.`, 'Continue',
    'Are you absolutely sure?', 'This can’t be undone.', 'Delete household');
  if (!ok) return;
  const password = await askPassword('Enter your password to delete the household.');
  if (!password) return;
  const r = await act(() => HH.deleteHousehold({ password }));
  if (r) { toast('Household deleted', { force: true }); ctx.go('settings'); }
}

// ---------- the person page ----------
/** Follow habits / Follow tasks (#169): per person, each on / off with Done / Past due / Both. Owners, for other people, with the 1.11.0 server. */
function followSection(aid, name) {
  if (!W.available()) return null;
  const by = W.personBy(W.personWatch(aid));
  const set = async (what, kinds, on) => {
    try { await W.setPersonFollow(aid, name, what, kinds); toast(kinds ? `Following ${name}’s ${what === 'habit' ? 'habits' : 'tasks'}.${W.onNote()}` : `No longer following ${name}’s ${what === 'habit' ? 'habits' : 'tasks'}.`, { force: true }); } catch (e) { toast(e?.message || 'That didn’t work. Try again.', { force: true }); }
    void on; ctx.rerender?.();
  };
  const row = (what, label) => {
    const kinds = by[what];
    const on = !!kinds;
    const title = what === 'habit' ? `Follow ${name}’s habits` : `Follow ${name}’s tasks`;
    const sw = h('button.switch', { type: 'button', role: 'switch', id: `hh-follow-${what}`, 'aria-checked': String(on), 'aria-label': label,
      onclick: () => { if (on) set(what, null); else openWatchKindsSheet({ title, okLabel: 'Follow', intro: `What should following tell you? You can change it here later.`, onPick: (k) => set(what, k) }); } }, h('span.knob'));
    return h('div.set-row.hh-follow-row', { 'data-what': what }, h('span.set-text', h('span.set-label', label), h('span.set-desc', { class: 'hh-follow-kinds' }, on ? W.kindsLabel(kinds) : 'Off')),
      on ? h('button.link-btn.hh-follow-change', { type: 'button', 'aria-label': `Change what following ${name}’s ${what}s tells you`, onclick: () => openWatchKindsSheet({ title, current: kinds, okLabel: 'Save', intro: 'What should following tell you?', onPick: (k) => set(what, k) }) }, 'Change…') : null, sw);
  };
  return section('Follow', row('habit', 'Follow habits'), row('task', 'Follow tasks'));
}
function personPage(st, aid) {
  const p = st.people.find((x) => x.accountId === aid);
  const back = () => ctx.go('settings/household');
  if (!st.household || !p) return [section('Person', h('p.set-desc.pad', 'This person isn’t in the household (any more).'), h('div.set-actions', h('button.btn.secondary.small', { type: 'button', onclick: back }, 'Back to Household')))];
  const owner = st.household.role === 'owner';
  const name = shown(p);
  const out = [section(null, h('div.set-row.hh-person-head', personAvatar(p, 56), h('span.set-text', h('span.set-label.hh-name', name, p.me ? ' · you' : ''), (p.displayName || p.inviteName) ? h('span.set-desc.hh-handle', `@${p.username}`) : null, h('span.set-desc', roleName(p.role)),
    !p.verified ? h('span.set-desc.hh-warn', 'Couldn’t verify this person') : null,
    null)))];
  if (owner && !p.me) {
    const fol = followSection(aid, name);
    if (fol) out.push(fol);
    // #170: this person's notification history (owners; same list and 7-day rule as their own).
    out.push(section('Notifications', h('div.set-row', h('span.set-text', h('span.set-label', 'Notifications'), h('span.set-desc', `What ${name} got on their devices, last 7 days`)),
      h('button.btn.secondary.small', { type: 'button', id: 'hh-person-notifs', onclick: () => openNotifications({ aid, name }) }, 'View'))));
    const toOwner = p.role !== 'owner';
    const change = async () => {
      const ok = await confirmDialog(toOwner ? `Make ${name} an owner?` : `Make ${name} a member?`,
        toOwner ? `Owners can see the synced data of everyone in the household (including journal, sleep and workouts), and can edit tasks and habits. ${name} will see yours too.` : `${name} will no longer see other people’s data, and the copies on ${name}’s devices are removed.`,
        { ok: toOwner ? 'Make owner' : 'Make member' });
      if (!ok) return;
      const r = await act((unlockWith) => HH.setRole(aid, toOwner ? 'owner' : 'member', { unlockWith }));
      if (r) toast(`${name} is now ${article(toOwner ? 'owner' : 'member')}`, { force: true });
    };
    const remove = async () => {
      const ok = await two(`Remove ${name}?`, `${name} will no longer see the household; ${name}’s own data stays theirs.`, 'Continue',
        `Remove ${name} from the household?`, `${name}’s copies of the household are removed from their devices. You can invite them again later.`, 'Remove');
      if (!ok) return;
      const r = await act((unlockWith) => HH.removeMember(aid, { unlockWith }));
      if (r) { toast(`${name} was removed`, { force: true }); ctx.go('settings/household'); }
    };
    out.push(h('div.set-actions.pad.hh-person-actions',
      h('button.btn.secondary', { type: 'button', id: 'hh-role', onclick: change }, toOwner ? 'Make owner' : 'Make member'),
      h('button.btn.danger-ghost', { type: 'button', id: 'hh-remove', onclick: remove }, 'Remove from household')));
  }
  out.push(errLine());
  return out;
}

// ---------- Invite sheet ----------
function openInviteSheet() {
  let role = 'member';
  const name = h('input.input', { type: 'text', maxlength: 40, autocomplete: 'off', 'aria-label': 'Their name', autofocus: true, placeholder: 'For example Sam' });
  const err = h('p.form-error', { role: 'alert' });
  const body = h('div');
  const go = h('button.btn.primary', { type: 'button', id: 'hh-invite-make' }, 'Make invite link');
  const cancel = h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel');
  const note = h('p.field-hint.hh-role-note');
  const setNote = () => { note.textContent = role === 'owner' ? 'Owners can see the synced data of everyone in the household (including journal, sleep and workouts) and edit their tasks and habits.' : 'Members only see who the owners are. Owners can see their data.'; };
  setNote();
  const form = h('form.form', { onsubmit: (e) => { e.preventDefault(); go.click(); }, novalidate: true },
    field('Their name', name, 'Only you and the other owners see it.'),
    h('div.field', { role: 'group', 'aria-label': 'Role' }, h('span.field-label', 'Role'),
      segmented([{ value: 'member', label: 'Member' }, { value: 'owner', label: 'Owner' }], role, (v) => { role = v; setNote(); }, { label: 'Role', small: true }), note),
    err, h('button', { type: 'submit', hidden: true }));
  body.append(form);
  go.onclick = async () => {
    const r = await busyBtn(go, 'Making…', err, () => withUnlock((unlockWith) => HH.makeInvite({ name: name.value, role, unlockWith })));
    if (!r || r === CANCELLED) return;
    ctx.rerender?.();
    showLink(r);
  };
  const showLink = (r) => {
    const who = name.value.trim();
    const link = h('input.input.mono.hh-link', { type: 'text', readonly: true, value: r.link, 'aria-label': 'Invite link', id: 'hh-link', onfocus: (e) => e.target.select() });
    const canShare = typeof navigator.share === 'function';
    body.replaceChildren(
      h('p.set-desc', `Send this link to ${who || 'them'}. It works once, for 7 days, and only the person you send it to can use it. They add the app to their Home Screen, open it, tap “I have an invite” and paste the link. You confirm before they’re added.`),
      link,
      h('div.set-actions',
        canShare ? h('button.btn.primary', { type: 'button', id: 'hh-share', onclick: () => { navigator.share({ title: 'Join my household on Daily Tracker', text: 'Join my household on Daily Tracker. Add the app to your Home Screen first (Share › Add to Home Screen), open it, tap “I have an invite” and paste this link:', url: r.link }).catch(() => {}); } }, icon('share', { size: 16 }), 'Share') : null,
        h('button.btn.secondary', { type: 'button', id: 'hh-copy', onclick: () => copyText(r.link, 'Link copied') }, icon('copy', { size: 16 }), 'Copy link')));
    go.hidden = true; cancel.textContent = 'Done'; cancel.className = 'btn primary';
  };
  const sheet = openSheet({ title: 'Invite someone', cls: 'acct', content: body, footer: [cancel, go] });
}

// ---------- the invite link (#hh=…) ----------
/**
 * A household invite link was opened. Signed in: peek, ask "Join <inviter>'s household…?" → Join / Decline → "Waiting for
 * <inviter> to confirm". Signed out: the same question, then the setup wizard makes the account and joins.
 * `inv` = HH.parseInviteLink() result.
 */
export async function openJoinLink(inv) {
  if (!inv) return;
  let p;
  try { p = await HH.peekInvite(inv); } catch (e) {
    await choose('This invite link can’t be used', e?.code === 'INVITE_UNVERIFIED' ? 'This invite link can’t be verified. Ask for a new one.' : errText(e), [{ value: null, label: 'OK', style: 'primary' }]);
    return;
  }
  const who = full(p.inviter);
  const signedIn = S.hasAccount();
  const pick = await choose(`${who} invited you`, `Join ${who}’s household as ${article(p.role)}? Owners can see all your synced data (including journal, sleep and workouts).${signedIn ? '' : ' You’ll create an account first.'}`, [
    { value: 'join', label: signedIn ? 'Join' : 'Create account and join', style: 'primary' },
    { value: 'decline', label: 'Decline', style: 'ghost' },
  ]);
  if (pick === 'decline') {
    if (signedIn) { try { await HH.declineInvite(inv); } catch { /* the invite just stays open */ } }
    toast('Invite declined', { force: true });
    return;
  }
  if (pick !== 'join') return;
  if (!signedIn) { ctx.startInviteFlow?.({ householdInvite: inv, start: 'account', inviter: who }); return; }
  const r = await acceptNow(inv);
  if (r.ok) { toast(r.text, { force: true, duration: 6000 }); ctx.go('settings/household'); }
  else await choose('Couldn’t join', r.text, [{ value: null, label: 'OK', style: 'primary' }]);
}
/** Accept the invite (asks for the password when the data key isn't on hand). → { ok, text }. */
export async function acceptNow(inv) {
  try {
    const r = await withUnlock((unlockWith) => HH.acceptInvite(inv, { unlockWith }));
    if (r === CANCELLED) return { ok: false, text: 'Joining was cancelled. Open the invite link again to join.' };
    return { ok: true, text: `Waiting for ${r.inviterName || r.inviter} to confirm` };
  } catch (e) { return { ok: false, text: errText(e) }; }
}

// ---------- "You're no longer in the household", once ----------
let goneOpen = false;
export async function maybeShowGone() {
  if (goneOpen || !HH.status().gone) return;
  goneOpen = true;
  await choose('You’re no longer in the household', 'Your own data is untouched. Copies of other people’s data were removed from this device.', [{ value: true, label: 'OK', style: 'primary' }]);
  HH.ackGone();
  goneOpen = false;
  ctx.rerender?.();
}

// ---------- profile menu: the Household section ----------
/**
 * #172.10: when the owner has other people to open, the account row at the top of the avatar menu is the tappable one for your own
 * view (and carries the check while your own view is shown). null = nobody else, the row stays plain. `closeMenu()` closes the sheet.
 */
export function ownRowAction(closeMenu) {
  if (!S.hasAccount()) return null;
  const st = HH.status();
  if (!st.household || st.household.role !== 'owner') return null;
  if (!st.people.some((p) => !p.me && p.profiles[0])) return null;
  const open = HH.getOpenProfile();
  const me = st.people.find((p) => p.me);
  return { current: !open, aid: me?.accountId || '', onclick: () => { closeMenu(); if (open) HH.closeProfile(); } };
}

/** `closeMenu()` closes the profile sheet. Returns [] when there is nothing to show. */
export function profileMenuSection(closeMenu) {
  if (!S.hasAccount()) return [];
  const st = HH.status();
  if (!st.household || st.household.role !== 'owner') return [];
  const open = HH.getOpenProfile();
  const items = [];
  for (const p of sortPeople(st.people)) {
    if (p.me) continue; // your own account is the row above this heading (ownRowAction)
    const pr = p.profiles[0]; // an account has one profile: the person's day
    if (!pr) continue;
    const active = open && open.aid === p.accountId;
    items.push(h('li', h(`button.profile-item.hh-prof${active ? '.active' : ''}`, {
      type: 'button', 'data-aid': p.accountId, 'data-pid': pr.pid, 'aria-current': active ? 'true' : null,
      'aria-label': `${active ? 'Open: ' : 'Open '}${shown(p)}’s day`,
      onclick: async () => {
        closeMenu();
        if (active) return;
        const ok = await HH.openProfile(p.accountId, pr.pid);
        if (!ok) toast(`Couldn’t open ${shown(p)}’s day yet. Sync once and try again.`, { force: true });
      },
    }, avatarEl({ name: shown(p), avatar: pr.avatar }, 44),
    h('span.profile-text', h('span.profile-name', shown(p)), h('span.device-only-label.hh-role-label', roleName(p.role))),
    active ? icon('check', { size: 20, cls: 'profile-check' }) : null)));
  }
  if (items.length < 1) return [];
  return [h('h3.menu-heading', 'Household'), h('ul.profile-list.hh-profile-list', { role: 'list' }, items)];
}

/** The person whose day is open (owners): { aid, name } or null. The account menu's Completed / Notifications / Settings then lead to theirs. */
export function openPerson() {
  const open = HH.getOpenProfile();
  return open ? { aid: open.aid, name: open.person || 'Someone' } : null;
}

// ---------- Settings › Reminders: Household Member Notifications + Household Tasks & Habits (2.4.0, option C) ----------
// Each person / item is a row with a one-line summary; a tap opens Off | Done | Late | Both right under it (open rows are kept in
// ctx.ui.remOpen). People: owners only (their personal habits and tasks; household items are the second list). Turning a category
// down asks whether the habits / tasks of that person followed one by one should drop the same notifications too.
const KIND_OPTS = [{ value: 'off', label: 'Off' }, { value: 'done', label: 'Done' }, { value: 'pastdue', label: 'Late' }, { value: 'both', label: 'Both' }];
const toChoice = (k) => (!k ? 'off' : W.normKinds(k).length === 2 ? 'both' : W.normKinds(k)[0]);
const fromChoice = (c) => (c === 'off' ? null : c === 'both' ? ['done', 'pastdue'] : [c]);
const kindWords = (k) => (!k ? 'off' : W.normKinds(k).length === 2 ? 'done and late' : W.normKinds(k)[0] === 'done' ? 'done' : 'late');
const openSet = () => (ctx.ui.remOpen = ctx.ui.remOpen || new Set());
const rerender = () => ctx.rerender?.();

function expandRow({ key, head, sub, body, attrs = {} }) {
  const open = openSet().has(key);
  return h(`div.rem-x${open ? '.open' : ''}`, { dataset: { remx: key }, ...attrs },
    h('button.rem-x-head', { type: 'button', 'aria-expanded': String(open), onclick: () => { const o = openSet(); if (o.has(key)) o.delete(key); else o.add(key); rerender(); } },
      head, h('span.set-text', ...sub), icon(open ? 'chevronDown' : 'chevronRight', { size: 18 })),
    open ? h('div.rem-x-body', body()) : null);
}

/** Household Member Notifications (owners): one expandable row per other person. null when there is nobody to follow. */
export function memberNotifGroup() {
  if (!S.hasAccount() || !W.available()) return null;
  const st = HH.status();
  if (!st.household || st.household.role !== 'owner') return null;
  const people = sortPeople(st.people).filter((p) => !p.me);
  if (!people.length) return null;
  const rows = people.map((p) => {
    const name = shown(p), aid = p.accountId;
    const by = W.personBy(W.personWatch(aid));
    const single = W.watchList().filter((w) => w.scope === 'item' && w.src?.t === 'p' && w.src.aid === aid);
    const summary = !by.habit && !by.task ? 'Off' : [by.habit ? `Habits: ${kindWords(by.habit)}` : null, by.task ? `Tasks: ${kindWords(by.task)}` : null].filter(Boolean).join(' · ');
    return expandRow({
      key: 'p:' + aid, attrs: { 'data-aid': aid },
      head: avatarEl({ name: p.username, avatar: avatarOf(p) || { type: 'emoji', emoji: '', color: PROFILE_COLORS[hashOf(p.username) % PROFILE_COLORS.length] } }, 34),
      sub: [h('span.set-label', name), h('span.set-desc.rem-sum', summary + (single.length ? ` · ${single.length} followed one by one` : ''))],
      body: () => [
        h('span.rem-seg-label', 'Habits'), segmented(KIND_OPTS, toChoice(by.habit), (c) => setMember(aid, name, 'habit', by.habit, fromChoice(c)), { label: `${name}’s habits` }),
        h('span.rem-seg-label', 'Tasks'), segmented(KIND_OPTS, toChoice(by.task), (c) => setMember(aid, name, 'task', by.task, fromChoice(c)), { label: `${name}’s tasks` }),
        single.length ? h('div.rem-singles', h('span.rem-seg-label', 'Followed one by one'), ...single.map((w) => h('div.rem-single', h('span', `${w.title || 'Untitled'} · ${w.src.kind === 'habit' ? 'habit' : 'task'} · ${kindWords(w.kinds)}`),
          h('button.link-btn', { type: 'button', onclick: () => { W.unwatchItem(w.ref); toast(`No longer following ${w.title || 'it'}.`, { force: true }); rerender(); } }, 'Stop')))) : null,
      ],
    });
  });
  return h('section.set-group', { id: 'set-hh-members' }, h('h2.set-title', 'Household Member Notifications'), h('div.card.set-card', rows));
}

/** Set Follow habits / tasks of a person; kinds that are turned off may also come off that person's items followed one by one. */
async function setMember(aid, name, what, before, after) {
  const gone = W.normKinds(before || []).filter((k) => before && !(after || []).includes(k));
  const singles = gone.length ? W.watchList().filter((w) => w.scope === 'item' && w.src?.t === 'p' && w.src.aid === aid && w.src.kind === what && W.normKinds(w.kinds).some((k) => gone.includes(k))) : [];
  try { await W.setPersonFollow(aid, name, what, after); } catch (e) { toast(e?.message || 'That didn’t work. Try again.', { force: true }); rerender(); return; }
  if (singles.length) {
    const words = gone.length === 2 ? 'done and late' : gone[0] === 'done' ? 'done' : 'late';
    const list = singles.map((w) => w.title || 'Untitled').join(', ');
    const ok = (await choose(`Also for ${what === 'habit' ? 'habits' : 'tasks'} you follow one by one?`,
      `You also follow ${singles.length === 1 ? 'one of' : `${singles.length} of`} ${name}’s ${what === 'habit' ? 'habits' : 'tasks'} on its own (${list}). Stop the “${words}” notifications for ${singles.length === 1 ? 'it' : 'those'} too?`,
      [{ value: true, label: 'Remove them too', style: 'primary' }, { value: false, label: 'Keep them', style: 'ghost' }])) === true;
    if (ok) for (const w of singles) {
      const left = W.normKinds(w.kinds).filter((k) => !gone.includes(k));
      if (left.length && left.length < W.normKinds(w.kinds).length) W.setKinds({ ref: w.ref }, left);
      else if (!left.length) W.unwatchItem(w.ref);
    }
  }
  rerender();
}

/** Household Tasks & Habits: every household item you follow (or turned off on this page during this visit). */
export function householdItemsGroup() {
  if (!S.hasAccount() || !W.available()) return null;
  const m = F.model();
  if (!m) return null;
  const seen = (ctx.ui.remItemsSeen = ctx.ui.remItemsSeen || new Set());
  const rows = [];
  for (const id of m.items.keys()) {
    const e = F.itemById(id);
    if (!e) continue;
    const on = F.following(e, m);
    if (!on && !seen.has(id)) continue;
    if (e.kind === 'task' && !isRecurring(e.item) && F.doneDays(id).length) continue; // a one-time task that's done
    seen.add(id);
    const kinds = on ? W.normKinds(F.followPref(id)?.kinds) : null;
    const canPast = !!W.ruleFor(e.kind, e.item, undefined, { done: [] });
    const title = (e.kind === 'task' ? e.item.title : e.item.name) || 'Untitled';
    const opts = canPast ? KIND_OPTS : KIND_OPTS.filter((o) => o.value === 'off' || o.value === 'done');
    rows.push(expandRow({
      key: 'i:' + id, attrs: { 'data-item': id },
      head: null,
      sub: [h('span.set-label', title), h('span.set-desc.rem-sum', `${e.kind === 'habit' ? 'Habit' : 'Task'} · ${on ? kindWords(kinds).replace(/^./, (c) => c.toUpperCase()) : 'Off'}`)],
      body: () => [segmented(opts, on ? toChoice(kinds) : 'off', (c) => { const k = fromChoice(c); W.followItem(id, !!k, k); rerender(); }, { label: `Notifications for ${title}` }),
        canPast ? null : h('p.set-desc.rem-note', 'No time set, so it can’t be late.'),
        h('button.link-btn.rem-open', { type: 'button', onclick: () => ctx.openDeepLink?.(W.familyItemLink(id, 'today')) }, `Open ${e.kind === 'habit' ? 'habit' : 'task'}`)],
    }));
  }
  const body = rows.length ? rows : [h('p.set-desc.pad.hh-follows-empty', 'You don’t follow any household task or habit. Follow one from its details.')];
  return h('section.set-group', { id: 'set-hh-items' }, h('h2.set-title', 'Household Tasks & Habits'), h('div.card.set-card', body));
}

// ---------- the header strip while another person's profile is open ----------
/** null unless another person's profile is open. */
export function externalStrip() {
  const open = HH.getOpenProfile();
  if (!open) return null;
  const person = open.person || 'Someone';
  return h('div.ext-strip', { role: 'status', id: 'ext-strip' }, // #171.1: a slim pill; the explanation text is gone
    h('span.ext-strip-text', h('strong', `${person}’s account`)),
    h('button.btn.secondary.small', { type: 'button', id: 'ext-close', onclick: () => HH.closeProfile() }, 'Back to mine'));
}
/** The profile (name + avatar) shown on the avatar button: the other person's while theirs is open. */
export function shownProfile() {
  const open = HH.getOpenProfile();
  return open ? { name: open.person || 'Someone', avatar: open.meta?.avatar || null, external: true } : getActiveProfile();
}

// ---------- sign-out ----------
/** false when the person cancels: other people's profiles have edits that haven't synced and would be lost. */
export async function confirmSignOutLoss() {
  let chk;
  try { chk = await HH.signOutCheck(); } catch { return true; }
  if (!chk?.text) return true;
  return confirmDialog('Some changes haven’t synced', chk.text, { ok: 'Sign out anyway', danger: true });
}
