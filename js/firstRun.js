// First-run defaults; other preferences keep theirs.
import { getState, update } from './store.js';

const DEFAULT_WEEK_START = 0; // Sunday for a new profile (the stored schema default is Monday, kept for old data)

/** Is this a profile that has never been set up (no welcome done, nothing entered)? */
export function needsFirstSetup() {
  const st = getState();
  return !st.settings.onboarded && !st.tasks.length && !st.habits.length && !st.workouts.length;
}

/** `next` is always called exactly once. */
export function runFirstSetup(next) {
  if (needsFirstSetup()) update((s) => { s.settings.weekStart = DEFAULT_WEEK_START; });
  next?.();
}
