// Family items (docs/sync/households-stage2-3.md). Assign to: me → profile item; one other → `only`; 2+ → `anyone` / `rotate` / `everyone`.
import * as HH from './household.js';
import { sortPeople } from './householdOrder.js';
import { getState, update, uid, getExternal, SCHEMA_VERSION } from './store.js';
import { toast, confirmDialog } from './ui.js';
import { todayKey, addDays, fromKey } from './dates.js';
import { endFields, occursOn, isRecurring, isDueOn, habitFirstDay, habitStart, habitTarget, isNoGoal, isWeekly, memberWeek } from './logic.js';
import { ctx } from './ctx.js';
import { refused } from './freshGate.js';
import { turnOf, coverOf } from './turns.js';
import { nowWhen } from './finish.js';
import { askWhen } from './askWhen.js';
import { nextOn, splitAt, startFields } from './taskEdit.js';
import { habitAt, rulesBefore } from './habitRules.js';
export { turnOf, coverOf };
export { followPref, following, setFollow } from './follow.js';
export { history } from './famHistory.js';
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
export const personOf = (aid) => model()?.people.get(aid) || null;

// ---------- Today ----------
const targetOf = (it, k) => (it.kind === 'habit' ? (isNoGoal(it.fields) ? 1 : habitTarget(habitAt(it.fields, k))) : 1);
/** An open item keeps a tick made in the person's account during a move (L1). */
export const anyRec = (it, e) => e.any || (it.also || (it.mode === 'anyone' && it.who.length === 1) ? e.only : null) || null;
export const isFamily = (e) => !!e && (e.mode === 'anyone' || e.mode === 'rotate');
/** Household item: everyone sees it; older let-others-check-off too. */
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
  if (single(it)) return anyRec(it, e)?.n || 0;
  return e.per[as]?.n || 0;
}
export function doneBy(m, it, date) {
  const e = m.done.get(it.id)?.get(date);
  if (!e) return [];
  const target = targetOf(it, date);
  if (it.mode === 'only') return e.only && e.only.n >= target ? [it.who[0]] : [];
  if (single(it)) {
    const r = anyRec(it, e);
    if (!r || r.n < target) return [];
    // `by` is trusted only when an owner wrote the record.
    const first = r.by && m.people.has(r.by) && m.owners.has(r.author) ? r.by : r.author;
    return [first, ...(it.kind === 'task' ? Object.keys(e.per).filter((a) => a !== first && e.per[a].n > 0) : [])];
  }
  return it.who.filter((a) => (e.per[a]?.n || 0) >= target);
}
/** Leaves out the people who sit that day out. */
export function whoOn(m, it, date) {
  const off = it.mode === 'everyone' && m.done.get(it.id)?.get(date)?.off;
  return off?.size ? it.who.filter((a) => !off.has(a)) : it.who;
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
  return r && r.author && m.people.has(r.author) ? r.author : aid;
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
  if (it.kind === 'task') return occursOn(f, k);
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
  const settings = getState().settings;
  for (const it of m.items.values()) {
    const rotate = it.mode === 'rotate';
    const turn = rotate ? turnOf(m, it, k) : null;
    // Take turns: only that day's person has it on Today; the others see it with "you can help".
    const on = whoOn(m, it, k), mine = rotate ? turn === who : on.includes(who);
    if (!on.length) continue;
    const canDo = !mine && ((rotate && it.who.includes(who)) || helps(it, who));
    if (!mine && m.role !== 'owner' && !canDo && !isHousehold(it)) continue;
    if (rotate && !turn) continue;
    const week = it.kind === 'task' && memberWeek(it.fields, k, it.who, who, it.mode === 'everyone', (a) => (d) => doneOn(m, it, d, a));
    if (week?.hidden || !isDue(m, it, k, settings)) continue;
    const target = targetOf(it, k);
    const by = doneBy(m, it, k);
    const n = it.mode === 'only' ? (m.done.get(it.id)?.get(k)?.only?.n || 0) : countFor(m, it, k, who);
    const done = it.mode === 'everyone' ? (mine ? n >= target : by.length >= on.length) : by.length > 0;
    const e = { ...entryBase(it), who: on, n, target, done, doneBy: by, mine, canDo, date: k, ...(week ? { week } : {}), ...(rotate ? { rot: it.rot, turn, order: it.order || it.who } : {}), ...(who !== m.me ? { as: who } : {}) };
    (mine ? out.mine : out.group).push(e);
  }
  return out;
}
const entryBase = (it) => ({ id: it.id, kind: it.kind, mode: it.mode, who: it.who, item: it.fields, loc: it.loc, also: it.also || null, hh: isHousehold(it), hhSet: it.hh === true, followers: it.followers || null });
export function entryById(id, k = todayKey()) {
  const d = dayEntries(k);
  return [...d.mine, ...d.group].find((e) => e.id === id) || null;
}
export const entryOf = (it) => (it ? { ...entryBase(it), rev: it.rev || 0, ...(it.order ? { order: it.order } : {}), ...(it.rot ? { rot: it.rot } : {}) } : null);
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
  if (e.mode === 'rotate') return m.role === 'owner' || e.who.includes(m.me) || helps(e, m.me);
  return e.mine || m.role === 'owner' || helps(e, m.me);
}
/** Members undo only their own check-off; owners anyone's. */
export function canUntick(e) {
  const m = model(), it = m?.items.get(e.id);
  if (it?.kind === 'habit') { if (!canTick(e)) return false; if (it.mode === 'everyone' || it.who.length === 1) return true; }
  if (!it || m.role === 'owner') return !!it;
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
const assignHooks = new Set();
export function onFamilyAssigned(fn) { assignHooks.add(fn); return () => assignHooks.delete(fn); }

/** Asks for a task of an earlier day. Null: closed. */
export const lateWhen = async (e, n, prev = e.n) => (e.kind !== 'task' || e.date >= todayKey() || n < e.target || prev >= e.target ? nowWhen() : askWhen(e.item.title, e.week ? null : e.date));
export const stamp = (when) => ({ at: when.at || fromKey(when.day).getTime(), ...(when.at ? {} : { nt: 1 }) });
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
  const v = n > 0 ? { n: Math.min(9999, n), ...stamp(when), by: e.as || m.me, ...(e.mode === 'rotate' && e.turn ? { turn: e.turn, ...(cov ? { cov } : {}) } : {}) } : null;
  let op;
  if (e.mode === 'only') op = { space: e.who[0] === m.me ? 'own' : e.who[0], k: famKey.onlyDone(m.hid, e.id, e.date), v };
  else if (e.mode === 'anyone' || e.mode === 'rotate') op = { space: 'done', k: famKey.anyDone(e.id, e.date), v };
  else op = { space: 'done', k: famKey.everyDone(e.id, e.date, m.me), v };
  const ops = [op];
  if (e.kind === 'task' && single(e)) {
    // One of their own beside the shared record: two people finishing it at once both keep their name.
    const per = m.done.get(e.id)?.get(e.date)?.per || {}, own = e.as || m.me;
    if (v) ops.push({ space: 'done', k: famKey.everyDone(e.id, e.date, own), v: { n: v.n, at: v.at, ...(v.nt ? { nt: 1 } : {}), by: own } });
    else for (const aid of Object.keys(per)) if (aid === m.me || m.role === 'owner') ops.push({ space: 'done', k: famKey.everyDone(e.id, e.date, aid), v: null });
  }
  try { await HH.famWrite(ops); } catch (err) { toast(err.message || 'That couldn’t be saved.', { force: true }); return false; }
  if (n >= e.target && e.n < e.target && recentDay(e.date)) for (const fn of doneHooks) { try { fn(e, e.as, { asThem: !!e.as }); } catch { /* never blocks a check-off */ } }
  ctx.rerender();
  return true;
}
export const everyoneRecord = (e, aid) => { const r = model()?.done.get(e.id)?.get(e.date)?.per[aid]; return r ? { n: r.n, at: r.at, ...(r.nt ? { nt: 1 } : {}) } : null; };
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
  const v = n > 0 ? { n: Math.min(9999, n), ...stamp(when), by: asThem ? aid : m.me } : null;
  try { await HH.famWrite([{ space: 'done', k: famKey.everyDone(e.id, e.date, aid), v }]); } catch (err) { toast(err.message || 'That couldn’t be saved.', { force: true }); return false; }
  if (n >= e.target && prevN < e.target && recentDay(e.date)) for (const fn of doneHooks) { try { fn(e, aid, { asThem }); } catch { } }
  ctx.rerender();
  return true;
}
export function tap(e) {
  const full = e.n >= e.target;
  { const g = refused(); if (g) return g; }
  return setCount(e, full ? 0 : e.n + 1);
}

