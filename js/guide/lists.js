// Guide › Settings: categories, which records to track, and which habits a workout checks off.
import { h, openSheet, toast } from '../ui.js';
import { ctx } from '../ctx.js';
import { getState, MAX_WORKOUT_LINES, WORKOUT_TYPES } from '../store.js';
import { editWorkoutLines, linkHabitToWorkouts, setWorkoutLineTypes } from '../actions.js';
import { describeTime, distanceName, distLabel, linkable, recordPrefs, strengthSpecs } from '../workouts.js';
import { WORKOUT_KINDS, addDistance, addSetsReps, addTime, kindsText, removeCategory, renameCategory, track, untrack } from '../trackPrefs.js';
import { ensureCategory, openHabitForm } from '../forms.js';
import { showMenu } from '../itemMenu.js';
import { few } from './few.js';
import { onOff } from './settings.js';

/** A short form over the Guide. `save` gets what was typed and returns what is wrong, or null. */
function ask(title, fields, save) {
  const inputs = fields.map(([label, attrs]) => h('input.input', { type: 'text', autocomplete: 'off', placeholder: label, 'aria-label': label, ...attrs })), err = h('p.form-error', { role: 'alert' });
  const sheet = openSheet({ title, cancel: true, content: h('form.form', { id: 'gd-ask', onsubmit: (e) => {
    e.preventDefault();
    const wrong = save(...inputs.map((i) => i.value));
    if (wrong) err.textContent = wrong; else sheet.close();
  } }, inputs, err), footer: [h('button.btn.primary', { type: 'submit', form: 'gd-ask' }, 'Add')] });
}
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const TRACK = {
  strength: {
    tab: 'Sets and reps', title: 'Which sets and reps count?', add: 'Add sets and reps',
    items: (p) => strengthSpecs(p.strength).filter((b) => b.id !== '1rm').map((b) => [b.id, `${b.sets}×${b.reps}`]),
    ask: () => ask('Add sets and reps', [['Sets', { inputmode: 'numeric', maxlength: 2 }], ['Reps', { inputmode: 'numeric', maxlength: 2 }]], addSetsReps),
  },
  distances: {
    tab: 'Distances', title: 'Best time for which distances?', add: 'Add a distance',
    items: (p) => p.distances.map((km) => [km, distanceName(km, getState().settings.distanceUnit)]),
    ask: () => ask('Add a distance', [[`Distance in ${distLabel(getState().settings.distanceUnit)}`, { inputmode: 'decimal' }]], addDistance),
  },
  times: {
    tab: 'Times', title: 'Farthest in which times?', add: 'Add a time',
    items: (p) => p.times.map((t) => [t, describeTime(t)]),
    ask: () => ask('Add a time', [['Minutes, or like 1h15m', {}]], addTime),
  },
};

const lines = () => (Array.isArray(getState().settings.workoutHabit) ? getState().settings.workoutHabit : []);
const habitOf = (id) => getState().habits.find((x) => x.id === id);
const linked = () => lines().filter((l) => habitOf(l.habitId));
const free = () => getState().habits.filter((x) => linkable(x) && !lines().some((l) => l.habitId === x.id));

export const LIST_SCREENS = {
  categories(step) {
    const st = getState(), uses = (c) => [plural(st.tasks.filter((t) => t.category === c.id).length, 'task'), plural(st.habits.filter((x) => x.category === c.id).length, 'habit')].filter((x) => !x.startsWith('0 ')).join(', ');
    const picks = few(step, st.categories.map((c) => ({ label: c.name, small: uses(c) || 'Not used', run: () => showMenu(c.name, [{ label: 'Rename', icon: 'edit', run: () => renameCategory(c) }, { label: 'Delete', icon: 'trash', run: () => removeCategory(c) }]) })));
    return picks && {
      tab: 'Categories', title: 'Your categories', say: picks.length ? 'Tap one to rename or delete it.' : null, picks,
      next: { label: 'New category', run: () => ask('New category', [['Name', { maxlength: 40 }]], (v) => { if (!v.trim()) return 'Enter a name.'; ensureCategory(v.trim()); ctx.rerender(); return null; }) },
    };
  },
  track(step) {
    const { what } = step, t = TRACK[what];
    const picks = few(step, t.items(recordPrefs(getState())).map(([value, label]) => ({ label, run: () => {
      untrack(what, value);
      toast(`No longer tracking ${label}`, { action: 'Undo', onAction: () => { if (!recordPrefs(getState())[what].includes(value)) track(what, value); } });
    } })));
    return picks && { tab: t.tab, title: t.title, say: picks.length ? 'Tap one to stop tracking it. Your workouts stay.' : 'Nothing yet.', picks, next: { label: t.add, run: t.ask } };
  },
  workoutHabits(step) {
    const list = linked(), more = free().length && list.length < MAX_WORKOUT_LINES;
    const picks = few(step, list.map((l) => ({ label: habitOf(l.habitId).name, small: kindsText(l.types), to: { id: 'workoutHabit', hb: l.habitId, tab: habitOf(l.habitId).name } })));
    return picks && {
      tab: 'Checks off', title: list.length ? 'A workout checks these off' : 'Should a workout check off a habit?', say: list.length || more ? null : 'It takes a habit you check off once a day, without a reading plan.',
      picks, next: more ? { label: list.length ? 'Another habit' : 'Choose a habit', to: { id: 'pickHabit' } } : !list.length ? { label: 'New habit', run: () => openHabitForm(null) } : null,
    };
  },
  pickHabit(step) {
    const list = free();
    return list.length ? {
      tab: 'Habit', title: 'Which habit?', say: 'Every day with a workout gets checked off, earlier ones too.',
      picks: few(step, list.map((x) => ({ label: x.name, run: ({ quit, go }) => { quit(); linkHabitToWorkouts(x.id, true); go({ id: 'workoutHabit', hb: x.id, tab: x.name }); } }))) || [],
    } : null;
  },
  workoutHabit({ hb: id }) {
    const line = lines().find((l) => l.habitId === id), hb = habitOf(id);
    if (!line || !hb) return null;
    const set = (type, on) => {
      const next = WORKOUT_TYPES.filter((t) => (t === type ? on : line.types.includes(t)));
      if (next.length) setWorkoutLineTypes(lines().findIndex((l) => l.habitId === id), next); else toast('At least one kind has to stay on.');
    };
    return {
      tab: hb.name, kicker: hb.name, title: 'Which workouts check it off?',
      picks: [...WORKOUT_TYPES.map((t) => onOff(WORKOUT_KINDS[t][0], line.types.includes(t), (on) => set(t, on))),
        { label: 'Stop checking it off', small: 'The days so far stay', run: () => editWorkoutLines((ls) => ls.filter((l) => l.habitId !== id)) }],
    };
  },
};
