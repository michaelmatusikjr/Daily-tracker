// Family items (households stage 3; BACKLOG #149, SYNC.md › Stage 3 as built): what the forms, Today and the menus use.
// The data layer (records, spaces, writer rules) is js/household.js (`famModel`, `famWrite`); nothing here talks to the server.
//
// Where an item lives (decided by "Assign to", owners only):
//   only the current user            → an ordinary item in the profile (not a family item; unchanged)
//   exactly one other person         → `only`: that person's account (`fam/<hid>/item/<id>`)
//   two or more people (any of them) → the items space, `anyone` (one check completes it) or `everyone` (a check each)
//   `also` (2.1, #172 item 2, "Let others check it off"; replaces #161's `open`): 'all' (everyone else in the household) or
//   [aid…] — helpers who may tick an Anyone / Take turns item (never Everyone separately). One person + helpers = the items space,
//   mode `anyone`, who: [that person] (even the current user). Helpers aren't reminded; they see it under "Anyone can do".
// Family (the colour bar and "Family" label, #172 items 6, 9) = items-space Anyone and Take turns items; Everyone separately and
// Only items look like ordinary tasks / habits.
// Completions: `only` → `fam/<hid>/done/<id>/<date>` in that account; anyone → `done/<id>/<date>`; everyone → `done/<id>/<date>/<aid>`.
import * as HH from './household.js';
import { sortPeople } from './householdOrder.js';
import { getState, update, uid, getExternal, SCHEMA_VERSION } from './store.js';
import { toast, confirmDialog } from './ui.js';
import { todayKey, addDays } from './dates.js';
import { occursOn, isRecurring, isDueOn, habitStart, habitTarget, isNoGoal, isWeekly, rotationTurn } from './logic.js';
import { ctx } from './ctx.js';
import { hold, goneToast, changedToast } from './freshGate.js';

/** 2.1 (#172 item 17): the same entry in the latest model (after a sync), or null when it is gone. */
function freshEntry(e) {
  const d = dayEntries(e.date, e.as || null);
  return [...d.mine, ...d.group].find((x) => x.id === e.id) || null;
}
/** While the app is updating: hold `fn(fresh entry)` until the sync is done (null = run now). */
function heldEntry(key, e, fn) {
  return hold(key, () => { const f = freshEntry(e); if (!f) { if (itemById(e.id)) changedToast(); else goneToast('This'); return false; } return fn(f); });
}

const { famKey } = HH;
const clone = (v) => JSON.parse(JSON.stringify(v));

/** The household's family model (null without a household, or for the part of the app that has none). */
export const model = () => HH.famModel();
/** Owners with a household and someone to assign to, in their own profile (not while another person's is open). */
export function canAssign() {
  const m = model();
  return !!m && m.role === 'owner' && m.people.size >= 2 && !getExternal();
}
/** Everyone in the household for "Assign to": in this person's own order (#171.3; js/householdOrder.js), by default you first, then the others by name. */
export function assignees() {
  const m = model();
  if (!m) return [];
  return sortPeople([...m.people.values()]);
}
export const isOwner = () => model()?.role === 'owner';
export const personOf = (aid) => model()?.people.get(aid) || null;

// ---------- Today ----------
const targetOf = (it) => (it.kind === 'habit' ? (it.fields.goal?.type === 'none' ? 1 : habitTarget(it.fields)) : 1);
/** The count of the shape that matters on `date`: `only` / `anyone`: the one record; `everyone`: the current user's own. */
/** The one completion record of an `anyone` item on a day. An open item keeps a tick made in the person's account during a move (L1). */
const anyRec = (it, e) => e.any || (it.also || (it.mode === 'anyone' && it.who.length === 1) ? e.only : null) || null;
/** One check completes it for everyone: Anyone and Take turns ("rotate", #171 item 9). */
/** Is it a Family item (own colour bar, "Family" label; #172 item 6)? Anyone (incl. one person + helpers) and Take turns. */
export const isFamily = (e) => !!e && (e.mode === 'anyone' || e.mode === 'rotate');
/** May `aid` check it off as a helper (2.1 `also`: 'all' = everyone else in the household; a list = those people), not being assigned? */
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
/** Who has completed it on `date` (account ids; for `anyone` the one who ticked it). */
function doneBy(m, it, date) {
  const e = m.done.get(it.id)?.get(date);
  if (!e) return [];
  const target = targetOf(it);
  if (it.mode === 'only') return e.only && e.only.n >= target ? [it.who[0]] : [];
  if (single(it)) {
    const r = anyRec(it, e);
    if (!r || r.n < target) return [];
    // `by` (who did it, kept when an owner moved the check-off along) is trusted only when an owner wrote the record (M1).
    return [r.by && m.people.has(r.by) && m.owners.has(r.author) ? r.by : r.author];
  }
  return it.who.filter((a) => (e.per[a]?.n || 0) >= target);
}
/**
 * Who actually checked off `aid`'s completion (Only / Everyone: the record's writer, an owner when done on their behalf; Anyone /
 * Take turns: `aid` already is the doer). Falls back to `aid`.
 */
