// Family items (docs/sync/households-stage2-3.md, households-2x.md); data layer: js/household.js. Assign to: me → a profile item;
// one other → `only` (their account); 2+ or helpers → the items space: `anyone` / `rotate` (one check) or `everyone`.
import * as HH from './household.js';
import { sortPeople } from './householdOrder.js';
import { getState, update, uid, getExternal, SCHEMA_VERSION } from './store.js';
import { toast, confirmDialog } from './ui.js';
import { todayKey, addDays } from './dates.js';
import { occursOn, isRecurring, isDueOn, habitStart, habitTarget, isNoGoal, isWeekly } from './logic.js';
import { ctx } from './ctx.js';
import { refused } from './freshGate.js';
import { turnOf, coverOf } from './turns.js';
export { turnOf, coverOf };
export { followPref, following, setFollow } from './follow.js';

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
const targetOf = (it) => (it.kind === 'habit' ? (it.fields.goal?.type === 'none' ? 1 : habitTarget(it.fields)) : 1);
/** An open item keeps a tick made in the person's account during a move (L1). */
const anyRec = (it, e) => e.any || (it.also || (it.mode === 'anyone' && it.who.length === 1) ? e.only : null) || null;
export const isFamily = (e) => !!e && (e.mode === 'anyone' || e.mode === 'rotate');
/** Household item: everyone sees it; older let-others-check-off items count. */
export const isHousehold = (it) => !!it && (it.mode === 'anyone' || it.mode === 'rotate') && (it.hh === true || !!it.also);
export function helps(it, aid) {
  if (!it || !aid || !(it.mode === 'anyone' || it.mode === 'rotate') || it.who.includes(aid)) return false;
  return it.also === 'all' || (Array.isArray(it.also) && it.also.includes(aid));
}
const single = (it) => it.mode === 'anyone' || it.mode === 'rotate';
function countFor(m, it, date, as = m.me) {
  const e = m.done.get(it.id)?.get(date);
  if (!e) return 0;
  if (it.mode === 'only') return e.only?.n || 0;
  if (single(it)) return anyRec(it, e)?.n || 0;
  return e.per[as]?.n || 0;
}
function doneBy(m, it, date) {
  const e = m.done.get(it.id)?.get(date);
  if (!e) return [];
  const target = targetOf(it);
  if (it.mode === 'only') return e.only && e.only.n >= target ? [it.who[0]] : [];
  if (single(it)) {
    const r = anyRec(it, e);
    if (!r || r.n < target) return [];
    // `by` is trusted only when an owner wrote the record (M1).
    return [r.by && m.people.has(r.by) && m.owners.has(r.author) ? r.by : r.author];
  }
  return it.who.filter((a) => (e.per[a]?.n || 0) >= target);
}
function writerOf(m, it, e, aid) {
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
  const atOf = (aid) => (it.mode === 'only' ? rec?.only?.at : single(it) ? anyRec(it, rec || {})?.at : rec?.per[aid]?.at);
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
    const mine = rotate ? turn === who : it.who.includes(who);
    const canDo = !mine && ((rotate && it.who.includes(who)) || helps(it, who));
    if (!mine && m.role !== 'owner' && !canDo && !isHousehold(it)) continue;
    if (rotate && !turn) continue;
    if (!isDue(m, it, k, settings)) continue;
    const target = targetOf(it);
    const by = doneBy(m, it, k);
    const n = it.mode === 'only' ? (m.done.get(it.id)?.get(k)?.only?.n || 0) : countFor(m, it, k, who);
    const done = it.mode === 'everyone' ? (mine ? n >= target : by.length === it.who.length) : by.length > 0;
    const e = { id: it.id, kind: it.kind, mode: it.mode, who: it.who, item: it.fields, loc: it.loc, also: it.also || null, hh: isHousehold(it), hhSet: it.hh === true, followers: it.followers || null, n, target, done, doneBy: by, mine, canDo, date: k, ...(rotate ? { rot: it.rot, turn, order: it.order || it.who } : {}), ...(who !== m.me ? { as: who } : {}) };
    (mine ? out.mine : out.group).push(e);
  }
  return out;
}
export function entryById(id, k = todayKey()) {
  const d = dayEntries(k);
  return [...d.mine, ...d.group].find((e) => e.id === id) || null;
}
export function itemById(id) {
  const m = model();
  const it = m?.items.get(id);
  return it ? { id: it.id, kind: it.kind, mode: it.mode, who: it.who, item: it.fields, loc: it.loc, also: it.also || null, hh: isHousehold(it), hhSet: it.hh === true, followers: it.followers || null, rev: it.rev || 0, ...(it.order ? { order: it.order } : {}), ...(it.rot ? { rot: it.rot } : {}) } : null;
}

