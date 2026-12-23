// Daily task lists (docs/sync/day-notices.md): the server sends them, we send it the times, and a tap opens the day card.
import { h, openSheet } from './ui.js';
import { icon } from './icons.js';
import { getState, update, subscribe } from './store.js';
import { fromKey, fmtTime, fmtDateShort, todayKey } from './dates.js';
import { dayRows } from './logic.js';
import { toggleTask } from './actions.js';
import { dayEntries, canTick, canUntick, tap } from './family.js';
import { onFamilyChange } from './household/family.js';
import { carriedEntries } from './householdTab.js';
import { hasAccount, isSignedIn, onSyncCycle } from './sync.js';
import { authed } from './sync/api.js';

const KEY = 'dailyTracker:dayLists';
const DAY = 86400000;
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } };
const write = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* ignore */ } };
const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };
export const dayTimes = () => { const d = getState().settings.dayLists || {}; return { am: d.am ?? null, pm: d.pm ?? null }; };

let running = null;
/** The server's copy is the only one, so resend on any change and once a day. */
export function sendDayLists({ force = false, now = Date.now() } = {}) {
  if (running || !isSignedIn()) return running;
  const { am, pm } = dayTimes();
  const body = { am, pm, tz: zone() };
  const sig = JSON.stringify(body);
  const last = read();
  if (!force && last?.sig === sig && now - (last.at || 0) < DAY) return null;
  running = authed('PUT', '/api/account/day-notices', body)
    .then(() => write({ sig, at: now }))
    // Old server or offline: retried on a later sync, at most daily.
    .catch((e) => { if (e?.status === 404) write({ sig, at: now, old: true }); })
    .finally(() => { running = null; });
  return running;
}
export function initDayLists() { onSyncCycle(() => { sendDayLists(); }); }

export function setDayTimes(patch) {
  update((s) => { s.settings.dayLists = { ...dayTimes(), ...patch }; });
  sendDayLists({ force: true });
}
export function dayListsGroup({ row, toggle, notifOn = true }) {
  if (!hasAccount()) return null;
  const t = dayTimes();
  const timeInput = (id, label, value, key) => h('input.input', {
    type: 'time', id, value, 'aria-label': label,
    onchange: (e) => { if (/^\d{2}:\d{2}$/.test(e.target.value)) setDayTimes({ [key]: e.target.value }); else e.target.value = value; },
  });
  const one = (key, label, desc, def) => [
    row(label, desc, toggle(!!t[key], label, (on) => setDayTimes({ [key]: on ? def : null }))),
    t[key] ? row('Time', null, timeInput(`set-day-${key}`, `${label} time`, t[key], key)) : null,
  ];
  const off = !notifOn && (t.am || t.pm) ? h('div.reminder-banner.warn', { role: 'status', id: 'day-lists-off' },
    h('span', h('b', 'Notices are off on this phone. '), 'These lists won’t arrive here until reminders are turned on at the top of this page.')) : null;
  return h('section.set-group', { id: 'set-day-lists' }, h('h2.set-title', 'Daily task lists'), off, h('div.card.set-card',
    ...one('am', 'Morning list', 'All your tasks for the day, timed and anytime, including household tasks that are yours that day.', '06:00'),
    ...one('pm', 'Afternoon list', 'The tasks you still have left today. Nothing is sent when everything is done.', '16:00')));
}

// ---------- the day card ----------
function check(r, k) {
  if (r.kind === 'task') return toggleTask(r.id, r.due || k); // a carried task counts for the day it was due
  if (canTick(r.e) && (!r.e.done || canUntick(r.e))) return tap(r.e);
  return null;
}

function rowEl(r, k, fmt, timedRow) {
  const label = r.done ? `Mark “${r.title}” as not done` : `Complete “${r.title}”`;
  const can = r.kind === 'task' || (canTick(r.e) && (!r.done || canUntick(r.e)));
  return h(`li.dc-row${r.done ? '.done' : ''}`, { dataset: { id: r.id } },
    r.due ? h('span.dc-time', fmtDateShort(r.due)) : timedRow ? h('span.dc-time', fmtTime(r.time, fmt)) : null,
    h('span.dc-title', r.title, r.tag ? h('span.dc-tag', ` · ${r.tag}`) : null),
    h(`button.dc-check${r.done ? '.on' : ''}`, { type: 'button', 'aria-pressed': String(r.done), 'aria-label': label, disabled: !can, onclick: () => check(r, k) },
      icon('check', { size: 14 })));
}

function body(k) {
  const st = getState();
  const fmt = st.settings.timeFormat;
  const today = todayKey();
  const d = dayRows(k, st, dayEntries(k).mine, today, k === today ? carriedEntries(null, today).mine : []);
  if (!d.total) return h('div.dc-body', h('p.dc-sub', 'No tasks for this day.'));
  const done = d.total - d.left;
  const section = (name, rows, timedRow) => rows.length ? [h('h3.dc-head', name), h('ul.dc-list', rows.map((r) => rowEl(r, k, fmt, timedRow)))] : [];
  return h('div.dc-body',
    h('p.dc-sub', `${d.left} left · ${done} done`),
    h('div.dc-bar', { role: 'img', 'aria-label': `${done} of ${d.total} done` }, h('span', { style: { width: `${Math.round((done / d.total) * 100)}%` } })),
    ...section('From earlier', d.early, false),
    ...section('Schedule', d.timed, true),
    ...section('Anytime', d.open, false),
    d.done.length ? h('p.dc-done', `Done: ${d.done.map((r) => r.title).join(', ')}`) : null);
}

/** Opens the card for day k (YYYY-MM-DD); onToday runs when the person taps Open Today. */
export function openDayCard(k, { onToday } = {}) {
  const title = fromKey(k).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const box = h('div', body(k));
  const refresh = () => box.replaceChildren(body(k));
  const offs = [subscribe(refresh), onFamilyChange(refresh)];
  const sheet = openSheet({
    title, cls: 'day-card', content: box,
    footer: h('button.btn.primary.dc-open', { type: 'button', onclick: () => { sheet.close(); onToday?.(); } }, 'Open Today'),
    onClose: () => offs.forEach((off) => off()),
  });
  return sheet;
}
