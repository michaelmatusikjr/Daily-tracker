// Persistent app state in localStorage with a versioned schema + migrations.
// Several profiles: an index key plus one data key per profile.
import { todayKey, isValidKey } from './dates.js';
import { PLANS } from './biblePlans.js';
import { expandLegacyTicks, PLAN_DAYS } from './bibleLogic.js';
import { DEFAULT_RECORD_PREFS, recordPrefs, IMPLEMENT_IDS } from './workouts.js';

export const APP_VERSION = '2.0.0';
export const SCHEMA_VERSION = 24;
/** The workout types that can check off the linked habit (#89); all of them = "any workout". */
export const WORKOUT_TYPES = ['strength', 'bodyweight', 'cardio'];

let lastDropped = 0; // set by normalize(): how many extra linked habits the 1.24.0 → 1.25.0 conversion dropped
const workoutHabitNotes = {}; // profileId → that count, only for a profile loaded as the active one (shown once as a toast)
export function takeWorkoutHabitNote(id) { const n = workoutHabitNotes[id] || 0; delete workoutHabitNotes[id]; return n; }
/** Normalise a stored workout-habit link from any shape (new, 1.24.0 habitIds + filter, older habitId + filter). Shape only. */
export function normWorkoutHabit(wh) {
  wh = isObj(wh) ? wh : {};
  const idOk = (x) => typeof x === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(x);
  const fromList = idOk(wh.habitId) ? [] : Array.isArray(wh.habitIds) ? [...new Set(wh.habitIds.filter(idOk))] : [];
  const candidates = idOk(wh.habitId) ? [wh.habitId] : fromList;
  const picked = Array.isArray(wh.types) ? WORKOUT_TYPES.filter((t) => wh.types.includes(t)) : [];
  const types = picked.length ? picked : WORKOUT_TYPES.includes(wh.filter) ? [wh.filter] : [...WORKOUT_TYPES];
  return { habitId: candidates[0] || null, types, candidates, fromList: fromList.length > 0 };
}
/** At most this many "check off a habit" lines (#106). */
export const MAX_WORKOUT_LINES = 20;
/**
 * Shape-only normaliser for the workout → habit links of schema 14 (#106): `settings.workoutHabit` is a list of lines
 * `{ habitId, types }` (a habit may appear on one line only; a line without a habit is an empty draft line). Also reads the
 * single link of schema ≤ 13 (`{ habitId, types }`, 1.24.0's `habitIds` + `filter`), which becomes line 1.
 * → { lines, candidates, fromList }: `candidates`/`fromList` only for 1.24.0's several-habits list (normalize keeps the first that exists).
 */
export function normWorkoutLines(raw) {
  const idOk = (x) => typeof x === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(x);
  if (Array.isArray(raw)) {
    const seen = new Set();
    const lines = [];
    for (const l of raw) {
      if (lines.length >= MAX_WORKOUT_LINES) break;
      if (!isObj(l)) continue;
      const habitId = idOk(l.habitId) ? l.habitId : null;
      if (habitId && seen.has(habitId)) continue;
      if (habitId) seen.add(habitId);
      const picked = Array.isArray(l.types) ? WORKOUT_TYPES.filter((t) => l.types.includes(t)) : [];
      lines.push({ habitId, types: picked.length ? picked : [...WORKOUT_TYPES] });
    }
    return { lines, candidates: [], fromList: false, types: [...WORKOUT_TYPES] };
  }
  const wh = normWorkoutHabit(raw);
  return { lines: wh.habitId ? [{ habitId: wh.habitId, types: wh.types }] : [], candidates: wh.candidates, fromList: wh.fromList, types: wh.types };
}
const LEGACY_KEY = 'dailyTracker:data'; // single-profile data before 1.3.0
const PROFILES_KEY = 'dailyTracker:profiles';
// Copy of the pre-1.3 data as it was when it was moved, so a later merge can tell what an
// old tab really changed (three-way merge). Removed 14 days after the upgrade.
const BASELINE_KEY = 'dailyTracker:legacyBaseline';
const BASELINE_TTL = 14 * 86400000;
export const dataKey = (id) => `${LEGACY_KEY}:${id}`;
export const ACCENT_IDS = ['indigo', 'teal', 'rose', 'amber', 'green', 'blue', 'violet', 'cyan', 'graphite', 'custom'];
export const DEFAULT_CUSTOM_ACCENT = '#7c3aed';

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

function prefers12h() {
  try {
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12 !== false;
  } catch { return true; }
}

export function defaultCategories() {
  return [
    { id: 'work', name: 'Work', color: '#3b82f6' },
    { id: 'personal', name: 'Personal', color: '#10b981' },
    { id: 'health', name: 'Health', color: '#f43f5e' },
    { id: 'errands', name: 'Errands', color: '#f59e0b' },
  ];
}

export function defaultSettings() {
  return {
    theme: 'system',
    accent: 'indigo',
    accentCustom: DEFAULT_CUSTOM_ACCENT, // the free colour picked in Settings (used when accent === 'custom')
    weekStart: 1,
    timeFormat: prefers12h() ? '12' : '24',
    notifications: false,
    onboarded: false,
    weightUnit: 'lb',
    distanceUnit: 'mi',
    // Optional: check off a (checkbox) habit automatically when a matching workout is logged.
    // Lines (#106, schema 14): settings.workoutHabit = [{ habitId, types: ['strength','bodyweight','cardio'] }, ...]; all three types = "any workout".
    // Schema ≤ 13 stored one link { habitId, types } (1.24.0: { habitIds, filter }); normalize() converts it to line 1. The key keeps its name so sync records line up.
    workoutHabit: [],
    // Which personal records to track (#83): strength bests, tracked cardio distances (km) and times (seconds). Default = the old behaviour.
    workoutRecords: DEFAULT_RECORD_PREFS(),
    // Stats › Workouts › PRs (#115, schema 15): the order of the strength exercises (ids); exercises not listed follow in their usual order.
    exerciseOrder: [],
    // Sleep tracking (#53), off by default: the morning check-in sheet (first open after askTime) and the two daily reminders.
    sleep: defaultSleep(),
    // Minutes before a habit's "complete by" time to warn "N minutes left" (0 = off). A habit can override it.
    habitWarnDefault: 30,
    // Default reminders for new tasks: Anytime tasks remind at anytimeReminderTime on their day;
    // timed tasks remind at the time of the event. Never changes existing tasks.
    taskDefaults: { on: true, anytimeReminderTime: '06:00' },
    // Weather line on Today: units, which location is shown ('current' or a saved location's id) and saved cities.
    weather: defaultWeather(),
    // Row swipe actions on Today and Habits: swiping partway shows `inner` and `outer`; swiping all the way runs `outer`.
    swipe: defaultSwipe(),
  };
}

export function defaultSleep() {
  return { on: false, askTime: '06:00', sleepReminder: { on: false, time: '07:30' }, journalReminder: { on: false, time: '21:00' } };
}
/** Sleep settings: bad values fall back to the defaults. */
export function normSleep(v) {
  const def = defaultSleep();
  if (!isObj(v)) return def;
  const rem = (r, d) => ({ on: isObj(r) && typeof r.on === 'boolean' ? r.on : d.on, time: isObj(r) && TIME_RE.test(r.time) ? r.time : d.time });
  return { on: typeof v.on === 'boolean' ? v.on : false, askTime: TIME_RE.test(v.askTime) ? v.askTime : def.askTime, sleepReminder: rem(v.sleepReminder, def.sleepReminder), journalReminder: rem(v.journalReminder, def.journalReminder) };
}

export const SWIPE_ACTIONS = ['details', 'missed', 'complete', 'edit', 'delete', 'off'];
// v1.22.0 defaults: swipe right = Missed (outer) / Edit (inner), swipe left = Complete (outer) / Details (inner).
export function defaultSwipe() {
  return { right: { inner: 'edit', outer: 'missed' }, left: { inner: 'details', outer: 'complete' } };
}
const OLD_SWIPE = { right: { inner: 'complete', outer: 'details' }, left: { inner: 'edit', outer: 'missed' } }; // defaults up to v1.21.0
/** Row swipe settings: each side's inner/outer action must be a known one, else the default. */
export function normSwipe(v) {
  const def = defaultSwipe();
  if (!isObj(v)) return def;
  for (const side of ['right', 'left']) for (const pos of ['inner', 'outer']) {
    const a = isObj(v[side]) ? v[side][pos] : null;
    if (SWIPE_ACTIONS.includes(a)) def[side][pos] = a;
  }
  return def;
}

/** `on`: the weather line on Today (#107). New profiles start with it off; profiles from before 1.29.0 keep it on (migration 13). */
export function defaultWeather() {
  return { on: false, units: 'F', selected: 'current', locations: [] };
}

export function defaultState() {
  return {
    version: SCHEMA_VERSION,
    settings: defaultSettings(),
    categories: defaultCategories(),
    tasks: [],
    habits: [],
    logs: {},
    journal: {},
    sleep: {}, // { [date]: { rating, asleep, woke, wakeups } } (#53)
    bible: {}, // { [habitId]: { [planDay]: [date|null per reading] } } (#75): the ticks of each habit's current plan run
    bibleRuns: {}, // { [habitId]: { [runId]: { [planDay]: [...] } } } (#101): the ticks of ended plan runs (listed in habit.bibleHistory)
    exercises: [],
    workouts: [],
    autoHabit: {}, // { [habitId]: { [date]: true } } days checked by the workout link
    nlog: {}, // { [entryId]: { at, title, body, url, tag } } notifications this person's devices showed in the last 7 days (#170)
  };
}

