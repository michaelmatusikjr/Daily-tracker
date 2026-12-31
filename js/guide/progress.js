// Guide › Progress › habits, workouts and sleep: a chart per area that zooms from a year to a day, and the records behind it.
import { h } from '../ui.js';
import { getExternal, getState } from '../store.js';
import * as F from '../family.js';
import { habitsSince, isNoGoal, isWeekly, streaks, habitTarget, weekStatus } from '../logic.js';
import { todayKey, fmt, fmtDateShort, weekdayShort, rangeLabel } from '../dates.js';
import { goalHabits, habitInsights } from '../statsLogic.js';
import { exerciseById, chartSeries } from '../workouts.js';
import { orderedExercises, lineChart } from '../views/workouts.js';
import { dayName, habitState, home, openHousehold } from '../taskHistory.js';
import { fmtHM, openSleepCheckin } from '../sleep.js';
import { recordList } from './list.js';
import { sessionRows } from './work.js';
import { partsOf, measure, change, records, sleepByTime } from './progressLogic.js';

export const LABEL = { habits: 'Habits', work: 'Workouts', sleep: 'Sleep' };
export const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const nameOf = (r) => (r.k === 'year' ? r.from.slice(0, 4) : r.k === 'month' ? fmt(r.from, { month: 'short' }) : r.k === 'day' ? dayName(r.from) : r.from.slice(0, 7) === r.to.slice(0, 7) && r.from !== r.to ? `${fmtDateShort(r.from)}–${Number(r.to.slice(8))}` : rangeLabel(r.from, r.to));
export const times = (n) => (n === 1 ? 'once' : plural(n, 'time'));

const gather = () => ({ st: habitState(), ex: getExternal(), today: todayKey() });

/** The number as people read it, and the words after it. */
function words(d, area, x) {
  if (!x) return { text: '–', say: 'Nothing recorded yet' };
  if (area === 'habits') return x.logged ? { text: String(x.v), say: 'logged' } : { text: `${Math.round(x.v * 100)}%`, say: `${x.done} of ${x.total} done` };
  if (area === 'work') return { text: String(x.v), say: x.v === 1 ? 'workout day' : 'workout days' };
  if (area === 'sleep') return sleepByTime(d.st) ? { text: fmtHM(x.v), say: `a night${x.rating ? `, rated ${x.rating.toFixed(1)} of 5` : ''}` } : { text: x.v.toFixed(1), say: 'of 5, average rating' };
  return { text: String(x.v), say: '' };
}
/** A weekly goal still under way: how far this week got. */
const soFar = (d, r, hb) => { if (!hb || !isWeekly(hb) || r.k !== 'week' || r.from > d.today || r.to < d.today) return null; const w = weekStatus(d.st, hb, r.from, d.today); return `${w.done} of ${plural(w.target, 'day')} so far`; };
const amount = (c) => { const n = Math.abs(c.by); return c.unit === 'point' ? plural(n, 'point') : c.unit === 'min' ? (n < 60 ? `${n} min` : fmtHM(n)) : String(n); };
const arrow = (c) => (c.by > 0 ? '▲' : '▼');
const said = (c) => `${c.by > 0 ? 'Up' : 'Down'} ${amount(c)}`;

function itemName(d, area, it) {
  if (area === 'habits') return d.st.habits.find((x) => x.id === it)?.name;
  return null;
}

