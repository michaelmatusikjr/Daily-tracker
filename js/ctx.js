// Shared UI context (view state + navigation hooks set up by app.js).
import { todayKey, monthStart } from './dates.js';

export const ctx = {
  ui: {
    date: todayKey(),
    calMonth: monthStart(todayKey()),
    calOpen: false,       // Today's pull-down month calendar
    statsPeriod: 'week', // Stats tab: one of PERIODS in pulseLogic.js
    statsMore: false,     // Stats › Workouts: "More stats" open
    statsEx: null,        // Stats › Workouts: exercise on the progress chart
    insightIdx: 0,        // Stats: insight card position
    detailMonth: null,
    habitsReorder: false,
    showArchived: false,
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
  afterCheer: (fn) => setTimeout(fn, 50),
  setDate: () => {},
  rerender: () => {},
  rebuildNav: () => {},
};
