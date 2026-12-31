// Guide › what goes deeper than the progress cards: other periods, what stands out, the record table, workout kinds, sleep averages, household tasks and people.
import { h } from '../ui.js';
import { ctx } from '../ctx.js';
import { getExternal, getState } from '../store.js';
import * as F from '../family.js';
import { activeHabits, bestStreak, habitScore, habitVal, isNoGoal, streaks, totalCompletions, yearStart, daysThisYear } from '../logic.js';
import { addDays, diffDays, fmtDateShort, todayKey } from '../dates.js';
import { habitInsights } from '../statsLogic.js';
import { firstDay, hhDoneBy, inRange, pitchedSummary, pulse, taskDetail, taskTotals } from '../pulseLogic.js';
import {
  categoryInfo, categoryOf, computeRecords, describeTime, distKind, distLabel, distanceName, fmtClock, fmtLong, recordPrefs, timeKind, trimNum, weightLabel, workoutTotals,
} from '../workouts.js';
import { orderedExercises, progressSpecs, saveOrder, usedCategories } from '../views/workouts.js';
import { data as houseData, openHousehold, personState } from '../views/hhStats.js';
import { sleepVsText } from '../views/sleepStats.js';
import { fmtHM, sleepStats } from '../sleep.js';
import { openRangePicker } from '../views/widgets.js';
import { recordList, sortList } from './list.js';
import { LABEL, nameOf, who, lower, times, plural } from './progress.js';
import { before, customOf, pastRange } from './progressLogic.js';

const PAST = [['lweek', 'Last week'], ['lmonth', 'Last month'], ['lyear', 'Last year'], ['d30', 'Last 30 days'], ['all', 'Everything']];
const pct = (x) => (x === null || x === undefined ? '–' : `${Math.round(x * 100)}%`);
const one = (x) => (x === null ? '–' : String(Math.round(x * 10) / 10));
const upTo = (r, today) => ({ from: r.from, to: r.to < today ? r.to : today });
const home = () => { const m = F.model(); return m && m.people.size > 1 ? m : null; };
/** Members only see what they are part of, as on the Stats page. */
const partOf = (m) => (m.role === 'owner' ? null : 'Counts the household tasks and requests you’re part of.');
const group = (title, step, rows) => [h('h2.gd-group', title), recordList(step, rows)];

const inCategory = (st, cat) => orderedExercises(st, st.exercises.filter((e) => !e.archived && categoryOf(e) === cat && st.workouts.some((w) => w.exerciseId === e.id)));
const categories = (st) => usedCategories(st).filter((c) => inCategory(st, c).length);

/** What the table compares for one kind of exercise: { id, label, say, of(summary) → { text, date } or null }. */
function recordKinds(st, cat) {
  const s = st.settings;
  if (cat === 'bodyweight') {
    return [...['day', 'week', 'month', 'year'].map((p) => ({ id: p, label: p[0].toUpperCase() + p.slice(1), say: `Most reps in a ${p}`, of: (sum) => sum[p] && { text: `${sum[p].v} reps`, date: p === 'day' ? sum[p].date : null } })),
      { id: 'hold', label: 'Hold', say: 'Longest hold', of: (sum) => sum.hold && { text: fmtClock(sum.hold.v), date: sum.hold.date } }];
  }
  if (cat === 'cardio') {
    const p = recordPrefs(st);
    return [...p.distances.map((km) => ({ id: distKind(km), label: distanceName(km, s.distanceUnit), say: `Fastest ${distanceName(km, s.distanceUnit)}`, of: (sum) => { const b = sum.distances[distKind(km)]; return b && { text: fmtClock(b.time), date: b.date }; } })),
      ...p.times.map((t) => ({ id: timeKind(t), label: describeTime(t), say: `Farthest in ${describeTime(t)}`, of: (sum) => { const b = sum.farthest[timeKind(t)]; return b && { text: `${trimNum(b.dist)} ${distLabel(s.distanceUnit)}`, date: b.date }; } }))];
  }
  return progressSpecs(st).map((sp) => ({ id: sp.id, label: sp.id === '1rm' ? '1RM' : `${sp.sets}×${sp.reps}`, say: sp.id === '1rm' ? 'One-rep max' : `Best weight for ${sp.sets}×${sp.reps}`,
    of: (sum) => { const b = sum.bests.find((x) => x.id === sp.id)?.best; return b && { text: `${trimNum(b.v, 1)} ${weightLabel(s.weightUnit)}`, date: b.date }; } }));
}

