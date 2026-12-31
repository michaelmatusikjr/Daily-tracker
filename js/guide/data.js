// What the Guide tab shows: today's open items, read with the same rules as Today.
import { getExternal, getState } from '../store.js';
import * as F from '../family.js';
import { tasksOn, isRecurring, missedOn, isTaskDone, overdueTasks, carriedTasks, activeHabits, isDueOn, isWeekly, isNoGoal, weekStatus, weekText, ownWeek, habitWeekStart, habitStart, habitDone, isHabitMissed, habitVal, habitTarget, habitShownTime, habitPaused, lateState, streaks, splitTasks, sortAnytime } from '../logic.js';
import { todayKey, nowMin, timeToMin, fmtTime, fmt, fmtDateShort, diffDays } from '../dates.js';
import { carriedEntries } from '../householdTab.js';
import { sortPeople } from '../householdOrder.js';
import { canFamHandOff } from '../famHandOff.js';
import { canNudge } from '../hhNudge.js';
import { requestRows } from '../asks.js';
import { awayAsks } from '../away.js';
import * as HH from '../household.js';
import { pending } from '../thanks.js';
import { orderItems, quietHabit, reviewCards, stillOn, thankNotes, theirCards } from './rules.js';
import { followsTheir, theirDays } from './followed.js';

const clock = (t) => fmtTime(t, getState().settings.timeFormat);
const dayName = (k) => (diffDays(k, todayKey()) < 7 ? fmt(k, { weekday: 'long' }) : fmtDateShort(k));
const countText = (n, target, unit) => `${n} of ${target}${unit ? ' ' + unit : ''}`;

function ownItems(st, today, paused = false) {
  const now = nowMin();
  const task = (t, k, from) => ({ key: `task:${t.id}:${k}`, own: true, kind: 'task', id: t.id, k, item: t, title: t.title, time: t.time || null, from,
    late: !from && !!t.time && now >= timeToMin(t.time) + (t.duration || 30), note: ownWeek(t, k) ? weekText(ownWeek(t, k)) : '' });
  const { timed, anytime } = splitTasks(tasksOn(st, today).filter((t) => !missedOn(t, today, today) && !isTaskDone(t, today)));
  const habits = activeHabits(st).filter((hb) => habitPaused(hb, today) === paused && !isNoGoal(hb) && (habitStart(st, hb) <= today || today >= hb.createdAt) && (isWeekly(hb) || isDueOn(st, hb, today)) && !isHabitMissed(st, hb, today) && !habitDone(st, hb, today)
    && !(isWeekly(hb) && weekStatus(st, hb, habitWeekStart(st, today), today).met));
  return [
    ...(paused ? [] : [...overdueTasks(st, today).map((t) => task(t, t.date, true)),
    ...carriedTasks(st, today).map(({ t, k }) => task(t, k, true)),
    ...timed.map((t) => task(t, today, false)), ...anytime.map((t) => task(t, today, false))]),
    ...habits.map((hb) => {
      const n = habitVal(st, hb, today), target = habitTarget(hb);
      const time = hb.target ? habitShownTime(hb, n) : null;
      const ws = isWeekly(hb) ? weekStatus(st, hb, habitWeekStart(st, today), today) : null;
      const s = ws ? null : streaks(st, hb, today);
      return { key: `habit:${hb.id}:${today}`, own: true, kind: 'habit', id: hb.id, k: today, item: hb, title: hb.name, time, by: true, from: false, n, target,
        late: !paused && !!time && timeToMin(time) < now,
        note: target > 1 ? countText(n, target, hb.goal.unit) : ws ? `${ws.left} left this week` : s.current > 1 ? `${s.current} ${s.unit}s in a row` : '' };
    }),
  ];
}
export function famItem(e, today = todayKey()) {
  const task = e.kind === 'task';
  const time = task ? e.item.time || null : e.item.goal?.type === 'none' ? null : e.item.target || null;
  const from = e.date < today;
  return { key: `fam:${e.id}:${e.date}`, own: false, kind: e.kind, id: e.id, k: e.date, e, item: e.item, title: task ? e.item.title : e.item.name, time, by: !task, from,
    late: !from && lateState(e, time, e.date) === 'late', n: e.n, target: e.target,
    note: !task && e.target > 1 && e.mine ? countText(e.n, e.target, e.item.goal?.unit) : e.week ? weekText(e.week) : '' };
}
const noGoal = (e) => e.kind === 'habit' && isNoGoal(e.item);

