// Guide: running the household: its people, invites, roles, sign-in help, following, shared items, history, leaving and
// deleting. Questions, forms and permissions are the app's own (householdActions.js).
import { toast } from '../ui.js';
import { ctx } from '../ctx.js';
import * as F from '../family.js';
import * as S from '../sync.js';
import * as HH from '../household.js';
import * as W from '../watch.js';
import { weekStartDay, addDays, todayKey } from '../dates.js';
import { getState } from '../store.js';
import * as A from '../householdActions.js';
import { sortPeople, saveOrder } from '../householdOrder.js';
import { openPictureEditor, DAY_NAMES } from '../householdPhoto.js';
import { openLinkGoogle } from '../householdGoogle.js';
import { openResetPassword } from '../householdReset.js';
import { googleOnly } from '../google.js';
import { noticeDevices } from '../noticeLink.js';
import { openNotifications } from '../notifyLog.js';
import { itemLists, openItem } from '../householdItems.js';
import { dayOf, dayLabel, clock, doneText, openDone } from '../householdHistory.js';
import { awayText } from '../away.js';
import { canSetAway, myAwayPick, awayStep } from './away.js';
import { recordList, sortList } from './list.js';
import { few } from './few.js';
import { onOff, oneOf } from './settings.js';

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const list = (l) => new Intl.ListFormat('en', { type: 'conjunction' }).format(l);
const isOwner = (st) => st.household?.role === 'owner';
const others = (st) => sortPeople(st.people).filter((p) => !p.me);
export const hasHousehold = (st) => S.hasAccount() && (st.available || st.household || st.joining || st.gone);
export function houseLine(st) {
  if (st.waiting?.length) return { small: `${st.waiting.length} waiting to join`, warn: true };
  if (st.joining) return { small: 'Waiting to be added' };
  const n = st.people?.length || 0;
  return { small: !st.household ? 'Not set up' : n > 1 ? plural(n, 'person').replace('persons', 'people') : 'Just you' };
}
/** The household as it is now; the server is asked again now and then while one of these cards shows. */
function home() {
  A.refreshSoon(() => ctx.rerender());
  return HH.status();
}

let busy = false;
/** One change at a time; an error comes up as a message. */
async function run(fn) {
  if (busy) return undefined;
  busy = true;
  ctx.rerender();
  try { const r = await fn(); return r === undefined ? true : r; } catch (e) { toast(A.errText(e), { force: true }); return undefined; } finally { busy = false; ctx.rerender(); }
}
const wait = (say) => (busy ? 'One moment…' : say);

// ---------- what the server holds: who follows me, and whether owners can nudge me ----------
let mine = { at: 0, aid: null, on: null, watchers: null };
function askMine() {
  const aid = F.model()?.me;
  if (mine.aid !== aid) mine = { at: 0, aid, on: null, watchers: null };
  if (Date.now() - mine.at > 15000) {
    const m = mine;
    m.at = Date.now();
    W.whoWatches().then((d) => { const was = JSON.stringify([m.on, m.watchers]); m.on = !d.muteNudges; m.watchers = d.watchers; m.failed = false; if (JSON.stringify([m.on, m.watchers]) !== was) ctx.rerender(); }).catch(() => { m.failed = true; ctx.rerender(); });
  }
  return mine;
}
const retry = () => { if (mine.failed) { mine = { at: 0, aid: mine.aid, on: null, watchers: null }; ctx.rerender(); } };
const waiting = (m) => (m.failed ? 'Couldn’t check right now' : 'Checking…');
function nudgeCard() {
  const m = askMine();
  if (m.on === null) return { label: 'Owners can nudge me', small: waiting(m), run: retry };
  return onOff('Owners can nudge me', m.on, async (on) => {
    try { m.on = !(await W.setMuteNudges(!on)); m.at = Date.now(); ctx.rerender(); } catch (e) { toast(e?.message || 'That didn’t work. Try again.', { force: true }); }
  });
}
function followersCard() {
  const m = askMine();
  return { label: 'Who follows me', small: !m.watchers ? waiting(m) : m.watchers.length ? list(m.watchers.map((w) => w.displayName || w.username)) : 'No one', to: { id: 'hhFollowers' } };
}

