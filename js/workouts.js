// Workout domain logic: units, time parsing/formatting, summaries, personal records,
// chart data and the optional workout → habit link. Pure functions on state.
import { todayKey, startOfWeek } from './dates.js';

const LB = 0.45359237;
const MI = 1.609344;

// ---------- Units ----------
export const weightLabel = (u) => (u === 'kg' ? 'kg' : 'lbs');
export const distLabel = (u) => (u === 'km' ? 'km' : 'mi');
export const toKg = (v, u) => (u === 'kg' ? v : v * LB);
export const toKm = (v, u) => (u === 'km' ? v : v * MI);
export const fromKg = (kg, u) => (u === 'kg' ? kg : kg / LB);
export const fromKm = (km, u) => (u === 'km' ? km : km / MI);

/** Trim a number for display: up to `dp` decimals, no trailing zeros. */
export function trimNum(v, dp = 2) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '';
  return String(Number(v.toFixed(dp)));
}

/** Weight in the display unit. Values logged in another unit are converted and rounded to 0.5. */
export function convWeight(v, fromUnit, toUnit) {
  if (v === null) return null;
  if (fromUnit === toUnit) return v;
  return Math.round(fromKg(toKg(v, fromUnit), toUnit) * 2) / 2;
}
export function convDist(v, fromUnit, toUnit) {
  if (v === null) return null;
  if (fromUnit === toUnit) return v;
  return Math.round(fromKm(toKm(v, fromUnit), toUnit) * 100) / 100;
}

// ---------- Time ----------
const THOUSANDS = /^\d{1,3}(,\d{3})+$/;
const MAX_TIME = 24 * 3600;

/** Human text for a duration: "25 min 30 s", "1 h 15 min", "45 s". */
export function describeTime(sec) {
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), x = sec % 60;
  return [h && `${h} h`, m && `${m} min`, x && `${x} s`].filter(Boolean).join(' ') || '0 s';
}

/**
 * Read a time box. Accepts "90s", "45m", "1h", "1h15m", "25m30s", "1h15", and:
 *  - a plain number: minutes for cardio, seconds for strength
 *  - "a:bb": strength = m:ss; cardio = m:ss when a ≥ 6 (e.g. 25:30), h:mm when a ≤ 5 (e.g. 1:15)
 *  - "a:bb:cc": always h:mm:ss
 * `flip` swaps the reading of an ambiguous "a:bb". Returns { sec, text, ambiguous, altText } or
 * { error } (empty input → { sec: null }).
 */
export function readTime(input, type = 'cardio', flip = false) {
  const raw = String(input ?? '').trim().toLowerCase();
  if (!raw) return { sec: null, text: '' };
  if (THOUSANDS.test(raw)) return { error: 'Don’t use thousands separators – e.g. 1000, or 2.5 for a decimal.' };
  const s = raw.replace(',', '.');
  const ok = (sec, extra = {}) => {
    if (!Number.isFinite(sec) || sec < 0) return { error: 'That time can’t be read.' };
    if (sec > MAX_TIME) return { error: 'That’s more than 24 hours.' };
    return { sec: Math.round(sec), text: describeTime(sec), ambiguous: false, ...extra };
  };
  let m = s.match(/^(?:(\d+(?:\.\d+)?)\s*h(?:rs?|ours?)?)?\s*(?:(\d+(?:\.\d+)?)\s*m(?:in|ins|inutes?)?)?\s*(?:(\d+(?:\.\d+)?)\s*s(?:ecs?|econds?)?)?$/);
  if (m && (m[1] || m[2] || m[3])) return ok((parseFloat(m[1] || 0) * 3600) + (parseFloat(m[2] || 0) * 60) + parseFloat(m[3] || 0));
  m = s.match(/^(\d+)\s*h\s*(\d+)$/);
  if (m) return ok(Number(m[1]) * 3600 + Number(m[2]) * 60);
  if (/^\d*\.?\d+$/.test(s)) return ok(parseFloat(s) * (type === 'cardio' ? 60 : 1));
  m = s.match(/^(\d+):([0-5]\d)$/);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]);
    const asMs = a * 60 + b, asHm = a * 3600 + b * 60;
    const defaultMs = type !== 'cardio' || a >= 6;
    const canHm = asHm <= MAX_TIME;
    const ambiguous = canHm; // both readings are possible
    const useMs = ambiguous && flip ? !defaultMs : defaultMs || !canHm;
    const sec = useMs ? asMs : asHm;
    return ok(sec, { ambiguous, altText: ambiguous ? describeTime(useMs ? asHm : asMs) : '' });
  }
  m = s.match(/^(\d+):([0-5]\d):([0-5]\d)$/);
  if (m) return ok(Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]));
  return { error: type === 'cardio' ? 'Time: minutes (30), m:ss (25:30), h:mm (1:15) or 1h15m.' : 'Time: seconds (45), m:ss (1:30) or 1m30s.' };
}

