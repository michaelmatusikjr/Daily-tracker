// Guide › progress screens: number cards, a chart per area that zooms from a year to a day, and the records behind it.
import { h } from '../ui.js';
import { ctx } from '../ctx.js';
import { getExternal, getState } from '../store.js';
import * as F from '../family.js';
import { activeHabits, habitsSince, isNoGoal, isWeekly, streaks, habitTarget, weekStatus } from '../logic.js';
import { todayKey, fmt, fmtDateShort, fmtTime, pad, weekdayShort, rangeLabel } from '../dates.js';
import { goalHabits, habitInsights } from '../statsLogic.js';
import { inRange, personPitch } from '../pulseLogic.js';
import { exerciseById, chartSeries } from '../workouts.js';
import { orderedExercises, lineChart } from '../views/workouts.js';
import { data as houseData, openHousehold } from '../views/hhStats.js';
import { fmtHM, openSleepCheckin } from '../sleep.js';
import { openTaskView } from '../taskView.js';
import { recordList } from './list.js';
import { sessionRows } from './work.js';
import { rangeOf, partsOf, measure, change, headline, records, pitchTasks, sleepByTime, hasSleep } from './progressLogic.js';

export const LABEL = { habits: 'Habits', tasks: 'Tasks', work: 'Workouts', sleep: 'Sleep', house: 'House', pitch: 'Pitched in' };
const ICON = { habits: 'habits', tasks: 'checklist', work: 'dumbbell', sleep: 'moon', house: 'home', pitch: 'share' };
const PERIODS = [['week', 'This week'], ['month', 'This month'], ['year', 'This year']];
export const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const dayName = (k) => fmt(k, { weekday: 'short', month: 'short', day: 'numeric' });
export const nameOf = (r) => (r.k === 'year' ? r.from.slice(0, 4) : r.k === 'month' ? fmt(r.from, { month: 'short' }) : r.k === 'day' ? dayName(r.from) : r.from.slice(0, 7) === r.to.slice(0, 7) && r.from !== r.to ? `${fmtDateShort(r.from)}–${Number(r.to.slice(8))}` : rangeLabel(r.from, r.to));
const clock = (at) => { if (!(at > 1e12)) return ''; const d = new Date(at); return fmtTime(`${pad(d.getHours())}:${pad(d.getMinutes())}`, getState().settings.timeFormat); };
export const who = (aid) => (F.personOf(aid)?.me ? 'You' : F.personOf(aid)?.name || 'Someone');
export const lower = (aid) => (F.personOf(aid)?.me ? 'you' : who(aid));
const pairName = (x) => `${who(x.doer)} for ${lower(x.for)}`;
export const times = (n) => (n === 1 ? 'once' : plural(n, 'time'));

function gather() {
  const st = getState(), ex = getExternal(), m = F.model(), home = m && m.people.size > 1 ? houseData(m) : { hist: [], rows: [] };
  const areas = [activeHabits(st).length && 'habits', 'tasks', st.workouts.length && 'work', (st.settings.sleep?.on || hasSleep(st)) && 'sleep', ...(m && m.people.size > 1 && !ex ? ['house', 'pitch'] : [])].filter(Boolean);
  return { st, ex, today: todayKey(), hist: home.hist, rows: home.rows, me: ex?.aid || m?.me, people: m ? [...m.people.values()].sort((a, b) => b.me - a.me || a.name.localeCompare(b.name)) : [], areas };
}