export function doneDays(id, aid = null) {
  const m = model();
  const it = m?.items.get(id);
  if (!it) return [];
  const out = [];
  for (const [date] of m.done.get(id) || []) {
    const by = doneBy(m, it, date);
    if (it.mode === 'everyone' ? (aid ? by.includes(aid) : by.length === it.who.length) : by.length > 0) out.push(date);
  }
  return out.sort();
}

// ---------- history (1.47.0, #168) ----------
export function history() {
  const m = model();
  if (!m) return null;
  const owner = m.role === 'owner';
  const nameOf = (aid) => m.people.get(aid)?.name || 'Someone';
  const out = [];
  for (const [id, days] of m.done) {
    const it = m.items.get(id);
    if (it && !owner && !it.who.includes(m.me) && !isHousehold(it)) continue;
    for (const [k, e] of days) {
      const add = (aid, at, turn = null, cov = null) => out.push({ id, k, at: Number.isFinite(at) ? at : 0, aid, name: nameOf(aid), title: it ? taskName(it.kind, it.fields) : '', kind: it?.kind || null, deleted: !it, ...(turn ? { turn, turnName: nameOf(turn) } : {}), ...(cov ? { cov } : {}) });
      if (it) {
        for (const aid of doneBy(m, it, k)) {
          add(aid, it.mode === 'only' ? e.only?.at : single(it) ? anyRec(it, e)?.at : e.per[aid]?.at, it.mode === 'rotate' ? turnOf(m, it, k) : null, coverOf(m, it, k));
          if (it.mode === 'anyone' && it.who.length && !it.who.includes(aid)) out[out.length - 1].help = [...it.who]; // a helper did the assignees' task
          const by = writerOf(m, it, e, aid);
          if (by !== aid) out[out.length - 1].by = by; // an owner checked it off for this person (the thank-you goes to the owner)
        }
        continue;
      }
      // Item gone: the records say who did it; an `only` record is skipped when an `any` one exists that day.
      if (e.any) { const aid = e.any.by && m.people.has(e.any.by) && m.owners.has(e.any.author) ? e.any.by : e.any.author; if (owner || aid === m.me) add(aid, e.any.at, e.any.turn || null, e.any.cov || null); }
      if (e.only && !e.any) { const who = e.only.target || e.only.author; if (owner || who === m.me) add(who, e.only.at); }
      for (const [aid, r] of Object.entries(e.per)) if (r.n > 0 && (owner || aid === m.me)) add(aid, r.at);
    }
  }
  return out.sort((a, b) => b.at - a.at || (a.title || '').localeCompare(b.title || ''));
}

