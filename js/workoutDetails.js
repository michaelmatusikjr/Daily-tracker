// Workout details sheet: tapping a history card shows its warm-up and work sets as a timeline.
import { h, openSheet } from './ui.js';
import { getState } from './store.js';
import { fmtDateShort } from './dates.js';
import { exerciseById, workoutSummary, detailSteps, fmtClock, trimNum, weightLabel, convWeight } from './workouts.js';

export function openWorkoutDetails(w) {
  const st = getState();
  const ex = exerciseById(st, w.exerciseId);
  const unit = st.settings.weightUnit === 'kg' ? 'kg' : 'lb';
  const { warm, work, total } = detailSteps(w);
  const what = (x) => {
    const wt = convWeight(x.wt > 0 ? x.wt : null, x.unit || w.weightUnit || unit, unit);
    const reps = x.done !== undefined && x.done < x.r ? `${x.done} of ${x.r}` : String(x.r);
    return wt ? `${reps} × ${trimNum(wt, 1)} ${weightLabel(unit)}` : `${reps} reps`;
  };
  const set = (x, i, cls) => h(`li.wd-set.${cls}`,
    h('span.wd-dot', { 'aria-hidden': 'true' }),
    h('span.wd-what', h('b', `Set ${i + 1}`), ` · ${x.s === null && cls === 'warm' && w.setTimes ? 'skipped' : what(x)}`),
    h('span.wd-time', x.s === null ? '' : fmtClock(x.s)));
  const rest = (x) => (x.rest === null ? null : h('li.wd-rest', h('span.wd-gap', { 'aria-hidden': 'true' }), h('span.wd-what', 'Rest'), h('span.wd-time', fmtClock(x.rest))));
  const summary = [workoutSummary(w, ex, st.settings), total ? `${fmtClock(total)} total` : ''].filter(Boolean).join(' · ');
  const content = h('div.wd',
    h('p.wd-summary', summary),
    w.note ? h('p.wo-note', w.note) : null,
    warm.length ? h('h3.wd-head', 'Warm-up sets') : null,
    warm.length ? h('ul.wd-tl', warm.map((x, i) => set(x, i, 'warm'))) : null,
    work.length ? h('h3.wd-head', 'Work sets') : null,
    work.length ? h('ul.wd-tl', work.flatMap((x, i) => [rest(x), set(x, i, 'work')]).filter(Boolean)) : null);
  return openSheet({ title: `${ex?.name || 'Workout'} · ${fmtDateShort(w.date)}`, content, cls: 'wd-sheet' });
}