/** The number as people read it, and the words after it. */
function words(d, area, x) {
  if (!x) return { text: '–', say: 'Nothing recorded yet' };
  if (area === 'habits') return x.logged ? { text: String(x.v), say: 'logged' } : { text: `${Math.round(x.v * 100)}%`, say: `${x.done} of ${x.total} done` };
  if (area === 'tasks') return { text: String(x.v), say: x.missed ? `done, ${x.missed} missed` : 'done' };
  if (area === 'work') return { text: String(x.v), say: x.v === 1 ? 'workout day' : 'workout days' };
  if (area === 'sleep') return sleepByTime(d.st) ? { text: fmtHM(x.v), say: `a night${x.rating ? `, rated ${x.rating.toFixed(1)} of 5` : ''}` } : { text: x.v.toFixed(1), say: 'of 5, average rating' };
  if (area === 'pitch') return { text: String(x.v), say: x.v === 1 ? 'task done for someone else' : 'tasks done for someone else' };
  return { text: String(x.v), say: x.v === 1 ? 'household task done' : 'household tasks done' };
}
/** A weekly goal still under way: how far this week got. */
const soFar = (d, r, hb) => { if (!hb || !isWeekly(hb) || r.k !== 'week' || r.from > d.today || r.to < d.today) return null; const w = weekStatus(d.st, hb, r.from, d.today); return `${w.done} of ${plural(w.target, 'day')} so far`; };
const amount = (c) => { const n = Math.abs(c.by); return c.unit === 'point' ? plural(n, 'point') : c.unit === 'min' ? (n < 60 ? `${n} min` : fmtHM(n)) : String(n); };
const arrow = (c) => (c.by > 0 ? '▲' : '▼');
const said = (c) => `${c.by > 0 ? 'Up' : 'Down'} ${amount(c)}`;