// ---------- saving ----------
export const taskName = (kind, f) => (kind === 'task' ? f.title : f.name);
export const doneValue = (r) => ({ n: r.n, at: r.at, by: r.by || r.author, ...(r.turn ? { turn: r.turn } : {}), ...(r.cov ? { cov: r.cov } : {}), ...(r.nt ? { nt: 1 } : {}) });
function cleanFields(kind, data, base = null) {
  const f = clone(data);
  for (const key of ['attachments', 'done', 'doneDates', 'doneAt', 'completedAt', 'doneOn', 'missedDates', 'missed', 'exceptions', 'earlyOf', 'lateOf', 'clearedBefore', 'todayOrder', 'updatedAt', 'bible', 'bibleHistory', 'planOffer', 'archived', 'off', 'was', 'newCategory']) delete f[key];
  // Days skipped (I'm away) stay through later edits.
  const ex = kind === 'task' ? [...new Set([...(base?.exceptions || []), ...(Array.isArray(data.skipDays) ? data.skipDays : [])])] : [];
  delete f.skipDays;
  if (ex.length) f.exceptions = ex.sort().slice(-200);
  if (kind === 'task') for (const key of ['endsOn', 'coverOf', 'clearedBefore']) if (base?.[key] && !(key in f)) f[key] = base[key]; // kept on edit
  f.category = null;
  if (kind === 'habit') { f.reminder = null; delete f.category; delete f.reminderAt; } else { f.reminder = Number.isFinite(f.reminder) ? f.reminder : null; if (data.noRemind === true && f.reminder === null && !(typeof f.reminderAt === 'string' && f.reminderAt)) f.noRemind = true; else delete f.noRemind; f.reminderAt = typeof f.reminderAt === 'string' && /^\d{2}:\d{2}$/.test(f.reminderAt) ? f.reminderAt : null; }
  if (kind === 'task') delete f.warn;
  f.createdAt = base?.createdAt ?? (kind === 'habit' ? habitFirstDay(f) : Date.now());
  f.order = base?.order ?? 0;
  return f;
}
function placeFor(m, id, who, mode, entry = null, also = null) {
  // A hand-off's copy stays in the shared items: everyone's phone holds its check-offs there.
  if (who.length === 1 && (also || (entry?.mode === 'anyone' && !entry.hh))) return { mode: 'anyone', space: 'items', key: famKey.item(id) };
  // An Only item assigned to me stays put while Assign to is untouched.
  if (who.length === 1 && (who[0] !== m.me || (entry?.mode === 'only' && entry.who[0] === m.me))) return { mode: 'only', space: who[0] === m.me ? 'own' : who[0], key: famKey.onlyItem(m.hid, id) };
  return { mode, space: 'items', key: famKey.item(id) };
}
export const spaceOfEntry = (m, e) => (e.mode === 'only' ? (e.loc === 'own' ? 'own' : e.loc) : 'items');
export const keyOfEntry = (m, e) => (e.mode === 'only' ? famKey.onlyItem(m.hid, e.id) : famKey.item(e.id));
export function valueOf(e) {
  return { kind: e.kind, mode: e.mode, ...(e.mode === 'only' ? {} : { who: [...(e.mode === 'rotate' && e.order ? e.order : e.who)] }), ...(e.rot ? { rot: clone(e.rot) } : {}), ...(e.also && (e.mode === 'anyone' || e.mode === 'rotate') ? { also: e.also === 'all' ? 'all' : [...e.also] } : {}), ...(e.hhSet && (e.mode === 'anyone' || e.mode === 'rotate') ? { hh: true } : {}), ...(e.followers ? { followers: [...e.followers] } : {}), ...clone(e.item) };
}
/** `hh`: household item; undefined keeps the entry's own flag (not one implied by helpers). copyId: a new hand-off copy's id.
 * turnsFrom: the day a changed rotation starts. past: a changed goal or repeat counts for past days, too. before: the habit it was. quiet: this writes a yes (famHandOff.js settleYes): the people added already know. */