/** A row of choices; more than five scroll sideways, with the chosen one in view. */
function choose(label, list, on, set) {
  const seg = h(`div.gd-seg${list.length > 5 ? '.many' : ''}`, { role: 'group', 'aria-label': label }, list.map((x) => h('button', { type: 'button', 'aria-pressed': String(x === on), onclick: () => { set(x); ctx.rerender(); } }, x.label)));
  requestAnimationFrame(() => { const b = seg.querySelector('[aria-pressed="true"]'); if (b) seg.scrollLeft = b.offsetLeft - seg.offsetLeft - (seg.clientWidth - b.offsetWidth) / 2; });
  return seg;
}

export const STATS_SCREENS = {
  period() {
    const st = getState(), today = todayKey(), first = firstDay(st, today);
    const show = (jump, r) => jump({ id: 'progress', per: null, r, tab: 'Progress' });
    return {
      tab: 'Period', title: 'Which days?',
      picks: [
        ...PAST.map(([id, label]) => { const r = pastRange(id, today, first); return { label, small: nameOf(r), run: ({ jump }) => show(jump, r) }; }),
        { label: 'Pick the dates', run: ({ jump }) => openRangePicker({ earliest: first, onDone: (from, to) => show(jump, customOf(from, to)) }) },
      ],
    };
  },
  /** The Stats page's insights, one at a time. */
  insight(step) {
    const st = getState(), list = habitInsights(st), n = list.length;
    if (!n) return null;
    const i = (step.i || 0) % n, x = list[i], hb = x.hb && activeHabits(st).find((y) => y.id === x.hb);
    return {
      tab: 'What stands out', kicker: n > 1 ? `Habits · ${i + 1} of ${n}` : 'Habits', title: x.title, say: x.text,
      picks: [hb && { label: `About ${hb.name}`, icon: 'habits', to: { id: 'habit', hb: hb.id, tab: hb.name } }, n > 1 && { label: 'Next one', icon: 'arrowRight', run: ({ repaint }) => { step.i = (i + 1) % n; repaint(); } }],
    };
  },
  streaks(step) {
    const st = getState(), hb = st.habits.find((x) => x.id === step.of), today = todayKey();
    if (!hb) return null;
    let rows;
    const s = streaks(st, hb, today), b = bestStreak(s), best = ['Best this year', plural(b.best, b.unit), b.before && `Before: ${plural(b.before.best, b.before.unit)}`];
    if (isNoGoal(hb)) {
      const last = (n) => { let t = 0; for (let i = 0; i < n; i++) t += habitVal(st, hb, addDays(today, -i)); return String(t); };
      const year = Object.entries(st.logs[hb.id] || {}).filter(([k, n]) => k >= yearStart(today) && k <= today && n > 0);
      rows = [['Last 7 days', last(7)], ['Last 30 days', last(30)], ['This year', String(year.reduce((a, [, n]) => a + n, 0))], ['Days this year', String(year.length)], ...(b.best > 1 ? [best] : [])];
    } else {
      const rate = (n) => { const x = habitScore(st, hb, n, today); return [pct(x.rate), x.weeks.counted && !x.days ? `${x.weeks.hit} of ${plural(x.weeks.counted, 'week')}` : null]; };
      rows = [['In a row now', plural(s.current, s.unit)], best, ['Last 30 days', ...rate(30)], ['This year', ...rate(daysThisYear(today))], ['Done this year', times(totalCompletions(st, hb, yearStart(today)))]];
    }
    return { tab: 'Streaks', kicker: hb.name, title: isNoGoal(hb) ? 'Totals' : 'Streaks and totals', list: recordList(step, rows.map(([label, value, small]) => ({ label, value, small }))) };
  },

  moreWork({ r }) {
    const st = getState();
    return {
      tab: 'More', kicker: LABEL.work, title: 'What do you want to see?',
      picks: [
        categories(st).length && { label: 'Records', icon: 'trophy', small: 'Side by side', to: { id: 'recordBook' } },
        { label: 'Kinds of workouts', icon: 'layers', small: 'And cardio totals', to: { id: 'workKinds', r } },
        !getExternal() && { label: 'All past workouts', icon: 'clock', to: { id: 'workouts' } },
        !getExternal() && { label: 'Exercises', icon: 'dumbbell', to: { id: 'exercises' } },
      ],
    };
  },
  recordBook(step, go) {
    const st = getState(), cats = categories(st);
    if (!cats.length) return null;
    if (cats.length > 1 && !step.cat) return { tab: 'Records', title: 'Which records?', picks: cats.map((c) => ({ label: categoryInfo(c).label, small: plural(inCategory(st, c).length, 'exercise'), to: { id: 'recordBook', cat: c, tab: categoryInfo(c).label } })) };
    const cat = step.cat || cats[0], list = inCategory(st, cat), kinds = recordKinds(st, cat);
    if (!list.length) return null;
    const on = kinds.find((k) => k.id === step.kind) || kinds[0], name = categoryInfo(cat).label;
    return {
      tab: name, kicker: `${name} records`, title: on ? on.say : 'None are being tracked',
      body: kinds.length > 1 ? choose('Record', kinds, on, (k) => { step.kind = k.id; }) : null,
      list: on ? recordList(step, list.map((ex) => { const b = on.of(computeRecords(st, ex.id).summary); return { label: ex.name, small: b?.date ? fmtDateShort(b.date) : null, value: b ? b.text : '–', run: () => go({ id: 'exRecords', ex: ex.id }) }; })) : null,
      links: [list.length > 1 && !getExternal() && { label: 'Change the order', small: 'Move exercises up or down', icon: 'reorder', to: { id: 'exerciseOrder', cat } }],
    };
  },
  exerciseOrder({ cat }) {
    const list = inCategory(getState(), cat);
    return list.length ? { tab: 'Order', kicker: categoryInfo(cat).label, title: 'What comes first?', say: 'Drag by the handle.', list: sortList(list.map((ex) => ({ id: ex.id, label: ex.name })), (ids) => saveOrder(getState(), ids)) } : null;
  },
  workKinds(step) {
    const st = getState(), { from, to } = upTo(step.r, todayKey()), t = workoutTotals(st, from, to), unit = distLabel(st.settings.distanceUnit);
    return {
      tab: 'Kinds', kicker: `${LABEL.work} · ${nameOf(step.r)}`, title: 'Kinds of workouts',
      list: recordList(step, [
        ...Object.entries(t.byCat).sort((a, b) => b[1] - a[1]).map(([c, n]) => ({ label: categoryInfo(c).label, value: String(n) })),
        t.cardioTime && { label: 'Cardio time', value: fmtLong(t.cardioTime) }, t.cardioDist && { label: 'Cardio distance', value: `${trimNum(t.cardioDist, 1)} ${unit}` },
      ].filter(Boolean)),
    };
  },

  sleepMore(step) {
    const st = getState(), today = todayKey(), { from, to } = upTo(step.r, today), s = sleepStats(st, to, diffDays(from, to) + 1);
    return {
      tab: 'More', kicker: `${LABEL.sleep} · ${nameOf(step.r)}`, title: 'Your nights',
      list: h('div', recordList(step, [['Average sleep', s.avgMinutes === null ? '–' : fmtHM(s.avgMinutes)], ['Average rating', s.avgRating === null ? '–' : `${one(s.avgRating)} of 5`], ['Average wake-ups', one(s.avgWakeups)], ['Nights recorded', String(s.recorded)]].map(([label, value]) => ({ label, value }))),
        h('h2.gd-group', 'Sleep and your habits'), h('p.gd-note', sleepVsText(st, today))),
    };
  },

  /** Every household task done in the period, most often first, and who did it. */
  houseTasks(step, go) {
    const m = home();
    if (!m) return null;
    const list = taskTotals(houseData(m).hist, step.r), names = (t) => Object.entries(t.by).sort((a, b) => b[1] - a[1]).map(([a, n]) => `${who(a)} ${n}`).join(' · ');
    return {
      tab: 'By task', kicker: `${LABEL.house} · ${nameOf(step.r)}`, title: 'Who did each task', say: partOf(m),
      list: recordList(step, list.map((t) => ({ label: t.title || 'A task', small: names(t), value: String(t.total), run: () => go({ id: 'houseTask', r: step.r, task: t.id, title: t.title || 'A task', tab: t.title || 'A task' }) }))),
    };
  },
  houseTask(step) {
    const m = home();
    if (!m) return null;
    const { hist, did } = houseData(m), d = taskDetail(hist, did, step.task, step.r), on = F.itemById(F.latestOf(step.task))?.who || [];
    const people = [...m.people.values(), ...Object.keys(d.by).filter((a) => !m.people.has(a)).map(F.personOf).filter(Boolean)].filter((p) => d.by[p.aid] || on.includes(p.aid)).sort((a, b) => (d.by[b.aid] || 0) - (d.by[a.aid] || 0) || a.name.localeCompare(b.name));
    const own = (aid) => (who(aid) === 'You' ? 'Your turns' : `${who(aid)}’s turns`);
    return {
      tab: step.tab, kicker: `${LABEL.house} · ${nameOf(step.r)}`, title: step.title, say: people.length ? null : 'Nobody did it in this period.',
      list: h('div', people.length ? group('Who did it', step, people.map((p) => ({ label: who(p.aid), who: p.aid, value: times(d.by[p.aid] || 0) }))) : null,
        d.covered.map((c) => group(own(c.for), step, c.doers.map(([a, n]) => ({ label: `Done by ${lower(a)}`, who: a, value: times(n) }))))),
      links: [F.entryById(F.latestOf(step.task)) && { label: 'Open the task', small: 'Its details', icon: 'eye', run: () => openHousehold(F.latestOf(step.task), todayKey()) }],
    };
  },
  covers(step, go) {
    const m = home();
    if (!m) return null;
    const { grid } = pitchedSummary(inRange(houseData(m).rows, step.r));
    const pairs = Object.entries(grid).flatMap(([doer, to]) => Object.entries(to).map(([aid, n]) => ({ doer, aid, n }))).sort((a, b) => b.n - a.n);
    return {
      tab: 'Who for whom', kicker: `${LABEL.pitch} · ${nameOf(step.r)}`, title: 'Who covered for whom', say: partOf(m),
      list: recordList(step, pairs.map((x) => ({ label: `${who(x.doer)} for ${lower(x.aid)}`, value: times(x.n), run: () => go({ id: 'pitched', aid: x.doer, r: step.r, tab: who(x.doer) }) }))),
    };
  },
  /** Another person's habits and tasks, read only and for owners, as on the Stats page. */
  theirs(step) {
    const m = home(), p = m?.role === 'owner' && step.aid !== m.me && m.people.get(step.aid);
    if (!p) return null;
    const st = personState(step.aid, () => !!document.querySelector('.gd')), base = { tab: step.tab, who: step.aid, kicker: `${p.name} · ${nameOf(step.r)}` };
    if (!st) return { ...base, title: st === undefined ? 'Loading…' : 'Not on this phone yet', say: st === undefined ? null : 'Try again once it has synced.' };
    const today = todayKey(), r = upTo(step.r, today), prev = before(step.r, today, firstDay(st, today)), P = pulse(st, { ...r, prev }, today), H = P.habits;
    const moved = (x) => { const n = x.prev === null || x.prev === undefined || x.rate === null ? 0 : Math.round((x.rate - x.prev) * 100); return n ? `${n > 0 ? '▲' : '▼'} ${plural(Math.abs(n), 'point')} vs ${prev.vs}` : null; };
    const hh = hhDoneBy(houseData(m).hist, step.aid, r.from, r.to).length;
    return {
      ...base, title: H.total ? `${pct(H.rate)} of habits` : 'No habits due yet', big: true, say: [H.total && `${H.done} of ${H.total} done`, moved(H)].filter(Boolean).join(' · ') || null,
      list: h('div', H.rows.length || P.noGoal.length ? group('Habits', step, [...H.rows.map((x) => ({ label: x.hb.name, small: moved(x), value: pct(x.rate) })), ...P.noGoal.map((x) => ({ label: x.hb.name, small: plural(x.days, 'day'), value: `${x.n} logged` }))]) : null,
        group('Tasks', step, [{ label: 'Done', small: hh ? `${hh} for the household` : null, value: String(P.tasks.done + hh) }, { label: 'Missed', value: String(P.tasks.missed) }])),
    };
  },
};
