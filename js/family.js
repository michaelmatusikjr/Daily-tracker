// Family items (docs/sync/households-stage2-3.md). Assign to: me → profile item; one other → `only`; 2+ → `anyone` / `rotate` / `everyone`.
import * as HH from './household.js';
import { sortPeople } from './householdOrder.js';
import { getState, update, uid, getExternal, SCHEMA_VERSION } from './store.js';
import { toast, confirmDialog } from './ui.js';
import { todayKey, addDays, fromKey, startOfWeek } from './dates.js';
import { endFields, occursOn, isRecurring, isDueOn, habitFirstDay, habitShownTime, habitStart, habitTarget, isNoGoal, isWeekly, memberWeek, weekStatus } from './logic.js';
import { ctx } from './ctx.js';
import { refused } from './freshGate.js';
import { turnOf, coverOf, takers } from './turns.js';
import { nowWhen } from './finish.js';
import { askWhen } from './askWhen.js';
import { latestHalf, seriesOf as rootOf } from './taskEdit.js';
import { COUNT_MAX, habitAt } from './habitRules.js';
import { habitFrom, inGap, peopleThen } from './houseHabits.js';
import { hiddenDay, sharedTasks } from './sharedPast.js';
export { turnOf, coverOf, takers };
export { followPref, following, setFollow } from './follow.js';
export { history } from './famHistory.js';
export { saveItem, takeOver, trimTo } from './familySave.js';
export { canChangeWhen, setWhen, whenOf } from './famWhen.js';
export { moveToFamily, moveToPersonal } from './familyMove.js';

const { famKey } = HH;
const clone = (v) => JSON.parse(JSON.stringify(v));

export const model = () => HH.famModel();
export function canAssign() {
  const m = model();
  return !!m && m.role === 'owner' && m.people.size >= 2 && !getExternal();
}
export function assignees() {
  const m = model();
  if (!m) return [];
  return sortPeople([...m.people.values()]);
}
export const isOwner = () => model()?.role === 'owner';
/** Someone who left the household still has their name on what they did (`left`). */
export const personOf = (aid) => { const m = model(); return m?.people.get(aid) || m?.past?.get(aid) || null; };
const known = (m, aid) => m.people.has(aid) || !!m.past?.has(aid);

