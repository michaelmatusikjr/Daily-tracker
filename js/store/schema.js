// Schema, defaults and migrations. A bump makes older apps pause syncing rather than drop fields they don't know.
import { DEFAULT_RECORD_PREFS, IMPLEMENT_IDS } from '../workouts.js';
import { TIME_RE, isObj, str } from './normalize.js';


// ---------- schema ----------
export const SCHEMA_VERSION = 31;
export const WORKOUT_TYPES = ['strength', 'bodyweight', 'cardio'];

export let lastDropped = 0;
export const workoutHabitNotes = {};
export function takeWorkoutHabitNote(id) { const n = workoutHabitNotes[id] || 0; delete workoutHabitNotes[id]; return n; }
export function normWorkoutHabit(wh) {
  wh = isObj(wh) ? wh : {};
  const idOk = (x) => typeof x === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(x);
  const fromList = idOk(wh.habitId) ? [] : Array.isArray(wh.habitIds) ? [...new Set(wh.habitIds.filter(idOk))] : [];
  const candidates = idOk(wh.habitId) ? [wh.habitId] : fromList;
  const picked = Array.isArray(wh.types) ? WORKOUT_TYPES.filter((t) => wh.types.includes(t)) : [];
  const types = picked.length ? picked : WORKOUT_TYPES.includes(wh.filter) ? [wh.filter] : [...WORKOUT_TYPES];
  return { habitId: candidates[0] || null, types, candidates, fromList: fromList.length > 0 };
}
export const MAX_WORKOUT_LINES = 20;
/** → { lines, candidates, fromList }; a single older link becomes line 1. */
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
export const LEGACY_KEY = 'dailyTracker:data';
export const PROFILES_KEY = 'dailyTracker:profiles';
// Pre-1.3 data as moved, so a later merge can tell what an old tab changed. Removed after 14 days.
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
    accentCustom: DEFAULT_CUSTOM_ACCENT,
    weekStart: 0,
    timeFormat: prefers12h() ? '12' : '24',
    notifications: false,
    onboarded: false,
    weightUnit: 'lb',
    barLight: false,
    distanceUnit: 'mi',
    // The key keeps its old name so sync records line up.
    workoutHabit: [],
    workoutRecords: DEFAULT_RECORD_PREFS(),
    exerciseOrder: [],
    sleep: defaultSleep(),
    habitWarnDefault: 30,
    // New tasks only.
    taskDefaults: { on: true, anytimeReminderTime: '06:00' },
    // The daily task lists the server sends (js/dayLists.js); null turns one off.
    dayLists: { am: '06:00', pm: '16:00' },
    swipe: defaultSwipe(),
  };
}

export function defaultSleep() {
  return { on: false, askTime: '06:00', sleepReminder: { on: false, time: '07:30' } };
}
export function normSleep(v) {
  const def = defaultSleep();
  if (!isObj(v)) return def;
  const rem = (r, d) => ({ on: isObj(r) && typeof r.on === 'boolean' ? r.on : d.on, time: isObj(r) && TIME_RE.test(r.time) ? r.time : d.time });
  return { on: typeof v.on === 'boolean' ? v.on : false, askTime: TIME_RE.test(v.askTime) ? v.askTime : def.askTime, sleepReminder: rem(v.sleepReminder, def.sleepReminder) };
}

export const SWIPE_ACTIONS = ['details', 'missed', 'complete', 'edit', 'delete', 'off'];
export function defaultSwipe() {
  return { right: { inner: 'edit', outer: 'missed' }, left: { inner: 'details', outer: 'complete' } };
}
const OLD_SWIPE = { right: { inner: 'complete', outer: 'details' }, left: { inner: 'edit', outer: 'missed' } };
export function normSwipe(v) {
  const def = defaultSwipe();
  if (!isObj(v)) return def;
  for (const side of ['right', 'left']) for (const pos of ['inner', 'outer']) {
    const a = isObj(v[side]) ? v[side][pos] : null;
    if (SWIPE_ACTIONS.includes(a)) def[side][pos] = a;
  }
  return def;
}

/** Removed settings: dropped from stored data, backups and synced records; never uploaded. */
export const RETIRED_SETTINGS = new Set(['weather']);
export const RETIRED_KEYS = ['dailyTracker:weatherCache', 'dailyTracker:weatherPos'];

export function defaultState() {
  return {
    version: SCHEMA_VERSION,
    settings: defaultSettings(),
    categories: defaultCategories(),
    tasks: [],
    habits: [],
    logs: {},
    sleep: {},
    bible: {},
    bibleRuns: {},
    exercises: [],
    workouts: [],
    autoHabit: {},
    nlog: {},
  };
}

export const migrations = {
  1: (data) => data,
  2: (data) => { const out = { ...data }; delete out.alarms; delete out.codes; return out; },
  3: (data) => ({ ...data, exercises: Array.isArray(data.exercises) ? data.exercises : [], workouts: Array.isArray(data.workouts) ? data.workouts : [] }),
  4: (data) => ({
    ...data,
    habits: (Array.isArray(data.habits) ? data.habits : []).map((hb) => {
      if (!isObj(hb)) return hb;
      const { timeOfDay, ...rest } = hb;
      const target = TIME_RE.test(rest.target) ? rest.target : (TOD_TARGET[timeOfDay] || null);
      return { ...rest, target };
    }),
  }),
  5: (data) => data,
  6: (data) => data,
  7: (data) => data,
  8: (data) => data,
  // Swipe settings never changed from the old defaults get the new ones.
  9: (data) => {
    const sw = data.settings?.swipe;
    const same = isObj(sw) && ['right', 'left'].every((side) => isObj(sw[side]) && ['inner', 'outer'].every((pos) => sw[side][pos] === OLD_SWIPE[side][pos]));
    return same ? { ...data, settings: { ...data.settings, swipe: defaultSwipe() } } : data;
  },
  10: (data) => data,
  // Wrapped, not expanded: normalize() expands it, so backups and old sync records share one path.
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
  12: (data) => data,
  13: (data) => data,
  14: (data) => data,
  15: (data) => (Array.isArray(data.tasks) ? { ...data, tasks: data.tasks.map((t) => { if (!isObj(t) || !('priority' in t)) return t; const { priority, ...rest } = t; return rest; }) } : data),
  // Workouts reference ids, so history stays; normalize() applies the same rules to old data.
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
  17: (data) => data,
  18: (data) => data,
  19: (data) => data,
  20: (data) => data,
  21: (data) => data,
  22: (data) => data,
  23: (data) => data,
  24: (data) => data,
  25: (data) => data,
  26: (data) => data,
  27: (data) => data,
  28: (data) => data,
  29: (data) => data,
  30: (data) => data,
};
const TOD_TARGET = { morning: '12:00', afternoon: '17:00', evening: '21:00' };

export const set_lastDropped = (v) => (lastDropped = v);