// Migration hook: migrations[n] upgrades a version-n object to version n+1.
const migrations = {
  // v1 → v2 added alarms and scan codes; v2 → v3 removed them again (the Alarms feature was dropped in 1.2.0).
  1: (data) => data,
  2: (data) => { const out = { ...data }; delete out.alarms; delete out.codes; return out; },
  // v3 → v4: workouts (exercises + workout entries) and the optional workout→habit link.
  3: (data) => ({ ...data, exercises: Array.isArray(data.exercises) ? data.exercises : [], workouts: Array.isArray(data.workouts) ? data.workouts : [] }),
  // v4 → v5: habit `timeOfDay` (anytime/morning/afternoon/evening) becomes `target` ('HH:MM' "complete by", or null = Anytime).
  4: (data) => ({
    ...data,
    habits: (Array.isArray(data.habits) ? data.habits : []).map((hb) => {
      if (!isObj(hb)) return hb;
      const { timeOfDay, ...rest } = hb;
      const target = TIME_RE.test(rest.target) ? rest.target : (TOD_TARGET[timeOfDay] || null);
      return { ...rest, target };
    }),
  }),
  // v5 → v6: profile setting `weather` (units, selected location, saved cities); normalize() fills in the default.
  5: (data) => data,
  // v6 → v7: optional task `clearedBefore` (repeating task history cleared before that day). The bump makes older apps
  // (which would drop the field and bring the days back as missed) pause syncing instead of re-uploading the task.
  6: (data) => data,
  // v7 → v8: optional habit `targets` (a "complete by" time per instance of a count habit) and the profile setting
  // `swipe` (row swipe actions). Nothing to convert; the bump makes older apps (which would drop `targets` and
  // re-upload the habit with a single time) pause syncing instead.
  7: (data) => data,
  // v8 → v9: habit goal type 'none' ("no goal" habits, #47) and the task fields `doneOn` (a one-off finished late counts
  // on the day it was finished, #73) and `lateOf` (the done copy of a repeating task's occurrence finished late). Nothing
  // to convert; the bump makes older apps (which would turn a no-goal habit into a check-off one and drop the late-done
  // fields) pause syncing instead of re-uploading the records.
  8: (data) => data,
  // v9 → v10: profile setting `accentCustom` (the free accent colour, accent 'custom'; older apps would drop it, so
  // syncing pauses on them) and new swipe-action defaults (#57). Swipe settings that are still exactly the old defaults
  // (never changed) move to the new ones; anything the person changed stays.
  9: (data) => {
    const sw = data.settings?.swipe;
    const same = isObj(sw) && ['right', 'left'].every((side) => isObj(sw[side]) && ['inner', 'outer'].every((pos) => sw[side][pos] === OLD_SWIPE[side][pos]));
    return same ? { ...data, settings: { ...data.settings, swipe: defaultSwipe() } } : data;
  },
  // v10 → v11 (Release 5): sleep entries `sleep`, Bible-plan habits (habit.bible) and their progress `bible`, the settings `sleep`,
  // `workoutRecords` and `workoutHabit.habitIds` (the single habitId becomes a list: normalize() converts it), and the journal
  // loses its mood. Nothing to convert here; the bump makes older apps (which would drop the new fields) pause syncing instead.
  10: (data) => data,
  // v11 → v12 (Release 6, #92): Bible-plan ticks are stored per chapter row, not per passage ("Gen 1–3" was one tick). Every stored
  // progress array is wrapped as `{ legacy: [...] }`; normalize() expands it with the habit's plan (a ticked passage ticks all its chapters).
  // Wrapping (instead of expanding here) lets one code path serve backups, stored data and records from a v1.24.0 device through sync.
  11: (data) => {
    if (!isObj(data.bible)) return data;
    const bible = {};
    for (const [hid, days] of Object.entries(data.bible)) {
      if (!isObj(days)) continue;
      bible[hid] = {};
      for (const [n, v] of Object.entries(days)) bible[hid][n] = Array.isArray(v) ? { legacy: v } : v;
    }
    return { ...data, bible };
  },
  // v12 → v13 (1.27.0, #101): Bible plan runs. `habit.bible` gets the id of its run (`run`; the run that existed before is 'r0'),
  // ended runs are listed in `habit.bibleHistory` with their ticks in `bibleRuns`. Ticks a plan-less habit kept (1.24–1.25 "Remove plan")
  // move to `bibleRuns[hid].r0` (an ended run with no plan known). normalize() does all of this (idempotent), so backups and sync
  // records from older versions go through the same path; the bump makes older apps (which would see an ended run's ticks as the
  // current plan's, and drop the history) pause syncing instead.
  12: (data) => data,
  // v13 → v14 (1.29.0): #106 `settings.workoutHabit` becomes a list of lines (the single link is line 1; normalize() converts it, as it needs
  // the habits), #107 `settings.weather.on` (profiles that exist keep their weather line on), #104/#105 only widen what `workoutRecords` may hold.
  // The bump makes older apps (which would read a list as "no link" and drop `on`) pause syncing instead.
  13: (data) => {
    const w = data.settings?.weather;
    if (!data.settings || (isObj(w) && typeof w.on === 'boolean')) return data;
    return { ...data, settings: { ...data.settings, weather: { ...(isObj(w) ? w : {}), on: true } } };
  },
  // v14 → v15 (1.31.0): #118 a workout entry may carry `repsDone` (reps completed when not all were: a failed lift; entries without it were
  // successful), #115 `settings.exerciseOrder`, #117 half marathon / marathon leave `workoutRecords.distances` (normalize() drops them).
  // Nothing to convert; the bump makes older apps (which would drop `repsDone` and the order) pause syncing instead.
  14: (data) => data,
  // v15 → v16 (1.32.0): #129 task priority is gone, including the stored value (normTask never copies it, so imports and synced
  // records from older versions drop it too). Older apps would keep showing it, so the bump makes them pause syncing.
  15: (data) => (Array.isArray(data.tasks) ? { ...data, tasks: data.tasks.map((t) => { if (!isObj(t) || !('priority' in t)) return t; const { priority, ...rest } = t; return rest; }) } : data),
  // v16 → v17 (workouts batch, #135): bodyweight exercises become strength exercises with the implement Bodyweight (history and records are
  // untouched: workouts reference the exercise id), every other strength exercise gets the implement Barbell (the built-in lifts and the
  // custom ones alike; the exercise screen can change it). Cardio is unchanged. Self-contained: normalize() applies the same rules to any stored data, so a record from an older app goes through here too.
  16: (data) => ({
    ...data,
    exercises: (Array.isArray(data.exercises) ? data.exercises : []).map((e) => {
      if (!isObj(e)) return e;
      const t = str(e.type).trim().toLowerCase();
      if (t === 'bodyweight') return { ...e, type: 'strength', implement: 'bodyweight' };
      if (t === 'cardio') return e;
      return IMPLEMENT_IDS.includes(str(e.implement).trim().toLowerCase()) ? e : { ...e, implement: 'barbell' };
    }),
  }),
  // v17 → v18 (1.35.0): #146 a workout entry may carry `setTimes` (how long each warm-up / work set took, from the full-screen workout).
  // Nothing to convert; the bump makes older apps (which would drop `setTimes`) pause syncing instead.
  17: (data) => data,
  // 18 → 19 (households stage 3): nothing in a profile changes; the number only makes older apps pause on family records
  // (`item/`, `done/`, `person/`, `fam/…`), which carry sv 19.
  18: (data) => data,
  // 19 → 20 (#151 one profile per account): habits may carry `category`, journal notes may be up to 25 000 characters, a profile's
  // meta record may be a merge marker. Nothing to convert; the bump makes older apps (which would drop or cut these) pause.
  19: (data) => data,
  // 20 → 21 (households stage 4a): nothing in a profile changes; the number makes older apps pause on the new account-private
  // records `acct/hh/show` and `acct/hh/hidden` (the Household tab's choices), which carry sv 21.
  20: (data) => data,
  // 21 → 22 (#170 notification history): the profile gets `nlog` ({ [entry id]: { at, title, body, url, tag } }, newest ≤ 200, kept 7
  // days; records `<pid>/nlog/<id>`). Nothing to convert (normalize() adds the empty object); the bump makes older apps, which
  // would count the new records as unreadable, pause instead.
  21: (data) => data,
  // 22 → 23 (2.0 rotation): household family items may carry mode 'rotate' with `rot` and done records a `turn`. Nothing in a profile
  // changes; the bump makes older apps, which would not know the mode, pause on those records.
  22: (data) => data,
  // 23 → 24 (2.1 assignments, #172 item 7): household items-space items may carry `also` ('all' | [aid…]: who else may check it off),
  // which replaces the boolean `open` (read as `also: 'all'`). Nothing in a profile changes; the bump makes older apps, which would drop
  // `also` when an owner re-saved the item, pause on household records instead.
  23: (data) => data,
};
export const JOURNAL_MAX = 25000; // what the journal form lets you type
/** What a stored note may hold: combined profiles' notes are put together and never cut (#151 L1). */
export const JOURNAL_STORE_MAX = 200000;
const TOD_TARGET = { morning: '12:00', afternoon: '17:00', evening: '21:00' };

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
/** At most `max` code points (never cutting a surrogate pair). */
const clipPoints = (v, max) => { const a = Array.from(v); return a.length <= max ? v : a.slice(0, max).join(''); };
const str = (v, max = 500) => (typeof v === 'string' ? v.slice(0, max) : '');
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Weather settings: units F/C, at most 10 saved locations with valid coordinates, selected id must exist. */
export function normWeather(w) {
  const out = defaultWeather();
  if (!isObj(w)) return out;
  out.on = typeof w.on === 'boolean' ? w.on : true; // a stored weather setting without `on` is from before 1.29.0: weather was on
  if (w.units === 'C') out.units = 'C';
  const seen = new Set();
  for (const l of Array.isArray(w.locations) ? w.locations : []) {
    if (out.locations.length >= 10) break;
    if (!isObj(l)) continue;
    const lat = typeof l.lat === 'number' ? l.lat : NaN, lon = typeof l.lon === 'number' ? l.lon : NaN;
    const name = str(l.name, 80).trim();
    let id = str(l.id, 40);
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    if (!id || id === 'current' || seen.has(id)) id = uid();
    seen.add(id);
    out.locations.push({ id, name, lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100 });
  }
  const sel = str(w.selected, 40);
  // 'current' = the device location; 'none' = no place chosen (needs a city; never asks for the location); a missing city → another saved one, else 'none'.
  out.selected = out.locations.some((l) => l.id === sel) || sel === 'none' ? sel : sel === 'current' || !sel ? 'current' : out.locations[0]?.id || 'none';
  return out;
}

function normTask(t, i) {
  if (!isObj(t) || !str(t.title).trim()) return null;
  const recur = isObj(t.recur) ? t.recur : { type: 'none' };
  const type = ['none', 'daily', 'weekdays', 'weekly', 'monthly', 'interval'].includes(recur.type) ? recur.type : 'none';
  return {
    id: str(t.id, 40) || uid(),
    title: str(t.title, 200).trim(),
    notes: str(t.notes, 2000),
    date: isValidKey(t.date) ? t.date : todayKey(),
    time: TIME_RE.test(t.time) ? t.time : null,
    duration: Number.isFinite(t.duration) && t.duration > 0 ? Math.min(t.duration, 1440) : null,
    category: typeof t.category === 'string' ? t.category : null,
    reminder: Number.isFinite(t.reminder) && t.reminder >= 0 ? t.reminder : null,
    // Reminder time for an Anytime task ('HH:MM' on its day). Only meaningful when there is no start time.
    reminderAt: !TIME_RE.test(t.time) && TIME_RE.test(t.reminderAt) ? t.reminderAt : null,
    recur: {
      type,
      days: Array.isArray(recur.days) ? recur.days.filter((d) => Number.isInteger(d) && d >= 0 && d < 7) : [],
      interval: Number.isInteger(recur.interval) && recur.interval > 0 ? recur.interval : 2,
    },
    done: !!t.done,
    // "Must be done on this day": kept out of Today's Future tasks. Optional (absent = false), so no migration.
    ...(t.fixedDay === true ? { fixedDay: true } : {}),
    // A household task whose form says "no reminder" (2.0): a timed Only / Everyone task made before 2.0 is reminded at its time unless this is set. Optional.
    ...(t.noRemind === true ? { noRemind: true } : {}),
    // Moved to the family (households stage 3): kept for its history, hidden from `archivedOn` on. Optional, so no migration.
    ...(t.archived === true && isValidKey(t.archivedOn) ? { archived: true, archivedOn: t.archivedOn } : {}),
    // A repeating task's occurrence completed early (#26): this done copy records it; un-checking or deleting it gives the occurrence back.
    ...(isObj(t.earlyOf) && typeof t.earlyOf.id === 'string' && isValidKey(t.earlyOf.date) ? { earlyOf: { id: t.earlyOf.id.slice(0, 100), date: t.earlyOf.date } } : {}),
    // A one-off finished after its due date (#73) counts on the day it was finished (`doneOn`, later than `date`).
    ...(t.done && isValidKey(t.doneOn) && t.doneOn > (isValidKey(t.date) ? t.date : todayKey()) && type === 'none' ? { doneOn: t.doneOn } : {}),
    // The done copy of a repeating task's occurrence finished late (#73): `lateOf` = { id: the series, date: the occurrence's day }.
    ...(isObj(t.lateOf) && typeof t.lateOf.id === 'string' && isValidKey(t.lateOf.date) ? { lateOf: { id: t.lateOf.id.slice(0, 100), date: t.lateOf.date } } : {}),
    ...(isValidKey(t.clearedBefore) ? { clearedBefore: t.clearedBefore } : {}),
    doneDates: isObj(t.doneDates) ? t.doneDates : {},
    exceptions: Array.isArray(t.exceptions) ? t.exceptions.filter(isValidKey) : [],
    // "Mark as missed": dates the user gave up on (hidden from Today; still counts as not done).
    ...(dateFlags(t.missedDates) ? { missedDates: dateFlags(t.missedDates) } : {}),
    // When it was completed (one-off) / per occurrence (repeating). Recorded since 1.9.0; optional.
    ...(Number.isFinite(t.completedAt) && t.completedAt > 0 ? { completedAt: t.completedAt } : {}),
    ...(dateTimes(t.doneAt) ? { doneAt: dateTimes(t.doneAt) } : {}),
    // Photos: metadata only (the images live in IndexedDB, see js/attachments.js).
    ...(attachmentList(t.attachments) ? { attachments: attachmentList(t.attachments) } : {}),
    order: Number.isFinite(t.order) ? t.order : i,
    // Position in Today's shared Anytime list (tasks + habits). Absent until the user drags there.
    ...(Number.isFinite(t.todayOrder) ? { todayOrder: t.todayOrder } : {}),
    createdAt: Number.isFinite(t.createdAt) ? t.createdAt : Date.now(),
    ...(Number.isFinite(t.updatedAt) ? { updatedAt: t.updatedAt } : {}),
  };
}