// ---------- Today ----------
const targetOf = (it, k) => (it.kind === 'habit' ? (isNoGoal(it.fields) ? 1 : habitTarget(habitAt(it.fields, k))) : 1);
/** An open item keeps a tick made in the person's account during a move (L1). */
export const anyRec = (it, e) => e.any || (it.also || (it.mode === 'anyone' && it.who.length === 1) ? e.only : null) || null;
export const isFamily = (e) => !!e && (e.mode === 'anyone' || e.mode === 'rotate');
export const isHousehold = (it) => !!it && (it.mode === 'anyone' || it.mode === 'rotate') && (it.hh === true || !!it.also);
export function helps(it, aid) {
  if (!it || !aid || it.kind === 'habit' || !(it.mode === 'anyone' || it.mode === 'rotate') || it.who.includes(aid)) return false;
  return it.also === 'all' || (Array.isArray(it.also) && it.also.includes(aid));
}
export const single = (it) => it.mode === 'anyone' || it.mode === 'rotate';
function countFor(m, it, date, as = m.me) {
  const e = m.done.get(it.id)?.get(date);
  if (!e) return 0;
  if (it.mode === 'only') return e.only?.n || 0;
  if (single(it)) return Math.max(anyRec(it, e)?.n || 0, ...(it.kind === 'task' ? Object.values(e.per).map((r) => r.n) : []));
  return e.per[as]?.n || 0;
}
/** Its `by` counts when an owner wrote it, or that person's own record says so, too. */
export const doerOf = (m, e, r) => (r.by && known(m, r.by) && (m.owners.has(r.author) || e.per[r.by]?.n > 0) ? r.by : r.author);
/** Whose a one-person item's check-off is (docs/logic-rules.md › Whose day it was). */
export function lonely(m, it, r) {
  const had = r.did || (r.target !== it.who[0] ? r.target : null) || (r.by !== r.author && m.owners.has(r.author) && !m.owners.has(r.by) ? r.by : null);
  return had && known(m, had) ? had : it.who[0];
}
export function doneBy(m, it, date) {
  const e = m.done.get(it.id)?.get(date);
  if (!e) return [];
  const target = targetOf(it, date);
  if (it.mode === 'only') return e.only && e.only.n >= target ? [lonely(m, it, e.only)] : [];
  if (single(it)) {
    // A task is done while one of its records is left (docs/logic-rules.md › Two finish).
    const r = anyRec(it, e), first = r && r.n >= target ? [doerOf(m, e, r)] : [];
    return it.kind === 'task' ? [...new Set([...first, ...Object.keys(e.per).filter((a) => e.per[a].n > 0)])] : first;
  }
  return peopleThen(m, it, date).filter((a) => (e.per[a]?.n || 0) >= target);
}
export function whoOn(m, it, date) {
  const off = it.mode === 'everyone' && m.done.get(it.id)?.get(date)?.off;
  const who = peopleThen(m, it, date);
  return off?.size ? who.filter((a) => !off.has(a)) : who;
}
// Everyone: that person's (null: all of theirs); else anyone's.
function doneOn(m, it, d, aid) {
  const by = doneBy(m, it, d);
  return it.mode === 'everyone' ? (aid ? by.includes(aid) : by.length > 0 && by.length >= whoOn(m, it, d).length) : by.length > 0;
}
export function writerOf(m, it, e, aid) {
  const r = it.mode === 'only' ? e?.only : it.mode === 'everyone' ? e?.per[aid] : null;
  // From that person's own Today: as them.
  if (r && r.by === aid && r.author && m.owners.has(r.author)) return aid;
  // An owner who moved it to other people kept who had marked it.
  const by = r && (m.owners.has(r.author) && r.by && known(m, r.by) ? r.by : r.author);
  return by && known(m, by) ? by : aid;
}
export function doersOf(e) {
  const m = model();
  const it = m && e && m.items.get(e.id);
  if (!it) return [];
  const rec = m.done.get(e.id)?.get(e.date);
  const atOf = (aid) => (it.mode === 'only' ? rec?.only?.at : single(it) ? (rec?.per[aid] || anyRec(it, rec || {}))?.at : rec?.per[aid]?.at);
  return (e.doneBy || []).map((aid) => ({ aid, by: writerOf(m, it, rec, aid), at: Number.isFinite(atOf(aid)) ? atOf(aid) : 0 }));
}
function isDue(m, it, k, settings) {
  const f = it.fields;
  if (it.kind === 'task') return occursOn(f, k) || (k >= f.date && !(f.endsOn && k > f.endsOn) && !f.exceptions?.includes(k) && isRecurring(f) && doneBy(m, it, k).length > 0); // done before the repeat's past days changed
  if (isNoGoal(f)) return k >= f.createdAt;
  const logs = {};
  for (const [d] of m.done.get(it.id) || []) logs[d] = countFor(m, it, d);
  const fs = { settings, logs: { [f.id]: logs } };
  return (habitStart(fs, f) <= k || k >= f.createdAt) && (isWeekly(f) || isDueOn(fs, f, k));
}
export function dayEntries(k, as = null) {
  const m = model();
  const out = { mine: [], group: [] };
  if (!m) return out;
  const who = as && as !== m.me && m.people.has(as) ? as : m.me;
  const settings = getState().settings, today = todayKey();
  let moved = null;
  for (const it of m.items.values()) {
    const rotate = it.mode === 'rotate';
    const turn = rotate ? turnOf(m, it, k) : null;
    const on = whoOn(m, it, k), mine = rotate ? turn === who : on.includes(who);
    if (!on.length) continue;
    const canDo = !mine && ((rotate && it.who.includes(who)) || helps(it, who));
    if (!mine && m.role !== 'owner' && !canDo && !isHousehold(it)) continue;
    if (rotate && !turn) continue;
    const week = it.kind === 'task' && memberWeek(it.fields, k, it.who, who, it.mode === 'everyone', (a) => (d) => doneOn(m, it, d, a));
    if (week?.hidden || !isDue(m, it, k, settings)) continue;
    const target = targetOf(it, k);
    const by = doneBy(m, it, k);
    if (k < today && (it.kind === 'habit' ? mine && !by.length && !isNoGoal(it.fields) && (k < habitFrom(m, it, who) || inGap(it, who, k)) : it.mode !== 'everyone' && (moved ||= sharedTasks(getState(), m)).has(it.id) && hiddenDay(moved.get(it.id), k, by.length > 0))) continue;
    const n = it.mode === 'only' ? (m.done.get(it.id)?.get(k)?.only?.n || 0) : countFor(m, it, k, who);
    const done = it.mode === 'everyone' ? (mine ? n >= target : by.length >= on.length) : by.length > 0;
    const e = { ...entryBase(it), who: on, n, target, done, doneBy: by, mine, canDo, date: k, ...habitDay(m, it, k, mine && it.mode === 'everyone' ? [who] : on), ...(week ? { week } : {}), ...(rotate ? { rot: it.rot, turn, order: it.order || it.who } : {}), ...(who !== m.me ? { as: who } : {}) };
    (mine ? out.mine : out.group).push(e);
  }
  return out;
}
/** The time a day's entry shows, and a times-a-week habit's week: of several people, whoever has done least. */
function habitDay(m, it, k, people) {
  const f = it.fields;
  if (it.kind === 'task') return { time: f.time || null };
  if (isNoGoal(f)) return { time: null };
  const each = it.mode === 'everyone' ? people : [null], n = (d, a) => countFor(m, it, d, a);
  const week = (a) => weekStatus({ settings: {}, logs: { [f.id]: Object.fromEntries([...(m.done.get(it.id)?.keys() || [])].map((d) => [d, n(d, a)])) } }, f, startOfWeek(k), k);
  return { time: habitShownTime(f, Math.min(...each.map((a) => n(k, a)))), ...(isWeekly(f) ? { left: Math.max(...each.map((a) => week(a).left)) } : {}) };
}
/** A times-a-week habit whose week is done: nothing is left to do or late. */
export const weekMet = (e) => e.left === 0 && !e.done;
const entryBase = (it) => ({ id: it.id, kind: it.kind, mode: it.mode, who: it.who, item: it.fields, loc: it.loc, also: it.also || null, hh: isHousehold(it), hhSet: it.hh === true, followers: it.followers || null, ...(it.since ? { since: it.since } : {}), ...(it.gaps ? { gaps: it.gaps } : {}) });
export function entryById(id, k = todayKey()) {
  const d = dayEntries(k);
  return [...d.mine, ...d.group].find((e) => e.id === id) || null;
}
export const entryOf = (it) => (it ? { ...entryBase(it), rev: it.rev || 0, ...(it.order ? { order: it.order } : {}), ...(it.rot ? { rot: it.rot } : {}) } : null);
export const seriesOf = (id) => { const it = model()?.items.get(id); return it ? rootOf({ ...it.fields, id }) : id; };
export const halvesOf = (id) => { const m = model(), it = m?.items.get(id), root = seriesOf(id); return !it ? [] : it.kind !== 'task' || !isRecurring(it.fields) ? [it] : [...m.items.values()].filter((x) => x.kind === 'task' && isRecurring(x.fields) && seriesOf(x.id) === root); };
export const latestOf = (id) => { const l = halvesOf(id); return l.length ? l[l.map((x) => x.fields).indexOf(latestHalf(l.map((x) => x.fields)))].id : id; };
export const itemById = (id) => entryOf(model()?.items.get(id));

