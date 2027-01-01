// Guide: a card for a tapped notification that isn't about something still open: finished, not due, or someone else's own item.
import { toast } from '../ui.js';
import { ctx } from '../ctx.js';
import { getState } from '../store.js';
import * as F from '../family.js';
import * as HH from '../household.js';
import * as W from '../watch.js';
import { syncNow } from '../sync.js';
import { toggleTask, bumpHabit } from '../actions.js';
import { isTaskDone, habitDone, habitVal, habitPaused, habitShownTime, habitTarget, habitWeekStart, isWeekly, lateState, occursOn, isRecurring, recurrenceLabel, weekStatus } from '../logic.js';
import { openTaskView } from '../taskView.js';
import { openHabitView } from '../habitSheet.js';
import { openFamilyDetails } from '../familyDetails.js';
import { nudgeFor, canNudge, sendNudges } from '../hhNudge.js';
import { thankMenuItem } from '../thanks.js';
import { fmtDateShort, fmtTime, todayKey, weekdayLabels } from '../dates.js';
import { dayItems, famItem, subOf, whoseOf } from './data.js';
import { openDay } from './their.js';
import { finishPick } from './act.js';
import { canReopen, reopen } from '../famReopen.js';
import { openTheirTask, readTheir, reopenTheir, thankTheir } from '../theirTask.js';
import { whenWords } from '../finish.js';
import { personOf } from './houseDay.js';
import { familyDone, lastLine } from '../lastDone.js';

const clock = (at) => { const d = new Date(at); return fmtTime(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, getState().settings.timeFormat); };
const dayTag = (k) => (k === todayKey() ? '' : ` · ${fmtDateShort(k)}`);
const and = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);

/** The facts under a finished task: when it was due, how it repeats, its notes. */
const facts = (t, due) => [`Due ${[due === todayKey() ? 'today' : fmtDateShort(due), t.time && fmtTime(t.time, getState().settings.timeFormat)].filter(Boolean).join(', ')}`, isRecurring(t) && recurrenceLabel(t, weekdayLabels('short')), t.notes].filter(Boolean).join(' · ');

/** What a personal item's card says about day k. st: the data it lives in. */
function stateOf(st, kind, item, k) {
  const task = kind === 'task', time = (task ? item.time : habitShownTime(item, habitVal(st, item, k))) || null;
  const left = !task && isWeekly(item) ? weekStatus(st, item, habitWeekStart(st, k), k).left : null;
  const done = task ? isTaskDone(item, k) : habitDone(st, item, k);
  const due = !task || (isRecurring(item) ? occursOn(item, k) : item.date === k);
  if (done) return { done, say: `Done${dayTag(k)}` };
  if (!due) return { done, off: true, say: !task || isRecurring(item) ? `Not due${dayTag(k)}` : `Due ${fmtDateShort(item.date)}` };
  if (k > todayKey()) return { done, off: true, say: `Due ${fmtDateShort(k)}` };
  const late = (task || !habitPaused(item, k)) && lateState({ kind, item, left }, time, k) === 'late';
  return { done, warn: late, say: late ? `Late${time ? ` · ${fmtTime(time, getState().settings.timeFormat)}` : dayTag(k)}` : `Still to do${dayTag(k)}` };
}

