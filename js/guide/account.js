// Guide › Settings › Account and data: sign-in, devices, storage, the server, friends and invites. Every change and its
// confirmation is the full Settings' own.
import { h } from '../ui.js';
import { ctx } from '../ctx.js';
import * as S from '../sync.js';
import { getActiveProfile, isStorageOk } from '../store.js';
import { openProfileEditor } from '../profiles.js';
import { openSignIn, openCreate } from '../account/flows.js';
import { readInfo, cachedInfo, signInSummary, devicesSummary, outsideAccount } from '../account/panel.js';
import { openUsername, connectGoogle, disconnectGoogle, removePasskeyFlow, signOutDevice, syncOne } from '../account/pages.js';
import { openAddPasskey, openChangePassword, openSignOut, openDeleteAccount } from '../account/manage.js';
import { dateOf } from '../account/shared.js';
import { googleOnly, googleConfigured } from '../google.js';
import { exportData, importFile, resetAll } from '../backup.js';
import { openEraseDevice } from '../eraseDevice.js';
import { openClearSheet, appDataText, deviceText } from '../clearCompleted.js';
import { archivedTasks, archivedWhen, openArchivedTask } from '../archivedTasks.js';
import { openPushServer } from '../pushServer.js';
import { backupText, backUpFirst, copyPrompt, showPrompt, openConnect, useDefaultServer } from '../ownServer.js';
import { pushConfig } from '../push.js';
import { gateSummary } from '../gateTimes.js';
import { isOwner as ownsServer, openInviteSheet, shownInvites, describeInvite, askRevoke, deleteInvite, ownerError } from '../invites.js';
import { readFriends, friendName, friendLine, confirmDelete } from '../friends.js';
import { few } from './few.js';

// ---------- what the server is asked for ----------
const FRESH_MS = 30000;
const asked = {}; // { [what]: { id, at, n, data, error } }
const redraw = () => { if (document.querySelector('.gd')) ctx.rerender(); };
/** Reads when a screen shows and draws again once the answer changes something. */
function ask(what, read) {
  const id = S.syncState().accountId || null;
  if (asked[what]?.id !== id) asked[what] = { id, at: 0, n: 0 };
  const b = asked[what];
  if (Date.now() - b.at > FRESH_MS) {
    b.at = Date.now();
    const n = ++b.n, was = JSON.stringify([b.data, b.error]);
    const got = (r) => { if (n !== b.n || asked[what] !== b) return; Object.assign(b, r); if (JSON.stringify([b.data, b.error]) !== was) redraw(); };
    read().then((data) => got({ data, error: null }), (e) => got({ error: ownerError(e) || e?.message || 'Try again.' }));
  }
  return b;
}
const again = (what) => () => { if (asked[what]) asked[what].at = 0; ctx.rerender(); };
/** The screen while there is nothing to show yet. */
const waiting = (tab, what, b) => (b.error ? { tab, title: 'That didn’t load', say: b.error, warn: true, picks: [{ label: 'Try again', run: () => { b.error = null; again(what)(); } }] } : { tab, title: 'One moment…' });
const spare = () => h('button'); // the full app's flows show their progress on the button that was tapped

const info = () => ask('info', readInfo);
const invites = () => ask('invites', shownInvites);
const friends = () => ask('friends', readFriends);
const signedOut = () => !S.hasAccount() || S.syncStatus()?.kind === 'expired';
const count = (n, none) => (n ? String(n) : none);

function bringIn() {
  const input = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, id: 'gd-import', onchange: () => { importFile(input); input.remove(); } });
  document.getElementById('gd-import')?.remove(); // left over from a file picker that was closed
  document.body.append(input);
  input.click();
}

/** What helps when syncing doesn't work. */
function fix(trouble) {
  if (trouble?.kind === 'update') return { label: 'Reload', run: () => location.reload() };
  if (trouble?.kind === 'error' || trouble?.kind === 'offline') return { label: 'Try again', run: () => S.syncNow().catch(() => {}).finally(redraw) };
  return null;
}

