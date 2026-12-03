# Backlog

Ideas waiting to be built. Newest at the bottom. Items move to "Done" once shipped; after each release only the Open items and that release's items are kept (git history has the rest).

## Open

### 122. Sign-out Remove: close the last re-check window (QA low, found in 1.31.1 review)
- In `signOut({ remove })` (js/sync.js `finish`), `removeBlocker()` runs before `stopFiles`, the logout call, `clearShadows`/`clearKeys`, and `removeProfileLocal`/`deleteProfileFiles` run after the lock is released: an edit or photo added in another tab in that window is removed unchecked. Existed before 1.31.1; now reachable with photos. Fix: remove the profiles inside `finish` right after a final re-check (or re-run `unsyncedReport()` there). Also: the in-lock photo check makes a network call while holding the cross-tab lock (up to 90 s per batch); give the check call a shorter timeout.
- Tests: in t45, make the in-lock re-check refuse (e.g. the server stops reporting `fA1` after `checkRemove` passed): `signOut({ remove: true })` → `ok: false` and the photo still on the device. t58: a seen version newer than the app (downgrade) shows no tour.

### 111. Deeper test dedupe (follow-up to #110, user wants a clearly smaller set)
- #110 merged 75 → 66 suites without deleting any assertion. Still to do: remove assertions that duplicate each other across the larger suites (Bible, workouts, sync, settings) and merge larger flows where it doesn't hurt parallel speed. Keep every still-meaningful check; report suites/checks/time before and after.

### 102. What's new and welcome tour on a demo copy, shown by Tooz (1.28.0, reverted in 1.28.1)
- Built on branch `claude/whats-new-demo` (demo mode, the shared tour viewer, Tooz demo pages, welcome tour; tests t77–t79) and released as 1.28.0 on 2026-12-02. The user tried it and asked to cancel and revert: **1.28.1 restores 1.27.0's code exactly** (only the version and an empty 1.28.1 release entry differ). The work stays on the branch if it is picked up again.
- 1.28.2 then removed Tooz altogether; t58/t62 updated for 1.28.2.

## Done

### Release 1.31.0 – Done – workout logging & stats overhaul (user request 2026-12-03; decisions below are the user's)
Build as one release, items #112–#119. Options were proposed per CLAUDE.md; the user's picks are recorded in each item.

### 121. Bug: Remove from this device always refused when photos were on the device – Done 1.31.1
- signOut({ remove }) re-checks under its lock after setting `signingOut`, and `fileContext()`/`fileAlive()` refused while signing out, so `unsyncedPhotos()` couldn't ask the server and counted every local photo as pending. Fix: a read-only `check` context (`fileContext({ check: true })`) that survives `signingOut`. Test: t45 section G (real `signOut({ remove: true })` with downloaded photos).

### 112. Bug: a workout that checks a linked habit records no completion time – Done 1.31.0
- `syncHabitLink` (js/workouts.js) sets `logs[date]` but no `hb.doneAt[date]`. Record the time (Date.now()) like a manual check, so it shows in the Completed history etc. Removing the auto-check already deletes doneAt.

### 113. Habits insight carousel redesign (Stats › Habits) – Done 1.31.0
- Auto-advances every ~5 s, animating out/in; swipe left/right goes forward/back manually (restart the 5 s timer after a swipe; pause while the page/tab is hidden; respect prefers-reduced-motion: no motion, but still advances). Loops.
- More custom cards: each insight type gets its own custom illustration (inline SVG, app colours, light + dark). Shorter card (less height). **Remove the dots.** Keep it accessible (aria-roledescription carousel, live region off while auto-rotating, a keyboard way to move).

