// Guide › Progress: what got done, by task or by day, and one task's own history. The rows are the Stats page's (taskHistory.js).
import { h } from '../ui.js';
import { ctx } from '../ctx.js';
import { getExternal, getState } from '../store.js';
import * as F from '../family.js';
import { fmtDateShort, todayKey } from '../dates.js';
import { goalHabits } from '../statsLogic.js';
import { habitsSince } from '../logic.js';
import { pulse, workoutDays } from '../pulseLogic.js';
import { STATES, WEEK_STATES, byTask, counts, isTheirs, tally, weekCounts } from '../taskLog.js';
import { clockAt, dayHead, dayName, faceOf, habitState, home, meId, nameOf, openerOf, people, taskHistory, weekName, weekRow, whoText } from '../taskHistory.js';
import { doneOf, missedOf, strip, tallyLine } from '../views/taskStats.js';
import { taskBubble } from '../taskPicField.js';
import { choose, recordList } from './list.js';
import { face } from './face.js';
import { pastRange, hasSleep } from './progressLogic.js';

const FIRST = 5; // so the ways on to habits and workouts show under the list
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const pct = (x) => (x === null || x === undefined ? null : `${Math.round(x * 100)}%`);
const upTo = (r, today) => ({ from: r.from, to: r.to < today ? r.to : today });
/** Thirty days until other ones are picked, so the first of a month isn't an empty page. */
export const rangeOn = (step) => (step.r ? { r: step.r, name: step.name } : { r: pastRange('d30', todayKey()), name: 'Last 30 days' });

const seg = (label, list, on, set) => choose(label, list.map(([id, text]) => ({ id, label: text })), on, (x) => set(x.id));
const whose = (list, step) => (list.length > 1 ? seg('Whose', [[null, 'Everyone'], ...list.map((p) => [p.aid, nameOf(p.aid)])], step.aid || null, (id) => { step.aid = id; step.shown = 0; }) : null);
/** One task: a line for each person, with how it went; a tap shows only theirs. */
const whoRows = (g, list, step) => (list.length > 1 ? h('div.gd-list.gd-ppl', { role: 'group', 'aria-label': 'Whose' }, [null, ...list.map((p) => p.aid)].map((aid) => {
  const n = tally(g, aid);
  return h('button.gd-row', { type: 'button', 'aria-pressed': String(aid === (step.aid || null)), onclick: () => { step.aid = aid; step.shown = 0; ctx.rerender(); } }, face(aid || 'hh'), h('span', aid ? nameOf(aid) : 'Everyone'), tallyLine(n));
})) : null);
const pic = (item) => { const el = taskBubble(item); el.setAttribute('aria-hidden', 'true'); return el; };
const value = (x) => ({ missed: 'Missed', open: 'Late', late: 'Done late', done: clockAt(x.at) || 'Done' })[x.st];
const bad = (x) => x.st === 'missed' || x.st === 'open';
const late = (x) => (x.st === 'late' ? `finished ${fmtDateShort(x.day)}` : x.st === 'open' ? 'still open' : null);

const small = (aid) => { const p = F.personOf(aid); return p ? h('span.gd-tiny', face(aid)) : null; };
const weekRowOf = (w0) => {
  const w = weekRow(w0), days = w.days.map((d) => h('span.gd-wd', home() ? small(d.by[0]) : null, dayName(d.k).split(',')[0]));
  return { label: weekName(w), small: [h('span.gd-wds', days.length ? days : 'Nobody did it', w.who && home() ? h('span', `· ${nameOf(w.who)}`) : null), w.st === 'part' ? 'Part of a week, so it doesn’t count' : null], value: `${w.n} of ${w.times}`, warn: w.st === 'short', run: openerOf(w) };
};

/** The ways on from the history: habits, workouts, sleep, other days. */
function links(step, r) {
  const st = getState(), ex = getExternal(), today = todayKey(), d = upTo(r, today), other = step.aid && step.aid !== meId() && home() ? step.aid : null;
  const hs = habitState(other), rate = hs && pulse(hs, { ...d, prev: null }, today).habits.rate, days = workoutDays(st, d.from, d.to);
  const has = other ? F.isOwner() : (hs && (goalHabits(hs, r.from).length || habitsSince(hs, r.from).length)) || (!ex && home() && F.isOwner());
  return [
    has && { label: 'Habits', small: pct(rate) || (other ? 'To look at' : 'How they’re going'), icon: 'habits', to: other ? { id: 'theirs', aid: other, r, name: step.name, tab: 'Habits' } : { id: 'stat', area: 'habits', r, it: null, tab: 'Habits' } },
    !other && st.workouts.length && { label: 'Workouts', small: plural(days, 'day'), icon: 'dumbbell', to: { id: 'stat', area: 'work', r, it: null, tab: 'Workouts' } },
    !other && (st.settings.sleep?.on || hasSleep(st)) && { label: 'Sleep', small: 'Your nights', icon: 'moon', to: { id: 'stat', area: 'sleep', r, it: null, tab: 'Sleep' } },
    { label: 'Other days', small: rangeOn(step).name, icon: 'calendar', to: { id: 'period' } },
  ];
}

