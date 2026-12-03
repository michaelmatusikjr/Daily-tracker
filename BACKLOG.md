# Backlog

Ideas waiting to be built. Newest at the bottom. Items move to "Done" once shipped; after each release only the Open items and that release's items are kept (git history has the rest).

## Open

### Release 1.31.0 – workout logging & stats overhaul (user request 2026-12-03; decisions below are the user's)
Build as one release, items #112–#119. Options were proposed per CLAUDE.md; the user's picks are recorded in each item.

### 112. Bug: a workout that checks a linked habit records no completion time
- `syncHabitLink` (js/workouts.js) sets `logs[date]` but no `hb.doneAt[date]`. Record the time (Date.now()) like a manual check, so it shows in the Completed history etc. Removing the auto-check already deletes doneAt.

### 113. Habits insight carousel redesign (Stats › Habits)
- Auto-advances every ~5 s, animating out/in; swipe left/right goes forward/back manually (restart the 5 s timer after a swipe; pause while the page/tab is hidden; respect prefers-reduced-motion: no motion, but still advances). Loops.
- More custom cards: each insight type gets its own custom illustration (inline SVG, app colours, light + dark). Shorter card (less height). **Remove the dots.** Keep it accessible (aria-roledescription carousel, live region off while auto-rotating, a keyboard way to move).

### 114. Workouts tab: category tabs + exercise tile grid; exercise screen order; history wording
- Remove all filter pills (type pills and exercise chips). Instead, tabs across the top: **All** + one per category (Strength · Bodyweight · Cardio) **only for categories with at least one entry** (#6 below). Tabs fit across the screen; if they don't fit they wrap to further rows, every row the same full width (equal-width tabs per row).
- Below the tabs: the exercises (All = every category, grouped or mixed; a category = only its exercises). **User's pick: 2-column tile grid**: each tile has the type icon, exercise name, last session ("235 lbs · 3×5 · 2 days ago") and a gold trophy if its newest session set a current PR. Most recently trained first. Tapping a tile opens that exercise's screen (`#exercise/<id>`).
- Exercise screen: the most recent logged workout for that exercise sits at the very top. The history list is labelled **"Workout history"**. Trophies for PRs that were later beaten are **outline only**; only current PRs are filled/coloured.
- (#6) A category with no entries appears nowhere: not in tabs, stats tabs, or filters.

### 115. Stats › Workouts: "PRs" card
- The Progress card is renamed **PRs**. Remove its Recent/A–Z sorting control; instead tabs **Strength (default) · Bodyweight · Cardio**, only categories with data shown.
- Strength: columns = each tracked Best N×M first (by sets, then reps), **1RM as the last column**. Exercises can be **dragged to rearrange** (order saved in the profile so it syncs; new exercises go at the end; long-press/drag handle that works on iPhone touch; keyboard alternative).
- Bodyweight: its existing bests (most reps day/week/month/year, longest hold). Cardio: best time for each tracked distance (#117).
- Remove the **Recent records** card.

### 116. PR celebration animation
- When a logged workout sets a PR, play a celebration. **User's pick: "Plates slam on the bar"**: reuses the Start-workout barbell art (#119): plates slam onto the bar for the new PR weight, the bar flexes, then a "PR" stamp hits, with the record(s) named (old → new). Cardio: finish-line tape snaps; bodyweight: a rep counter flips. ~3 s, tap to dismiss; reduced-motion → a static card. Replaces the 🏆 toast for that save (keep Undo reachable).

### 117. Cardio records: best time per distance; drop marathons from settings
- Remove Half marathon and Marathon from Settings › Workouts distance options (and from the defaults). Existing stored prefs that include them: drop them on read (no data is lost; workouts stay). Cardio PRs = best time for each tracked distance.

### 118. Strength log form: work weight/sets/reps prefill, 5-lb steps, failed reps
- Logging a strength workout asks for the **work sets × reps** (easy quick picks such as 3×5, 5×5 from the tracked bests, but freely adjustable) and the **weight**. The weight is prefilled from the **last successful** workout for that exercise **at that sets × reps** (e.g. pick 3×5 → last successful 3×5 was 200 lbs → 200 shown). Weight adjusts only in steps of 5 (lbs; kg profiles: 2.5 kg).
- **Failures:** a "Completed all reps" switch (on by default); off → "Reps completed: N of total" stepper (e.g. 14 of 15, or 7 of 15 = failed on the 8th). Stored on the entry (new optional field; schema migration/normalize + import validation + sync must accept it; old entries = success).
- Failed workouts never count toward sets × reps PRs, **but** a failed workout with ≥ 1 completed rep whose weight beats the current 1RM counts as the 1RM PR.

### 119. Start vs Log; full-screen active workout (strength only)
- Quick-add "Workout" and the Workouts tab "+" offer a choice: **Start a workout** or **Log a workout**. Exercise screen: "Log [exercise]" splits into **Start [exercise]** and **Log [exercise]**. **User's pick: Start is for strength exercises only** (bodyweight/cardio keep only Log; quick-add Start lists strength exercises).
- Start → pick target work sets × reps and weight (5-lb steps). After sets × reps are chosen, show **Previous** (last attempted/successful weight at that sets × reps) and **Best** (best successful weight at it), when they exist. Then **Start workout**.
- Full-screen workout screen: keeps the screen on (Screen Wake Lock, re-acquired on visibilitychange); timer counting up from 0:00; most prominent: a high-quality illustration of one end of a 45-lb barbell (switch to 35-lb, remembered per exercise; kg profiles 20/15 kg) loaded with coloured, numbered plates animated on/off as the weight changes. Plates per side: 45, 25, 10, 5, 2.5 lb (kg: 20, 10, 5, 2.5, 1.25).
- Walks through warm-ups to work sets: shows the current set's weight and reps; swipe for next/previous set; a "Skip to work sets" button. Work sets have a counter starting at 1 with − / + buttons.
- Sticky bottom: **Pause workout** (bottom left) returns to the app and shows a sticky, prominent-colour banner at the top of the app, "Return to active [exercise] workout", which reopens the screen; **Complete workout** (bottom right) opens the log form prefilled with sets, reps and weight (and date today). The active workout survives app reloads (stored per profile on the device; not synced). Timer keeps counting while paused-to-app (it measures the workout's elapsed time).
- **Warm-up rules:** first two warm-ups = bar only (deadlift, i.e. name contains "deadlift": 135 on the 45-lb bar / 105 on the 35-lb bar; if the work weight is ≤ that start, start at the bar). All weights in steps of 5. Warm-ups must rise by ≥ 5 (e.g. work 50 on a 45 bar → just the two bar sets, then work sets). Max jump between consecutive sets 90 lbs. **User's pick: aim for 5 warm-ups**: bar, bar, then 3 steps as even as possible (rounded to 5) to the work weight; more steps only if the 90-lb cap requires; fewer if the gap is too small for 5-lb rises. Reps: ≥ 5 warm-ups → last warm-up 2 reps, the one before 4, all earlier 5; exactly 4 warm-ups → last 3, the rest 5; < 4 → all 5. Examples: squat 235 → 45×5, 45×5, 95×5, 140×4, 190×2 → 235; deadlift 315 → 135×5, 135×5, 180×5, 225×4, 270×2 → 315.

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
