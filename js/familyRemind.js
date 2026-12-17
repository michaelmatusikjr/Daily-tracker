// Reminders for household tasks assigned to this person (docs/sync/households-2x.md): Only / Everyone skip days the
// person has done it, Anyone days anyone has, Take turns remind on turn days only. Other assignees: js/hhRemind.js.
import * as F from './family.js';
import { dateAt, addDays, timeToMin, minToTime } from './dates.js';
import { reminderText, occursOn, isPerWeek, taskWeek, weekHiddenDays, catchUpDay, catchUpText, CATCH_UP_TIME } from './logic.js';
import { getProfiles, readProfileState } from './store.js';
import * as HH from './household.js';
import * as S from './sync.js';
import { familyProvider, scheduleSync as schedulePush } from './push.js';
import { reschedule } from './notify.js';

const RECUR = new Set(['daily', 'weekdays', 'weekly', 'monthly', 'interval']);
const near = (keys, from, to) => [...new Set(keys)].filter((k) => k >= from && k <= to).sort().slice(-400);
const link = (id) => `./#open/hhf/${encodeURIComponent(id)}/{date}`;
const safe = (x) => String(x).replace(/[^\w:.-]/g, '_').slice(0, 128);

function wanted() {
  for (const p of getProfiles()) {
    const st = readProfileState(p.id);
    if (st?.settings?.notifications) return { on: true, fmt: st.settings.timeFormat, pid: p.id };
  }
  return { on: false, fmt: '12', pid: null };
}
export const ROT_HORIZON = 35;
/** { mins (from midnight of its day; negative: the day before), timed, lead } or null. */
export function reminderMinutes(f, mode = null) {
  if (!f || f.archived) return null;
  const hasTime = typeof f.time === 'string' && /^\d{2}:\d{2}$/.test(f.time);
  if (hasTime && Number.isFinite(f.reminder) && f.reminder >= 0) return { mins: timeToMin(f.time) - f.reminder, timed: true, lead: f.reminder };
  // Tasks made before 2.0 have no reminder field: a timed Only / Everyone task reminds at its time; "None" sets `noRemind`.
  if (hasTime && !f.noRemind && (mode === 'only' || mode === 'everyone')) return { mins: timeToMin(f.time), timed: true, lead: 0 };
  if (!hasTime && typeof f.reminderAt === 'string' && /^\d{2}:\d{2}$/.test(f.reminderAt)) return { mins: timeToMin(f.reminderAt), timed: false, lead: 0 };
  return null;
}
/** A reminder of this person's fires at the item's own time, so a past-due notice at that minute would only repeat it. */
export function remindsAtDue(it) {
  const r = reminderMinutes(it.fields, it.mode);
  return !!r && r.timed && r.lead === 0 && wanted().on;
}
export function notTurnDays(m, it, aid, from, to) {
  const out = [];
  if (it.mode !== 'rotate') return out;
  for (let d = from; d <= to; d = addDays(d, 1)) if (F.turnOf(m, it, d) !== aid) out.push(d);
  return out;
}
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

const CACHE_KEY = 'dailyTracker:famRules';
const readCache = () => { try { const v = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); return Array.isArray(v) ? v : []; } catch { return []; } };
const writeCache = (v) => { try { if (v && v.length) localStorage.setItem(CACHE_KEY, JSON.stringify(v)); else localStorage.removeItem(CACHE_KEY); } catch { /* ignore */ } };
const householdExpected = () => { try { return !!S.hhInternals.readState().hh?.id; } catch { return false; } };

export function familyReminderRules(today, from, to) {
  if (!F.model()) {
    // Household not loaded yet: reuse the last rules so an upload doesn't drop them.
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
    const recur = isPerWeek(f) ? 'daily' : RECUR.has(f.recur?.type) ? f.recur.type : 'none';
    const done = F.doneDays(id, me);
    const isDone = (d) => done.includes(d);
    if (recur === 'none' && (done.length || f.date < from)) continue;
    const t = reminderText({ kind: rem.timed ? 'task' : 'anytime', name: f.title, profile: 'Household', lead: rem.lead, time: f.time, fmt });
    const rot = it.mode === 'rotate';
    const until = addDays(today, ROT_HORIZON);
    const r = {
      id: safe(`fam:${id}`), kind: 'task', title: t.title.slice(0, 120), body: t.body.slice(0, 240),
      url: link(id), tag: safe(`fam:${id}:{date}`),
      time: minToTime(((rem.mins % 1440) + 1440) % 1440), offsetDays: Math.floor(rem.mins / 1440),
      recur: recur === 'none' ? { type: 'none' } : { type: recur, start: f.date, ...(recur === 'weekly' ? { days: f.recur.days || [] } : {}), ...(recur === 'interval' ? { interval: Math.max(1, f.recur.interval || 1) } : {}) },
      exceptions: near(f.exceptions || [], from, '9999-12-31'), skipDates: near([...done, ...weekHiddenDays(f, from, to, isDone), ...(rot ? notTurnDays(m, it, me, from, until) : [])], from, rot ? until : to),
      ...(rot || f.endsOn ? { until: rot && !(f.endsOn && f.endsOn < until) ? until : f.endsOn } : {}),
    };
    if (recur === 'none') r.date = f.date;
    rules.push(r);
  }
  // Times-a-week tasks: a heads-up the morning the days left only just cover what's still needed.
  for (const it of m.items.values()) {
    if (it.kind !== 'task' || it.mode === 'rotate' || !it.who.includes(m.me)) continue;
    const done = F.doneDays(it.id, m.me);
    const cu = catchUpDay(it.fields, today, (d) => done.includes(d));
    if (cu) rules.push({ id: safe(`famcu:${it.id}`), kind: 'task', ...catchUpText(it.fields.title, cu.w), url: link(it.id), tag: safe(`famcu:${it.id}:{date}`), time: CATCH_UP_TIME, offsetDays: 0, recur: { type: 'none' }, date: cu.date, exceptions: [], skipDates: [] });
  }
  return rules;
}

export function familyReminderOccurrences(days, from, until) {
  const { on, fmt, pid } = wanted();
  if (!on || !pid) return [];
  const out = [];
  const m = F.model();
  for (const { id, f, me, it, rem } of remindable()) {
    const done = new Set(F.doneDays(id, me));
    for (const k of days) {
      if (!occursOn(f, k) || done.has(k) || taskWeek(f, k, (d) => done.has(d))?.hidden) continue;
      if (it.mode === 'rotate' && F.turnOf(m, it, k) !== me) continue;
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
let t = null;
HH.onFamilyChange(() => { clearTimeout(t); t = setTimeout(() => { schedulePush(); reschedule(); }, 1500); });