export const HISTORY_SCREENS = {
  progress(step, go) {
    const { r, name } = rangeOn(step), today = todayKey(), d = upTo(r, today), by = step.by || 'task', aid = home() && step.aid ? step.aid : null, H = taskHistory(d.from, d.to, aid);
    const set = (k) => (id) => { step[k] = id; step.shown = 0; };
    const base = { tab: 'Progress', kicker: `Tasks · ${name}`, title: 'What got done?', links: links(step, r), say: H.loading ? 'Getting everyone’s own tasks…' : H.missing.length ? `${H.missing.join(' and ')}: only household tasks until their phone has synced.` : null };
    const how = seg('Order', [['day', 'By day'], ['task', 'By task']], by, set('by'));
    if (by === 'task') {
      return { ...base, body: h('div.gd-segs', whose(people(), step), how), list: recordList(step, byTask(H.rows, H.weeks).map((g) => ({
        pic: pic(g.once ? { title: '', emoji: '📌' } : g.item), label: g.title, small: [strip(g), doneOf(g)], value: missedOf(g) || '', warn: g.missed > 0,
        run: () => go({ id: 'taskLog', key: g.key, r: step.r, name: step.name, aid, tab: g.title }),
      })), FIRST) };
    }
    const show = step.show || 'all';
    return { ...base, body: h('div.gd-segs', whose(people(), step), how, seg('Show', [['all', 'All'], ['missed', 'Missed'], ['late', 'Late'], ['done', 'Done']], show, set('show'))),
      list: recordList(step, H.rows.filter(STATES[show]).map((x) => ({ group: dayHead(x.k, today), pic: pic(x.item), label: x.title || (x.gone ? 'Deleted item' : 'A task'), small: [home() || x.week ? whoText(x) : null, late(x), x.gone && x.title ? 'deleted' : null].filter(Boolean).join(' · '), value: value(x), warn: bad(x), run: openerOf(x) })), FIRST) };
  },
  /** One task, every time it was assigned. */
  taskLog(step) {
    const { r, name } = rangeOn(step), d = upTo(r, todayKey()), H = taskHistory(d.from, d.to), once = step.key === 'once', g = byTask(H.rows, H.weeks).find((x) => x.key === step.key);
    const base = { tab: step.tab, kicker: `${step.tab} · ${name}` };
    if (!g) return { ...base, title: H.loading ? 'Loading…' : 'Nothing in this period' };
    const all = [...g.rows, ...g.weeks], ppl = people().filter((p) => p.aid === step.aid || all.some((x) => isTheirs(x, p.aid))), mine = (x) => isTheirs(x, step.aid);
    const states = g.weekly ? WEEK_STATES : STATES, show = states[step.show] ? step.show : 'all', set = (id) => { step.show = id; step.shown = 0; };
    const body = (l) => h('div.gd-segs', whoRows(g, ppl, step), seg('Show', l, show, set));
    if (g.weekly) {
      const weeks = g.weeks.filter(mine), c = weekCounts(weeks);
      return { ...base, title: c.all ? `Hit ${c.hit} of ${plural(c.all, 'week')}` : 'No full week yet', say: `${g.weeks[0].times} times a week`, body: body([['all', 'All'], ['short', 'Short'], ['hit', 'Hit']]), list: recordList(step, weeks.filter(WEEK_STATES[show]).map(weekRowOf)) };
    }
    const rows = g.rows.filter(mine), c = counts(rows), open = rows.filter((x) => x.st === 'open').length;
    return {
      ...base, title: c.missed ? `${c.missed} missed` : open ? `${open} still late` : 'None missed', say: `${rows.filter((x) => x.by.length).length} of ${c.all} done`, body: body([['all', 'All'], ['missed', 'Missed'], ['late', 'Late'], ['done', 'Done']]),
      list: recordList(step, rows.filter(STATES[show]).map((x) => ({ label: once ? x.title : dayName(x.k), small: [once ? dayName(x.k) : null, home() ? whoText(x) : null, late(x)].filter(Boolean).join(' · '), who: home() ? faceOf(x) || 'hh' : null, value: value(x), warn: bad(x), run: openerOf(x) }))),
    };
  },
  /** Whose habits, for owners. */
  whoseHabits({ r, name }) {
    if (!home() || !F.isOwner()) return null;
    const today = todayKey(), d = upTo(r, today);
    return { tab: 'Others’ habits', title: 'Whose habits?', say: 'Only to look at. Habits are up to each person.', picks: people().filter((p) => !p.me).map((p) => { const st = habitState(p.aid), H = st && pulse(st, { ...d, prev: null }, today).habits; return { label: p.name, who: p.aid, small: !st ? 'Not here yet' : pct(H.rate) || 'None due yet', to: { id: 'theirs', aid: p.aid, r, name, tab: p.name } }; }) };
  },
};
