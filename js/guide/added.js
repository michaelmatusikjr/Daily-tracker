// Guide: says what was just added or finished, with Undo. The full app shows it in its lists instead.
import { toast } from '../ui.js';
import { ctx } from '../ctx.js';
import { getState, update } from '../store.js';
import * as F from '../family.js';
import { onAdded } from '../drafts.js';
import { dropHabit } from '../actions.js';
import { dropWorkout } from '../workouts.js';

const inGuide = () => document.body.classList.contains('guide-on');
/** A new record or a finished day fills the screen first; the message would run out under it. */
const whenClear = (fn) => { if (document.getElementById('takeover')) setTimeout(() => whenClear(fn), 150); else fn(); };

const KINDS = {
  task: { list: 'tasks', name: (x) => x.title, drop: (s, id) => { s.tasks = s.tasks.filter((x) => x.id !== id); } },
  habit: { list: 'habits', name: (x) => x.name, drop: dropHabit },
  workout: { list: 'workouts', name: (x, s) => s.exercises.find((e) => e.id === x.exerciseId)?.name || 'Workout', drop: dropWorkout },
};
async function takeBack(e) {
  try { await F.deleteItem(e, { quiet: true }); } catch { toast('Couldn’t undo it. Delete it from its card instead.', { force: true }); }
}

// back: a finished workout's way back to its screen, once it is taken out.
onAdded((kind, id, { newEx = false, back = null } = {}) => {
  if (!inGuide()) return;
  const { list, name, drop } = KINDS[kind], st = getState(), own = st[list].find((x) => x.id === id), fam = own ? null : F.itemById(id);
  if (!own && !fam) return;
  if (kind === 'task' && own && own.date !== ctx.ui.date) return; // the form says which day it is on
  const text = `${back ? 'Finished' : 'Added'}: ${name(own || fam.item, st)}`;
  whenClear(() => toast(text, { action: 'Undo', onAction: () => {
    if (!own) { const e = F.itemById(id); if (e) takeBack(e); return; }
    const takeOut = () => update((s) => drop(s, id, newEx));
    if (back) back(takeOut); else takeOut();
  } }));
});