const anytime = (x) => !x.late && !x.from && !x.time;
/** Items without a time follow the order this person gave them on Today or here. */
function inOwnOrder(list) {
  const ord = getState().settings.hhAnyOrder || {};
  return [...list.filter((x) => !anytime(x)), ...sortAnytime(list.filter(anytime).map((x) => ({ kind: x.own ? x.kind : 'family', item: x.item, pos: ord[x.id], x }))).map((y) => y.x)];
}
export const pausedItems = () => ownItems(getState(), todayKey(), true);
export const anytimeItems = () => dayItems().mine.filter(anytime);
/** { mine, others }: what is still open today, for the person whose day is open. `act`: this person can do something about someone else's item. */
export function dayItems() {
  const today = todayKey();
  const aid = getExternal()?.aid || null, day = F.dayEntries(today, aid), old = carriedEntries(aid, today);
  const open = (l) => l.filter((e) => !e.done && !noGoal(e)).map((e) => famItem(e, today));
  return {
    mine: inOwnOrder(orderItems([...ownItems(getState(), today), ...open([...old.mine, ...day.mine])])),
    others: orderItems(open([...old.group, ...day.group]).map((x) => ({ ...x, act: F.canTick(x.e) || canNudge(x.e) }))),
  };
}
/** Someone's own open items, for owners. `their`: whose data they are in, and their key once that day is open. */
export const theirOwnItems = (aid, today = todayKey()) => theirDays().filter((p) => p.aid === aid).flatMap((p) => orderItems(ownItems(p.st, today))
  .map((x) => ({ ...x, key: `their:${p.pid}:${x.key}`, act: true, their: { aid, pid: p.pid, key: x.key } })));
/** One-time household tasks nobody finished on their day. They leave Today then, so only this shows them. */
function overdueEntries(m, today) {
  return [...m.items.values()].filter((it) => it.kind === 'task' && !isRecurring(it.fields) && it.fields.date < today && F.doneBy(m, it, it.fields.date).length < (it.mode === 'everyone' ? it.who.length : 1))
    .map((it) => F.entryById(it.id, it.fields.date)).filter(Boolean);
}
/** The other people at home, each with their open household items this person can see, and their own ones you follow. */
export function household() {
  const m = F.model();
  if (!m || m.people.size < 2) return [];
  const today = todayKey(), day = F.dayEntries(today), old = carriedEntries(null, today);
  const all = [...overdueEntries(m, today), ...old.mine, ...old.group, ...day.mine, ...day.group].filter((e) => !noGoal(e));
  return sortPeople([...m.people.values()].filter((p) => !p.me)).map((p) => ({ ...p, items: orderItems([...all.filter((e) => stillOn(e, p.aid)).map((e) => ({ ...famItem(e, today), act: F.canTick(e) || canNudge(e) })), ...theirOwnItems(p.aid, today).filter((x) => followsTheir(p.aid, x.their.pid, x.kind, x.item))].map(quietHabit)) }));
}
export const counters = () => activeHabits(getState()).filter((hb) => isNoGoal(hb));
export function countLink() {
  if (getExternal()) return null;
  const names = counters().map((hb) => hb.name);
  return names.length > 0 && { label: 'Add one to a count', small: names.length > 2 ? `${names[0]} and ${names.length - 1} more` : names.join(', '), icon: 'plus', to: { id: 'count' } };
}

/** The line under an item: what matters most first. → { text, warn }: warn puts it in the red tag. */
export function subOf(x) {
  if (x.late) return { text: [`Late · ${clock(x.time)}`, x.kind === 'habit' && x.target > 1 && x.note].filter(Boolean).join(' · '), warn: true };
  if (x.from) return { text: `From ${dayName(x.k)}`, warn: true };
  const at = x.time && x.time !== '23:59' ? (x.by ? 'by ' : '') + clock(x.time) : '';
  return { text: [at, x.note].filter(Boolean).join(' · '), warn: false };
}
export function whoseOf(x) {
  const kind = x.kind === 'habit' ? 'Habit' : 'Task';
  if (x.their) return `${F.personOf(x.their.aid)?.name || 'Someone'}’s own ${kind.toLowerCase()}`;
  if (x.own) return kind;
  const e = x.e, hh = F.isFamily(e) ? `Household ${kind.toLowerCase()}` : kind;
  if (e.mode === 'rotate') { const p = F.personOf(e.turn); return `${hh} · ${p?.me ? 'your' : `${p?.name || 'someone'}’s`} turn`; }
  const names = e.who.map((a) => F.personOf(a)).filter((p) => p && !p.me).map((p) => p.name);
  if (e.mine && e.who.length === 1) return hh;
  return `${hh} · ${[e.mine ? 'you' : null, ...names].filter(Boolean).join(', ')}`;
}
export const canMove = (x) => (x.own ? x.kind === 'task' || !getExternal() : canFamHandOff(x.e));

/** Thank-you notes not put away yet. That is kept in the synced `thanked` list, so one device's OK counts on all. */
export function unreadNotes() {
  const m = F.model();
  if (!m) return [];
  const read = (HH.tabPrefs().thanked || []).filter((x) => x.k.startsWith('got:')).map((x) => x.k.slice(4));
  return thankNotes(getState().nlog, [...m.people.values()].filter((p) => !p.me), read, Date.now() - 7 * 86400000);
}
/** aid '*': everyone at home. */
export const cardsOf = (aid) => theirCards(orderItems(household().filter((p) => aid === '*' || p.aid === aid).flatMap((p) => p.items)));
export function cards(focus = null) {
  const { mine, others } = dayItems();
  return reviewCards({ mine, others, asks: [...requestRows(), ...awayAsks()].filter((li) => li.dataset.kind !== 'sent').map((li) => ({ id: `${li.dataset.kind || 'away'}:${li.dataset.id}:${li.dataset.aid || ''}`, li })), thanks: pending(), notes: unreadNotes(), focus });
}
