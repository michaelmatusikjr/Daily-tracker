// Saving a household item: who does it, what it asks, and the check-offs that move with it (via family.js).
import * as HH from './household.js';
import { getState, update, uid, SCHEMA_VERSION } from './store.js';
import { toast, confirmDialog } from './ui.js';
import { todayKey, addDays } from './dates.js';
import { spansFor } from './houseHabits.js';
import { endFields, habitFirstDay, isRecurring, occursOn } from './logic.js';
import { ctx } from './ctx.js';
import { turnOf, coverOf } from './turns.js';
import { keepSwaps } from './lendPlan.js';
import { handAt, nextOn, splitAt, startFields } from './taskEdit.js';
import { rulesBefore } from './habitRules.js';
import { anyRec, assignHooks, doerOf, doneDays, doneValue, halvesOf, itemById, keyOfEntry, lonely, model, seriesOf, single, spaceOfEntry, taskName, unsettled, valueOf } from './family.js';

const { famKey } = HH;
const clone = (v) => JSON.parse(JSON.stringify(v));

// ---------- check-offs ----------
const shape = (mode) => (mode === 'rotate' ? 'anyone' : mode);
function marks(m, it, e) {
  if (it.mode === 'only') return e.only ? [[lonely(m, it, e.only), e.only]] : [];
  const own = Object.entries(e.per);
  if (!single(it)) return own;
  const r = anyRec(it, e), first = r ? [[doerOf(m, e, r), r]] : [];
  return it.kind === 'task' ? [...first, ...own.filter(([a]) => a !== first[0]?.[0])] : first;
}
const accountOf = (m, aid) => (aid === m.me ? 'own' : aid);
/** What is stored now under one of a day's keys (for Undo). */
function storedAt(m, id, e, day, k) {
  if (k === famKey.anyDone(id, day)) return e.any && doneValue(e.any);
  if (k === famKey.onlyDone(m.hid, id, day)) return e.only && doneValue(e.only);
  const a = [...Object.keys(e.per), ...e.off].find((x) => k === famKey.everyDone(id, day, x));
  return a ? (e.per[a] ? doneValue(e.per[a]) : { n: 1, at: Date.now(), by: m.me, skip: 1 }) : null;
}
/** The writes that move one day of `it` to item `id` as `mode` keeps it. Who did it and when stay. */
function moveDay(m, it, e, day, { id, date = day, mode, who, space }) {
  const out = [], gone = [], put = (sp, k, v) => out.push({ space: sp, k, v });
  const say = (aid, r) => ({ n: r.n, at: r.at, by: aid, ...(r.nt ? { nt: 1 } : {}), ...(r.d ? { d: r.d } : {}) });
  if (e.any) gone.push({ space: 'done', k: famKey.anyDone(it.id, day), v: null });
  if (e.only) gone.push({ space: accountOf(m, e.only.target), k: famKey.onlyDone(m.hid, it.id, day), v: null });
  for (const a of [...Object.keys(e.per), ...e.off]) gone.push({ space: 'done', k: famKey.everyDone(it.id, day, a), v: null });
  if (mode === 'everyone') for (const a of e.off) if (who.includes(a)) put('done', famKey.everyDone(id, date, a), { n: 1, at: Date.now(), by: m.me, skip: 1 });
  if (shape(mode) === shape(it.mode)) {
    const r = single(it) && anyRec(it, e);
    if (r) put('done', famKey.anyDone(id, date), { ...doneValue(r), by: doerOf(m, e, r) });
    if (e.only && it.mode === 'only') {
      const { did, ...v } = doneValue(e.only), own = did || lonely(m, it, e.only);
      put(space, famKey.onlyDone(m.hid, id, date), { ...v, ...(own !== who[0] ? { did: own } : {}) });
    }
    for (const [a, r] of Object.entries(e.per)) put('done', famKey.everyDone(id, date, a), doneValue(r));
  } else {
    const list = marks(m, it, e), first = (mode === 'only' && list.find(([a]) => a === who[0])) || list[0];
    if (mode === 'only') { if (first) put(space, famKey.onlyDone(m.hid, id, date), { ...say(...first), ...(first[0] !== who[0] ? { did: first[0] } : {}) }); } else {
      if (mode !== 'everyone' && first) put('done', famKey.anyDone(id, date), say(...first));
      if (mode === 'everyone' || (it.kind === 'task' && list.length > 1)) for (const x of list) put('done', famKey.everyDone(id, date, x[0]), say(...x));
    }
  }
  const kept = new Set(out.map((o) => `${o.space} ${o.k}`));
  return [...out, ...gone.filter((o) => !kept.has(`${o.space} ${o.k}`))];
}
/** A one-person item's past, moved out of that person's account to the household's items. */
function rehome(m, entry, value, before = null) {
  if (entry.mode !== 'only') return [{ space: 'items', k: famKey.item(entry.id), v: value }];
  const it = m.items.get(entry.id), ops = [{ space: 'items', k: famKey.item(entry.id), v: { ...value, mode: 'anyone', who: [...it.who] } }, { space: spaceOfEntry(m, entry), k: keyOfEntry(m, entry), v: null }];
  for (const [d, e] of m.done.get(entry.id) || []) if (!before || d < before) ops.push(...moveDay(m, it, e, d, { id: entry.id, mode: 'anyone', who: it.who }));
  return ops;
}
const rehomeRest = (m, entry, aid) => halvesOf(entry.id).filter((x) => x.id !== entry.id && x.mode === 'only' && x.who[0] === aid).flatMap((x) => { const e = itemById(x.id); return rehome(m, e, valueOf(e)); });