function family({ itemId: id, k, tab = 'News' }) {
  const live = F.entryById(id, k), it = live || F.itemById(id);
  if (!it) return null;
  if (!live) {
    const e = { ...it, done: false, n: 0, target: 1, doneBy: [], mine: false, date: k };
    return { tab, who: personOf(e), kicker: whoseOf(famItem(e)), title: famItem(e).title, say: `Not due${dayTag(k)}`, note: e.kind === 'task' ? lastLine(familyDone(id)) : null, picks: [{ label: 'Look closer', run: () => openFamilyDetails(e) }] };
  }
  const x = famItem(live), who = F.doersOf(live), s = subOf(x), me = F.model().me, thanks = thankMenuItem(live);
  const at = Math.max(0, ...who.map((d) => d.at));
  const did = who.length ? `${and(who.map((d) => (d.by === me ? 'You' : F.personOf(d.by)?.name || 'Someone')))} did it${at ? ` · ${clock(at)}` : ''}${dayTag(k)}` : `Done${dayTag(k)}`;
  return {
    tab, who: (who.find((d) => d.by !== me) || who[0])?.by || personOf(live), kicker: whoseOf(x), title: x.title, say: live.done ? did : s.text || `Still to do${dayTag(k)}`, warn: !live.done && s.warn, note: live.kind !== 'task' ? null : live.done ? facts(live.item, k) : lastLine(familyDone(id)),
    picks: [
      thanks && { label: 'Say thank you', run: thanks.run },
      !live.done && finishPick(x),
      canNudge(live) && { label: 'Nudge…', run: () => nudgeFor(live) },
      live.done && who.length === 1 && who[0].aid === me && { label: 'It’s not done yet', run: () => F.setCount(live, 0) },
      !(live.done && who.length === 1 && who[0].aid === me) && canReopen(live) && { label: 'Mark incomplete', run: () => reopen(live) },
      { label: 'Look closer', run: () => openFamilyDetails(live) },
    ],
  };
}
function own({ kind, itemId: id, k }) {
  const st = getState(), task = kind === 'task', item = (task ? st.tasks : st.habits).find((x) => x.id === id);
  if (!item) return null;
  const s = stateOf(st, kind, item, k), counted = !task && habitTarget(item) > 1;
  return {
    tab: 'News', kicker: task ? 'Task' : 'Habit', title: task ? item.title : item.name, say: s.say, warn: s.warn,
    picks: [
      s.done && !counted && { label: 'It’s not done yet', run: () => (task ? toggleTask(id, k) : bumpHabit(id, k, -habitVal(getState(), item, k))) },
      !s.done && !s.off && k <= todayKey() && task && { label: 'Done', run: () => toggleTask(id, k) },
      { label: 'Look closer', run: () => (task ? openTaskView : openHabitView)(id, k, { fromNotification: true }) },
    ],
  };
}
function theirs(step) {
  const { aid, pid, kind, itemId: id, k, load } = step;
  const p = F.personOf(aid), name = p?.name || 'Someone', task = kind === 'task', x = task && load.x;
  const base = { tab: p?.name || 'News', who: aid };
  if (!load.data && !load.over) return { ...base, title: p ? `Getting ${name}’s ${kind}…` : 'Getting it…' };
  const item = x ? x.t : (task ? load.data?.tasks : load.data?.habits)?.find((y) => y.id === id);
  if (!p || !item) return { ...base, title: `That ${kind} isn’t here`, say: 'It may have been deleted, or it hasn’t reached this device yet.' };
  const title = task ? item.title : item.name, s = stateOf(load.data, kind, item, x ? x.k : k), done = task ? x.done : s.done;
  const again = (to) => { Object.assign(step, { itemId: to.id, k: to.k }); reread(step).then(() => ctx.rerender()); };
  return {
    ...base, kicker: `${name}’s own ${kind}`, title, warn: !done && s.warn,
    say: task && done ? `${name} did it${x.when ? ` · ${whenWords(x.when, todayKey(), getState().settings.timeFormat)}` : ''}` : s.say, note: task && done ? facts(item, item.lateOf?.date || (isRecurring(item) ? x.k : item.date)) : null,
    picks: [
      task && done && W.available() && { label: 'Say thank you', run: () => thankTheir(x) },
      task && done && { label: 'Mark incomplete', run: () => reopenTheir(x, again) },
      !done && !s.off && F.isOwner() && W.available() && { label: `Nudge ${name}`, run: () => sendNudges([p], { id: item.id, title, url: W.ownItemLink(kind, pid, item.id, k) }) },
      task && { label: 'Look closer', run: () => openTheirTask({ aid, pid, id: item.id, k: x.k }, { onReopen: again }) },
      { label: `Open ${name}’s day`, run: async ({ go }) => { if (await openDay(aid, pid) && dayItems().mine.some((y) => y.key === `${kind}:${id}:${k}`)) go({ id: 'theirItem', key: `${kind}:${id}:${k}`, tab: title }); } },
    ],
  };
}
async function reread(step) {
  const got = (await HH.tabProfiles().catch(() => [])).find((x) => x.aid === step.aid && x.pid === step.pid);
  if (got) step.load.data = { ...got.data, logs: got.data.logs || {}, bible: got.data.bible || {} };
  if (step.kind === 'task') step.load.x = await readTheir({ aid: step.aid, pid: step.pid, id: step.itemId, k: step.k });
}
export const NEWS_SCREENS = { news: (step) => (step.about === 'family' ? family(step) : step.about === 'own' ? own(step) : theirs(step)) };

/** Another person's own item, from this device's copy. Synced first: the notification can arrive before what it's about. */
export function theirStep(hash, sync = true) {
  let p;
  try { p = String(hash).split('/').map((x) => decodeURIComponent(x)); } catch { return null; }
  const k = p[6] === 'today' ? todayKey() : p[6];
  if (p.length !== 7 || !['task', 'habit'].includes(p[4]) || !/^\d{4}-\d{2}-\d{2}$/.test(k || '')) return null;
  const load = { data: null, x: null, over: false }, step = { id: 'news', about: 'theirs', aid: p[2], pid: p[3], kind: p[4], itemId: p[5], k, load };
  (async () => {
    await null; // the card goes up first, so an own item can replace it
    for (let i = 0; !F.model() && i < 24; i++) await new Promise((r) => setTimeout(r, 250)); // a cold launch
    if (p[2] === F.model()?.me) { ctx.openDeepLink(W.ownItemLink(p[4], p[3], p[5], k)); return; }
    if (sync) await Promise.race([syncNow().catch(() => false), new Promise((r) => setTimeout(r, 6000))]);
    await reread(step);
  })().catch(() => toast('That didn’t load. Try again.', { force: true })).finally(() => { load.over = true; ctx.rerender(); });
  return step;
}
