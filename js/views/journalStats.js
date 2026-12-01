// Journal › Stats (#53): sleep for the last 14 days and journaling streaks.
import { h } from '../ui.js';
import { ctx } from '../ctx.js';
import { getState } from '../store.js';
import { todayKey, addDays, fmtDateShort, diffDays, monthStart } from '../dates.js';
import { sleepStats, fmtHM } from '../sleep.js';
import { openSleepCheckin } from '../sleep.js';

/** { current, longest, month } from the entries' dates: the current streak counts back from today (or yesterday, if today isn't written yet). */
export function journalStreaks(state, today = todayKey()) {
  const days = Object.keys(state.journal).filter((k) => state.journal[k]?.note).sort();
  const set = new Set(days);
  let longest = 0, run = 0, prev = null;
  for (const k of days) { run = prev && diffDays(prev, k) === 1 ? run + 1 : 1; longest = Math.max(longest, run); prev = k; }
  let cur = 0;
  let k = set.has(today) ? today : addDays(today, -1);
  while (set.has(k)) { cur++; k = addDays(k, -1); }
  const ms = monthStart(today).slice(0, 7);
  return { current: cur, longest, month: days.filter((d) => d.startsWith(ms) && d <= today).length };
}

const stat = (label, value, unit) => h('div.js-stat', h('div.s', label), h('div.js-val', value, unit ? h('span.small.muted', ` ${unit}`) : null));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function journalStatsPanel() {
  const st = getState();
  const today = todayKey();
  const sleepOn = st.settings.sleep.on;
  const sl = sleepStats(st, today, 14);
  const js = journalStreaks(st, today);
  const nodes = [];
  if (sleepOn || sl.recorded) {
    nodes.push(h('div.sec', h('span', 'Sleep · last 14 days')));
    const bars = sl.days.map((d) => h('div.js-bar', { title: d.recorded ? `${fmtDateShort(d.k)}: ${d.rating ? 'rated ' + d.rating : 'no rating'}` : `${fmtDateShort(d.k)}: not recorded`, dataset: { date: d.k, rating: d.rating ? String(d.rating) : '' },
      style: { height: d.rating ? `${d.rating * 20}%` : d.recorded ? '6%' : '0%' } }));
    nodes.push(h('div.card.js-card', { id: 'sleep-card' },
      sl.recorded ? h('div.js-row',
        stat('Average rating', sl.avgRating === null ? '–' : (Math.round(sl.avgRating * 10) / 10).toString(), sl.avgRating === null ? '' : 'of 5'),
        stat('Average sleep', sl.avgMinutes === null ? '–' : fmtHM(sl.avgMinutes), ''),
        stat('Wake-ups', sl.avgWakeups === null ? '–' : (Math.round(sl.avgWakeups * 10) / 10).toString(), '')) : h('p.set-desc', 'Nothing recorded in the last 14 days yet.'),
      h('div.js-bars', { role: 'img', 'aria-label': `Sleep rating for each of the last 14 days. ${plural(sl.recorded, 'day')} recorded.` }, bars),
      h('div.small.muted.js-axis', h('span', fmtDateShort(sl.days[0].k)), h('span', 'Gap = not recorded'), h('span', fmtDateShort(today))),
      sleepOn ? h('button.btn.secondary.small', { type: 'button', id: 'sleep-log', onclick: () => openSleepCheckin(today) }, st.sleep[today]?.rating || st.sleep[today]?.asleep ? 'Edit today’s sleep' : 'Record last night’s sleep') : null));
  } else {
    nodes.push(h('div.card.set-note-card', { id: 'sleep-off' }, 'Sleep tracking is off. Turn it on in Settings › Journal & sleep to see how you sleep here.',
      h('div.set-actions', h('button.btn.secondary.small', { type: 'button', onclick: () => ctx.go('settings/journal') }, 'Open Journal & sleep settings'))));
  }
  nodes.push(h('div.sec', h('span', 'Journaling')));
  nodes.push(h('div.card', { id: 'journal-card' },
    h('div.set-row', h('span.set-label', 'Current streak'), h('span.t', { id: 'js-current' }, plural(js.current, 'day'))),
    h('div.set-row', h('span.set-label', 'Entries this month'), h('span.t', { id: 'js-month' }, String(js.month))),
    h('div.set-row', h('span.set-label', 'Longest streak'), h('span.t', { id: 'js-longest' }, plural(js.longest, 'day')))));
  nodes.push(h('p.set-desc', 'Reminders for sleep and journaling live in Settings › Journal & sleep.'));
  return h('div.journal-stats', ...nodes);
}