/** An older owner's phone wrote the same yes whole: `cur`, the part that goes on, still holds the days of `past`. */
export async function trimTo(past, cur) {
  const m = model(), end = past.fields.endsOn, e = itemById(cur.id), space = spaceOfEntry(m, e), had = m.done.get(past.id), ops = [];
  if (cur.fields.date === past.fields.date && !(cur.fields.clearedBefore > end)) ops.push({ space, k: keyOfEntry(m, e), v: { ...valueOf(e), series: seriesOf(past.id), ...startFields(cur.fields, addDays(end, 1)) } });
  for (const [d, r] of m.done.get(cur.id) || []) if (d <= end) ops.push(...moveDay(m, cur, r, d, { id: past.id, mode: past.mode, who: past.who, space: spaceOfEntry(m, itemById(past.id)) }).filter((o) => o.v === null || !had?.has(d)));
  if (ops.length) await HH.famWrite(ops);
}

// ---------- given to other people ----------
/** A changed rotation keeps its past turns by itself (`prev`). */
function changesHands(entry, people, mode) {
  const same = people.length === entry.who.length && people.every((a) => entry.who.includes(a));
  return !(entry.mode === 'rotate' && mode === 'rotate') && !(same && people.length === 1) && (!same || mode !== entry.mode);
}
/** `entry`, which only `leaving` has, becomes the owner's own task from now on. */
export async function takeOver(entry, leaving) {
  const m = model(), t = entry.item, today = todayKey(), done = doneDays(entry.id);
  unsettled(m, entry.id);
  const start = isRecurring(t) ? handAt(t, t, today, done.includes(today)) : null, mine = clone(t);
  for (const k of ['id', 'series', 'attachments', 'coverOf', 'noRemind']) delete mine[k];
  const ops = start ? rehome(m, entry, { ...valueOf(entry), ...endFields(t, start) }, start) : [{ space: spaceOfEntry(m, entry), k: keyOfEntry(m, entry), v: null }];
  await HH.famWrite([...ops, ...rehomeRest(m, entry, leaving)]);
  const kept = start ? done.filter((d) => d >= start) : done;
  update((s) => {
    const x = { notes: '', time: null, duration: null, category: null, reminder: null, reminderAt: null, done: false, doneDates: {}, ...mine, exceptions: (t.exceptions || []).filter((d) => !start || d >= start), id: uid(), createdAt: Date.now(), updatedAt: Date.now(), order: s.tasks.reduce((n, y) => Math.max(n, y.order || 0), 0) + 1 };
    if (isRecurring(x)) { for (const d of kept) x.doneDates[d] = true; if (start) { delete x.clearedBefore; Object.assign(x, startFields(x, start)); } }
    s.tasks.push(x);
  });
}

// ---------- saving ----------
function cleanFields(kind, data, base = null) {
  const f = clone(data);
  for (const key of ['attachments', 'done', 'doneDates', 'doneAt', 'completedAt', 'doneOn', 'missedDates', 'missed', 'exceptions', 'earlyOf', 'earlyFrom', 'lateOf', 'clearedBefore', 'todayOrder', 'updatedAt', 'bible', 'bibleHistory', 'planOffer', 'archived', 'off', 'was', 'sharedAs', 'carriedFrom', 'newCategory']) delete f[key];
  // Days skipped (I'm away) stay through later edits.
  const ex = kind === 'task' ? [...new Set([...(base?.exceptions || []), ...(Array.isArray(data.skipDays) ? data.skipDays : [])])] : [];
  delete f.skipDays;
  if (ex.length) f.exceptions = ex.sort().slice(-200);
  if (kind === 'task') for (const key of ['endsOn', 'coverOf', 'clearedBefore', 'series']) if (base?.[key] && !(key in f)) f[key] = base[key];
  if (base && kind === 'task' && !isRecurring(base) && isRecurring(f)) delete f.coverOf;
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
  // Only mine: taken over, or left with me.
  if (who.length === 1 && (who[0] !== m.me || mode === 'only' || (entry?.mode === 'only' && entry.who[0] === m.me))) return { mode: 'only', space: who[0] === m.me ? 'own' : who[0], key: famKey.onlyItem(m.hid, id) };
  return { mode, space: 'items', key: famKey.item(id) };
}
/** `hh`: household item; undefined keeps the entry's own flag (not one implied by helpers). copyId: a new hand-off copy's id.
 * turnsFrom: the day a changed rotation starts. past: a changed goal or repeat counts for past days, too. before: the habit it was. quiet: writes a yes: they already know.
 * yes: a yes to "from now on" (lendPlan.js): the days before `start` go under `id`, the same on every phone.
 * leaving: this person is about to be removed, and what is kept only in their account goes with them. */
