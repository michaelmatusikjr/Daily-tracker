# Backlog

Ideas waiting to be built. Newest at the bottom. Items move to "Done" once shipped; after each release only the Open items and that release's items are kept (git history has the rest).

## Open

<!-- Closed without building (user, 2026-12-07): #102 (demo tour; the work stays on branch claude/whats-new-demo), #143 (pre-migration stash fill), #144 (second-tab key restart hardening), and the legacy salt code removal from #148. -->

### 148. Push notification "Approve a new device?" (on hold, user 2026-12-07)
- For the device-approval flow (SYNC.md › Approve from another device): notify the signed-in devices when a new device asks to be let in. On hold until the user asks for it.

## Done

### 111. Deeper test dedupe – Done (test-only, no version)
- 79 → 60 suites (19 merged into 15 files; 3 of those had 0 checks), assertions 2999 → 2982 (17 duplicate checks removed), full run 945 s → 939 s (4 at a time; wall time is bound by sleeps and the t49/t88/t43/t64/t68 account suites, which were left alone as data-safety/sync). t1, t4 and nullcheck now print FAIL on errors instead of only logging them.

### Release 1.35.0 – Done – workouts (user decisions in #145–#147)

### 145. Active workout: one arrow + "Scoreboard" set readout (user picked mockup B, 2026-12-07) – Done 1.35.0
- Every set is one step (warm-ups from the plan, then each work set). The −/+ counter, the arrow pair and the pips go; a scoreboard (SET | WEIGHT | REPS columns, no card box) and one full-width "Next set ›" button ("Last set", disabled, on the last one) replace them. "Skip to work sets" and "Add warm-up sets" stay.
- Review: swipe right / ArrowLeft shows the previous step without resetting anything; a pill "Warm-up 2 took 0:42" with "Back to current"; Next steps forward until back at the current step.
- A second, smaller line under the workout timer shows the elapsed time of the current step ("Set 2 · 0:15"), also while reviewing. Mockup: option B.

### 146. Set times: each step records how long it took – Done 1.35.0 (schema 18)
- Active state gains `cur`, `view`, `stepStart`, `times` ({ w, wt, r, s } per completed step; skipped warm-ups `skip: true`). Complete saves them on the workout as `setTimes` (max 60); editing keeps them; hand-logged workouts have none. Workout history rows show "Warm-ups 0:42 · 0:38 · Sets 1:10 · 1:25" and the total. SCHEMA_VERSION 17 → 18 (no-op migration; older apps pause syncing instead of dropping the field).

### 147. Workouts tab: Exercises / History switch (user picked this option) – Done 1.35.0
- Segmented switch (remembered per device). History: every workout, newest first, month headings, `entryRow` rows, lazy load 30 at a time, date-range chips (All, 30 days, 90 days, This year, Custom), count line, category tabs also filter.
