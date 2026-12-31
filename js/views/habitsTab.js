// Stats › Habits: how each habit goes, yours or (for owners, only to look at) someone else's.
import { h, s, emptyState, openSheet } from '../ui.js';
import { icon } from '../icons.js';
import { ctx } from '../ctx.js';
import { addDays, startOfWeek, todayKey } from '../dates.js';
import { habitDone, habitPaused, habitStart, isScheduled, isWeekly, streaks, bestStreak, weekStatus } from '../logic.js';
import { habitIcon } from '../habitIcon.js';
import { personAvatar } from '../assignUi.js';
import { habitOff } from '../habitRules.js';
import { habitInsights } from '../statsLogic.js';
import { pulse } from '../pulseLogic.js';
import { dayHead, habitState, meId, nameOf, openHousehold, people } from '../taskHistory.js';
import { insightCarousel } from './habitStats.js';
import { period } from './taskStats.js';

const DAYS = 14, WEEKS = 5;
const pct = (x) => (x === null || x === undefined ? '–' : Math.round(x * 100) + '%');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** ▲ / ▼ in points against the period before, or nothing when there's nothing to compare with. */
function change(now, before, vs) {
  if (now === null || before === null || before === undefined) return null;
  const d = Math.round(now * 100) - Math.round(before * 100);
  return d ? h(`span.chg.${d > 0 ? 'up' : 'dn'}`, { title: `${d > 0 ? 'Up' : 'Down'} ${plural(Math.abs(d), 'point')} on ${vs}` }, `${d > 0 ? '▲' : '▼'} ${Math.abs(d)}%`) : null;
}
function spark(pts) {
  if (pts.length < 2) return null;
  const xy = pts.map((v, i) => `${((i / (pts.length - 1)) * 100).toFixed(1)},${(40 - v * 34).toFixed(1)}`).join(' ');
  const svg = s('svg', { class: 'spark', viewBox: '0 0 100 44', preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false' });
  svg.append(s('polyline', { points: `0,44 ${xy} 100,44`, class: 'spark-fill' }), s('polyline', { points: xy, class: 'spark-line', 'vector-effect': 'non-scaling-stroke' }));
  return svg;
}

/** Its last scheduled days, newest first: { k, st }. Paused days are left out, and today until it is done. */
function lastDays(st, hb, n, today) {
  const out = [], first = habitStart(st, hb);
  for (let k = today, i = 0; k >= first && out.length < n && i < 400; k = addDays(k, -1), i++) {
    const done = habitDone(st, hb, k);
    if (!done && (k === today || !isScheduled(hb, k) || habitPaused(hb, k) || habitOff(hb, k))) continue;
    out.push({ k, st: done ? 'done' : 'missed' });
  }
  return out;
}
function habitStrip(st, hb, today) {
  if (isWeekly(hb)) {
    const w = [];
    for (let i = 0, ws = startOfWeek(today); i < WEEKS && addDays(ws, 6) >= habitStart(st, hb); i++, ws = addDays(ws, -7)) { const x = weekStatus(st, hb, ws, today); w.unshift(h('i', { dataset: { st: x.met ? 'hit' : i && x.counted ? 'short' : 'now' } }, `${x.done}/${x.target}`)); }
    return h('span.tl-strip.weeks', { 'aria-hidden': 'true' }, w);
  }
  return h('span.tl-strip.calm', { 'aria-hidden': 'true' }, lastDays(st, hb, DAYS, today).reverse().map((d) => h('i', { dataset: { st: d.st } })));
}
const inRow = (x) => (x.current ? `${x.unit === 'week' ? plural(x.current, 'week') : x.current} in a row` : null);

/** Someone else's habit, or a household one of theirs: nothing here checks it off. */
function openLook(st, hb, name, r) {
  const today = todayKey(), run = streaks(st, hb, today), best = bestStreak(run), x = pulse(st, r, today).habits.rows.find((y) => y.hb.id === hb.id);
  const line = (label, value) => h('div.st-line', h('span.set-label', label), h('span.t', value));
  const days = isWeekly(hb) ? [] : lastDays(st, hb, 30, today);
  return openSheet({ title: hb.name, cls: 'habit-look', content: h('div', h('p.muted.small', `${hb.hh && hb.archived ? `${name === 'You' ? 'You are' : `${name} is`} no longer on this household habit.` : `${name}’s habit${hb.hh ? ', for the household' : ''}.`} This page is only for looking.`),
    h('section.card', line(r.name, pct(x?.rate)), line('In a row now', plural(run.current, run.unit)), line('Best this year', plural(best.best, best.unit))),
    isWeekly(hb) ? h('section.card', h('h2.section-title', 'Last weeks'), habitStrip(st, hb, today))
      : h('section.card.tl-card', days.map((d) => h('div.tl-row', h('span.tl-main', h('span.tl-title', dayHead(d.k, today))), h('span.tl-st', { dataset: { st: d.st } }, d.st === 'done' ? 'Done' : 'Missed'))))) });
}

function habitsCard(st, aid, r) {
  const today = todayKey(), P = pulse(st, r, today), mine = aid === meId(), name = nameOf(aid);
  const open = (hb) => (mine && !(hb.hh && hb.archived) ? (hb.hh ? () => openHousehold(hb.id, today) : () => ctx.go('habit/' + hb.id)) : () => openLook(st, hb, name, r));
  const row = (hb, small, value, chg, line) => h('button.tl-row.rate-row', { type: 'button', style: { '--c': hb.color }, dataset: { habit: hb.id }, onclick: open(hb) },
    h('span.emoji-bubble.small', { 'aria-hidden': 'true' }, habitIcon(hb)), h('span.tl-main', h('span.tl-title.habit-name', hb.name), h('span.tl-who', [hb.hh ? 'Household' : null, small].filter(Boolean).join(' · ')), line), h('span.tl-sum', h('b.rate-val', value), chg), icon('chevronRight', { size: 16 }));
  const rows = [...P.habits.rows.map((x) => row(x.hb, inRow(streaks(st, x.hb, today)), pct(x.rate), change(x.rate, x.prev, r.vs), habitStrip(st, x.hb, today))),
    ...P.noGoal.map((x) => row(x.hb, `${plural(x.days, 'day')}, no goal`, `${x.n} logged`, null, null))];
  const H = P.habits;
  return h('section.card.tl-card', { id: 'pulse-habits' }, h('div.tl-total', { id: 'kpi-habits' }, h('b.stat-value', pct(H.rate)), h('span.muted.small', H.total ? `${H.done} of ${H.total} done` : 'None due yet'), change(H.rate, H.prev, r.vs)), spark(H.series),
    rows.length ? rows : h('p.muted.small', mine ? 'No habits yet.' : `${name} has no habits yet.`));
}

/** `aid` null: a line for each person, for owners. */
export function habitsTab(aid) {
  const r = period(), today = todayKey();
  if (!aid) {
    return [h('section.card.tl-card', { id: 'st-everyone' }, people().map((p) => {
      const st = habitState(p.aid), H = st && pulse(st, r, today).habits;
      return h('button.tl-row', { type: 'button', dataset: { aid: p.aid }, onclick: () => { ctx.ui.statsWho = p.me ? 'me' : p.aid; ctx.rerender(); } }, personAvatar(p, 34), h('span.tl-main', h('span.tl-title', p.me ? 'You' : p.name),
        h('span.tl-who', st === undefined ? 'Getting them…' : !st ? 'Not on this phone yet' : H.total ? `${H.done} of ${H.total} done` : 'No habits due yet')), h('span.tl-sum', h('b', st ? pct(H.rate) : '–')), icon('chevronRight', { size: 16 }));
    }))];
  }
  const mine = aid === meId(), st = habitState(aid);
  if (!st) return [h('section.card', h('p.muted.small', { id: 'hh-person-loading' }, st === undefined ? 'Loading…' : 'Their habits aren’t on this phone yet. Try again once it has synced.'))];
  if (mine && !st.habits.length) return [h('section.card', emptyState('📊', 'No habit stats yet', 'Add a habit and check it off for a few days to see how it’s going here.'))];
  const tips = mine ? habitInsights(st, today) : [];
  return [tips.length ? insightCarousel(tips, { auto: false }) : null, habitsCard(st, aid, r), mine ? null : h('p.muted.small.hh-note', 'This page is only for looking.')].filter(Boolean);
}
