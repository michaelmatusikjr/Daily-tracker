// Guide tab screens: each returns the card to read and the cards to choose from. Null when what it was about is gone.
import { ctx } from '../ctx.js';
import * as F from '../family.js';
import { moveTask, moveOneDay, skipTaskDay, setMissed } from '../actions.js';
import { openTaskForm, openHabitForm } from '../forms.js';
import { openStartOrLog, openWorkoutScreen, getActive } from '../activeWorkout.js';
import { leftQuestion } from '../leftWorkout.js';
import { openHandOff, canHandOff } from '../asks.js';
import { openFamilyHandOff, canFamHandOff } from '../famHandOff.js';
import { awayText } from '../away.js';
import { NEWS_SCREENS } from './news.js';
import { SETTINGS_SCREENS } from './settings.js';
import { HOUSE_SCREENS } from './household.js';
import { AWAY_SCREENS, canSetAway, myAwayPick } from './away.js';
import { nudgeFor, canNudge } from '../hhNudge.js';
import { openFamilyDetails } from '../familyDetails.js';
import { taskMenu, habitMenu, canMoveDay, pickDate, pickOneDay } from '../itemMenu.js';
import { canMoveFamilyDay, moveFamilyDay } from '../repeatDelete.js';
import { familyMenu } from '../views/familyRows.js';
import { habitVal, isPerWeek, isRecurring, pausedTill } from '../logic.js';
import { getExternal, getState } from '../store.js';
import { addDays, fmtDateShort, todayKey } from '../dates.js';
import { cardsOf, dayItems, famItem, openOn, pausedItems, household, counters, countLink, subOf, whoseOf, canMove } from './data.js';
import { isLate } from './rules.js';
import { PROGRESS } from './progress.js';
import { PAST, missedYesterday } from './past.js';
import { STATS_SCREENS } from './stats.js';
import { HISTORY_SCREENS } from './history.js';
import { WORK_SCREENS } from './work.js';
import { HABIT_SCREENS } from './habits.js';
import { REMIND_SCREENS } from './remind.js';
import { LIST_SCREENS } from './lists.js';
import { TASK_SCREENS, doneLink } from './tasks.js';
import { AHEAD_SCREENS } from './ahead.js';
import { THEIR_SCREENS, canOpenDay, openDay, openTheirs } from './their.js';
import { HOUSE_DAY, houseDayLink } from './houseDay.js';
import { COMPLETED, completedLink } from './completed.js';
import { FOR_SCREENS, forOtherLink } from './forOther.js';
import { FIND_SCREENS } from './find.js';
import { familyDone, lastLine } from '../lastDone.js';
import { WHO_SCREENS } from './whoDid.js';
import { asksWhen, markDone, finishPick, logOne } from './act.js';
import { choicesFor, valueOf } from '../askWhen.js';

const menuOf = (x) => () => (!x.own ? familyMenu(x.e) : x.kind === 'task' ? taskMenu(x.id, x.k) : habitMenu(x.id, x.k));
const pickOf = (x, act) => { const s = subOf(x); return { label: x.title, pic: x, small: s.text, warn: s.warn, menu: menuOf(x), ...act }; };
const findItem = (key) => { const d = dayItems(); return [...d.mine, ...d.others].find((x) => x.key === key) || household().flatMap((p) => p.items).find((x) => x.key === key) || pastItem(key); };
/** A household task of a day that is over: a repeating one is on no list of today. */
function pastItem(key) {
  const [, id, k] = /^fam:(.+):(\d{4}-\d{2}-\d{2})$/.exec(key) || [], e = id && k < todayKey() && !getExternal() ? F.entryById(id, k) : null;
  return e && !e.done ? famItem(e) : null;
}
/** The ones left from earlier days are late, too. */
const lateIn = (l) => l.filter(isLate).length;
const leftText = (l, n = l.length, late = lateIn(l)) => (late ? { small: `${late} late`, warn: true } : { small: n ? `${n} left` : 'All done' });