function writerOf(m, it, e, aid) {
  const r = it.mode === 'only' ? e?.only : it.mode === 'everyone' ? e?.per[aid] : null;
  // 2.4.1: an owner who checks it off from that person's own Today does it AS them (`by` = the person, trusted only when an owner wrote it, as in doneBy).
  if (r && r.by === aid && r.author && m.owners.has(r.author)) return aid;
  return r && r.author && m.people.has(r.author) ? r.author : aid;
}
/** The doers of day entry `e` (from dayEntries / entryById): [{ aid (whose completion), by (who did it), at (when, ms, or 0) }]. */
export function doersOf(e) {
  const m = model();
  const it = m && e && m.items.get(e.id);
  if (!it) return [];
  const rec = m.done.get(e.id)?.get(e.date);
  const atOf = (aid) => (it.mode === 'only' ? rec?.only?.at : single(it) ? anyRec(it, rec || {})?.at : rec?.per[aid]?.at);
  return (e.doneBy || []).map((aid) => ({ aid, by: writerOf(m, it, rec, aid), at: Number.isFinite(atOf(aid)) ? atOf(aid) : 0 }));
}
/**
 * Whose turn a "Take turns" item is on day `k`: the person the completion record names (history never changes), else the rotation's
 * rule (js/logic.js `rotationTurn`: occurrence number mod people, an owner's swap first); null before the rotation started.
 */
