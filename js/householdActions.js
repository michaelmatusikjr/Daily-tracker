// What a person can do to a household (start, invite, add, roles, remove, leave, delete, follow): the questions and forms,
// shared by Settings › Household and the Guide. `run(fn)` is the caller's: it shows an error its own way, then gives undefined.
import { h, openSheet, toast, confirmDialog, segmented } from './ui.js';
import { icon } from './icons.js';
import { ctx } from './ctx.js';
import * as S from './sync.js';
import * as HH from './household.js';
import * as W from './watch.js';
import { askPassword, busy as busyBtn, field } from './acctUi.js';
import { copyText } from './invites.js';
import * as F from './family.js';
import { isRecurring } from './logic.js';
import { todayKey } from './dates.js';
import { pickSheet } from './pickSheet.js';
import { askGoogle, googleOnly } from './google.js';

export const errText = (e) => (e instanceof HH.HouseholdError ? e.message : e?.status !== undefined ? S.plainError(e) : String(e?.message || e || 'Something went wrong'));
export const roleName = (r) => (r === 'owner' ? 'Owner' : 'Member');
export const article = (r) => (r === 'owner' ? 'an owner' : 'a member');
const full = HH.withHandle;
const two = async (t1, m1, ok1, t2, m2, ok2) => (await confirmDialog(t1, m1, { ok: ok1, danger: true })) && (await confirmDialog(t2, m2, { ok: ok2, danger: true }));

let lastRefresh = 0;
/** Asks the server for the household as it is now, every 20 s at most while one of its screens shows. */
export function refreshSoon(done) {
  if (Date.now() - lastRefresh <= 20000) return;
  lastRefresh = Date.now();
  HH.refresh().then(done).catch(() => {});
}
export function expiryText(ms) {
  const d = Math.ceil((ms - Date.now()) / 86400000);
  return d <= 0 ? 'expires today' : d === 1 ? 'expires tomorrow' : `expires in ${d} days`;
}

// ---------- start, leave, delete ----------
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
export async function startHousehold(run, where = 'from this page') {
  const name = await askName({ title: 'Start a household', label: 'Household name', hint: 'For example “Our family”. Only the people you invite see it.', ok: 'Start household', max: 60 });
  if (name === null) return false;
  const r = await run(() => HH.createHousehold({ name }));
  if (r) toast(`Household started. Invite someone ${where}.`, { force: true });
  return !!r;
}
export async function leaveHousehold(st, run) {
  const ok = await two('Leave the household?', 'You will no longer see the household, and its owners will no longer see your data. Your own data stays yours.', 'Continue',
    `Leave ${st.household.name || 'the household'}?`, 'You can only come back with a new invite.', 'Leave');
  const r = ok && await run(() => HH.leave());
  if (r) toast('You left the household', { force: true });
  return !!r;
}
export async function deleteHousehold(st, run) {
  const names = st.people.filter((p) => !p.me).map(full);
  const who = names.length ? `${names.join(', ')} ${names.length === 1 ? 'is' : 'are'} removed from it.` : 'Nobody else is in it.';
  const ok = await two(`Delete ${st.household.name || 'the household'}?`, `${who} Everyone’s own data stays theirs. Shared household items are deleted for good.`, 'Continue',
    'Are you absolutely sure?', 'This can’t be undone.', 'Delete household');
  if (!ok) return false;
  // A fresh sign-in is proof enough; otherwise the server wants the password.
  let r = S.freshSession() ? await HH.deleteHousehold({}).then(() => true, () => false) : false;
  if (!r) {
    const proof = googleOnly() ? { google: await askGoogle('Continue with Google to delete the household.') } : { password: await askPassword('Enter your password to delete the household.') };
    if (!proof.google && !proof.password) { ctx.rerender?.(); return false; }
    r = await run(() => HH.deleteHousehold(proof));
  }
  if (r) toast('Household deleted', { force: true });
  return !!r;
}

// ---------- invites ----------
export async function addWaiting(w, run) { const r = await run(() => HH.confirmJoin(w.id)); if (r) toast(`${full(w)} was added`, { force: true }); }
export async function refuseWaiting(w, run) { const r = await run(() => HH.rejectJoin(w.id)); if (r) toast('Not added', { force: true }); }
export async function revokeInvite(i, run) {
  if (!(await confirmDialog('Revoke this invite?', 'The link stops working. Anyone who hasn’t used it yet can’t join with it.', { ok: 'Revoke', danger: true }))) return;
  await run(() => HH.revokeInvite(i.id));
}
export function openInviteSheet() {
  let role = 'member';
  const name = h('input.input', { type: 'text', maxlength: 40, autocomplete: 'off', 'aria-label': 'Their name', autofocus: true, placeholder: 'For example Sam' });
  const err = h('p.form-error', { role: 'alert' });
  const body = h('div');
  const go = h('button.btn.primary', { type: 'button', id: 'hh-invite-make' }, 'Make invite link');
  const cancel = h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel');
  const note = h('p.field-hint.hh-role-note');
  const setNote = () => { note.textContent = role === 'owner' ? 'Owners can see the synced data of everyone in the household (including sleep and workouts) and edit their tasks and habits.' : 'Members only see who the owners are. Owners can see their data.'; };
  setNote();
  const form = h('form.form', { onsubmit: (e) => { e.preventDefault(); go.click(); }, novalidate: true },
    field('Their name', name, 'Only you and the other owners see it.'),
    h('div.field', { role: 'group', 'aria-label': 'Role' }, h('span.field-label', 'Role'),
      segmented([{ value: 'member', label: 'Member' }, { value: 'owner', label: 'Owner' }], role, (v) => { role = v; setNote(); }, { label: 'Role', small: true }), note),
    err, h('button', { type: 'submit', hidden: true }));
  body.append(form);
  go.onclick = async () => {
    const r = await busyBtn(go, 'Making…', err, () => HH.makeInvite({ name: name.value, role }));
    if (!r) return;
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
        canShare ? h('button.btn.primary', { type: 'button', id: 'hh-share', onclick: () => { navigator.share({ title: 'Join my household on ToozDaily', text: 'Join my household on ToozDaily. Add the app to your Home Screen first (Share › Add to Home Screen), open it, tap “I have an invite” and paste this link:', url: r.link }).catch(() => {}); } }, icon('share', { size: 16 }), 'Share') : null,
        h('button.btn.secondary', { type: 'button', id: 'hh-copy', onclick: () => copyText(r.link, 'Link copied') }, icon('copy', { size: 16 }), 'Copy link')));
    go.hidden = true; cancel.textContent = 'Done'; cancel.className = 'btn primary';
  };
  const sheet = openSheet({ title: 'Invite someone', cls: 'acct', content: body, footer: [cancel, go] });
}