export const ACCOUNT_SCREENS = {
  setAccount() {
    const me = getActiveProfile(), has = S.hasAccount(), expired = has && signedOut(), trouble = S.syncTrouble(), out = expired ? null : outsideAccount(me);
    const say = trouble?.kind === 'cant' ? S.cantSyncNote() : trouble?.text || (out?.waiting ? 'Your account is still downloading to this device.' : out ? 'Your data is on this device only.' : null);
    return {
      tab: 'Account and data', title: 'What about your account?', say, warn: !!trouble,
      picks: [
        expired && { label: 'Sign in again', small: 'To keep syncing', run: () => openSignIn({ username: S.syncState().username }) },
        { label: 'Name and picture', who: me, small: (has && S.syncState().displayName) || me.name, run: () => openProfileEditor(me, { onDone: () => ctx.rerender() }) },
        has && !expired && { label: 'Ways to sign in', small: signInSummary(cachedInfo()), to: { id: 'setSignIn' } },
        has && !expired && { label: 'My devices', small: devicesSummary(cachedInfo()), to: { id: 'setDevices' } },
        !has && S.accountsAvailable() && { label: 'Sign in', small: 'Same data on every device', run: () => openSignIn() },
        !has && S.accountsAvailable() && { label: 'Create an account', small: 'You need an invite', run: () => openCreate() },
        { label: 'Backup', small: 'Save or bring in', to: { id: 'setBackup' } },
        { label: 'Server and invites', small: 'For advanced use', to: { id: 'setServer' } },
        { label: has ? 'Sign out or erase' : 'Reset or erase', to: { id: 'setErase' } },
      ],
      links: [
        fix(trouble),
        out?.canSync && { label: 'Sync it to my account', small: 'Same data on every device', icon: 'cloud', run: () => syncOne(me, {}, () => ctx.rerender()) },
        !has && S.accountsAvailable() && { label: 'I have an invite code', small: 'Join with it', icon: 'key', run: () => ctx.startInviteFlow?.({}) },
      ],
    };
  },
  setSignIn() {
    if (signedOut()) return null;
    const b = info(), d = b.data, tab = 'Sign-in';
    if (!d) return waiting(tab, 'info', b);
    if (d.googleOnly || googleOnly()) return { tab, title: 'You sign in with Google', say: d.google ? 'It’s connected. Continue with Google on a new device.' : 'It’s not connected yet. An owner of your household can link it.' };
    const more = again('info'), password = d.hasPassword !== false;
    return {
      tab, title: 'How do you sign in?',
      picks: [
        { label: 'Username', small: S.syncState().username, run: () => openUsername(more) },
        password && { label: 'Password', small: 'Change it', run: openChangePassword },
        d.google ? { label: 'Google', small: 'Connected', run: () => disconnectGoogle(spare(), d, more) }
          : googleConfigured() && password && { label: 'Google', small: 'Not connected', run: () => connectGoogle(more) },
        { label: 'Passkeys', small: count(d.passkeys?.length, 'None yet'), to: { id: 'setPasskeys' } },
      ],
    };
  },
  setPasskeys(step) {
    if (signedOut()) return null;
    const b = info(), d = b.data, tab = 'Passkeys';
    if (!d) return waiting(tab, 'info', b);
    const more = again('info'), list = d.passkeys || [];
    const picks = few(step, list.map((k) => ({ label: k.name, small: `Added ${dateOf(k.createdAt)}`, run: () => removePasskeyFlow(spare(), k, d, more) })));
    return picks && {
      tab, title: list.length ? 'Which passkey should go?' : 'No passkeys yet', say: list.length ? null : 'A passkey signs you in without typing your password.', picks,
      next: S.passkeysSupported() ? { label: 'Add a passkey', run: () => openAddPasskey(more, spare()) } : null,
    };
  },
  setDevices(step) {
    if (signedOut()) return null;
    const b = info(), tab = 'Devices';
    if (!b.data) return waiting(tab, 'info', b);
    const here = b.data.sessions.find((d) => d.current), others = b.data.sessions.filter((d) => !d.current);
    const picks = few(step, others.map((d) => ({ label: d.deviceName, small: `Last used ${dateOf(d.lastSeen)}`, run: () => signOutDevice(d, again('info')) })));
    return picks && { tab, title: others.length ? 'Which device should be signed out?' : 'Only this device is signed in', say: here ? `You’re on ${here.deviceName}.` : null, picks };
  },
  setBackup: () => ({ tab: 'Backup', title: 'Save or bring in?', picks: [
    { label: 'Save a backup', small: 'One file', run: () => exportData() },
    { label: 'Bring in a backup', small: 'Add to or replace yours', run: bringIn },
    { label: 'Storage', small: appDataText(), to: { id: 'setStorage' } },
  ] }),
  setStorage() {
    const n = archivedTasks().length, blocked = !isStorageOk();
    return {
      tab: 'Storage', title: appDataText(), warn: blocked,
      say: blocked ? 'Your browser is blocking storage, so changes may not be saved. Try leaving private browsing mode.' : ask('storage', deviceText).data,
      picks: [
        { label: 'Clear completed tasks', small: 'Old ones, to free space', run: () => openClearSheet() },
        n > 0 && { label: 'Archived tasks', small: String(n), to: { id: 'setArchived' } },
      ],
    };
  },
  setArchived(step) {
    const picks = few(step, archivedTasks().map((t) => ({ label: t.title, small: archivedWhen(t), run: () => openArchivedTask(t.id) })));
    return picks?.length ? { tab: 'Archived', title: 'Which archived task?', say: 'They’re hidden from your lists. Open one to look at it or delete it.', picks } : null;
  },
  setServer: () => ({ tab: 'Server', title: 'What about the server?', picks: [
    { label: 'Reminder server', small: 'Address and keys', run: openPushServer },
    { label: 'Use my own server', small: 'Step by step', to: { id: 'setOwnServer' } },
    ownsServer() && { label: 'Friends and invites', to: { id: 'setFriends' } },
    { label: 'Opening check', small: 'How long it takes', to: { id: 'setGate' } },
  ] }),
  setGate: () => ({ tab: 'Opening', title: 'How long opening takes', say: gateSummary() }),
  setOwnServer: () => ({
    tab: 'My server', title: 'Which step are you on?', say: 'Your own server is free and takes about 20 minutes to set up.',
    picks: [
      { label: '1. Back up your data', small: backupText() || 'Not saved yet', run: () => backUpFirst(exportData) },
      { label: '2. Create the server', small: 'Copy a prompt for an AI assistant', run: copyPrompt },
      { label: '3. Connect this app', small: pushConfig().overridden ? 'Connected' : 'Address and key', run: openConnect },
      { label: '4. Create your account', small: 'On your server', run: () => openCreate() },
      { label: '5. Bring in the backup', small: 'The file from step 1', run: bringIn },
      pushConfig().overridden && { label: 'Go back to the default server', run: useDefaultServer },
    ],
    links: [{ label: 'Show the prompt', small: 'Read it before you copy', icon: 'note', run: showPrompt }],
  }),
  setFriends() {
    if (!ownsServer()) return null;
    const on = S.isSignedIn();
    return { tab: 'Friends', title: 'What about friends?', picks: [
      { label: 'Invite someone', small: 'A code for one person', run: () => openInviteSheet({ past: false, onClose: again('invites') }) },
      { label: 'Invites', small: 'See, revoke or delete', to: { id: 'setInvites' } },
      on && { label: 'Who joined', small: 'Last sync and storage', to: { id: 'setJoined' } },
    ] };
  },
  setInvites(step) {
    if (!ownsServer()) return null;
    const b = invites();
    if (!b.data) return waiting('Invites', 'invites', b);
    const picks = few(step, b.data.map((v) => ({ label: v.name || 'Invite', small: describeInvite(v), to: { id: 'setInvite', invite: v.id } })));
    return picks && { tab: 'Invites', title: b.data.length ? 'Which invite?' : 'No invites yet', picks };
  },
  setInvite({ invite }) {
    const v = ownsServer() && invites().data?.find((x) => x.id === invite), more = again('invites');
    if (!v) return null;
    return { tab: v.name || 'Invite', kicker: 'Invite', title: v.name || 'Invite', say: describeInvite(v), picks: [
      v.status !== 'revoked' ? { label: 'Revoke it', small: 'Asks first', run: async () => { if (await askRevoke(v)) more(); } }
        : { label: 'Delete it', small: 'You can undo it', run: () => { deleteInvite(v, more); more(); } },
    ] };
  },
  setJoined(step) {
    if (!ownsServer() || !S.isSignedIn()) return null;
    const b = friends(), list = b.data?.friends || [];
    if (!b.data) return waiting('Joined', 'friends', b);
    const picks = few(step, list.map((f) => ({ label: friendName(f), small: f.inactive ? 'Inactive' : friendLine(f, b.data.now), to: { id: 'setFriend', friend: f.id } })));
    return picks && { tab: 'Joined', title: list.length ? 'Who are you looking for?' : 'No friends have joined yet', picks };
  },
  setFriend({ friend }) {
    const d = ownsServer() && friends().data, f = d && (d.friends || []).find((x) => x.id === friend);
    if (!f) return null;
    return { tab: friendName(f), kicker: 'Friend', title: friendName(f), say: `${friendLine(f, d.now)}${f.inactive ? '. No sync for 60 days.' : ''}`, picks: [
      { label: 'Delete their account', small: 'Shows what goes first', run: () => confirmDelete(f, d.now, spare(), again('friends')) },
    ] };
  },
  setErase: () => ({ tab: 'Erase', title: 'What should go?', picks: [
    S.hasAccount() && { label: 'Sign out', small: 'On this device', run: () => openSignOut() },
    { label: 'Reset my data', small: 'Asks twice first', run: resetAll },
    { label: 'Erase this device', small: 'Offers a backup first', run: () => openEraseDevice({ exportData }) },
    S.hasAccount() && S.syncStatus()?.kind !== 'expired' && { label: 'Delete my account', small: 'Asks first', run: () => openDeleteAccount() },
  ] }),
};
