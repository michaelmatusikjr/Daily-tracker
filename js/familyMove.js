// A task or habit moved between your own list and the family, with its check-offs (via family.js).
import * as HH from './household.js';
import { getState, update, uid } from './store.js';
import { toast, confirmDialog } from './ui.js';
import { todayKey } from './dates.js';
import { isRecurring } from './logic.js';
import { rulesBefore } from './habitRules.js';
import { ctx } from './ctx.js';
import { deleteHooks, itemById, keyOfEntry, model, saveItem, single, spaceOfEntry, taskName, valueOf } from './family.js';

const { famKey } = HH;
const clone = (v) => JSON.parse(JSON.stringify(v));

/** Move a personal item to the family (owners), with Undo; the personal one is archived. */
export async function moveToFamily({ kind, personalId, data, who, mode, also, hh, open = false, followers, past = null }) {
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
  try { id = await saveItem({ entry: null, kind, data, who, mode, also, hh, open, followers, past, before: orig }); if (!id) return false; } catch (e) { toast(e.message, { force: true }); return false; }
  // Its check-offs come with it: the current user's own.
  const carried = await carryOwnDone(kind, orig, id);
  update((s) => {
    const x = (kind === 'task' ? s.tasks : s.habits).find((y) => y.id === personalId);
    if (x) { x.archived = true; if (kind === 'task') x.archivedOn = todayKey(); else x.off = (x.off || []).filter((r) => r.to); x.updatedAt = Date.now(); }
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
export async function moveToPersonal({ entry, data, past = null }) {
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
  for (const key of ['attachments', 'id', 'was']) delete base[key];
  const was = kind === 'habit' && !past ? rulesBefore(entry.item, base, todayKey()) : null;
  if (was) base.was = was;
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
