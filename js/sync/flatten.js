// Turns a profile into small sync records and back.
import { NLOG_ID_RE, RUN_RE, SCHEMA_VERSION, defaultSettings, defaultState, migrate, normBibleDay, normNlogEntry, normSleepEntry, normWorkoutLines, normalize, normalizers } from '../store.js';
import { PLAN_DAYS } from '../bibleLogic.js';
import { isValidKey } from '../dates.js';
import { DEVICE_ONLY_SETTINGS, newer } from './state.js';

// ---------- flatten ----------
export const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/**
 * A profile as records: Map k → v. The meta record holds only the name and avatar: the profile list's
 * order is per device (cosmetic), so reordering never writes a meta record – a meta record with a newer
 * time than a profile delete therefore always means a real edit (rename/avatar), see SYNC.md.
 */
export function flatten(pid, meta, s) {
  const m = new Map();
  m.set(`${pid}/meta`, { name: meta.name, avatar: meta.avatar });
  for (const t of s.tasks) m.set(`${pid}/task/${t.id}`, t);
  for (const x of s.habits) m.set(`${pid}/habit/${x.id}`, x);
  s.categories.forEach((c, i) => m.set(`${pid}/cat/${c.id}`, { id: c.id, name: c.name, color: c.color, order: i }));
  for (const e of s.exercises) m.set(`${pid}/ex/${e.id}`, e);
  for (const w of s.workouts) m.set(`${pid}/wo/${w.id}`, w);
  for (const [hid, days] of Object.entries(s.logs || {})) for (const [d, v] of Object.entries(days || {})) m.set(`${pid}/log/${hid}/${d}`, v);
  for (const [hid, days] of Object.entries(s.autoHabit || {})) for (const d of Object.keys(days || {})) m.set(`${pid}/auto/${hid}/${d}`, true);
  for (const [d, e] of Object.entries(s.journal || {})) m.set(`${pid}/journal/${d}`, e);
  for (const [d, e] of Object.entries(s.sleep || {})) m.set(`${pid}/sleep/${d}`, e);
  for (const [id, e] of Object.entries(s.nlog || {})) m.set(`${pid}/nlog/${id}`, e); // notification history (#170)
  // Bible plan ticks (#101): one record per run and plan day. The current run's ticks are under its run id (habit.bible.run), ended runs'
  // under theirs, so ending, starting or picking up a run never rewrites a tick record (only the habit record changes).
  const runOf = new Map((s.habits || []).map((x) => [x.id, x.bible?.run || 'r0']));
  for (const [hid, days] of Object.entries(s.bible || {})) for (const [n, v] of Object.entries(days || {})) m.set(`${pid}/btick/${hid}/${runOf.get(hid) || 'r0'}/${n}`, v);
  for (const [hid, runs] of Object.entries(s.bibleRuns || {})) for (const [run, days] of Object.entries(runs || {})) for (const [n, v] of Object.entries(days || {})) m.set(`${pid}/btick/${hid}/${run}/${n}`, v);
  for (const [k, v] of Object.entries(s.settings || {})) if (!DEVICE_ONLY_SETTINGS.has(k) && v !== undefined) m.set(`${pid}/set/${k}`, v);
  return m;
}

const KEY_RE = /^([A-Za-z0-9_-]{1,40})\/(meta|task|habit|cat|ex|wo|log|auto|journal|sleep|bible|btick|set|nlog)(?:\/(.+))?$/;
const DATED_RE = /^(.+)\/(\d{4}-\d{2}-\d{2})$/;
/** k → { pid, kind, id, date } or null. */
export function parseKey(k) {
  const m = typeof k === 'string' ? KEY_RE.exec(k) : null;
  if (!m) return null;
  const [, pid, kind, rest] = m;
  if (kind === 'meta') return rest === undefined ? { pid, kind } : null;
  if (!rest) return null;
  if (kind === 'log' || kind === 'auto') {
    const d = DATED_RE.exec(rest);
    return d && isValidKey(d[2]) ? { pid, kind, id: d[1], date: d[2] } : null;
  }
  if (kind === 'journal' || kind === 'sleep') return isValidKey(rest) ? { pid, kind, date: rest } : null;
  if (kind === 'nlog') return NLOG_ID_RE.test(rest) ? { pid, kind, id: rest } : null; // #170: one record per notification
  const okDay = (d) => Number(d) >= 1 && Number(d) <= PLAN_DAYS && String(Number(d)) === d;
  // `bible/<hid>/<day>`: written by schema 11–12 apps (before plan runs); read as the ticks of run 'r0' (see legacyBibleAlias).
  if (kind === 'bible') { const b = /^(.+)\/(\d{1,3})$/.exec(rest); return b && okDay(b[2]) ? { pid, kind, id: b[1], day: b[2] } : null; }
  if (kind === 'btick') { const b = /^(.+)\/([A-Za-z0-9_-]{1,40})\/(\d{1,3})$/.exec(rest); return b && RUN_RE.test(b[2]) && okDay(b[3]) ? { pid, kind, id: b[1], run: b[2], day: b[3] } : null; }
  return { pid, kind, id: rest };
}