// ---------- ticking ----------
export function canTick(e) {
  const m = model();
  if (!m) return false;
  if (e.as) return m.role === 'owner' && (e.mine || !!e.canDo); // an owner on someone else's Today: for them (an Everyone item: through setCountFor)
  if (e.mode === 'everyone') return e.mine; // everyone: each person ticks their own
  if (e.mode === 'rotate') return m.role === 'owner' || e.who.includes(m.me) || helps(e, m.me);
  return e.mine || m.role === 'owner' || helps(e, m.me);
}
/** Members undo only their own check-off; owners anyone's. */
export function canUntick(e) {
  const m = model(), it = m?.items.get(e.id);
  if (!it || m.role === 'owner') return !!it;
  const d = m.done.get(it.id)?.get(e.date) || {}, r = it.mode === 'only' ? d.only : single(it) ? anyRec(it, d) : d.per?.[m.me];
  const w = r?.by && m.owners.has(r.author) && m.people.has(r.by) ? r.by : r?.author; // an owner's write keeps who did it (moves, as them)
  return !w || w === m.me;
}
const doneHooks = new Set();
// A late check-off (up to 2 days) still tells followers.
const recentDay = (d) => d <= todayKey() && d >= addDays(todayKey(), -2);
export function onFamilyDone(fn) { doneHooks.add(fn); return () => doneHooks.delete(fn); }
const deleteHooks = new Set();
export function onFamilyDeleted(fn) { deleteHooks.add(fn); return () => deleteHooks.delete(fn); }
const assignHooks = new Set();
export function onFamilyAssigned(fn) { assignHooks.add(fn); return () => assignHooks.delete(fn); }