export function turnOf(m, it, k) {
  if (it.mode !== 'rotate' || !it.rot) return null;
  const rec = m.done.get(it.id)?.get(k)?.any;
  if (rec?.turn && it.who.includes(rec.turn)) return rec.turn;
  return turnIn(it, k, it.rot);
}
/** The rule's turn on `k` for rotation `rot` (its `prev` rotations answer for days before `rot.from`; people who left pass their turn to the next one in line). */
function turnIn(it, k, rot) {
  let from = rot.from, order = it.order || it.who;
  if (k < rot.from) {
    const seg = [...(rot.prev || [])].reverse().find((x) => x.from <= k);
    if (!seg) return null;
    from = seg.from; order = seg.who;
  }
  const p = rotationTurn(it.fields, order, { from }, k);
  if (!p || it.who.includes(p)) return p;
  const at = order.indexOf(p);
  for (let j = 1; j <= order.length; j++) { const q = order[(at + j) % order.length]; if (it.who.includes(q)) return q; }
  return null;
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
/**
 * The family items for day `k`: `mine` = assigned to the current user (shown in Today's normal list, with a Family tag);
 * `group` = owners only: items assigned only to other people (the Household tab). Each entry:
 * { id, kind, mode, who, item (the task / habit fields), loc, n, target, done, doneBy, mine, date, as }.
 * `as` (an owner looking at another person's Today, #169): that person's account id: `mine` / `n` / `done` are then theirs, the
 * rows look as they do for that person, and ticking one is done on their behalf (`canTick`, `setCount`).
 */
export function dayEntries(k, as = null) {
  const m = model();
  const out = { mine: [], group: [] };
  if (!m) return out;
  const who = as && as !== m.me && m.people.has(as) ? as : m.me;
  const settings = getState().settings;
  for (const it of m.items.values()) {
    const rotate = it.mode === 'rotate';
    const turn = rotate ? turnOf(m, it, k) : null;
    // Take turns: on Today (`mine`) only that day's person has it; the other people in the turn order and the helpers see it under
    // "Anyone can do" (`canDo`, #172 items 4, 5) and on the Household tab (the group).
    const mine = rotate ? turn === who : it.who.includes(who);
    const canDo = !mine && ((rotate && it.who.includes(who)) || helps(it, who));
    if (!mine && m.role !== 'owner' && !canDo) continue;
    if (rotate && !turn) continue; // before the rotation started
    if (!isDue(m, it, k, settings)) continue;
    const target = targetOf(it);
    const by = doneBy(m, it, k);
    const n = it.mode === 'only' ? (m.done.get(it.id)?.get(k)?.only?.n || 0) : countFor(m, it, k, who);
    const done = it.mode === 'everyone' ? (mine ? n >= target : by.length === it.who.length) : by.length > 0;
    const e = { id: it.id, kind: it.kind, mode: it.mode, who: it.who, item: it.fields, loc: it.loc, also: it.also || null, followers: it.followers || null, n, target, done, doneBy: by, mine, canDo, date: k, ...(rotate ? { rot: it.rot, turn, order: it.order || it.who } : {}), ...(who !== m.me ? { as: who } : {}) };
    (mine ? out.mine : out.group).push(e);
  }
  return out;
}
/** Every family entry of the household (for lookups by id, e.g. the long-press menu). */
export function entryById(id, k = todayKey()) {
  const d = dayEntries(k);
  return [...d.mine, ...d.group].find((e) => e.id === id) || null;
}
/** A bare entry (no day) for editing: what the form needs. */
export function itemById(id) {
  const m = model();
  const it = m?.items.get(id);
  return it ? { id: it.id, kind: it.kind, mode: it.mode, who: it.who, item: it.fields, loc: it.loc, also: it.also || null, followers: it.followers || null, rev: it.rev || 0, ...(it.order ? { order: it.order } : {}), ...(it.rot ? { rot: it.rot } : {}) } : null;
}

/** The days (date keys) on which an item is complete: for `aid` (an Everyone item: that person's own check), else by anyone. For reminders and past-due texts. */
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
/**
 * Every completion of the household's family items this device may show, newest first: { id, k (the occurrence's day), at (ms),
 * aid, name, title, kind, deleted }. Entitlement is the Household tab's: owners see everything; a member sees the items assigned
 * to them and open ones (and, for a deleted item, only their own check-offs). Null without a household.
 */
export function history() {
  const m = model();
  if (!m) return null;
  const owner = m.role === 'owner';
  const nameOf = (aid) => m.people.get(aid)?.name || 'Someone';
  const out = [];
  for (const [id, days] of m.done) {
    const it = m.items.get(id);
    if (it && !owner && !it.who.includes(m.me) && !helps(it, m.me)) continue;
    for (const [k, e] of days) {
      // `turn` (Take turns): whose turn it was; the line reads "<turn>'s turn · done by <name>" (#171 item 9).
      const add = (aid, at, turn = null) => out.push({ id, k, at: Number.isFinite(at) ? at : 0, aid, name: nameOf(aid), title: it ? taskName(it.kind, it.fields) : '', kind: it?.kind || null, deleted: !it, ...(turn ? { turn, turnName: nameOf(turn) } : {}) });
      if (it) {
        for (const aid of doneBy(m, it, k)) {
          add(aid, it.mode === 'only' ? e.only?.at : single(it) ? anyRec(it, e)?.at : e.per[aid]?.at, it.mode === 'rotate' ? turnOf(m, it, k) : null);
          const by = writerOf(m, it, e, aid);
          if (by !== aid) out[out.length - 1].by = by; // an owner checked it off for this person (2.2.0: the thank-you goes to the owner)
        }
        continue;
      }
      // The item is gone: the records say who did it (a "by" only when an owner wrote it, as in doneBy).
      // (Any record with n >= 1 counts: a deleted item's target is unknown, so no habit target check.) An `only` record is skipped when an
      // `any` one exists for the same day, so a moved item isn't listed twice.
      if (e.any) { const aid = e.any.by && m.people.has(e.any.by) && m.owners.has(e.any.author) ? e.any.by : e.any.author; if (owner || aid === m.me) add(aid, e.any.at, e.any.turn || null); }
      if (e.only && !e.any) { const who = e.only.target || e.only.author; if (owner || who === m.me) add(who, e.only.at); }
      for (const [aid, r] of Object.entries(e.per)) if (r.n > 0 && (owner || aid === m.me)) add(aid, r.at);
    }
  }
  return out.sort((a, b) => b.at - a.at || (a.title || '').localeCompare(b.title || ''));
}

// ---------- ticking ----------
/** May the current user change this entry's completion? (their own; an owner for `only` items and `anyone` items of others; helpers, 2.1) */
export function canTick(e) {
  const m = model();
  if (!m) return false;
  if (e.as) return m.role === 'owner' && (e.mine || !!e.canDo); // an owner on someone else's Today: for them (an Everyone item: through setCountFor)
  if (e.mode === 'everyone') return e.mine; // everyone: each person ticks their own
  if (e.mode === 'rotate') return m.role === 'owner' || e.who.includes(m.me) || helps(e, m.me); // Take turns: anyone in it may do the turn (the record keeps both names)
  return e.mine || m.role === 'owner' || helps(e, m.me); // Anyone: its people, owners and the helpers (`also`)
}
// Stage 4b: js/watch.js tells the watchers when an item is completed (this module can't import it: it imports this one).
const doneHooks = new Set();
/** fn(entry, aid?, { asThem }) runs after an entry became complete on its day (checked off from Today, the Household tab or a menu); `aid` = the person it was ticked for (an owner's check-off for someone); `asThem`: from that person's own Today, so it counts as theirs (2.4.1). */
export function onFamilyDone(fn) { doneHooks.add(fn); return () => doneHooks.delete(fn); }
// #171 item 8: js/hhRemind.js removes the server's reminders of an item that was deleted.
const deleteHooks = new Set();
/** fn(id) runs after a family item was deleted from the household (deleteItem, or moved to the owner's own list). */
export function onFamilyDeleted(fn) { deleteHooks.add(fn); return () => deleteHooks.delete(fn); }
// #169: js/watch.js tells people who were just assigned an item (it can't be imported here, it imports this module).
const assignHooks = new Set();
/** fn({ id, kind, title, who: [aid], time }) runs after a family item was saved with these people newly assigned (never the creator). */
export function onFamilyAssigned(fn) { assignHooks.add(fn); return () => assignHooks.delete(fn); }

// ---------- following (#169) ----------
/** This person's stored follow choice for a family item: { t, id, on, kinds? } or null (account-private record `acct/hh/follow`). */
export const followPref = (id) => (HH.tabPrefs().follow || []).find((x) => x.id === id) || null;
/**
 * Does the signed-in person follow this family item (its done / past-due notifications)? Their own choice in the item's details wins;
 * else an owner follows when the item's creator left them in "Followed by"; an older item without a list is followed by every owner
 * (user, 2026-12-10: owners follow household tasks and habits; members only get what they're assigned).
 */
export function following(e, m = model()) {
  if (!m || !e) return false;
  const p = followPref(e.id);
  if (p) return p.on;
  return m.role === 'owner' && (Array.isArray(e.followers) ? e.followers.includes(m.me) : true);
}
/** Store the follow choice for an item (on / off, kinds 'done' | 'pastdue' list or null = both); entries of items that are gone are dropped. */
export function setFollow(id, on, kinds = null) {
  const m = model();
  const list = (HH.tabPrefs().follow || []).filter((x) => x.id !== id && (!m || m.items.has(x.id)));
  list.push({ t: 'f', id, on: !!on, ...(on && Array.isArray(kinds) && kinds.length ? { kinds: kinds.filter((k) => k === 'done' || k === 'pastdue') } : {}) });
  HH.setTabPref('follow', list.slice(-300));
}

/** Set the completion count of an entry on its day (0 clears it). */
export async function setCount(e, n) {
  { const g = heldEntry(`fam:${e.id}:${e.date}:${e.as || ''}`, e, (f) => setCount(f, n)); if (g) return g; }
  const m = model();
  if (!m || !canTick(e)) return false;
  if (e.as && e.mode === 'everyone') return setCountFor(e, e.as, n, { asThem: true }); // from their Today: as them (#169; 2.4.1)
  if (e.date > todayKey()) { toast('You can check this off on the day.', { force: true }); return false; }
  // 2.4.1: checked off from another person's Today (`e.as`): the same as if that person did it (no thank-you, no "did it for you").
  const v = n > 0 ? { n: Math.min(9999, n), at: Date.now(), by: e.as || m.me, ...(e.mode === 'rotate' && e.turn ? { turn: e.turn } : {}) } : null;
  let op;
  if (e.mode === 'only') op = { space: e.who[0] === m.me ? 'own' : e.who[0], k: famKey.onlyDone(m.hid, e.id, e.date), v };
  else if (e.mode === 'anyone' || e.mode === 'rotate') op = { space: 'done', k: famKey.anyDone(e.id, e.date), v };
  else op = { space: 'done', k: famKey.everyDone(e.id, e.date, m.me), v };
  try { await HH.famWrite([op]); } catch (err) { toast(err.message || 'That couldn’t be saved.', { force: true }); return false; }
  if (n >= e.target && e.n < e.target && e.date === todayKey()) for (const fn of doneHooks) { try { fn(e, e.as, { asThem: !!e.as }); } catch { /* never blocks a check-off */ } }
  ctx.rerender();
  return true;
}
/** The stored completion record of `aid` for an Everyone entry ({ n, at } or null), to put back on Undo. */
export const everyoneRecord = (e, aid) => { const r = model()?.done.get(e.id)?.get(e.date)?.per[aid]; return r ? { n: r.n, at: r.at } : null; };
/** Owners only: put back a record read with everyoneRecord (Undo of a removed check-off). */
export async function restoreFor(e, aid, rec) {
  const m = model();
  if (!m || m.role !== 'owner' || !rec) return false;
  try { await HH.famWrite([{ space: 'done', k: famKey.everyDone(e.id, e.date, aid), v: { n: rec.n, at: rec.at, by: aid } }]); } catch { return false; }
  ctx.rerender();
  return true;
}
/** Owners only: check an "Everyone does it" entry off (n > 0) or back on (0) for `aid`, another person of the item (1.46.0). */
export async function setCountFor(e, aid, n, { asThem = false } = {}) {
  { const g = heldEntry(`fam:${e.id}:${e.date}:${aid}`, e, (f) => setCountFor(f, aid, n, { asThem })); if (g) return g; }
  const m = model();
  if (!m || m.role !== 'owner' || e.mode !== 'everyone' || !e.who.includes(aid) || aid === m.me) return false;
  if (e.date > todayKey()) { toast('You can check this off on the day.', { force: true }); return false; }
  e = entryById(e.id, e.date) || e; // the latest state
  const prevN = everyoneRecord(e, aid)?.n || 0;
  if (n === prevN || (n <= 0 && prevN <= 0)) return true; // already in the wanted state
  const v = n > 0 ? { n: Math.min(9999, n), at: Date.now(), by: asThem ? aid : m.me } : null; // one tap adds one, like the person's own (F9); `asThem`: from their Today (2.4.1)
  try { await HH.famWrite([{ space: 'done', k: famKey.everyDone(e.id, e.date, aid), v }]); } catch (err) { toast(err.message || 'That couldn’t be saved.', { force: true }); return false; }
  if (n >= e.target && prevN < e.target && e.date === todayKey()) for (const fn of doneHooks) { try { fn(e, aid, { asThem }); } catch { /* never blocks a check-off */ } }
  ctx.rerender();
  return true;
}
/** One tap: check off / count one more; a full habit goes back to 0 on the next tap. */
export function tap(e) {
  const full = e.n >= e.target;
  // Held (#172 item 17): a check-off keeps its wanted state (another device may have ticked it meanwhile); a count adds one.
  { const g = heldEntry(e.target > 1 ? null : `fam:${e.id}:${e.date}:${e.as || ''}`, e, (f) => (e.target > 1 ? tap(f) : (f.n >= f.target) === full ? tap(f) : true)); if (g) return g; }
  return setCount(e, full ? 0 : e.n + 1);
}

// ---------- saving ----------
/** The task / habit fields a family item keeps (no photos, reminders, categories or completion state of a profile). */
function cleanFields(kind, data, base = null) {
  const f = clone(data);
  for (const key of ['attachments', 'done', 'doneDates', 'doneAt', 'completedAt', 'doneOn', 'missedDates', 'missed', 'exceptions', 'earlyOf', 'lateOf', 'clearedBefore', 'todayOrder', 'updatedAt', 'bible', 'bibleHistory', 'planOffer', 'archived', 'newCategory']) delete f[key];
  // #171 item 8: a household task keeps its reminder (the owner's device schedules it for the assignees); habits have none.
  f.category = null;
  if (kind === 'habit') { f.reminder = null; delete f.category; delete f.reminderAt; } else { f.reminder = Number.isFinite(f.reminder) ? f.reminder : null; if (data.noRemind === true && f.reminder === null && !(typeof f.reminderAt === 'string' && f.reminderAt)) f.noRemind = true; else delete f.noRemind; f.reminder = Number.isFinite(f.reminder) ? f.reminder : null; f.reminderAt = typeof f.reminderAt === 'string' && /^\d{2}:\d{2}$/.test(f.reminderAt) ? f.reminderAt : null; }
  if (kind === 'task') delete f.warn;
  f.createdAt = base?.createdAt ?? (kind === 'habit' ? todayKey() : Date.now());
  f.order = base?.order ?? 0;
  return f;
}
/** Where `who` puts an item: { mode, space (a HH.famWrite space), key } for this household. */
function placeFor(m, id, who, mode, entry = null, also = null) {
  if (also && who.length === 1) return { mode: 'anyone', space: 'items', key: famKey.item(id) }; // one person + helpers: Family (#172 item 2)
  // An Only item already assigned to the current user stays where it is while Assign to is untouched (L5).
  if (who.length === 1 && (who[0] !== m.me || (entry?.mode === 'only' && entry.who[0] === m.me))) return { mode: 'only', space: who[0] === m.me ? 'own' : who[0], key: famKey.onlyItem(m.hid, id) };
  return { mode, space: 'items', key: famKey.item(id) };
}
const spaceOfEntry = (m, e) => (e.mode === 'only' ? (e.loc === 'own' ? 'own' : e.loc) : 'items');
const keyOfEntry = (m, e) => (e.mode === 'only' ? famKey.onlyItem(m.hid, e.id) : famKey.item(e.id));
/** The stored value of an entry (what the records hold). */
function valueOf(e) {
  return { kind: e.kind, mode: e.mode, ...(e.mode === 'only' ? {} : { who: [...(e.mode === 'rotate' && e.order ? e.order : e.who)] }), ...(e.rot ? { rot: clone(e.rot) } : {}), ...(e.also && (e.mode === 'anyone' || e.mode === 'rotate') ? { also: e.also === 'all' ? 'all' : [...e.also] } : {}), ...(e.followers ? { followers: [...e.followers] } : {}), ...clone(e.item) };
}
/**
 * Create or change a family item (owners). `entry` = the existing entry (or null), `kind`, `data` = the form's task / habit
 * fields, `who` = the chosen people (for 'rotate' in turn order), `mode` = 'anyone' | 'everyone' | 'rotate' (used for 2+ people;
 * 'rotate' = Take turns, tasks only), `also` = the helpers ('all' | [aid…] | null; 2.1, #172 item 2; `open: true` = 'all', the pre-2.1 call).
 * Returns the item id.
 */
export async function saveItem({ entry = null, kind, data, who, mode = 'everyone', also, open = false, followers }) {
  const m = model();
  if (!m || m.role !== 'owner') throw new Error('Only owners can change family items.');
  const people = who.filter((a) => m.people.has(a));
  if (!people.length) throw new Error('Choose at least one person.');
  const id = entry?.id || uid();
  if (mode === 'rotate' && (kind !== 'task' || people.length < 2)) mode = 'everyone';
  // Helpers ("Let others check it off"): not for Everyone separately; a list keeps household people who aren't assigned.
  let helpers = also === undefined ? (open ? 'all' : null) : also;
  if (helpers !== 'all') helpers = Array.isArray(helpers) ? [...new Set(helpers.filter((a) => m.people.has(a) && !people.includes(a)))] : null;
  if (Array.isArray(helpers) && !helpers.length) helpers = null;
  if (people.length >= 2 && mode === 'everyone') helpers = null;
  const place = placeFor(m, id, people, mode, entry, helpers);
  const fields = { ...cleanFields(kind, data, entry?.item || null), id };
  // #169: the owners who follow it (the form's "Followed by"); not given = what the item had.
  const fol = followers === undefined ? entry?.followers || null : [...new Set(followers.filter((a) => m.owners.has(a)))];
  // Take turns: the rotation starts on the task's start day (a new item) or today (people / order edited).
  let rot = null, whoOut = people;
  if (place.mode === 'rotate') {
    const prev = entry?.mode === 'rotate' ? entry.rot : null;
    const prevOrder = entry?.mode === 'rotate' ? entry.order || entry.who : [];
    const sameOrder = !!prev && entry.who.length === people.length && entry.who.every((a, i) => a === people[i]);
        if (sameOrder) { rot = { ...prev, from: prev.from }; whoOut = prevOrder; } // people who left stay in the stored order
    else {
      const from = entry ? todayKey() : (typeof data.date === 'string' ? data.date : todayKey());
      // Days before the new start keep the turns they had (QA L5b): the old rotation is kept as `prev`.
      const keep = prev && entry.mode === 'rotate' ? [...(prev.prev || []), { from: prev.from, who: prevOrder }].filter((x) => x.from < from).slice(-6) : [];
      rot = { from, ...(keep.length ? { prev: keep } : {}) };
    }
  }
  const value = { kind, mode: place.mode, ...(place.mode === 'only' ? {} : { who: whoOut }), ...(rot ? { rot } : {}), ...(helpers ? { also: helpers } : {}), ...(fol ? { followers: fol } : {}), ...fields };
  const n = HH.famNorm(place.key, value, SCHEMA_VERSION);
  if (!n.ok) throw new Error('That item couldn’t be saved. Check its fields.');
  const ops = [{ space: place.space, k: place.key, v: n.v }];
  const moved = !!entry && (spaceOfEntry(m, entry) !== place.space || keyOfEntry(m, entry) !== place.key);
  const undo = [];
  if (moved) {
    ops.push({ space: spaceOfEntry(m, entry), k: keyOfEntry(m, entry), v: null });
    undo.push({ space: spaceOfEntry(m, entry), k: keyOfEntry(m, entry), v: valueOf(entry) }, { space: place.space, k: place.key, v: null });
  }
  // Turning "Let others check it off" on or off for a one-person item moves it between that person's account and the shared items:
  // confirm, carry the check-offs over, and offer Undo (like the stage 3 moves).
  const isOpen = place.mode !== 'only';
  const toggled = !!entry && moved && people.length === 1 && entry.who.length === 1 && entry.who[0] === people[0] && (entry.mode === 'only') !== (place.mode === 'only');
  if (toggled) {
    const name = taskName(kind, data);
    const ok = await confirmDialog(isOpen ? `Let others check off “${name}”?` : `Make “${name}” only for the person it’s assigned to?`,
      isOpen ? 'It becomes a shared Family item, so the people you picked can see it and check it off. Past check-offs come with it.' : 'It moves back to the person it’s assigned to, and the others stop seeing it. Past check-offs come with it.',
      { ok: 'Move' });
    if (!ok) return null;
    // One move of an item at a time (a second Save, 2.1 QA): the later one bails.
    if (movingNow.has(entry.id)) { toast(`“${name}” is already being moved.`, { force: true }); return null; }
    movingNow.add(entry.id);
  }
  try {
  if (toggled) {
    const name = taskName(kind, data);
    // The check-offs MOVE (QA M1): the source side's records are removed (Undo puts them back), so an un-tick after the move can't
    // fall back to the old record, and moving back never brings back a tick that was taken off meanwhile.
    const srcSpace = spaceOfEntry(m, entry);
    // Moved from the latest state: a check-off taken off on another device just now must not be carried (or come back with Undo).
    try { const S = await import('./sync.js'); await Promise.race([S.syncNow(), new Promise((r) => setTimeout(r, 5000))]); } catch { /* offline: this device's copy */ }
    const fresh = model() || m;
    // Already moved meanwhile (a second Save, or another device): nothing to do twice (2.1 QA).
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
  await HH.famWrite(ops);
  } finally { if (toggled) movingNow.delete(entry.id); }
  ctx.rerender();
  // #169: people newly assigned (not the creator) are told (js/watch.js `assignPush`).
  const added = people.filter((a) => a !== m.me && !(entry?.who || []).includes(a));
  if (added.length) for (const fn of assignHooks) { try { fn({ id, kind, title: taskName(kind, data), who: added, time: kind === 'task' ? data.time || null : data.target || null }); } catch { /* never blocks a save */ } }
  if (toggled) {
    const name = taskName(kind, data);
    toast(isOpen ? `Others can now check off “${name}”` : `“${name}” is back to its assigned person`, {
      action: 'Undo',
      onAction: async () => { try { await HH.famWrite(undo); } catch { toast('Couldn’t undo the move', { force: true }); } ctx.rerender(); },
    });
  }
  return id;
}
/** Items being moved between a person's account and the shared items right now (one move at a time). */
const movingNow = new Set();
/** A comparable form of `also` ('all' | sorted ids | ''). */
const alsoSig = (x) => (x === 'all' ? 'all' : Array.isArray(x) ? [...x].sort().join(',') : '');
/** Did the user change "Assign to" of this entry (the people, Everyone / Anyone / Take turns for 2+, or the helpers)? */
export function assignChanged(entry, a) {
  const same = a.who.length === entry.who.length && a.who.every((x) => entry.who.includes(x));
  const order = a.mode === 'rotate' && entry.mode === 'rotate' && a.who.some((x, i) => x !== entry.who[i]); // Take turns: the order matters
  return !same || order || (a.who.length > 1 && a.mode !== entry.mode) || alsoSig(a.also) !== alsoSig(entry.also);
}
/** Delete a family item (owners), with Undo. */
export async function deleteItem(e) {
  const m = model();
  if (!m || m.role !== 'owner') return false;
  const space = spaceOfEntry(m, e), key = keyOfEntry(m, e), snap = valueOf(e);
  await HH.famWrite([{ space, k: key, v: null }]);
  for (const fn of deleteHooks) { try { fn(e.id); } catch { /* never blocks a delete */ } }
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
/**
 * Move a personal task / habit of the current profile to the family (owners): confirm, create the family item, take the
 * personal one off the list, Undo puts everything back. `data` = the form's fields. Returns true when moved.
 * Both are archived (their history stays in this profile; a task is hidden from today on).
 */
export async function moveToFamily({ kind, personalId, data, who, mode, also, open = false, followers }) {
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
  try { id = await saveItem({ entry: null, kind, data, who, mode, also, open, followers }); if (!id) return false; } catch (e) { toast(e.message, { force: true }); return false; }
  // The personal item's check-offs come with it (QA M2): the current user's, as Anyone / Take turns or their own Everyone records.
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
/** The days a personal task / habit was completed: { date: { n, at } } (the newest CARRY_MAX). */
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
/** Write the personal item's check-offs onto the new family item `id`. → the done keys written (for Undo). Never throws. */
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
/**
 * Move a family item back to the current profile (owners): the personal copy gets the current user's own completions,
 * the family item is deleted. Undo restores the family item and removes the copy. Returns true when moved.
 */
export async function moveToPersonal({ entry, data }) {
  const m = model();
  if (!m || m.role !== 'owner') return false;
  const kind = entry.kind;
  const name = taskName(kind, data);
  const ok = await confirmDialog(`Move “${name}” to your own list?`, 'Nobody else will see it. Your own check-offs come with it.', { ok: 'Move' });
  if (!ok) return false;
  // The current user's completions of this item.
  const mineDone = {};
  for (const [date, e] of m.done.get(entry.id) || []) {
    const rec = entry.mode === 'only' ? e.only : single(entry) ? e.any : e.per[m.me];
    if (rec && (entry.mode !== 'only' || entry.who[0] === m.me)) mineDone[date] = rec;
  }
  const base = clone(data);
  for (const key of ['attachments', 'id']) delete base[key];
  const newId = uid();
  // The family item goes first: if that fails nothing was created (no duplicate); then the personal copy.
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