/**
 * Bible plan ticks before plan runs (#101): apps with schema 11–12 write `<pid>/bible/<hid>/<day>`. They know no runs, so their ticks are
 * the run that existed before 1.27.0, 'r0' (the migration gives that id to every habit's plan then). Such a record is read as
 * `<pid>/btick/<hid>/r0/<day>` (latest edit wins across both keys); this app's shadow entries for the old key are renamed the same way.
 */
export function legacyBibleAlias(p) {
  const q = { pid: p.pid, kind: 'btick', id: p.id, run: 'r0', day: p.day };
  return { k: `${p.pid}/btick/${p.id}/r0/${p.day}`, p: q };
}
const LEGACY_BIBLE_RE = /^([A-Za-z0-9_-]{1,40})\/bible\/(.+)\/(\d{1,3})$/;
/** Rename a shadow's `bible/<hid>/<day>` entries to `btick/<hid>/r0/<day>` (the same value, time and pending flag). */
export function renameLegacyBible(sh) {
  let n = 0;
  for (const k of Object.keys(sh)) {
    const m = LEGACY_BIBLE_RE.exec(k);
    if (!m) continue;
    const ak = `${m[1]}/btick/${m[2]}/r0/${m[3]}`, e = sh[k], a = sh[ak];
    if (!a || newer(e[1], e[2], a[1], a[2])) sh[ak] = e;
    delete sh[k]; n++;
  }
  return n > 0;
}

const COLL = { task: 'tasks', habit: 'habits', ex: 'exercises', wo: 'workouts' };
/**
 * Validate a remote value with the import normalizers. Values written by an older schema are
 * migrated first. Returns { ok, v } (v = null for a tombstone).
 */