/** The per-instance "complete by" times of a count habit (sorted, exactly `goal.target` long), or null. */
function habitTimes(hb, goal) {
  const n = (goal.type === 'count' || goal.type === 'none') && Number.isInteger(goal.target) ? Math.min(goal.target, 999) : 1;
  if (n < 2 || !Array.isArray(hb.targets)) return null;
  const ts = hb.targets.filter((t) => typeof t === 'string' && TIME_RE.test(t)).sort();
  if (!ts.length) return null;
  while (ts.length < n) ts.push(ts[ts.length - 1]); // the target went up: new instances copy the last time
  return ts.slice(0, n); // the target went down: the extra times are dropped
}

/** A plan run id (#101): 'r0' is the run that existed before 1.27.0; new runs get 'r' + uid(). */
export const RUN_RE = /^[A-Za-z0-9_-]{1,40}$/;
const isRun = (v) => typeof v === 'string' && RUN_RE.test(v);
/**
 * { plan, start, mode, run, from? } of a Bible-plan habit, or null when it isn't a valid one (the habit then stays a plain habit).
 * `run` = the current run's id (#101; 'r0' when missing: data from before 1.27.0). `from` = the day the plan button comes back for a
 * picked-up run whose start date was moved back (only kept when after `start`). `firstStart` = a picked-up run's original start date
 * (shown in Past plans if it ends again).
 */
export function normBible(b) {
  if (!isObj(b) || !PLANS.some((p) => p.id === b.plan) || !isValidKey(b.start)) return null;
  return {
    plan: b.plan, start: b.start, mode: b.mode === 'plan' ? 'plan' : 'any', run: isRun(b.run) ? b.run : 'r0',
    ...(isValidKey(b.from) && b.from > b.start ? { from: b.from } : {}),
    ...(isValidKey(b.firstStart) && b.firstStart !== b.start ? { firstStart: b.firstStart } : {}),
  };
}
/**
 * The ended plan runs of a habit (#101): [{ run, plan, start, mode, end, finished }], oldest first, one per run id, never the current run.
 * `plan: null` = ticks whose plan isn't known (1.24–1.25 leftovers, or ticks that arrived without their run's entry): "Earlier plan".
 */
export function normBibleHistory(list, curRun = null) {
  if (!Array.isArray(list)) return [];
  const seen = new Set(curRun ? [curRun] : []);
  const out = [];
  for (const r of list.slice(-200)) {
    if (!isObj(r) || !isRun(r.run) || seen.has(r.run) || !(r.plan === null || PLANS.some((p) => p.id === r.plan)) || !isValidKey(r.start) || !isValidKey(r.end)) continue;
    seen.add(r.run);
    out.push({ run: r.run, plan: r.plan === null ? null : r.plan, start: r.start, mode: r.mode === 'plan' ? 'plan' : 'any', end: r.end, finished: r.finished === true });
  }
  return out;
}
/** One plan day's ticks: an array (at most 40) of the date each row (chapter) was ticked, or null. Null when nothing is ticked. */
export function normBibleDay(v) {
  if (!Array.isArray(v)) return null;
  const out = v.slice(0, 40).map((d) => (typeof d === 'string' && isValidKey(d) ? d : null));
  return out.some(Boolean) ? out : null;
}
const okPlanDay = (n) => { const day = Number(n); return Number.isInteger(day) && day >= 1 && day <= PLAN_DAYS && String(day) === n; };
/**
 * One run's ticks { [planDay]: [...] }. `{ legacy: [...] }` = ticks per passage (before schema 12): expanded to chapter rows with the run's
 * plan; with no plan known the wrapper is kept (expanded when the run is picked up with a plan, see startBiblePlan).
 */
function normRunDays(days, planId) {
  const clean = {};
  if (!isObj(days)) return clean;
  for (const [n, v] of Object.entries(days)) {
    if (!okPlanDay(n)) continue; // the longest plan: ticks of a plan with fewer days are kept when the plan changes (F6)
    const isLegacy = isObj(v) && Array.isArray(v.legacy);
    if (isLegacy && !planId) { const l = normBibleDay(v.legacy); if (l) clean[n] = { legacy: l }; continue; }
    const arr = isLegacy ? normBibleDay(expandLegacyTicks(planId, Number(n), normBibleDay(v.legacy) || [])) : normBibleDay(v);
    if (arr) clean[n] = arr;
  }
  return clean;
}
/**
 * { bible: { [habitId]: { [planDay 1 to PLAN_DAYS]: [...] } }, bibleRuns: { [habitId]: { [runId]: { ... } } } } for habits that exist.
 * `bible` = the current run of a habit with a plan; every other run's ticks are in `bibleRuns` (a plan-less habit's leftover ticks go to
 * its 'r0' run; ticks stored under the current run's id in `bibleRuns` join the current run). Nothing is dropped for a habit that exists.
 */
function normBibleProgress(data, runsIn, habits) {
  const byId = new Map(habits.map((x) => [x.id, x]));
  const bible = {}, runs = {};
  const planOfRun = (hb, run) => (hb.bible?.run === run ? hb.bible.plan : (hb.bibleHistory || []).find((r) => r.run === run)?.plan || null);
  const put = (hid, run, days) => {
    const hb = byId.get(hid);
    const clean = normRunDays(days, planOfRun(hb, run));
    if (!Object.keys(clean).length) return;
    if (hb.bible && hb.bible.run === run) bible[hid] = { ...clean, ...(bible[hid] || {}) }; // the current run's own days win
    else runs[hid] = { ...(runs[hid] || {}), [run]: { ...clean, ...(runs[hid]?.[run] || {}) } };
  };
  if (isObj(data)) for (const [hid, days] of Object.entries(data)) {
    const hb = byId.get(hid);
    if (!hb || !isObj(days)) continue; // kept even when the plan is taken off a habit (as an ended run)
    put(hid, hb.bible ? hb.bible.run : 'r0', days);
  }
  if (isObj(runsIn)) for (const [hid, rs] of Object.entries(runsIn)) {
    if (!byId.has(hid) || !isObj(rs)) continue;
    for (const [run, days] of Object.entries(rs).slice(0, 500)) if (RUN_RE.test(run)) put(hid, run, days);
  }
  return { bible, bibleRuns: runs };
}

/**
 * Every ended run with ticks is listed in its habit's Past plans (#101): a run with no history entry (1.24–1.25 leftover ticks, or a run
 * whose entry was lost) gets one with an unknown plan ("Earlier plan"), dated by its ticks, at the start of the list. Idempotent.
 */
function listOrphanRuns(out) {
  for (const hb of out.habits) {
    const runs = out.bibleRuns[hb.id];
    if (!runs) continue;
    const known = new Set((hb.bibleHistory || []).map((r) => r.run));
    const add = [];
    for (const [run, days] of Object.entries(runs)) {
      if (known.has(run) || hb.bible?.run === run) continue;
      const dates = Object.values(days).flatMap((v) => (Array.isArray(v) ? v : Array.isArray(v?.legacy) ? v.legacy : [])).filter(Boolean).sort();
      if (!dates.length) continue;
      add.push({ run, plan: null, start: dates[0], mode: 'any', end: dates[dates.length - 1], finished: false });
    }
    if (add.length) hb.bibleHistory = [...add.sort((a, b) => (a.start < b.start ? -1 : 1)), ...(hb.bibleHistory || [])];
  }
}

/** One notification-history entry (#170) → { at, title, body, url, tag } or null. url: a relative '#open/…' or '#today' hash, else ''. */
/** Slot ids (#170): <device id, 5 characters><slot number 0–199>; a device's notifications use at most NLOG_SLOTS keys (a ring). */
export const NLOG_ID_RE = /^[a-z0-9]{6,8}$/;
export const NLOG_SLOTS = 200;
export const NLOG_CAP = 200;
export function normNlogEntry(v) {
  if (!isObj(v) || !Number.isFinite(v.at) || v.at <= 0 || v.at > Date.now() + 86400000) return null; // L6: nothing from the far future
  const title = str(v.title, 160), body = str(v.body, 240);
  if (!title && !body) return null;
  const url = typeof v.url === 'string' && /^#(open\/[^\s]{1,400}|today)$/.test(v.url) && !v.url.includes('..') ? v.url : '';
  return { at: Math.floor(v.at), title, body, url, tag: str(v.tag, 128) };
}
/** { [id]: entry }: valid ids and entries only, the newest NLOG_CAP. */
export function normNlog(v) {
  const out = {};
  if (!isObj(v)) return out;
  const list = Object.entries(v).filter(([id]) => NLOG_ID_RE.test(id)).map(([id, e]) => [id, normNlogEntry(e)]).filter(([, e]) => e);
  list.sort((a, b) => b[1].at - a[1].at || (a[0] < b[0] ? -1 : 1));
  for (const [id, e] of list.slice(0, NLOG_CAP)) out[id] = e;
  return out;
}

/** { 'YYYY-MM-DD': { rating, asleep, woke, wakeups } } sleep entries (#53); entries with nothing in them are dropped. */
export function normSleepEntry(v) {
  if (!isObj(v)) return null;
  const rating = [1, 2, 3, 4, 5].includes(v.rating) ? v.rating : null;
  const asleep = TIME_RE.test(v.asleep) ? v.asleep : null;
  const woke = TIME_RE.test(v.woke) ? v.woke : null;
  const wakeups = Number.isInteger(v.wakeups) && v.wakeups >= 0 && v.wakeups <= 99 ? v.wakeups : null;
  const skipped = v.skipped === true; // "Skip today": nothing recorded, don't ask again that day
  if (rating === null && asleep === null && woke === null && wakeups === null && !skipped) return null;
  return { rating, asleep, woke, wakeups, ...(skipped ? { skipped: true } : {}), ...(Number.isFinite(v.updatedAt) ? { updatedAt: v.updatedAt } : {}) };
}

