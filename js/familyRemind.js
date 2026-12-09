// Reminders for household tasks assigned to this person (#169, #171 item 8): the task's own reminder field (a lead before its time, or a
// time of day for an Anytime task) reminds each assigned person: Only and Everyone (skipped on days the person has done it), Anyone
// (skipped on days anyone has done it) and Take turns (only on the person's turn days; #171 item 9). The OTHER assignees' closed-app
// reminders are scheduled on the server by an owner's device (js/hhRemind.js) with the same notification tag. The past-due push is js/watch.js.
// Used by js/push.js `buildRules` (closed-app Web Push) and js/notify.js (local timers).
// The text names the household task; the link opens its details card (#open/hhf/<id>/<date>, js/householdTab.js openHhLink).
import * as F from './family.js';
import { dateAt, addDays, timeToMin, minToTime } from './dates.js';
import { reminderText, occursOn } from './logic.js';
import { getProfiles, readProfileState } from './store.js';
import * as HH from './household.js';
import * as S from './sync.js';
import { familyProvider, scheduleSync as schedulePush } from './push.js';
import { reschedule } from './notify.js';

const RECUR = new Set(['daily', 'weekdays', 'weekly', 'monthly', 'interval']);
const near = (keys, from, to) => [...new Set(keys)].filter((k) => k >= from && k <= to).sort().slice(-400);
const link = (id) => `./#open/hhf/${encodeURIComponent(id)}/{date}`;
const safe = (x) => String(x).replace(/[^\w:.-]/g, '_').slice(0, 128);

/** Do this device's profiles want reminders at all? → { on, fmt, pid } (pid: a profile with notifications on, for the local timers). */
function wanted() {
  for (const p of getProfiles()) {
    const st = readProfileState(p.id);
    if (st?.settings?.notifications) return { on: true, fmt: st.settings.timeFormat, pid: p.id };
  }
  return { on: false, fmt: '12', pid: null };
}
/** Days ahead a Take turns rule is calculated for (the device sends a new one each day it is open). */
export const ROT_HORIZON = 35;
/**
 * When a household task reminds: { mins (minutes from midnight of its day; may be negative: the day before), timed, lead } or null
 * (no reminder set, or archived). Timed: `reminder` minutes before its time; Anytime: at `reminderAt`.
 */
export function reminderMinutes(f, mode = null) {
  if (!f || f.archived) return null;
  const hasTime = typeof f.time === 'string' && /^\d{2}:\d{2}$/.test(f.time);
  if (hasTime && Number.isFinite(f.reminder) && f.reminder >= 0) return { mins: timeToMin(f.time) - f.reminder, timed: true, lead: f.reminder };
  // Tasks made before 2.0 have no reminder field: a timed Only / Everyone task reminded at its time (1.48). The form's explicit "None" sets `noRemind`.
  if (hasTime && !f.noRemind && (mode === 'only' || mode === 'everyone')) return { mins: timeToMin(f.time), timed: true, lead: 0 };
  if (!hasTime && typeof f.reminderAt === 'string' && /^\d{2}:\d{2}$/.test(f.reminderAt)) return { mins: timeToMin(f.reminderAt), timed: false, lead: 0 };
  return null;
}
/** Days in [from, to] that are NOT `aid`'s turn on a Take turns item (empty for other modes). */
export function notTurnDays(m, it, aid, from, to) {
  const out = [];
  if (it.mode !== 'rotate') return out;
  for (let d = from; d <= to; d = addDays(d, 1)) if (F.turnOf(m, it, d) !== aid) out.push(d);
  return out;
}
/** The household tasks assigned to this person that have a reminder: [{ id, f (the task fields), me, it, rem }]. */
function remindable() {
  const m = F.model();
  if (!m) return [];
  const out = [];
  for (const it of m.items.values()) {
    if (it.kind !== 'task' || !it.who.includes(m.me)) continue;
    const rem = reminderMinutes(it.fields, it.mode);
    if (!rem) continue;
    out.push({ id: it.id, f: it.fields, me: m.me, it, rem });
  }
  return out;
}

