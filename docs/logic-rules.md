# Logic rules

The rules behind the pure logic modules, moved out of their code comments (Release 2 comment trim). Open the section for the file you touch. The tests in `tests/unit/` and the browser suites check these rules.

## Barbell (js/barbell.js; BACKLOG #119, #135, #136)

- Pounds: bar 45 (or 35), plates 45 · 25 · 10 · 5 · 2.5, steps of 5, warm-up jumps up to 90.
- Kilograms: bar 20 (or 15), plates 20 · 10 · 5 · 2.5 · 1.25, steps of 2.5, jumps up to 40.
- Plate colours are the same for both units. Rounding to the unit's step: halves go up (92.5 → 95).
- Plates per side, heaviest first: `[{ w, color, n }]` (n = index into the unit's plate list, for the colour). `rest` is what the plates cannot make up (a weight that isn't a multiple of the smallest plate × 2).
- Warm-up plan (`[{ weight, reps }]`): the first two warm-ups are the bar (a deadlift starts at 135 on the 45 bar / 105 on the 35 bar; if the work weight isn't above that, at the bar). Then, aiming for 5 warm-ups in all, 3 steps as even as possible (rounded to the unit's step) up to the work weight; fewer when the gap is too small for rises of a full step (at most gap/step − 1 steps), more only when the biggest jump (90 lb / 40 kg) needs it. Rounding can push a jump over the limit (add steps) or a rise below one step (drop steps). Lifting the bar itself needs no warm-up; less than one step to the work weight gives just the two start sets; an absurd weight gives no plan.
- Reps: 5 warm-ups or more → the last 2 reps, the one before 4, the rest 5; exactly 4 → the last 3, the rest 5; fewer → all 5.
- Bigger plates (#136): for each warm-up after the two start sets, the weights within ±10 lb (±5 kg) of the calculated one are considered and the one needing the fewest plates per side wins (ties: the closer to the calculated weight, then the lighter). Every set stays at least one step above the already-chosen previous set and one step below the next calculated set (the work weight for the last), and within the biggest jump. When nothing qualifies, or the result would break a rule, the calculated weights stay. Work sets never change.
- Implements without a plan of their own (dumbbell, kettlebell, machine / cable; #135), on request: one or two lighter sets at about 50% and 75% of the work weight, rounded down to the unit's step. A light work weight (20 lb / 10 kg or less) gets just the 50% set. The 50% set is 5 reps, the 75% set 3 (a lone set 5).

## Bible reading plan (js/bibleLogic.js; BACKLOG #75, #92, #101)

- Progress `prog`: `{ [plan day 1 to the plan's length]: [date|null per reading] }`, the calendar day each reading was ticked (null = not read). Ticks are stored per row: one row per chapter ("Genesis 1", "Genesis 2"…), a verse-range reading stays one row (#92). A plan day is complete when every one of its rows is ticked; it was finished on its latest tick.
- Plan lengths: 365, or 90 for Bible in 90 days; an unknown plan uses the longest (365), which is also the cap for stored plan days, so switching plans never drops ticks. Stored ticks are padded to the reading count, never cut.
- Before 1.25.0 (schema 12) ticks were per passage ("Gen 1–3" = one tick): a ticked passage ticks all its chapters, an unticked one none; ticks beyond the plan's passages are kept after the rows.
- The plan day scheduled for calendar day k: day 1 on the start date (0 or less before it). The first unfinished plan day is 366 once all are done.
- Done on day k: mode `any`: any reading ticked that day; `plan`: a whole plan day finished that day. The habit's log follows the ticks.
- "Behind": reading one plan day per calendar day ends the plan on start + (length − 1) days. With C = whole days read from the start and S = the plan day scheduled for day k, the end date is start + (length − 1) + delta, where delta = S − C − (a whole plan day was finished on k ? 0 : 1). Today's own reading counts only when a whole plan day was finished today (a partial day, even in `any` mode, is not yet). delta > 0: that many days behind; < 0: ahead. Before the start date nothing is due: reading ahead is simply "days ahead". Text: "1 day behind" / "3 days behind" / "" on time.
- A plan habit is a plain habit before its plan's start date (or `from`, the day a picked-up plan comes back) and from the day after its plan was finished; in between the plan button replaces its circle.
- Plan runs (#101): the current run is `habit.bible` (`{ plan, start, mode, run }`) with its ticks in `state.bible[hid]`; ended ones are listed in `habit.bibleHistory` (`{ run, plan, start, mode, end, finished }`) with their ticks in `state.bibleRuns[hid][run]`. Picking up an ended run moves its start date so its first unread plan day is due on the chosen day. Starting plan P offers to pick up only the most recent run of P, when it isn't finished and has ticks (the current run, being ended now, is the most recent of all); with no run of P, the most recent run whose plan isn't known (1.24–1.25 leftover per-passage ticks, `{ legacy }`) is offered and read with P. Ended runs keep the days they counted as done (by their own plan and mode; a run with no known plan: every day it has a tick on); syncing the current run's log never clears them.
- Name detection: "Bible reading", "Read the Bible", "Bible study", "Scripture", "Time in the Word"….

## Task completion and ordering (js/actions.js; BACKLOG #72, #73, #101, #106)

- Finished late (#73): a task is completed on the day it is actually finished, keeping its due date. One-off: done with `doneOn` = today, so its own day still shows it not done and today counts it. Repeating: the occurrence stays not done; a done one-off copy dated today (`lateOf` = the occurrence) carries the completion, with a deterministic id so two devices write one record. Un-checking or deleting the copy removes it.
- Done early (Today's "Future tasks"): one-off: done and moved to today. Repeating: occurrence `k` is consumed with an exception (never shown on its day, skipped by the push server's rules) and a completed copy dated today carries it.
- A past day completed on time: un-check is undoable, and re-checking it in the same session restores the original completion (history is never rewritten by un-check + re-check).
- `todayOrder` is one global number per item, but each day shows a subset: a drag merges that day's order into the global sequence (visible items reuse their slots in their new order) instead of renumbering only the visible ones.
- Reading plans: starting a plan ends the current run first (kept in Past plans); changing plan settings keeps the ticks and the log follows the new mode; a log sync changes only the days touched and never clears a day an ended run ticked; Undo never drops ticks.
- Workout → habit links (#106): a habit is on one line only; taking it off removes only the checks a workout made (manual checks stay).
- Undo of a delete puts back only what was removed (re-found by id), never a whole old list, so edits that arrived meanwhile are kept.

## Workout records and times (js/workouts.js; BACKLOG #104, #106, #114, #117, #118, #135)

- Records come from an exercise's full history, walked in order, so edits and deletes are always reflected. An entry is a record when a value beats the best before it. The very first entry is never a record (the first sets × reps best counts once there are earlier entries); period totals (week/month/year) need an earlier period to beat. Values are compared in the display unit after display rounding, so converted values tie instead of winning.
- Strength: the 1-rep max (heaviest weight for ≥ 1 rep) and `NxM` bests (heaviest weight for ≥ N sets of ≥ M reps at one weight on a day, summed across that day's lines and entries). Sets group by the stored weight in kg (225 lb and 102.06 kg combine). A failed attempt (#118, `repsDone` < planned) counts only toward the 1-rep max. Bodyweight: most reps in a day / week / month / year, longest hold. Cardio: fastest time at each tracked distance (a logged distance within ±2%, no pro-rating) and farthest distance in each tracked time.
- When one entry sets several records: 3×5 before 1RM; year, month, week, day, hold; cardio: longest distance first. The newest entry that set a kind holds it; earlier holders were beaten (#114).
- Record settings: a distance list that is still an untouched default is shown as the default for the profile's distance unit, also after switching units (#104); nothing is stored for that, so no sync record changes until the list is edited.
- Time box: "90s", "45m", "1h15m", "25m30s"; a plain number is minutes for cardio, seconds for strength; "a:bb" is m:ss for strength, and for cardio m:ss when a ≥ 6, h:mm when a ≤ 5 (`flip` swaps an ambiguous reading); "a:bb:cc" is h:mm:ss.
- Habit link (#106): a workout checks every habit whose line includes its type and marks the day "auto"; when none remains, a habit is unchecked only if the link checked it. Never future days or manual checks; done wins over "missed".
