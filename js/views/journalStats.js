// Stats tab › Journal (#53, #103): sleep for the last 14 days (tap a bar), "Sleep vs your day" and journaling streaks.
import { h } from '../ui.js';
import { ctx } from '../ctx.js';
import { getState } from '../store.js';
import { todayKey, addDays, fmtDateShort, diffDays, monthStart } from '../dates.js';
import { sleepStats, fmtHM, sleepMinutes, openSleepCheckin } from '../sleep.js';
import { sleepVsDay } from '../statsLogic.js';

/** { current, longest, month, year } from the entries' dates: current counts back from today (or yesterday, if today isn't written yet); longest and year are this year only. */
export function journalStreaks(state, today = todayKey()) {
  const days = Object.keys(state.journal).filter((k) => state.journal[k]?.note && k <= today).sort();
  const set = new Set(days);
  const ys = today.slice(0, 4) + '-01-01';
  let longest = 0, run = 0, prev = null;
  for (const k of days) { run = prev && diffDays(prev, k) === 1 ? run + 1 : 1; if (k >= ys) longest = Math.max(longest, run); prev = k; }
  let cur = 0;
  let k = set.has(today) ? today : addDays(today, -1);
  while (set.has(k)) { cur++; k = addDays(k, -1); }
  const ms = monthStart(today).slice(0, 7);
  return { current: cur, longest, month: days.filter((d) => d.startsWith(ms)).length, year: days.filter((d) => d >= ys).length };
}

const stat = (label, value, unit) => h('div.js-stat', h('div.s', label), h('div.js-val', value, unit ? h('span.small.muted', ` ${unit}`) : null));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** "Sleep vs your day": how habit completion differs after 4★+ nights. */
function sleepInsight(st, today) {
  const v = sleepVsDay(st, today);
  let text;
  if (!v.enough) text = 'Rate your sleep on a few more days (at least 3 nights of 4★+ and 3 others) to see how it shapes your habits.';
  else if (v.diff >= 5) text = `After 4★+ nights you finish ${Math.round(v.good * 100)}% of your habits, vs ${Math.round(v.other * 100)}% after other nights.`;
  else if (v.diff <= -5) text = `Your habits don’t follow your sleep: after 4★+ nights you finish ${Math.round(v.good * 100)}% of your habits, vs ${Math.round(v.other * 100)}% after other nights.`;
  else text = `Sleep makes little difference to your habits so far (${Math.round(v.good * 100)}% after 4★+ nights, ${Math.round(v.other * 100)}% otherwise).`;
  return h('div.card.sleep-insight', { id: 'sleep-insight' }, h('b', 'Sleep vs your day'), h('p.set-desc', text));
}

export function journalStatsPanel() {
  const st = getState();
  const today = todayKey();
  const sleepOn = st.settings.sleep.on;
  const sl = sleepStats(st, today, 14);
  const js = journalStreaks(st, today);
  const nodes = [];
  if (sleepOn || sl.recorded) {
    nodes.push(h('div.sec', h('span', 'Sleep · last 14 days')));
    const detail = h('p.small.muted.js-detail', { id: 'sleep-detail', 'aria-live': 'polite' }, 'Tap a bar to see that night.');
    const nightText = (k) => {
      const e = st.sleep[k];
      if (!e) return `${fmtDateShort(k)}: not recorded`;
      const parts = [e.rating ? `rated ${e.rating} of 5` : 'no rating'];
      const mins = sleepMinutes(e);
      if (mins !== null) parts.push(`slept ${fmtHM(mins)}`);
      if (e.wakeups !== null && e.wakeups !== undefined) parts.push(`${plural(e.wakeups, 'wake-up')}`);
      return `${fmtDateShort(k)}: ${parts.join(', ')}`;
    };
    const bars = sl.days.map((d) => h('button.js-bar', { type: 'button', onclick: () => { detail.textContent = nightText(d.k); }, title: d.recorded ? `${fmtDateShort(d.k)}: ${d.rating ? 'rated ' + d.rating : 'no rating'}` : `${fmtDateShort(d.k)}: not recorded`, dataset: { date: d.k, rating: d.rating ? String(d.rating) : '' },
      style: { height: d.rating ? `${d.rating * 20}%` : d.recorded ? '6%' : '0%' } }));
    nodes.push(h('div.card.js-card', { id: 'sleep-card' },
      sl.recorded ? h('div.js-row',
        stat('Average rating', sl.avgRating === null ? '–' : (Math.round(sl.avgRating * 10) / 10).toString(), sl.avgRating === null ? '' : 'of 5'),
        stat('Average sleep', sl.avgMinutes === null ? '–' : fmtHM(sl.avgMinutes), ''),
        stat('Wake-ups', sl.avgWakeups === null ? '–' : (Math.round(sl.avgWakeups * 10) / 10).toString(), '')) : h('p.set-desc', 'Nothing recorded in the last 14 days yet.'),
      h('div.js-bars', { role: 'img', 'aria-label': `Sleep rating for each of the last 14 days. ${plural(sl.recorded, 'day')} recorded.` }, bars),
      h('div.small.muted.js-axis', h('span', fmtDateShort(sl.days[0].k)), h('span', 'Gap = not recorded'), h('span', fmtDateShort(today))),
      detail,
      sleepOn ? h('button.btn.secondary.small', { type: 'button', id: 'sleep-log', onclick: () => openSleepCheckin(today) }, st.sleep[today]?.rating || st.sleep[today]?.asleep ? 'Edit today’s sleep' : 'Record last night’s sleep') : null));
  } else {
    nodes.push(h('div.card.set-note-card', { id: 'sleep-off' }, 'Sleep tracking is off. Turn it on in Settings › Journal & sleep to see how you sleep here.',
      h('div.set-actions', h('button.btn.secondary.small', { type: 'button', onclick: () => ctx.go('settings/journal') }, 'Open Journal & sleep settings'))));
  }
  if (sleepOn || sl.recorded) nodes.push(sleepInsight(st, today));
  nodes.push(h('div.sec', h('span', 'Journaling')));
  nodes.push(h('div.card', { id: 'journal-card' },
    h('div.set-row', h('span.set-label', 'Current streak'), h('span.t', { id: 'js-current' }, plural(js.current, 'day'))),
    h('div.set-row', h('span.set-label', 'Entries this month'), h('span.t', { id: 'js-month' }, String(js.month))),
    h('div.set-row', h('span.set-label', 'Longest streak this year'), h('span.t', { id: 'js-longest' }, plural(js.longest, 'day'))),
    h('div.set-row', h('span.set-label', 'Days journaled this year'), h('span.t', { id: 'js-total' }, String(js.year)))));
  nodes.push(h('p.set-desc', 'Reminders for sleep and journaling live in Settings › Journal & sleep.'));
  return h('div.journal-stats', ...nodes);
}
