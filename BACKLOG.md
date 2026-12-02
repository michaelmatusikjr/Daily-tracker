# Backlog

Ideas waiting to be built. Newest at the bottom. Items move to "Done" once shipped; after each release only the Open items and that release's items are kept (git history has the rest).

## Open

### 111. Deeper test dedupe (follow-up to #110, user wants a clearly smaller set)
- #110 merged 75 → 66 suites without deleting any assertion. Still to do: remove assertions that duplicate each other across the larger suites (Bible, workouts, sync, settings) and merge larger flows where it doesn't hurt parallel speed. Keep every still-meaningful check; report suites/checks/time before and after.

### 102. What's new and welcome tour on a demo copy, shown by Tooz (1.28.0, reverted in 1.28.1)
- Built on branch `claude/whats-new-demo` (demo mode, the shared tour viewer, Tooz demo pages, welcome tour; tests t77–t79) and released as 1.28.0 on 2026-12-02. The user tried it and asked to cancel and revert: **1.28.1 restores 1.27.0's code exactly** (only the version and an empty 1.28.1 release entry differ). The work stays on the branch if it is picked up again.
- 1.28.2 then removed Tooz altogether; t58/t62 updated for 1.28.2.

## Done

### 103. Stats tab – Done 1.30.0 (decided 2026-12-02)
- **What:** new bottom tab **Stats** (Today · Habits · Workouts · Stats · Journal) with a segmented switcher (Overview · Habits · Workouts · Journal; swipe left/right changes section, not on the insight carousel). It replaces Habits › Stats, Workouts › Stats, Journal › Stats and the profile-menu Stats page (`js/views/allStats.js` removed; no data or schema change). Code: `js/views/stats.js`, `js/statsLogic.js` (tiles, insights, 12-week grids, sleep vs day), `js/views/habitStats.js`, `js/views/workouts.js` (`workoutStatsPanel`), `js/views/journalStats.js`.
- **Overview:** 3 tiles that each open their section. Habits: completion % over the last 30 days (no-goal habits left out; a weekly habit counts once per week; a count habit only when fully complete). Workouts: workout days in the last 30 days. Journal: days journaled of the last 30 (or of the days since the first entry if fewer); **hidden** with no entry in the last 30 days.
- **Habits:** insight carousel (one at a time, animated, swipeable; dots; best/worst day, most consistent, slipping, most improved, streak at risk, near a record, milestones, perfect days, habit pairs, weekly-goal pace; only those with enough data), per-habit 30-day + all-time bars, no-goal totals and runs, a 12-week grid with best streak per habit.
- **Workouts:** progress chart (exercise chips, records marked) and the progress table (1RM + one "Best N×M" column per tracked sets × reps, as in 1.29.0) up front; workout days, cardio time/distance, type split and recent records behind **More stats**.
- **Journal:** sleep last 14 days (tap a bar for that night), "Sleep vs your day" (e.g. after 4★+ nights you finish X% more habits), journaling streaks, days journaled. The sleep reminder opens Stats › Journal.
- **Standing decisions kept from older entries:** no-goal habits have no target, streak, rate or percentage (only totals and runs); the old general stats (today's %, 7/30-day chart, task counts) and Today's progress ring stay removed; weekly habits are judged by their weekly target (first partial week counts like any other).
- **Tests:** `tests/t80.js` (tab, switcher + swipe, overview tile rules, carousel, grids, workouts columns + More stats, journal, old entry points gone); t10, t14, t18, t19, t20, t21, t31, t34, t52, t58, t62, t66, t69 updated.
