// Stats tab › Sleep: the last 14 days (tap a bar) and "Sleep vs your day".
import { h } from '../ui.js';
import { ctx } from '../ctx.js';
import { getState } from '../store.js';
import { todayKey, fmtDateShort } from '../dates.js';
import { sleepStats, fmtHM, sleepMinutes, openSleepCheckin } from '../sleep.js';
import { sleepVsDay } from '../statsLogic.js';
import { habitState } from '../taskHistory.js';

const stat = (label, value, unit) => h('div.js-stat', h('div.s', label), h('div.js-val', value, unit ? h('span.small.muted', ` ${unit}`) : null));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** "Sleep vs your day": how habit completion differs after 4★+ nights. */
export function sleepVsText(st, today) {
  const v = sleepVsDay(st, today);
  if (!v.enough) return 'Rate your sleep on a few more days (at least 3 nights of 4★+ and 3 others) to see how it shapes your habits.';
  if (v.diff >= 5) return `After 4★+ nights you finish ${Math.round(v.good * 100)}% of your habits, vs ${Math.round(v.other * 100)}% after other nights.`;
  if (v.diff <= -5) return `Your habits don’t follow your sleep: after 4★+ nights you finish ${Math.round(v.good * 100)}% of your habits, vs ${Math.round(v.other * 100)}% after other nights.`;
  return `Sleep makes little difference to your habits so far (${Math.round(v.good * 100)}% after 4★+ nights, ${Math.round(v.other * 100)}% otherwise).`;
}
const sleepInsight = (st, today) => h('div.card.sleep-insight', { id: 'sleep-insight' }, h('b', 'Sleep vs your day'), h('p.set-desc', sleepVsText(st, today)));

export function sleepStatsPanel() {
  const st = getState();
  const today = todayKey();
  const sleepOn = st.settings.sleep.on;
  const sl = sleepStats(st, today, 14);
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
    nodes.push(h('div.card.set-note-card', { id: 'sleep-off' }, 'Sleep tracking is off. Turn it on in Settings › Sleep to see how you sleep here.',
      h('div.set-actions', h('button.btn.secondary.small', { type: 'button', onclick: () => ctx.go('settings/sleep') }, 'Open Sleep settings'))));
  }
  if (sleepOn || sl.recorded) nodes.push(sleepInsight(habitState(), today));
  nodes.push(h('p.set-desc', 'The sleep reminder lives in Settings › Sleep.'));
  return h('div.sleep-stats', ...nodes);
}