const givable = (x) => (x.own ? x.kind === 'task' && canHandOff(x.item, null, x.k) : canFamHandOff(x.e));
const giveAway = (x) => (x.own ? openHandOff(x.id, x.k, { oneDay: true }) : openFamilyHandOff(x.e));

const pausedUntil = (list) => fmtDateShort(list.map((x) => pausedTill(x.item, todayKey())).sort().at(-1));
const pausedLink = () => { const l = pausedItems(); return l.length > 0 && { label: `Paused habits (${l.length})`, small: `Through ${pausedUntil(l)}`, icon: 'pause', to: { id: 'paused' } }; };

function workout() { if (getActive()) openWorkoutScreen(); else openStartOrLog(); }
const done = (run) => ({ quit }) => { quit(); run(); };
function openNew(kind, assign, onSaved) {
  ctx.ui.date = todayKey();
  if (kind === 'task') openTaskForm(null, {}, { assign, onSaved }); else openHabitForm(null, { assign, onSaved });
}

export const SCREENS = {
  ...PROGRESS,
  ...PAST,
  ...STATS_SCREENS,
  ...HISTORY_SCREENS,
  ...WORK_SCREENS,
  ...HABIT_SCREENS,
  ...TASK_SCREENS,
  ...AHEAD_SCREENS,
  ...REMIND_SCREENS,
  ...LIST_SCREENS,
  ...THEIR_SCREENS,
  ...FOR_SCREENS,
  ...FIND_SCREENS,
  ...WHO_SCREENS,
  ...HOUSE_DAY,
  ...COMPLETED,
  ...AWAY_SCREENS,
  ...NEWS_SCREENS,
  ...SETTINGS_SCREENS,
  ...HOUSE_SCREENS,
  home() {
    const { mine } = dayItems(), home = household(), missed = missedYesterday();
    const left = home.flatMap((x) => x.items);
    return {
      tab: 'Start',
      title: 'What do you need?',
      picks: [
        { label: 'Today', icon: 'checklist', core: true, ...leftText(mine), to: { id: 'mine' } },
        missed && { label: 'Yesterday', icon: 'clock', mid: true, small: `${missed} to check`, to: { id: 'pastDay', k: addDays(todayKey(), -1) } },
        home.length && { label: 'House', icon: 'home', ...leftText([...new Map(left.map((x) => [x.key, x])).values()]), to: { id: 'house' } },
        { label: 'Workout', icon: 'dumbbell', small: getActive() ? 'Under way' : null, run: workout },
        { label: 'Progress', icon: 'stats', to: { id: 'progress', tab: 'Progress' } },
      ],
      links: [
        { label: 'Add', icon: 'plus', to: { id: 'add' } },
        home.length ? { label: 'Get help', icon: 'share', to: { id: 'help' } }
          : { label: 'Move or skip', icon: 'share', to: { id: 'cant' } },
        forOtherLink(home),
      ],
    };
  },
  mine() {
    const { mine } = dayItems();
    return {
      tab: 'Mine',
      title: mine.length ? 'Which one did you do?' : 'Nothing left today',
      say: mine.length ? 'One tap checks it off.' : null,
      picks: mine.map((x) => pickOf(x, asksWhen(x) ? { to: { id: 'when', key: x.key } } : { run: () => markDone(x) })),
      links: [pausedLink(), countLink(), { label: 'Coming up', small: 'What’s left today and ahead', icon: 'calendar', to: { id: 'coming' } }, { label: 'Habits', small: 'Change them or fill in days', icon: 'habits', to: { id: 'habits' } }, doneLink()],
    };
  },
  /** Habits paused while away. */
  paused() {
    const list = pausedItems();
    return list.length ? { tab: 'Paused', kicker: `Through ${pausedUntil(list)}`, title: 'Did you do one anyway?', say: 'One tap checks it off, and it counts. The rest wait for you.', picks: list.map((x) => pickOf(x, { run: () => markDone(x) })) } : null;
  },
  /** One left over from an earlier day was done: when. */
  when({ key }) {
    const x = findItem(key), week = x && (x.own ? isPerWeek(x.item) : !!x.e.week);
    return x && {
      tab: 'When', kicker: x.title, title: 'When did you finish it?',
      picks: choicesFor(week ? null : x.k).map((c) => ({ label: c.label, small: c.small, run: async () => { const when = await valueOf(c, x.title); if (when) await markDone(x, when); } })),
    };
  },
  /** A workout nobody tapped for 2 hours. */
  left() {
    const q = leftQuestion();
    return q && { tab: 'Workout', kicker: q.about, title: q.title, picks: q.picks.map((p) => ({ label: p.label, small: p.small, run: done(p.run) })) };
  },
  count: () => ({
    tab: 'Count',
    title: 'What are you counting?',
    say: 'One tap adds one.',
    picks: counters().map((hb) => ({ label: hb.name, pic: { kind: 'habit', item: hb }, small: `${habitVal(getState(), hb, todayKey())} today`, menu: () => habitMenu(hb.id), run: () => logOne(hb) })),
    links: [{ label: 'An earlier day', small: 'If you forgot to mark one', icon: 'clock', to: { id: 'pastDays' } }],
  }),
  house() {
    const people = household(), late = cardsOf('*').length;
    return people.length ? { tab: 'House', title: 'Who are you checking on?',
      picks: people.map((p) => ({ label: p.name, who: p.aid, ...(!lateIn(p.items) && awayText(p.aid) ? { small: awayText(p.aid) } : leftText(p.items, canOpenDay(p.aid) ? openOn(p.aid) : undefined)), ...(canOpenDay(p.aid) ? { day: p.aid } : { to: { id: 'person', aid: p.aid } }) })),
      links: [houseDayLink(), completedLink(), late && { label: 'Needs attention', small: `${late} late in the household`, icon: 'bell', to: { id: 'review', aid: '*' } },
        canSetAway() && { label: 'Someone’s away', small: 'Set or change the days', icon: 'calendar', to: { id: 'whoAway' } }],
    } : null;
  },
  /** For members, and for an owner whose phone doesn't have that person's day yet. */
  person({ aid }) {
    const p = household().find((x) => x.aid === aid), late = p && cardsOf(aid).length;
    if (!p) return null;
    return {
      tab: p.name, who: aid,
      kicker: p.items.some((x) => x.their) ? 'Household items and what you follow' : 'Household items today',
      title: p.items.length ? `${p.name} has ${p.items.length} left` : `${p.name} is all done`, say: awayText(aid),
      picks: p.items.map((x) => (x.their ? { ...pickOf(x, { run: ({ go }) => openTheirs(x, go) }), menu: null } : pickOf(x, { to: { id: 'item', key: x.key, aid } }))),
      links: [late && { label: 'Needs attention', small: `${late} late`, icon: 'bell', to: { id: 'review', aid } }, canOpenDay(aid) && { label: `Open ${p.name}’s day`, small: 'See and change it all', icon: 'sun', run: () => openDay(aid) }, { label: `More about ${p.name}`, small: 'Household settings', icon: 'user', run: () => ctx.go(`settings/household/${encodeURIComponent(aid)}`) }],
    };
  },
  item({ key, aid }) {
    const x = household().find((y) => y.aid === aid)?.items.find((y) => y.key === key), p = F.personOf(aid);
    if (!x || !p) return null;
    const s = subOf(x), finish = finishPick(x, aid);
    return {
      tab: x.title, who: aid, kicker: whoseOf(x), title: x.title, say: s.text, warn: s.warn, note: x.kind === 'task' && !x.own ? lastLine(familyDone(x.id)) : null,
      picks: [
        canNudge(x.e) && { label: `Nudge ${p.name}`, icon: 'bell', run: () => nudgeFor(x.e) },
        finish && { ...finish, label: finish.label === 'Done' ? 'I did it' : finish.label },
        canFamHandOff(x.e) && { label: 'Give it to someone else', icon: 'share', run: () => openFamilyHandOff(x.e) },
        { label: 'Look closer', icon: 'eye', run: () => openFamilyDetails(x.e) },
      ],
    };
  },
  help() {
    return household().length ? {
      tab: 'Help', title: 'What do you need help with?',
      picks: [{ label: 'Hand off one task', icon: 'share', small: 'Someone else does it', to: { id: 'handOff' } }, myAwayPick(), { label: 'Do it another day', icon: 'calendar', small: 'Move it, skip it or mark it missed', to: { id: 'cant' } }],
    } : null;
  },
  handOff() {
    const mine = dayItems().mine.filter(givable);
    return {
      tab: 'Hand off', title: mine.length ? 'Which one do you want to hand off?' : 'Nothing to hand off today',
      picks: mine.map((x) => pickOf(x, { run: () => giveAway(x) })),
    };
  },
  cant() {
    const mine = dayItems().mine.filter(household().length ? (x) => x.own || canMoveFamilyDay(x.e) : canMove);
    return {
      tab: 'Another day',
      title: mine.length ? 'Which one can’t you do today?' : 'Nothing to move today',
      picks: mine.map((x) => pickOf(x, { to: { id: 'move', key: x.key } })),
    };
  },
  move({ key }) {
    const x = dayItems().mine.find((y) => y.key === key);
    if (!x) return null;
    if (x.own && x.kind === 'habit') return { tab: 'Not today', title: `Mark ${x.title} as missed?`, say: 'It counts as not done today.', picks: [{ label: 'Mark as missed', icon: 'x', run: () => setMissed('habit', x.id, x.k, true) }] };
    const rec = x.kind === 'task' && isRecurring(x.item), oneOff = x.own && x.kind === 'task' && !rec;
    return {
      tab: 'Not today', kicker: x.title, title: 'What should happen to it?',
      picks: [
        givable(x) && { label: 'Someone else does it', icon: 'share', run: () => giveAway(x) },
        oneOff && x.from && { label: 'Move to today', icon: 'today', run: () => moveTask(x.id, todayKey()) },
        oneOff && { label: 'Move to tomorrow', icon: 'arrowRight', run: () => moveTask(x.id, addDays(todayKey(), 1)) },
        oneOff && { label: 'Pick another day', icon: 'calendar', run: () => pickDate(x.item) },
        x.own && x.kind === 'task' && canMoveDay(x.item, x.k) && { label: 'Move just this one', icon: 'arrowRight', small: 'The rest stay as they are', run: () => pickOneDay(x.title, x.k, (date) => moveOneDay(x.id, x.k, date)) },
        !x.own && canMoveFamilyDay(x.e) && { label: 'Move just this one', icon: 'arrowRight', small: x.e.who.length > 1 ? 'For everyone who has it' : 'The rest stay as they are', run: () => pickOneDay(x.title, x.k, (date) => moveFamilyDay(x.e, date)) },
        x.own && rec && { label: 'Skip it this time', icon: 'skip', small: 'It comes back as usual', run: () => skipTaskDay(x.id, x.k) },
        x.own && { label: 'Mark as missed', icon: 'x', small: 'Counts as not done', run: () => setMissed('task', x.id, x.k, true) },
      ],
    };
  },
  add: () => ({
    tab: 'Add',
    title: 'What are you adding?',
    picks: [
      ...[['task', 'A task', 'Once or repeating', 'checklist'], ['habit', 'A habit', 'Something to keep up', 'habits']].map(([kind, label, small, icon]) => ({ label, small, icon, ...(F.canAssign() ? { to: { id: 'who', kind } } : { run: () => openNew(kind) }) })),
      { label: 'A workout', icon: 'dumbbell', small: 'Start or log one', run: workout },
    ],
  }),
  who({ kind }) {
    if (!F.canAssign()) return null;
    const people = F.assignees(), all = people.map((p) => p.aid);
    return {
      tab: 'Who', kicker: `New ${kind}`, title: 'Who is it for?',
      picks: [
        ...people.map((p) => ({ label: p.me ? 'Me' : p.name, who: p.aid, run: ({ quit }) => openNew(kind, { who: [p.aid], mode: 'only' }, quit) })),
        { label: 'The household', who: 'hh', small: 'Anyone can do it', run: ({ quit }) => openNew(kind, { who: all, mode: 'anyone', hh: true }, quit) },
      ],
    };
  },
};