function normHabit(hb, i) {
  if (!isObj(hb) || !str(hb.name).trim()) return null;
  const sc = isObj(hb.schedule) ? hb.schedule : {};
  const goal = isObj(hb.goal) ? hb.goal : {};
  const days = Array.isArray(sc.days) ? [...new Set(sc.days.filter((d) => Number.isInteger(d) && d >= 0 && d < 7))] : [];
  let type = ['daily', 'days', 'perWeek'].includes(sc.type) ? sc.type : 'daily';
  if (type === 'days' && !days.length) type = 'daily';
  // "No goal" habit (#47): only records when it happens. Its schedule, times and warning stay stored (switching back restores them) but are ignored.
  const noGoal = goal.type === 'none';
  return {
    id: str(hb.id, 40) || uid(),
    name: str(hb.name, 100).trim(),
    emoji: str(hb.emoji, 16) || '✅',
    ...(dateFlags(hb.missed) ? { missed: dateFlags(hb.missed) } : {}),
    // When each day was completed (ms), optional; recorded since 1.14.
    ...(dateTimes(hb.doneAt) ? { doneAt: dateTimes(hb.doneAt) } : {}),
    // Optional image icon (e.g. a Genmoji): PNG/JPEG/WebP data URL up to 60 KB, else dropped.
    ...(imageIcon(hb.icon) ? { icon: imageIcon(hb.icon) } : {}),
    color: /^#[0-9a-f]{6}$/i.test(hb.color) ? hb.color : '#6366f1',
    // Keep what was stored: days only matter for "some days", times only for "X per week".
    schedule: {
      type,
      days,
      ...(Number.isInteger(sc.times) && sc.times > 0 && sc.times < 7 ? { times: sc.times } : type === 'perWeek' ? { times: 3 } : {}),
    },
    goal: {
      type: noGoal ? 'none' : goal.type === 'count' ? 'count' : 'check',
      target: Number.isInteger(goal.target) && goal.target > 0 ? Math.min(goal.target, 999) : 1,
      unit: str(goal.unit, 24),
    },
    reminder: TIME_RE.test(hb.reminder) ? hb.reminder : null,
    // "Complete by" time ('HH:MM'), or null = Anytime.
    // With a count goal above 1, one time per instance (ascending; `target` is the first). See habitEach() in logic.js.
    ...(() => {
      const ts = habitTimes(hb, goal);
      return ts ? { target: ts[0], targets: ts } : { target: TIME_RE.test(hb.target) ? hb.target : null };
    })(),
    // "Time running out" warning, minutes before the target. Absent = follow the profile default
    // (settings.habitWarnDefault); a positive integer = that many minutes; 0 = explicitly off.
    ...((TIME_RE.test(hb.target) || habitTimes(hb, goal)) && Number.isInteger(hb.warn) && hb.warn >= 0 && hb.warn <= 1439 ? { warn: hb.warn } : {}),
    // Bible reading-plan habit (#75): a plan button instead of the circle. `mode` = what counts as done for the day.
    ...(normBible(hb.bible) ? { bible: normBible(hb.bible) } : {}),
    // Ended reading-plan runs (#101), oldest first.
    ...(() => { const l = normBibleHistory(hb.bibleHistory, normBible(hb.bible)?.run); return l.length ? { bibleHistory: l } : {}; })(),
    // Offer a reading plan the first time this Bible-like habit is completed (#124); cleared after that. Optional, so no migration.
    ...(hb.planOffer === true && !normBible(hb.bible) ? { planOffer: true } : {}),
    archived: !!hb.archived,
    // Category (#151, schema 20): like a task's. Absent when none, so a habit without one hashes as before.
    ...(typeof hb.category === 'string' && hb.category ? { category: hb.category.slice(0, 40) } : {}),
    order: Number.isFinite(hb.order) ? hb.order : i,
    ...(Number.isFinite(hb.todayOrder) ? { todayOrder: hb.todayOrder } : {}),
    createdAt: isValidKey(hb.createdAt) ? hb.createdAt : todayKey(),
    ...(Number.isFinite(hb.updatedAt) ? { updatedAt: hb.updatedAt } : {}),
  };
}

/** { 'YYYY-MM-DD': ms } maps; null when empty. */
function dateTimes(v) {
  if (!isObj(v)) return null;
  const out = {};
  for (const [k, val] of Object.entries(v).slice(0, 20000)) if (isValidKey(k) && Number.isFinite(val) && val > 0) out[k] = val;
  return Object.keys(out).length ? out : null;
}
const dim = (v) => (Number.isFinite(v) ? Math.min(10000, Math.max(0, Math.round(v))) : 0);
/** [{ id, w, h, type }] (at most 6, image types only); null when empty. */
function attachmentList(v) {
  if (!Array.isArray(v)) return null;
  const out = v.filter((a) => isObj(a) && typeof a.id === 'string' && /^[\w-]{1,60}$/.test(a.id) && ['image/jpeg', 'image/png', 'image/webp'].includes(a.type))
    .slice(0, 6).map((a) => ({ id: a.id, w: dim(a.w), h: dim(a.h), type: a.type }));
  return out.length ? out : null;
}

/** { 'YYYY-MM-DD': true } maps (valid date keys, true values only); null when empty. */
function dateFlags(v) {
  if (!isObj(v)) return null;
  const out = {};
  for (const [k, val] of Object.entries(v).slice(0, 5000)) if (val === true && isValidKey(k)) out[k] = true;
  return Object.keys(out).length ? out : null;
}

function imageIcon(icon) {
  if (!isObj(icon) || icon.type !== 'image' || typeof icon.data !== 'string') return null;
  if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(icon.data)) return null;
  if ((icon.data.length - icon.data.indexOf(',') - 1) * 3 / 4 > 60 * 1024) return null;
  return { type: 'image', data: icon.data };
}

// ---------- Workouts ----------
const num = (v, max) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(v, max) : null);
const int = (v, max) => { const n = num(v, max); return n === null ? null : Math.round(n); };

function normExercise(e) {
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

function normWorkout(w) {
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

function normWorkoutData(data, out) {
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
  lastDropped = dropped.length;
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

// ---------- Profiles ----------
export const PROFILE_COLORS = ['#6366f1', '#ec4899', '#f97316', '#10b981', '#0ea5e9', '#8b5cf6', '#ef4444', '#64748b'];
const AVATAR_MAX = 150000; // characters of a data URL (~110 KB image)

export function normAvatar(a, fallbackColor = PROFILE_COLORS[0]) {
  if (isObj(a) && a.type === 'photo' && typeof a.data === 'string' && a.data.length <= AVATAR_MAX
    && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(a.data)) return { type: 'photo', data: a.data };
  const color = isObj(a) && /^#[0-9a-f]{6}$/i.test(a.color) ? a.color : fallbackColor;
  return { type: 'emoji', emoji: isObj(a) ? str(a.emoji, 16) : '', color };
}

/** The profile name as it is stored: trimmed, at most 40 code points ('Me' when empty). */
export const normalizeProfileName = (v) => clipPoints(str(v, 400), 40).trim() || 'Me';
function normProfileMeta(p, i) {
  if (!isObj(p)) return null;
  return {
    id: /^[A-Za-z0-9_-]{1,40}$/.test(p.id) ? p.id : uid(),
    name: clipPoints(str(p.name, 400), 40).trim() || 'Me',
    avatar: normAvatar(p.avatar, PROFILE_COLORS[i % PROFILE_COLORS.length]),
    updatedAt: Number.isFinite(p.updatedAt) ? p.updatedAt : 0,
    ...(p.introPending ? { introPending: true } : {}),
    ...(p.placeholder === true ? { placeholder: true } : {}),
    ...(p.recovered === true ? { recovered: true } : {}),
  };
}

/** Give duplicated ids a fresh id (later duplicates lose any id-keyed history). */
function dedupeIds(list) {
  const seen = new Set();
  for (const item of list) {
    while (seen.has(item.id)) item.id = uid();
    seen.add(item.id);
  }
  return list;
}

/** Fill defaults and drop malformed entries so the rest of the app can trust the shape. */
export function normalize(data) {
  const def = defaultState();
  const out = { ...def, version: SCHEMA_VERSION };
  out.settings = { ...def.settings, ...(isObj(data.settings) ? data.settings : {}) };
  if (!['system', 'light', 'dark'].includes(out.settings.theme)) out.settings.theme = 'system';
  if (!ACCENT_IDS.includes(out.settings.accent)) out.settings.accent = 'indigo';
  // The custom accent is a #rrggbb colour; a bad one falls back to the default colour (and 'custom' to Indigo).
  const customOk = typeof out.settings.accentCustom === 'string' && /^#[0-9a-f]{6}$/i.test(out.settings.accentCustom);
  out.settings.accentCustom = customOk ? out.settings.accentCustom.toLowerCase() : DEFAULT_CUSTOM_ACCENT;
  if (out.settings.accent === 'custom' && !customOk) out.settings.accent = 'indigo';
  out.settings.notifications = !!out.settings.notifications;
  out.settings.onboarded = !!out.settings.onboarded;
  if (![0, 1].includes(out.settings.weekStart)) out.settings.weekStart = 1;
  if (!['12', '24'].includes(out.settings.timeFormat)) out.settings.timeFormat = def.settings.timeFormat;
  const hw = out.settings.habitWarnDefault;
  out.settings.habitWarnDefault = Number.isInteger(hw) && hw >= 0 && hw <= 1439 ? hw : def.settings.habitWarnDefault;
  const td = isObj(out.settings.taskDefaults) ? out.settings.taskDefaults : {};
  out.settings.taskDefaults = {
    on: typeof td.on === 'boolean' ? td.on : def.settings.taskDefaults.on,
    anytimeReminderTime: TIME_RE.test(td.anytimeReminderTime) ? td.anytimeReminderTime : def.settings.taskDefaults.anytimeReminderTime,
  };
  out.settings.weather = normWeather(out.settings.weather);
  out.settings.swipe = normSwipe(out.settings.swipe);
  out.settings.sleep = normSleep(out.settings.sleep);
  out.settings.exerciseOrder = Array.isArray(out.settings.exerciseOrder)
    ? [...new Set(out.settings.exerciseOrder.filter((id) => typeof id === 'string' && id && id.length <= 40))].slice(0, 500) : [];
  { const rp = recordPrefs({ settings: out.settings }, false); out.settings.workoutRecords = { strength: rp.strength, distances: rp.distances, times: rp.times }; }
  out.categories = Array.isArray(data.categories)
    ? data.categories.filter((c) => isObj(c) && str(c.name).trim()).map((c) => ({
        id: str(c.id, 40) || uid(), name: str(c.name, 40).trim(), color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : '#64748b',
      }))
    : def.categories;
  out.categories = dedupeIds(out.categories);
  out.tasks = dedupeIds((Array.isArray(data.tasks) ? data.tasks : []).map(normTask).filter(Boolean));
  out.habits = dedupeIds((Array.isArray(data.habits) ? data.habits : []).map(normHabit).filter(Boolean));
  out.logs = {};
  if (isObj(data.logs)) {
    for (const [hid, days] of Object.entries(data.logs)) {
      if (!isObj(days)) continue;
      const clean = {};
      for (const [k, v] of Object.entries(days)) if (isValidKey(k) && Number.isFinite(v) && v > 0) clean[k] = Math.min(v, 9999);
      out.logs[hid] = clean;
    }
  }
  normWorkoutData(data, out);
  out.journal = {};
  if (isObj(data.journal)) {
    for (const [k, v] of Object.entries(data.journal)) {
      if (!isValidKey(k) || !isObj(v)) continue;
      // Old entries may carry a `mood`: the mood options are gone (1.24.0); the note is what stays.
      const note = str(v.note, JOURNAL_STORE_MAX); // 1 000 before schema 20 (#151: combined profiles' notes are put together)
      if (note) out.journal[k] = { note, ...(Number.isFinite(v.updatedAt) ? { updatedAt: v.updatedAt } : {}) };
    }
  }
  out.sleep = {};
  if (isObj(data.sleep)) {
    for (const [k, v] of Object.entries(data.sleep).slice(0, 20000)) { const e = isValidKey(k) ? normSleepEntry(v) : null; if (e) out.sleep[k] = e; }
  }
  out.nlog = normNlog(data.nlog);
  ({ bible: out.bible, bibleRuns: out.bibleRuns } = normBibleProgress(data.bible, data.bibleRuns, out.habits));
  listOrphanRuns(out);
  return out;
}

export function migrate(data) {
  if (!isObj(data)) throw new Error('Data is not an object');
  let v = Number.isInteger(data.version) ? data.version : 1;
  if (v > SCHEMA_VERSION) throw new Error('This backup was made by a newer version of the app');
  while (v < SCHEMA_VERSION) {
    const fn = migrations[v];
    if (fn) data = fn(data);
    v++;
  }
  return normalize(data);
}

/**
 * Validate an imported backup.
 *  - multi-profile backup (1.3+): { kind: 'multi', activeId, profiles: [{ id, name, avatar, data }] }
 *  - single-profile backup (v1–v3, or a bare data object): { kind: 'single', data }
 * Throws a friendly Error when the file isn't usable.
 */
export function validateImport(obj) {
  if (!isObj(obj)) throw new Error('The file is not a valid backup.');
  if (obj.app === 'daily-tracker' && Array.isArray(obj.profiles)) {
    const profiles = [];
    const seen = new Set();
    obj.profiles.slice(0, 20).forEach((p, i) => {
      const meta = normProfileMeta(p, i);
      if (!meta) return;
      const unreadable = p.unreadable === true && typeof p.raw === 'string' && p.raw.length <= 5e6;
      if (!unreadable && !isObj(p.data)) return;
      while (seen.has(meta.id)) meta.id = uid();
      seen.add(meta.id);
      delete meta.introPending;
      // Data this app couldn't read is carried as raw text, so restoring keeps its safety guard.
      profiles.push(unreadable ? { ...meta, raw: p.raw, unreadable: true } : { ...meta, data: migrate(p.data) });
    });
    if (!profiles.length) throw new Error('The backup contains no data.');
    const activeId = profiles.some((p) => p.id === obj.activeId) ? obj.activeId : profiles[0].id;
    return { kind: 'multi', activeId, profiles };
  }
  const data = isObj(obj.data) && obj.app === 'daily-tracker' ? obj.data : obj;
  if (!Array.isArray(data.tasks) || !Array.isArray(data.habits)) {
    throw new Error('The file does not look like a Daily Tracker backup (missing tasks/habits).');
  }
  return { kind: 'single', data: migrate(data) };
}

// ---- runtime store ----
let state = defaultState();
let ext = null; // { aid, pid, meta }
let extBackend = null; // { load(aid, pid) → Promise<{ meta, data } | null>, save(aid, pid, state) → bool }
const isLive = (id) => !ext && id === index.activeId;
let storageOk = true;
// If saved data can't be read we keep a backup and block saving until the user decides,
// so a bug or corrupted value never silently overwrites their data.
let loadFailure = null; // { raw, backupKey, error }
// Profile index: { activeId, profiles, deleted: [ids], migratedLegacy: { profileId, hash, length, at } }
// `retired` (#151): { [pid]: { into, at, id, gone? } } profiles combined into another one (never reused; `gone` = undone).
let index = { activeId: null, profiles: [], deleted: [], migratedLegacy: null, retired: {} };
const listeners = new Set();
const saveErrorListeners = new Set();
const saveOkListeners = new Set();

function lsGet(k) { return localStorage.getItem(k); }
/** Erase this device: from now on nothing more is written (other windows and timers must not put erased data back). */
let frozen = null; // 'own': this window is erasing (writes are dropped quietly); 'other': another window is (writes fail, so the save-error path shows)
export const freezeStorage = (own = false) => { frozen = own ? 'own' : 'other'; };
// #151: another window is combining these profiles (dailyTracker:combine): saves to them fail visibly until it has written.
let frozenKeys = null;
export const freezeProfiles = (pids) => { frozenKeys = pids && pids.length ? new Set(pids.map((id) => dataKey(id))) : null; };
function lsSet(k, v) {
  if (frozen === 'own') return true;
  if (frozenKeys && frozenKeys.has(k)) { storageOk = false; saveErrorListeners.forEach((l) => l(new Error('Combining profiles in another window'))); return false; }
  if (frozen === 'other') { storageOk = false; saveErrorListeners.forEach((l) => l(new Error('Erasing this device in another window'))); return false; }
  try {
    localStorage.setItem(k, v);
    if (!storageOk) { storageOk = true; saveOkListeners.forEach((l) => l()); }
    return true;
  } catch (e) {
    storageOk = false;
    saveErrorListeners.forEach((l) => l(e));
    return false;
  }
}

const canon = (v) => {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (isObj(v)) return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
};
/** Stable hash of a value (key order does not matter): the sync shadow's record hash. */
export const hashOf = (v) => hashStr(canon(v));

/** Small, stable string hash (FNV-1a) to recognise legacy data we've already moved. */
export function hashStr(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36) + ':' + str.length;
}

function readStoredIndex() {
  let parsed = null;
  try { parsed = JSON.parse(lsGet(PROFILES_KEY) || 'null'); } catch { parsed = null; }
  if (!isObj(parsed) || !Array.isArray(parsed.profiles)) return null;
  const seen = new Set();
  return {
    activeId: parsed.activeId,
    profiles: parsed.profiles.map(normProfileMeta).filter((p) => p && !seen.has(p.id) && seen.add(p.id)),
    deleted: Array.isArray(parsed.deleted) ? parsed.deleted.filter((x) => typeof x === 'string').slice(-200) : [],
    migratedLegacy: isObj(parsed.migratedLegacy) ? parsed.migratedLegacy : null,
    retired: normRetired(parsed.retired),
  };
}
const PID_RE = /^[A-Za-z0-9_-]{1,40}$/;
function normRetired(r) {
  const out = {};
  if (!isObj(r)) return out;
  for (const [pid, e] of Object.entries(r)) {
    if (!PID_RE.test(pid) || !isObj(e) || !PID_RE.test(e.into) || e.into === pid || !Number.isFinite(e.at)) continue;
    out[pid] = { into: e.into, at: e.at, id: typeof e.id === 'string' ? e.id.slice(0, 40) : '', ...(e.gone === true ? { gone: true } : {}) };
  }
  return out;
}
/** Union of two `retired` maps, the newer entry per pid winning (an Undo writes `gone` with a newer time). */
function mergeRetired(a = {}, b = {}) {
  const out = { ...b };
  for (const [pid, e] of Object.entries(a)) if (!out[pid] || e.at >= out[pid].at) out[pid] = e;
  return out;
}

/**
 * Combine this tab's index with what's stored (another tab may have changed it): union by id,
 * newer profile edits win, deletions are remembered as tombstones so they stick.
 */
function mergeIndex(mine, stored) {
  if (!stored) return mine;
  const deleted = new Set([...(mine.deleted || []), ...(stored.deleted || [])]);
  const byId = new Map(stored.profiles.map((p) => [p.id, p]));
  const order = [...mine.profiles.map((p) => p.id), ...stored.profiles.map((p) => p.id)];
  for (const p of mine.profiles) {
    const o = byId.get(p.id);
    if (!o || (p.updatedAt || 0) >= (o.updatedAt || 0)) byId.set(p.id, p);
  }
  const profiles = [...new Set(order)].filter((id) => !deleted.has(id)).map((id) => byId.get(id));
  return { activeId: mine.activeId, profiles, deleted: [...deleted].slice(-200), migratedLegacy: mine.migratedLegacy || stored.migratedLegacy || null, retired: mergeRetired(mine.retired, stored.retired) };
}

function saveIndex() {
  index = mergeIndex(index, readStoredIndex());
  if (!index.profiles.some((p) => p.id === index.activeId)) index.activeId = index.profiles[0]?.id || null;
  return lsSet(PROFILES_KEY, JSON.stringify({ version: 1, ...index }));
}

const DATA_PRE = 'dailyTracker:data:';
/** Profile ids that have a `dailyTracker:data:<id>` key in localStorage (backups excluded). */
export function storedDataProfileIds() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(DATA_PRE) && !k.slice(DATA_PRE.length).includes(':') && k.length > DATA_PRE.length) out.push(k.slice(DATA_PRE.length));
    }
  } catch { /* ignore */ }
  return out;
}

