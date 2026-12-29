// Sleep tracking (#53): the morning check-in and helpers for the stats. Off by default; every field optional.
import { h, openSheet, isSheetOpen } from './ui.js';
import { getState } from './store.js';
import { todayKey, timeToMin, fmtTime, addDays, fmtDateLong, pad } from './dates.js';
import { saveSleep, skipSleepToday } from './actions.js';
import { sleepSheetStep } from './logic.js';

export const SLEEP_RATINGS = [
  { v: 1, label: 'Awful' }, { v: 2, label: 'Poor' }, { v: 3, label: 'OK' }, { v: 4, label: 'Good' }, { v: 5, label: 'Great' },
];

/** Across midnight when needed; null if either time is missing. */
export function sleepMinutes(e) {
  if (!e?.asleep || !e?.woke) return null;
  let m = timeToMin(e.woke) - timeToMin(e.asleep);
  if (m <= 0) m += 1440;
  return m;
}
export const fmtHM = (min) => `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, '0')}m`;
/** Entries that hold something (a "skipped" marker is not data). */
export const hasSleepData = (e) => !!e && (e.rating !== null || e.asleep !== null || e.woke !== null || e.wakeups !== null);

/** Averages skip fields not recorded. */
export function sleepStats(state, end = todayKey(), n = 14) {
  const days = [];
  for (let i = n - 1; i >= 0; i--) { const k = addDays(end, -i); days.push({ k, entry: hasSleepData(state.sleep[k]) ? state.sleep[k] : null }); }
  const avg = (vals) => (vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null);
  const ents = days.map((d) => d.entry).filter(Boolean);
  return {
    avgRating: avg(ents.filter((e) => e.rating !== null).map((e) => e.rating)),
    avgMinutes: avg(ents.map(sleepMinutes).filter((m) => m !== null)),
    avgWakeups: avg(ents.filter((e) => e.wakeups !== null).map((e) => e.wakeups)),
    recorded: ents.length,
    days: days.map((d) => ({ k: d.k, rating: d.entry?.rating ?? null, recorded: !!d.entry })),
  };
}

const halfDay = (t) => { const m = (timeToMin(t) + 720) % 1440; return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; };
/** A night under 2 or over 14 hours asks first: AM for PM is an easy slip. The times to save, or null to pick again. */
const oddNight = (v, min, fmt) => new Promise((resolve) => {
  const fix = ['asleep', 'woke'].map((f) => ({ [f]: halfDay(v[f]) })).find((x) => { const m = sleepMinutes({ ...v, ...x }); return m >= 120 && m <= 840; });
  let out = null;
  const pick = (label, value, main) => h(`button.btn.block.${main ? 'primary' : 'secondary'}`, { type: 'button', onclick: () => { out = value; ask.close(); } }, label);
  const ask = openSheet({ title: `${fmtHM(min)} of sleep?`, cls: 'dialog', onClose: () => resolve(out), content: h('div.form',
    h('p', `You fell asleep at ${fmtTime(v.asleep, fmt)} and woke up at ${fmtTime(v.woke, fmt)}.`),
    h('div.dialog-actions.start-log', fix ? pick(`Change it to ${fmtTime(Object.values(fix)[0], fmt)}`, fix, true) : null, pick('Pick another time', null, !fix), pick(`Save ${fmtHM(min)}`, {}, false))) });
});