/** `ticks`: only the check-offs, not the days `aid` sits out. */
export function doneDays(id, aid = null, ticks = false) {
  const m = model();
  const it = m?.items.get(id);
  if (!it) return [];
  const out = [];
  for (const [date, e] of m.done.get(id) || []) if (doneOn(m, it, date, aid) || (aid && !ticks && it.mode === 'everyone' && e.off.has(aid))) out.push(date);
  return out.sort();
}

// ---------- ticking ----------
export function canTick(e) {
  const m = model();
  if (!m) return false;
  if (e.kind === 'habit') return e.mine && !e.as; // a habit is up to its own people, owners included
  if (e.as) return m.role === 'owner' && (e.mine || !!e.canDo); // an owner on someone else's Today: for them
  if (e.mode === 'everyone') return e.mine; // everyone: each person ticks their own
  if (e.mode === 'rotate') return m.role === 'owner' || e.who.includes(m.me) || e.turn === m.me || helps(e, m.me);
  return e.mine || m.role === 'owner' || helps(e, m.me);
}
/** Members undo only their own check-off; owners anyone's. */
export function canUntick(e) {
  const m = model(), it = m?.items.get(e.id);
  if (it?.kind === 'habit') { if (!canTick(e)) return false; if (it.mode === 'everyone' || it.who.length === 1) return true; }
  if (!it || m.role === 'owner') return !!it;
  if (it.kind === 'task' && single(it)) return doneBy(m, it, e.date).includes(m.me);
  const d = m.done.get(it.id)?.get(e.date) || {}, r = it.mode === 'only' ? d.only : single(it) ? anyRec(it, d) : d.per?.[m.me];
  const w = r?.by && m.owners.has(r.author) && m.people.has(r.by) ? r.by : r?.author; // owner writes keep the doer
  return !w || w === m.me;
}
const doneHooks = new Set();
// A late check-off (up to 2 days) still tells followers.
const recentDay = (d) => d <= todayKey() && d >= addDays(todayKey(), -2);
export function onFamilyDone(fn) { doneHooks.add(fn); return () => doneHooks.delete(fn); }
export const deleteHooks = new Set();
export function onFamilyDeleted(fn) { deleteHooks.add(fn); return () => deleteHooks.delete(fn); }
export const assignHooks = new Set();
export function onFamilyAssigned(fn) { assignHooks.add(fn); return () => assignHooks.delete(fn); }

