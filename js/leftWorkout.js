// "Did you finish it?": the question for a workout left running (Mick, 2026-12-29: 11A), on a sheet or on a Guide card.
import { pickSheet } from './pickSheet.js';
import { getState } from './store.js';
import { nowWhen } from './finish.js';
import { pickWhen } from './askWhen.js';
import { exerciseById } from './workouts.js';
import { finishLeft, getActive, keepGoing, throwAway } from './activeWorkout.js';
import { isLeft, lastTap, leftWords } from './workoutLeft.js';

export function leftQuestion() {
  const a = getActive();
  if (!a || !isLeft(a)) return null;
  const name = exerciseById(getState(), a.exerciseId).name, w = leftWords(a, Date.now(), getState().settings.timeFormat), last = nowWhen(lastTap(a));
  const other = async () => { const when = await pickWhen(name, last); if (when) finishLeft(when); };
  return {
    about: `${name}, ${w.started}`, title: 'Did you finish it?',
    picks: [
      { label: w.yes, small: w.tap, icon: 'check', run: () => finishLeft(last) },
      { label: 'Yes, at another time', small: 'Pick the date and time', icon: 'clock', run: other },
      { label: 'Still going', small: 'The timer carries on', icon: 'play', run: keepGoing },
      { label: 'Throw it away', small: 'Nothing is saved', icon: 'trash', run: throwAway },
    ],
  };
}

export async function askLeft() {
  if (document.body.classList.contains('guide-on')) { (await import('./guide/index.js')).openLeft(); return; }
  const q = leftQuestion();
  if (!q) return;
  (await pickSheet(q.title, q.picks, { about: q.about }))?.run();
}
