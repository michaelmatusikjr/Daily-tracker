// Normalizers that make stored, imported and synced data safe to use; migrate() and import validation.
import { PLANS } from '../biblePlans.js';
import { PLAN_DAYS, expandLegacyTicks } from '../bibleLogic.js';
import { isValidKey, todayKey } from '../dates.js';
import { COUNT_MAX } from '../habitRules.js';
import { LAST, fitNth } from '../repeats.js';
import { recordPrefs } from '../workouts.js';
import { ACCENT_IDS, DEFAULT_CUSTOM_ACCENT, RETIRED_SETTINGS, SCHEMA_VERSION, defaultState, migrations, normSleep, normSwipe, uid } from './schema.js';
import { normWorkoutData } from './workoutData.js';

export const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const clipPoints = (v, max) => { const a = Array.from(v); return a.length <= max ? v : a.slice(0, max).join(''); };
export const str = (v, max = 500) => (typeof v === 'string' ? v.slice(0, max) : '');
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function normTask(t, i) {
  if (!isObj(t) || !str(t.title).trim()) return null;
  const recur = isObj(t.recur) ? t.recur : { type: 'none' };
  const type = ['none', 'daily', 'weekdays', 'weekly', 'monthly', 'nthDay', 'yearly', 'interval', 'perWeek'].includes(recur.type) ? recur.type : 'none';
  return {
    id: str(t.id, 40) || uid(),
    title: str(t.title, 200).trim(),
    notes: str(t.notes, 2000),
    date: isValidKey(t.date) ? t.date : todayKey(),
    time: TIME_RE.test(t.time) ? t.time : null,
    duration: Number.isFinite(t.duration) && t.duration > 0 ? Math.min(t.duration, 1440) : null,
    category: typeof t.category === 'string' ? t.category : null,
    ...(str(t.emoji, 16).trim() ? { emoji: str(t.emoji, 16).trim() } : {}),
    ...(imageIcon(t.icon) ? { icon: imageIcon(t.icon) } : {}),
    ...(/^#[0-9a-f]{6}$/i.test(t.color) ? { color: t.color } : {}),
    reminder: Number.isFinite(t.reminder) && t.reminder >= 0 ? t.reminder : null,
    reminderAt: !TIME_RE.test(t.time) && TIME_RE.test(t.reminderAt) ? t.reminderAt : null,
    recur: {
      type,
      days: Array.isArray(recur.days) ? recur.days.filter((d) => Number.isInteger(d) && d >= 0 && d < 7) : [],
      interval: Number.isInteger(recur.interval) && recur.interval > 0 ? recur.interval : 2,
      ...(type === 'perWeek' ? { times: Number.isInteger(recur.times) && recur.times > 0 && recur.times < 7 ? recur.times : 3 } : {}),
      ...(type === 'nthDay' ? { nth: [1, 2, 3, 4, LAST].includes(recur.nth) ? recur.nth : fitNth(isValidKey(t.date) ? t.date : todayKey()) } : {}),
    },
    done: !!t.done,
    ...(t.fixedDay === true ? { fixedDay: true } : {}),
    ...(t.noRemind === true ? { noRemind: true } : {}),
    ...(/^[A-Za-z0-9_-]{22}$/.test(t.forWho) ? { forWho: t.forWho, ...(t.handedOff === true ? { handedOff: true } : {}) } : {}),
    ...(t.archived === true && isValidKey(t.archivedOn) ? { archived: true, archivedOn: t.archivedOn, ...(/^[A-Za-z0-9_-]{22}$/.test(t.passedTo) ? { passedTo: t.passedTo } : {}) } : {}),
    // Done copy of a repeating occurrence completed early; un-checking or deleting it gives the occurrence back.
    ...(isObj(t.earlyOf) && typeof t.earlyOf.id === 'string' && isValidKey(t.earlyOf.date) ? { earlyOf: { id: t.earlyOf.id.slice(0, 100), date: t.earlyOf.date } } : {}),
    ...(t.done && isValidKey(t.doneOn) && t.doneOn > (isValidKey(t.date) ? t.date : todayKey()) && type === 'none' ? { doneOn: t.doneOn } : {}),
    ...(t.done && isValidKey(t.earlyFrom) && t.earlyFrom > t.date && type === 'none' ? { earlyFrom: t.earlyFrom } : {}),
    // Done copy of an occurrence finished late: { id: the series, date: the occurrence }.
    ...(isObj(t.lateOf) && typeof t.lateOf.id === 'string' && isValidKey(t.lateOf.date) ? { lateOf: { id: t.lateOf.id.slice(0, 100), date: t.lateOf.date } } : {}),
    ...(isValidKey(t.clearedBefore) ? { clearedBefore: t.clearedBefore } : {}),
    ...(isValidKey(t.endsOn) && type !== 'none' ? { endsOn: t.endsOn } : {}),
    ...(/^[A-Za-z0-9_-]{1,40}$/.test(t.series) && type !== 'none' && t.series !== t.id ? { series: t.series } : {}),
    ...(/^[A-Za-z0-9_-]{1,40}$/.test(t.coverOf) ? { coverOf: t.coverOf } : {}),
    ...(type === 'perWeek' && dayKeys(t.alsoDone) ? { alsoDone: dayKeys(t.alsoDone) } : {}),
    ...(type === 'perWeek' && dayKeys(t.lentDays) ? { lentDays: dayKeys(t.lentDays) } : {}),
    doneDates: isObj(t.doneDates) ? t.doneDates : {},
    exceptions: Array.isArray(t.exceptions) ? t.exceptions.filter(isValidKey) : [],
    ...(dateFlags(t.missedDates) ? { missedDates: dateFlags(t.missedDates) } : {}),
    ...(Number.isFinite(t.completedAt) && t.completedAt > 0 ? { completedAt: t.completedAt } : {}),
    ...(dateTimes(t.doneAt) ? { doneAt: dateTimes(t.doneAt) } : {}),
    order: Number.isFinite(t.order) ? t.order : i,
    ...(Number.isFinite(t.todayOrder) ? { todayOrder: t.todayOrder } : {}),
    createdAt: Number.isFinite(t.createdAt) ? t.createdAt : Date.now(),
    ...(Number.isFinite(t.updatedAt) ? { updatedAt: t.updatedAt } : {}),
  };
}

function habitTimes(hb, goal) {
  const n = (goal.type === 'count' || goal.type === 'none') && Number.isInteger(goal.target) ? Math.min(goal.target, 999) : 1;
  if (n < 2 || !Array.isArray(hb.targets)) return null;
  const ts = hb.targets.filter((t) => typeof t === 'string' && TIME_RE.test(t)).sort();
  if (!ts.length) return null;
  while (ts.length < n) ts.push(ts[ts.length - 1]);
  return ts.slice(0, n);
}

export const RUN_RE = /^[A-Za-z0-9_-]{1,40}$/;
const isRun = (v) => typeof v === 'string' && RUN_RE.test(v);
/** null when invalid (the habit stays a plain habit). `run` 'r0' = the run from before runs existed. */
export function normBible(b) {
  if (!isObj(b) || !PLANS.some((p) => p.id === b.plan) || !isValidKey(b.start)) return null;
  return {
    plan: b.plan, start: b.start, mode: b.mode === 'plan' ? 'plan' : 'any', run: isRun(b.run) ? b.run : 'r0',
    ...(isValidKey(b.from) && b.from > b.start ? { from: b.from } : {}),
    ...(isValidKey(b.firstStart) && b.firstStart !== b.start ? { firstStart: b.firstStart } : {}),
  };
}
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
export function normBibleDay(v) {
  if (!Array.isArray(v)) return null;
  const out = v.slice(0, 40).map((d) => (typeof d === 'string' && isValidKey(d) ? d : null));
  return out.some(Boolean) ? out : null;
}
const okPlanDay = (n) => { const day = Number(n); return Number.isInteger(day) && day >= 1 && day <= PLAN_DAYS && String(day) === n; };
/** `{ legacy: [...] }` (per-passage ticks) is expanded with the run's plan; with no plan known it is kept as is. */
function normRunDays(days, planId) {
  const clean = {};
  if (!isObj(days)) return clean;
  for (const [n, v] of Object.entries(days)) {
    if (!okPlanDay(n)) continue; // longest plan: a shorter plan's ticks survive a plan change
    const isLegacy = isObj(v) && Array.isArray(v.legacy);
    if (isLegacy && !planId) { const l = normBibleDay(v.legacy); if (l) clean[n] = { legacy: l }; continue; }
    const arr = isLegacy ? normBibleDay(expandLegacyTicks(planId, Number(n), normBibleDay(v.legacy) || [])) : normBibleDay(v);
    if (arr) clean[n] = arr;
  }
  return clean;
}
/** Nothing is dropped for a habit that exists: runs other than the current one go to `bibleRuns`. */
function normBibleProgress(data, runsIn, habits) {
  const byId = new Map(habits.map((x) => [x.id, x]));
  const bible = {}, runs = {};
  const planOfRun = (hb, run) => (hb.bible?.run === run ? hb.bible.plan : (hb.bibleHistory || []).find((r) => r.run === run)?.plan || null);
  const put = (hid, run, days) => {
    const hb = byId.get(hid);
    const clean = normRunDays(days, planOfRun(hb, run));
    if (!Object.keys(clean).length) return;
    if (hb.bible && hb.bible.run === run) bible[hid] = { ...clean, ...(bible[hid] || {}) };
    else runs[hid] = { ...(runs[hid] || {}), [run]: { ...clean, ...(runs[hid]?.[run] || {}) } };
  };
  if (isObj(data)) for (const [hid, days] of Object.entries(data)) {
    const hb = byId.get(hid);
    if (!hb || !isObj(days)) continue;
    put(hid, hb.bible ? hb.bible.run : 'r0', days);
  }
  if (isObj(runsIn)) for (const [hid, rs] of Object.entries(runsIn)) {
    if (!byId.has(hid) || !isObj(rs)) continue;
    for (const [run, days] of Object.entries(rs).slice(0, 500)) if (RUN_RE.test(run)) put(hid, run, days);
  }
  return { bible, bibleRuns: runs };
}

/** Every ended run with ticks gets a Past plans entry (unknown plan if its entry was lost). Idempotent. */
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

export const NLOG_ID_RE = /^[a-z0-9]{6,8}$/;
export const NLOG_SLOTS = 200;
export const NLOG_CAP = 200;
export function normNlogEntry(v) {
  if (!isObj(v) || !Number.isFinite(v.at) || v.at <= 0 || v.at > Date.now() + 86400000) return null;
  const title = str(v.title, 160), body = str(v.body, 240);
  if (!title && !body) return null;
  const url = typeof v.url === 'string' && /^#(open\/[^\s]{1,400}|today)$/.test(v.url) && !v.url.includes('..') ? v.url : '';
  return { at: Math.floor(v.at), title, body, url, tag: str(v.tag, 128) };
}
export function normNlog(v) {
  const out = {};
  if (!isObj(v)) return out;
  const list = Object.entries(v).filter(([id]) => NLOG_ID_RE.test(id)).map(([id, e]) => [id, normNlogEntry(e)]).filter(([, e]) => e);
  list.sort((a, b) => b[1].at - a[1].at || (a[0] < b[0] ? -1 : 1));
  for (const [id, e] of list.slice(0, NLOG_CAP)) out[id] = e;
  return out;
}

export function normSleepEntry(v) {
  if (!isObj(v)) return null;
  const rating = [1, 2, 3, 4, 5].includes(v.rating) ? v.rating : null;
  const asleep = TIME_RE.test(v.asleep) ? v.asleep : null;
  const woke = TIME_RE.test(v.woke) ? v.woke : null;
  const wakeups = Number.isInteger(v.wakeups) && v.wakeups >= 0 && v.wakeups <= 99 ? v.wakeups : null;
  const skipped = v.skipped === true;
  if (rating === null && asleep === null && woke === null && wakeups === null && !skipped) return null;
  return { rating, asleep, woke, wakeups, ...(skipped ? { skipped: true } : {}), ...(Number.isFinite(v.updatedAt) ? { updatedAt: v.updatedAt } : {}) };
}

/** Days a habit was archived: closed stretches in order, at most one still open. */
const offDays = (l) => (Array.isArray(l) ? l : []).filter((r) => isObj(r) && isValidKey(r.from) && (r.to === undefined || (isValidKey(r.to) && r.to > r.from)))
  .map((r) => ({ from: r.from, ...(r.to ? { to: r.to } : {}) })).sort((a, b) => (a.from < b.from ? -1 : 1)).filter((r, i, all) => r.to || i === all.length - 1).slice(-40);
/** Days away without it: closed stretches in order. */
const pausedDays = (l) => offDays(l).filter((r) => r.to);
function normSchedule(v) {
  const sc = isObj(v) ? v : {};
  const days = Array.isArray(sc.days) ? [...new Set(sc.days.filter((d) => Number.isInteger(d) && d >= 0 && d < 7))] : [];
  let type = ['daily', 'days', 'perWeek'].includes(sc.type) ? sc.type : 'daily';
  if (type === 'days' && !days.length) type = 'daily';
  return { type, days, ...(Number.isInteger(sc.times) && sc.times > 0 && sc.times < 7 ? { times: sc.times } : type === 'perWeek' ? { times: 3 } : {}) };
}
// No-goal habit: schedule, times and warning stay stored (switching back restores them) but are ignored.
const normGoal = (g) => ({ type: ['none', 'count'].includes(g.type) ? g.type : 'check', target: Number.isInteger(g.target) && g.target > 0 ? Math.min(g.target, COUNT_MAX) : 1, unit: str(g.unit, 24) });
/** The goals and days a habit had before (habitRules.js), each up to its `to`. */
const oldRules = (l) => (Array.isArray(l) ? l : []).filter((r) => isObj(r) && isValidKey(r.to) && isObj(r.goal)).sort((a, b) => (a.to < b.to ? -1 : 1))
  .filter((r, i, all) => !i || r.to !== all[i - 1].to).slice(-60).map((r) => ({ to: r.to, goal: normGoal(r.goal), schedule: normSchedule(r.schedule) }));
export function normHabit(hb, i) {
  if (!isObj(hb) || !str(hb.name).trim()) return null;
  const goal = isObj(hb.goal) ? hb.goal : {}, off = offDays(hb.off), was = oldRules(hb.was);
  return {
    id: str(hb.id, 40) || uid(),
    name: str(hb.name, 100).trim(),
    emoji: str(hb.emoji, 16) || '✅',
    ...(dateFlags(hb.missed) ? { missed: dateFlags(hb.missed) } : {}),
    ...(dateTimes(hb.doneAt) ? { doneAt: dateTimes(hb.doneAt) } : {}),
    ...(imageIcon(hb.icon) ? { icon: imageIcon(hb.icon) } : {}),
    color: /^#[0-9a-f]{6}$/i.test(hb.color) ? hb.color : '#6366f1',
    // Keep what was stored even where it doesn't apply now.
    schedule: normSchedule(hb.schedule),
    goal: normGoal(goal),
    reminder: TIME_RE.test(hb.reminder) ? hb.reminder : null,
    ...(() => {
      const ts = habitTimes(hb, goal);
      return ts ? { target: ts[0], targets: ts } : { target: TIME_RE.test(hb.target) ? hb.target : null };
    })(),
    // Absent = the profile default; 0 = explicitly off.
    ...((TIME_RE.test(hb.target) || habitTimes(hb, goal)) && Number.isInteger(hb.warn) && hb.warn >= 0 && hb.warn <= 1439 ? { warn: hb.warn } : {}),
    ...(normBible(hb.bible) ? { bible: normBible(hb.bible) } : {}),
    ...(() => { const l = normBibleHistory(hb.bibleHistory, normBible(hb.bible)?.run); return l.length ? { bibleHistory: l } : {}; })(),
    ...(hb.planOffer === true && !normBible(hb.bible) ? { planOffer: true } : {}),
    archived: !!hb.archived,
    ...(hb.archived && isRun(hb.sharedAs) ? { sharedAs: hb.sharedAs, ...(isValidKey(hb.carriedFrom) ? { carriedFrom: hb.carriedFrom } : {}) } : {}),
    ...(Array.isArray(hb.off) ? { off } : {}),
    ...(Array.isArray(hb.was) ? { was } : {}),
    ...(Array.isArray(hb.paused) ? { paused: pausedDays(hb.paused) } : {}),
    // Absent when none, so a habit without one hashes as before (sync).
    ...(typeof hb.category === 'string' && hb.category ? { category: hb.category.slice(0, 40) } : {}),
    order: Number.isFinite(hb.order) ? hb.order : i,
    ...(Number.isFinite(hb.todayOrder) ? { todayOrder: hb.todayOrder } : {}),
    createdAt: isValidKey(hb.createdAt) ? hb.createdAt : todayKey(),
    ...(Number.isFinite(hb.updatedAt) ? { updatedAt: hb.updatedAt } : {}),
  };
}

function dateTimes(v) {
  if (!isObj(v)) return null;
  const out = {};
  for (const [k, val] of Object.entries(v).slice(0, 20000)) if (isValidKey(k) && Number.isFinite(val) && val > 0) out[k] = val;
  return Object.keys(out).length ? out : null;
}
function dayKeys(v) {
  const out = Array.isArray(v) ? [...new Set(v.filter(isValidKey))].sort().slice(-200) : [];
  return out.length ? out : null;
}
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
const AVATAR_MAX = 150000;

export function normAvatar(a, fallbackColor = PROFILE_COLORS[0]) {
  if (isObj(a) && a.type === 'photo' && typeof a.data === 'string' && a.data.length <= AVATAR_MAX
    && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(a.data)) return { type: 'photo', data: a.data };
  const color = isObj(a) && /^#[0-9a-f]{6}$/i.test(a.color) ? a.color : fallbackColor;
  return { type: 'emoji', emoji: isObj(a) ? str(a.emoji, 16) : '', color };
}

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

/** Later duplicates get a fresh id (and lose id-keyed history). */
export function dedupeIds(list) {
  const seen = new Set();
  for (const item of list) {
    while (seen.has(item.id)) item.id = uid();
    seen.add(item.id);
  }
  return list;
}

export function normalize(data) {
  const def = defaultState();
  const out = { ...def, version: SCHEMA_VERSION };
  out.settings = { ...def.settings, ...(isObj(data.settings) ? data.settings : {}) };
  if (!['system', 'light', 'dark'].includes(out.settings.theme)) out.settings.theme = 'system';
  if (!ACCENT_IDS.includes(out.settings.accent)) out.settings.accent = 'indigo';
  const customOk = typeof out.settings.accentCustom === 'string' && /^#[0-9a-f]{6}$/i.test(out.settings.accentCustom);
  out.settings.accentCustom = customOk ? out.settings.accentCustom.toLowerCase() : DEFAULT_CUSTOM_ACCENT;
  if (out.settings.accent === 'custom' && !customOk) out.settings.accent = 'indigo';
  out.settings.notifications = !!out.settings.notifications;
  out.settings.onboarded = !!out.settings.onboarded;
  // Unused: the household picks the week start (dates.js weekStartDay). A Monday saved by an older version is replaced.
  out.settings.weekStart = 0;
  if (!['12', '24'].includes(out.settings.timeFormat)) out.settings.timeFormat = def.settings.timeFormat;
  const hw = out.settings.habitWarnDefault;
  out.settings.habitWarnDefault = Number.isInteger(hw) && hw >= 0 && hw <= 1439 ? hw : def.settings.habitWarnDefault;
  const td = isObj(out.settings.taskDefaults) ? out.settings.taskDefaults : {};
  out.settings.taskDefaults = {
    on: typeof td.on === 'boolean' ? td.on : def.settings.taskDefaults.on,
    anytimeReminderTime: TIME_RE.test(td.anytimeReminderTime) ? td.anytimeReminderTime : def.settings.taskDefaults.anytimeReminderTime,
  };
  const dl = isObj(out.settings.dayLists) ? out.settings.dayLists : {};
  const dlTime = (v, d) => (v === null || TIME_RE.test(v) ? v : d);
  out.settings.dayLists = { am: dlTime(dl.am, '06:00'), pm: dlTime(dl.pm, '16:00') };
  for (const k of RETIRED_SETTINGS) delete out.settings[k];
  out.settings.swipe = normSwipe(out.settings.swipe);
  out.settings.sleep = normSleep(out.settings.sleep);
  if (isObj(out.settings.hhAnyOrder)) {
    const ord = Object.entries(out.settings.hhAnyOrder).filter(([id, n]) => id.length <= 64 && Number.isFinite(n)).slice(0, 500);
    if (ord.length) out.settings.hhAnyOrder = Object.fromEntries(ord); else delete out.settings.hhAnyOrder;
  } else delete out.settings.hhAnyOrder;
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
      for (const [k, v] of Object.entries(days)) if (isValidKey(k) && Number.isFinite(v) && v > 0) clean[k] = Math.min(v, COUNT_MAX);
      out.logs[hid] = clean;
    }
  }
  normWorkoutData(data, out);
  // The journal was removed: stored entries are dropped here, and sync then deletes them from the account.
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

/** → { kind: 'multi', activeId, profiles } or { kind: 'single', data }. Throws a friendly Error when unusable. */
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
      // Data this app couldn't read stays raw text, so restoring keeps its safety guard.
      profiles.push(unreadable ? { ...meta, raw: p.raw, unreadable: true } : { ...meta, data: migrate(p.data) });
    });
    if (!profiles.length) throw new Error('The backup contains no data.');
    const activeId = profiles.some((p) => p.id === obj.activeId) ? obj.activeId : profiles[0].id;
    return { kind: 'multi', activeId, profiles };
  }
  const data = isObj(obj.data) && obj.app === 'daily-tracker' ? obj.data : obj;
  if (!Array.isArray(data.tasks) || !Array.isArray(data.habits)) {
    throw new Error('The file does not look like a ToozDaily backup (missing tasks/habits).');
  }
  return { kind: 'single', data: migrate(data) };
}