/**
 * The profile index is unreadable or empty but profile data exists: rebuild the list from the data
 * keys instead of starting over (which would orphan that data). The unreadable text is kept as a backup.
 */
function recoverIndex() {
  const ids = storedDataProfileIds().filter((id) => /^[A-Za-z0-9_-]{1,40}$/.test(id)).sort();
  if (!ids.length) return false;
  let raw = null;
  try {
    raw = lsGet(PROFILES_KEY);
    if (raw) localStorage.setItem(`${PROFILES_KEY}:backup-${Date.now()}`, raw);
  } catch { /* storage full: the recovery below still matters more */ }
  // Names the account knows (sync state survives) or that can still be read out of the broken text.
  let known = {};
  try { const k = JSON.parse(localStorage.getItem('dailyTracker:sync') || 'null')?.known; if (isObj(k)) known = k; } catch { /* ignore */ }
  const parsedName = (id) => {
    if (!raw) return null;
    try {
      const m = new RegExp(`"id"\\s*:\\s*"${id.replace(/[^A-Za-z0-9_-]/g, '')}"\\s*,\\s*"name"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")`).exec(raw);
      return m ? str(JSON.parse(m[1]), 40).trim() || null : null;
    } catch { return null; }
  };
  let active = null;
  try { const m = /"activeId"\s*:\s*"([A-Za-z0-9_-]{1,40})"/.exec(raw || ''); active = m && ids.includes(m[1]) ? m[1] : null; } catch { /* ignore */ }
  // updatedAt -1 and recovered: any real copy of the profile (another tab, the account) wins, and the
  // placeholder meta is never uploaded (see sync.js diffProfile). An edit clears the mark.
  index = {
    activeId: active || ids[0], deleted: [], retired: {},
    profiles: ids.map((id, i) => ({
      id,
      name: (typeof known[id] === 'string' && str(known[id], 40).trim()) || parsedName(id) || `Recovered data ${i + 1}`,
      avatar: { type: 'emoji', emoji: '', color: PROFILE_COLORS[i % PROFILE_COLORS.length] },
      updatedAt: -1, recovered: true,
    })),
    migratedLegacy: null,
  };
  saveIndex();
  // Every recovered id may have been tombstoned by another tab: then fall back to the normal path.
  return index.profiles.length > 0;
}

/** Read (or create) the profile index, moving pre-1.3 single-profile data into the first profile. */
function loadIndex() {
  const stored = readStoredIndex();
  if (stored && stored.profiles.length) {
    index = { ...stored, activeId: stored.profiles.some((p) => p.id === stored.activeId) ? stored.activeId : stored.profiles[0].id };
    return;
  }
  if (recoverIndex()) return;
  // First run of 1.3+: the old data (if any) becomes the first profile. The raw text is moved
  // as-is, so even unreadable data keeps its load-failure/backup protection.
  const legacy = lsGet(LEGACY_KEY);
  const id = 'p' + uid();
  index = {
    activeId: id, deleted: [], retired: {},
    // A brand-new install gets a placeholder "Me": the first screen can offer signing in instead, and
    // then the untouched placeholder is dropped (removePlaceholderProfile). Any edit clears the mark.
    profiles: [{ id, name: 'Me', avatar: { type: 'emoji', emoji: '', color: PROFILE_COLORS[0] }, updatedAt: 0, ...(legacy ? { introPending: true } : { placeholder: true }) }],
    migratedLegacy: legacy !== null ? { profileId: id, hash: hashStr(legacy), length: legacy.length, at: Date.now() } : null,
  };
  if (legacy !== null) {
    if (!lsSet(dataKey(id), legacy)) return; // keep the legacy key if the copy failed
    try { localStorage.setItem(BASELINE_KEY, legacy); } catch { /* optional: merge falls back to two-way */ }
  }
  if (saveIndex() && legacy !== null) { try { localStorage.removeItem(LEGACY_KEY); } catch { /* ignore */ } }
}

/** An exercise as the migrations alone leave it (schema 16: implement), or null: what sync expects of an unedited pre-migration record. */
export function migrateExercise(e) { try { return migrate({ version: 16, exercises: [e], workouts: [] }).exercises[0] || null; } catch { return null; } }
/** Stash the pre-migration bits of a profile stored below the current schema, before another writer rewrites it (migrated). */
function stashStoredIfOld(id) {
  try { const raw = lsGet(dataKey(id)); const parsed = raw ? JSON.parse(raw) : null; if (parsed && isObj(parsed) && parsed.version < SCHEMA_VERSION) stashPreMigration(id, parsed); } catch { /* optional */ }
}

// The parts of a profile that the 1.25.0 migration rewrites and that sync records carry (set/workoutHabit, bible/…, auto/…), as they
// were before it. Sync compares them with its shadow so a late upgrade is not mistaken for a fresh edit that beats newer remote edits.
const preMigKey = (id) => 'dailyTracker:premig:' + id;
function preMigBits(parsed) {
  return { workoutHabit: parsed.settings?.workoutHabit, weather: parsed.settings?.weather, workoutRecords: parsed.settings?.workoutRecords, bible: parsed.bible, autoHabit: parsed.autoHabit,
    // Schema 16 drops task `priority`: per task that had it, [old hash, hash without priority] (the upgrade itself is not an edit).
    // Hashes, not the tasks, so a nearly full device still has room for the stash.
    exercises: parsed.exercises,
    taskHashes: Array.isArray(parsed.tasks) ? Object.fromEntries(parsed.tasks.filter((t) => isObj(t) && typeof t.id === 'string' && 'priority' in t).map((t) => { const { priority, ...rest } = t; return [t.id, [hashOf(t), hashOf(rest)]]; })) : undefined }; // eslint-disable-line no-unused-vars
}
function stashPreMigration(id, parsed) {
  try {
    // An older stash (from an earlier migration) may lack keys this migration rewrites (e.g. `weather`): fill only the missing ones.
    const old = lsGet(preMigKey(id));
    const bits = preMigBits(parsed);
    if (old === null) localStorage.setItem(preMigKey(id), JSON.stringify(bits));
    else { const cur = JSON.parse(old); for (const [k, v] of Object.entries(bits)) if (v !== undefined && !(k in cur)) cur[k] = v; localStorage.setItem(preMigKey(id), JSON.stringify(cur)); }
  } catch { /* optional */ }
}
/** The pre-migration bits of a profile (or null): the stash from when it was migrated, else its still-unmigrated stored data. */
export function readPreMigration(id) {
  try {
    const s = lsGet(preMigKey(id));
    if (s) return JSON.parse(s);
    const raw = lsGet(dataKey(id));
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && isObj(parsed) && parsed.version < SCHEMA_VERSION ? preMigBits(parsed) : null;
  } catch { return null; }
}
export function clearPreMigration(id) { try { localStorage.removeItem(preMigKey(id)); } catch { /* ignore */ } }