export async function setCount(e, n) {
  { const g = refused(); if (g) return g; }
  const m = model();
  if (!m || !canTick(e)) return false;
  if (n < e.n && !canUntick(e)) { toast('Only the person who checked this off, or an owner, can undo it.', { force: true }); return false; }
  if (e.as && e.mode === 'everyone') return setCountFor(e, e.as, n, { asThem: true }); // from their Today: as them (#169; 2.4.1)
  if (e.date > todayKey()) { toast('You can check this off on the day.', { force: true }); return false; }
  // Checked off from another person's Today: as if that person did it (no thank-you, no "did it for you").
  const cov = e.mode === 'rotate' && m.items.get(e.id) ? coverOf(m, m.items.get(e.id), e.date) : null;
  const v = n > 0 ? { n: Math.min(9999, n), at: Date.now(), by: e.as || m.me, ...(e.mode === 'rotate' && e.turn ? { turn: e.turn, ...(cov ? { cov } : {}) } : {}) } : null;
  let op;
  if (e.mode === 'only') op = { space: e.who[0] === m.me ? 'own' : e.who[0], k: famKey.onlyDone(m.hid, e.id, e.date), v };
  else if (e.mode === 'anyone' || e.mode === 'rotate') op = { space: 'done', k: famKey.anyDone(e.id, e.date), v };
  else op = { space: 'done', k: famKey.everyDone(e.id, e.date, m.me), v };
  try { await HH.famWrite([op]); } catch (err) { toast(err.message || 'That couldn’t be saved.', { force: true }); return false; }
  if (n >= e.target && e.n < e.target && recentDay(e.date)) for (const fn of doneHooks) { try { fn(e, e.as, { asThem: !!e.as }); } catch { /* never blocks a check-off */ } }
  ctx.rerender();
  return true;
}
export const everyoneRecord = (e, aid) => { const r = model()?.done.get(e.id)?.get(e.date)?.per[aid]; return r ? { n: r.n, at: r.at } : null; };
export async function restoreFor(e, aid, rec) {
  const m = model();
  if (!m || m.role !== 'owner' || !rec) return false;
  try { await HH.famWrite([{ space: 'done', k: famKey.everyDone(e.id, e.date, aid), v: { n: rec.n, at: rec.at, by: aid } }]); } catch { return false; }
  ctx.rerender();
  return true;
}
export async function setCountFor(e, aid, n, { asThem = false } = {}) {
  { const g = refused(); if (g) return g; }
  const m = model();
  if (!m || m.role !== 'owner' || e.mode !== 'everyone' || !e.who.includes(aid) || aid === m.me) return false;
  if (e.date > todayKey()) { toast('You can check this off on the day.', { force: true }); return false; }
  e = entryById(e.id, e.date) || e;
  const prevN = everyoneRecord(e, aid)?.n || 0;
  if (n === prevN || (n <= 0 && prevN <= 0)) return true;
  const v = n > 0 ? { n: Math.min(9999, n), at: Date.now(), by: asThem ? aid : m.me } : null; // one tap adds one, like the person's own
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
function cleanFields(kind, data, base = null) {
  const f = clone(data);
  for (const key of ['attachments', 'done', 'doneDates', 'doneAt', 'completedAt', 'doneOn', 'missedDates', 'missed', 'exceptions', 'earlyOf', 'lateOf', 'clearedBefore', 'todayOrder', 'updatedAt', 'bible', 'bibleHistory', 'planOffer', 'archived', 'newCategory']) delete f[key];
  // Days skipped (I'm away) stay through later edits.
  const ex = kind === 'task' ? [...new Set([...(base?.exceptions || []), ...(Array.isArray(data.skipDays) ? data.skipDays : [])])] : [];
  delete f.skipDays;
  if (ex.length) f.exceptions = ex.sort().slice(-200);
  if (kind === 'task' && base?.endsOn && !f.endsOn) f.endsOn = base.endsOn; // an ended series stays ended through edits
  f.category = null;
  if (kind === 'habit') { f.reminder = null; delete f.category; delete f.reminderAt; } else { f.reminder = Number.isFinite(f.reminder) ? f.reminder : null; if (data.noRemind === true && f.reminder === null && !(typeof f.reminderAt === 'string' && f.reminderAt)) f.noRemind = true; else delete f.noRemind; f.reminder = Number.isFinite(f.reminder) ? f.reminder : null; f.reminderAt = typeof f.reminderAt === 'string' && /^\d{2}:\d{2}$/.test(f.reminderAt) ? f.reminderAt : null; }
  if (kind === 'task') delete f.warn;
  f.createdAt = base?.createdAt ?? (kind === 'habit' ? todayKey() : Date.now());
  f.order = base?.order ?? 0;
  return f;
}
function placeFor(m, id, who, mode, entry = null, also = null) {
  if (also && who.length === 1) return { mode: 'anyone', space: 'items', key: famKey.item(id) };
  // An Only item already assigned to the current user stays where it is while Assign to is untouched (L5).
  if (who.length === 1 && (who[0] !== m.me || (entry?.mode === 'only' && entry.who[0] === m.me))) return { mode: 'only', space: who[0] === m.me ? 'own' : who[0], key: famKey.onlyItem(m.hid, id) };
  return { mode, space: 'items', key: famKey.item(id) };
}
const spaceOfEntry = (m, e) => (e.mode === 'only' ? (e.loc === 'own' ? 'own' : e.loc) : 'items');
const keyOfEntry = (m, e) => (e.mode === 'only' ? famKey.onlyItem(m.hid, e.id) : famKey.item(e.id));
function valueOf(e) {
  return { kind: e.kind, mode: e.mode, ...(e.mode === 'only' ? {} : { who: [...(e.mode === 'rotate' && e.order ? e.order : e.who)] }), ...(e.rot ? { rot: clone(e.rot) } : {}), ...(e.also && (e.mode === 'anyone' || e.mode === 'rotate') ? { also: e.also === 'all' ? 'all' : [...e.also] } : {}), ...(e.hhSet && (e.mode === 'anyone' || e.mode === 'rotate') ? { hh: true } : {}), ...(e.followers ? { followers: [...e.followers] } : {}), ...clone(e.item) };
}
/** `hh`: household item; undefined keeps the entry's own flag (not one implied by helpers). */
export async function saveItem({ entry = null, kind, data, who, mode = 'everyone', also, hh, open = false, followers }) {
  const m = model();
  if (!m || m.role !== 'owner') throw new Error('Only owners can change family items.');
  const people = who.filter((a) => m.people.has(a));
  if (!people.length) throw new Error('Choose at least one person.');
  const id = entry?.id || uid();
  if (mode === 'rotate' && (kind !== 'task' || people.length < 2)) mode = 'everyone';
  let helpers = also === undefined ? (open ? 'all' : null) : also;
  if (helpers !== 'all') helpers = Array.isArray(helpers) ? [...new Set(helpers.filter((a) => m.people.has(a) && !people.includes(a)))] : null;
  if (Array.isArray(helpers) && !helpers.length) helpers = null;
  if (people.length >= 2 && mode === 'everyone') helpers = null;
  const sep = people.length >= 2 && mode === 'everyone';
  const hhFlag = !sep && (hh === undefined ? !!entry?.hhSet : !!hh), shared = hhFlag || !!helpers;
  const place = placeFor(m, id, people, mode, entry, helpers || shared);
  const fields = { ...cleanFields(kind, data, entry?.item || null), id };
  const fol = followers === undefined ? entry?.followers || null : [...new Set(followers.filter((a) => m.owners.has(a)))];
  // Take turns start on the task's start day (new) or today (people / order edited).
  let rot = null, whoOut = people;
  if (place.mode === 'rotate') {
    const prev = entry?.mode === 'rotate' ? entry.rot : null;
    const prevOrder = entry?.mode === 'rotate' ? entry.order || entry.who : [];
    const sameOrder = !!prev && entry.who.length === people.length && entry.who.every((a, i) => a === people[i]);
        if (sameOrder) { rot = { ...prev, from: prev.from }; whoOut = prevOrder; }
    else {
      const from = entry ? todayKey() : (typeof data.date === 'string' ? data.date : todayKey());
      // Days before the new start keep the turns they had: the old rotation is kept as `prev`.
      const keep = prev && entry.mode === 'rotate' ? [...(prev.prev || []), { from: prev.from, who: prevOrder }].filter((x) => x.from < from).slice(-6) : [];
      const sw = Object.entries(prev?.swaps || {}).filter(([d, a]) => d >= from && people.includes(a));
      rot = { from, ...(keep.length ? { prev: keep } : {}), ...(sw.length ? { swaps: Object.fromEntries(sw) } : {}) };
    }
  }
  const value = { kind, mode: place.mode, ...(place.mode === 'only' ? {} : { who: whoOut }), ...(rot ? { rot } : {}), ...(helpers ? { also: helpers } : {}), ...(hhFlag && place.mode !== 'only' ? { hh: true } : {}), ...(fol ? { followers: fol } : {}), ...fields };
  const n = HH.famNorm(place.key, value, SCHEMA_VERSION);
  if (!n.ok) throw new Error('That item couldn’t be saved. Check its fields.');
  const ops = [{ space: place.space, k: place.key, v: n.v }];
  const moved = !!entry && (spaceOfEntry(m, entry) !== place.space || keyOfEntry(m, entry) !== place.key);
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
    // Check-offs MOVE (Undo restores them), so an un-tick can't fall back to the source.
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
  // From one person to another: its past check-offs go with it.
  if (moved && !toggled && entry.mode === 'only' && place.mode === 'only' && entry.who[0] !== people[0]) {
    const src = spaceOfEntry(m, entry), dst = people[0] === m.me ? 'own' : people[0];
    for (const [date, e] of m.done.get(entry.id) || []) {
      if (!e.only) continue;
      const k = famKey.onlyDone(m.hid, id, date);
      ops.push({ space: dst, k, v: { n: e.only.n, at: e.only.at, by: e.only.by || entry.who[0] } }, { space: src, k, v: null });
    }
  }
  await HH.famWrite(ops);
  } finally { if (toggled) movingNow.delete(entry.id); }
  ctx.rerender();
  const added = people.filter((a) => a !== m.me && !(entry?.who || []).includes(a));
  if (added.length) for (const fn of assignHooks) { try { fn({ id, kind, title: taskName(kind, data), who: added, time: kind === 'task' ? data.time || null : data.target || null }); } catch { /* never blocks a save */ } }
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
export const placeOf = (e) => { const m = model(); return { space: spaceOfEntry(m, e), key: keyOfEntry(m, e), value: valueOf(e) }; };
export async function deleteItem(e) {
  const m = model();
  if (!m || m.role !== 'owner') return false;
  const space = spaceOfEntry(m, e), key = keyOfEntry(m, e), snap = valueOf(e);
  await HH.famWrite([{ space, k: key, v: null }]);
  for (const fn of deleteHooks) { try { fn(e.id); } catch { } }
  ctx.rerender();
  const name = e.item.title || e.item.name;
  toast(`Deleted “${name}” for the family`, {
    action: 'Undo',
    onAction: async () => { await HH.famWrite([{ space, k: key, v: snap }]).catch(() => {}); ctx.rerender(); },
  });
  return true;
}

// ---------- moving between the profile and the family ----------
const taskName = (kind, f) => (kind === 'task' ? f.title : f.name);
/** Move a personal item to the family (owners), with Undo; the personal one is archived (its history stays). */
export async function moveToFamily({ kind, personalId, data, who, mode, also, hh, open = false, followers }) {
  const st = getState();
  const list = kind === 'task' ? st.tasks : st.habits;
  const orig = list.find((x) => x.id === personalId);
  if (!orig) return false;
  const name = taskName(kind, data);
  const ok = await confirmDialog(`Move “${name}” to the family?`,
    kind === 'habit'
      ? 'It moves out of your own list and is shared as you chose. Its past check-offs come with it, so the people it’s shared with see them too.'
      : 'It moves out of your own list and is shared as you chose. Its past check-offs come with it, so the people it’s shared with see them too.',
    { ok: 'Move' });
  if (!ok) return false;
  const snap = clone(orig);
  const index = list.indexOf(orig);
  let id;
  try { id = await saveItem({ entry: null, kind, data, who, mode, also, hh, open, followers }); if (!id) return false; } catch (e) { toast(e.message, { force: true }); return false; }
  // Its check-offs come with it: the current user's own.
  const carried = await carryOwnDone(kind, orig, id);
  update((s) => {
    const x = (kind === 'task' ? s.tasks : s.habits).find((y) => y.id === personalId);
    if (x) { x.archived = true; if (kind === 'task') x.archivedOn = todayKey(); x.updatedAt = Date.now(); }
  });
  toast(`Moved “${name}” to the family`, {
    action: 'Undo',
    onAction: async () => {
      const e = itemById(id);
      if (e) await HH.famWrite([{ space: spaceOfEntry(model(), e), k: keyOfEntry(model(), e), v: null }, ...carried.map((k) => ({ space: 'done', k, v: null }))]).catch(() => {});
      update((s) => {
        const x = (kind === 'task' ? s.tasks : s.habits).find((y) => y.id === personalId);
        if (x) { x.archived = !!snap.archived; if (kind === 'task') { if (snap.archived) x.archivedOn = snap.archivedOn; else delete x.archivedOn; } x.updatedAt = Date.now(); }
        if (!x && kind === 'task') s.tasks.splice(Math.min(index, s.tasks.length), 0, snap);
      });
      ctx.rerender();
    },
  });
  return true;
}
const CARRY_MAX = 120;
function ownDoneDays(kind, x) {
  const out = {};
  if (kind === 'task') {
    if (isRecurring(x)) for (const d of Object.keys(x.doneDates || {})) { if (x.doneDates[d]) out[d] = { n: 1, at: x.doneAt?.[d] || Date.now() }; }
    else if (x.done) out[x.doneOn || x.date] = { n: 1, at: x.completedAt || Date.now() };
  } else {
    const logs = getState().logs[x.id] || {};
    for (const [d, raw] of Object.entries(logs)) { const n = Math.min(9999, Math.round(Number(raw))); if (Number.isFinite(n) && n >= 1) out[d] = { n, at: x.doneAt?.[d] || Date.now() }; }
  }
  return Object.fromEntries(Object.entries(out).filter(([d]) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, CARRY_MAX));
}
async function carryOwnDone(kind, orig, id) {
  const m = model(), e = itemById(id);
  if (!m || !e) return [];
  const days = ownDoneDays(kind, orig);
  let keyOf = null;
  if (e.mode === 'anyone' || e.mode === 'rotate') keyOf = (d) => famKey.anyDone(id, d);
  else if (e.mode === 'everyone' && e.who.includes(m.me)) keyOf = (d) => famKey.everyDone(id, d, m.me);
  if (!keyOf || !Object.keys(days).length) return [];
  const ops = Object.entries(days).map(([d, r]) => ({ space: 'done', k: keyOf(d), v: { n: r.n, at: r.at, by: m.me } }));
  try { await HH.famWrite(ops); } catch { return []; }
  ctx.rerender();
  return ops.map((o) => o.k);
}
export async function moveToPersonal({ entry, data }) {
  const m = model();
  if (!m || m.role !== 'owner') return false;
  const kind = entry.kind;
  const name = taskName(kind, data);
  const ok = await confirmDialog(`Move “${name}” to your own list?`, 'Nobody else will see it. Your own check-offs come with it.', { ok: 'Move' });
  if (!ok) return false;
  const mineDone = {};
  for (const [date, e] of m.done.get(entry.id) || []) {
    const rec = entry.mode === 'only' ? e.only : single(entry) ? e.any : e.per[m.me];
    if (rec && (entry.mode !== 'only' || entry.who[0] === m.me)) mineDone[date] = rec;
  }
  const base = clone(data);
  for (const key of ['attachments', 'id']) delete base[key];
  const newId = uid();
  // The family item goes first: if that fails nothing was created (no duplicate).
  const space = spaceOfEntry(m, entry), key = keyOfEntry(m, entry), snap = valueOf(entry);
  try { await HH.famWrite([{ space, k: key, v: null }]); } catch (err) { toast(err.message || 'That couldn’t be moved.', { force: true }); return false; }
  for (const fn of deleteHooks) { try { fn(entry.id); } catch { /* ignore */ } }
  update((s) => {
    if (kind === 'task') {
      const maxOrder = s.tasks.reduce((x, t) => Math.max(x, t.order || 0), 0);
      const t = { notes: '', time: null, duration: null, category: null, reminder: null, reminderAt: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], createdAt: Date.now(), ...base, id: newId, order: maxOrder + 1 };
      for (const [date, rec] of Object.entries(mineDone)) {
        if (isRecurring(t)) { t.doneDates[date] = true; t.doneAt = { ...(t.doneAt || {}), [date]: rec.at }; }
        else if (date === t.date) { t.done = true; t.completedAt = rec.at; }
      }
      s.tasks.push(t);
    } else {
      const maxOrder = s.habits.reduce((x, h) => Math.max(x, h.order || 0), 0);
      s.habits.push({ archived: false, createdAt: todayKey(), ...base, id: newId, order: maxOrder + 1 });
      if (Object.keys(mineDone).length) {
        s.logs[newId] = {};
        for (const [date, rec] of Object.entries(mineDone)) { s.logs[newId][date] = rec.n; s.habits[s.habits.length - 1].doneAt = { ...(s.habits[s.habits.length - 1].doneAt || {}), [date]: rec.at }; }
      }
    }
  });
  ctx.rerender();
  toast(`Moved “${name}” to your own list`, {
    action: 'Undo',
    onAction: async () => {
      await HH.famWrite([{ space, k: key, v: snap }]).catch(() => {});
      update((s) => { if (kind === 'task') s.tasks = s.tasks.filter((x) => x.id !== newId); else { s.habits = s.habits.filter((x) => x.id !== newId); delete s.logs[newId]; } });
      ctx.rerender();
    },
  });
  return true;
}
