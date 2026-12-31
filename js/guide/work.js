// Guide: exercises and past workouts. Forms, records and deleting are the app's own.
import { getExternal, getState } from '../store.js';
import { diffDays, fmt, fmtDateShort, todayKey } from '../dates.js';
import {
  computeRecords, distKind, distLabel, distanceName, describeTime, exKind, exerciseById, categoryInfo, categoryOf,
  fmtClock, paceText, timeKind, trimNum, weightLabel, workoutSummary,
} from '../workouts.js';
import { orderedExercises, openExerciseEditor } from '../views/workouts.js';
import { openStartPicker } from '../activeWorkout.js';
import { openWorkoutForm } from '../workoutForm.js';
import { deleteWorkout } from '../actions.js';
import { exerciseMenu, openWorkoutDetails, workoutMenu } from '../itemMenu.js';
import { recordList } from './list.js';

const day = (k) => fmt(k, { weekday: 'short', month: 'short', day: 'numeric', ...(k.slice(0, 4) === todayKey().slice(0, 4) ? {} : { year: 'numeric' }) });
const ago = (k) => { const n = diffDays(k, todayKey()); return n <= 0 ? 'Today' : n === 1 ? 'Yesterday' : n < 60 ? `${n} days ago` : fmtDateShort(k); };
const newest = (a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0);
const sessions = (st, id = null) => st.workouts.filter((w) => !id || w.exerciseId === id).sort(newest);
const exercisePick = (st) => (ex) => {
  const last = sessions(st, ex.id)[0];
  return { label: ex.name, small: last ? ago(last.date) : 'Not done yet', menu: () => exerciseMenu(ex.id), to: { id: 'exercise', ex: ex.id, tab: ex.name } };
};

/** Every session as a row that opens its card; someone else's can only be read. */
export const sessionRows = (st, list, go, named = true) => list.map((w) => {
  const ex = exerciseById(st, w.exerciseId), what = workoutSummary(w, ex, st.settings);
  return { label: named ? ex?.name || 'Workout' : day(w.date), small: named ? `${day(w.date)} · ${what}` : what, run: getExternal() ? null : () => go({ id: 'workout', w: w.id, tab: fmtDateShort(w.date) }) };
});

/** One exercise's records as rows; a tracked one with nothing yet says so. */
function recordRows(st, ex) {
  const s = st.settings, sum = computeRecords(st, ex.id).summary;
  const row = (label, value, date, small = null) => ({ label, small: [date && fmtDateShort(date), small].filter(Boolean).join(' · '), value: value || '–' });
  if (sum.type === 'strength') return sum.bests.map((b) => row(b.label, b.best && `${trimNum(b.best.v, 1)} ${weightLabel(s.weightUnit)}`, b.best?.date));
  if (sum.type === 'bodyweight') {
    return [...['day', 'week', 'month', 'year'].map((p) => row(`Most in a ${p}`, sum[p] && `${sum[p].v} reps`, p === 'day' ? sum[p]?.date : null, p !== 'day' && sum.current[p] ? `${sum.current[p]} so far this ${p}` : null)),
      sum.hold && row('Longest hold', fmtClock(sum.hold.v), sum.hold.date)].filter(Boolean);
  }
  return [
    ...sum.tracked.distances.map((km) => { const b = sum.distances[distKind(km)]; return row(`Fastest ${distanceName(km, s.distanceUnit)}`, b && fmtClock(b.time), b?.date, b && paceText(b.w, s)); }),
    ...sum.tracked.times.map((t) => { const b = sum.farthest[timeKind(t)]; return row(`Farthest in ${describeTime(t)}`, b && `${trimNum(b.dist)} ${distLabel(s.distanceUnit)}`, b?.date, b && paceText(b.w, s)); }),
  ];
}

export const WORK_SCREENS = {
  exercises({ archived = false }) {
    const st = getState(), list = orderedExercises(st, st.exercises.filter((e) => !!e.archived === archived)), gone = st.exercises.filter((e) => e.archived).length;
    if (archived && !list.length) return null;
    return {
      tab: archived ? 'Archived' : 'Exercises', title: archived ? 'Archived exercises' : 'Which exercise?', say: archived ? 'Their history is kept.' : null,
      picks: [...list.map(exercisePick(st)), !archived && { label: 'New exercise', small: 'Add one', run: () => openExerciseEditor(null) }],
      links: [!archived && st.workouts.length && { label: 'Past workouts', small: 'See or change one', icon: 'clock', to: { id: 'workouts' } }, !archived && gone && { label: `Archived (${gone})`, small: 'Bring one back', icon: 'archive', to: { id: 'exercises', archived: true } }],
    };
  },
  exercise({ ex: id }) {
    const st = getState(), ex = exerciseById(st, id);
    if (!ex) return null;
    const last = sessions(st, id)[0];
    return {
      tab: ex.name, kicker: [categoryInfo(categoryOf(ex)).label, ex.archived && 'Archived'].filter(Boolean).join(' · '), title: ex.name,
      say: last ? `${ago(last.date)}: ${workoutSummary(last, ex, st.settings)}` : 'Not done yet',
      picks: [
        exKind(ex) !== 'cardio' && !ex.archived && { label: 'Start it', icon: 'play', small: 'Timer and sets', run: () => openStartPicker({ exerciseId: id }) },
        !ex.archived && { label: 'Log it', icon: 'note', small: 'Already done', run: () => openWorkoutForm(null, { exerciseId: id }) },
        last && { label: 'Records', icon: 'trophy', to: { id: 'exRecords', ex: id } },
        last && { label: 'Chart and sessions', icon: 'stats', to: { id: 'lift', ex: id, tab: 'Sessions' } },
        { label: 'Change it', icon: 'edit', small: 'Name, type, archive, delete', run: () => openExerciseEditor(exerciseById(getState(), id)) },
      ],
    };
  },
  exRecords(step) {
    const st = getState(), ex = exerciseById(st, step.ex);
    if (!ex) return null;
    const rows = recordRows(st, ex);
    return { tab: 'Records', kicker: ex.name, title: 'Records', say: rows.length ? null : 'No records are being tracked for it.', list: rows.length ? recordList(step, rows) : null,
      links: [!getExternal() && { label: 'Choose what to track', small: 'Which records count', icon: 'trophy', to: { id: 'setRecords' } }] };
  },
  workouts(step, go) {
    const st = getState(), list = sessions(st);
    return { tab: 'Past workouts', title: 'Past workouts', say: list.length ? 'Tap one to change it.' : null, list: recordList(step, sessionRows(st, list, go)) };
  },
  workout({ w: id }) {
    const st = getState(), w = st.workouts.find((x) => x.id === id);
    if (!w) return null;
    const ex = exerciseById(st, w.exerciseId);
    return {
      tab: fmtDateShort(w.date), kicker: day(w.date), title: ex?.name || 'Workout', say: [workoutSummary(w, ex, st.settings), w.note].filter(Boolean).join(' · '),
      picks: [
        { label: 'Look closer', icon: 'eye', small: 'Every set', menu: () => workoutMenu(id), run: () => openWorkoutDetails(w) },
        { label: 'Edit it', icon: 'edit', run: () => openWorkoutForm(w) },
        ex && { label: 'Log it again', icon: 'repeat', small: 'Today, same numbers', run: () => openWorkoutForm(null, { template: w, date: todayKey() }) },
        ex && { label: `About ${ex.name}`, icon: 'dumbbell', to: { id: 'exercise', ex: ex.id, tab: ex.name } },
        { label: 'Delete it', icon: 'trash', small: 'You can undo it', run: () => deleteWorkout(id) },
      ],
    };
  },
};