function loadProfileData(id) {
  ext = null; // (re)loading an own profile always leaves another person's profile (households)
  loadFailure = null;
  let raw = null;
  try { raw = lsGet(dataKey(id)); } catch { storageOk = false; state = defaultState(); return; }
  try {
    const parsed = raw ? JSON.parse(raw) : null;
    lastDropped = 0;
    if (parsed && parsed.version !== SCHEMA_VERSION) stashPreMigration(id, parsed);
    state = parsed ? migrate(parsed) : defaultState();
    if (lastDropped) workoutHabitNotes[id] = lastDropped;
    // Write migrated data straight back so old fields don't linger in storage.
    if (parsed && parsed.version !== SCHEMA_VERSION) save();
  } catch (e) {
    console.warn('Could not read saved data; keeping a backup and pausing saves.', e);
    const backupKey = writeBackup(id, raw);
    loadFailure = { raw, backupKey, error: String(e?.message || e) };
    state = defaultState();
    state.settings.onboarded = true;
  }
}

export function load() {
  try { loadIndex(); } catch { storageOk = false; }
  try {
    const at = index.migratedLegacy?.at || 0;
    if (lsGet(BASELINE_KEY) !== null && lsGet(LEGACY_KEY) === null && Date.now() - at > BASELINE_TTL) localStorage.removeItem(BASELINE_KEY);
  } catch { /* ignore */ }
  if (index.activeId) loadProfileData(index.activeId); else state = defaultState();
  return state;
}

const backupPrefix = (id) => `${dataKey(id)}:backup-`;
function backupKeys(id) {
  const keys = [];
  const prefix = backupPrefix(id);
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) keys.push(k);
    }
  } catch { /* ignore */ }
  return keys.sort((a, b) => Number(b.slice(prefix.length)) - Number(a.slice(prefix.length))); // newest first
}
function pruneBackups(id, keep) {
  backupKeys(id).slice(keep).forEach((k) => { try { localStorage.removeItem(k); } catch { /* ignore */ } });
}
/** Store the unreadable text once (no duplicate per reload) and keep only the newest 3 backups. */
function writeBackup(id, raw) {
  const existing = backupKeys(id).find((k) => { try { return localStorage.getItem(k) === raw; } catch { return false; } });
  if (existing) return existing;
  const key = backupPrefix(id) + Date.now();
  try { localStorage.setItem(key, raw); } catch { /* storage full: raw is still kept in memory */ }
  pruneBackups(id, 3);
  return key;
}

export const getLoadFailure = () => loadFailure;

/** User chose to start fresh: allow saving again (the backup key stays in storage). */
export function resolveLoadFailure() {
  loadFailure = null;
  pruneBackups(index.activeId, 1); // keep just the most recent copy of the unreadable data
  save();
  emit();
}

export function save() {
  if (ext) return extBackend ? extBackend.save(ext.aid, ext.pid, state) !== false : false;
  if (loadFailure || !index.activeId) return false;
  clearPlaceholder(index.activeId);
  return lsSet(dataKey(index.activeId), JSON.stringify(state));
}

export const isStorageOk = () => storageOk;
export const getState = () => state;
export const onSaveError = (fn) => saveErrorListeners.add(fn);
export const onSaveOk = (fn) => saveOkListeners.add(fn);

function emit(info = {}) { listeners.forEach((l) => l(state, info)); }

/** Mutate state via fn(state), persist, and notify listeners (unless silent). Returns whether it saved. */
export function update(fn, { silent = false } = {}) {
  fn(state);
  const ok = save();
  if (!silent) emit();
  return ok;
}

/** Replace the active profile's data (Reset data, a single-profile import). Refused (false) while another person's profile is open. */
export function replaceState(next) {
  if (ext) return false; // never into another person's account (households)
  loadFailure = null; // an explicit import/reset is the user's decision
  state = next;
  save();
  emit();
  return true;
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ---------- Other people's profiles (households, SYNC.md › Profiles of other people on an owner's device) ----------
// An *external* profile (another household account's profile, kept in IndexedDB dailyTracker-household by js/household.js)
// can be opened in place of the active one: `state` is then its data, so views and actions.js (with Undo) work on it
// unchanged, and save() hands it to the household backend instead of localStorage. The own active profile stays the
// active one in the index (never pointing at an external profile across reloads) and is read from storage meanwhile
// (isLive(id) is false while an external profile is open), so sync, exports and imports never see the other person's data.
export function setExternalBackend(b) { extBackend = b; }
/** The open external profile ({ aid, pid, meta: { name, avatar } }) or null. */
export const getExternal = () => (ext ? { aid: ext.aid, pid: ext.pid, meta: { ...ext.meta } } : null);
/** Device-only settings (never synced) keep this device's values while another person's profile is shown. */
function withDeviceSettings(data, own) {
  data.settings = { ...data.settings, notifications: !!own?.settings?.notifications, onboarded: true };
  return data;
}
/**
 * Open household account `aid`'s profile `pid` (from the household backend). The own profile is saved first. Refused
 * (false) while the own profile can't be read (its unreadable data must stay in memory) or when it isn't on this device.
 */
export async function openExternal(aid, pid) {
  if (!extBackend || loadFailure) return false;
  const got = await extBackend.load(aid, pid);
  if (!got || !got.data || loadFailure) return false;
  const own = ext ? readProfileState(index.activeId) : state;
  if (!ext) save();
  ext = { aid, pid, meta: { ...got.meta } };
  state = withDeviceSettings(migrate(got.data), own);
  extBackend.opened?.(aid, pid, got.meta, state); // the backend's edit tracking starts with exactly this state
  emit({ profileSwitched: true, external: true });
  return true;
}
/** Back to the own active profile (read from storage). */
export function closeExternal() {
  if (!ext) return false;
  loadProfileData(index.activeId); // clears ext
  emit({ profileSwitched: true });
  return true;
}
/** New data for the open external profile (arrived by sync); listeners get { remote: true }. */
export function replaceExternalData(aid, pid, data, meta = null) {
  if (!ext || ext.aid !== aid || ext.pid !== pid) return false;
  const own = readProfileState(index.activeId);
  state = withDeviceSettings(data, own);
  if (meta) ext.meta = { ...meta };
  emit({ remote: true });
  return true;
}

// ---------- Profile API ----------
export const getProfiles = () => index.profiles;
export const getActiveProfile = () => index.profiles.find((p) => p.id === index.activeId) || index.profiles[0];
export const getIndexInfo = () => ({ migratedLegacy: index.migratedLegacy });

export function switchProfile(id) {
  if (ext && id === index.activeId) { closeExternal(); return true; }
  if (id === index.activeId || !index.profiles.some((p) => p.id === id)) return false;
  save();
  index.activeId = id;
  saveIndex();
  loadProfileData(id);
  emit({ profileSwitched: true });
  return true;
}

/** Create a profile (optionally with existing data) and switch to it. */
export function addProfile({ name, avatar, data = null, raw = null }) {
  const id = 'p' + uid();
  const meta = { ...normProfileMeta({ id, name, avatar }, index.profiles.length), updatedAt: Date.now() };
  const fresh = data || defaultState();
  if (!data && raw === null) fresh.settings.onboarded = true;
  if (!lsSet(dataKey(id), raw !== null ? raw : JSON.stringify(fresh))) return null;
  index.profiles.push(meta);
  if (!saveIndex()) { index.profiles = index.profiles.filter((p) => p.id !== id); try { localStorage.removeItem(dataKey(id)); } catch { /* ignore */ } return null; }
  switchProfile(id);
  return id;
}

export function updateProfile(id, patch) {
  const p = index.profiles.find((x) => x.id === id);
  if (!p) return false;
  const prev = { ...p };
  const next = normProfileMeta({ ...p, ...patch, id }, index.profiles.indexOf(p));
  delete next.introPending;
  delete next.placeholder;
  delete next.recovered;
  Object.assign(p, next, { updatedAt: Date.now() });
  if (!patch.introPending) delete p.introPending;
  delete p.placeholder;
  delete p.recovered; // an edit makes it a real profile: its name/avatar sync normally now
  if (!saveIndex()) { Object.keys(p).forEach((k) => delete p[k]); Object.assign(p, prev); return false; }
  emit({ profileChanged: true });
  return true;
}

/** The profile has been edited or holds data: it is a real profile now (newer updatedAt, so another tab's stale copy can't bring the mark back). */
function clearPlaceholder(id) {
  const p = index.profiles.find((x) => x.id === id);
  if (!p?.placeholder) return;
  delete p.placeholder;
  p.updatedAt = Date.now();
  saveIndex();
}

export const profileHasContent = (id) => { const st = readProfileState(id); return !!st && hasContent(st); };
const hasContent = (st) => !!st && (
  (st.tasks || []).length || (st.habits || []).length || (st.exercises || []).length || (st.workouts || []).length
  || Object.keys(st.logs || {}).length || Object.keys(st.journal || {}).length || Object.keys(st.sleep || {}).length);

/** True on a brand-new install that nothing has touched: only the untouched placeholder profile, not onboarded. */
export function isFreshInstall() {
  if (index.profiles.length !== 1 || loadFailure) return false;
  const p = index.profiles[0];
  return !!p.placeholder && !p.introPending && !state.settings.onboarded && !hasContent(state);
}

/**
 * Drop the untouched placeholder profile (still marked, never edited, no data on disk) once the
 * device has other profiles (the account's). Never removes a profile with data. Returns whether one was removed.
 */
export function removePlaceholderProfile() {
  let removed = false;
  for (const p of [...index.profiles]) {
    if (!p.placeholder || index.profiles.length <= 1) continue;
    let raw = null;
    try { raw = lsGet(dataKey(p.id)); } catch { continue; }
    let empty = raw === null;
    if (!empty) { try { empty = !hasContent(migrate(JSON.parse(raw))); } catch { empty = false; } }
    if (isLive(p.id) && hasContent(state)) empty = false;
    if (!empty) continue;
    if (deleteProfile(p.id)) removed = true;
  }
  return removed;
}

export function deleteProfile(id, { keepBackups = false } = {}) {
  if (index.profiles.length <= 1) return false;
  if (keepBackups) {
    // Unreadable data removed from the list (e.g. deleted on another device): keep its raw text as a
    // backup key, so it can still be recovered.
    let raw = null;
    try { raw = lsGet(dataKey(id)); } catch { raw = null; }
    if (id === index.activeId && loadFailure) raw = loadFailure.raw ?? raw;
    if (raw !== null && !isReadable(id)) writeBackup(id, raw);
  }
  const wasActive = id === index.activeId;
  index.profiles = index.profiles.filter((p) => p.id !== id);
  index.deleted = [...(index.deleted || []), id];
  if (wasActive) index.activeId = index.profiles[0].id;
  saveIndex();
  try { localStorage.removeItem(dataKey(id)); } catch { /* ignore */ }
  if (!keepBackups) pruneBackups(id, 0);
  if (wasActive) { loadProfileData(index.activeId); emit({ profileSwitched: true }); } else emit({ profileChanged: true });
  return true;
}