/** One bar per part. One number shows: over the latest bar, or the one tapped; a second tap on that bar opens it. */
function bars(d, area, r, it, go) {
  const list = partsOf(r).map((p) => ({ p, x: measure(d, area, { ...p, part: true }, it) }));
  const full = area === 'habits' && !list.some((b) => b.x?.logged) ? 1 : Math.max(area === 'sleep' ? (sleepByTime(d.st) ? 480 : 5) : 1, ...list.map((b) => b.x?.v || 0));
  const now = list.findIndex((b) => b.p.from <= d.today && b.p.to >= d.today);
  let at = list.findLastIndex((b) => b.x && b.p.from <= d.today);
  const axis = (p) => (p.unit === 'year' ? p.from.slice(0, 4) : p.k === 'month' || p.unit === 'month' ? fmt(p.from, { month: 'narrow' }) : p.k === 'week' || p.unit === 'week' ? `${Number(p.from.slice(8))}${p.from === p.to ? '' : `–${Number(p.to.slice(8))}`}` : weekdayShort(p.from));
  const num = (t) => h('em', list.length > 7 && area === 'sleep' ? t.split(' ')[0] : t);
  const row = h('div.gd-bars', list.map(({ p, x }, i) => {
    const t = words(d, area, x).text, name = `${nameOf(p)}: ${x ? t : i === now && area === 'habits' ? 'nothing yet' : 'nothing'}`;
    const tap = () => {
      if (i === at) { go({ id: 'stat', area, r: p, it: p.k === 'day' && area === 'habits' ? null : it, tab: nameOf(p) }); return; }
      at = i;
      row.querySelector('em')?.remove();
      row.children[i].querySelector('i').append(num(t));
    };
    return h(`button${i === now ? '.now' : ''}`, { type: 'button', disabled: !x && !(i === now && area === 'habits'), 'aria-label': name, title: name, onclick: tap },
      h('i', { style: { height: `${x?.v ? Math.max(2, Math.round((x.v / full) * 100)) : 0}%` } }, x && i === at ? num(t) : null), h('span', axis(p)));
  }));
  return row;
}

function changeLine(c) {
  if (!c) return null;
  return h('p.gd-chg', c.by ? [h(`b.${c.by > 0 ? 'up' : 'dn'}`, { 'aria-label': said(c) }, `${arrow(c)} ${amount(c)}`), ` vs ${c.vs}`] : `Same as ${c.vs}`);
}

function rowsFor(d, area, r, it, go) {
  const one = r.k === 'day', on = (k) => (one ? null : dayName(k));
  return records(d, area, r, it).map((x) => {
    if (area === 'habits') {
      const target = habitTarget(x.hb), n = isNoGoal(x.hb) || target > 1;
      return { label: it === null ? x.hb.name : dayName(x.k), small: it === null ? on(x.k) : null, value: isNoGoal(x.hb) ? String(x.n) : n && (!isWeekly(x.hb) || !x.done) ? `${x.n} of ${target}` : x.done ? 'Done' : x.late ? 'Late' : x.open ? 'Not yet' : 'Missed', warn: !isWeekly(x.hb) && (x.late || (!x.done && !x.open)) };
    }
    if (area === 'work') return sessionRows(d.st, [x.w], go, it === null)[0];
    return { label: dayName(x.k), small: x.time !== null && x.rating ? `Rated ${x.rating} of 5` : null, value: x.time !== null ? fmtHM(x.time) : x.rating ? `${x.rating} of 5` : '–', run: d.ex ? null : () => openSleepCheckin(x.k) };
  });
}

/** The cards under a chart: each narrows it to one habit, exercise or person. */
function narrower(d, area, r, name) {
  const to = (it, tab) => ({ id: 'stat', area, r, it, tab, name });
  if (area === 'habits') {
    return [...new Set([...goalHabits(d.st, r.from), ...habitsSince(d.st, r.from).filter(isNoGoal)])].map((hb) => { const x = measure(d, area, r, hb.id), w = words(d, area, x); return { label: hb.name, small: !x ? soFar(d, r, hb) || 'Not due yet' : x.logged ? `${w.text} logged` : w.text, to: to(hb.id, hb.name) }; });
  }
  if (area === 'work') return orderedExercises(d.st, d.st.exercises).map((ex) => ({ ex, x: measure(d, area, r, ex.id) })).filter((e) => e.x?.v).map(({ ex, x }) => ({ label: ex.name, small: plural(x.v, 'day'), to: { id: 'lift', ex: ex.id, tab: ex.name } }));
  return [];
}