### 114. Workouts tab: category tabs + exercise tile grid; exercise screen order; history wording – Done 1.31.0
- Remove all filter pills (type pills and exercise chips). Instead, tabs across the top: **All** + one per category (Strength · Bodyweight · Cardio) **only for categories with at least one entry** (#6 below). Tabs fit across the screen; if they don't fit they wrap to further rows, every row the same full width (equal-width tabs per row).
- Below the tabs: the exercises (All = every category, grouped or mixed; a category = only its exercises). **User's pick: 2-column tile grid**: each tile has the type icon, exercise name, last session ("235 lbs · 3×5 · 2 days ago") and a gold trophy if its newest session set a current PR. Most recently trained first. Tapping a tile opens that exercise's screen (`#exercise/<id>`).
- Exercise screen: the most recent logged workout for that exercise sits at the very top. The history list is labelled **"Workout history"**. Trophies for PRs that were later beaten are **outline only**; only current PRs are filled/coloured.
- (#6) A category with no entries appears nowhere: not in tabs, stats tabs, or filters.

### 115. Stats › Workouts: "PRs" card – Done 1.31.0
- The Progress card is renamed **PRs**. Remove its Recent/A–Z sorting control; instead tabs **Strength (default) · Bodyweight · Cardio**, only categories with data shown.
- Strength: columns = each tracked Best N×M first (by sets, then reps), **1RM as the last column**. Exercises can be **dragged to rearrange** (order saved in the profile so it syncs; new exercises go at the end; long-press/drag handle that works on iPhone touch; keyboard alternative).
- Bodyweight: its existing bests (most reps day/week/month/year, longest hold). Cardio: best time for each tracked distance (#117).
- Remove the **Recent records** card.

### 116. PR celebration animation – Done 1.31.0
- When a logged workout sets a PR, play a celebration. **User's pick: "Plates slam on the bar"**: reuses the Start-workout barbell art (#119): plates slam onto the bar for the new PR weight, the bar flexes, then a "PR" stamp hits, with the record(s) named (old → new). Cardio: finish-line tape snaps; bodyweight: a rep counter flips. ~3 s, tap to dismiss; reduced-motion → a static card. Replaces the 🏆 toast for that save (keep Undo reachable).

### 117. Cardio records: best time per distance; drop marathons from settings – Done 1.31.0
- Remove Half marathon and Marathon from Settings › Workouts distance options (and from the defaults). Existing stored prefs that include them: drop them on read (no data is lost; workouts stay). Cardio PRs = best time for each tracked distance.

### 118. Strength log form: work weight/sets/reps prefill, 5-lb steps, failed reps – Done 1.31.0
- Logging a strength workout asks for the **work sets × reps** (easy quick picks such as 3×5, 5×5 from the tracked bests, but freely adjustable) and the **weight**. The weight is prefilled from the **last successful** workout for that exercise **at that sets × reps** (e.g. pick 3×5 → last successful 3×5 was 200 lbs → 200 shown). Weight adjusts only in steps of 5 (lbs; kg profiles: 2.5 kg).
- **Failures:** a "Completed all reps" switch (on by default); off → "Reps completed: N of total" stepper (e.g. 14 of 15, or 7 of 15 = failed on the 8th). Stored on the entry (new optional field; schema migration/normalize + import validation + sync must accept it; old entries = success).
- Failed workouts never count toward sets × reps PRs, **but** a failed workout with ≥ 1 completed rep whose weight beats the current 1RM counts as the 1RM PR.

### 119. Start vs Log; full-screen active workout (strength only) – Done 1.31.0
- Quick-add "Workout" and the Workouts tab "+" offer a choice: **Start a workout** or **Log a workout**. Exercise screen: "Log [exercise]" splits into **Start [exercise]** and **Log [exercise]**. **User's pick: Start is for strength exercises only** (bodyweight/cardio keep only Log; quick-add Start lists strength exercises).
- Start → pick target work sets × reps and weight (5-lb steps). After sets × reps are chosen, show **Previous** (last attempted/successful weight at that sets × reps) and **Best** (best successful weight at it), when they exist. Then **Start workout**.
- Full-screen workout screen: keeps the screen on (Screen Wake Lock, re-acquired on visibilitychange); timer counting up from 0:00; most prominent: a high-quality illustration of one end of a 45-lb barbell (switch to 35-lb, remembered per exercise; kg profiles 20/15 kg) loaded with coloured, numbered plates animated on/off as the weight changes. Plates per side: 45, 25, 10, 5, 2.5 lb (kg: 20, 10, 5, 2.5, 1.25).
- Walks through warm-ups to work sets: shows the current set's weight and reps; swipe for next/previous set; a "Skip to work sets" button. Work sets have a counter starting at 1 with − / + buttons.
- Sticky bottom: **Pause workout** (bottom left) returns to the app and shows a sticky, prominent-colour banner at the top of the app, "Return to active [exercise] workout", which reopens the screen; **Complete workout** (bottom right) opens the log form prefilled with sets, reps and weight (and date today). The active workout survives app reloads (stored per profile on the device; not synced). Timer keeps counting while paused-to-app (it measures the workout's elapsed time).
- **Warm-up rules:** first two warm-ups = bar only (deadlift, i.e. name contains "deadlift": 135 on the 45-lb bar / 105 on the 35-lb bar; if the work weight is ≤ that start, start at the bar). All weights in steps of 5. Warm-ups must rise by ≥ 5 (e.g. work 50 on a 45 bar → just the two bar sets, then work sets). Max jump between consecutive sets 90 lbs. **User's pick: aim for 5 warm-ups**: bar, bar, then 3 steps as even as possible (rounded to 5) to the work weight; more steps only if the 90-lb cap requires; fewer if the gap is too small for 5-lb rises. Reps: ≥ 5 warm-ups → last warm-up 2 reps, the one before 4, all earlier 5; exactly 4 warm-ups → last 3, the rest 5; < 4 → all 5. Examples: squat 235 → 45×5, 45×5, 95×5, 140×4, 190×2 → 235; deadlift 315 → 135×5, 135×5, 180×5, 225×4, 270×2 → 315.


### 120. Bug: a no-goal habit showed "N left this week" – Done 1.31.0
- A habit switched from X/week to No goal keeps its stored schedule (restored if the goal is switched back), but `isWeekly` and the push reminder rules now ignore it. Test: t85 F.

