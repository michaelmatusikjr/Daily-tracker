// A task or habit moved between your own list and the family, with its check-offs (via family.js).
import * as HH from './household.js';
import { getState, update, uid } from './store.js';
import { toast, confirmDialog } from './ui.js';
import { todayKey } from './dates.js';
import { endFields, habitStart, isPerWeek, isRecurring, isTaskDone } from './logic.js';
import { gapsOf, habitFrom, oldLog, othersPast, sharedFrom } from './houseHabits.js';
import { handAt, nextOn, seriesOf, startFields } from './taskEdit.js';
import { sharedTasks } from './sharedPast.js';
import { COUNT_MAX, rulesBefore } from './habitRules.js';
import { ctx } from './ctx.js';
import { deleteHooks, doerOf, doneDays, itemById, keyOfEntry, model, saveItem, single, spaceOfEntry, taskName, valueOf } from './family.js';

const { famKey } = HH;
const clone = (v) => JSON.parse(JSON.stringify(v));
/** The day a repeating task starts for its new people; null: its past goes along. Other people get no days from before as misses. */
const newStart = (kind, t, next, done) => (kind === 'task' && isRecurring(t) && isRecurring(next) ? handAt(t, next, todayKey(), done) : null);
const startOn = (t, start) => { const f = startFields(t, start); return f.clearedBefore ? { date: nextOn(t, start) } : f; };
const fromDay = (start) => `From ${start === todayKey() ? 'today' : 'tomorrow'} on`;