// ---------- the household ----------
function start(st) {
  if (st.joining) {
    const who = st.joining.inviterName || st.joining.inviter;
    return { tab: 'Household', title: `Waiting for ${who}`, say: `You accepted the invite as ${A.article(st.joining.role)}. ${who} or another owner adds you, and this card changes when they do.` };
  }
  return {
    tab: 'Household', title: 'Share with people you trust?', say: wait(st.error || 'Owners see and edit everyone’s tasks and habits. Members only see who the owners are. To join one, open the invite link an owner sends you.'),
    picks: [{ label: 'Start a household', small: 'Then invite people', run: () => A.startHousehold(run, 'under People') }],
  };
}
const followKinds = [['both', 'Done and late', ['done', 'pastdue']], ['done', 'Done', ['done']], ['late', 'Late', ['pastdue']], ['off', 'Off', null]];
function followCard(p, name, what) {
  const kinds = W.personBy(W.personWatch(p.accountId))[what], cur = !kinds ? 'off' : kinds.length === 2 ? 'both' : kinds[0] === 'done' ? 'done' : 'late';
  return oneOf(`${name}’s ${what}s`, cur, followKinds.map(([id, label]) => [id, label]), (v) => A.followPerson(p.accountId, name, what, followKinds.find(([id]) => id === v)[2]));
}
const googleCard = (p, name) => typeof p.google === 'boolean' && { label: p.google ? 'Replace their Google' : 'Link their Google', small: p.google ? 'Linked now' : 'Not linked yet', run: () => openLinkGoogle(p.accountId, name, p.google) };
const passwordCard = (p, name) => p.role !== 'owner' && !googleOnly() && { label: 'Reset password', small: 'You choose a new one', run: () => openResetPassword(p.accountId, name) };
/** A person in the household, for an owner's cards about them. */
function other(aid) {
  const st = home(), p = st.people.find((x) => x.accountId === aid);
  return p && !p.me && st.household ? { st, p, name: HH.shownName(p) } : null;
}
const LISTS = { habits: 'Habits', recurring: 'Repeating tasks', future: 'Coming up' };

