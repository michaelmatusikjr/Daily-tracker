// The morning and afternoon anytime-task lists (docs/sync/day-notices.md): the server builds and sends them, so this
// only tells it the person's two times and time zone, and Settings › Reminders shows the times.
import { h } from './ui.js';
import { getState, update } from './store.js';
import { hasAccount, isSignedIn, onSyncCycle } from './sync.js';
import { authed } from './sync/api.js';

const KEY = 'dailyTracker:dayLists';
const DAY = 86400000;
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } };
const write = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* ignore */ } };
const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };
export const dayTimes = () => { const d = getState().settings.dayLists || {}; return { am: d.am ?? null, pm: d.pm ?? null }; };

let running = null;
/** Sends the times when they, the time zone or the account changed, and once a day (the server's copy is the only one). */
export function sendDayLists({ force = false, now = Date.now() } = {}) {
  if (running || !isSignedIn()) return running;
  const { am, pm } = dayTimes();
  const body = { am, pm, tz: zone() };
  const sig = JSON.stringify(body);
  const last = read();
  if (!force && last?.sig === sig && now - (last.at || 0) < DAY) return null;
  running = authed('PUT', '/api/account/day-notices', body)
    .then(() => write({ sig, at: now }))
    // An older server (no route yet) or offline: asked again on a later sync, at most once a day for the old server.
    .catch((e) => { if (e?.status === 404) write({ sig, at: now, old: true }); })
    .finally(() => { running = null; });
  return running;
}
export function initDayLists() { onSyncCycle(() => { sendDayLists(); }); }

function setTimes(patch) {
  update((s) => { s.settings.dayLists = { ...dayTimes(), ...patch }; });
  sendDayLists({ force: true });
}
/** Settings › Reminders: the two lists (signed-in accounts only: the server sends them). */
export function dayListsGroup({ row, toggle }) {
  if (!hasAccount()) return null;
  const t = dayTimes();
  const timeInput = (id, label, value, key) => h('input.input', {
    type: 'time', id, value, 'aria-label': label,
    onchange: (e) => { if (/^\d{2}:\d{2}$/.test(e.target.value)) setTimes({ [key]: e.target.value }); else e.target.value = value; },
  });
  const one = (key, label, desc, def) => [
    row(label, desc, toggle(!!t[key], label, (on) => setTimes({ [key]: on ? def : null }))),
    t[key] ? row('Time', null, timeInput(`set-day-${key}`, `${label} time`, t[key], key)) : null,
  ];
  return h('section.set-group', { id: 'set-day-lists' }, h('h2.set-title', 'Anytime task lists'), h('div.card.set-card',
    ...one('am', 'Morning list', 'Your anytime tasks for the day, including household tasks that are yours that day.', '06:00'),
    ...one('pm', 'Afternoon list', 'The anytime tasks you still have left. Nothing is sent when everything is done.', '16:00')));
}
