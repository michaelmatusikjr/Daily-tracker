// "N reminders set" → a sheet of the reminders this device schedules for the next 7 days (#171.7): time and item, grouped by day.
// Same source as the local timers and the closed-app schedule (js/notify.js reminderOccurrences), so household items assigned to
// this person (js/familyRemind.js) are in it. Other people's reminders aren't (their devices own them). All text goes through h().
import { h, openSheet } from './ui.js';
import { getState, readProfileState } from './store.js';
import { reminderOccurrences } from './notify.js';
import { toKey, todayKey, addDays, fmtDateShort, fmtTime } from './dates.js';

export const UPCOMING_DAYS = 7;
const clock = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

/** The upcoming reminders (next 7 days) still due: [{ key, at, name, household }] in time order. */
export function upcomingReminders(now = Date.now()) {
  let list = [];
  try { list = reminderOccurrences(now, now + UPCOMING_DAYS * 86400000); } catch { return []; }
  const out = [];
  for (const r of list) {
    let due = true;
    try { due = r.stillDue ? r.stillDue(readProfileState(r.profileId) || getState()) !== false : true; } catch { due = true; }
    if (!due) continue;
    const cut = typeof r.body === 'string' ? r.body.lastIndexOf(' – ') : -1;
    out.push({ key: r.key, at: r.at, name: cut > 0 ? r.body.slice(0, cut) : (r.title || r.body || 'Reminder'), household: String(r.key).startsWith('fam:') });
  }
  return out;
}

/** Open the sheet. */
export function openUpcomingReminders() {
  const fmt = getState().settings.timeFormat;
  const list = upcomingReminders();
  const today = todayKey();
  const label = (k) => (k === today ? 'Today' : k === addDays(today, 1) ? 'Tomorrow' : fmtDateShort(k));
  const groups = new Map();
  for (const r of list) { const k = toKey(new Date(r.at)); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  const body = list.length
    ? [...groups].map(([k, rows]) => h('section.up-day', { dataset: { day: k } }, h('h3.menu-heading', label(k)),
      h('ul.up-list', rows.map((r) => h('li.up-row', { dataset: { key: r.key } }, h('span.up-time', fmtTime(clock(r.at), fmt)), h('span.up-name', r.name), r.household ? h('span.muted.small', 'Household') : null)))))
    : [h('p.muted', { id: 'up-empty' }, 'No reminders in the next 7 days.')];
  return openSheet({ title: 'Upcoming reminders', content: h('div.upcoming', h('p.muted.small', `On this device, the next ${UPCOMING_DAYS} days.`), ...body) });
}