export const HOUSE_SCREENS = {
  setHouse() {
    const st = home();
    if (!hasHousehold(st)) return null;
    if (!st.household) return start(st);
    const owner = isOwner(st), ppl = others(st), note = st.notices[0];
    return {
      tab: 'Household', title: 'What about the household?', say: note?.text,
      picks: [
        { label: 'People', icon: 'user', small: ppl.length ? `You, ${ppl.map(HH.shownName).join(', ')}` : 'Just you', to: { id: 'hhPeople' }, ...(st.waiting.length ? houseLine(st) : {}) },
        canSetAway() ? { label: 'Someone’s away', icon: 'calendar', small: 'Set or change the days', to: { id: 'whoAway' } } : myAwayPick(),
        W.available() && { label: 'What I hear about', icon: 'bell', small: 'Done and late tasks', to: { id: 'hear' } },
        { label: 'Household tasks', icon: 'checklist', small: 'Habits too', to: { id: 'hhItems' } },
        { label: 'History', icon: 'clock', small: 'Who did what', to: { id: 'hhHistory' } },
        { label: 'This household', icon: 'home', small: owner ? 'Picture, week, leave' : 'Who sees your data', to: { id: 'hhMore' } },
      ],
      links: [note && { label: 'Got it', small: 'Hides this message', icon: 'check', run: () => { HH.ackNotice(note.id); ctx.rerender(); } }],
    };
  },
  hhMore() {
    const st = home();
    if (!st.household) return null;
    const name = st.household.name || 'Your household', owner = isOwner(st), see = st.canSeeMineNames, watch = W.available();
    const facts = `You’re a member. ${see.length ? `${list(see)} can see your synced data.` : 'No one else can see your synced data right now.'} Weeks start on ${DAY_NAMES[weekStartDay()]}. To leave, ask an owner to remove you.`;
    return {
      tab: 'This household', who: 'hh', title: name, say: wait(owner ? 'You’re an owner' : facts),
      picks: [
        owner && { label: 'Picture', small: HH.householdAvatar() ? 'Change it' : 'Marks shared tasks', run: () => openPictureEditor(name) },
        owner && oneOf('Week starts on', weekStartDay(), DAY_NAMES.map((d, i) => [i, d]), (v) => run(() => HH.setHouseholdWeekStart(v))),
        owner && watch && nudgeCard(),
        watch && followersCard(),
      ],
      links: [
        owner && { label: 'Leave the household', small: 'Asks first', icon: 'logOut', danger: true, run: () => A.leaveHousehold(st, run) },
        owner && { label: 'Delete the household', small: 'Asks first', icon: 'trash', danger: true, run: () => A.deleteHousehold(st, run) },
      ],
    };
  },
  hhFollowers() {
    if (!home().household || !W.available()) return null;
    const m = askMine();
    if (!m.watchers) return { tab: 'Followers', title: waiting(m), next: m.failed && { label: 'Try again', run: retry } };
    return { tab: 'Followers', title: m.watchers.length ? 'Who follows you' : 'No one follows you', say: 'They hear when your tasks or habits are done or late.', list: m.watchers.length ? recordList({}, m.watchers.map((w) => ({ label: W.watcherLine(w) }))) : null };
  },

  // ---------- people ----------
  hhPeople(step) {
    const st = home();
    if (!st.household) return null;
    const owner = isOwner(st), ppl = others(st), order = ppl.length > 1 && { label: 'Change the order', small: 'Who comes first', icon: 'reorder', to: { id: 'hhOrder' } };
    if (!owner) return { tab: 'People', title: 'Who’s in the household', list: recordList(step, sortPeople(st.people).map((p) => ({ label: p.me ? 'You' : HH.shownName(p), who: p.accountId, small: awayText(p.accountId), value: A.roleName(p.role) }))), links: [order] };
    const known = st.people.filter((p) => typeof p.google === 'boolean'), linked = known.filter((p) => p.google).length, devices = noticeDevices(() => ctx.rerender());
    const picks = few(step, [
      ...st.waiting.map((w) => ({ label: w.name || HH.shownName(w), who: { name: w.name || HH.shownName(w) }, small: 'Waiting to join', warn: true, to: { id: 'hhJoin', invite: w.id } })),
      ...ppl.map((p) => ({ label: HH.shownName(p), who: p.accountId, small: awayText(p.accountId) || (devices?.get(p.accountId) === 0 ? 'No phone set up yet' : A.roleName(p.role)), to: { id: 'hhPerson', aid: p.accountId } })),
      ...(st.invites.length ? [{ label: 'Open invites', small: `${st.invites.length} not used yet`, to: { id: 'hhInvites' } }] : []),
    ]);
    return picks && {
      tab: 'People', title: ppl.length || st.waiting.length ? 'Who is it about?' : 'Just you so far', warn: !!st.error,
      say: st.error || (known.length > 1 && linked < known.length ? `${linked} of ${known.length} people have Google sign-in.` : null),
      picks,
      next: { label: 'Invite someone', run: A.openInviteSheet },
      links: [order],
    };
  },
  hhOrder() {
    const st = home();
    return st.household ? { tab: 'Order', title: 'Who comes first?', say: 'Drag by the handle. It’s your own order, on your devices.', list: sortList(sortPeople(st.people).map((p) => ({ id: p.accountId, who: p.accountId, label: p.me ? 'You' : HH.shownName(p) })), (ids) => { saveOrder(ids); ctx.rerender(); }) } : null;
  },
  hhJoin({ invite }) {
    const w = home().waiting.find((x) => x.id === invite);
    return w ? {
      tab: 'Join', who: { name: w.name || HH.shownName(w) }, title: `Add ${HH.shownName(w)}?`, say: wait(`${HH.withHandle(w)} accepted the invite${w.name ? ` for ${w.name}` : ''} as ${w.role}.`),
      picks: [{ label: 'Add them', run: () => A.addWaiting(w, run) }, { label: 'Not them', small: 'They don’t join', run: () => A.refuseWaiting(w, run) }],
    } : null;
  },
  hhInvites(step) {
    const picks = few(step, home().invites.map((i) => ({ label: i.name || 'Invite', small: `${A.roleName(i.role)}, ${A.expiryText(i.expiresAt)}`, run: () => A.revokeInvite(i, run) })));
    return picks?.length ? { tab: 'Invites', title: 'Stop an invite?', say: wait('Its link stops working.'), picks } : null;
  },
  hhPerson({ aid }) {
    const o = other(aid);
    if (!o) return null;
    const { st, p, name } = o, base = { tab: name, who: aid, title: name, kicker: A.roleName(p.role) };
    if (!isOwner(st)) return base;
    const google = googleCard(p, name), password = passwordCard(p, name), by = W.personBy(W.personWatch(aid)), hear = [by.habit && 'habits', by.task && 'tasks'].filter(Boolean);
    return {
      ...base, say: wait(awayText(aid) || (noticeDevices(() => ctx.rerender())?.get(aid) === 0 ? 'No phone set up for notices yet' : null)),
      picks: [
        W.available() && { label: `Follow ${name}`, small: hear.length ? `Your alerts: ${hear.join(' and ')}` : 'Off', to: { id: 'hhFollow', aid } },
        canSetAway() && { label: awayText(aid) ? 'Change away days' : `Set ${name} as away`, to: awayStep(aid) },
        { label: 'What they were sent', small: 'Notifications, last 7 days', run: () => openNotifications({ aid, name }) },
        google && password ? { label: 'Sign-in', small: p.google ? 'Password, Google' : 'Google not linked yet', to: { id: 'hhSignin', aid } } : google || password,
        { label: p.role === 'owner' ? 'Make member' : 'Make owner', small: p.role === 'owner' ? 'Won’t see others’ data' : 'Sees everyone’s data', run: () => A.changeRole(p, run) },
      ],
      links: [{ label: 'Remove from household', small: 'Asks first', icon: 'trash', danger: true, ...(A.onlyTheirs(aid).length ? { to: { id: 'chores', aid } } : { run: () => A.removePerson(p, run) }) }],
    };
  },
  /** Before someone goes: who does the household tasks only they do. */
  chores({ aid }) {
    const o = other(aid), left = o ? A.onlyTheirs(aid) : [];
    return left.length ? {
      tab: o.name, kicker: `Before ${o.name} goes`, title: A.choreQuestion(o.name, left.length), say: left.map((e) => e.item.title).join(', '),
      picks: A.choreAnswers(aid, left.length).map((x) => ({ label: x.label, who: x.who, run: ({ quit }) => { quit(); A.removePerson(o.p, run, x); } })),
    } : null;
  },
  hhFollow({ aid }) {
    const o = other(aid);
    return o && isOwner(o.st) && W.available() ? { tab: 'Follow', who: aid, title: `What do you want to hear about ${o.name}?`, picks: [followCard(o.p, o.name, 'habit'), followCard(o.p, o.name, 'task')] } : null;
  },
  hhSignin({ aid }) {
    const o = other(aid);
    return o && isOwner(o.st) ? { tab: 'Sign-in', who: aid, title: `How does ${o.name} sign in?`, picks: [googleCard(o.p, o.name), passwordCard(o.p, o.name)] } : null;
  },

  // ---------- shared tasks and habits, history ----------
  hhItems() {
    if (!home().household) return null;
    const all = itemLists();
    if (!all) return { tab: 'Household tasks', title: 'Getting them…' };
    const picks = Object.entries(LISTS).filter(([id]) => all[id].length).map(([id, label]) => ({ label, small: String(all[id].length), to: { id: 'hhItemList', list: id } }));
    return {
      tab: 'Household tasks', title: picks.length ? 'Which ones?' : 'No household tasks yet', picks,
      links: F.canAssign() ? [{ label: 'Add a task', small: 'For anyone here', icon: 'plus', to: { id: 'who', kind: 'task' } }, { label: 'Add a habit', small: 'For anyone here', icon: 'plus', to: { id: 'who', kind: 'habit' } }] : [],
    };
  },
  hhItemList(step) {
    const rows = itemLists()?.[step.list];
    return rows?.length ? { tab: LISTS[step.list], kicker: 'Household', title: LISTS[step.list], say: 'Tap one to see or change it.', list: recordList(step, rows.map(({ it, title, desc }) => ({ label: title, small: desc, run: () => openItem(it) }))) } : null;
  },
  hhHistory(step) {
    if (!home().household) return null;
    const m = F.model(), all = F.history();
    if (!m || !all) return { tab: 'History', title: 'Getting the history…' };
    const from = addDays(todayKey(), -6), week = (l) => `${l.filter((e) => dayOf(e) >= from).length} in 7 days`, by = (aid) => all.filter((e) => e.aid === aid);
    const picks = few(step, all.length ? [{ label: 'Everyone', who: 'hh', small: week(all), to: { id: 'hhDone', aid: null } }, ...(m.people.size > 1 ? sortPeople([...m.people.values()]).map((p) => ({ label: p.me ? 'You' : p.name, who: p.aid, small: week(by(p.aid)), to: { id: 'hhDone', aid: p.aid } })) : [])] : []);
    return picks && { tab: 'History', title: all.length ? 'Whose history?' : 'Nothing done yet', say: all.length ? null : 'Household tasks and habits show up here once they’re checked off.', picks };
  },
  hhDone(step) {
    const m = F.model(), p = step.aid && m?.people.get(step.aid);
    if (!m || (step.aid && !p) || !home().household) return null;
    const name = !p ? 'Everyone' : p.me ? 'You' : p.name, today = todayKey(), fmt = getState().settings.timeFormat;
    return {
      tab: name, who: p ? p.aid : 'hh', kicker: 'History', title: name,
      list: recordList(step, F.history().filter((e) => !p || e.aid === p.aid).map((e) => ({ label: e.deleted ? 'Deleted item' : e.title || 'Untitled', who: p ? null : e.aid, small: `${doneText(e)} · ${dayLabel(dayOf(e), today)}`, value: e.at ? clock(e.at, fmt) : '', run: e.deleted ? null : () => openDone(e) }))),
    };
  },
};
