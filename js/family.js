// Family items (households stage 3; BACKLOG #149, SYNC.md › Stage 3 as built): what the forms, Today and the menus use.
// The data layer (records, spaces, writer rules) is js/household.js (`famModel`, `famWrite`); nothing here talks to the server.
//
// Where an item lives (decided by "Assign to", owners only):
//   only the current user            → an ordinary item in the profile (not a family item; unchanged)
//   exactly one other person         → `only`: that person's account (`fam/<hid>/item/<id>`)
//   two or more people (any of them) → the items space, `anyone` (one check completes it) or `everyone` (a check each)
//   `open` (#161, "Anyone in the household can check it off"): always the items space with mode `anyone`, whoever is assigned;
//   every household person sees it on their Household tab and can tick it (the one `done/<id>/<date>` record names who did it).
// Completions: `only` → `fam/<hid>/done/<id>/<date>` in that account; anyone → `done/<id>/<date>`; everyone → `done/<id>/<date>/<aid>`.
import * as HH from './household.js';
import { getState, update, uid, getExternal, SCHEMA_VERSION } from './store.js';
import { toast, confirmDialog } from './ui.js';
import { todayKey } from './dates.js';
import { occursOn, isRecurring, isDueOn, habitStart, habitTarget, isNoGoal, isWeekly } from './logic.js';
import { ctx } from './ctx.js';

const { famKey } = HH;
const clone = (v) => JSON.parse(JSON.stringify(v));

/** The household's family model (null without a household, or for the part of the app that has none). */
export const model = () => HH.famModel();
/** Owners with a household and someone to assign to, in their own profile (not while another person's is open). */
export function canAssign() {
  const m = model();
  return !!m && m.role === 'owner' && m.people.size >= 2 && !getExternal();
}
/** Everyone in the household for "Assign to": the current user first, then the others by name. */
export function assignees() {
  const m = model();
  if (!m) return [];
  const all = [...m.people.values()];
  return [...all.filter((p) => p.me), ...all.filter((p) => !p.me).sort((a, b) => a.name.localeCompare(b.name))];
}
export const isOwner = () => model()?.role === 'owner';
export const personOf = (aid) => model()?.people.get(aid) || null;