/** Move a personal item to the family (owners), with Undo; the personal one is archived. */
export async function moveToFamily({ kind, personalId, data, who, mode, also, hh, open = false, followers, past = null }) {
  const st = getState();
  const list = kind === 'task' ? st.tasks : st.habits;
  const orig = list.find((x) => x.id === personalId);
  if (!orig) return false;
  const name = taskName(kind, data), me = model()?.me;
  const start = mode === 'anyone' && who.includes(me) ? null : newStart(kind, orig, data, isTaskDone(orig, todayKey()));
  const ok = await confirmDialog(`Move “${name}” to the family?`,
    start ? `${fromDay(start)} it is shared as you chose. The days before stay on your own list.` : kind === 'habit'
      ? 'It moves out of your own list and is shared as you chose. Its past check-offs come with it, so the people it’s shared with see them too.'
      : 'It moves out of your own list and is shared as you chose. Its past check-offs come with it, so the people it’s shared with see them too.',
    { ok: 'Move' });
  if (!ok) return false;
  const snap = clone(orig);
  const index = list.indexOf(orig);
  let id;
  try { id = await saveItem({ entry: null, kind, data: start ? { ...data, ...startOn(data, start) } : { ...data, ...(kind === 'task' && isRecurring(orig) && orig.exceptions?.length ? { skipDays: orig.exceptions } : {}) }, who, mode, also, hh, open, followers, past, before: orig, since: kind === 'habit' && who.includes(me) ? { [me]: hadFrom(orig) } : null }); if (!id) return false; } catch (e) { toast(e.message, { force: true }); return false; }
  // Its check-offs come with it: the current user's own.
  const carried = start ? [] : await carryOwnDone(kind, orig, id);
  update((s) => {
    const x = (kind === 'task' ? s.tasks : s.habits).find((y) => y.id === personalId);
    if (x) { x.archived = true; if (kind === 'task') x.archivedOn = start || todayKey(); else { x.off = (x.off || []).filter((r) => r.to); if (!start) { x.sharedAs = id; const days = carried.map((k) => k.split('/')[2]).sort(); if (days.length) x.carriedFrom = days[0]; else delete x.carriedFrom; } } x.updatedAt = Date.now(); }
  });
  toast(`Moved “${name}” to the family`, {
    action: 'Undo',
    onAction: async () => {
      const e = itemById(id);
      if (e) await HH.famWrite([{ space: spaceOfEntry(model(), e), k: keyOfEntry(model(), e), v: null }, ...carried.map((k) => ({ space: 'done', k, v: null }))]).catch(() => {});
      update((s) => {
        const x = (kind === 'task' ? s.tasks : s.habits).find((y) => y.id === personalId);
        if (x) { x.archived = !!snap.archived; if (kind === 'task') { if (snap.archived) x.archivedOn = snap.archivedOn; else delete x.archivedOn; } else for (const f of ['sharedAs', 'carriedFrom']) delete x[f]; x.updatedAt = Date.now(); }
        if (!x && kind === 'task') s.tasks.splice(Math.min(index, s.tasks.length), 0, snap);
      });
      ctx.rerender();
    },
  });
  return true;
}
const CARRY_MAX = 120;
/** No day before the oldest check-off that comes along counts as missed. */
function hadFrom(hb) {
  const start = habitStart(getState(), hb), days = Object.keys(ownDoneDays('habit', hb)).sort();
  return days.length >= CARRY_MAX && days[0] > start ? days[0] : start;
}
function ownDoneDays(kind, x) {
  const out = {};
  if (kind === 'task') {
    if (isRecurring(x)) for (const d of Object.keys(x.doneDates || {})) { if (x.doneDates[d]) out[d] = { n: 1, at: x.doneAt?.[d] || Date.now(), d }; }
    else if (x.done) out[x.date] = { n: 1, at: x.completedAt || Date.now(), d: x.doneOn || x.date };
  } else {
    const logs = getState().logs[x.id] || {};
    for (const [d, raw] of Object.entries(logs)) { const n = Math.min(COUNT_MAX, Math.round(Number(raw))); if (Number.isFinite(n) && n >= 1) out[d] = { n, at: x.doneAt?.[d] || Date.now(), d }; }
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
  const ops = Object.entries(days).map(([d, r]) => ({ space: 'done', k: keyOf(d), v: { n: r.n, at: r.at, d: r.d, by: m.me } }));
  try { await HH.famWrite(ops); } catch { return []; }
  ctx.rerender();
  return ops.map((o) => o.k);
}
/** The days `aid` checked a habit off, whoever it is for now. */
function pastTicks(m, e, aid) {
  const by = (r) => (e.mode === 'everyone' ? r.per[aid]?.n > 0 : e.mode === 'only' ? r.only?.n > 0 && (r.only.did || r.only.target) === aid : r.any?.n > 0 && doerOf(m, r, r.any) === aid);
  return [...(m.done.get(e.id) || [])].filter(([, r]) => by(r)).map(([d]) => d);
}
export async function moveToPersonal({ entry, data, past = null }) {
  const m = model();
  if (!m || m.role !== 'owner') return false;
  const kind = entry.kind;
  const name = taskName(kind, data);
  const start = entry.who.length === 1 && entry.who[0] === m.me ? null : newStart(kind, entry.item, data, doneDays(entry.id).includes(todayKey()));
  const kept = kind === 'habit' ? othersPast(m.items.get(entry.id) || entry, m.me, todayKey(), (a) => pastTicks(m, entry, a)) : null;
  const ok = await confirmDialog(`Move “${name}” to your own list?`, kept ? 'Nobody else will see it from now on. Their past days with it stay with them, and your own check-offs come with it.' : start ? `${fromDay(start)} nobody else will see it. The days before stay with the household.` : 'Nobody else will see it. Your own check-offs come with it.', { ok: 'Move' });
  if (!ok) return false;
  const mineDone = {};
  for (const [date, e] of m.done.get(entry.id) || []) {
    const rec = entry.mode === 'only' ? e.only : single(entry) ? e.any : e.per[m.me];
    if (rec && !(start && date < start) && (entry.mode !== 'only' || entry.who[0] === m.me)) mineDone[date] = rec;
  }
  const base = clone(data);
  for (const key of ['attachments', 'id', 'was', 'series']) delete base[key];
  const was = kind === 'habit' && !past ? rulesBefore(entry.item, base, todayKey()) : null;
  if (was) base.was = was;
  // Its days from before it was shared: only the newest went along.
  const own = kind === 'habit' && entry.who.includes(m.me) ? sharedFrom(getState(), m.items.get(entry.id)) : null, ownLog = own ? oldLog(getState(), own) : {};
  if (kind === 'habit') base.createdAt = own ? habitStart(getState(), own) : entry.who.includes(m.me) ? habitFrom(m, m.items.get(entry.id), m.me) : todayKey();
  const off = kind === 'habit' ? gapsOf(entry, m.me).filter((r) => r.to) : [];
  if (off.length && entry.who.includes(m.me)) base.off = off;
  const rests = [...(own?.paused || []), ...(own?.off || [])];
  if (rests.length) base.paused = [...(base.paused || []), ...rests];
  const newId = uid();
  // Back on the list it came from: the days before it was shared are still there, so it goes on from that day.
  const had = kind === 'task' && !start && isRecurring(base) && !isPerWeek(base) ? sharedTasks(getState(), m).get(entry.id) : null, added = had ? Object.keys(mineDone).filter((d) => d < had.cut && !isTaskDone(had.t, d) && !had.t.exceptions?.includes(d)) : [];
  // The family item goes first: if that fails nothing was created (no duplicate).
  const space = spaceOfEntry(m, entry), key = keyOfEntry(m, entry), snap = valueOf(entry);
  try { await HH.famWrite([{ space, k: key, v: start ? { ...snap, ...endFields(entry.item, start) } : kept ? { ...snap, ...(entry.mode === 'only' ? {} : { who: kept.who }), since: kept.since, gaps: kept.gaps } : null }]); } catch (err) { toast(err.message || 'That couldn’t be moved.', { force: true }); return false; }
  if (!start) for (const fn of deleteHooks) { try { fn(entry.id); } catch { /* ignore */ } }
  update((s) => {
    if (kind === 'task') {
      const maxOrder = s.tasks.reduce((x, t) => Math.max(x, t.order || 0), 0);
      const old = had && s.tasks.find((x) => x.id === had.t.id);
      const t = { notes: '', time: null, duration: null, category: null, reminder: null, reminderAt: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], createdAt: Date.now(), ...base, ...(start || old ? startFields(base, start || had.cut) : {}), ...(old ? { series: seriesOf(had.t) } : {}), id: newId, order: maxOrder + 1 };
      if (old) for (const d of added) { old.doneDates[d] = true; old.doneAt = { ...old.doneAt, [d]: mineDone[d].at }; }
      for (const [date, rec] of Object.entries(mineDone)) {
        if (old && date < had.cut) continue;
        if (isRecurring(t)) { t.doneDates[date] = true; t.doneAt = { ...(t.doneAt || {}), [date]: rec.at }; }
        else if (date === t.date) { t.done = true; t.completedAt = rec.at; }
      }
      s.tasks.push(t);
    } else {
      const maxOrder = s.habits.reduce((x, h) => Math.max(x, h.order || 0), 0);
      s.habits.push({ archived: false, createdAt: todayKey(), ...base, id: newId, order: maxOrder + 1 });
      if (own || Object.keys(mineDone).length) {
        s.logs[newId] = ownLog;
        for (const [date, rec] of Object.entries(mineDone)) { s.logs[newId][date] = rec.n; s.habits[s.habits.length - 1].doneAt = { ...(s.habits[s.habits.length - 1].doneAt || {}), [date]: rec.at }; }
      }
    }
  });
  ctx.rerender();
  toast(`Moved “${name}” to your own list`, {
    action: 'Undo',
    onAction: async () => {
      await HH.famWrite([{ space, k: key, v: snap }]).catch(() => {});
      update((s) => { if (kind === 'task') { s.tasks = s.tasks.filter((x) => x.id !== newId); const old = had && s.tasks.find((x) => x.id === had.t.id); if (old) for (const d of added) { delete old.doneDates[d]; delete old.doneAt?.[d]; } } else { s.habits = s.habits.filter((x) => x.id !== newId); delete s.logs[newId]; } });
      ctx.rerender();
    },
  });
  return true;
}