/** Change any profile's data (the active one through update()). Returns false if it can't be read or saved. */
export function mutateProfileData(id, fn) {
  if (isLive(id)) { update(fn); return true; }
  const st = readProfileState(id);
  if (!st) return false;
  stashStoredIfOld(id);
  fn(st);
  return lsSet(dataKey(id), JSON.stringify(st));
}

/** Read-only state of any profile (the active one from memory). Unreadable data → null. */
export function readProfileState(id) {
  if (isLive(id)) return loadFailure ? null : state;
  try {
    const raw = lsGet(dataKey(id));
    return raw ? migrate(JSON.parse(raw)) : defaultState();
  } catch { return null; }
}

function isReadable(id) {
  if (isLive(id)) return !loadFailure;
  return readProfileState(id) !== null;
}

/** Profiles on this device whose data can't be read (they're never deleted without asking). */
export function unreadableProfiles(excludeIds = []) {
  return index.profiles.filter((p) => !excludeIds.includes(p.id) && !isReadable(p.id));
}

// ---------- Sync helpers (js/sync.js) ----------
/** The normalizers imports use, for validating values that arrive from sync. */
export const normalizers = { task: normTask, habit: normHabit, exercise: normExercise, workout: normWorkout, avatar: normAvatar };

/**
 * A profile's data for sync, or null when it must not be synced from: unreadable, saves paused,
 * or its data key is missing (never treat "nothing stored" as "everything deleted").
 */
export function readProfileForSync(id) {
  if (!index.profiles.some((p) => p.id === id)) return null;
  if (isLive(id)) {
    if (loadFailure) return null;
    try { if (lsGet(dataKey(id)) === null) return null; } catch { return null; }
    return state;
  }
  try {
    const raw = lsGet(dataKey(id));
    return raw ? migrate(JSON.parse(raw)) : null;
  } catch { return null; }
}

/** Make sure the active profile's data is stored (a brand-new profile may never have been saved). */
export function ensureStored(id) {
  if (!isLive(id) || loadFailure) return;
  try { if (lsGet(dataKey(id)) === null) save(); } catch { /* ignore */ }
}

/**
 * Store data that came from sync for a profile. The active profile is saved first and only swapped
 * in when the save worked, then listeners get { remote: true }. Returns whether it was saved.
 */
export function applyRemoteProfile(id, next) {
  if (!index.profiles.some((p) => p.id === id)) return false;
  if (isLive(id)) {
    if (loadFailure || !lsSet(dataKey(id), JSON.stringify(next))) return false;
    state = next;
    emit({ remote: true });
    return true;
  }
  stashStoredIfOld(id);
  return lsSet(dataKey(id), JSON.stringify(next));
}

/** Add a profile that came from sync (its own id), without switching to it. */
export function addRemoteProfile({ id, name, avatar, data, at = null }) {
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || index.profiles.some((p) => p.id === id)) return false;
  const meta = { ...normProfileMeta({ id, name, avatar }, index.profiles.length), updatedAt: Date.now() };
  if (!lsSet(dataKey(id), JSON.stringify(data))) return false;
  index.deleted = (index.deleted || []).filter((x) => x !== id);
  // Forget the id in the stored tombstones too, or the merge in saveIndex() would drop it again.
  const stored = readStoredIndex();
  if (stored && stored.deleted.includes(id)) {
    stored.deleted = stored.deleted.filter((x) => x !== id);
    lsSet(PROFILES_KEY, JSON.stringify({ version: 1, ...stored }));
  }
  if (Number.isInteger(at) && at >= 0 && at < index.profiles.length) index.profiles.splice(at, 0, meta); else index.profiles.push(meta);
  if (!saveIndex()) { index.profiles = index.profiles.filter((p) => p.id !== id); try { localStorage.removeItem(dataKey(id)); } catch { /* ignore */ } return false; }
  emit({ profileChanged: true, remote: true });
  return true;
}

/** Name/avatar from sync (no updatedAt bump needed beyond the usual). */
export function updateProfileRemote(id, { name, avatar }) {
  const p = index.profiles.find((x) => x.id === id);
  if (!p) return false;
  const next = normProfileMeta({ ...p, name, avatar, id }, index.profiles.indexOf(p));
  // A recovered profile (placeholder name/avatar, see recoverIndex) takes the account's meta even
  // when it looks equal or older, and stops being "recovered".
  if (!p.recovered && next.name === p.name && JSON.stringify(next.avatar) === JSON.stringify(p.avatar)) return true;
  const prev = { ...p };
  Object.assign(p, { name: next.name, avatar: next.avatar, updatedAt: Date.now() });
  delete p.recovered;
  if (!saveIndex()) { Object.keys(p).forEach((k) => delete p[k]); Object.assign(p, prev); return false; }
  emit({ profileChanged: true, remote: true });
  return true;
}

/** Put the given profiles (a subset) in this relative order, keeping the others where they are. */
export function reorderProfiles(ids) {
  const want = ids.filter((id) => index.profiles.some((p) => p.id === id));
  const slots = index.profiles.map((p, i) => (want.includes(p.id) ? i : -1)).filter((i) => i >= 0);
  const cur = slots.map((i) => index.profiles[i].id);
  if (cur.join() === want.join()) return true;
  const byId = new Map(index.profiles.map((p) => [p.id, p]));
  const next = [...index.profiles];
  slots.forEach((slot, n) => { next[slot] = byId.get(want[n]); });
  const prev = index.profiles;
  index.profiles = next;
  // A plain write: mergeIndex() would keep the stored order.
  if (!lsSet(PROFILES_KEY, JSON.stringify({ version: 1, ...index }))) { index.profiles = prev; return false; }
  emit({ profileChanged: true, remote: true });
  return true;
}

/**
 * Remove a profile from this device only (a remote deletion, or "Remove from this device" at sign-out).
 * Unlike deleteProfile() it also works for the last profile: a fresh empty profile takes its place.
 */
export function removeProfileLocal(id, { keepBackups = false } = {}) {
  if (!index.profiles.some((p) => p.id === id)) return false;
  if (index.profiles.length <= 1) {
    const nid = 'p' + uid();
    const fresh = defaultState();
    fresh.settings.onboarded = true;
    if (!lsSet(dataKey(nid), JSON.stringify(fresh))) return false;
    index.profiles.push({ id: nid, name: 'Me', avatar: { type: 'emoji', emoji: '', color: PROFILE_COLORS[0] }, updatedAt: Date.now() });
  }
  return deleteProfile(id, { keepBackups });
}

/** Give a device profile a new id (its data moves with it). Used when an account profile has the same id. */
export function reIdProfile(oldId, newId) {
  const p = index.profiles.find((x) => x.id === oldId);
  if (!p || index.profiles.some((x) => x.id === newId)) return false;
  let raw;
  try { raw = lsGet(dataKey(oldId)); } catch { return false; }
  const wasActive = oldId === index.activeId;
  if (wasActive && !loadFailure) raw = JSON.stringify(state);
  if (raw !== null && !lsSet(dataKey(newId), raw)) return false;
  for (const k of backupKeys(oldId)) { try { localStorage.setItem(dataKey(newId) + k.slice(dataKey(oldId).length), localStorage.getItem(k)); } catch { /* best effort */ } }
  p.id = newId;
  p.updatedAt = Date.now();
  index.deleted = [...(index.deleted || []), oldId];
  if (wasActive) index.activeId = newId;
  if (!saveIndex()) { p.id = oldId; index.activeId = wasActive ? oldId : index.activeId; try { localStorage.removeItem(dataKey(newId)); } catch { /* ignore */ } return false; }
  try { localStorage.removeItem(dataKey(oldId)); } catch { /* ignore */ }
  pruneBackups(oldId, 0);
  if (wasActive && loadFailure) loadFailure.backupKey = backupKeys(newId)[0] || loadFailure.backupKey;
  emit({ profileChanged: true });
  return true;
}

// ---------- One profile per account (#151, js/combine.js) ----------
/** Live retired entries: { pid: { into, at, id } } (undone ones left out). */
export function getRetired() { return Object.fromEntries(Object.entries(index.retired || {}).filter(([, e]) => !e.gone)); }
/** The profile a retired pid ended up in (following chains), or null when pid isn't retired. */
export function finalTarget(pid) {
  const r = getRetired();
  if (!r[pid]) return null;
  let cur = pid;
  const seen = new Set([pid]);
  while (r[cur]) { cur = r[cur].into; if (seen.has(cur)) return null; seen.add(cur); }
  return cur;
}
/** Pids retired into `target` (directly or through a chain). */
export function retiredInto(target) { return Object.keys(getRetired()).filter((pid) => finalTarget(pid) === target); }
/** Record (or with `gone`, undo) retired entries: { pid: { into, at, id, gone? } }. */
export function setRetired(patch) {
  index.retired = { ...(index.retired || {}), ...normRetired(patch) };
  return saveIndex();
}
/** The raw stored data string of a profile (the active one as stored), or null. */
export function rawProfileData(id) { try { return lsGet(dataKey(id)); } catch { return null; } }
/** The profiles-index entry of a profile (a copy), or null. */
export function profileMeta(id) { const p = index.profiles.find((x) => x.id === id); return p ? JSON.parse(JSON.stringify(p)) : null; }
export const getActiveId = () => index.activeId;

/**
 * The local write of a combine (synchronous): the target's data (and, when given, its name/avatar), the sources removed from
 * the index and from storage, `retired` recorded, the target made active. Returns false (nothing removed) when a write failed.
 */
export function commitCombine({ target, data, meta = null, sources, at, id }) {
  const p = index.profiles.find((x) => x.id === target);
  if (!p) return false;
  const prev = JSON.parse(JSON.stringify(index));
  if (!lsSet(dataKey(target), JSON.stringify(data))) return false;
  if (meta) {
    const next = normProfileMeta({ ...p, ...meta, id: target }, index.profiles.indexOf(p));
    Object.assign(p, { name: next.name, avatar: next.avatar });
  }
  p.updatedAt = Date.now();
  delete p.placeholder; delete p.recovered; delete p.introPending;
  index.profiles = index.profiles.filter((x) => !sources.includes(x.id));
  index.deleted = [...(index.deleted || []), ...sources];
  index.retired = { ...(index.retired || {}), ...Object.fromEntries(sources.map((P) => [P, { into: target, at, id }])) };
  index.activeId = target;
  if (!saveIndex()) { index = prev; return false; }
  for (const P of sources) {
    for (const k of [dataKey(P), preMigKey(P), 'dailyTracker:ui:' + P, 'dailyTracker:bar:' + P]) { try { localStorage.removeItem(k); } catch { /* ignore */ } }
    pruneBackups(P, 0);
  }
  ext = null;
  loadProfileData(target);
  emit({ profileSwitched: true, combined: true });
  return true;
}

/**
 * Undo of a combine: every participant's raw data and index entry back as in the snapshot, the active profile too.
 * `snap` = { profiles: [{ id, raw, meta }], order: [ids], activeId }. Returns whether it was written.
 */
export function restoreCombine(snap, at = Date.now()) {
  for (const x of snap.profiles) if (x.raw !== null && !lsSet(dataKey(x.id), x.raw)) return false;
  const ids = new Set(snap.profiles.map((x) => x.id));
  const back = snap.profiles.map((x) => ({ ...x.meta, updatedAt: Date.now() }));
  // Forget the restored ids in the stored tombstones too, or the merge in saveIndex() would drop them again.
  index.deleted = (index.deleted || []).filter((x) => !ids.has(x));
  const stored = readStoredIndex();
  if (stored) { stored.deleted = stored.deleted.filter((x) => !ids.has(x)); lsSet(PROFILES_KEY, JSON.stringify({ version: 1, ...stored })); }
  const others = index.profiles.filter((p) => !ids.has(p.id));
  const order = snap.order.filter((id) => ids.has(id));
  index.profiles = [...order.map((id) => back.find((m) => m.id === id)).filter(Boolean), ...others];
  const r = { ...(index.retired || {}) };
  for (const x of snap.profiles) if (r[x.id]) r[x.id] = { ...r[x.id], at: Math.max(at, r[x.id].at + 1), gone: true };
  index.retired = r;
  index.activeId = ids.has(snap.activeId) || others.some((p) => p.id === snap.activeId) ? snap.activeId : index.profiles[0].id;
  if (!saveIndex()) return false;
  ext = null;
  loadProfileData(index.activeId);
  emit({ profileSwitched: true, combined: true });
  return true;
}

