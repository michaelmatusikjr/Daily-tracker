// Guide: someone else's day, for owners. While it is open the app's state is that person's, so your own cards and actions work on it.
import { toast } from '../ui.js';
import { ctx } from '../ctx.js';
import { getExternal, getState } from '../store.js';
import * as F from '../family.js';
import * as HH from '../household.js';
import * as W from '../watch.js';
import { openTaskForm, openHabitForm } from '../forms.js';
import { openTaskView } from '../taskView.js';
import { openHabitView } from '../habitSheet.js';
import { openFamilyDetails } from '../familyDetails.js';
import { canNudge, nudgeFor, sendNudges } from '../hhNudge.js';
import { activeHabits } from '../logic.js';
import { addDays, todayKey } from '../dates.js';
import { awayText } from '../away.js';
import { canMove, cardsOf, dayItems, subOf, whoseOf } from './data.js';
import { familyDone, lastLine, ownDone } from '../lastDone.js';
import { doneLabel, finishPick, markDone } from './act.js';
import { doneLink } from './tasks.js';
import { theirCompleted } from './completed.js';
import { missedYesterday } from './past.js';

/** Whose day is open, or null for your own. */
export const theirName = () => (getExternal() ? HH.getOpenProfile().person || 'Someone' : null);
export const profileOf = (aid) => HH.status().people.find((p) => p.accountId === aid)?.profiles[0]?.pid || null;
export const canOpenDay = (aid) => F.isOwner() && !getExternal() && !!profileOf(aid);

/** Opens their day; the Guide then puts its card on top. */
export async function openDay(aid, pid = profileOf(aid)) {
  if (pid && await HH.openProfile(aid, pid)) return true;
  toast('Couldn’t open that person’s day yet. Sync once and try again.', { force: true });
  return false;
}

/** Opens one of their own items (`x.their`) in their day, where every action on it is. */
export async function openTheirs(x, go) {
  if (await openDay(x.their.aid, x.their.pid)) go({ id: 'theirItem', key: x.their.key, tab: x.title });
}
export const nudgeTheirs = (x) => sendNudges([F.personOf(x.their.aid)], { id: x.id, title: x.title, url: W.ownItemLink(x.kind, x.their.pid, x.id, x.k) });

function add(kind) {
  ctx.ui.date = todayKey();
  if (kind === 'task') openTaskForm(null, { date: todayKey() }); else openHabitForm(null);
}
function nudge(x, name) {
  if (x.own) return F.isOwner() && W.available() ? { label: `Nudge ${name}`, icon: 'bell', run: () => sendNudges([F.personOf(getExternal().aid)], { id: x.id, title: x.title, url: W.ownItemLink(x.kind, getExternal().pid, x.id, x.k) }) } : null;
  const mineToo = F.entryById(x.id, x.k);
  return mineToo && canNudge(mineToo) ? { label: `Nudge ${name}`, icon: 'bell', run: () => nudgeFor(mineToo) } : null;
}
function look(x) {
  if (!x.own) openFamilyDetails(x.e); else (x.kind === 'task' ? openTaskView : openHabitView)(x.id, x.k);
}

export const THEIR_SCREENS = {
  their() {
    const name = theirName(), { mine } = dayItems();
    if (!name) return null;
    const { aid } = getExternal(), late = cardsOf(aid).length;
    return {
      tab: `${name}’s day`, title: mine.length ? `${name} has ${mine.length} left` : `${name} is all done`, say: awayText(aid),
      picks: mine.map((x) => { const s = subOf(x); return { label: x.title, pic: x, small: s.text, warn: s.warn, to: { id: 'theirItem', key: x.key, tab: x.title } }; }),
      links: [late && { label: 'Needs attention', small: `${late} late`, icon: 'bell', to: { id: 'review', aid } }, theirCompleted(aid), doneLink(), { label: `More for ${name}`, small: 'Add, change or look back', icon: 'plus', to: { id: 'theirMore' } }],
    };
  },
  theirMore() {
    const name = theirName(), missed = name && missedYesterday();
    return name ? {
      tab: 'More', title: `What do you need for ${name}?`,
      picks: [
        { label: 'Add a task', icon: 'checklist', run: () => add('task') },
        { label: 'Add a habit', icon: 'habits', run: () => add('habit') },
        { label: 'Coming up', icon: 'calendar', small: 'Tasks today and ahead', to: { id: 'coming' } },
        missed && { label: 'Missed yesterday', icon: 'clock', small: `${missed} to check`, to: { id: 'pastDay', k: addDays(todayKey(), -1) } },
        activeHabits(getState()).length && { label: 'Habits', icon: 'habits', small: 'See or change them', to: { id: 'habits' } },
        { label: 'Progress', icon: 'stats', small: 'Tasks, habits and workouts', to: { id: 'progress', tab: 'Progress' } },
        { label: `More about ${name}`, icon: 'user', small: 'Household settings', run: ({ jump }) => jump({ id: 'hhPerson', aid: getExternal().aid }) },
      ],
    } : null;
  },
  theirItem({ key }) {
    const name = theirName(), x = name && dayItems().mine.find((y) => y.key === key);
    if (!x) return null;
    const s = subOf(x), label = doneLabel(x);
    return {
      tab: x.title, kicker: whoseOf(x), title: x.title, say: s.text, warn: s.warn, note: x.kind === 'task' ? lastLine(x.own ? ownDone(getState().tasks, x.item) : familyDone(x.id)) : null,
      picks: [
        !x.own ? finishPick(x, getExternal().aid) : x.kind === 'task' && { icon: 'check', label: label === 'Done' ? `${name} did it` : label, run: () => markDone(x) },
        nudge(x, name),
        canMove(x) && { label: `${name} can’t do it`, icon: 'x', to: { id: 'move', key } },
        x.own && { label: 'Edit it', icon: 'edit', run: () => (x.kind === 'task' ? openTaskForm : openHabitForm)(x.item) },
        { label: 'Look closer', icon: 'eye', run: () => look(x) },
      ],
    };
  },
};