/** Takes `own`'s name off a task more than one person may have finished; another owner reopens it. */
function takeOff(m, e, own) {
  const d = m.done.get(e.id)?.get(e.date), names = d ? doneBy(m, m.items.get(e.id), e.date) : [];
  const off = names.includes(own) || m.role !== 'owner' ? [own] : names, left = names.filter((a) => !off.includes(a));
  const ops = off.filter((a) => d?.per[a]).map((a) => ({ space: 'done', k: famKey.everyDone(e.id, e.date, a), v: null }));
  // An app before 4.30 reads only the shared record: it goes on to someone who is left.
  const r = d?.any, to = left.length ? d.per[left[0]] : null;
  if (r && off.includes(doerOf(m, d, r))) ops.push({ space: 'done', k: famKey.anyDone(e.id, e.date), v: to ? { ...doneValue(to), by: left[0], ...(r.turn ? { turn: r.turn } : {}), ...(r.cov ? { cov: r.cov } : {}) } : null });
  return { ops, left };
}
/** Asks for a task of an earlier day. Null: closed. */
export const lateWhen = async (e, n, prev = e.n) => (e.kind !== 'task' || e.date >= todayKey() || n < e.target || prev >= e.target ? nowWhen() : askWhen(e.item.title, e.week ? null : e.date));
export const stamp = (when) => ({ at: when.at || fromKey(when.day).getTime(), d: when.day, ...(when.at ? {} : { nt: 1 }) });
export async function setCount(e, n, when = null) {
  { const g = refused(); if (g) return g; }
  const m = model();
  if (!m || !canTick(e)) return false;
  if (n < e.n && !canUntick(e)) { toast('Only the person who checked this off, or an owner, can undo it.', { force: true }); return false; }
  if (e.as && e.mode === 'everyone') return setCountFor(e, e.as, n, { asThem: true, when }); // from their Today: as them
  if (e.date > todayKey()) { toast('You can check this off on the day.', { force: true }); return false; }
  when = when || await lateWhen(e, n);
  if (!when) return false;
  if (e.week && n >= e.target && when.day !== e.date) e = { ...e, date: when.day }; // times a week: it counts on the day it was done
  // From another person's Today: as if that person did it (no thank-you).
  const cov = e.mode === 'rotate' && m.items.get(e.id) ? coverOf(m, m.items.get(e.id), e.date) : null;
  const v = n > 0 ? { n: Math.min(COUNT_MAX, n), ...stamp(when), by: e.as || m.me, ...(e.mode === 'rotate' && e.turn ? { turn: e.turn, ...(cov ? { cov } : {}) } : {}) } : null;
  let op;
  if (e.mode === 'only') op = { space: e.who[0] === m.me ? 'own' : e.who[0], k: famKey.onlyDone(m.hid, e.id, e.date), v };
  else if (e.mode === 'anyone' || e.mode === 'rotate') op = { space: 'done', k: famKey.anyDone(e.id, e.date), v };
  else op = { space: 'done', k: famKey.everyDone(e.id, e.date, m.me), v };
  let ops = [op], left = [];
  // One from when it was only theirs would come back.
  if (e.kind === 'habit' && e.mode === 'everyone' && !v && m.done.get(e.id)?.get(e.date)?.only?.target === m.me) ops.push({ space: 'own', k: famKey.onlyDone(m.hid, e.id, e.date), v: null });
  if (e.kind === 'task' && single(e)) {
    // One of their own beside the shared record, so two who finish it at once both keep their name.
    const own = e.as || m.me;
    if (v) ops.push({ space: 'done', k: famKey.everyDone(e.id, e.date, own), v: { n: v.n, at: v.at, d: v.d, ...(v.nt ? { nt: 1 } : {}), by: own } });
    else ({ ops, left } = takeOff(m, e, own));
  }
  try { await HH.famWrite(ops); } catch (err) { toast(err.message || 'That couldn’t be saved.', { force: true }); return false; }
  if (n >= e.target && e.n < e.target && recentDay(e.date)) for (const fn of doneHooks) { try { fn(e, e.as, { asThem: !!e.as }); } catch { /* never blocks a check-off */ } }
  ctx.rerender();
  if (left.length) toast(`${e.as && e.as !== m.me ? `${personOf(e.as)?.name || 'Their'}’s check-off` : 'Your check-off'} is gone. ${left.map((a) => (a === m.me ? 'You' : personOf(a)?.name || 'Someone')).join(' and ')} did it, too, so it’s still done.`, { force: true });
  return true;
}
export const everyoneRecord = (e, aid) => { const r = model()?.done.get(e.id)?.get(e.date)?.per[aid]; return r ? { n: r.n, at: r.at, ...(r.nt ? { nt: 1 } : {}), ...(r.d ? { d: r.d } : {}) } : null; };
export async function restoreFor(e, aid, rec) {
  const m = model();
  if (!m || m.role !== 'owner' || !rec || e.kind === 'habit') return false;
  try { await HH.famWrite([{ space: 'done', k: famKey.everyDone(e.id, e.date, aid), v: { ...rec, by: aid } }]); } catch { return false; }
  ctx.rerender();
  return true;
}
export async function setCountFor(e, aid, n, { asThem = false, when = null } = {}) {
  { const g = refused(); if (g) return g; }
  const m = model();
  if (!m || m.role !== 'owner' || e.kind === 'habit' || e.mode !== 'everyone' || !e.who.includes(aid) || aid === m.me) return false;
  if (e.date > todayKey()) { toast('You can check this off on the day.', { force: true }); return false; }
  e = entryById(e.id, e.date) || e;
  const prevN = everyoneRecord(e, aid)?.n || 0;
  if (n === prevN || (n <= 0 && prevN <= 0)) return true;
  when = when || await lateWhen(e, n, prevN);
  if (!when) return false;
  if (e.week && n >= e.target && when.day !== e.date) e = { ...e, date: when.day };
  const v = n > 0 ? { n: Math.min(COUNT_MAX, n), ...stamp(when), by: asThem ? aid : m.me } : null;
  try { await HH.famWrite([{ space: 'done', k: famKey.everyDone(e.id, e.date, aid), v }]); } catch (err) { toast(err.message || 'That couldn’t be saved.', { force: true }); return false; }
  if (n >= e.target && prevN < e.target && recentDay(e.date)) for (const fn of doneHooks) { try { fn(e, aid, { asThem }); } catch { } }
  ctx.rerender();
  return true;
}
export function tap(e) {
  const full = e.n >= e.target;
  { const g = refused(); if (g) return g; }
  if (e.kind === 'habit' && e.target > 999) return import('./counterPad.js').then((m) => m.askCount({ name: e.item.name, n: e.n, target: e.target, unit: e.item.goal.unit, k: e.date }, (n) => setCount(e, n)));
  return setCount(e, full ? 0 : e.n + 1);
}