export function validateValue(p, v, sv) {
  if (v === null) return { ok: true, v: null };
  const version = Number.isInteger(sv) && sv >= 1 ? sv : SCHEMA_VERSION;
  try {
    switch (p.kind) {
      case 'meta': {
        if (!isObj(v) || typeof v.name !== 'string' || !v.name.trim()) return { ok: false };
        // A merge marker (#151) is kept only when it is valid as a whole; otherwise the record is an ordinary meta.
        const mg = validMarker(v.merged, p.pid);
        return { ok: true, v: { name: v.name.trim().slice(0, 40), avatar: normalizers.avatar(v.avatar), ...(mg ? { merged: mg } : {}) } }; // an older record's `order` is ignored
      }
      case 'task': case 'habit': case 'ex': case 'wo': {
        if (!isObj(v) || v.id !== p.id) return { ok: false };
        const coll = COLL[p.kind];
        const data = { version, [coll]: [v] };
        if (p.kind === 'wo') data.exercises = [{ id: v.exerciseId, name: 'x', type: 'strength' }];
        const out = migrate(data)[coll].find((x) => x.id === p.id);
        return out ? { ok: true, v: out } : { ok: false };
      }
      case 'cat': {
        if (!isObj(v) || v.id !== p.id || typeof v.name !== 'string' || !v.name.trim()) return { ok: false };
        return { ok: true, v: { id: p.id, name: v.name.trim().slice(0, 40), color: /^#[0-9a-f]{6}$/i.test(v.color) ? v.color : '#64748b', order: Number.isFinite(v.order) ? v.order : 0 } };
      }
      case 'log': return Number.isFinite(v) && v > 0 ? { ok: true, v: Math.min(v, 9999) } : { ok: false };
      case 'auto': return v === true ? { ok: true, v: true } : { ok: false };
      case 'journal': {
        const j = migrate({ version, journal: { [p.date]: v } }).journal[p.date];
        // An older app's mood-only entry has nothing left once the mood is gone: treat it as deleted so sync settles.
        if (!j && version < 11) return { ok: true, v: null };
        return j ? { ok: true, v: j } : { ok: false };
      }
      case 'sleep': { const e = normSleepEntry(v); return e ? { ok: true, v: e } : { ok: false }; }
      case 'nlog': { const e = normNlogEntry(v); return e ? { ok: true, v: e } : { ok: false }; }
      case 'bible': case 'btick': {
        // A record from a v1.24.0 device (sv < 12) has one tick per passage: marked, and expanded to chapter rows by normalize() once the habit's plan is known.
        const e = normBibleDay(isObj(v) && Array.isArray(v.legacy) ? v.legacy : v);
        return e ? { ok: true, v: version < 12 || (isObj(v) && v.legacy) ? { legacy: e } : e } : { ok: false };
      }
      case 'set': {
        if (p.id === 'workoutHabit') {
          // Shape only: whether the habits exist is checked by normalize() after the records are applied (no habits are known here).
          // Schema 14: a list of lines { habitId, types }. A record from an older app is the single link { habitId, types } (line 1),
          // or 1.24.0's { habitIds, filter }, passed on as a list of candidates: normalize() keeps the first habit that exists.
          if (!isObj(v) && !Array.isArray(v)) return { ok: false };
          const w = normWorkoutLines(v);
          return { ok: true, v: w.fromList ? { habitIds: w.candidates, types: w.types } : w.lines };
        }
        if (DEVICE_ONLY_SETTINGS.has(p.id) || !(p.id in defaultSettings())) return { ok: false };
        const s = migrate({ version, settings: { [p.id]: v } }).settings[p.id];
        return s === undefined ? { ok: false } : { ok: true, v: s };
      }
      default: return { ok: false };
    }
  } catch { return { ok: false }; }
}

const PID_RE = /^[A-Za-z0-9_-]{1,40}$/;
/** A merge marker's `merged` (SYNC.md › One profile per account), or null when anything in it is off. */
export function validMarker(m, pid) {
  if (!isObj(m) || !PID_RE.test(m.into) || m.into === pid || typeof m.id !== 'string' || m.id.length > 40 || !Number.isFinite(m.at)) return null;
  if (typeof m.label !== 'string' || !m.label.trim() || m.label.length > 60) return null;
  if (m.cat !== null && !(typeof m.cat === 'string' && PID_RE.test(m.cat))) return null;
  if (!Number.isFinite(m.orderOff) || !Number.isFinite(m.todayOff)) return null;
  const okMap = (o, val) => isObj(o) && Object.keys(o).length <= 500 && Object.entries(o).every(([k, v]) => PID_RE.test(k) && val(v));
  if (!okMap(m.cats, (v) => typeof v === 'string' && PID_RE.test(v))) return null;
  if (!okMap(m.exNames, (v) => typeof v === 'string' && v.trim() && v.length <= 60)) return null;
  return { into: m.into, id: m.id, at: m.at, label: m.label, cat: m.cat, cats: { ...m.cats }, exNames: { ...m.exNames }, orderOff: m.orderOff, todayOff: m.todayOff };
}

/** A fresh base for a profile rebuilt from the account: no example categories, onboarded. */
export function emptyBase() {
  const s = defaultState();
  s.categories = [];
  s.settings.onboarded = true;
  return s;
}

/**
 * A habit record from a schema 11–12 app (no plan runs) over this device's habit (#101): it knows only run 'r0', so the local run id,
 * `from`, `firstStart` (when the plan is the same) and the ended runs are kept instead of being dropped.
 */
export function keepLocalRuns(local, v) {
  if (!local || (!local.bibleHistory?.length && (!local.bible || (local.bible.run === 'r0' && !local.bible.from)))) return v;
  const out = { ...v };
  if (local.bibleHistory?.length) out.bibleHistory = local.bibleHistory;
  if (out.bible && local.bible && out.bible.plan === local.bible.plan) {
    out.bible = { ...out.bible, run: local.bible.run };
    if (local.bible.from) out.bible.from = local.bible.from;
    if (local.bible.firstStart) out.bible.firstStart = local.bible.firstStart;
  }
  return out;
}
/** Apply validated records ({ p, v }) to a copy of state s. Returns the normalized result. */
export function applyRecords(s, recs) {
  const next = JSON.parse(JSON.stringify(s));
  // Bible ticks by run (#101): label this device's ticks with the runs they belong to now (before any habit record moves a habit to
  // another run), apply the tick records by run, and let normalize() put the habit's current run (after the records) in `bible`.
  let ticks = null;
  if (recs.some((r) => r.p.kind === 'btick' || r.p.kind === 'habit')) {
    ticks = {};
    const runOf = new Map(next.habits.map((x) => [x.id, x.bible?.run || 'r0']));
    for (const [hid, runs] of Object.entries(next.bibleRuns || {})) ticks[hid] = JSON.parse(JSON.stringify(runs || {}));
    for (const [hid, days] of Object.entries(next.bible || {})) {
      const run = runOf.get(hid) || 'r0';
      ticks[hid] = ticks[hid] || {};
      ticks[hid][run] = { ...(ticks[hid][run] || {}), ...days };
    }
  }
  const maps = {};
  const mapOf = (coll) => maps[coll] || (maps[coll] = new Map(next[coll].map((x, i) => [x.id, { x, i }])));
  const catOrder = new Map();
  for (const rec of recs) {
    const { p } = rec;
    let { v } = rec;
    if (p.kind === 'habit' && v && Number.isInteger(rec.sv) && rec.sv < 13) v = keepLocalRuns(mapOf('habits').get(p.id)?.x, v);
    // An exercise record from an older app (schema < 17) has no implement: it was filled in as Barbell. Keep the implement this device
    // has (the older app cannot change it); an older app that switched the type to bodyweight or cardio is a real change and applies.
    if (p.kind === 'ex' && v && Number.isInteger(rec.sv) && rec.sv < 17 && v.type === 'strength' && v.implement === 'barbell') {
      const local = mapOf('exercises').get(p.id)?.x;
      if (local && local.type === 'strength' && local.implement && local.implement !== 'bodyweight') v = { ...v, implement: local.implement };
    }
    if (COLL[p.kind] || p.kind === 'cat') {
      const coll = COLL[p.kind] || 'categories';
      const m = mapOf(coll);
      if (v === null) m.delete(p.id);
      else {
        const cur = m.get(p.id);
        const val = p.kind === 'cat' ? { id: v.id, name: v.name, color: v.color } : v;
        if (p.kind === 'cat') catOrder.set(p.id, v.order);
        m.set(p.id, { x: val, i: cur ? cur.i : Infinity });
      }
    } else if (p.kind === 'log' || p.kind === 'auto') {
      const field = p.kind === 'log' ? 'logs' : 'autoHabit';
      const days = next[field][p.id] || (next[field][p.id] = {});
      if (v === null) { delete days[p.date]; if (!Object.keys(days).length && p.kind === 'auto') delete next[field][p.id]; }
      else days[p.date] = v;
    } else if (p.kind === 'journal') {
      if (v === null) delete next.journal[p.date]; else next.journal[p.date] = v;
    } else if (p.kind === 'sleep') {
      if (v === null) delete next.sleep[p.date]; else next.sleep[p.date] = v;
    } else if (p.kind === 'nlog') {
      next.nlog = next.nlog || {};
      if (v === null) delete next.nlog[p.id]; else next.nlog[p.id] = v;
    } else if (p.kind === 'btick') {
      const runs = ticks[p.id] || (ticks[p.id] = {});
      const days = runs[p.run] || (runs[p.run] = {});
      if (v === null) { delete days[p.day]; if (!Object.keys(days).length) delete runs[p.run]; } else days[p.day] = v;
    } else if (p.kind === 'set') {
      if (v === null) next.settings[p.id] = defaultSettings()[p.id]; else next.settings[p.id] = v;
    }
  }
  for (const [coll, m] of Object.entries(maps)) {
    const list = [...m.values()].map((e, n) => ({ ...e, n }));
    list.sort((a, b) => (a.i === b.i ? a.n - b.n : a.i - b.i));
    next[coll] = list.map((e) => e.x);
  }
  if (catOrder.size) {
    const ord = (c, i) => (catOrder.has(c.id) ? catOrder.get(c.id) : i);
    next.categories = next.categories.map((c, i) => ({ c, o: ord(c, i), i })).sort((a, b) => a.o - b.o || a.i - b.i).map((x) => x.c);
  }
  if (ticks) { next.bible = {}; next.bibleRuns = ticks; } // normalize() moves each habit's current run into `bible`
  return normalize(next);
}