export async function saveItem({ entry = null, kind, data, who, mode = 'everyone', also, hh, open = false, followers, copyId = null, turnsFrom = todayKey(), quiet = false, past = null, before = entry?.item || null }) {
  const m = model();
  if (!m || m.role !== 'owner') throw new Error('Only owners can change family items.');
  if (!quiet) unsettled(m, entry?.id);
  const people = who.filter((a) => m.people.has(a));
  if (!people.length) throw new Error('Choose at least one person.');
  // Finished, then made to repeat: the repeat is an item of its own (taskEdit.js for own tasks).
  const once = entry && kind === 'task' && !isRecurring(entry.item) ? entry.item.date : null, wasDone = once && doneDays(entry.id).includes(once);
  const apart = wasDone && isRecurring(data) && !(once === todayKey() && occursOn({ ...data, exceptions: [] }, once));
  // So is a changed repeat; the old one ends and keeps its days.
  const doneNow = past === false && entry ? doneDays(entry.id) : [];
  const split = past === false && entry && kind === 'task' && !apart ? splitAt(entry.item, { ...entry.item, ...data, clearedBefore: entry.item.clearedBefore }, todayKey(), doneNow.includes(todayKey())) : null;
  const id = (apart || split ? null : entry?.id) || copyId || uid();
  if (mode === 'rotate' && (kind !== 'task' || people.length < 2)) mode = 'everyone';
  let helpers = also === undefined ? (open ? 'all' : null) : also;
  if (helpers !== 'all') helpers = Array.isArray(helpers) ? [...new Set(helpers.filter((a) => m.people.has(a) && !people.includes(a)))] : null;
  if (Array.isArray(helpers) && !helpers.length) helpers = null;
  if (people.length >= 2 && mode === 'everyone') helpers = null;
  const sep = people.length >= 2 && mode === 'everyone';
  const hhFlag = !sep && (hh === undefined ? !!entry?.hhSet : !!hh), shared = hhFlag || !!helpers;
  const place = placeFor(m, id, people, mode, entry, helpers || shared || !!copyId);
  const fields = { ...cleanFields(kind, data, entry?.item || null), id };
  if (apart) Object.assign(fields, startFields(fields, once >= todayKey() ? addDays(once, 1) : todayKey()));
  if (split) {
    fields.exceptions = (fields.exceptions || []).filter((d) => d >= split);
    if (!fields.exceptions.length) delete fields.exceptions;
    if (isRecurring(fields)) { delete fields.clearedBefore; Object.assign(fields, startFields(fields, split)); } else if (fields.date === entry.item.date && fields.date < split) fields.date = nextOn(entry.item, split);
  }
  if (kind === 'habit' && before) { const was = past ? undefined : rulesBefore(before, fields, todayKey()); if (was) fields.was = was; }
  const fol = followers === undefined ? entry?.followers || null : [...new Set(followers.filter((a) => m.owners.has(a)))];
  // Take turns start on the task's start day (new) or today (people / order edited).
  let rot = null, whoOut = people;
  if (place.mode === 'rotate') {
    const prev = entry?.mode === 'rotate' ? entry.rot : null;
    const prevOrder = entry?.mode === 'rotate' ? entry.order || entry.who : [];
    const sameOrder = !!prev && entry.who.length === people.length && entry.who.every((a, i) => a === people[i]);
    if (sameOrder) { rot = { ...prev, from: prev.from }; whoOut = prevOrder; }
    else {
      const from = entry ? turnsFrom : (typeof data.date === 'string' ? data.date : todayKey());
      // Days before the new start keep their turns (`prev`).
      const keep = prev && entry.mode === 'rotate' ? [...(prev.prev || []), { from: prev.from, who: prevOrder }].filter((x) => x.from < from).slice(-6) : [];
      const sw = Object.entries(prev?.swaps || {}).filter(([d, a]) => d >= from && people.includes(a));
      rot = { from, ...(keep.length ? { prev: keep } : {}), ...(sw.length ? { swaps: Object.fromEntries(sw) } : {}) };
    }
  }
  if (split && place.mode === 'rotate') {
    const turn = entry.mode === 'rotate' ? turnOf(m, m.items.get(entry.id), nextOn(entry.item, split)) : null, i = Math.max(0, people.indexOf(turn));
    rot = { from: split }; whoOut = [...people.slice(i), ...people.slice(0, i)];
  }
  const value = { kind, mode: place.mode, ...(place.mode === 'only' ? {} : { who: whoOut }), ...(rot ? { rot } : {}), ...(helpers ? { also: helpers } : {}), ...(hhFlag && place.mode !== 'only' ? { hh: true } : {}), ...(fol ? { followers: fol } : {}), ...fields };
  const n = HH.famNorm(place.key, value, SCHEMA_VERSION);
  if (!n.ok) throw new Error('That item couldn’t be saved. Check its fields.');
  const ops = [{ space: place.space, k: place.key, v: n.v }];
  const moved = !!entry && !apart && !split && (spaceOfEntry(m, entry) !== place.space || keyOfEntry(m, entry) !== place.key);
  const undo = [];
  if (moved) {
    ops.push({ space: spaceOfEntry(m, entry), k: keyOfEntry(m, entry), v: null });
    undo.push({ space: spaceOfEntry(m, entry), k: keyOfEntry(m, entry), v: valueOf(entry) }, { space: place.space, k: place.key, v: null });
  }
  // Household on a one-person item moves it between that person's account and the shared items.
  const isOpen = place.mode !== 'only';
  const toggled = !!entry && moved && people.length === 1 && entry.who.length === 1 && entry.who[0] === people[0] && (entry.mode === 'only') !== (place.mode === 'only');
  if (toggled) {
    const name = taskName(kind, data);
    const ok = await confirmDialog(isOpen ? `Make “${name}” a household ${kind}?` : `Make “${name}” only for the person it’s assigned to?`,
      isOpen ? 'Everyone in the household will see it, and the people you picked can check it off. Past check-offs come with it.' : 'It moves back to the person it’s assigned to, and the others stop seeing it. Past check-offs come with it.',
      { ok: 'Move' });
    if (!ok) return null;
    // One move of an item at a time: a later one bails.
    if (movingNow.has(entry.id)) { toast(`“${name}” is already being moved.`, { force: true }); return null; }
    movingNow.add(entry.id);
  }
  try {
  if (toggled) {
    const name = taskName(kind, data);
    // Check-offs move, so an un-tick can't fall back to the source.
    const srcSpace = spaceOfEntry(m, entry);
    // From the latest state: a check-off just taken off elsewhere must not be carried.
    try { const S = await import('./sync.js'); await Promise.race([S.syncNow(), new Promise((r) => setTimeout(r, 5000))]); } catch { /* offline: this device's copy */ }
    const fresh = model() || m;
    // Already moved meanwhile: nothing to do twice.
    const now = itemById(entry.id);
    if (!now || spaceOfEntry(fresh, now) !== spaceOfEntry(m, entry) || keyOfEntry(fresh, now) !== keyOfEntry(m, entry)) {
      toast(now ? `“${name}” was just changed. Open it again to edit it.` : `“${name}” was deleted meanwhile.`, { force: true });
      return null;
    }
    for (const [date, e] of fresh.done.get(entry.id) || []) {
      if (entry.mode === 'only' && e.only) {
        const k = famKey.anyDone(id, date), was = { n: e.only.n, at: e.only.at, by: e.only.author && m.people.has(e.only.author) ? e.only.author : m.me };
        const sk = famKey.onlyDone(m.hid, entry.id, date);
        ops.push({ space: 'done', k, v: was }, { space: srcSpace, k: sk, v: null });
        undo.push({ space: 'done', k, v: null }, { space: srcSpace, k: sk, v: { n: e.only.n, at: e.only.at, by: was.by } });
      } else if (entry.mode === 'anyone' && e.any && place.mode === 'only') {
        const k = famKey.onlyDone(m.hid, id, date), space = people[0] === m.me ? 'own' : people[0];
        const was = { n: e.any.n, at: e.any.at, by: e.any.by && m.people.has(e.any.by) ? e.any.by : e.any.author || m.me };
        const sk = famKey.anyDone(entry.id, date);
        ops.push({ space, k, v: was }, { space: 'done', k: sk, v: null });
        undo.push({ space, k, v: null }, { space: 'done', k: sk, v: { ...was, ...(e.any.turn ? { turn: e.any.turn } : {}) } });
      }
    }
  }
  if (moved && !toggled && entry.mode === 'only' && place.mode === 'only' && entry.who[0] !== people[0]) {
    const src = spaceOfEntry(m, entry), dst = people[0] === m.me ? 'own' : people[0];
    for (const [date, e] of m.done.get(entry.id) || []) {
      if (!e.only) continue;
      const k = famKey.onlyDone(m.hid, id, date);
      ops.push({ space: dst, k, v: { n: e.only.n, at: e.only.at, by: e.only.by || entry.who[0] } }, { space: src, k, v: null });
    }
  }
  const carry = (from, to) => {
    const e = m.done.get(entry.id).get(from), put = (space, at, r) => ops.push({ space, k: at(id, to), v: doneValue(r) }, { space, k: at(entry.id, from), v: null });
    if (e.any) put('done', famKey.anyDone, e.any);
    if (e.only) put(spaceOfEntry(m, entry), (i, d) => famKey.onlyDone(m.hid, i, d), e.only);
    for (const [aid, r] of Object.entries(e.per)) put('done', (i, d) => famKey.everyDone(i, d, aid), r);
  };
  if (wasDone && !moved && !isRecurring(data) && fields.date !== once) carry(once, fields.date);
  if (split) {
    ops.push({ space: spaceOfEntry(m, entry), k: keyOfEntry(m, entry), v: { ...valueOf(entry), ...endFields(entry.item, split) } });
    if (place.mode === entry.mode) for (const d of m.done.get(entry.id)?.keys() || []) if (d >= split) carry(d, d);
  }
  await HH.famWrite(ops);
  if (split && Number.isFinite(getState().settings.hhAnyOrder?.[entry.id])) update((s) => { s.settings.hhAnyOrder[id] = s.settings.hhAnyOrder[entry.id]; });
  } finally { if (toggled) movingNow.delete(entry.id); }
  ctx.rerender();
  const added = people.filter((a) => a !== m.me && !(entry?.who || []).includes(a));
  if (added.length && !quiet) for (const fn of assignHooks) { try { fn({ id, kind, title: taskName(kind, data), who: added, time: kind === 'task' ? data.time || null : data.target || null }); } catch { /* never blocks a save */ } }
  if (toggled) {
    const name = taskName(kind, data);
    toast(isOpen ? `“${name}” is now a household ${kind}` : `“${name}” is back to its assigned person`, {
      action: 'Undo',
      onAction: async () => { try { await HH.famWrite(undo); } catch { toast('Couldn’t undo the move', { force: true }); } ctx.rerender(); },
    });
  }
  return id;
}
const movingNow = new Set();
const alsoSig = (x) => (x === 'all' ? 'all' : Array.isArray(x) ? [...x].sort().join(',') : '');
export function assignChanged(entry, a) {
  const same = a.who.length === entry.who.length && a.who.every((x) => entry.who.includes(x));
  const order = a.mode === 'rotate' && entry.mode === 'rotate' && a.who.some((x, i) => x !== entry.who[i]);
  return !same || order || (a.who.length > 1 && a.mode !== entry.mode) || alsoSig(a.also) !== alsoSig(entry.also) || (a.hh !== undefined && !!a.hh !== !!entry.hh);
}
/** What is shown isn't stored yet while a yes waits to be written: saving it as it looks would lose or double the task. */
function unsettled(m, id) { if (id && (m.raw?.has(id) || m.virtual?.has(id))) throw new Error('Someone just took this task on. Try again in a moment.'); }
export const placeOf = (e) => { const m = model(); unsettled(m, e.id); return { space: spaceOfEntry(m, e), key: keyOfEntry(m, e), value: valueOf(e) }; };
export async function deleteItem(e, { quiet = false } = {}) {
  const m = model();
  if (!m || m.role !== 'owner') return false;
  try { unsettled(m, e.id); } catch (err) { toast(err.message, { force: true }); return false; }
  const space = spaceOfEntry(m, e), key = keyOfEntry(m, e), snap = valueOf(e);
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
