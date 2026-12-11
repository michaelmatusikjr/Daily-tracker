// Schema version, defaults and the schema migrations.
import { DEFAULT_RECORD_PREFS, IMPLEMENT_IDS } from '../workouts.js';
import { TIME_RE, isObj, str } from './normalize.js';

// Persistent app state in localStorage with a versioned schema + migrations.
// Several profiles: an index key plus one data key per profile.

export const SCHEMA_VERSION = 24;
/** The workout types that can check off the linked habit (#89); all of them = "any workout". */
export const WORKOUT_TYPES = ['strength', 'bodyweight', 'cardio'];

export let lastDropped = 0; // set by normalize(): how many extra linked habits the 1.24.0 → 1.25.0 conversion dropped
export const workoutHabitNotes = {}; // profileId → that count, only for a profile loaded as the active one (shown once as a toast)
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
export const LEGACY_KEY = 'dailyTracker:data'; // single-profile data before 1.3.0
export const PROFILES_KEY = 'dailyTracker:profiles';
// Copy of the pre-1.3 data as it was when it was moved, so a later merge can tell what an
// old tab really changed (three-way merge). Removed 14 days after the upgrade.
export const BASELINE_KEY = 'dailyTracker:legacyBaseline';
export const BASELINE_TTL = 14 * 86400000;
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

/**
 * Settings that were removed from the app (2.2.0: the Today forecast line and its settings). normalize() drops them from stored data,
 * backups and synced records; js/sync.js ignores their records (an older device may still write one) and never uploads them.
 */
export const RETIRED_SETTINGS = new Set(['weather']);
/** Device-only keys of removed features, cleared once at load (2.2.0: the forecast cache and the last known position). */
export const RETIRED_KEYS = ['dailyTracker:weatherCache', 'dailyTracker:weatherPos'];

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
export const migrations = {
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
  // v5 → v6: a profile setting that was removed in 2.2.0 (RETIRED_SETTINGS); nothing to convert.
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
  // the habits), #104/#105 only widen what `workoutRecords` may hold (its other change was to a setting removed in 2.2.0).
  // The bump makes older apps (which would read a list as "no link") pause syncing instead.
  13: (data) => data,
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

export const set_lastDropped = (v) => (lastDropped = v);
