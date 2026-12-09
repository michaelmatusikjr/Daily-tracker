// Reminders for household tasks assigned to this person (#169): an "Only" or "Everyone" task with a time reminds each assigned person
// at that time, like their own tasks (lead 0, skipped on days the person has done it). "Anyone" tasks have no time reminder (their
// past-due push is js/watch.js). Used by js/push.js `buildRules` (closed-app Web Push) and js/notify.js (local timers).
// The text names the household task; the link opens its details card (#open/hhf/<id>/<date>, js/householdTab.js openHhLink).
import * as F from './family.js';
import { dateAt } from './dates.js';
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
/** The household tasks assigned to this person that remind at their time: [{ id, f (the task fields), me }]. */
function remindable() {
  const m = F.model();
  if (!m) return [];
  const out = [];
  for (const it of m.items.values()) {
    if (it.kind !== 'task' || (it.mode !== 'only' && it.mode !== 'everyone') || !it.who.includes(m.me)) continue;
    const f = it.fields;
    if (f.archived || typeof f.time !== 'string' || !/^\d{2}:\d{2}$/.test(f.time)) continue;
    out.push({ id: it.id, f, me: m.me });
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
  for (const { id, f, me } of remindable()) {
    const recur = RECUR.has(f.recur?.type) ? f.recur.type : 'none';
    const done = F.doneDays(id, me);
    if (recur === 'none' && (done.length || f.date < from)) continue;
    const t = reminderText({ kind: 'task', name: f.title, profile: 'Household', lead: 0, time: f.time, fmt });
    const r = {
      id: safe(`fam:${id}`), kind: 'task', title: t.title.slice(0, 120), body: t.body.slice(0, 240),
      url: link(id), tag: safe(`fam:${id}:{date}`),
      time: f.time, offsetDays: 0,
      recur: recur === 'none' ? { type: 'none' } : { type: recur, start: f.date, ...(recur === 'weekly' ? { days: f.recur.days || [] } : {}), ...(recur === 'interval' ? { interval: Math.max(1, f.recur.interval || 1) } : {}) },
      exceptions: [], skipDates: near(done, from, to),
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
  for (const { id, f, me } of remindable()) {
    const done = new Set(F.doneDays(id, me));
    for (const k of days) {
      if (!occursOn(f, k) || done.has(k)) continue;
      const at = dateAt(k, f.time).getTime();
      if (at < from || at > until) continue;
      const t = reminderText({ kind: 'task', name: f.title, profile: 'Household', lead: 0, time: f.time, fmt });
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
