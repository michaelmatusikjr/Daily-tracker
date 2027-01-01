// In-app reminders: setTimeout while the app is open, shown via the service worker; the push server sends them otherwise.
import { getProfiles, readProfileState } from './store.js';
import { todayKey, addDays, dateAt, fmtTime, timeToMin, minToTime } from './dates.js';
import { tasksOn, isTaskDone, activeHabits, isDueOn, habitPaused, habitVal, habitWarns, reminderText, dailyReminders } from './logic.js';
import { habitText } from './habitIcon.js';
import { recordNotification } from './notifyLog.js';
import { isIOS } from './pwa.js';
import { addNotice } from './noticeBar.js';
import { pushCoversReminders, deepLink, familyProvider } from './push.js';

const FIRED_KEY = 'dailyTracker:fired';
let timers = [];

export const notifySupported = () => 'Notification' in window;
export const permission = () => (notifySupported() ? Notification.permission : 'unsupported');

export async function requestPermission() {
  if (!notifySupported()) return 'unsupported';
  try { return await Notification.requestPermission(); } catch { return Notification.permission; }
}

function loadFired() {
  try { return JSON.parse(localStorage.getItem(FIRED_KEY) || '{}'); } catch { return {}; }
}
function markFired(key) {
  const f = loadFired();
  f[key] = Date.now();
  const cutoff = Date.now() - 3 * 86400000;
  for (const k in f) if (f[k] < cutoff) delete f[k];
  try { localStorage.setItem(FIRED_KEY, JSON.stringify(f)); } catch { /* ignore */ }
}

export async function showNotification(title, body, tag, url = './') {
  const opts = { body, tag, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { url }, ...(isIOS() && /#open\//.test(url) ? { navigate: new URL(url, location.href).href } : {}) }; // see opens() in sw.js
  const log = () => { if (tag !== 'test' && tag !== 'setup-test') { recordNotification({ title, body, url, tag }); addNotice({ title, body, url }); } };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) { await reg.showNotification(title, opts); log(); return true; }
  } catch { /* fall through */ }
  try { new Notification(title, opts); log(); return true; } catch { return false; }
}

/** Keys double as notification tags, so a local and a pushed copy of one occurrence replace each other. */
export function reminderOccurrences(from, until, { profiles = getProfiles() } = {}) {
  const out = [];
  const multi = profiles.length > 1;
  const today = todayKey();
  const days = [];
  for (let k = addDays(today, -1); dateAt(k, '00:00').getTime() <= until; k = addDays(k, 1)) days.push(k);
  for (const profile of profiles) {
    const st = readProfileState(profile.id);
    if (!st || !st.settings.notifications) continue;
    const fmt = st.settings.timeFormat;
    const pname = multi ? profile.name : '';
    const add = (key, at, text, k, stillDue, url = null) => {
      if (at < from || at > until) return;
      out.push({ key: `${profile.id}:${key}`, at, title: text.title, body: text.body, url: url || deepLink(key[0] === 't' ? 'task' : 'habit', profile.id, key.split(':')[1], k), profileId: profile.id, stillDue });
    };
    const daily = dailyReminders(st, pname);
    for (const k of days) {
      for (const d of daily) {
        if (d.done(st, k)) continue;
        add(`dr:${d.id}:${k}`, dateAt(k, d.time).getTime(), { title: d.title, body: d.body }, k, (s2) => !d.done(s2, k), deepLink('journal', profile.id, d.id, k));
      }
      for (const t of tasksOn(st, k)) {
        const timedRem = !!t.time && t.reminder !== null;
        if ((!timedRem && !(!t.time && t.reminderAt)) || isTaskDone(t, k) || t.missedDates?.[k]) continue;
        // Wall-clock time, same as the push server.
        const mins = timedRem ? timeToMin(t.time) - t.reminder : timeToMin(t.reminderAt);
        const at = dateAt(addDays(k, Math.floor(mins / 1440)), minToTime(((mins % 1440) + 1440) % 1440)).getTime();
        add(`t:${t.id}:${k}`, at, reminderText({ kind: timedRem ? 'task' : 'anytime', name: t.title, profile: pname, lead: t.reminder || 0, time: t.time, fmt }), k,
          (s2) => { const x = s2.tasks.find((y) => y.id === t.id); return x && !isTaskDone(x, k) && !x.missedDates?.[k]; });
      }
      for (const hb of activeHabits(st)) {
        if (!isDueOn(st, hb, k) || hb.missed?.[k] || habitPaused(hb, k)) continue;
        for (const w of habitWarns(st, hb)) {
          if (habitVal(st, hb, k) >= w.need) continue;
          const stillDue = (s2) => { const x = s2.habits.find((y) => y.id === hb.id); return x && !x.archived && !habitPaused(x, k) && habitVal(s2, x, k) < w.need && !x.missed?.[k]; };
          add(`hw:${hb.id}:${k}${w.idx ? ':' + w.idx : ''}`, dateAt(k, minToTime(w.at)).getTime(), reminderText({ kind: 'habit', name: hb.name, profile: pname, left: w.left, time: w.time, fmt }), k, stillDue);
        }
      }
    }
  }
  try { out.push(...familyProvider.occurrences(days, from, until)); } catch { /* household reminders never block the rest */ }
  return out.sort((a, b) => a.at - b.at);
}

export function reschedule() {
  timers.forEach(clearTimeout);
  timers = [];
  if (permission() !== 'granted') return;
  // While the push server has an up-to-date schedule, it sends these: no duplicate local timers.
  if (pushCoversReminders()) return;
  const now = Date.now();
  const fired = loadFired();
  for (const r of reminderOccurrences(now - 60000, now + 36 * 3600000)) {
    const fk = `${r.key}@${r.at}`;
    if (fired[fk]) continue;
    // Re-read when the timer fires, so completed items don't notify.
    timers.push(setTimeout(() => {
      const s2 = readProfileState(r.profileId);
      if (!s2 || !s2.settings.notifications || !r.stillDue(s2) || loadFired()[fk]) return;
      markFired(fk);
      showNotification(r.title, r.body, r.key, r.url);
    }, Math.max(0, r.at - now)));
  }
}