/** Seconds, null for empty, NaN when unreadable (kept for callers that only need the value). */
export function parseTime(input, type = 'cardio', flip = false) {
  const r = readTime(input, type, flip);
  return r.error ? NaN : r.sec;
}

const p2 = (n) => String(n).padStart(2, '0');
/** 90 → "1:30", 3725 → "1:02:05" */
export function fmtClock(sec) {
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${p2(m)}:${p2(s)}` : `${m}:${p2(s)}`;
}
/** Cardio durations: "30 min", "1 h 15 min", or a clock when seconds matter. */
export function fmtLong(sec) {
  sec = Math.round(sec);
  if (sec % 60) return fmtClock(sec);
  const min = sec / 60;
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), mm = min % 60;
  return mm ? `${h} h ${mm} min` : `${h} h`;
}
/** Value for the time input when editing. */
export function timeInputValue(sec, type) {
  if (sec === null || sec === undefined) return '';
  if (type === 'cardio') {
    if (sec % 60 === 0) return String(sec / 60);
    return sec < 6 * 60 || sec >= 3600 ? `${Math.floor(sec / 3600)}:${p2(Math.floor((sec % 3600) / 60))}:${p2(sec % 60)}` : fmtClock(sec);
  }
  return sec < 60 ? String(sec) : fmtClock(sec);
}
/** Pace per display unit, e.g. "12:00/mi". */
export function paceText(w, settings) {
  if (!(w.time > 0) || !(w.distance > 0)) return '';
  const d = fromKm(toKm(w.distance, w.distanceUnit), settings.distanceUnit);
  return `${fmtClock(w.time / d)}/${distLabel(settings.distanceUnit)}`;
}

// ---------- Summaries ----------
/** A line's weight unit: its own (kept when edited in the other unit) or the entry's. */
export const lineUnit = (l, w) => l.unit || w.weightUnit;

// ---------- Failed lifts (#118) ----------
/** Reps planned by a strength entry (sets × reps summed over its lines; a line without sets counts as one set). */
export const plannedReps = (w) => w.lines.reduce((n, l) => n + (l.reps > 0 ? l.reps * Math.max(1, l.sets || 1) : 0), 0);
/** An entry saved with "Completed all reps" off (`repsDone` = reps completed, fewer than planned). Older entries and complete ones have no `repsDone`. */
export const isFailed = (w) => Number.isInteger(w.repsDone) && w.repsDone >= 0 && w.repsDone < plannedReps(w);

function lineParts(l, wu, settings, compact) {
  const w = l.weight !== null && l.weight > 0 ? trimNum(convWeight(l.weight, wu, settings.weightUnit), 1) : null;
  const sr = l.sets && l.reps ? `${l.sets}${compact ? '×' : ' × '}${l.reps}` : l.reps ? `${l.reps} reps` : l.sets ? `${l.sets} set${l.sets === 1 ? '' : 's'}` : '';
  return { w, sr };
}

/** "225 lbs · 3 × 5" | "225 × 3×5, 245 × 1×3" | "1:30" | "30 min · 2.5 mi · 12:00/mi" */
export function workoutSummary(w, ex, settings) {
  const parts = [];
  if (exKind(ex) !== 'cardio') {
    if (w.lines.length === 1) {
      const { w: wt, sr } = lineParts(w.lines[0], lineUnit(w.lines[0], w), settings, false);
      if (wt) parts.push(`${wt} ${weightLabel(settings.weightUnit)}`);
      if (sr) parts.push(sr);
      if (isFailed(w)) parts.push(`${w.repsDone} of ${plannedReps(w)} reps`);
    } else if (w.lines.length > 1) {
      parts.push(w.lines.map((l) => { const { w: wt, sr } = lineParts(l, lineUnit(l, w), settings, true); return [wt, sr].filter(Boolean).join(' × '); }).join(', '));
    }
    if (w.time > 0) parts.push(fmtClock(w.time));
    if (w.distance > 0) parts.push(`${trimNum(convDist(w.distance, w.distanceUnit, settings.distanceUnit))} ${distLabel(settings.distanceUnit)}`);
  } else {
    if (w.time > 0) parts.push(fmtLong(w.time));
    if (w.distance > 0) parts.push(`${trimNum(convDist(w.distance, w.distanceUnit, settings.distanceUnit))} ${distLabel(settings.distanceUnit)}`);
    const pace = paceText(w, settings);
    if (pace) parts.push(pace);
    if (w.lines.length) parts.push(w.lines.map((l) => { const { w: wt, sr } = lineParts(l, lineUnit(l, w), settings, true); return [wt, sr].filter(Boolean).join(' × '); }).join(', '));
  }
  return parts.join(' · ');
}

export const exerciseById = (state, id) => state.exercises.find((e) => e.id === id);

// ---------- Implements and categories (#135) ----------
/** The implements of a strength exercise, Barbell first. Cardio is the only other category. */
export const IMPLEMENT_IDS = ['barbell', 'dumbbell', 'kettlebell', 'bodyweight', 'machine'];
export const IMPLEMENTS = [
  { id: 'barbell', label: 'Barbell', icon: 'barbell' }, { id: 'dumbbell', label: 'Dumbbell', icon: 'dumbbell' }, { id: 'kettlebell', label: 'Kettlebell', icon: 'kettlebell' },
  { id: 'bodyweight', label: 'Bodyweight', icon: 'body' }, { id: 'machine', label: 'Machine / cable', icon: 'machine' },
];
/** Categories as shown in tabs (#114): the implements, then Cardio. */
export const CATEGORIES = [...IMPLEMENTS, { id: 'cardio', label: 'Cardio', icon: 'run' }];
export const categoryInfo = (id) => CATEGORIES.find((c) => c.id === id) || CATEGORIES[0];
/** The implement of a strength exercise ('barbell' when none is stored); null for cardio. */
export const implementOf = (ex) => {
  if (ex?.type === 'cardio') return null;
  if (ex?.type === 'bodyweight') return 'bodyweight'; // an old record that was not migrated yet
  return IMPLEMENT_IDS.includes(ex?.implement) ? ex.implement : 'barbell';
};
/** What an exercise is for records, the log form and the habit link: 'cardio', 'bodyweight' (the Bodyweight implement) or 'strength'. */
export const exKind = (ex) => (ex?.type === 'cardio' ? 'cardio' : implementOf(ex) === 'bodyweight' ? 'bodyweight' : 'strength');
/** The category of an exercise (its implement, or 'cardio'): the Workouts tabs and the Stats › PRs tabs. */
export const categoryOf = (ex) => (ex?.type === 'cardio' ? 'cardio' : implementOf(ex));
export const exIcon = (ex) => categoryInfo(categoryOf(ex)).icon;


/** Chronological order (oldest first): by date, then by when it was logged. */
const chrono = (a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt;

export function lastWorkout(state, exerciseId, excludeId = null) {
  let best = null;
  for (const w of state.workouts) {
    if (w.exerciseId !== exerciseId || w.id === excludeId) continue;
    if (!best || chrono(w, best) > 0) best = w;
  }
  return best;
}

/** Exercises ordered for the picker: recent and frequent first. */
export function rankedExercises(state, today = todayKey()) {
  const stats = new Map();
  for (const w of state.workouts) {
    const s = stats.get(w.exerciseId) || { count: 0, last: '' };
    s.count++;
    if (w.date > s.last) s.last = w.date;
    stats.set(w.exerciseId, s);
  }
  const score = (e) => {
    const s = stats.get(e.id);
    if (!s) return -1;
    const days = Math.max(0, (Date.parse(today) - Date.parse(s.last)) / 86400000);
    return s.count + 30 / (1 + days); // frequent + recently used
  };
  return state.exercises.filter((e) => !e.archived).sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name));
}

// ---------- Personal records ----------
export const STD_DISTANCES = [
  { id: '1mi', label: '1 mi', km: 1.609344, hint: '1 mi (1.6 km)' },
  { id: '2mi', label: '2 mi', km: 3.218688, hint: '2 mi (3.2 km)' },
  { id: '5k', label: '5K', km: 5, hint: '5K (3.1 mi)' },
  { id: '10k', label: '10K', km: 10, hint: '10K (6.2 mi)' },
  { id: '10mi', label: '10 mi', km: 16.09344, hint: '10 mi (16.1 km)' },
];
// 1.31.0 (#117): half marathon and marathon are no longer offered; a stored list that still has them loses just those two entries.
const RETIRED_KM = [21.0975, 42.195];
const STD_TOLERANCE = 0.02; // a logged distance within ±2% counts (no pro-rating of longer runs)
export const stdDistanceFor = (km) => STD_DISTANCES.find((d) => Math.abs(km - d.km) / d.km <= STD_TOLERANCE) || null;

// ---------- Which records to track (#83, #104, #105; Settings › Workouts) ----------
/** The 1-rep max: heaviest weight for one rep. Other strength bests are `${sets}x${reps}`: heaviest weight for N sets of at least M reps at one weight on a day. */
export const ONE_RM = { id: '1rm', label: '1-rep max', sets: 1, reps: 1 };
export const MAX_SETS = 20, MAX_REPS = 50;
/** The best behind a strength record id ('1rm' or 'NxM' within bounds), or null. '1x1' is the 1-rep max itself, so it is not a separate id. */
export function strengthSpec(id) {
  if (id === '1rm') return ONE_RM;
  const m = /^(\d{1,2})x(\d{1,2})$/.exec(typeof id === 'string' ? id : '');
  if (!m) return null;
  const sets = Number(m[1]), reps = Number(m[2]);
  if (sets < 1 || sets > MAX_SETS || reps < 1 || reps > MAX_REPS || (sets === 1 && reps === 1)) return null;
  return { id: `${sets}x${reps}`, label: `${sets}×${reps} max`, sets, reps };
}
/** The tracked strength bests in display order: 1-rep max first, then by sets, then reps. */
export const strengthSpecs = (ids) => [...new Set(ids)].map(strengthSpec).filter(Boolean).sort((x, y) => (x.id === '1rm' ? -1 : y.id === '1rm' ? 1 : x.sets - y.sets || x.reps - y.reps));
/** Offered as quick picks next to the 1-rep max (first-run setup). */
export const QUICK_STRENGTH = ['3x5', '5x5'];

const ALL_KM = STD_DISTANCES.map((d) => d.km);
const MI_IDS = ['1mi', '2mi', '10mi'], KM_IDS = ['5k', '10k'];
/** The distances tracked by default for a distance unit (#104, #117): miles → 1, 2, 10 mi; km → 5K, 10K. */
export const unitDistances = (unit) => STD_DISTANCES.filter((d) => (unit === 'km' ? KM_IDS : MI_IDS).includes(d.id)).map((d) => d.km);
export const DEFAULT_RECORD_PREFS = (unit = 'mi') => ({ strength: ['1rm', '3x5'], distances: unitDistances(unit), times: [] });
export const MAX_TRACKED = 30;
const r3 = (v) => Math.round(v * 1000) / 1000;
const sameList = (a, b) => a.length === b.length && a.every((v, i) => r3(v) === r3(b[i]));
/**
 * The profile's record settings, with anything missing or invalid replaced by today's defaults.
 * `adapt` (default): a distance list that is still an untouched default (the old all-standard list of 1.28 and before, or either unit's
 * default) is shown as the default for the profile's distance unit, also after the unit is switched (#104). Nothing is stored for that,
 * so no sync record changes until the person edits the list. `adapt` false (normalize) returns the stored list as it is.
 */
export function recordPrefs(state, adapt = true) {
  const unit = state?.settings?.distanceUnit === 'km' ? 'km' : 'mi';
  const def = DEFAULT_RECORD_PREFS(unit);
  const r = state?.settings?.workoutRecords;
  if (!r || typeof r !== 'object') return def;
  const nums = (a, max, fallback) => (Array.isArray(a) ? [...new Set(a.filter((v) => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= max).map(r3))].sort((x, y) => x - y).slice(0, MAX_TRACKED) : fallback);
  const out = {
    strength: Array.isArray(r.strength) ? [...new Set(r.strength.map((id) => strengthSpec(id)?.id).filter(Boolean))].slice(0, MAX_TRACKED) : def.strength,
    distances: Array.isArray(r.distances) ? nums(r.distances, 1000, def.distances).filter((km) => !RETIRED_KM.some((x) => r3(x) === km)) : def.distances,
    times: nums(r.times, 24 * 3600, def.times),
  };
  const untouched = [ALL_KM, unitDistances('mi'), unitDistances('km')].some((l) => sameList(out.distances, [...l].sort((x, y) => x - y)));
  if (adapt && untouched) out.distances = def.distances;
  return out;
}
/** Record kind id for a tracked distance (km) / time (seconds): standard distances keep their old ids ('5k'). */
export const distKind = (km) => stdDistanceFor(km)?.id || `d${Math.round(km * 1000)}`;
export const timeKind = (sec) => `t${Math.round(sec)}`;
export function distanceName(km, unit) {
  const std = stdDistanceFor(km);
  if (std) return std.label;
  const v = fromKm(km, unit);
  return `${trimNum(v, 2)} ${distLabel(unit)}`;
}

/** Calendar period keys (week follows the profile's week-start setting). */
function periodKeys(date, weekStart) {
  return { week: startOfWeek(date, weekStart), month: date.slice(0, 7), year: date.slice(0, 4) };
}

/**
 * Personal records for one exercise, from its full history (so edits and deletes are always
 * reflected). Entries are walked in order; an entry is a record when, after adding it, a value
 * beats the best that existed before it. The first-ever entry is never a record, and period
 * totals (week/month/year) need an earlier period to beat. Weights and distances are compared
 * in the display unit after display rounding, so converted values tie instead of "winning".
 *
 * Returns { records: Map(workoutId → [{ kind, title, value }]), summary, list }.
 *  Strength:   1-rep max (heaviest weight lifted for ≥ 1 rep) and 3×5 max (heaviest weight with
 *              ≥ 3 sets of ≥ 5 reps on one day, summed across that day's lines and entries).
 *  Bodyweight: most reps in a day / week / month / year (sets × reps summed), longest hold.
 *  Cardio:     fastest time at each standard distance (1 mi … marathon).
 */
// Priority when one entry sets several records: 3×5 before 1RM; year, month, week, day, hold;
// cardio: longest distance first.
const REC_RANK = { '1rm': 1, year: 0, month: 1, week: 2, day: 3, hold: 4 };
const recRank = (k) => {
  if (k in REC_RANK) return REC_RANK[k];
  if (/^\d+x\d+$/.test(k)) return 0.5; // sets × reps bests
  const std = STD_DISTANCES.findIndex((d) => d.id === k);
  return std >= 0 ? -std : /^d\d+$/.test(k) ? -100 - 1 / (1 + Number(k.slice(1))) : 100; // custom distances, then times
};
function sortRecords(records) { for (const v of records.values()) v.sort((a, b) => recRank(a.kind) - recRank(b.kind)); }
/** kind → id of the newest entry that set it: that record is the current one; earlier holders were beaten (#114). */
function latestHolders(records, list) {
  const latest = new Map();
  for (const w of list) for (const r of records.get(w.id) || []) latest.set(r.kind, w.id);
  return latest;
}

/** Toast text naming every record an entry set, e.g. "🏆 New 3×5 max & 1-rep max: Squat 235 lbs". */
export function recordToast(labels, name) {
  const [a, b] = labels;
  if (labels.length === 1) return `🏆 ${a.title}: ${name} ${a.value}`;
  if (labels.length === 2 && a.value === b.value) {
    // Share the common leading words: "Most reps in a week & day", "New 3×5 max & 1-rep max".
    const aw = a.title.split(' '), bw = b.title.split(' ');
    let i = 0;
    while (i < aw.length - 1 && i < bw.length - 1 && aw[i] === bw[i]) i++;
    return `🏆 ${a.title} & ${bw.slice(i).join(' ').replace(/^New /, '')}: ${name} ${a.value}`;
  }
  if (labels.length === 2) return `🏆 ${a.title}: ${name} ${a.value} · ${b.title.replace(/^New /, '')} ${b.value}`;
  return `🏆 ${a.title}: ${name} ${a.value} +${labels.length - 1} more`;
}

export function computeRecords(state, exerciseId) {
  const ex = exerciseById(state, exerciseId);
  const type = exKind(ex);
  const s = state.settings;
  const list = state.workouts.filter((w) => w.exerciseId === exerciseId).sort(chrono);
  const records = new Map();
  const dispW = (w, l) => Math.round(fromKg(toKg(l.weight, lineUnit(l, w)), s.weightUnit) * 2) / 2;
  const wtxt = (v) => `${trimNum(v, 1)} ${weightLabel(s.weightUnit)}`;
  const add = (w, rec) => { records.set(w.id, [...(records.get(w.id) || []), rec]); };

  if (type === 'strength') {
    const prefs = recordPrefs(state);
    const specs = strengthSpecs(prefs.strength);
    const best = {}; // id → { v, date }, for the tracked bests
    for (const b of specs) best[b.id] = null;
    // date → { sets: Map(reps threshold → Map(kg rounded to 0.01 → { n, v })), one: max display weight }
    // Sets are grouped by the stored weight in kg (so 225 lb and 102.06 kg combine, 101.25 and 101.5 kg don't);
    // records are still compared in the display unit, so display-unit ties are not records.
    const day = new Map();
    const THRESH = [...new Set(specs.map((b) => b.reps))];
    const qualifying = (d, b) => [...(d.sets.get(b.reps)?.values() || [])].filter((g) => g.n >= b.sets).map((g) => g.v);
    list.forEach((w, i) => {
      const d = day.get(w.date) || { sets: new Map(THRESH.map((r) => [r, new Map()])), one: null };
      const failed = isFailed(w);
      for (const l of w.lines) {
        if (!(l.weight > 0) || !(l.reps >= 1)) continue;
        if (failed && !(w.repsDone >= 1)) continue; // a lift that never moved counts for nothing
        const v = dispW(w, l);
        d.one = Math.max(d.one ?? 0, v);
        if (failed) continue; // #118: a failed attempt counts only toward the 1-rep max, never a sets × reps best
        for (const r of THRESH) {
          if (l.reps < r) continue;
          const k = Math.round(toKg(l.weight, lineUnit(l, w)) * 100);
          const g = d.sets.get(r).get(k) || { n: 0, v };
          g.n += Math.max(1, l.sets || 1);
          d.sets.get(r).set(k, g);
        }
      }
      day.set(w.date, d);
      for (const b of specs) {
        const q = b.id === '1rm' ? (d.one !== null ? [d.one] : []) : qualifying(d, b);
        const dv = q.length ? Math.max(...q) : null;
        if (dv === null || (best[b.id] !== null && dv <= best[b.id].v)) continue;
        // The first sets×reps best counts too, once the exercise has earlier entries; the very first 1-rep max does not.
        if (i > 0 && (b.id !== '1rm' || best[b.id] !== null)) {
          add(w, b.id === '1rm' ? { kind: '1rm', title: 'New 1-rep max', value: wtxt(dv) }
            : { kind: b.id, title: best[b.id] === null ? `First ${b.sets}×${b.reps}` : `New ${b.sets}×${b.reps} max`, value: wtxt(dv) });
        }
        best[b.id] = { v: dv, date: w.date };
      }
    });
    // Days that qualified for any tracked sets × reps best (for chart markers).
    const setSpecs = specs.filter((b) => b.id !== '1rm');
    const marks = new Set([...day].filter(([, d]) => setSpecs.some((b) => qualifying(d, b).length)).map(([k]) => k));
    const bests = specs.map((b) => ({ ...b, best: best[b.id] }));
    sortRecords(records);
    return { records, list, latest: latestHolders(records, list), summary: { type, bests, oneRm: best['1rm'] ?? null, threeByFive: best['3x5'] ?? null, marks, markLabel: setSpecs.length === 1 ? `${setSpecs[0].sets}×${setSpecs[0].reps} day` : 'Sets × reps day' } };
  }

  if (type === 'bodyweight') {
    const totals = { day: new Map(), week: new Map(), month: new Map(), year: new Map() };
    const best = { day: null, week: null, month: null, year: null, hold: null };
    const names = { day: 'day', week: 'week', month: 'month', year: 'year' };
    list.forEach((w, i) => {
      const reps = w.lines.reduce((n, l) => n + (l.reps > 0 ? l.reps * Math.max(1, l.sets || 1) : 0), 0);
      const keys = { day: w.date, ...periodKeys(w.date, s.weekStart) };
      for (const p of ['day', 'week', 'month', 'year']) {
        const total = (totals[p].get(keys[p]) || 0) + reps;
        totals[p].set(keys[p], total);
        if (!reps || total <= (best[p]?.v ?? 0)) continue;
        // A record needs an earlier period to beat (and never the very first entry).
        const others = [...totals[p]].filter(([k]) => k !== keys[p]).map(([, v]) => v);
        if (i > 0 && others.length && total > Math.max(...others)) add(w, { kind: p, title: `Most reps in a ${names[p]}`, value: String(total) });
        best[p] = { v: total, key: keys[p], date: w.date };
      }
      if (w.time > 0 && (!best.hold || w.time > best.hold.v)) {
        if (i > 0 && best.hold) add(w, { kind: 'hold', title: 'Longest hold', value: fmtClock(w.time) });
        best.hold = { v: w.time, date: w.date };
      }
    });
    const now = periodKeys(todayKey(), s.weekStart);
    const current = { week: totals.week.get(now.week) || 0, month: totals.month.get(now.month) || 0, year: totals.year.get(now.year) || 0 };
    sortRecords(records);
    return { records, list, latest: latestHolders(records, list), summary: { type, ...best, current } };
  }

  // Cardio: fastest time at each tracked distance, and the farthest distance in each tracked time.
  const prefs = recordPrefs(state);
  const best = {}, farthest = {};
  list.forEach((w) => {
    if (!(w.distance > 0) || !(w.time > 0)) return;
    const km = toKm(w.distance, w.distanceUnit);
    const t = Math.round(w.time);
    for (const dk of prefs.distances) {
      if (Math.abs(km - dk) / dk > STD_TOLERANCE) continue; // a logged distance within ±2% counts (no pro-rating)
      const id = distKind(dk);
      if (!best[id] || t < best[id].time) {
        if (best[id]) add(w, { kind: id, title: `Fastest ${distanceName(dk, s.distanceUnit)}`, value: fmtClock(t) });
        best[id] = { time: t, date: w.date, w, km: dk };
      }
    }
    for (const tk of prefs.times) {
      if (Math.abs(t - tk) / tk > STD_TOLERANCE) continue;
      const id = timeKind(tk);
      const dd = Math.round(fromKm(km, s.distanceUnit) * 100) / 100;
      if (!farthest[id] || dd > farthest[id].dist) {
        if (farthest[id]) add(w, { kind: id, title: `Farthest in ${describeTime(tk)}`, value: `${trimNum(dd)} ${distLabel(s.distanceUnit)}` });
        farthest[id] = { dist: dd, date: w.date, w, sec: tk };
      }
    }
  });
  sortRecords(records);
  return { records, list, latest: latestHolders(records, list), summary: { type, distances: best, farthest, tracked: prefs } };
}

export const recordText = (r) => `${r.title}: ${r.value}`;

/** What a record's value was before (text in the display unit), from the exercise's summary before the save; null when there was none. */
export function previousBest(sum, kind, settings) {
  if (!sum) return null;
  if (sum.type === 'strength') { const b = sum.bests.find((x) => x.id === kind)?.best; return b ? `${trimNum(b.v, 1)} ${weightLabel(settings.weightUnit)}` : null; }
  if (sum.type === 'bodyweight') {
    if (kind === 'hold') return sum.hold ? fmtClock(sum.hold.v) : null;
    return sum[kind] ? String(sum[kind].v) : null;
  }
  if (sum.distances?.[kind]) return fmtClock(sum.distances[kind].time);
  if (sum.farthest?.[kind]) return `${trimNum(sum.farthest[kind].dist)} ${distLabel(settings.distanceUnit)}`;
  return null;
}

// ---------- Chart data ----------
/** Strength: top weight per day (3×5 days marked). Bodyweight: reps per day. Cardio: distance + pace. */
export function chartSeries(state, exerciseId) {
  const ex = exerciseById(state, exerciseId);
  const s = state.settings;
  const byDay = new Map();
  for (const w of state.workouts) {
    if (w.exerciseId !== exerciseId) continue;
    const d = byDay.get(w.date) || { weight: null, reps: 0, time: 0, dist: 0, paceTime: 0, paceDist: 0 };
    const dead = isFailed(w) && !(w.repsDone >= 1);
    for (const l of w.lines) {
      if (!dead && l.weight > 0 && l.reps >= 1) d.weight = Math.max(d.weight ?? 0, fromKg(toKg(l.weight, lineUnit(l, w)), s.weightUnit));
      if (l.reps > 0) d.reps += l.reps * Math.max(1, l.sets || 1);
    }
    if (w.time > 0) d.time += w.time;
    if (w.distance > 0) {
      const dd = fromKm(toKm(w.distance, w.distanceUnit), s.distanceUnit);
      d.dist += dd;
      if (w.time > 0) { d.paceTime += w.time; d.paceDist += dd; }
    }
    byDay.set(w.date, d);
  }
  const days = [...byDay.keys()].sort().slice(-60);
  const pts = (fn) => days.map((date) => ({ date, v: fn(byDay.get(date)) })).filter((p) => p.v !== null && p.v > 0);
  if (exKind(ex) === 'cardio') {
    return {
      primary: { label: `Distance (${distLabel(s.distanceUnit)})`, unit: distLabel(s.distanceUnit), points: pts((d) => (d.dist > 0 ? d.dist : null)), fmt: (v) => trimNum(v) },
      pace: { label: `Pace (min/${distLabel(s.distanceUnit)})`, points: pts((d) => (d.paceDist > 0 ? d.paceTime / d.paceDist : null)), fmt: (v) => fmtClock(v) },
      time: { label: 'Time (min)', points: pts((d) => (d.time > 0 ? d.time / 60 : null)), fmt: (v) => trimNum(v, 0) },
    };
  }
  if (exKind(ex) === 'bodyweight') {
    return { primary: { label: 'Reps per day', points: pts((d) => d.reps || null), fmt: (v) => String(Math.round(v)) } };
  }
  const { marks, markLabel } = computeRecords(state, exerciseId).summary;
  const w = pts((d) => d.weight).map((p) => ({ ...p, mark: marks.has(p.date) }));
  return { primary: { label: `Top weight (${weightLabel(s.weightUnit)})`, points: w, fmt: (v) => trimNum(v, 1), markLabel } };
}

// ---------- Totals ----------
export function exerciseTotals(state, exerciseId) {
  const s = state.settings;
  const t = { sessions: new Set(), sets: 0, reps: 0, time: 0, dist: 0, count: 0 };
  for (const w of state.workouts) {
    if (w.exerciseId !== exerciseId) continue;
    t.count++;
    t.sessions.add(w.date);
    for (const l of w.lines) { t.sets += l.sets || 0; t.reps += (l.sets || 1) * (l.reps || 0); }
    t.time += w.time || 0;
    if (w.distance > 0) t.dist += fromKm(toKm(w.distance, w.distanceUnit), s.distanceUnit);
  }
  return { ...t, sessions: t.sessions.size };
}

export function periodStats(state, today = todayKey()) {
  const s = state.settings;
  const weekStart = startOfWeek(today, s.weekStart);
  const monthStart = today.slice(0, 8) + '01';
  const weekDays = new Set(), monthDays = new Set();
  let strength = 0, bodyweight = 0, cardio = 0, cardioTime = 0, cardioDist = 0;
  const byCat = {}; // entries this month per category (#135): the implements and 'cardio'
  for (const w of state.workouts) {
    if (w.date > today) continue;
    if (w.date >= weekStart) weekDays.add(w.date);
    if (w.date < monthStart) continue;
    monthDays.add(w.date);
    const ex = exerciseById(state, w.exerciseId);
    byCat[categoryOf(ex)] = (byCat[categoryOf(ex)] || 0) + 1;
    if (exKind(ex) === 'cardio') {
      cardio++;
      cardioTime += w.time || 0;
      if (w.distance > 0) cardioDist += fromKm(toKm(w.distance, w.distanceUnit), s.distanceUnit);
    } else if (exKind(ex) === 'bodyweight') bodyweight++;
    else strength++;
  }
  return { week: weekDays.size, month: monthDays.size, strength, bodyweight, cardio, cardioTime, cardioDist, byCat };
}

export const workoutsOn = (state, date) => state.workouts.filter((w) => w.date === date);
export const hasWorkoutOn = (state, date) => state.workouts.some((w) => w.date === date);

// ---------- Optional workout → habit links (#89, lines since #106) ----------
/** A habit that can be linked: an active check-off habit without a reading plan. */
export const linkable = (hb) => !!hb && !hb.archived && hb.goal.type === 'check' && !hb.bible;
/** The usable lines of settings.workoutHabit: [{ hb, types }] (a line whose habit is gone, archived or not check-off links nothing). */
export function linkLines(state) {
  const lines = Array.isArray(state.settings.workoutHabit) ? state.settings.workoutHabit : [];
  return lines.map((l) => ({ hb: state.habits.find((x) => x.id === l.habitId), types: l.types })).filter((l) => linkable(l.hb));
}
export const linkedHabits = (state) => [...new Map(linkLines(state).map((l) => [l.hb.id, l.hb])).values()];

function matchesTypes(state, w, types) {
  if (!Array.isArray(types) || !types.length) return true; // all types = any workout
  const ex = exerciseById(state, w.exerciseId);
  return types.includes(exKind(ex));
}

/**
 * Bring the linked habits in line with the workouts on `date` (mutates state; call inside update()).
 * A workout checks every habit whose line includes its type and marks the day "auto". When none remains, a habit is
 * unchecked only if the link checked it. Never touches future days or manual checks.
 */
export function syncHabitLink(state, date) {
  if (date > todayKey()) return;
  for (const { hb, types } of linkLines(state)) {
    const has = state.workouts.some((w) => w.date === date && matchesTypes(state, w, types));
    const logs = (state.logs[hb.id] = state.logs[hb.id] || {});
    const auto = (state.autoHabit[hb.id] = state.autoHabit[hb.id] || {});
    if (has) {
      if (!(logs[date] >= 1)) { logs[date] = 1; auto[date] = true; if (date === todayKey()) hb.doneAt = { ...(hb.doneAt || {}), [date]: Date.now() }; } // #112: the time shows in Completed, like a manual check
      // Done wins: an auto-check clears a "missed" mark for that day, like every other done path.
      if (hb.missed?.[date]) { delete hb.missed[date]; if (!Object.keys(hb.missed).length) delete hb.missed; }
    } else if (auto[date]) {
      delete logs[date];
      delete auto[date];
      if (hb.doneAt?.[date]) { delete hb.doneAt[date]; if (!Object.keys(hb.doneAt).length) delete hb.doneAt; }
    }
    if (!Object.keys(auto).length) delete state.autoHabit[hb.id];
  }
}

// ---------- Work sets × reps history (#118, #119) ----------
/** Entries of an exercise that have a line of exactly `sets` × `reps` with a weight, oldest first: [{ w, weight (display unit), failed }]. */
export function setsRepsHistory(state, exerciseId, sets, reps) {
  const unit = state.settings.weightUnit;
  const out = [];
  for (const w of state.workouts.filter((x) => x.exerciseId === exerciseId).sort(chrono)) {
    const l = w.lines.find((x) => x.sets === sets && x.reps === reps && x.weight > 0);
    if (l) out.push({ w, weight: convWeight(l.weight, lineUnit(l, w), unit), failed: isFailed(w) });
  }
  return out;
}
/** The last weight that was lifted successfully at sets × reps, or null (prefills the log form). */
export function lastSuccessWeight(state, exerciseId, sets, reps) {
  const ok = setsRepsHistory(state, exerciseId, sets, reps).filter((e) => !e.failed);
  return ok.length ? ok[ok.length - 1].weight : null;
}
/** What the start picker shows: the last attempt at sets × reps (failed or not) and the best successful weight. */
export function setsRepsContext(state, exerciseId, sets, reps) {
  const all = setsRepsHistory(state, exerciseId, sets, reps);
  const ok = all.filter((e) => !e.failed);
  const prev = all.length ? all[all.length - 1] : null;
  return { previous: prev ? { weight: prev.weight, failed: prev.failed, date: prev.w.date } : null, best: ok.length ? Math.max(...ok.map((e) => e.weight)) : null };
}
/** Work sets × reps for the quick picks: the tracked sets × reps bests plus 3×5 and 5×5. */
export function workPicks(state) {
  const list = strengthSpecs([...recordPrefs(state).strength, ...QUICK_STRENGTH]).filter((b) => b.id !== '1rm');
  return list.map((b) => ({ sets: b.sets, reps: b.reps }));
}
/** The sets × reps of the exercise's latest strength entry (single line), if any. */
export function lastSetsReps(state, exerciseId) {
  const w = lastWorkout(state, exerciseId);
  const l = w?.lines?.find((x) => x.sets > 0 && x.reps > 0);
  return l ? { sets: l.sets, reps: l.reps } : null;
}
