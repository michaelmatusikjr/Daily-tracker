// Normalizers for exercises and workouts.
import { IMPLEMENT_IDS } from '../workouts.js';
import { isValidKey } from '../dates.js';
import { normWorkoutLines, set_lastDropped, uid } from './schema.js';
import { dedupeIds, isObj, str } from './normalize.js';

// ---------- Workouts ----------
const num = (v, max) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(v, max) : null);
const int = (v, max) => { const n = num(v, max); return n === null ? null : Math.round(n); };

export function normExercise(e) {
  if (!isObj(e) || !str(e.name).trim()) return null;
  // Case-insensitive; unknown types are resolved after the workouts are read (see normWorkoutData). The old type 'bodyweight' is a strength
  // exercise with the implement Bodyweight (#135); a strength exercise always has an implement (Barbell when none is stored); cardio has none.
  let type = ['strength', 'cardio', 'bodyweight'].includes(str(e.type).trim().toLowerCase()) ? str(e.type).trim().toLowerCase() : null;
  let implement = IMPLEMENT_IDS.includes(str(e.implement).trim().toLowerCase()) ? str(e.implement).trim().toLowerCase() : null;
  if (type === 'bodyweight') { type = 'strength'; implement = 'bodyweight'; }
  if (type === 'strength' && !implement) implement = 'barbell';
  return {
    id: str(e.id, 40) || uid(), name: str(e.name, 60).trim(), type,
    ...(type === 'strength' || type === null ? { implement } : {}),
    archived: !!e.archived, createdAt: Number.isFinite(e.createdAt) ? e.createdAt : Date.now(),
  };
}

// Sanity caps (form input is validated against the same limits).
export const CAPS = { reps: 1000, sets: 100, weight: { lb: 2000, kg: 1000 }, time: 24 * 3600, distance: 1000 };

function normLine(l, wu) {
  if (!isObj(l)) return null;
  // A line may keep its own unit when it was left unchanged while editing in the other unit.
  const unit = l.unit === 'kg' || l.unit === 'lb' ? l.unit : null;
  const line = { weight: num(l.weight, CAPS.weight[unit || wu]), sets: int(l.sets, CAPS.sets), reps: int(l.reps, CAPS.reps) };
  if (unit && unit !== wu) line.unit = unit;
  return [line.weight, line.sets, line.reps].some((v) => v !== null && v > 0) ? line : null;
}

/** #146: per-set times of a full-screen workout: [{ w: warm-up?, wt, r, s }] (a skipped warm-up has `skip: true` and no `s`). Bad entries are dropped. */
export function normSetTimes(arr) {
  const out = [];
  for (const t of Array.isArray(arr) ? arr : []) {
    if (!isObj(t) || typeof t.w !== 'boolean' || !Number.isFinite(t.wt) || t.wt < 0 || !Number.isInteger(t.r) || t.r < 0 || t.r > 1000) continue;
    if (t.wt > 10000) continue;
    const e = { w: t.w, wt: Math.round(t.wt * 100) / 100, r: t.r };
    if (t.skip === true && t.w && t.s === undefined) e.skip = true;
    else if (Number.isInteger(t.s) && t.s >= 0 && t.s <= 86400 && t.skip !== true) e.s = t.s;
    else continue;
    out.push(e);
    if (out.length >= 60) break;
  }
  return out;
}

export function normWorkout(w) {
  if (!isObj(w) || !isValidKey(w.date) || typeof w.exerciseId !== 'string' || !w.exerciseId) return null;
  const out = {
    id: str(w.id, 40) || uid(), date: w.date, exerciseId: w.exerciseId.slice(0, 40),
    weightUnit: w.weightUnit === 'kg' ? 'kg' : 'lb',
    time: num(w.time, CAPS.time), // seconds
    distance: num(w.distance, CAPS.distance), distanceUnit: w.distanceUnit === 'km' ? 'km' : 'mi',
    note: str(w.note, 300), createdAt: Number.isFinite(w.createdAt) ? w.createdAt : Date.now(),
  };
  out.lines = (Array.isArray(w.lines) ? w.lines : []).map((l) => normLine(l, out.weightUnit)).filter(Boolean).slice(0, 30);
  if (!out.lines.length && !(out.time > 0) && !(out.distance > 0)) return null; // nothing logged
  // #118: reps completed when a lift was not completed (fewer than the planned reps); anything else is a normal, successful entry.
  const planned = out.lines.reduce((n, l) => n + (l.reps > 0 ? l.reps * Math.max(1, l.sets || 1) : 0), 0);
  if (Number.isInteger(w.repsDone) && w.repsDone >= 0 && w.repsDone < planned) out.repsDone = w.repsDone;
  const times = normSetTimes(w.setTimes); // #146
  if (times.length) out.setTimes = times;
  return out;
}

export function normWorkoutData(data, out) {
  const s = out.settings;
  if (!['lb', 'kg'].includes(s.weightUnit)) s.weightUnit = 'lb';
  if (!['mi', 'km'].includes(s.distanceUnit)) s.distanceUnit = 'mi';
  out.exercises = dedupeIds((Array.isArray(data.exercises) ? data.exercises : []).map(normExercise).filter(Boolean)).slice(0, 500);
  out.workouts = dedupeIds((Array.isArray(data.workouts) ? data.workouts : []).map(normWorkout).filter(Boolean)).slice(-20000);
  // Unknown type: Cardio when any of its entries has a distance, otherwise Strength.
  for (const e of out.exercises) {
    if (!e.type) e.type = out.workouts.some((w) => w.exerciseId === e.id && w.distance > 0) ? 'cardio' : 'strength';
    if (e.type === 'cardio') delete e.implement;
    else if (!e.implement) e.implement = 'barbell';
  }
  // A workout pointing at a missing exercise gets a placeholder exercise, so no history is lost.
  const known = new Set(out.exercises.map((e) => e.id));
  for (const w of out.workouts) {
    if (known.has(w.exerciseId)) continue;
    known.add(w.exerciseId);
    out.exercises.push({ id: w.exerciseId, name: 'Unknown exercise', type: w.lines.length ? 'strength' : 'cardio', ...(w.lines.length ? { implement: 'barbell' } : {}), archived: false, createdAt: Date.now() });
  }
  // Workout → habit links (#106): lines of { habitId, types }; only an active checkbox habit can be linked, anything else becomes an empty line.
  // 1.24.0's `habitIds` (several habits, one setting) keeps the first one that exists (the others keep their checks as ordinary checks).
  const wl = normWorkoutLines(s.workoutHabit);
  const usable = (id) => out.habits.some((x) => x.id === id && !x.archived && x.goal.type === 'check' && !x.bible);
  let lines = wl.lines;
  let dropped = [];
  if (wl.fromList) {
    const usableIds = wl.candidates.filter(usable);
    dropped = usableIds.slice(1);
    lines = usableIds.length ? [{ habitId: usableIds[0], types: wl.types }] : [];
  }
  set_lastDropped(dropped.length);
  s.workoutHabit = lines.map((l) => ({ habitId: l.habitId && usable(l.habitId) ? l.habitId : null, types: l.types }));
  const habitIds = new Set(out.habits.map((x) => x.id));
  out.autoHabit = {};
  if (isObj(data.autoHabit)) {
    for (const [hid, days] of Object.entries(data.autoHabit)) {
      if (!habitIds.has(hid) || !isObj(days)) continue;
      const clean = {};
      for (const k of Object.keys(days)) if (isValidKey(k) && days[k] === true) clean[k] = true;
      if (Object.keys(clean).length && !dropped.includes(hid)) out.autoHabit[hid] = clean;
    }
  }
}