let current = null; // the open sleep sheet: { k, ask, sheet }
export function openSleepCheckin(k = todayKey(), { ask = false, onLater = null } = {}) {
  const step = sleepSheetStep(current, { k, ask });
  if (step === 'keep') return current.sheet;
  if (step === 'replace') current.sheet.close();
  const st = getState();
  const cur = st.sleep[k] && hasSleepData(st.sleep[k]) ? st.sleep[k] : null;
  const fmt = st.settings.timeFormat;
  const v = { rating: cur?.rating ?? null, asleep: cur?.asleep ?? null, woke: cur?.woke ?? null, wakeups: cur?.wakeups ?? null };
  const btns = SLEEP_RATINGS.map((r) => h('button.sleep-rate', {
    type: 'button', role: 'radio', 'aria-checked': String(v.rating === r.v), dataset: { rating: String(r.v) }, 'aria-label': `${r.v}, ${r.label}`,
    onclick: () => { v.rating = v.rating === r.v ? null : r.v; btns.forEach((b, i) => b.setAttribute('aria-checked', String(v.rating === SLEEP_RATINGS[i].v))); },
  }, h('span.sleep-num', String(r.v)), h('span.sleep-word', r.label)));
  const timeIn = (key, label) => h('input.input.sleep-time', {
    type: 'time', value: v[key] || '', 'aria-label': label, dataset: { field: key },
    onchange: (e) => { v[key] = /^\d{2}:\d{2}$/.test(e.target.value) ? e.target.value : null; },
  });
  const count = h('span.sleep-count', { 'aria-live': 'polite' }, v.wakeups === null ? '–' : String(v.wakeups));
  const bump = (d) => { v.wakeups = Math.max(0, Math.min(99, (v.wakeups ?? 0) + d)); count.textContent = String(v.wakeups); };
  const save = async () => {
    const min = sleepMinutes(v), same = cur && cur.asleep === v.asleep && cur.woke === v.woke;
    if (min !== null && !same && (min < 120 || min > 840)) {
      const to = await oddNight(v, min, fmt);
      if (!to) return;
      Object.assign(v, to);
    }
    sheet.close(); saveSleep(k, v);
  };
  const row = (label, control) => h('div.set-row.sleep-row', h('span.set-label', label), control);
  const later = ask ? h('button.btn.secondary', { type: 'button', id: 'sleep-later', style: { flex: '1' }, onclick: () => { sheet.close(); onLater?.(); } }, 'Later') : null;
  const skip = ask ? h('button.btn.secondary', { type: 'button', id: 'sleep-skip', style: { flex: '1' }, onclick: () => { sheet.close(); skipSleepToday(k); } }, 'Skip today') : null;
  const sheet = openSheet({
    title: ask ? 'Good morning. How did you sleep?' : k === todayKey() ? 'How did you sleep?' : `Sleep · ${fmtDateLong(k)}`, cls: 'sleep-sheet',
    content: h('div.form',
      h('div.sleep-rates', { role: 'radiogroup', 'aria-label': 'How did you sleep?' }, btns),
      h('p.set-desc', { style: { fontWeight: '600' } }, 'Optional'),
      h('div.card.sleep-optional',
        row('Fell asleep around', timeIn('asleep', 'Fell asleep around')),
        row('Woke up', timeIn('woke', 'Woke up')),
        row('Woke during the night', h('div.sleep-stepper',
          h('button.btn.small.secondary', { type: 'button', 'aria-label': 'Fewer', id: 'sleep-less', onclick: () => bump(-1) }, '−'), count,
          h('button.btn.small.secondary', { type: 'button', 'aria-label': 'More', id: 'sleep-more', onclick: () => bump(1) }, '+')))),
      h('button.btn.primary', { type: 'button', id: 'sleep-save', onclick: save }, 'Save'),
      ask ? h('div.sleep-ask-actions', later, skip) : null,
      ask ? h('p.set-desc.sleep-foot', `Shows on the first open after ${fmtTime(st.settings.sleep.askTime, fmt)}. Later = ask again next time you open the app.`) : null),
    onClose: () => { asking = false; if (current?.sheet === sheet) current = null; },
  });
  current = { k, ask, sheet };
  return sheet;
}

// ---- The morning prompt: first open after the set time, once a day ----
let asking = false;
let laterThisVisit = false;
export function maybeAskSleep() {
  const st = getState();
  const sl = st.settings.sleep;
  if (!sl?.on || asking || laterThisVisit) return false;
  if (!st.settings.onboarded || document.hidden || isSheetOpen() || document.querySelector('.onboarding, .ob-setup, .counter-pad')) return false;
  const k = todayKey();
  if (st.sleep[k]) return false; // recorded or skipped today
  const now = new Date();
  if (now.getHours() * 60 + now.getMinutes() < timeToMin(sl.askTime)) return false;
  asking = true;
  openSleepCheckin(k, { ask: true, onLater: () => { laterThisVisit = true; } });
  return true;
}
export function initSleepPrompt() {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) laterThisVisit = false; // "Later" = ask again the next time the app is opened
    else setTimeout(maybeAskSleep, 400);
  });
  setTimeout(maybeAskSleep, 1500);
}
