// Normalizers that make stored and imported data safe to use, migrate() and import validation.
import { PLANS } from '../biblePlans.js';
import { PLAN_DAYS, expandLegacyTicks } from '../bibleLogic.js';
import { isValidKey, todayKey } from '../dates.js';
import { recordPrefs } from '../workouts.js';
import { ACCENT_IDS, DEFAULT_CUSTOM_ACCENT, JOURNAL_STORE_MAX, RETIRED_SETTINGS, SCHEMA_VERSION, defaultState, migrations, normSleep, normSwipe, uid } from './schema.js';
import { normWorkoutData } from './workoutData.js';

export const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
/** At most `max` code points (never cutting a surrogate pair). */
const clipPoints = (v, max) => { const a = Array.from(v); return a.length <= max ? v : a.slice(0, max).join(''); };
export const str = (v, max = 500) => (typeof v === 'string' ? v.slice(0, max) : '');
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function normTask(t, i) {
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

export function normHabit(hb, i) {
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
export function normProfileMeta(p, i) {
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
export function dedupeIds(list) {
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
  for (const k of RETIRED_SETTINGS) delete out.settings[k];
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
