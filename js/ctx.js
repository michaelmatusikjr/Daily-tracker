// Shared UI context (view state + navigation hooks set up by app.js).
import { todayKey, monthStart } from './dates.js';

export const ctx = {
  ui: {
    date: todayKey(),
    calMonth: monthStart(todayKey()),
    calOpen: false,       // Today's pull-down month calendar
    statsSection: 'overview', // Stats tab: 'overview' | 'habits' | 'workouts' | 'journal'
    statsMore: false,     // Stats › Workouts: "More stats" open
    statsEx: null,        // Stats › Workouts: exercise on the progress chart
    insightIdx: 0,        // Stats › Habits: insight carousel position
    detailMonth: null,
    habitsReorder: false,
    showArchived: false,
    journalQuery: '',
    workoutFilter: 'all',
    workoutDays: 30,
    exChart: 'primary',
    prTab: null,          // Stats › Workouts › PRs: a category (an implement or 'cardio') (first one with data when unset)
  },
  /** ids of elements that should play a "just changed" animation on next render */
  anim: new Set(),
  /** one-shot slide direction ('l' | 'r') for the next render (sub-tab switches) */
  slide: null,
  go: (route) => { location.hash = '#' + route; },
  setDate: () => {},
  rerender: () => {},
};