/** Push-server rules for the assigned household tasks (the shape of js/push.js `buildRules`; plain text, sealed by the caller). */
const CACHE_KEY = 'dailyTracker:famRules';
const readCache = () => { try { const v = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); return Array.isArray(v) ? v : []; } catch { return []; } };
const writeCache = (v) => { try { if (v && v.length) localStorage.setItem(CACHE_KEY, JSON.stringify(v)); else localStorage.removeItem(CACHE_KEY); } catch { /* ignore */ } };
/** Is this account in a household (so the model is merely not loaded yet, rather than absent)? */
const householdExpected = () => { try { return !!S.hhInternals.readState().hh?.id; } catch { return false; } };

export function familyReminderRules(today, from, to) {
  if (!F.model()) {
    // The household isn't loaded yet (app just opened): reuse the last rules so an upload doesn't drop them (F6).
    if (!householdExpected()) { writeCache(null); return []; }
    return readCache().filter((r) => r.recur?.type !== 'none' || !r.date || r.date >= from);
  }
  const rules = familyRules(today, from, to);
  writeCache(rules);
  return rules;
}
function familyRules(today, from, to) {
  const { on, fmt } = wanted();
  if (!on) return [];
  const rules = [];
  const m = F.model();
  for (const { id, f, me, it, rem } of remindable()) {
    const recur = RECUR.has(f.recur?.type) ? f.recur.type : 'none';
    const done = F.doneDays(id, me);
    if (recur === 'none' && (done.length || f.date < from)) continue;
    const t = reminderText({ kind: rem.timed ? 'task' : 'anytime', name: f.title, profile: 'Household', lead: rem.lead, time: f.time, fmt });
    const rot = it.mode === 'rotate';
    const until = addDays(today, ROT_HORIZON);
    const r = {
      id: safe(`fam:${id}`), kind: 'task', title: t.title.slice(0, 120), body: t.body.slice(0, 240),
      url: link(id), tag: safe(`fam:${id}:{date}`),
      time: minToTime(((rem.mins % 1440) + 1440) % 1440), offsetDays: Math.floor(rem.mins / 1440),
      recur: recur === 'none' ? { type: 'none' } : { type: recur, start: f.date, ...(recur === 'weekly' ? { days: f.recur.days || [] } : {}), ...(recur === 'interval' ? { interval: Math.max(1, f.recur.interval || 1) } : {}) },
      exceptions: near(f.exceptions || [], from, '9999-12-31'), skipDates: near([...done, ...(rot ? notTurnDays(m, it, me, from, until) : [])], from, rot ? until : to),
      ...(rot ? { until } : {}),
    };
    if (recur === 'none') r.date = f.date;
    rules.push(r);
  }
  return rules;
}

/** The same occurrences for the in-app timers (js/notify.js): days = date keys, from / until in ms. Each has the shape of reminderOccurrences'. */
export function familyReminderOccurrences(days, from, until) {
  const { on, fmt, pid } = wanted();
  if (!on || !pid) return [];
  const out = [];
  const m = F.model();
  for (const { id, f, me, it, rem } of remindable()) {
    const done = new Set(F.doneDays(id, me));
    for (const k of days) {
      if (!occursOn(f, k) || done.has(k)) continue;
      if (it.mode === 'rotate' && F.turnOf(m, it, k) !== me) continue; // Take turns: only on this person's turn
      const at = dateAt(addDays(k, Math.floor(rem.mins / 1440)), minToTime(((rem.mins % 1440) + 1440) % 1440)).getTime();
      if (at < from || at > until) continue;
      const t = reminderText({ kind: rem.timed ? 'task' : 'anytime', name: f.title, profile: 'Household', lead: rem.lead, time: f.time, fmt });
      out.push({ key: `fam:${id}:${k}`, at, title: t.title, body: t.body, url: link(id).replace('{date}', k), profileId: pid, stillDue: () => !F.doneDays(id, me).includes(k) });
    }
  }
  return out;
}

familyProvider.rules = familyReminderRules;
familyProvider.occurrences = familyReminderOccurrences;
// The household changed (an item assigned or changed, a check-off): send the schedule again and re-arm the local timers.
let t = null;
HH.onFamilyChange(() => { clearTimeout(t); t = setTimeout(() => { schedulePush(); reschedule(); }, 1500); });