export function exportPayload() {
  return {
    app: 'daily-tracker', appVersion: APP_VERSION, format: 'profiles', exportedAt: new Date().toISOString(),
    activeId: index.activeId,
    profiles: index.profiles.filter((p) => p.id === index.activeId).map((p) => { // one profile per account: every backup can be imported again
      const meta = { id: p.id, name: p.name, avatar: p.avatar };
      if (p.id === index.activeId && loadFailure) return { ...meta, unreadable: true, raw: loadFailure.raw ?? '' };
      const data = readProfileState(p.id);
      if (data) return { ...meta, data };
      let raw = '';
      try { raw = lsGet(dataKey(p.id)) ?? ''; } catch { /* ignore */ }
      return { ...meta, unreadable: true, raw };
    }),
    ...orphanBackups(),
  };
}
/**
 * Raw backups of unreadable data whose profile is no longer on this device (e.g. deleted on another
 * device while it couldn't be read here). Exported as text in a separate "recovered" section, so they
 * can still be reached; imports ignore it, and nothing prunes them automatically.
 */
function orphanBackups() {
  const ids = new Set(index.profiles.map((p) => p.id));
  const pre = 'dailyTracker:data:';
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      const m = k && k.startsWith(pre) ? /^(.+):backup-(\d+)$/.exec(k.slice(pre.length)) : null;
      if (!m || ids.has(m[1])) continue;
      const raw = localStorage.getItem(k);
      if (typeof raw === 'string') out.push({ profileId: m[1], savedAt: new Date(Number(m[2])).toISOString(), raw });
    }
  } catch { /* ignore */ }
  out.sort((a, b) => (a.profileId === b.profileId ? (a.savedAt < b.savedAt ? 1 : -1) : a.profileId < b.profileId ? -1 : 1));
  return out.length ? { recovered: out } : {};
}

/**
 * Replace every profile with an imported multi-profile backup. Profiles on this device whose
 * data can't be read are kept (with their backups) unless deleteUnreadable is explicitly true.
 */
export function replaceAllProfiles({ activeId, profiles }, { deleteUnreadable = false, keepIds = [] } = {}) {
  const imported = new Set(profiles.map((p) => p.id));
  // keepIds: profiles that stay (e.g. synced account profiles the backup doesn't have).
  const keepExtra = index.profiles.filter((p) => keepIds.includes(p.id) && !imported.has(p.id));
  const keepUnreadable = [...(deleteUnreadable ? [] : unreadableProfiles(profiles.map((p) => p.id))).filter((p) => !keepExtra.includes(p)), ...keepExtra];
  for (const p of profiles) {
    const ok = lsSet(dataKey(p.id), p.unreadable ? p.raw : JSON.stringify(p.data));
    if (!ok) return false;
  }
  const keepSet = new Set([...profiles.map((p) => p.id), ...keepUnreadable.map((p) => p.id)]);
  const removed = index.profiles.map((p) => p.id).filter((id) => !keepSet.has(id));
  removed.forEach((id) => { try { localStorage.removeItem(dataKey(id)); } catch { /* ignore */ } });
  // Backup keys are left alone here; they only ever hold copies of unreadable data.
  index = {
    activeId,
    profiles: [...profiles.map(({ id, name, avatar }) => ({ id, name, avatar, updatedAt: Date.now() })), ...keepUnreadable],
    deleted: [...(index.deleted || []), ...removed],
    migratedLegacy: index.migratedLegacy,
    retired: index.retired || {},
  };
  lsSet(PROFILES_KEY, JSON.stringify({ version: 1, ...index })); // a full replace: don't merge the old list back in
  loadProfileData(activeId);
  emit({ profileSwitched: true });
  return true;
}

// ---------- Changes from other tabs ----------
/**
 * Handle a `storage` event (another tab changed localStorage). Returns what happened, or null.
 * - the profile list changed → refresh it; if our active profile was deleted, switch.
 * - our active profile's data changed → reload it.
 * - an older app version wrote the pre-1.3 key → report it (see pendingLegacy).
 */
export function handleStorageEvent(e) {
  if (e.key === null) return null; // storage cleared elsewhere; ignore
  if (e.key === PROFILES_KEY) {
    const stored = readStoredIndex();
    if (!stored) return null;
    const deleted = new Set(stored.deleted);
    const mine = { ...index, profiles: index.profiles.filter((p) => !deleted.has(p.id)) };
    index = mergeIndex(mine, stored);
    if (!index.profiles.some((p) => p.id === index.activeId)) {
      const gone = index.activeId;
      index.activeId = index.profiles[0]?.id || null;
      if (index.activeId) { loadProfileData(index.activeId); emit({ profileSwitched: true, deletedElsewhere: gone }); }
      return { deletedElsewhere: gone };
    }
    emit({ profileChanged: true });
    return { profileChanged: true };
  }
  if (e.key === dataKey(index.activeId)) {
    if (ext) return null; // read again from storage when the other person's profile is closed
    loadProfileData(index.activeId);
    emit({ external: true });
    return { external: true };
  }
  if (e.key === LEGACY_KEY && e.newValue === null) {
    emit({ legacyResolved: true }); // another tab handled it
    return { legacyResolved: true };
  }
  if (e.key === LEGACY_KEY && e.newValue !== null) {
    emit({ legacyChanged: true });
    return { legacyChanged: true };
  }
  return null;
}

// ---------- Data written by an older (pre-1.3) tab after the upgrade ----------
/** Legacy data that appeared after migration (an old tab kept writing it), or null. */
export function pendingLegacy() {
  let raw = null;
  try { raw = lsGet(LEGACY_KEY); } catch { return null; }
  if (raw === null) return null;
  if (index.migratedLegacy && index.migratedLegacy.hash === hashStr(raw)) {
    try { localStorage.removeItem(LEGACY_KEY); } catch { /* ignore */ } // already moved; leftover copy
    return null;
  }
  return { raw };
}

const strip = (x) => {
  if (x === undefined || x === null) return x;
  // Bookkeeping fields aren't user changes (createdAt is filled in when old data lacks it).
  const { updatedAt, order, createdAt, ...rest } = x; void updatedAt; void order; void createdAt;
  return JSON.stringify(rest);
};
const same = (a, b) => strip(a) === strip(b);

/**
 * Three-way merge of one value: base = as migrated, leg = old tab now, cur = this version now.
 * - old tab didn't change it → keep ours (including a local deletion / un-check)
 * - old tab changed it → take theirs, unless we changed it too after the upgrade (newer wins)
 * - old tab deleted it → delete, unless we changed it locally
 * Returns the value to keep, or undefined to drop it.
 */
function merge3(base, leg, cur, since) {
  if (same(leg, base)) return cur;
  if (leg === undefined) return cur !== undefined && !same(cur, base) ? cur : undefined;
  if (cur !== undefined && !same(cur, base) && (cur.updatedAt || 0) > since) return cur; // both changed: ours is newer
  return leg;
}

function mergeList(baseList, legList, curList, since) {
  const B = new Map((baseList || []).map((x) => [x.id, x]));
  const L = new Map(legList.map((x) => [x.id, x]));
  const C = new Map(curList.map((x) => [x.id, x]));
  const ids = [...new Set([...curList.map((x) => x.id), ...legList.map((x) => x.id), ...B.keys()])];
  const out = [];
  for (const id of ids) {
    const v = merge3(B.get(id), L.get(id), C.get(id), since);
    if (v !== undefined) out.push(v === L.get(id) && v !== C.get(id) ? { ...v, ...(C.get(id)?.order !== undefined ? { order: C.get(id).order } : {}), updatedAt: Date.now() } : v);
  }
  return out;
}

/** Three-way map merge for { key: value } (habit logs per habit, journal per date). */
function mergeMap(base, leg, cur, since, wrap = (v) => v) {
  const out = {};
  for (const k of new Set([...Object.keys(cur), ...Object.keys(leg), ...Object.keys(base)])) {
    const v = merge3(wrap(base[k]), wrap(leg[k]), wrap(cur[k]), since);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/**
 * Merge older-version data into a profile's data. With a baseline (the data as it was moved at
 * the upgrade) this is a true three-way merge: local deletions and un-checks stay, and deletions
 * made in the old tab are applied. Without one (upgraded before 1.3.2) nothing in the baseline is
 * known, so additions and old-tab edits come in and deletions are not applied.
 */
export function mergeLegacyInto(cur, leg, since, base = null) {
  const b = base || { tasks: [], habits: [], categories: [], logs: {}, journal: {} };
  const out = JSON.parse(JSON.stringify(cur));
  out.tasks = mergeList(b.tasks, leg.tasks, out.tasks, since);
  out.habits = mergeList(b.habits, leg.habits, out.habits, since);
  out.categories = mergeList(b.categories, leg.categories, out.categories, since);
  // Habit logs: per habit, per day, same three-way rule (values wrapped so "absent" is undefined).
  const box = (v) => (v === undefined ? undefined : { v });
  const hids = new Set([...Object.keys(out.logs), ...Object.keys(leg.logs), ...Object.keys(b.logs)]);
  for (const hid of hids) {
    const m = mergeMap(b.logs[hid] || {}, leg.logs[hid] || {}, out.logs[hid] || {}, since, box);
    out.logs[hid] = Object.fromEntries(Object.entries(m).map(([d, x]) => [d, x.v]));
    // A day the old tab changed is no longer an automatic (workout-link) check.
    if (out.autoHabit?.[hid]) for (const d of Object.keys(out.autoHabit[hid])) if (out.logs[hid][d] !== (cur.logs[hid] || {})[d]) delete out.autoHabit[hid][d];
  }
  out.journal = mergeMap(b.journal, leg.journal, out.journal, since);
  return normalize(out);
}

/** action: 'merge' (into targetId), 'add' (new profile) or 'discard'. Returns a short result message. */
/** The profile older-version changes belong to: the one the old data was moved into, if it still exists. */
export function legacyTargetProfile() {
  const id = index.migratedLegacy?.profileId;
  return index.profiles.find((p) => p.id === id) || getActiveProfile();
}

export function resolveLegacy(action, targetId = legacyTargetProfile()?.id) {
  const pending = pendingLegacy();
  if (!pending) return 'Nothing to do';
  const done = () => {
    // `at` moves forward: later merges treat edits made after this point as "ours, newer".
    index.migratedLegacy = { ...(index.migratedLegacy || {}), hash: hashStr(pending.raw), length: pending.raw.length, at: Date.now() + 1 };
    saveIndex();
    // What we just handled becomes the new baseline, in case the old tab writes again.
    try { localStorage.setItem(BASELINE_KEY, pending.raw); } catch { /* ignore */ }
    try { localStorage.removeItem(LEGACY_KEY); } catch { /* ignore */ }
  };
  if (action === 'discard') { done(); return 'Discarded'; }
  let leg;
  try { leg = migrate(JSON.parse(pending.raw)); } catch {
    if (action === 'add') { const id = addProfile({ name: 'Older version', raw: pending.raw }); if (id) done(); return id ? 'Added' : 'Storage full'; }
    return 'Unreadable';
  }
  if (action === 'add') {
    leg.settings.onboarded = true;
    const id = addProfile({ name: 'Older version', data: leg });
    if (id) done();
    return id ? 'Added' : 'Storage full';
  }
  const since = index.migratedLegacy?.at || 0;
  const cur = isLive(targetId) ? (loadFailure ? null : state) : readProfileState(targetId);
  if (!cur) return 'Unreadable';
  let base = null;
  try { const raw = lsGet(BASELINE_KEY); base = raw ? migrate(JSON.parse(raw)) : null; } catch { base = null; }
  const merged = mergeLegacyInto(cur, leg, since, base);
  if (isLive(targetId)) { state = merged; if (!save()) return 'Storage full'; emit(); }
  else if (!lsSet(dataKey(targetId), JSON.stringify(merged))) return 'Storage full';
  done();
  return 'Merged';
}
