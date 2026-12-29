// Changing which records to track and which categories exist, for Settings and the Guide. An add returns what is wrong, or null once saved.
import { confirmDialog, h, openSheet, toast } from './ui.js';
import { getState, update, CAPS } from './store.js';
import { MAX_REPS, MAX_SETS, MAX_TRACKED, readTime, recordPrefs, toKm } from './workouts.js';

export const WORKOUT_KINDS = {
  strength: ['Strength', 'Barbell, dumbbell, kettlebell and machine lifts'],
  bodyweight: ['Bodyweight', 'Exercises with the Bodyweight implement: push-ups, pull-ups and the like'],
  cardio: ['Cardio', 'Runs, rides and other timed or distance work'],
};
export const kindsText = (types) => { const all = Object.keys(WORKOUT_KINDS); return types.length === all.length ? 'All workouts' : all.filter((t) => types.includes(t)).map((t) => WORKOUT_KINDS[t][0]).join(', '); };

/** list: 'strength' ids, 'distances' in km or 'times' in seconds. */
const save = (list, values) => { const prefs = recordPrefs(getState()); update((s) => { s.settings.workoutRecords = { ...prefs, [list]: values }; }); };
export function track(list, value) { save(list, [...recordPrefs(getState())[list], value]); return null; }
export const untrack = (list, value) => save(list, recordPrefs(getState())[list].filter((x) => x !== value));

export function addSetsReps(setsText, repsText) {
  const n = (t) => (/^\d{1,2}$/.test(t.trim()) ? Number(t.trim()) : NaN), sets = n(setsText), reps = n(repsText), had = recordPrefs(getState()).strength;
  if (!(sets >= 1 && sets <= MAX_SETS && reps >= 1 && reps <= MAX_REPS)) return `Enter sets (1 to ${MAX_SETS}) and reps (1 to ${MAX_REPS}).`;
  if (sets === 1 && reps === 1) return 'One set of one rep is the 1-rep max: use its own switch.';
  if (had.includes(`${sets}x${reps}`)) return 'That one is already tracked.';
  if (had.length >= MAX_TRACKED) return `You can track up to ${MAX_TRACKED} strength records.`;
  return track('strength', `${sets}x${reps}`);
}
export function addDistance(text) {
  const v = parseFloat(String(text).replace(',', '.')), had = recordPrefs(getState()).distances;
  if (!(v > 0) || v > CAPS.distance) return 'Enter a distance greater than 0.';
  const km = Math.round(toKm(v, getState().settings.distanceUnit) * 1000) / 1000;
  if (had.some((d) => Math.abs(d - km) / km <= 0.01)) return 'That distance is already tracked.';
  if (had.length >= MAX_TRACKED) return `You can track up to ${MAX_TRACKED} distances.`;
  return track('distances', km);
}
export function addTime(text) {
  const r = readTime(text, 'cardio'), had = recordPrefs(getState()).times;
  if (r.error || !(r.sec > 0)) return r.error || 'Enter a time, like 30 or 1h15m.';
  if (had.some((t) => Math.abs(t - r.sec) / r.sec <= 0.01)) return 'That time is already tracked.';
  if (had.length >= MAX_TRACKED) return `You can track up to ${MAX_TRACKED} times.`;
  return track('times', r.sec);
}

export function renameCategory(c) {
  const name = h('input.input', { type: 'text', id: 'cat-name', value: c.name, maxlength: 40, autocomplete: 'off', 'aria-label': 'Category name' }), err = h('p.form-error', { role: 'alert' });
  const save = (e) => {
    e?.preventDefault();
    const n = name.value.trim(), all = getState().categories;
    if (!n) { err.textContent = 'Enter a name.'; return; }
    if (all.some((x) => x.id !== c.id && x.name.toLowerCase() === n.toLowerCase())) { err.textContent = `You already have “${n}”.`; return; }
    update((s) => { const x = s.categories.find((y) => y.id === c.id); if (x) x.name = n; });
    sheet.close();
  };
  const sheet = openSheet({ title: `Rename ${c.name}`, cancel: true, content: h('form.form', { onsubmit: save, novalidate: true }, name, err), footer: [h('button.btn.primary', { type: 'button', id: 'cat-save', onclick: save }, 'Save')] });
}
export async function removeCategory(c) {
  if (!(await confirmDialog('Delete category?', `Tasks and habits in “${c.name}” will keep existing without a category.`, { ok: 'Delete', danger: true }))) return;
  const st = getState(), at = st.categories.findIndex((x) => x.id === c.id);
  if (at < 0) return;
  const kept = { ...st.categories[at] }, had = new Set([...st.tasks, ...st.habits].filter((x) => x.category === c.id).map((x) => x.id));
  update((s) => { s.categories = s.categories.filter((x) => x.id !== c.id); s.tasks.forEach((t) => { if (t.category === c.id) t.category = null; }); s.habits.forEach((x) => { if (x.category === c.id) delete x.category; }); });
  toast(`Deleted ${kept.name}`, { action: 'Undo', onAction: () => update((s) => {
    if (!s.categories.some((x) => x.id === kept.id)) s.categories.splice(at, 0, kept);
    for (const x of [...s.tasks, ...s.habits]) if (had.has(x.id) && !x.category) x.category = kept.id;
  }) });
}