// ---------- one person ----------
export async function changeRole(p, run) {
  const name = HH.shownName(p), toOwner = p.role !== 'owner';
  const ok = await confirmDialog(toOwner ? `Make ${name} an owner?` : `Make ${name} a member?`,
    toOwner ? `Owners can see the synced data of everyone in the household (including sleep and workouts), and can edit tasks and habits. ${name} will see yours too.` : `${name} will no longer see other people’s data, and the copies on ${name}’s devices are removed.`,
    { ok: toOwner ? 'Make owner' : 'Make member' });
  if (!ok) return;
  const r = await run(() => HH.setRole(p.accountId, toOwner ? 'owner' : 'member'));
  if (r) toast(`${name} is now ${article(toOwner ? 'owner' : 'member')}`, { force: true });
}
/** Household tasks only `aid` does, still to come: they would go with them. */
export function onlyTheirs(aid) {
  const today = todayKey();
  return [...(F.model()?.items.values() || [])].filter((it) => it.kind === 'task' && it.who.length === 1 && it.who[0] === aid
    && (isRecurring(it.fields) ? !it.fields.endsOn || it.fields.endsOn >= today : !F.doneDays(it.id).length)).map((it) => F.itemById(it.id));
}
/** The answers to "Who does Max's 2 chores?" (user, 2026-12-29: 12A). */
export function choreAnswers(aid, n) {
  const them = n === 1 ? 'it' : 'them', rest = F.assignees().filter((p) => p.aid !== aid);
  return [
    { to: '*', label: `Anyone can take ${them}`, icon: 'home' },
    { to: F.model().me, label: `I’ll do ${them}`, icon: 'user' },
    ...rest.filter((p) => !p.me).map((p) => ({ to: p.aid, who: p.aid, label: `Give ${them} to ${p.name}`, icon: 'user' })),
    { to: null, label: `Delete ${them}`, icon: 'trash' },
  ];
}
export const choreQuestion = (name, n) => `Who does ${name}’s ${n === 1 ? 'chore' : `${n} chores`}?`;
async function passOn(list, to, aid) {
  const rest = F.assignees().map((p) => p.aid).filter((a) => a !== aid);
  for (const e of list) {
    if (to === null) { if (!(await F.deleteItem(e, { quiet: true }))) throw new Error('A chore couldn’t be deleted. Try again.'); continue; }
    if (to === F.model().me) { await F.takeOver(e, aid); continue; }
    await F.saveItem({ entry: e, leaving: aid, kind: 'task', data: e.item, ...(to === '*' ? { who: rest, mode: 'anyone', hh: true } : { who: [to], mode: 'only' }), also: null, followers: e.followers || undefined });
  }
}
/** `answer`: one of choreAnswers, when it was asked already. */
export async function removePerson(p, run, answer = null) {
  const name = HH.shownName(p), chores = onlyTheirs(p.accountId);
  if (chores.length && !answer) answer = await pickSheet(choreQuestion(name, chores.length), choreAnswers(p.accountId, chores.length), { id: 'hh-chores' });
  if (chores.length && !answer) return false;
  const ok = await two(`Remove ${name}?`, `${name} will no longer see the household; ${name}’s own data stays theirs.`, 'Continue',
    `Remove ${name} from the household?`, `${name}’s copies of the household are removed from their devices. You can invite them again later.`, 'Remove');
  const r = ok && await run(async () => { await passOn(chores, answer?.to, p.accountId); return HH.removeMember(p.accountId); });
  if (r) toast(`${name} was removed`, { force: true });
  return !!r;
}
/** `what`: 'habit' or 'task'; `kinds` null stops following. */
export async function followPerson(aid, name, what, kinds) {
  const things = `${name}’s ${what === 'habit' ? 'habits' : 'tasks'}`;
  try { await W.setPersonFollow(aid, name, what, kinds); toast(kinds ? `Following ${things}.${W.onNote()}` : `No longer following ${things}.`, { force: true }); } catch (e) { toast(e?.message || 'That didn’t work. Try again.', { force: true }); }
  ctx.rerender?.();
}