function itemName(d, area, it) {
  if (area === 'habits') return d.st.habits.find((x) => x.id === it)?.name;
  return d.people.some((p) => p.aid === it) ? who(it) : null;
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

function rowsFor(d, area, r, it, list, go) {
  const one = r.k === 'day', on = (k) => (one ? null : dayName(k));
  return records(d, area, r, it, list).map((x) => {
    if (area === 'habits') {
      const target = habitTarget(x.hb), n = isNoGoal(x.hb) || target > 1;
      return { label: it === null ? x.hb.name : dayName(x.k), small: it === null ? on(x.k) : null, value: isNoGoal(x.hb) ? String(x.n) : n && (!isWeekly(x.hb) || !x.done) ? `${x.n} of ${target}` : x.done ? 'Done' : x.late ? 'Late' : x.open ? 'Not yet' : 'Missed', warn: !isWeekly(x.hb) && (x.late || (!x.done && !x.open)) };
    }
    if (area === 'tasks') return { label: x.title || 'A task', small: [x.hh ? 'Household' : null, on(x.k)].filter(Boolean).join(' · '), value: list === 'done' ? clock(x.at) : list === 'missed' ? 'Missed' : 'Not yet', warn: list === 'missed', run: () => (x.hh ? openHousehold(x.id, x.k) : openTaskView(x.id, x.k)) };
    if (area === 'work') return sessionRows(d.st, [x.w], go, it === null)[0];
    if (area === 'sleep') return { label: dayName(x.k), small: x.time !== null && x.rating ? `Rated ${x.rating} of 5` : null, value: x.time !== null ? fmtHM(x.time) : x.rating ? `${x.rating} of 5` : '–', run: d.ex ? null : () => openSleepCheckin(x.k) };
    const by = area === 'pitch' ? pairName(x) : who(x.doer);
    return { label: x.title || 'A task', small: [it === null ? by : null, on(x.k)].filter(Boolean).join(' · '), value: clock(x.at), run: F.entryById(x.id, x.k) || F.entryById(F.latestOf(x.id)) ? () => openHousehold(x.id, x.k) : null };
  });
}

/** The cards under a chart: each narrows it to one habit, exercise or person. */
function narrower(d, area, r) {
  const to = (it, tab, more = {}) => ({ id: 'stat', area, r, it, tab, ...more });
  if (area === 'habits') {
    return [...new Set([...goalHabits(d.st, r.from), ...habitsSince(d.st, r.from).filter(isNoGoal)])].map((hb) => { const x = measure(d, area, r, hb.id), w = words(d, area, x); return { label: hb.name, small: !x ? soFar(d, r, hb) || 'Not due yet' : x.logged ? `${w.text} logged` : w.text, to: to(hb.id, hb.name) }; });
  }
  if (area === 'tasks') {
    const x = measure(d, area, r), c = (list, label, n) => n && { label, small: plural(n, 'task'), to: { id: 'records', r, list, tab: label } };
    return [c('done', 'Done', x.v), c('missed', 'Missed', x.missed), c('open', 'Still to do today', x.open)];
  }
  if (area === 'work') return orderedExercises(d.st, d.st.exercises).map((ex) => ({ ex, x: measure(d, area, r, ex.id) })).filter((e) => e.x?.v).map(({ ex, x }) => ({ label: ex.name, small: plural(x.v, 'day'), to: { id: 'lift', ex: ex.id, tab: ex.name } }));
  if (area === 'house') return d.people.map((p) => ({ label: who(p.aid), who: p.aid, small: plural(measure(d, area, r, p.aid)?.v || 0, 'task'), to: to(p.aid, who(p.aid)) }));
  if (area === 'pitch') return d.people.map((p) => { const n = personPitch(inRange(d.rows, r), p.aid); return { label: who(p.aid), who: p.aid, small: [`Did ${n.did} for others`, h('br'), `Others did ${n.got}`], to: { id: 'pitched', aid: p.aid, r, tab: who(p.aid) } }; });
  return [];
}

export const PROGRESS = {
  progress(step) {
    const d = gather(), r = step.r || rangeOf(step.per, d.today);
    return {
      tab: 'Progress', kicker: step.r ? nameOf(r) : null, title: headline(d, r, d.areas),
      body: h('div.gd-seg', { role: 'group', 'aria-label': 'Period' }, PERIODS.map(([id, label]) => h('button', { type: 'button', 'aria-pressed': String(id === step.per), onclick: () => { step.per = id; step.r = null; ctx.rerender(); } }, label))),
      picks: d.areas.map((area) => {
        const x = measure(d, area, r), w = words(d, area, x), c = area === 'pitch' ? null : change(d, area, r);
        const small = area === 'pitch' ? `${x.mine} by you` : !x ? 'Nothing yet' : c ? (c.by ? `${arrow(c)} ${amount(c)}` : 'No change') : area === 'sleep' ? 'a night' : area === 'habits' ? w.say : null;
        return { big: w.text, label: LABEL[area], icon: ICON[area], small, to: { id: 'stat', area, r, it: null, tab: LABEL[area] } };
      }),
      links: [{ label: step.r ? 'Other days' : 'Last week, last month or other days', icon: 'calendar', to: { id: 'period' } }],
    };
  },
  stat(step, go) {
    const { area, r, it } = step, d = gather();
    if (!d.areas.includes(area)) return null;
    const name = it === null ? LABEL[area] : itemName(d, area, it);
    if (!name) return null;
    const x = measure(d, area, r, it), w = words(d, area, x);
    const hb = area === 'habits' && it !== null && goalHabits(d.st).find((y) => y.id === it), s = hb ? streaks(d.st, hb, d.today) : null;
    if (!x && area === 'habits' && it !== null) w.say = soFar(d, r, hb) || (records(d, area, r, it).length ? 'Not counted yet' : w.say);
    const today = r.from <= d.today && r.to >= d.today;
    const picks = it === null && r.k !== 'day' ? narrower(d, area, r).filter(Boolean) : [];
    const links = {
      habits: it === null ? [habitInsights(d.st, d.today).length && { label: 'What stands out', small: 'One at a time', icon: 'sparkles', to: { id: 'insight' } }] : [{ label: `About ${name}`, small: 'Change it or fill in days', icon: 'habits', to: { id: 'habit', hb: it, tab: name } }, { label: 'Streaks and totals', small: 'Days in a row', icon: 'flag', to: { id: 'streaks', of: it } }],
      work: [it === null && { label: 'Records and more', small: 'Best lifts, kinds, totals', icon: 'trophy', to: { id: 'moreWork', r } }],
      sleep: [today && !d.ex && d.st.settings.sleep?.on && { label: 'Record last night', small: 'Your sleep', icon: 'moon', run: () => openSleepCheckin(d.today) }, { label: 'Averages, and what sleep changes', icon: 'stats', to: { id: 'sleepMore', r } }],
      house: [it === null ? { label: 'Task by task', small: 'Who did what', icon: 'checklist', to: { id: 'houseTasks', r } } : F.isOwner() && it !== d.me && { label: `${name}’s own habits and tasks`, icon: 'user', to: { id: 'theirs', aid: it, r, tab: 'Habits and tasks' } }],
      pitch: [{ label: 'Who covered for whom', small: 'Every pair', icon: 'layers', to: { id: 'covers', r } }],
    }[area] || [];
    return {
      tab: step.tab, who: ['house', 'pitch'].includes(area) ? it : null, kicker: `${name} · ${nameOf(r)}`, title: w.text, big: true, say: [w.say, s?.current > 1 ? `${s.current} ${s.unit}s in a row now` : null].filter(Boolean).join(' · '),
      body: h('div', changeLine(r.k === 'day' ? null : change(d, area, r, it)), r.k === 'day' ? null : bars(d, area, r, it, go)),
      picks, links: links.filter(Boolean),
      list: picks.length ? null : recordList(step, area === 'tasks' && it === null ? ['open', 'missed', 'done'].flatMap((l) => rowsFor(d, area, r, it, l, go)) : rowsFor(d, area, r, it, null, go)),
    };
  },
  /** One person: every task they did for someone else, or someone else did for them. */
  pitched({ aid, r, tab }) {
    const d = gather();
    if (!d.people.some((p) => p.aid === aid)) return null;
    const rows = inRange(d.rows, r), n = personPitch(rows, aid);
    return {
      tab, who: aid, kicker: `Pitched in · ${nameOf(r)}`, title: tab, say: `Did ${n.did} for others. Others did ${n.got} for ${lower(aid)}.`,
      picks: pitchTasks(rows, aid).map((t) => ({
        label: t.title || 'A task',
        small: [t.did ? `${who(aid)} did it ${times(t.did)}` : null, t.did && t.got ? h('br') : null, t.got ? `Others did it ${times(t.got)}` : null],
        to: { id: 'pitchedTask', aid, r, task: t.id, tab: t.title || 'A task' },
      })),
    };
  },
  /** One task on that person's page: who did it for whom, how often, and each time. */
  pitchedTask(step) {
    const { aid, r, task, tab } = step, t = pitchTasks(inRange(gather().rows, r), aid).find((x) => x.id === task);
    if (!t) return null;
    const opens = (x) => F.entryById(x.id, x.k) || F.entryById(F.latestOf(x.id));
    return {
      tab, who: aid, kicker: `Pitched in · ${who(aid)} · ${nameOf(r)}`, title: tab, say: `Done ${times(t.did + t.got)}`,
      list: h('div', t.pairs.map((list) => [h('h2.gd-group', `${pairName(list[0])}: ${times(list.length)}`),
        recordList(step, list.map((x) => ({ label: dayName(x.k), small: x.ho ? 'Handed off' : null, value: clock(x.at), run: opens(x) ? () => openHousehold(x.id, x.k) : null })))])),
    };
  },
  records(step) {
    const d = gather();
    return { tab: step.tab, kicker: `Tasks · ${nameOf(step.r)}`, title: step.tab, list: recordList(step, rowsFor(d, 'tasks', step.r, null, step.list)) };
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
      list: recordList(step, rowsFor(d, 'work', { k: 'all', from: '0000-01-01', to: d.today }, ex.id, null, go)),
      links: [!d.ex && { label: 'Records, or start or log it', icon: 'dumbbell', to: { id: 'exercise', ex: ex.id, tab: ex.name } }],
    };
  },
};