// ---------- saving ----------
export const taskName = (kind, f) => (kind === 'task' ? f.title : f.name);
export const doneValue = (r) => ({ n: r.n, at: r.at, by: r.by || r.author, ...(r.turn ? { turn: r.turn } : {}), ...(r.cov ? { cov: r.cov } : {}), ...(r.did ? { did: r.did } : {}), ...(r.nt ? { nt: 1 } : {}), ...(r.d ? { d: r.d } : {}) });
export const spaceOfEntry = (m, e) => (e.mode === 'only' ? (e.loc === 'own' ? 'own' : e.loc) : 'items');
export const keyOfEntry = (m, e) => (e.mode === 'only' ? famKey.onlyItem(m.hid, e.id) : famKey.item(e.id));
export function valueOf(e) {
  return { kind: e.kind, mode: e.mode, ...(e.mode === 'only' ? {} : { who: [...(e.mode === 'rotate' && e.order ? e.order : e.who)] }), ...(e.rot ? { rot: clone(e.rot) } : {}), ...(e.also && (e.mode === 'anyone' || e.mode === 'rotate') ? { also: e.also === 'all' ? 'all' : [...e.also] } : {}), ...(e.hhSet && (e.mode === 'anyone' || e.mode === 'rotate') ? { hh: true } : {}), ...(e.followers ? { followers: [...e.followers] } : {}), ...(e.since ? { since: { ...e.since } } : {}), ...(e.gaps ? { gaps: clone(e.gaps) } : {}), ...clone(e.item) };
}
const alsoSig = (x) => (x === 'all' ? 'all' : Array.isArray(x) ? [...x].sort().join(',') : '');
export function assignChanged(entry, a) {
  const same = a.who.length === entry.who.length && a.who.every((x) => entry.who.includes(x));
  const order = a.mode === 'rotate' && entry.mode === 'rotate' && a.who.some((x, i) => x !== entry.who[i]);
  return !same || order || (a.who.length > 1 && a.mode !== entry.mode) || alsoSig(a.also) !== alsoSig(entry.also) || (a.hh !== undefined && !!a.hh !== !!entry.hh);
}
/** While a yes waits to be written, saving the task as it looks would lose or double it. */
export function unsettled(m, id) { if (id && (m.raw?.has(id) || m.virtual?.has(id))) throw new Error('Someone just took this task on. Try again in a moment.'); }
export const placeOf = (e) => { const m = model(); unsettled(m, e.id); return { space: spaceOfEntry(m, e), key: keyOfEntry(m, e), value: valueOf(e) }; };
export async function deleteItem(e, { quiet = false } = {}) {
  const m = model();
  if (!m || m.role !== 'owner') return false;
  try { unsettled(m, e.id); } catch (err) { toast(err.message, { force: true }); return false; }
  const space = spaceOfEntry(m, e), key = keyOfEntry(m, e), snap = valueOf(itemById(e.id) || e);
  await HH.famWrite([{ space, k: key, v: null }]);
  for (const fn of deleteHooks) { try { fn(e.id); } catch { } }
  ctx.rerender();
  if (quiet) return true;
  const name = e.item.title || e.item.name;
  toast(`Deleted “${name}” for the family`, {
    action: 'Undo',
    onAction: async () => { await HH.famWrite([{ space, k: key, v: snap }]).catch(() => {}); ctx.rerender(); },
  });
  return true;
}
