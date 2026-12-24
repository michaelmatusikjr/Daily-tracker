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
import { canMove, counters, dayItems, subOf, whoseOf } from './data.js';
import { doneLabel, markDone } from './act.js';
import { finishedCount } from './tasks.js';
import { missedYesterday } from './past.js';

/** Whose day is open, or null for your own. */
export const theirName = () => (getExternal() ? HH.getOpenProfile().person || 'Someone' : null);
const profileOf = (aid) => HH.status().people.find((p) => p.accountId === aid)?.profiles[0]?.pid || null;
export const canOpenDay = (aid) => F.isOwner() && !getExternal() && !!profileOf(aid);

/** Opens their day; the Guide then puts its card on top. */
export async function openDay(aid, pid = profileOf(aid)) {
  if (pid && await HH.openProfile(aid, pid)) return true;
  toast('Couldn’t open that person’s day yet. Sync once and try again.', { force: true });
  return false;
}

function add(kind) {
  ctx.ui.date = todayKey();
  if (kind === 'task') openTaskForm(null, { date: todayKey() }); else openHabitForm(null);
}
function nudge(x, name) {
  if (x.own) return F.isOwner() && W.available() ? { label: `Nudge ${name}`, run: () => sendNudges([F.personOf(getExternal().aid)], { id: x.id, title: x.title, url: W.ownItemLink(x.kind, getExternal().pid, x.id, x.k) }) } : null;
  const mineToo = F.entryById(x.id, x.k);
  return mineToo && canNudge(mineToo) ? { label: `Nudge ${name}`, run: () => nudgeFor(mineToo) } : null;
}
function look(x) {
  if (!x.own) openFamilyDetails(x.e); else (x.kind === 'task' ? openTaskView : openHabitView)(x.id, x.k);
}

export const THEIR_SCREENS = {
  their() {
    const name = theirName(), { mine } = dayItems();
    if (!name) return null;
    return {
      tab: `${name}’s day`, title: mine.length ? `${name} has ${mine.length} left` : `${name} is all done`,
      picks: mine.map((x) => { const s = subOf(x); return { label: x.title, small: s.text, warn: s.warn, to: { id: 'theirItem', key: x.key, tab: x.title } }; }),
      links: [finishedCount() && { label: `Done today (${finishedCount()})`, to: { id: 'finished' } }, { label: `More for ${name}`, to: { id: 'theirMore' } }],
    };
  },
  theirMore() {
    const name = theirName(), missed = name && missedYesterday();
    return name ? {
      tab: 'More', title: `What do you need for ${name}?`,
      picks: [
        { label: 'Add a task', run: () => add('task') },
        { label: 'Add a habit', run: () => add('habit') },
        { label: 'Coming up', small: 'The days ahead', to: { id: 'coming' } },
        missed && { label: 'Missed yesterday', small: `${missed} to check`, to: { id: 'pastDay', k: addDays(todayKey(), -1) } },
        activeHabits(getState()).length && { label: 'Habits', small: 'Change them or fill in days', to: { id: 'habits' } },
        counters().length && { label: 'Count something', to: { id: 'count' } },
        { label: 'Progress', small: 'Habits, tasks and workouts', to: { id: 'progress', per: 'week', tab: 'Progress' } },
      ],
    } : null;
  },
  theirItem({ key }) {
    const name = theirName(), x = name && dayItems().mine.find((y) => y.key === key);
    if (!x) return null;
    const s = subOf(x), label = doneLabel(x);
    return {
      tab: x.title, kicker: whoseOf(x), title: x.title, say: s.text, warn: s.warn,
      picks: [
        (x.own || F.canTick(x.e)) && { label: label === 'Done' ? `${name} did it` : label, run: () => markDone(x) },
        nudge(x, name),
        canMove(x) && { label: `${name} can’t do it`, to: { id: 'move', key } },
        x.own && { label: 'Edit it', run: () => (x.kind === 'task' ? openTaskForm : openHabitForm)(x.item) },
        { label: 'Look closer', run: () => look(x) },
      ],
    };
  },
};