export async function saveItem({ entry = null, kind, data, who, mode = 'everyone', also, hh, open = false, followers, copyId = null, turnsFrom = todayKey(), quiet = false, past = null, before = entry?.item || null, leaving = null, yes = null, since = null }) {
  const m = model();
  if (!m || m.role !== 'owner') throw new Error('Only owners can change family items.');
  if (!quiet) unsettled(m, entry?.id);
  const people = who.filter((a) => m.people.has(a));
  if (!people.length) throw new Error('Choose at least one person.');
  const once = entry && kind === 'task' && !isRecurring(entry.item) ? entry.item.date : null, wasDone = once && doneDays(entry.id).includes(once);
  const apart = wasDone && isRecurring(data) && !(once === todayKey() && occursOn({ ...data, exceptions: [] }, once));
  if (mode === 'rotate' && (kind !== 'task' || people.length < 2)) mode = 'everyone';
  let helpers = also === undefined ? (open ? 'all' : null) : also;
  if (helpers !== 'all') helpers = Array.isArray(helpers) ? [...new Set(helpers.filter((a) => m.people.has(a) && !people.includes(a)))] : null;
  if (Array.isArray(helpers) && !helpers.length) helpers = null;
  if (people.length >= 2 && mode === 'everyone') helpers = null;
  const sep = people.length >= 2 && mode === 'everyone';
  const hhFlag = !sep && (hh === undefined ? !!entry?.hhSet : !!hh), shared = hhFlag || !!helpers;
  const placeOfId = (x) => placeFor(m, x, people, mode, entry, helpers || shared || !!copyId);
  const handed = !!entry && kind === 'task' && isRecurring(entry.item) && !quiet && !apart && changesHands(entry, people, placeOfId(entry.id).mode);
  const doneToday = (past === false || handed) && entry ? doneDays(entry.id).includes(todayKey()) : false;
  const split = entry && kind === 'task' && !apart
    ? (past === false ? splitAt(entry.item, { ...entry.item, ...data, clearedBefore: entry.item.clearedBefore }, todayKey(), doneToday) : null) || (handed ? handAt(entry.item, data, todayKey(), doneToday) : null) || yes?.start || null : null;
  const id = (apart || (split && !yes) ? null : entry?.id) || copyId || uid();
  const fields = { ...cleanFields(kind, data, entry?.item || null), id };
  const spans = kind === 'habit' ? spansFor(entry && (m.items.get(entry.id) || entry), people, habitFirstDay(fields), todayKey(), (a) => doneDays(entry.id, a, true).includes(todayKey()), since) : {};
  // In one person's account, someone taken off couldn't read their own past days.
  const stays = entry && Object.keys(spans.gaps || {}).some((a) => !people.includes(a));
  const wanted = placeOfId(id), place = stays && wanted.mode === 'only' ? { mode: entry.mode === 'only' ? 'everyone' : entry.mode, space: 'items', key: famKey.item(id) } : wanted;
  if (apart) Object.assign(fields, startFields(fields, once >= todayKey() ? addDays(once, 1) : todayKey()));
  if (split) {
    fields.series = seriesOf(entry.id);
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
      rot = { from, ...(keep.length ? { prev: keep } : {}), ...keepSwaps(prev?.swaps, from, entry?.who || [], people) };
    }
  }
  if (split && place.mode === 'rotate') {
    // Whoever's turn is next, not whoever covers that day; days already given to someone stay given.
    const old = m.items.get(entry.id), next = nextOn(entry.item, split), turn = entry.mode === 'rotate' ? coverOf(m, old, next) || turnOf(m, old, next) : null, i = Math.max(0, people.indexOf(turn));
    rot = { from: split, ...keepSwaps(entry.rot?.swaps, split, entry.who, people) }; whoOut = [...people.slice(i), ...people.slice(0, i)];
  }
  const value = { kind, mode: place.mode, ...(place.mode === 'only' ? {} : { who: whoOut }), ...(rot ? { rot } : {}), ...(helpers ? { also: helpers } : {}), ...(hhFlag && place.mode !== 'only' ? { hh: true } : {}), ...(fol ? { followers: fol } : {}), ...spans, ...fields };
  const n = HH.famNorm(place.key, value, SCHEMA_VERSION);
  if (!n.ok) throw new Error('That item couldn’t be saved. Check its fields.');
  const ops = [{ space: place.space, k: place.key, v: n.v }];
  const moved = !!entry && !apart && (!split || yes) && (spaceOfEntry(m, entry) !== place.space || keyOfEntry(m, entry) !== place.key);
  const undo = [];
  if (moved) {
    ops.push({ space: spaceOfEntry(m, entry), k: keyOfEntry(m, entry), v: null });
    undo.push({ space: spaceOfEntry(m, entry), k: keyOfEntry(m, entry), v: valueOf(entry) }, { space: place.space, k: place.key, v: null });
  }
  const isOpen = place.mode !== 'only';
  const toggled = !!entry && moved && !(stays && wanted.mode === 'only') && people.length === 1 && entry.who.length === 1 && entry.who[0] === people[0] && (entry.mode === 'only') !== (place.mode === 'only');
  if (toggled) {
    const name = taskName(kind, data);
    const ok = await confirmDialog(isOpen ? `Make “${name}” a household ${kind}?` : `Make “${name}” only for the person it’s assigned to?`,
      isOpen ? 'Everyone in the household will see it, and the people you picked can check it off. Past check-offs come with it.' : 'It moves back to the person it’s assigned to, and the others stop seeing it. Past check-offs come with it.',
      { ok: 'Move' });
    if (!ok) return null;
    if (movingNow.has(entry.id)) { toast(`“${name}” is already being moved.`, { force: true }); return null; }
    movingNow.add(entry.id);
  }
  try {
  if (toggled) {
    const name = taskName(kind, data);
    // Check-offs move, so an un-tick can't fall back to the source.
    // From the latest state: a check-off just taken off elsewhere must not be carried.
    try { const S = await import('./sync.js'); await Promise.race([S.syncNow(), new Promise((r) => setTimeout(r, 5000))]); } catch { /* offline: this device's copy */ }
    const fresh = model() || m;
    const now = itemById(entry.id);
    if (!now || spaceOfEntry(fresh, now) !== spaceOfEntry(m, entry) || keyOfEntry(fresh, now) !== keyOfEntry(m, entry)) {
      toast(now ? `“${name}” was just changed. Open it again to edit it.` : `“${name}” was deleted meanwhile.`, { force: true });
      return null;
    }
    for (const [date, e] of fresh.done.get(entry.id) || []) {
      const list = moveDay(fresh, fresh.items.get(entry.id), e, date, { id, mode: place.mode, who: people, space: place.space });
      ops.push(...list); undo.push(...list.map(({ space, k }) => ({ space, k, v: storedAt(fresh, id, e, date, k) || null })));
    }
  }
  const stored = entry && (m.raw?.get(entry.id) || m.items.get(entry.id));
  if (entry && !apart && !toggled) for (const [d, e] of [...(yes && m.done.get(yes.id) || []), ...(m.done.get(entry.id) || [])]) {
    if (split && d < split) { if (yes) ops.push(...moveDay(m, stored, e, d, { id: yes.id, mode: entry.mode, who: entry.who, space: spaceOfEntry(m, entry) })); continue; }
    const to = !split && wasDone && d === once && !isRecurring(data) ? fields.date : d;
    if (id !== entry.id || to !== d || shape(place.mode) !== shape(entry.mode) || (place.mode === 'only' && moved)) ops.push(...moveDay(m, stored, e, d, { id, date: to, mode: place.mode, who: whoOut, space: place.space }));
  }
  if (split) {
    const ended = { ...valueOf(entry), ...endFields(entry.item, split), ...(past && handed ? { recur: clone(fields.recur) } : {}) };
    if (yes) ops.push({ space: spaceOfEntry(m, entry), k: keyOfEntry(m, { ...entry, id: yes.id }), v: { ...ended, id: yes.id, series: fields.series } });
    else if (leaving && entry.mode === 'only') ops.push(...rehome(m, entry, ended, split)); else ops.push({ space: spaceOfEntry(m, entry), k: keyOfEntry(m, entry), v: ended });
  }
  if (leaving) ops.push(...rehomeRest(m, entry, leaving));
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