// ---------- Today ----------
const targetOf = (it) => (it.kind === 'habit' ? (it.fields.goal?.type === 'none' ? 1 : habitTarget(it.fields)) : 1);
/** The count of the shape that matters on `date`: `only` / `anyone`: the one record; `everyone`: the current user's own. */
/** The one completion record of an `anyone` item on a day. An open item keeps a tick made in the person's account during a move (L1). */
const anyRec = (it, e) => e.any || (it.open ? e.only : null) || null;
function countFor(m, it, date) {
  const e = m.done.get(it.id)?.get(date);
  if (!e) return 0;
  if (it.mode === 'only') return e.only?.n || 0;
  if (it.mode === 'anyone') return anyRec(it, e)?.n || 0;
  return e.per[m.me]?.n || 0;
}
/** Who has completed it on `date` (account ids; for `anyone` the one who ticked it). */
function doneBy(m, it, date) {
  const e = m.done.get(it.id)?.get(date);
  if (!e) return [];
  const target = targetOf(it);
  if (it.mode === 'only') return e.only && e.only.n >= target ? [it.who[0]] : [];
  if (it.mode === 'anyone') {
    const r = anyRec(it, e);
    if (!r || r.n < target) return [];
    // `by` (who did it, kept when an owner moved the check-off along) is trusted only when an owner wrote the record (M1).
    return [r.by && m.people.has(r.by) && m.owners.has(r.author) ? r.by : r.author];
  }
  return it.who.filter((a) => (e.per[a]?.n || 0) >= target);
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
 * `group` = owners only: items assigned only to other people (Today's "Family" group). Each entry:
 * { id, kind, mode, who, item (the task / habit fields), loc, n, target, done, doneBy, mine, date }.
 */
export function dayEntries(k) {
  const m = model();
  const out = { mine: [], group: [] };
  if (!m) return out;
  const settings = getState().settings;
  for (const it of m.items.values()) {
    const mine = it.who.includes(m.me);
    if (!mine && m.role !== 'owner' && !it.open) continue;
    if (!isDue(m, it, k, settings)) continue;
    const target = targetOf(it);
    const by = doneBy(m, it, k);
    const n = it.mode === 'only' ? (m.done.get(it.id)?.get(k)?.only?.n || 0) : countFor(m, it, k);
    const done = it.mode === 'everyone' ? (mine ? n >= target : by.length === it.who.length) : by.length > 0;
    const e = { id: it.id, kind: it.kind, mode: it.mode, who: it.who, item: it.fields, loc: it.loc, open: !!it.open, n, target, done, doneBy: by, mine, date: k };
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
  return it ? { id: it.id, kind: it.kind, mode: it.mode, who: it.who, item: it.fields, loc: it.loc, open: !!it.open } : null;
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
    if (it && !owner && !it.who.includes(m.me) && !it.open) continue;
    for (const [k, e] of days) {
      const add = (aid, at) => out.push({ id, k, at: Number.isFinite(at) ? at : 0, aid, name: nameOf(aid), title: it ? taskName(it.kind, it.fields) : '', kind: it?.kind || null, deleted: !it });
      if (it) {
        for (const aid of doneBy(m, it, k)) add(aid, it.mode === 'only' ? e.only?.at : it.mode === 'anyone' ? anyRec(it, e)?.at : e.per[aid]?.at);
        continue;
      }
      // The item is gone: the records say who did it (a "by" only when an owner wrote it, as in doneBy).
      // (Any record with n >= 1 counts: a deleted item's target is unknown, so no habit target check.) An `only` record is skipped when an
      // `any` one exists for the same day, so a moved item isn't listed twice.
      if (e.any) { const aid = e.any.by && m.people.has(e.any.by) && m.owners.has(e.any.author) ? e.any.by : e.any.author; if (owner || aid === m.me) add(aid, e.any.at); }
      if (e.only && !e.any) { const who = e.only.target || e.only.author; if (owner || who === m.me) add(who, e.only.at); }
      for (const [aid, r] of Object.entries(e.per)) if (r.n > 0 && (owner || aid === m.me)) add(aid, r.at);
    }
  }
  return out.sort((a, b) => b.at - a.at || (a.title || '').localeCompare(b.title || ''));
}

// ---------- ticking ----------
/** May the current user change this entry's completion? (their own; an owner for `only` items and `anyone` items of others) */
export function canTick(e) {
  const m = model();
  if (!m) return false;
  if (e.mode === 'everyone') return e.mine; // everyone: each person ticks their own
  return e.mine || m.role === 'owner' || !!e.open; // an open item (#161): anyone in the household
}
// Stage 4b: js/watch.js tells the watchers when an item is completed (this module can't import it: it imports this one).
const doneHooks = new Set();
/** fn(entry, aid?) runs after an entry became complete on its day (checked off from Today, the Household tab or a menu); `aid` = the person it was ticked for (an owner's check-off for someone). */
export function onFamilyDone(fn) { doneHooks.add(fn); return () => doneHooks.delete(fn); }
/** Set the completion count of an entry on its day (0 clears it). */
export async function setCount(e, n) {
  const m = model();
  if (!m || !canTick(e)) return false;
  if (e.date > todayKey()) { toast('You can check this off on the day.', { force: true }); return false; }
  const v = n > 0 ? { n: Math.min(9999, n), at: Date.now(), by: m.me } : null;
  let op;
  if (e.mode === 'only') op = { space: e.who[0] === m.me ? 'own' : e.who[0], k: famKey.onlyDone(m.hid, e.id, e.date), v };
  else if (e.mode === 'anyone') op = { space: 'done', k: famKey.anyDone(e.id, e.date), v };
  else op = { space: 'done', k: famKey.everyDone(e.id, e.date, m.me), v };
  try { await HH.famWrite([op]); } catch (err) { toast(err.message || 'That couldn’t be saved.', { force: true }); return false; }
  if (n >= e.target && e.n < e.target && e.date === todayKey()) for (const fn of doneHooks) { try { fn(e); } catch { /* never blocks a check-off */ } }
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
export async function setCountFor(e, aid, n) {
  const m = model();
  if (!m || m.role !== 'owner' || e.mode !== 'everyone' || !e.who.includes(aid) || aid === m.me) return false;
  if (e.date > todayKey()) { toast('You can check this off on the day.', { force: true }); return false; }
  e = entryById(e.id, e.date) || e; // the latest state
  const was = e.doneBy.includes(aid);
  if (was === (n > 0)) return true; // already in the wanted state
  const v = n > 0 ? { n: Math.min(9999, Math.max(n, e.target)), at: Date.now(), by: m.me } : null;
  try { await HH.famWrite([{ space: 'done', k: famKey.everyDone(e.id, e.date, aid), v }]); } catch (err) { toast(err.message || 'That couldn’t be saved.', { force: true }); return false; }
  if (n > 0 && !was && e.date === todayKey()) for (const fn of doneHooks) { try { fn(e, aid); } catch { /* never blocks a check-off */ } }
  ctx.rerender();
  return true;
}
/** One tap: check off / count one more; a full habit goes back to 0 on the next tap. */
export function tap(e) {
  const full = e.n >= e.target;
  return setCount(e, full ? 0 : e.n + 1);
}

// ---------- saving ----------
/** The task / habit fields a family item keeps (no photos, reminders, categories or completion state of a profile). */
function cleanFields(kind, data, base = null) {
  const f = clone(data);
  for (const key of ['attachments', 'done', 'doneDates', 'doneAt', 'completedAt', 'doneOn', 'missedDates', 'missed', 'exceptions', 'earlyOf', 'lateOf', 'clearedBefore', 'todayOrder', 'updatedAt', 'bible', 'bibleHistory', 'planOffer', 'archived', 'newCategory']) delete f[key];
  f.category = null; f.reminder = null; f.reminderAt = null;
  if (kind === 'habit') { delete f.category; delete f.reminderAt; }
  if (kind === 'task') delete f.warn;
  f.createdAt = base?.createdAt ?? (kind === 'habit' ? todayKey() : Date.now());
  f.order = base?.order ?? 0;
  return f;
}
/** Where `who` puts an item: { mode, space (a HH.famWrite space), key } for this household. */
function placeFor(m, id, who, mode, entry = null, open = false) {
  if (open) return { mode: 'anyone', space: 'items', key: famKey.item(id) };
  // An Only item already assigned to the current user stays where it is while Assign to is untouched (L5).
  if (who.length === 1 && (who[0] !== m.me || (entry?.mode === 'only' && entry.who[0] === m.me))) return { mode: 'only', space: who[0] === m.me ? 'own' : who[0], key: famKey.onlyItem(m.hid, id) };
  return { mode, space: 'items', key: famKey.item(id) };
}
const spaceOfEntry = (m, e) => (e.mode === 'only' ? (e.loc === 'own' ? 'own' : e.loc) : 'items');
const keyOfEntry = (m, e) => (e.mode === 'only' ? famKey.onlyItem(m.hid, e.id) : famKey.item(e.id));
/** The stored value of an entry (what the records hold). */
function valueOf(e) {
  return { kind: e.kind, mode: e.mode, ...(e.mode === 'only' ? {} : { who: [...e.who] }), ...(e.open ? { open: true } : {}), ...clone(e.item) };
}
/**
 * Create or change a family item (owners). `entry` = the existing entry (or null), `kind`, `data` = the form's task / habit
 * fields, `who` = the chosen people (not just the current user), `mode` = 'anyone' | 'everyone' (used for 2+ people).
 * Returns the item id.
 */
export async function saveItem({ entry = null, kind, data, who, mode = 'everyone', open = false }) {
  const m = model();
  if (!m || m.role !== 'owner') throw new Error('Only owners can change family items.');
  const people = who.filter((a) => m.people.has(a));
  if (!people.length) throw new Error('Choose at least one person.');
  const id = entry?.id || uid();
  // Open ("anyone can check it off") needs someone else involved and the "anyone" way of completing.
  const isOpen = !!open && !(people.length === 1 && people[0] === m.me) && !(people.length >= 2 && mode === 'everyone');
  const place = placeFor(m, id, people, mode, entry, isOpen);
  const fields = { ...cleanFields(kind, data, entry?.item || null), id };
  const value = { kind, mode: place.mode, ...(place.mode === 'only' ? {} : { who: people }), ...(isOpen ? { open: true } : {}), ...fields };
  const n = HH.famNorm(place.key, value, SCHEMA_VERSION);
  if (!n.ok) throw new Error('That item couldn’t be saved. Check its fields.');
  const ops = [{ space: place.space, k: place.key, v: n.v }];
  const moved = !!entry && (spaceOfEntry(m, entry) !== place.space || keyOfEntry(m, entry) !== place.key);
  const undo = [];
  if (moved) {
    ops.push({ space: spaceOfEntry(m, entry), k: keyOfEntry(m, entry), v: null });
    undo.push({ space: spaceOfEntry(m, entry), k: keyOfEntry(m, entry), v: valueOf(entry) }, { space: place.space, k: place.key, v: null });
  }
  // Turning "anyone can check it off" on or off moves the item between a person's account and the shared items: confirm, carry
  // the check-offs over, and offer Undo (like the stage 3 moves).
  const toggled = !!entry && moved && !!entry.open !== isOpen;
  if (toggled) {
    const name = taskName(kind, data);
    const ok = await confirmDialog(isOpen ? `Let anyone check off “${name}”?` : `Make “${name}” only for the people it’s assigned to?`,
      isOpen ? 'It moves to the shared household items, so every person can see it on their Household tab and check it off. Past check-offs come with it.' : 'It moves back to the people it’s assigned to, and the rest of the household stops seeing it. Past check-offs come with it.',
      { ok: 'Move' });
    if (!ok) return null;
    for (const [date, e] of m.done.get(entry.id) || []) {
      if (entry.mode === 'only' && e.only) {
        const k = famKey.anyDone(id, date);
        ops.push({ space: 'done', k, v: { n: e.only.n, at: e.only.at, by: e.only.author && m.people.has(e.only.author) ? e.only.author : m.me } }); undo.push({ space: 'done', k, v: null });
      } else if (entry.mode === 'anyone' && e.any && place.mode === 'only') {
        const k = famKey.onlyDone(m.hid, id, date), space = people[0] === m.me ? 'own' : people[0];
        ops.push({ space, k, v: { n: e.any.n, at: e.any.at, by: e.any.by && m.people.has(e.any.by) ? e.any.by : e.any.author || m.me } }); undo.push({ space, k, v: null });
      }
    }
  }
  await HH.famWrite(ops);
  ctx.rerender();
  if (toggled) {
    const name = taskName(kind, data);
    toast(isOpen ? `“${name}” can now be checked off by anyone` : `“${name}” is back to its assigned people`, {
      action: 'Undo',
      onAction: async () => { try { await HH.famWrite(undo); } catch { toast('Couldn’t undo the move', { force: true }); } ctx.rerender(); },
    });
  }
  return id;
}
/** Did the user change "Assign to" of this entry (the people, or Everyone / Anyone for 2+)? */
export function assignChanged(entry, a) {
  const same = a.who.length === entry.who.length && a.who.every((x) => entry.who.includes(x));
  return !same || (a.who.length > 1 && a.mode !== entry.mode) || !!a.open !== !!entry.open;
}
/** Delete a family item (owners), with Undo. */
export async function deleteItem(e) {
  const m = model();
  if (!m || m.role !== 'owner') return false;
  const space = spaceOfEntry(m, e), key = keyOfEntry(m, e), snap = valueOf(e);
  await HH.famWrite([{ space, k: key, v: null }]);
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
export async function moveToFamily({ kind, personalId, data, who, mode, open = false }) {
  const st = getState();
  const list = kind === 'task' ? st.tasks : st.habits;
  const orig = list.find((x) => x.id === personalId);
  if (!orig) return false;
  const name = taskName(kind, data);
  const ok = await confirmDialog(`Move “${name}” to the family?`,
    kind === 'habit'
      ? 'It moves out of your own list and is shared as you chose. Past check-offs stay in your history (the habit is archived here).'
      : 'It moves out of your own list and is shared as you chose. Past check-offs stay in your history (the task is archived here).',
    { ok: 'Move' });
  if (!ok) return false;
  const snap = clone(orig);
  const index = list.indexOf(orig);
  let id;
  try { id = await saveItem({ entry: null, kind, data, who, mode, open }); if (!id) return false; } catch (e) { toast(e.message, { force: true }); return false; }
  update((s) => {
    const x = (kind === 'task' ? s.tasks : s.habits).find((y) => y.id === personalId);
    if (x) { x.archived = true; if (kind === 'task') x.archivedOn = todayKey(); x.updatedAt = Date.now(); }
  });
  toast(`Moved “${name}” to the family`, {
    action: 'Undo',
    onAction: async () => {
      const e = itemById(id);
      if (e) await HH.famWrite([{ space: spaceOfEntry(model(), e), k: keyOfEntry(model(), e), v: null }]).catch(() => {});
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
    const rec = entry.mode === 'only' ? e.only : entry.mode === 'anyone' ? e.any : e.per[m.me];
    if (rec && (entry.mode !== 'only' || entry.who[0] === m.me)) mineDone[date] = rec;
  }
  const base = clone(data);
  for (const key of ['attachments', 'id']) delete base[key];
  const newId = uid();
  // The family item goes first: if that fails nothing was created (no duplicate); then the personal copy.
  const space = spaceOfEntry(m, entry), key = keyOfEntry(m, entry), snap = valueOf(entry);
  try { await HH.famWrite([{ space, k: key, v: null }]); } catch (err) { toast(err.message || 'That couldn’t be moved.', { force: true }); return false; }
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