export const PROGRESS = {
  stat(step, go) {
    const { area, r, it } = step, d = gather();
    if (!LABEL[area]) return null;
    const name = it === null ? LABEL[area] : itemName(d, area, it);
    if (!name) return null;
    const x = measure(d, area, r, it), w = words(d, area, x);
    const hb = area === 'habits' && it !== null && goalHabits(d.st).find((y) => y.id === it), s = hb ? streaks(d.st, hb, d.today) : null;
    if (!x && area === 'habits' && it !== null) w.say = soFar(d, r, hb) || (records(d, area, r, it).length ? 'Not counted yet' : w.say);
    const today = r.from <= d.today && r.to >= d.today;
    const picks = it === null && r.k !== 'day' ? narrower(d, area, r, step.name).filter(Boolean) : [];
    const links = {
      habits: it === null ? [home() && F.isOwner() && { label: 'Others’ habits', small: 'Only to look at', icon: 'user', to: { id: 'whoseHabits', r, name: step.name } }, habitInsights(d.st, d.today).length && { label: 'What stands out', small: 'One at a time', icon: 'sparkles', to: { id: 'insight' } }] : [d.st.habits.some((y) => y.id === it && y.hh && y.archived) ? null : hb?.hh ? { label: `About ${name}`, small: 'A household habit', icon: 'habits', run: () => openHousehold(it, d.today) } : { label: `About ${name}`, small: 'Change it or fill in days', icon: 'habits', to: { id: 'habit', hb: it, tab: name } }, { label: 'Streaks and totals', small: 'Days in a row', icon: 'flag', to: { id: 'streaks', of: it } }],
      work: [it === null && { label: 'Records and more', small: 'Best lifts, kinds, totals', icon: 'trophy', to: { id: 'moreWork', r } }],
      sleep: [today && !d.ex && d.st.settings.sleep?.on && { label: 'Record last night', small: 'Your sleep', icon: 'moon', run: () => openSleepCheckin(d.today) }, { label: 'Averages, and what sleep changes', icon: 'stats', to: { id: 'sleepMore', r } }],
    }[area] || [];
    return {
      tab: step.tab, kicker: `${name} · ${step.name || nameOf(r)}`, title: w.text, big: true, say: [w.say, s?.current > 1 ? `${s.current} ${s.unit}s in a row now` : null].filter(Boolean).join(' · '),
      body: h('div', changeLine(r.k === 'day' ? null : change(d, area, r, it)), r.k === 'day' ? null : bars(d, area, r, it, go)),
      picks, links: links.filter(Boolean),
      list: picks.length ? null : recordList(step, rowsFor(d, area, r, it, go)),
    };
  },
  /** One exercise over time: the same chart as Stats, then every session. */
  lift(step, go) {
    const d = gather(), ex = exerciseById(d.st, step.ex);
    if (!ex || !d.st.workouts.some((w) => w.exerciseId === ex.id)) return null;
    const all = chartSeries(d.st, ex.id), c = [all.primary, all.pace, all.time].find((x) => x?.points.length);
    const best = c && c !== all.pace ? c.points.reduce((a, b) => (b.v > a.v ? b : a)) : null;
    return {
      tab: step.tab || ex.name, kicker: ex.name, title: best ? `Best: ${c.fmt(best.v)}` : 'Every session', big: !!best, say: best ? `${c.label}, ${fmtDateShort(best.date)}` : null,
      body: c ? h('div.gd-line', lineChart(c.points, c.fmt, c.markLabel)) : h('div'),
      list: recordList(step, rowsFor(d, 'work', { k: 'all', from: '0000-01-01', to: d.today }, ex.id, go)),
      links: [!d.ex && { label: 'Records, or start or log it', icon: 'dumbbell', to: { id: 'exercise', ex: ex.id, tab: ex.name } }],
    };
  },
};
