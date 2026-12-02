# Backlog

Ideas waiting to be built. Newest at the bottom. Items move to "Done" once shipped.

## Release plan (2026-11-30) – complete
Feedback round closed 2026-12-01: releases 1–6 shipped as v1.20.0–v1.25.0 (all items below are in Done). Next round: new plan here.
One builder per release (sonnet); one opus QA per release that needs it; mockups (one page, made directly) before releases 2–5.
1. **Quick fixes** (no QA, suites + screenshots): 48, 52, 54, 58, 59, 61, 62, 63, 64, 65, 71, 74, plus **76** (What's new tour, sonnet).
2. **Today and habit logic** (QA): 47, 72, 73, 67. Mockup: 47/72.
3. **Look and feel** (no QA, screenshots): 49, 50, 56, 57, 66, 60 + 70. Mockup: 57, 66 prototype.
4. **Settings and accounts** (QA): 51, 55 (profile delete exists; surface it in Settings), 46, 68, 69. Mockup: 51, 46.
5. **New tracking** (QA): 53, 75, 83, 84, 85, 86, 87. Mockup: 53, 75, 83, 85.
6. **Face ID first** (QA): 88, 89, 90, 91, 92.

### Release 1 build instructions (for the builder)
Written 2026-11-30 by the investigator. Do the edits exactly as listed; no design decisions are left. Work on the feature branch. Run only the suites named in "Tests" (via `tests/run-all.sh t5 t16 ...`), then report. Line numbers are for v1.19.0 and may drift a few lines.

**0. Version bump:** `sw.js` line 3 `const VERSION = '1.19.0'` and `js/store.js` line 5 `APP_VERSION = '1.19.0'` both become `'1.20.0'`. No new app files, so no precache change. Nothing in tests/server contains "1.19.0".

**48. Dropdowns don't close after choosing** (cause not reproducible here: iOS keeps the native picker open when the change handler re-renders and replaces the `<select>`; the fix is to blur the select before the handler runs).
- Every `<select>` in the app (all need the fix): `js/views/settings.js` `swipeSel` (4 swipe-action selects, `.swipe-select`), `habitSel` (workout habit), `warnSel` (`#set-habit-warn`); `js/account.js` ~line 921 `select.hh-mine`; `js/forms.js` helper `select()` (line 88) used for task duration, task reminder, recurrence, habit warn. There are no other `<select>` elements and no custom dropdowns. Action menus (`showMenu` in `js/itemMenu.js`, the weather location menu in `js/weatherUi.js`) already close themselves on choose; leave them.
- Single edit covering all of them: in `js/app.js`, next to `initNoZoom(); initKeyboard();` (line ~327) add:
```js
// A native <select> keeps its picker open on iOS if the page re-renders while it has focus: blur it first.
document.addEventListener('change', (e) => { if (e.target instanceof HTMLSelectElement) e.target.blur(); }, true);
```
(capture phase on document runs before the select's own `onchange`, so the blur happens before any re-render).
- Verify (t57 K): focus a `.swipe-select`, `selectOption('edit')`, `document.activeElement.tagName !== 'SELECT'` and the setting saved.

**52. Today button collapses an expanded calendar.** `js/views/today.js` `renderToday()`:
- Header chip (line ~169): change `onclick: () => ctx.setDate(today)` to `onclick: () => { ctx.ui.calOpen = false; ctx.setDate(today); }`.
- Calendar's own "Today" chip (`fillCal`, line ~144): change `onToday: () => { ctx.ui.calMonth = monthStart(today); fillCal(); }` to `onToday: () => { ctx.ui.calOpen = false; ctx.ui.calMonth = monthStart(today); ctx.setDate(today); }`. (`ctx.setDate` re-renders Today, and `applyCal()` then collapses it.)
- Verify (t57 H): open calendar, go to another day, click the header Today chip: `.cal-grab[aria-expanded="false"]`, title shows Wed Nov 18; also click month "next" then the `.cal-nav .chip-btn` Today: collapsed.

**54. Welcome-tour habits.** `js/actions.js` `seedExamples()` (line ~563). Replace the `Morning stretch` line with these two (keep the others; put Morning prayer where stretch was and Evening prayer right after "Read 20 minutes"):
```js
{ name: 'Morning prayer', emoji: '🙏', color: '#8b5cf6', goal: { type: 'check', target: 1, unit: '' }, target: '12:00', schedule: { type: 'daily', days: [], times: 3 } },
...
{ name: 'Evening prayer', emoji: '🙏', color: '#6366f1', goal: { type: 'check', target: 1, unit: '' }, target: null, schedule: { type: 'daily', days: [], times: 3 } },
```
No test references "Morning stretch". Verify (t57 A): after `seedExamples()` habits include Morning prayer + Evening prayer, not Morning stretch.

**58. Pull down at top does nothing.** Add to `css/styles.css` (end of file, new block "1.20.0"): `html, body { overscroll-behavior-y: none; }`. (Kills the iOS rubber-band/pull-to-refresh at the top; the week-strip pull-down that opens the calendar is JS and unaffected; sheets already use `overscroll-behavior: contain`.) Verify (t57 I): computed `overscrollBehaviorY === 'none'` on `html`. Can't be seen in headless; iPhone check by the user.

**59. Duplicate time under the title.** Only Today's timed habit rows repeat it (rail shows "by 9:00 AM" and `habit-sub` says "by 9:00 AM" again). `js/views/today.js` `habitRow` (line ~34): `if (hb.target) sub.push(...)` becomes `if (hb.target && !timed) sub.push(...)`. Do NOT change `js/views/habits.js` (cards have no rail) or `taskRow` (already shows duration only when the rail has the time). Update `tests/t29.js` S3 (line 53): `/by 8 AM/.test(floss)` becomes `/by\s*8 AM/.test(floss)` (the rail text is "by8 AM" with no space) and add `&& !/by 8 AM/.test(await p.textContent('ol.timeline .habit-row:has-text("Floss") .sub-text').catch(() => ''))` or simply assert `.habit-row:has-text("Floss") .sub-text` count is 0 or lacks "by". Also check `tests/t6.js` line 32 still passes (it reads `.sub-text` of an untimed weekly habit).

**61. Counted-habit circle fill wrong.** Cause (reproduced with Playwright, 3x screenshot): it is the 7-day week dots on the Habits tab (`.wd.partial .wd-dot`, `css/styles.css` line ~470), not the big ring. The 22px dot has a 2px border and a `conic-gradient` background; by default the gradient is sized to the padding box but painted under the border (background-origin padding-box, clip border-box), so it tiles into the border strip as rectangular wedges (the "sharp edges outside the circle"), the pie is offset, and the semi-transparent border (`color-mix(... 45%, transparent)`) shows the fill through it (part of the border filled, part dim). Fix, tested: replace the whole `.wd.partial .wd-dot { ... }` rule with
```css
.wd.partial .wd-dot {
  border-color: color-mix(in srgb, var(--c) 45%, var(--surface)); /* opaque, so the pie never shows through the ring */
  background: conic-gradient(var(--c) calc(var(--p) * 360deg), transparent 0) border-box; /* origin + clip = border box: centred, no tiling into the border */
}
```
Result in the test render: uniform light ring, clean pie slice inside, no corners. Verify (t57 C): computed `backgroundOrigin` and `backgroundClip` of `.wd.partial .wd-dot` are `border-box`; screenshot with `SHOTS`. Dark mode needs no change (`--surface` is themed). The ring on the big/small circles (`ring()` in `js/ui.js`) is fine, leave it.

**62. Stray dash on first tap of a counted habit.** Cause: it is the "−" remove-one button (`iconBtn('minus', ..., 'minus-btn')`) that is only rendered when the count is above 0, so the first tap makes a bare dash pop in left of the circle (it also shifts the layout). Seen in the 3x screenshots on Today and the Habits cards; on the habit detail it sits left of the large 76px circle. Fix (decided: remove it; − is still available by long-press on the counter pad, the "Remove one" item menu, ArrowDown/minus keys):
- `js/views/today.js` line ~44: delete the `hb.goal.type === 'count' && v > 0 && k <= today ? iconBtn('minus', ...) : null,` line.
- `js/views/habits.js` line ~68: delete the same `iconBtn('minus' ...)` line in `.habit-actions`.
- `js/views/habitDetail.js` line ~45: remove the minus `iconBtn(...)` argument (keep what precedes it; check the surrounding `h(...)` call still has valid arguments).
- Remove now-unused imports (`iconBtn`, `bumpHabit`) from a file only if nothing else in it uses them (`grep -n iconBtn file`); `tests/parse-test.mjs` (`t parse`) catches syntax errors.
- CSS: delete `.minus-btn { width: 36px; height: 44px; color: var(--text-3); }` (line ~456).
- Update tests: `tests/t5.js` lines 81-85: replace the minus-button steps with `assert(await p.locator('.habit-row .minus-btn').count() === 0, '20 no stray minus button')`, then `await p.locator('.habit-count').focus(); await p.keyboard.press('ArrowDown');` and keep the assertion that the log is gone (`logs.w['2026-11-10'] === undefined`); the following ArrowUp x2 / ArrowDown line then still yields 1. `tests/t16.js` line ~157 (H4): replace `p.tap('... .minus-btn')` with `p.locator('.habit-row:has-text("Drink water") .habit-count').focus(); await p.keyboard.press('ArrowDown')`, and keep the assertion (value back to 3). `grep -n minus-btn tests/*.js` must be empty afterwards.
- Verify (t57 D): tap a counted habit once on Today, Habits and the detail page: no `.minus-btn` in the DOM; long-press the counter (use `hold` from `tests/h118.js`) then click `.cp-minus` decrements.

**63. Dim checkmark remains after un-completing.** Cause: `.habit-check:hover { color: color-mix(in srgb, var(--c) 50%, transparent) }` (styles.css line ~431). On iPhone `:hover` sticks to the last tapped button, so after un-completing, the check icon (`color: transparent` normally) stays dim. Fix:
1. Wrap the two hover rules in `@media (hover: hover) { ... }`: `.habit-check:hover {...}` and `.habit-check:disabled:hover {...}` (keep their content).
2. Animate the check out on un-complete: in `js/actions.js` `setHabitValue` (line ~358 block): after `if (nowDone && !wasDone) {...} else haptic(6);` change to `else { haptic(6); if (wasDone && !nowDone) ctx.anim.add('u-' + id); }`. In `toggleTask` (line ~79): `if (!was) ctx.anim.add('t-' + id); else ctx.anim.add('u-' + id);`. In `js/views/widgets.js` `habitControl` check branch add the class `${!done && ctx.anim.has('u-' + hb.id) ? '.uncheck' : ''}` to the button selector; in `taskRow` add `${!done && ctx.anim.has('u-' + t.id) ? '.uncheck' : ''}` to the `habit-check.check` selector. (`ctx.anim` is cleared after each render in app.js, so it plays once.)
3. CSS (new 1.20.0 block): 
```css
.habit-check.uncheck { animation: uncheckFill .3s ease-out; }
.habit-check.uncheck svg { animation: checkOut .3s ease-out forwards; }
@keyframes uncheckFill { from { background: var(--c); border-color: var(--c); } to { background: transparent; } }
@keyframes checkOut { from { opacity: 1; transform: scale(1); color: #fff; } to { opacity: 0; transform: scale(.4); } }
@media (prefers-reduced-motion: reduce) { .habit-check.uncheck, .habit-check.uncheck svg { animation: none; } }
```
(`.habit-check.uncheck` must keep `color: transparent` for the final state; the keyframe `color` on the svg only animates the fading mark. Check the svg uses `currentColor`; if its stroke is not currentColor, drop the `color` line and fade opacity only.)
- Verify (t57 E, in a touch/mobile context so `(hover: hover)` is false): tap a check habit twice; right after the second tap `.habit-check.uncheck` exists; after 600 ms its `svg` computed opacity is `0` (or button `color` is `rgba(0, 0, 0, 0)`).

**64. Habit cards must wrap all fields.** `css/styles.css` lines ~419-421, replace with:
```css
.habit-name { font-weight: 630; overflow-wrap: anywhere; }
.habit-sub { font-size: 12.5px; color: var(--text-3); display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 6px; min-width: 0; }
.sub-text { min-width: 0; overflow-wrap: anywhere; }
```
(i.e. drop `overflow: hidden; text-overflow: ellipsis; white-space: nowrap` from `.habit-name` and `.sub-text`; `.habit-sub` gets `flex-wrap: wrap`.) Leave `.streak { white-space: nowrap }`. Applies to Today rows, Habits cards, archived items. The card bottom row (`.habit-card-bottom`) already has `flex-wrap`. Re-check the Today screenshot at 390px with a very long habit name and unit that no row overflows horizontally. Verify (t57 F): long name + 40-char unit: `.habit-name` and `.sub-text` computed `whiteSpace !== 'nowrap'`, `textOverflow !== 'ellipsis'`, height > 1.6 x line height, `scrollWidth <= clientWidth` of the document. Pattern for the wrap assertion: `tests/t36.js` lines 112-118.

**65. Swipe actions close with any opposite swipe.** `js/rowSwipe.js` `makeSwipeable`:
- Add `wasOpen = false, lastMx = 0` to the `let` list at the top.
- In the `touchstart` handler, after the guard returns and before `active = true` is used: `wasOpen = openRow?.li === li; lastMx = 0;`.
- In `touchmove`, after `const mx = ...`: `lastMx = mx;`.
- In `end()`, right after `active = false;` (after the early-return guard line), insert:
```js
// Row was open and the finger moved back toward the closed side (any distance past the swipe threshold): just close it.
if (wasOpen && ((side === 'right' && lastMx < -START) || (side === 'left' && lastMx > START))) { close(true); return; }
```
(`close()` already clears `openRow`, listeners and the layer; the existing click-swallowing via `dragged`/`swipedAt` still applies.) Verify (t57 G): swipe a task row right by 90 (settles open: transform `translateX(152px)`-ish), then swipe it left by 40: within 400 ms `style.transform` is empty and `.swipe-under` gone; swiping right again 40 on an open row stays open. Re-run `t51`, `t5`.

**71. Sticky tab menu scrolls after overnight.** Cannot be reproduced here; reasoning from code (confidence about 35 percent; the fix is a defensive reset, safe even if the cause differs):
- `.app-head` is `position: sticky; top: 0` inside `.view` in `.main` (with `backdrop-filter`); the bottom `.nav` and `.fab` are `position: fixed`. Both are tied to the layout viewport, so the classic iOS Home Screen failure applies: after the app has been suspended (screen lock, overnight) the visual viewport is left panned or zoomed (a keyboard pan or pinch that was never undone, or a rubber-band overscroll at the top) and sticky/fixed bars no longer look pinned: they travel with the page.
- Nothing in the code resets that state on resume: `js/noZoom.js` safety net runs only on a `visualViewport` `resize` event with `scale > 1.02` (a resume that restores a shifted viewport fires no resize), and `js/keyboard.js` keeps `open`/`savedY`/`kb-open`/`--vv-*` in module state that is only recalculated on focus/resize/scroll events (a stale `open = true` means `kb-open` is never re-applied correctly). The `visibilitychange` handler in `js/app.js` (line ~383) only re-renders (and skips even that if `body.sheet-open` is stuck).
- Likely contributors also fixed here: rubber-banding at the very top (item 58's `overscroll-behavior-y: none` removes it) and a stale `sticky` layer in WebKit (forced by the re-layout below).
Fix (all three parts):
1. `js/keyboard.js`: add module-level `let reset = () => {}; export const resetKeyboardState = () => reset();` and, inside `initKeyboard()` after the `apply`/state helpers, `reset = () => { if (isField(document.activeElement)) return; open = false; savedY = null; root.classList.remove('kb-open'); root.style.removeProperty('--vv-top'); root.style.removeProperty('--vv-h'); };` (must be placed after `const root` and the `let open, savedY` declarations; the early `if (!vv) return;` leaves `reset` as a no-op, fine).
2. `js/noZoom.js`: add `export function resetZoomIfStuck() { const vv = window.visualViewport; if (vv && vv.scale > 1.02 && !document.body.classList.contains('viewer-open') && !document.querySelector('.photo-viewer')) resetZoom(); }`.
3. `js/app.js`: import both (`import { initKeyboard, resetKeyboardState } from './keyboard.js'; import { initNoZoom, resetZoomIfStuck } from './noZoom.js';` - extend the existing import lines), and add above the `visibilitychange` listener:
```js
/** After the app comes back (overnight, screen lock): undo stale viewport/keyboard/scroll-lock state so the sticky header and tab bar stay pinned. */
function resumeSafety() {
  resetKeyboardState();
  resetZoomIfStuck();
  if (!document.querySelector('.sheet-root')) document.body.classList.remove('sheet-open'); // a stuck lock also blocks re-renders
  const head = document.querySelector('.app-head');
  if (head) { head.style.position = 'relative'; void head.offsetHeight; head.style.position = ''; trackHeaderHeight(head); } // forces WebKit to recompute sticky
  const navEl = document.getElementById('nav');
  if (navEl) { navEl.style.display = 'none'; void navEl.offsetHeight; navEl.style.display = ''; } // same for the fixed bar
  window.scrollTo(0, window.scrollY); // drops any horizontal offset, keeps the vertical position
}
```
Call `resumeSafety()` as the first statement of the `visibilitychange` visible branch (before `rollover()`), and also register `window.addEventListener('pageshow', resumeSafety);`. Note `navEl`: `nav` is already a const in app.js (`nav.querySelectorAll`); reuse that variable instead of `getElementById` if it is in scope at that point.
- Verify (t57 L): add `kb-open` to `<html>` and `sheet-open` to `<body>` with no sheet, dispatch `document.dispatchEvent(new Event('visibilitychange'))` (visibility is "visible" in the test), after 300 ms both classes are gone and `.app-head` computed position is `sticky`; scroll the page 300px and assert `.app-head` top is 0.
- Judgement left for the main session: none to code; but tell the user this is a best-effort fix: if it recurs, ask for a screenshot of the header plus `Settings` version, and consider switching `.app-head` to a fixed header with a spacer.

**74. Missed habits show tick marks on habit details.** `js/views/habitDetail.js` (month calendar, lines ~138-141): delete `const missed = ...`, remove `${missed ? '.missed' : ''}` from the class template, and change the aria-label to `` `${fmtDateShort(k)}: ${done ? 'done' : 'not done'}` ``. `css/styles.css`: delete the two rules `.mc-day.missed {...}` and `.mc-day.missed::after {...}` (lines ~1243-1244). Update `tests/t20.js` C1 (line ~160): replace the assertion with `assert(await q.locator('.mc-day.missed').count() === 0 && !(await q.getAttribute('.mc-day:has-text("12")', 'aria-label')).includes('missed'), 'C1 habit month calendar shows no mark for missed days')` (select the Nov 12 day button; Today-section behaviour is unchanged). The Habit data field `missed` and the Today "Missed" section stay as they are.

### New suite tests/t57.js (v1.20.0 checks)
- Copy the harness of `tests/t55.js` (it uses `tests/h118.js`: `base`, `habit`, `task`, `open`, `go`, `swipe`, `hold`, `stored`, `assert`, `finish`; fixed clock Wed 2026-11-18 10:00, viewport 390x844, touch + mobile so `(hover: hover)` is false). Static server is the run-all.sh one on 127.0.0.1:8080. End with `finish('t57')`. Each assertion message starts with a letter code below. If a check needs a different seed, call `open()` again with its own `data` (one browser, new contexts, close each).
- Seed: tasks t1..t3 (Nov 18, t2 with a time '09:00' not needed), habits: `h1` check "Floss" with `target: '08:00'`, `h2` count "Water" (`goal {type:'count', target:3, unit:'glasses'}`), `h3` count with a 60-char name and unit "a very long unit name for wrapping", `h4` check "Stretch"; logs h2 `{[TODAY]:1, '2026-11-17':2}` (partial dots), `h4` log on 2026-11-17 and `missed: {'2026-11-12': true}` on h4.
- A (54): `await import('./js/actions.js')` then `seedExamples()` on a fresh base; names include Morning prayer, Evening prayer, not Morning stretch.
- B (59): Today: `.habit-row.timed:has-text("Floss") .task-time` text contains "by" and `.sub-text` text does not match /by\s*\d/.
- C (61): `#habits`: `.wd.partial .wd-dot` computed `backgroundOrigin` and `backgroundClip` contain `border-box`; with `process.env.SHOTS` save a screenshot.
- D (62): tap `.habit-count` for Water once on Today, `#habits`, `#habit/h2`: `.minus-btn` count 0; `hold(p, '.habit-row:has-text("Water") .habit-count')` opens `.counter-pad`; click `.cp-minus`; stored log decreased.
- E (63): tap `.habit-check` on Stretch twice (Today); right after the second tap `.habit-check.uncheck` exists; after 600 ms its `svg` computed opacity is '0'.
- F (64): long habit name wraps on Today and on `#habits` (see item 64), no horizontal page overflow (`scrollWidth - clientWidth <= 0`).
- G (65): swipe `.task[data-id="t1"] .task-main` by +90 (open), assert it is open (inline transform not empty, `.swipe-under` present); swipe -40 on the same selector; after settle transform empty and `.swipe-under` gone. Then swipe +90, +40 (same direction): stays open.
- H (52): swipe strip down (`swipe(p, '.week-strip', 0, { dy: 70 })`), `ctx.setDate('2026-11-20')` via `import('./js/ctx.js')`, click `.app-head .head-actions .chip-btn:has-text("Today")`: `.cal-grab[aria-expanded="false"]` and `.app-head` lacks `cal-open`. Repeat for the in-calendar chip (open, click `[aria-label="Next month"]`, click `.cal-nav .chip-btn`).
- I (58): `getComputedStyle(document.documentElement).overscrollBehaviorY === 'none'`.
- J (74): `#habit/h4` (Nov 2026 month): no `.mc-day.missed`; the Nov 12 button aria-label has no "missed".
- K (48): `#settings`: focus `.swipe-select[data-side="right"][data-pos="outer"]`, `selectOption('edit')`, activeElement is not a SELECT, `stored().settings.swipe.right.outer === 'edit'`. Same for `#set-habit-warn`.
- L (71): described in item 71 above.
- Register: in `tests/run-all.sh` append ` t57` after `t56` in the default `SUITES=(...)` list (before `nullcheck`).

### Older suites to run/update after Release 1
- Must update (edits described above): `t5` (minus button, step 20), `t16` (H4 minus button), `t20` (C1 missed tick), `t29` (S3 "by 8 AM").
- Likely affected, run them: `t6` (habit-row sub text), `t3`, `t32`, `t36`, `t37` (Today chip and calendar), `t28` (habit card text), `t35`, `t51`, `t52`, `t53`, `t55` (swipe, rows and layout), `t19`, `t33` (settings selects), `t12` or any suite using seeded onboarding (`t5` step 31 checks the example checkbox), `parse`, `nullcheck`. Finally `tests/run-all.sh | tail` once for the whole set (main session).
- Screenshots to eyeball at 390px (SHOTS): Habits tab with partial dots (item 61), Today with a long-named habit (64), a habit mid-uncheck is not needed.

## Open

### 111. Deeper test dedupe (follow-up to #110, user wants a clearly smaller set)
- #110 merged 75 → 66 suites without deleting any assertion. Still to do: remove assertions that duplicate each other across the larger suites (Bible, workouts, sync, settings) and merge larger flows where it doesn't hurt parallel speed. Keep every still-meaningful check; report suites/checks/time before and after.

### 103. Stats tab (decided 2026-12-02, not built yet; mock-up: https://claude.ai/artifact/Fqgrio6qwPzzHZwx99jjke)
- New bottom tab **Stats** between Workouts and Journal: Today · Habits · Workouts · Stats · Journal. It replaces Habits › Stats, Workouts › Stats, Journal › Stats and the profile-menu Stats page.
- Layout chosen: **section switcher**, a segmented bar with Overview · Habits · Workouts · Journal. Swipe left/right to change section (not on the insight carousel).
- **Overview:** 3 headline tiles, each opening its section.
  - Habits: completion % (last 30 days). No-goal habits are left out. A weekly habit counts once per week, complete or not. Count habits count only when fully complete (no partial credit).
  - Workouts: workout days.
  - Journal: days journaled out of the last 30 days (or out of the days since the first journal day, if that is fewer). **Hide the tile** if there are no journal entries in the last 30 days.
- **Habits:** an insight carousel at the top (one concise highlight at a time, animating in and out, swipeable), then the per-habit rate bars (30 days + all time; no-goal habits show totals and runs), then a per-habit 12-week grid with best streak. Approved insights: best day, worst day, most consistent habit (30 days), slipping habit, most improved, streak at risk, near a record, milestones, perfect days, habit pairs, weekly-goal pace.
- **Workouts:** progress charts (records marked) + the Latest 3×5 / Best 3×5 / 1RM table up front. Workout days, cardio time/distance, type split and recent records go behind a **More stats** button.
- **Journal:** sleep for the last 14 days (tap a bar for that night), the "Sleep vs your day" insight (e.g. after 4★+ nights you finish X% more habits), journaling streaks, days journaled.
- Workouts table: follow 1.29.0's progress table (1RM + one 'Best N×M' column per tracked sets×reps), not the mock-up's Latest/Best 3×5 columns. Build as 1.30.0 in a new session; three-options step is already done (section switcher chosen).

### 102. What's new and welcome tour on a demo copy, shown by Tooz (1.28.0, reverted in 1.28.1)
- Built on branch `claude/whats-new-demo` (demo mode, the shared tour viewer, Tooz demo pages, welcome tour; tests t77–t79) and released as 1.28.0 on 2026-12-02. The user tried it and asked to cancel and revert: **1.28.1 restores 1.27.0's code exactly** (only the version and an empty 1.28.1 release entry differ). The work stays on the branch if it is picked up again.
- 1.28.2 then removed Tooz altogether (see #100); t58/t62 updated for 1.28.2.

## Done

### 110. Faster tests (user, 2026-12-02) – Done (tests/docs only, no version bump)
- `tests/run-all.sh` runs 4 suites at once (`JOBS=n`), output in list order; every Miniflare suite got its own port (t41, t48, t60, t63, t70, t76 moved to 8802–8806, 8801, 8803); t4 (patches `sw.js`) runs alone last. Full run 2705 s serial to about 710 s.
- `tests/affected.sh [--run] [ref]` + `tests/test-map.txt` + `tests/.last-pass`: picks the suites affected by changes since the last passing run (see CLAUDE.md › Testing).
- No known-failures list: a failing check is fixed or removed.
- Merged (every check kept, run one after the other in one file): t71 into t32 (weather), t72 into t47 (profile menu / index), t23 into t21 (View task), t24 into t30 (reminder notes), t15 into t14 (workout records), t36 into t35 (header/menu), t50 into t53 (count habits), t55 into t52 (calendar layout), t74 into t73 (Bible plan start). 75 suites became 66.

### 93. Test t33 F1 failed (pre-existing) – Done (test fix, no app bug)
- t33's forecast fixture used fixed days (from 2026-11-18) while the app uses the real clock, so once the real date passed the fixture there was no forecast for today and the weather line had no temps/rain. The fixture now starts today. The weather line itself was fine.

### 104. Cardio record distances: preload by unit (user, 2026-12-02) – Done 1.29.0
- Default tracked distances depend on Settings › Workouts › Distance: **mi** → 1 mi, 2 mi, 10 mi, half marathon, marathon (no 5K/10K); **km** → 5K, 10K, half marathon, marathon.
- A profile whose `workoutRecords.distances` still equals the old all-standard default is treated as "untouched" and gets the unit-based default (also when the unit is switched later, as long as the list is still an untouched default). Distances the user added or removed by hand are never changed. No workout data changes.
- First-run Workouts step and Settings follow the same rule.

### 105. Strength records: 1-rep max switch + your own sets × reps (user, 2026-12-02) – Done 1.29.0
- Settings › Workouts › Records › Strength: a **1-rep max** on/off switch, then a list of the user's own **sets × reps** bests with an Add form (sets and reps inputs) and removable chips, as many as they like (cap MAX_TRACKED). Replaces the fixed STRENGTH_BESTS checklist (3×3, 3×5, 5×5, 3×8, 3×10).
- Ids stay `${sets}x${reps}` so existing picks (`3x5` etc.) and their records carry over; normalize/import accept any valid `NxM` (sane bounds, e.g. 1–20 sets, 1–50 reps). Default stays 1RM + 3×5.
- Records, toasts, charts (marked days), the exercise page and the progress table use the tracked list instead of the fixed one (table: 1RM if on, plus each tracked sets×reps best; scrolls sideways when wide). First-run Workouts step offers the 1RM switch + quick picks (3×5, 5×5) + "add your own in Settings".

### 106. Workout → habit links: one line per link, several lines (user, 2026-12-02) – Done 1.29.0
- Settings › Workouts › Check off a habit becomes a list of **lines**. Each line: a habit dropdown (check-off habits, not archived, not Bible; a habit used on another line isn't offered) and a workouts dropdown (multi-select Strength / Bodyweight / Cardio with checkboxes; stays open until **Done**; at least one type). Remove button per line; **+ Add line** below.
- Schema change: `settings.workoutHabit` → a list of `{ habitId, types }` (migration from the single link #89 → line 1; keep the "a workout's check is removed with the workout, unless the user checked it" rule per link; import validation; sync record shape in SYNC.md). Logging a workout checks every linked habit whose types include its type.

### 107. Weather on Today: on/off setting, asked at first run (user, 2026-12-02) – Done 1.29.0
- Settings › General: **Weather on Today** toggle. First-run gets a Weather step asking the same (skip = off). New profiles: off until turned on. Existing profiles: on (no change for current users).
- When off: no weather line on Today, no forecast fetches, **no location permission request**.
- When turned on (in Settings or first run): ask **My location** or **Pick a city**. Only "My location" triggers the browser permission prompt. Show the note: "Rather not share your location? Pick a city instead; the forecast works the same." The existing Settings › Weather (units, privacy note) shows only when weather is on.

### 108. Bible habit: example + wider detection (user, 2026-12-02) – Done 1.29.0
- The example "Read 20 minutes" is now **"Read Bible"** (📖); adding the examples offers its Bible reading plan setup (skippable). `looksLikeBibleReading` also matches *scripture(s)* and the phrase *the word* (not "word" alone); existing exclusions kept. Tests: t77 section E.

### 109. What's new: the tour is only for significant new features (user, 2026-12-02) – Done 1.29.0
- Every release stays in Settings › What's new as text. The tour (and Replay tour) shows only items with `tour: true`; fixes never appear in it; a release without tour items has no tour. `tourItems()` / `tourRelease()` in `js/whatsNew.js`; CLAUDE.md step 6b updated. 1.29.0 (user decision): only #105 (your own sets × reps) is `tour: true`; #104, #106, #107, #108 are notes only. Older releases' data is untouched (they have no `tour` flags, so they cannot be toured).

### 1.29.0 build notes (#104–#109)
- **Schema 14.** Migration 13 → 14 sets `settings.weather.on = true` for every existing profile (a stored weather setting without `on` also reads as on; `defaultWeather()` and new profiles are `on: false`). `settings.workoutHabit` becomes a list of lines `{ habitId, types }` (key name kept for sync); `normalize()` converts the single link (and 1.24.0's `habitIds` + `filter`) to line 1. `SYNC.md` has the record shapes; `preMigBits` also stashes `weather` so a late upgrade is not an edit.
- **#104** `recordPrefs(state, adapt = true)` shows an untouched distance list (old all-7, or either unit's default) as the unit default at read time only (nothing rewritten, no sync churn). `normalize()` passes `adapt = false`.
- **#105** `strengthSpec` / `strengthSpecs` replace `STRENGTH_BESTS` (ids `1rm` or `NxM`, 1–20 sets, 1–50 reps, `1x1` refused). The progress table's columns are 1RM + each tracked sets × reps best (scrolls sideways inside its card); chart marks use the tracked list (label "3×5 day" for one, "Sets × reps day" for several). "Latest 3×5" column dropped.
- **#106** `linkLines()` / `editWorkoutLines()` (add / remove / set habit / set types per line). Lines may be empty drafts (`habitId: null`). A habit that is archived, becomes count or gets a plan empties its line (kept); removing a line or swapping its habit clears only the checks a workout made.
- **#107** `weather.on`; `ensureFresh` / `refreshWeather` do nothing while off (no geolocation, no fetch). Toggling on opens `askWeatherPlace` (My location | Pick a city; nothing changes until chosen). Settings › Weather page is hidden while off. First-run form has a Weather step (skip = off).
- Tests: `tests/t77.js`.

### 101. Bible plan: start a new plan, end a plan early, pick up where you left off (1.27.0)
- **Asked (user, 2026-12-01):** offer a new plan when one is finished; end a plan early (history kept); starting a plan of the same type as an unfinished ended one asks pick up or start over. Decisions as recorded on 2026-12-01 (runs; finished → plain from the next day; End this plan with confirm + Undo + setup offered; Remove plan ends the run; pick-up shifts the start; finished runs never resumed; history never changes; Past plans).
- **What:** schema 13. `habit.bible.run` = the current run (the run that existed before is `r0`), `habit.bibleHistory` = ended runs `{ run, plan, start, mode, end, finished }`, `state.bibleRuns[hid][run]` = their ticks; `state.bible[hid]` stays the current run's ticks. A plan-less habit's leftover 1.24–1.25 ticks become run `r0` with no history entry (offered for pick-up when a plan is added). `planOn(hb, k, prog)` is false from the day after `finishedOn`; a picked-up run gets `start` moved back and `from` (plan button from the chosen date). Actions `startBiblePlan` / `endBiblePlan` (Undo restores only the plan fields; ticks never dropped), `saveBibleSettings` (a different plan with ticks = new run); UI `beginBiblePlan` (pick up / start over question), `confirmEndPlan`, `openNewPlan`, Past plans in the setup sheet (`.bible-past`), `#bible-new` on a finished plan, `#bible-end` in Plan settings, habit details offer a new plan when finished or after an ended one. `syncBibleLog` only touches the days a tick changed and never clears a day an ended run ticked. Sync: ticks are `btick/<hid>/<run>/<day>` (ending/starting/picking up only changes the habit record); 1.25's `bible/<hid>/<day>` records are read as run `r0` and shadow entries renamed (SYNC.md).
- **QA round:** the 12 → 13 `run: 'r0'` is not stamped as a fresh habit edit (`isRunMigrationOnly`); old-app habit records keep local runs (`keepLocalRuns`); Undo never hides a run with ticks (it gets a history entry) and Undo of an end restores only `bible`/`bibleHistory`; runs with ticks but no entry are listed as "Earlier plan" (plan unknown, also the 1.25 leftovers; the pick-up question calls them earlier readings); the log keeps only the days each ended run counted as done; a picked-up run keeps `firstStart` for Past plans.
- **Tests:** `tests/t76.js` (incl. a Miniflare round trip and late-upgrade cases G8/G9); t65 E4/G1/G4/G6/I, t69 F1/F2/H1–H4, t58, t62 updated.
- **Done:** v1.27.0 (built as 1.26.0; renumbered because another session released its 1.26.0 first)

### 100. Tooz the bear in What's new (1.26.0, removed in 1.28.2)
- **Removed (user, 2026-12-02):** Tooz is taken out of the app altogether (vendor/tooz, the tooz-walkthrough skill, the Meet Tooz card, Show me, t75). What's new and the welcome tour stay as they were before Tooz: swipeable cards with animated snips. The 1.26.0 entry is kept, empty, so the release history stays in order.
- **What:** Tooz (animated bear from tooz-kit, vendored in `vendor/tooz/`) acts out gestures on the real app screen. A release item can carry an optional `tooz` function (returns Tour steps, a function so targets are looked up when it runs). Its card in the What's new tour, and its row in Settings › What's new, get a "Show me" button.
- **Decided (user, 2026-12-01):** Tooz never starts on his own; only "Show me" starts him. "Show me" closes the tour or sheet, goes to Today (today's date), waits ~400 ms, loads `../vendor/tooz/tooz.js` by dynamic import (relative, so the GitHub Pages sub-path works) and runs `Tooz.tour(item.tooz(), { id: 'dt-whatsnew-<version>', once: false, size: 96 })`. Steps whose target is missing are dropped. Gestures are acted out only; Tooz never changes data. Tooz follows `--accent`. The module is in the service-worker precache (`./vendor/tooz/tooz.js`). The 1.26.0 card "Meet Tooz" has a portrait snip (`SNIPS.tooz`, shows nothing if the import fails). Skill: `.claude/skills/tooz-walkthrough/`. Test: `tests/t75.js` (stepped Tooz clock).
- **Done:** v1.26.0
- Tooz 1.2.3: Skip sits bottom-left above the tab bar (`skipAbove: '.nav', skipSide: 'left'`), clear of the + button Tooz taps.
- Full run for 1.26.0: 72 suites pass; t32 and t33 (weather) fail identically on main 1.25.4 without this change, so they are pre-existing, not caused by Tooz.

### 99. Bible plan starting in the future: a plain habit until then; setup order (1.25.4)
- **What:** Before `bible.start` the habit is a plain check-off habit (circle, no plan line; `planOn(hb, k)` in `js/bibleLogic.js`, used by `habitControl`, `setHabitValue`, `resetHabitDay` and the Today row). The plan button appears from the start date. A future-day passage tap before the plan has started shows "Your reading plan starts …" instead of ticking. Setup sheet order: counts as done when → start date → plans. Tests: `tests/t73.js` (merged from t74 in #110).
- **Done:** v1.25.4

### 98. Bible plan: tapping a passage on a future day jumps to today (1.25.3)
- **What:** On a future day the plan sheet's passage circles were disabled (habits can't be completed ahead). Tapping one now closes the sheet, switches the Today tab to today (navigating there from other tabs) and reopens the plan on that plan day with the passage ticked as read today; a passage already read stays read. `readOnToday` in `js/biblePlan.js`; `openBiblePlan(hid, k, { show })`. Tests: `tests/t73.js`.
- **Done:** v1.25.3

### 97. Profile menu: a device-only profile opens Account instead of switching (1.25.2)
- **What:** The "On this device only" label was its own button laid over the bottom of the row, so taps there opened Account. It is now a line inside the row's button, so the whole row switches profiles. Settings › Account & sync rows: Edit/Delete stay on the name line; the tag and "Sync to account" go on a small line below (`.acct-prof-local`). Tests: `tests/t72.js`; t39 B3 updated.
- **Done:** v1.25.2

### 94. Weather for the current location: "forecast: HTTP 503" (1.25.1)
- **What:** Location services were fine: Open-Meteo answered `503 "The service is overloaded"` for every place, and saved cities only showed older cached forecasts. When Open-Meteo fails for US coordinates, `fetchForecast` now falls back to the National Weather Service (`api.weather.gov`, no key; `parseNws`). Days the new answer is missing keep their cached values. The location menu shows both errors. Tests: `tests/t71.js` A–C.
- **Done:** v1.25.1

### 95. Habit tapped on a future day → toast (1.25.1)
- **What:** Future habit controls use `aria-disabled` (not `disabled`) so the tap reaches `bumpHabit`/`setHabitValue`, which shows "Habits can only be completed today or on past days." Tests: t71 D, t5.
- **Done:** v1.25.1

### 96. Bible plan: "Show me the next day’s readings" (1.25.1)
- **What:** Renamed from "Show me tomorrow’s readings" (you can read several days ahead). t65 updated.
- **Done:** v1.25.1

### 89. Workout check-off: fix #84 (it was built backwards)
- **What:** the user wanted **one** habit and a **multi-select of the workout types** that trigger it (any / strength / bodyweight / cardio), arranged more clearly; not several habits. The settings UI picks a single habit again. The types become a multi-select (stored e.g. `workoutHabit.types: ['strength','cardio']`; "any" = all). Migrate the v1.24.0 data: `habitIds` with several ids → keep the first as the linked habit and tell the user once in a toast; old `filter` → `types`. Sync validation and import accept both the old and new shapes. Undo-safe: clearing the link removes only the checks the workout made.
- **Added:** 2026-12-01 (user feedback). Planned for Release 6.
- **Shipped:** v1.25.0. `settings.workoutHabit = { habitId, types }` (types: any subset of strength/bodyweight/cardio; all = any). `normWorkoutHabit()` in `js/store.js` converts 1.24.0's `{ habitIds, filter }` (several → first kept, one toast via `takeWorkoutHabitNote()`, the dropped habits' auto marks are forgotten so their checks stay as ordinary checks) and the older `{ habitId, filter }`; no schema bump (normalize is idempotent), `validateValue` in `js/sync.js` and import accept both shapes. Settings › Workouts › Check off a habit: pick one (radio) + tick types. Tests `t69`, `t10`, `t12`, `t65`, `t67`.

### 90. No-goal habits (#47) appear in the Stats tab too
- **What:** no-goal habits are currently excluded from Stats: show them with what makes sense for a no-goal habit (days logged, total, current/longest run of logged days), not completion %.
- **Added:** 2026-12-01 (user feedback). Planned for Release 6.
- **Shipped:** v1.25.0. Habits › Stats shows a "No-goal habits" card: days logged, total, current and longest run of logged days per habit (`noGoalStats` in `js/logic.js`); no completion %. Tests `t69`.

### 91. Add a plan to an existing Bible habit
- **What:** a habit that looks like Bible reading (same detection as at creation) but has no plan gets an "Add a reading plan" action in its details view and in the habit edit form; it opens the same setup sheet. Existing logs and history stay; the v1.24.0 QA rules (F2/F4: force check-off, clear workout auto-checks and unlink) still apply (`saveBibleSettings`).
- **Added:** 2026-12-01 (user feedback). Planned for Release 6.
- **Shipped:** v1.25.0. Habit details: button `#bible-add-plan`; edit form: `#bible-form-add` (the plan is saved at once, the rest of the form on Save). Tests `t69`.

### 92. One row per chapter in the Bible plan sheet
- **What:** a reading like "Gen 1–3" shows as three rows (Genesis 1, 2, 3), each with its own check marker; a verse-range reading ("Ps 119:1–88") stays one row. "Day's readings done" means every chapter row is ticked.
- **Added:** 2026-12-01 (user feedback). Planned for Release 6.
- **Shipped:** v1.25.0 (schema 12). Ticks are stored per row (`expandRows`/`formatRow` in `js/biblePlans.js`, `readingsOf` = rows in `js/bibleLogic.js`). Migration 11 to 12 wraps every stored per-passage array as `{ legacy: [...] }` and `normalize()` expands it with the habit's plan (a ticked passage ticks all its chapters; unticked stays unticked; a habit with no plan keeps its array as is; ticks beyond the plan day are never cut). Sync: `validateValue` marks records from a v1.24.0 device (sv < 12) as legacy so normalize expands them once the plan is known; v1.24.0 devices pause syncing on sv 12 records. Tests `t69`, `t65`, `bibleLogicCheck`.

### 76. What's new tour and release notes
- **What:** after an update, a "What's new" tour shows each new feature, new functionality, change and new look of **that release only**, each with a **snip**: a small illustration (animated where it helps) of just the focused part of the app, showing only the new thing. Bug fixes are a plain list on a separate last card. Settings, near the bottom, gets **What's new**: the text of every release back to the initial one, plus **Replay tour** (the current release's tour).
- **Decided (user, 2026-11-30):**
  - Snips are **live mini-illustrations** built from the app's own pieces (cards, circles, rows) with CSS animation, so they follow light/dark mode and the accent colour; no screenshots/GIFs.
  - Shown automatically **once per device** on the first open after an update; **not** on a brand-new install (they get the welcome tour), but replayable from Settings by anyone. Skippable.
  - Everything up to v1.19.0 is one entry: **"Initial release"**. v1.20.0 is the first tour.
  - Each release from now on adds its entries + snips (release-workflow step in CLAUDE.md); older releases stay as text only in Settings.
- **v1.20.0 content:** snips for (1) counted habits: press and hold the circle for the −/+ pad (the − button is gone), (2) new tour habits Morning prayer (by 9 AM) and Evening prayer (by 11:59 PM). Fixes list: the other Release 1 items (48, 52, 58, 59, 61, 63, 64, 65, 71, 74) in plain words.
- **Added:** 2026-11-30
- **Shipped:** v1.20.0 (2026-11-30). Data and "How to add a release" in `js/whatsNew.js`; seen version in localStorage `dailyTracker:whatsNewSeen` (per device); tests `t58`. Browser automation skips the automatic tour unless localStorage `dailyTracker:whatsNewTest` is set.


### 88. Face ID first: biometric sign-in instead of the passphrase
- **What:** Face ID (or whatever biometric the phone uses: passkeys with PRF) is the default way to sign in and unlock the encrypted data; the Google passphrase becomes a fallback only. Data stays end-to-end encrypted (the server never holds anything that can decrypt).
- **Decided (user, 2026-12-01):** "Sign in with Face ID" is the first and biggest option (platform wording; "passkey" elsewhere), then Continue with Google, username + password, I have an invite. After any sign-in or account creation on a device with a platform authenticator, offer "Turn on Face ID sign-in" (one tap, skippable). Creating an account with Google asks for a passphrase only when Face ID isn't available, is declined, or gives no PRF output; Google sign-in on a new device unlocks with Face ID first, then the passphrase, then the recovery key. Existing passphrases stay; Settings shows passkeys / Face ID first and the passphrase as a secondary option (remove only while a Face ID passkey exists). Never an account whose only wrap is the recovery key unless the user explicitly accepts it.
- **Added:** 2026-12-01
- **Shipped:** v1.25.0 (2026-12-01). "Sign in with Face ID" (platform wording via `biometric()` in `js/platform.js`) leads the first screen, the sign-in sheet and Settings; "Turn on Face ID sign-in" after any sign-in on a device with a platform authenticator (once per account and device); Google sign-up with Face ID needs no passphrase (an unfinished setup is held on the device with a non-extractable local wrap and resumed at the next start; skipping to recovery-key-only needs an explicit warning); Google sign-in on a new device unlocks with Face ID (`prfKeys` in the login response), then the passphrase, then the recovery key; Settings: Face ID & passkeys first, passphrase add/change/remove as a backup. Server: `wrappedGp` optional on `/api/google/create`, `DELETE /api/google/passphrase`, last-unlock guard on `DELETE /api/passkey/<id>` (`?recoveryOnly=1`), `passphrase` in `GET /api/account`; no migration. See SYNC.md › Face ID first; tests `t68`, `server/test/google.test.mjs`.

### 83. Workout settings: what to track as records
- **What:** Strength: a multi-select of which bests to track (best 1-rep max, best 3×5, best 5×5, …). Cardio: best distance for a time and/or best time for a distance; the user can add any number of distances and times to track.
- **Added:** 2026-12-01 (user feedback). Planned for Release 5.
- **Shipped:** v1.24.0 (2026-12-01). Settings › Workouts › Records to track: strength bests (1-rep max, 3×3, 3×5, 5×5, 3×8, 3×10; default 1-rep max + 3×5), cardio distances (default the 7 standard ones) and times (default none), any number of each (up to 30). Setting `workoutRecords` = `{ strength, distances (km), times (s) }`; the exercise page's Records card, the 🏆 takeover and the recent-records list follow it. A workout counts toward a distance or time within ±2%. The Progress table keeps its 1-rep max and 3×5 columns. Built without a mockup (user, 2026-12-01: don't wait for one). Tests `t67`.

### 84. Workout → habit check-off: several habits
- **What:** the "check off a habit when I log a workout" setting allows choosing several habits (multi-select), with the options laid out more clearly.
- **Added:** 2026-12-01 (user feedback). Planned for Release 5.
- **Shipped:** v1.24.0. Settings › Workouts › Check off habits: a tick list of check-off habits (not count or plan habits). `workoutHabit.habitId` became `habitIds` (normalize() converts an old single habit, schema 11). Un-ticking a habit removes only the checks the workout made. Tests `t67`, `t10`.

### 85. First-run setup questions
- **What:** the first time someone uses the app, a short form asks a few questions up front to set defaults: habit reminders, workout settings (#83), week start, appearance. Each step can be skipped; everything stays changeable in Settings.
- **Added:** 2026-12-01 (user feedback). Planned for Release 5.
- **Shipped:** v1.24.0. `js/firstRun.js`: a four-step skippable form (habit reminders, workouts incl. strength bests, week start, appearance) shown before the welcome tour after "Use without an account", a sign-in, or an invite, only for a profile that is not onboarded and has no data (so a sign-in that downloads profiles never shows it). Browser automation skips it unless localStorage `dailyTracker:firstRunTest` is set. Built without a mockup (user, 2026-12-01). Tests `t67`.

### 86. Calendar drawer animation
- **What:** the calendar drawer eases in and out in both directions (open and close).
- **Added:** 2026-12-01 (user feedback). Planned for Release 5.
- **Shipped:** v1.24.0. One ease-in-out curve (`CAL_EASE` in `js/views/today.js`) for the drawer header height and the panel fade, opening and closing; closing fades a copy of the panel while the header shrinks. Tests `t67`.

### 87. Settings: Profiles inside Account & sync
- **What:** fold Profiles into Account & sync (no separate Profiles category); keep profile delete (#55) there.
- **Added:** 2026-12-01 (user feedback). Planned for Release 5.
- **Decided (user, 2026-12-01, later):** Account & sync is not listed as a category either: it opens only from the avatar card at the top of Settings (which already led there), with the profiles inside it.
- **Shipped:** v1.24.0. The Profiles and Account & sync categories are gone from the list; the avatar card opens Account & sync; the profile list, Add profile and Delete profile (#55) are inside Settings › Account & sync (`accountSection({ deletable: true })`; without an account server the profiles card shows there). Tests `t62`, `t67`.

### 46. Owner can see friends' activity and delete their accounts
- **What:** in Settings › Account's invite list, each **used** invite shows the friend's username, last sync, and storage used. Accounts with no sync for **60 days** are marked "inactive". The owner can **delete any friend's account** with a "Delete account" button: it removes the account, its encrypted records, photos, sessions, passkeys, push devices and reminder rules from the server and cuts off access. The confirm lists exactly what goes; for an account that is still active it shows an extra warning ("<name> synced <n> days ago – they're still using it"). The owner's own account can never be deleted this way.
- **Revoking a used invite** does not delete or lock the account (replaces the earlier "revoke locks the friend out" idea); deleting the account is the separate, explicit action.
- **Unused/expired/revoked invites:** revoke first, then swipe to delete (#45).
- **Decided (user, 2026-11-25):**
  - **Manual only:** no automatic deletion; the owner deletes accounts by hand.
  - **Any account can be deleted**, with the extra warning for active ones.
  - **After the account is deleted (user, 2026-11-25):** the next time the friend opens the app, it tells them once: their account was removed from this server; their data stays on this device (kept as device-only profiles, never wiped); closed-app reminders and sync are off. To get sign-in, sync and closed-app reminders back they need to **connect their own free server**, with a link to step-by-step instructions (friend-friendly self-hosting guide: free Cloudflare account, deploy the Worker + D1, VAPID keys, then enter the server URL/public key/register key in the app; needs a "use my own server" setting in Settings › Reminders › Advanced / Account if one doesn't exist).
  - **Sign-in stays available (user, 2026-11-25).** Anyone without an account on this server – a deleted friend, or someone who never had an invite – who tries to sign in is pointed to **connecting their own free server**, so they can sign in to their own server and run the app that way. To avoid revealing which usernames exist, every failed sign-in shows the same "wrong username or password" error plus: "No account here? You need an invite from this server's owner, or connect your own free server" with a link to the guide. Creating an account on this server still needs an invite code (or the register key).
  - **Running your own server must actually work end to end:** a "Use my own server" setting (server URL + public VAPID key; register key entered as today) that switches reminders, account and sync to that server, per device, with a clear way back; plus a friend-friendly step-by-step guide (in the app or a page in the repo, linked from the app): create a free Cloudflare account, deploy the Worker + D1 (ideally a one-click/copy-paste path), generate VAPID keys, set the secrets, enter the values in the app, create the first account. Test the guide end to end before shipping.
- **Decided (user, 2026-11-30) – replaces the own-server parts above:**
  - **Keep** the friend list (username, last sync, storage, inactive after 60 days) and the owner's **Delete account** button, as described above.
  - **Own server = backup → new server → import.** No live switching of sync between servers. Settings › Advanced gets a **"Use your own server"** walkthrough: (1) back up your data (the existing export), (2) create your own free server – with a **copy-AI-prompt** button that walks them through Cloudflare, the Worker + D1, VAPID keys and secrets, (3) enter the server URL + public key (the existing fields), create an account there, (4) import the backup. A way back to the default server stays. No real-Cloudflare end-to-end test needed; the prompt is checked against `server/README.md`.
  - The deleted-friend notice and the failed-sign-in hint link to that walkthrough.
  - **Mockup first:** friend list, delete confirm (active warning), deleted-friend notice.
- **Decided (user, 2026-11-30, mockup review):** no type-the-username step on delete. Mockup approved: friend list above invites, delete confirm with the exact list and the active warning, one-time notice on the friend's phone, Use your own server walkthrough.
- **Size:** medium (server delete + stats endpoint, owner UI, friend notice, walkthrough + AI prompt). Needs QA (security/data).
- **Added:** 2026-11-25
- **Shipped:** v1.23.0 (2026-11-30). Server: owner-only `GET /api/invites/friends`, `GET|DELETE /api/invites/friends/:id`, tombstone table `removed_sessions` (410 `ACCOUNT_REMOVED`), migration `0004` (run `npm run db:migrate:0004` before deploying). Client: friend list above the invites (Settings › Account & sync), delete confirm with the exact list (only what the server knows: sign-ins, passkeys, encrypted items, photos, push devices, reminder schedules; it can't see profiles) and the active warning, one-time notice on the friend's phone (`js/ownServer.js`), Settings › Advanced › Use your own server (backup → AI prompt → connect → create account → import; go back to the default server), the failed-sign-in hint. Decision: "Go back to the default server" also clears the register key entered on the device (it belonged to the other server); signed-in devices are signed out first with copies kept. Tests `server/test/friends.test.mjs`, `tests/t63.js`.

### 77. No visible scroll bar on the tab screens
- **What:** hide the scroll bar on the tab screens (scrolling still works).
- **Added:** 2026-11-30 (feedback)
- **Shipped:** v1.23.0.

### 78. Counted-habit −/+ pad: no zoom on rapid taps, − at 0 does nothing
- **What:** tapping − when the count is already 0 made people double-tap and iOS zoomed the page for a moment. No zoom on rapid taps on the pad (`touch-action: manipulation`), and − at 0 does nothing (disabled look) instead of seeming dead.
- **Added:** 2026-11-30 (feedback)
- **Shipped:** v1.23.0.

### 79. Calendar drawer animation a hair slower
- **What:** the expand/collapse animation (#50) takes about 20-25% longer.
- **Added:** 2026-11-30 (feedback)
- **Shipped:** v1.23.0.

### 80. "Missed and completed" collapsed by default
- **What:** Today's "Missed and completed" section is collapsed until tapped, and collapses again when the user leaves (tab switch, another screen or sheet, app to background, reload). The expanded state is never saved.
- **Added:** 2026-11-30 (feedback)
- **Shipped:** v1.23.0.

### 81. Colour picker: try colours, save only on Done
- **What:** the custom-colour picker (#56) previews live but only saves on Done; Cancel or closing restores the previous colour.
- **Added:** 2026-11-30 (feedback)
- **Shipped:** v1.23.0.

### 82. Custom colour for habits
- **What:** habit background colours get a custom colour next to the preset swatches, using the same picker (and behaviour of #81). Stored as the existing `color` hex (the import validation already accepts any `#rrggbb`), so no schema change.
- **Added:** 2026-11-30 (feedback)
- **Shipped:** v1.23.0.


### 1. Mark a habit or task as "missed"
- **What:** an option (in the long-press menu) to mark today's habit or task as missed, which takes it off the Today list because there's no chance to do it anymore. Example: "Morning prayer" was missed this morning.
- **Rules:**
  - Marking missed only hides it from Today for that day. It is not required: anything not marked complete already counts as missed.
  - It doesn't count as done: streaks and completion stats treat it exactly like any other missed day.
  - Should be undoable (Undo toast, and "Unmark missed" from the menu or from a small "Missed (n)" section).
- **Added:** 2026-11-15
- **Shipped:** v1.7.1 (2026-11-16)

### 3. Workouts progress table
- **What:** one easy-to-scan table of every strength exercise, with columns for:
  - most recent 3×5 weight (and its date), if any
  - best 3×5 weight
  - 1-rep max
- **Feasible:** yes. All the numbers already exist in the records logic.
- **Open details:**
  - **Placement:** likely the top of the Workouts tab, plus a link from Stats.
  - **Sorting:** probably by name, or by most recently trained.
  - **Scope:** whether to include bodyweight exercises with a vest (likely not; strength only, as asked).
- **Size:** small.
- **Added:** 2026-11-16
- **Shipped:** v1.8.0 (2026-11-16)

### 5. Non-daily habits counted by their own frequency
- **What:** habits that aren't daily (e.g. "Work out 3×/week") shouldn't drag down the daily completion percentage. They're judged only against their own target:
  - Hitting 3 of 3 in a week counts as 100%.
  - Days without it aren't counted as misses.
  - Doing it 5 times still counts as 100%, with no extra credit.
- **Feasible:** yes; it's a change to how stats are calculated.
- **Decided (2026-11-16):**
  - **Today:** an X-per-week habit shows on Today as a weekly habit with how many are still needed this week (e.g. "2 left this week"). It does **not** count toward that day's progress ring.
  - **"Specific days" habits** (e.g. Mon/Wed/Fri) count exactly like daily habits, but only on their scheduled days.
  - **The current week:** it isn't counted against you until it ends. As soon as the weekly target is met, it counts as complete in weekly/overall progress (no need to wait for the week to end).
  - **Capping:** a week counts as complete when the target is met. Extra sessions beyond the target add nothing.
  - **First, partial week** (habit created mid-week): counts like any other week. If the target isn't met, it's a miss. Decided 2026-11-16, option (c).
- **Size:** small–medium.
- **Added:** 2026-11-16
- **Shipped:** v1.8.0 (2026-11-16)

### 6. Image attachments on tasks
- **Shipped:** v1.9.0 (2026-11-17)
- **What:** attach one or more photos or images to a task, shown on the View task screen; tap one to see it full size.
- **Feasible:** yes.
- **Notes:**
  - **Storage:** images can't go in the app's current storage (localStorage, about 5 MB shared by all profiles). They'd be stored in the browser's larger on-device database (IndexedDB), shrunk on the phone first (e.g. up to ~1600 px, JPEG).
  - **Backups:** Export/Import would need to include the images, so backup files get bigger.
  - **Sync:** item #2 would have to upload them too.
  - **Clean-up:** deleting a task deletes its images, unless Undo is used.
- **Size:** medium.
- **Added:** 2026-11-16

### 7. Completed tasks history
- **Shipped:** v1.9.0 (2026-11-17)
- **What:** a place to see every completed task, searchable, and filterable by category, date (range), priority and so on.
- **Feasible:** yes; all the data is already stored.
- **Open details:**
  - **Location:** probably a "Completed" entry reachable from Today and from Stats.
  - **Repeating tasks:** each completed occurrence appears as its own row.
  - **Actions:** tapping a row opens View task, so you can un-complete it.
- **Size:** small–medium.
- **Added:** 2026-11-16

### 8. Reminder-note polish (from v1.8.1 QA and user feedback)
- **Shipped:** v1.9.0 (2026-11-17)
- **What:**
  - **No positive message:** never say "Reminders arrive even when the app is closed". Only show a note when reminders will **not** arrive while the app is closed: push off or unhealthy, notifications blocked, or iOS not installed to the Home Screen.
  - **Blocked notifications:** the habit form currently contradicts the "notifications blocked" note; the reach check must also require notification permission.
  - **No duplicate line** in the habit form.
  - **Focus after delete:** after deleting a task from the View task screen, keyboard focus should go to the next item instead of getting lost.
- **Size:** small.
- **Added:** 2026-11-16

### 9. Move the "Completed" link to the Calendar tab
- **What:** remove "Completed ›" from the progress card on Today, and put the entry point somewhere on the Calendar tab, e.g. a "Completed tasks" button in the Calendar header. The Stats link can stay or go with the Stats tab (see #14).
- **Size:** small.
- **Added:** 2026-11-17
- **Scheduled:** Fri Nov 27, 8:00 AM (US Central) update (runs in a fresh session)
- **Decided (2026-11-17):** a "Completed tasks" button at the top of the Calendar tab.
- **Shipped:** v1.10.0 (2026-11-17)

### 10. Bug: tapping a notification for another profile
- **What:** tapping a notification that belongs to a different profile sometimes doesn't switch to that profile. Once it did switch, but the accent colour stayed the old profile's.
- **Fix:** the switch must always happen, and must apply that profile's theme and accent, both when the app is already open and when it's launched from the notification.
- **Type:** bug.
- **Size:** small.
- **Added:** 2026-11-17
- **Scheduled:** Fri Nov 27, 8:00 AM (US Central) update (runs in a fresh session)
- **Shipped:** v1.10.0 (2026-11-17)

### 12. Bug: reminder doesn't fire again after moving a task later
- **What:** if a task's reminder has already gone off and the task's time is changed to later, the new reminder never comes.
- **Fix:** changing the time (or date) re-arms the reminder for the new time, both in the app's own timers and on the push server, which currently remembers "already sent for that day".
- **Type:** bug.
- **Size:** small.
- **Added:** 2026-11-17
- **Scheduled:** Fri Nov 27, 8:00 AM (US Central) update (runs in a fresh session)
- **Shipped:** v1.10.0 (2026-11-17)

### 13. Remove the encouragement text on Today's top card
- **What:** remove "More than halfway there" and any similar message that appears on the progress card at the top of Today.
- **Size:** tiny.
- **Added:** 2026-11-17
- **Scheduled:** Fri Nov 27, 8:00 AM (US Central) update (runs in a fresh session)
- **Shipped:** v1.10.0 (2026-11-17)

### 15. No zooming or selecting UI
- **What:**
  - Disable pinch/double-tap zoom everywhere except the full-screen photo viewer.
  - Make buttons, labels and lists unselectable. Only editable text (inputs, notes being edited) can be selected.
- **Note:** iPhone Safari ignores the usual "no zoom" setting, so this is done with touch handling instead. It also removes zoom as an accessibility aid; text sizes should stay comfortable.
- **Decided (2026-11-17):** OK to block zoom via touch handling, accepting the accessibility trade-off.
- **Size:** small.
- **Added:** 2026-11-17
- **Scheduled:** Fri Nov 27, 8:00 AM (US Central) update (runs in a fresh session)
- **Shipped:** v1.10.0 (2026-11-17)

### 16. Crop and adjust the profile photo
- **What:** when setting a profile photo, show a crop step: drag to position, pinch or slider to zoom, in a round preview, before saving.
- **Optional:** simple brightness/rotate adjustments.
- **Size:** small–medium.
- **Added:** 2026-11-17
- **Scheduled:** Fri Nov 27, 8:00 AM (US Central) update (runs in a fresh session)
- **Decided (2026-11-17):** crop (drag + zoom) and rotate; no brightness.
- **Follow-up (v1.10.1, 2026-11-17):** after the cropper closed, the app could stay slightly zoomed in on iPhone. The cropper now resets the zoom on close, and a safety net snaps the page back whenever it is zoomed outside the photo viewer.
- **Shipped:** v1.10.0 (2026-11-17)

### 19. Photo import edge case (from v1.9.1 QA)
- **What:** if a crafted backup's photo has to be renamed and a later photo then fails to save (storage full), the imported task can keep pointing at the old id. That id belongs to another profile, so deleting the task could delete that profile's photo.
- **Fix:** `importFiles` returns the rename list even when it stops early, and the caller always rewrites task references before reporting the error.
- **Note:** this can't happen with the app's own backups.
- **Type:** bug (low).
- **Size:** tiny.
- **Added:** 2026-11-17
- **Scheduled:** Fri Nov 27, 8:00 AM (US Central) update (runs in a fresh session)
- **Shipped:** v1.10.0 (2026-11-17)

### 20. Habit photo icons fill the whole icon
- **What:**
  - Habit image icons that are photos fill the entire rounded square. They scale so the shorter side matches the square, with the overflow cropped (centred), and no letterbox bars.
- **Details:**
  - **New photos:** cropped to a square when picked, using the same crop/zoom/rotate step as the profile photo (#16) so the user can position it.
  - **Genmoji/stickers with transparency:** stay fully visible (not cropped).
  - **Existing photo icons:** they were stored with transparent bars. Trim the bars and fill the square automatically (may look slightly softer); re-picking gives full sharpness.
- **Size:** small.
- **Added:** 2026-11-17
- **Scheduled:** Fri Nov 27, 8:00 AM (US Central) update (runs in a fresh session)
- **Shipped:** v1.10.0 (2026-11-17)

### 11. Default task time and default alert per profile
- **What:** each profile can set a default task time (e.g. 6:00 AM) and a default alert (e.g. "at time of event").
- **Example:** with those defaults, adding "Dentist tomorrow" gives a task at 6:00 AM tomorrow with an alert at 6:00 AM, with no extra steps.
- **Decided (2026-11-17):**
  - **New tasks:** they stay Anytime unless a time is chosen.
  - **Anytime tasks:** get a default reminder at **6:00 AM** on their day. The time is a per-profile setting, default 6:00 AM.
  - **Tasks with a time:** get a default reminder **at the time of the event**. It can be removed or changed per task.
  - Applies to quick add too.
- **Size:** small–medium.
- **Added:** 2026-11-17
- **Scheduled:** Fri Nov 27, 8:00 AM (US Central) update (runs in a fresh session)
- **Shipped:** v1.11.0 (2026-11-17)

### 17. Habit target time, and a "time running out" reminder
- **What:**
  - **Target time:** each habit gets a "complete by" time (e.g. "Work out before 8:00 AM") or **Anytime**. This replaces the Morning/Afternoon/Evening grouping.
  - **Reminder for a habit with a target time:** an "X minutes before target" setting. Example: floss before 8:00 AM with a 30-minute warning gives "30 minutes left to floss" at 7:30 AM, **only if it isn't done yet**.
  - **Anytime habits** keep a normal reminder at any chosen time.
- **Notes:**
  - Existing Morning/Afternoon/Evening habits need a sensible conversion, or Anytime plus a prompt.
  - The push server already skips reminders once a habit is marked done and synced.
- **Size:** medium.
- **Added:** 2026-11-17
- **Scheduled:** Fri Nov 27, 8:00 AM (US Central) update (runs in a fresh session)
- **Decided (2026-11-17):**
  - **Converting existing habits:** Morning → by 12:00 PM, Afternoon → by 5:00 PM, Evening → by 9:00 PM.
  - **"Time running out" warning:**
    - The default is **30 minutes before** the target.
    - The default can be changed or turned off in Settings.
    - Each habit can also change or remove its own warning.
- **Shipped:** v1.11.0 (2026-11-17)

### 18. Habits in the schedule alongside tasks
- **What:** on Today, habits with a target time appear in the timeline with the timed tasks, at their target time. Anytime habits join the Anytime list with untimed tasks, and both can be dragged to reorder together.
- **Depends on:** #17.
- **Size:** medium.
- **Added:** 2026-11-17
- **Scheduled:** Fri Nov 27, 8:00 AM (US Central) update (runs in a fresh session)
- **Decided (2026-11-17):** a habit sits in the timeline at its target time, shown like "Floss · by 8:00 AM".
- **Shipped:** v1.11.0 (2026-11-17)

### 14. Journal tab and reorganised tabs
- **What:**
  - **Journal on Today:**
    - Remove the journal box at the bottom of Today; new entries are added from the **+** button.
    - On previous days that have an entry, Today shows it read-only. Nothing shows if there's no entry.
    - Entries can be edited or deleted with a long-press.
  - **New Journal tab** replaces the Stats tab, listing all entries, newest first. Probably searchable, like Completed.
  - **Habits tab** gets two tabs: **Active habits** and **Stats** (the habit stats move here). Remove the "+" at the top; the bottom "+" is enough.
  - **Workouts tab** gets two tabs: **Workouts** and **Stats** (the workout stats and progress table). Remove the "Log workout" button at the top; the bottom "+" is enough.
- **Decided (2026-11-17):** the remaining general stats (today's %, task counts, 7/30-day chart, etc.) are **removed**, not moved.
- **Open detail:** whether the journal mood picker stays (assume yes unless told otherwise).
- **Size:** medium–large.
- **Added:** 2026-11-17
- **Scheduled:** Fri Dec 4, 8:00 AM (US Central) update (runs in a fresh session)
- **Decided (2026-11-17):** keep the 5-emoji mood picker with journal entries.
- **Shipped:** v1.12.0 (2026-11-17)

### 4. Weather line on Today
- **Scheduled:** Fri Nov 27, 8:00 AM (US Central)
- **What:** a small, non-interactive line under the week strip on Today, e.g. "📍 Springfield · ⛅ 72° / 51° · 💧 20%":
  - today's high/low temperature and chance of precipitation
  - the location name
- **Other days:** when another day within the next 7 days is selected in the week strip, the line shows that day's forecast. Days past 7, and past days, show nothing.
- **Shown nowhere else.**
- **Feasible:** yes.
  - **Forecast source:** Open-Meteo, which is free with no API key and works directly from the app (no server needed).
  - **Location:** your phone's location, with a one-time permission prompt. A city typed in Settings could be a fallback.
  - **Location name:** turning coordinates into a city name needs a small reverse-geocoding lookup.
- **Notes:**
  - It needs internet. Offline, it shows the last forecast it fetched (marked as stale) or hides itself.
  - Your approximate location is sent to the weather service. Precision can be rounded to about 1 km for privacy.
  - °F/°C and units would follow a setting.
- **Size:** small–medium.
- **Added:** 2026-11-16
- **Decided (2026-11-17):**
  - **Units:** °F by default, changeable in Settings (°F/°C).
  - **Location:** the phone's location by default. If permission is denied, prompt to add a city.
  - **Location pill:** the location on the weather line is a tappable pill with an up/down chevron icon (⌃ over ⌄) showing it can be changed. This is the only interactive part of the weather line.
  - **The dropdown** lists "Current location" plus saved locations; select one, add a new one (search by city/ZIP), or delete one. The choice is remembered per profile.
- **Shipped:** v1.12.0 (2026-11-17)

### 20. Settings defaults layout, no habit time reminders, weather fixes
- **What:** Settings › Defaults pickers compact on the right; habit time-of-day Reminder removed (the "complete by" warning stays); US ZIP search (zippopotam.us); current location re-checked on opening the app (at most once a minute) and with a new pull-down-to-refresh on Today; city name looked up at ~100 m; weather line spread across the screen.
- **Added:** 2026-11-17
- **Shipped:** v1.12.1 (2026-11-17)

### 19. Toasts: fewer, a top pill, full-screen celebrations, subtle animations
- **Added:** 2026-11-17
- **Decided (2026-11-17):**
  - **Full-screen takeover** (blurred backdrop, card springs in, tap anywhere except Undo to dismiss): "Everything done for the day" (with confetti), new personal record (🏆), "Saved data couldn’t be read".
  - **Drop these toasts** (the result is already visible and undoable in place): task completed, duplicated, order updated, task added for the day you're viewing (adding to another day keeps "Added to … · View"), habit created, journal saved/updated, workout logged/saved, exercise added/saved, "Switched to X" when picked by the user, category added, "Reminders on" / "Notifications allowed", closed-app reminders on/off success (warnings/failures stay).
  - **Remaining toasts become a top pill** that drops from under the status bar (message left, Undo right; swipe up or tap to dismiss; ~4 s, 6 s with Undo; never covers the + button or tab bar).
  - **Animations:** tab switches slide/fade (150–200 ms), check-off pop + progress ring animation, list items slide in / collapse out, springier sheets, long-press menu scales from the item, streak flame flicker, pull-to-refresh spinner. Reduced Motion → fades only, no confetti.
- **Size:** medium.
- **Shipped:** v1.13.0 (2026-11-18)

### 21. Warning on a daily habit missed two or more days in a row
- **What:** if a daily habit wasn't done for 2+ consecutive days, the next day's habit row shows that (e.g. "Missed 2 days") and changes colour to a warning colour.
- **Size:** small.
- **Added:** 2026-11-23
- **Decided (2026-11-23):** days marked "missed" on purpose count toward the streak of misses; the warning clears once the habit is done. (Non-daily habits: not in scope for now.)
- **Shipped:** v1.14.0 (2026-11-23)

### 22. Tell habits and tasks apart on Today
- **What:** a coloured bar down the left edge of each Today row, one colour for habits and another for tasks, with the word "Habit" or "Task" inside the bar, rotated 90° counter-clockwise.
- **Size:** small.
- **Added:** 2026-11-23
- **Decided (2026-11-23):** colours must work in light and dark mode and not clash with priority/category colours or the #21 warning colour.
- **Shipped:** v1.14.0 (2026-11-23)

### 23. Move Completed tasks to the profile-avatar menu
- **What:** move the "Completed tasks" entry point (currently a button at the top of the Calendar tab, see #9) into the menu that opens when tapping the profile avatar. It's already searchable (#7); keep search and filters.
- **Size:** small.
- **Added:** 2026-11-23
- **Decided (2026-11-23):** remove the "Completed tasks" button from the Calendar tab; the rest of the Calendar tab stays the same.
- **Shipped:** v1.14.0 (2026-11-23)

### 24. Remove the arrow on the profile avatar
- **What:** drop the dropdown arrow next to the profile avatar; tapping the avatar still opens the menu.
- **Size:** tiny.
- **Added:** 2026-11-23
- **Shipped:** v1.14.0 (2026-11-23)

### 25. Completed tasks list: wrap long task names
- **What:** task names in the Completed list wrap onto more lines instead of being cut off.
- **Size:** tiny.
- **Added:** 2026-11-23
- **Shipped:** v1.14.0 (2026-11-23)

### 26. "Future tasks" section at the bottom of Today
- **What:** below the day's schedule, a "Future tasks" list of tasks scheduled for later days, each showing the date it's scheduled for, so they can be done ahead of time.
- **Rules:**
  - **Repeating tasks:** only the next occurrence is listed.
  - **New task-form marker:** "Must be done on this day" (or similar). Tasks with it set are left out of Future tasks.
  - Works like missed tasks carrying into later days, but in reverse: upcoming tasks appear early, at the bottom.
- **Size:** medium.
- **Added:** 2026-11-23
- **Decided (2026-11-23):**
  - **Window:** tasks in the next **2 weeks** are listed. Later ones sit behind a "More future tasks" expander, or a button that opens their own sheet.
  - **Completing early:** the task is marked complete **as of the day it was completed**, so it shows as done that day and no longer appears on its scheduled day.
  - **Stats:** not affected. Only habits are tracked in stats.
  - **Only on today's Today view.** Other days (past or future) show only that day's habits and tasks.
- **Shipped:** v1.14.0 (2026-11-23)

### 27. Notifications: show the whole habit/task name
- **What:** iOS cuts the bold notification title to one line, so long names get cut off ("Mick: 30 minutes left to read Bi…"). Move the name into the body, which wraps over several lines.
  - **Title:** profile + timing, e.g. "Mick · 30 min left".
  - **Body:** name + detail, e.g. "Read Bible – complete by 12:00".
  - Same pattern for task reminders, for both local reminders and closed-app push (`js/notify.js`, `js/push.js`, and the server's copy of the text if it builds any).
- **Size:** small (touches reminders/push, so it gets a QA review).
- **Added:** 2026-11-23
- **Shipped:** v1.14.0 (2026-11-23)

### 28. Opening an item from a notification: Complete/Missed up front
- **What:** iOS doesn't allow buttons on web-app notifications, so tapping the notification is the way in. When a task or habit is opened from a notification, its View sheet shows big **Complete** and **Missed** buttons first.
- **Already done:** if it was already completed (or marked missed) in the app, make that obvious instead, e.g. a clear "Completed at 11:42" banner with an Undo option rather than the buttons.
- **Size:** small.
- **Added:** 2026-11-23
- **Shipped:** v1.14.0 (2026-11-23)

### 29. Fixed, tighter header on every tab
- **What:** a header that stays put while the page scrolls under it (slightly see-through), and is more compact: about 56pt plus the status bar instead of about 90pt.
  - **Every tab, left:** the profile avatar (opens the profile menu, see #23/#24) plus the tab title at a smaller size (about 20pt instead of 28pt).
  - **Drop the grey eyebrow line** above titles (the greeting and counts like "3 active"). On Today, the greeting can move into the top card.
  - **Today:** ◀ ▶ arrows and the "Today" chip on the right; the week strip is pinned underneath.
  - **Calendar:** the month and its ◀ ▶ arrows.
  - **Habits and Workouts:** their sub-tabs (Active/Stats, Workouts/Stats) are pinned under the title.
  - **Completed and Journal:** the search box is pinned under the title, where there is one.
  - Detail sheets (habit detail, Settings) keep their back button in the header.
- **Size:** medium (touches every view; needs a screenshot check on iPhone sizes).
- **Added:** 2026-11-23
- **Decided (2026-11-23):** go with the layout above.
- **Shipped:** v1.14.0 (2026-11-23)

### 2. Accounts and sync across devices
- **Scheduled:** Fri Dec 4, 8:00 AM (US Central)
- **What:** sign in, and see the same tasks, habits, workouts, journal and settings on every device (e.g. iPhone + iPad + computer).
- **Feasible:** yes. It builds on the push server already running on Cloudflare (Worker + D1).
- **Things to decide or build:**
  - **Sign-in method:** passkeys (Face ID / Touch ID, no password; works in Home Screen web apps on iOS 16+), or an emailed sign-in link (needs an email-sending service).
  - **Profiles:** how they map to accounts. One account holding all profiles, or one account per person.
  - **Conflicts:** edits made offline on two devices need merging. The app already has per-item timestamps from the old-tab merge work, which helps.
  - **Privacy:** the data would live on your Cloudflare server. End-to-end encryption, where only your devices can read it, is possible but makes recovery harder if you lose every device.
  - **Storage limits:** photos and Genmoji icons count against free-tier limits. These are fine for one household.
- **Size:** large (the biggest item here).
- **Added:** 2026-11-16
- **Decided (2026-11-17):**
  - **Sign-in:** a **passkey** (Face ID / Touch ID), with a **username + password as backup** sign-in. Store passwords only as a strong salted hash (e.g. PBKDF2 via WebCrypto on the Worker) and rate-limit attempts.
  - **One account holds all profiles** (a household account).
  - **End-to-end encryption on:** only the user's devices can read the data. The password can unlock the encryption key, plus a one-time **recovery key** to save, so the data isn't lost if every device is lost.
  - **Photos sync too:** task photos and habit image icons.
  - **Devices:** all of them (iPhone, iPad, computers), so test across Safari, Chrome and Firefox.
- **Decided (2026-11-24):**
  - **Conflicts:** the latest edit wins (per item, by its timestamp).
  - **First sign-in on a device:** ask which profiles to sync to the account; the user can pick one or more, or none.
  - **Device-only profiles:** profiles not synced stay on the device, untouched. While signed in, each one shows a persistent "on this device only" indicator wherever it makes sense (e.g. the profile menu and avatar). The indicator stays until that profile is synced to the account.
  - **Adding a profile while signed in:** the user chooses where it's saved: this device only, or the account.
  - **Signing in on another device that has its own profiles:** offer to migrate those profiles into the account.
  - **Unique names:** every profile name in an account must be unique. If a device profile has the same name as an account profile, the app asks the user to rename the device profile before merging it into the account.
  - **The "On this device only" mark shows before sign-in too** (decided 2026-11-24).
  - **Phased release:**
    - **Phase 1 – shipped in v1.15.0 (2026-11-24):** account and sign-in (password **and passkeys**, with rate limiting), end-to-end encryption plus a recovery key, and sync of profile data (tasks, habits, workouts, journal, settings), including the profile-selection, device-only and migration rules above. Design: `SYNC.md`.
    - **Phase 2 – shipped in v1.16.0 (2026-11-25):** task photos sync (habit image icons already sync inside the habit record since phase 1).
  - **Follow-ups decided during phase 1 QA:** profile order is per device (only names/avatars sync); deleting a whole kept copy only removes it from that device; a kept copy deleted from the account elsewhere stays on the device as device-only.
  - **Defaults chosen for phase 1 (change if wanted):** creating an account needs the server's register key (the reminders one), so strangers can't use the server; signing out asks "keep copies on this device" (default) or "remove"; deleting a synced profile deletes it everywhere (the confirm says so); Settings › Account offers change password, sign out other devices, and delete account.

### 30. Sign in first on a new install; picker options; device-only tag layout
- **What:**
  - On a brand-new install (no profiles yet), offer "Sign in to your account" before a default profile is created; otherwise "Get started on this device" as today.
  - After signing in, each device profile gets a choice: sync to the account, keep on this device only, or delete from this device.
  - Fix the "On this device only" tag in the profile menu, which overflows its row.
- **Added:** 2026-11-24
- **Shipped:** v1.15.1 (2026-11-25), with a fix that rebuilds a damaged profile list instead of starting over

### 31. Clear out completed tasks in bulk by date
- **What:** an easy place to delete completed tasks in bulk by date, for when storage gets low.
- **Defaults (change if wanted):**
  - **Where:** a new **Storage** section in Settings showing how much space is used (data and photos), with **Clear completed tasks**. The Completed tasks screen gets a shortcut to it. When storage is nearly full, the existing "storage full" messages link there.
  - **By date:** "Completed before" with quick picks (older than 1 month, 3 months, 1 year) or a custom date. Before deleting it shows how many tasks and photos, and how much space that frees.
  - **Repeating tasks (decided 2026-11-24):** old completions of running repeating tasks can be cleared too. The task keeps repeating; occurrences before the date no longer exist (not shown, not missed). Stored as `clearedBefore` on the task (schema v7). A finished series is cleared like a one-off.
  - **Safety:** a confirm, then Undo on the result. For a synced profile it also deletes them from the account and other devices (the confirm says so). Habits, workouts and the journal are never touched.
- **Added:** 2026-11-24
- **Shipped:** v1.16.0 (2026-11-25)

### 32. Bug: Settings jumps (scrolls) when a setting changes
- **What:** changing the accent colour, the week's start day, the theme, etc. makes the Settings screen scroll. It must stay exactly where it was.
- **Likely cause:** every change re-renders the whole screen (`render()` in `js/app.js` replaces the view); the scroll position and the tapped control's focus aren't kept.
- **Type:** bug. **Size:** small.
- **Added:** 2026-11-24
- **Shipped:** v1.15.1 (2026-11-25): scroll is kept only after the user's own tap; background refreshes never scroll
- **Still flickered (user, 2026-11-25, signed in):** the real cause was Settings › Account: every re-render rebuilt the passkeys/devices block as a one-line "Loading…" until the server answered, so everything below jumped up for a moment. **Fixed in v1.16.1:** the last answer is cached and shown at once; the background refresh only touches the block when something changed (t48).

### 34. Profile editing moves into Settings › Account
- **What:** remove the Settings › Profile group (and its Switch button – switching profiles is only done from the avatar menu); each profile row in the Account section gets its own Edit button on the same line. The active profile is marked "current".
- **Added:** 2026-11-25
- **Shipped:** v1.16.1 (2026-11-25). Signed out, the Account section lists the profiles too; with no account server set up, a plain Profiles group shows the same list.

### 33. Register key syncs with the account
- **What:** the reminders register key (Settings › Reminders › Advanced) travels with the account, end-to-end encrypted like the rest of the data, so a newly signed-in device gets closed-app reminders without typing it again.
- **Rules:** it's an account-level secret (not per profile); never shown in plain text in logs or exports; a key typed on a device updates the account's copy (latest wins); signing out leaves the device's copy as it is.
- **Added:** 2026-11-24
- **Shipped:** v1.16.0 (2026-11-25)

### 35. Invite friends: invite codes + setup wizard
- **What:** the owner can send the GitHub Pages link to friends; a wizard gets each friend to closed-app reminders and sync with as little typing as possible, without ever sharing the owner's register key.
- **Decisions (user, 2026-11-25):** per-friend invite codes (not the shared register key, not open sign-up); limits raised to **25 accounts / 60 devices** (`MAX_ACCOUNTS`, `MAX_DEVICES` in `server/wrangler.toml`).
- **Invite codes (server):** table `invites` (code hash, name/label, created, expires, used_at, account_id, revoked). Created/listed/revoked by the owner with `X-Register-Key` (`POST/GET/DELETE /api/invites`). A code is short, typeable, unambiguous (e.g. `7K3-QX9`, no 0/O/1/I), stored only as a hash, single-use, expires after 30 days unused; rate-limited like the register key. Account creation accepts either the register key or an unused invite code (the code becomes used by that account, atomically: two simultaneous uses → one wins). Push device sign-up (`/api/register`) also accepts a signed-in account session, so invited friends never need the register key. Revoking an *unused* code makes it unusable; a used one just shows who used it (removing a friend's account is not part of this item).
- **Owner UI:** Settings › Account (owner = this device has the register key) › **Invite someone**: optional name → shows the code, a share link (`…/daily-tracker/#invite=CODE`), Copy / Share (Web Share sheet). A list of invites (name, unused/used by username/expired) with Revoke for unused ones.
- **Friend wizard:**
  - Opened in a browser tab on iPhone/iPad (not installed): an "Install first" screen with illustrated steps (Share › Add to Home Screen › open from the icon). If the link has `#invite=CODE`, show the code big with a **Copy code** button (Safari and the Home Screen app don't share storage, and `start_url` drops the fragment). Other browsers that support closed-app push without install: go straight on.
  - In the installed app on a fresh install (or the link's code is present): "Get set up" steps, each skippable and reachable later from Settings: (1) **Invite code** (paste/type, prefilled from the link or clipboard paste button, checked with the server); (2) **Account** (existing create-account flow: username, password, recovery key, profile picker, offer passkey); (3) **Notifications** (one button: permission → device sign-up via the account session → "Send a test notification"). Ends on a done screen summarising what's on.
  - Existing "Sign in to your account" path stays for the owner's own new devices.
- **Every platform, one link (user, 2026-11-25):** each person sees only the steps for their own device (no iPhone steps elsewhere, no other-OS steps on iPhone). Detection in one module (feature detection first; user agent only for iOS/iPadOS and in-app browsers). iPhone/iPad tab → install first (Safari: Share › Add to Home Screen; other iOS browsers: open in Safari); iOS < 16.4 → no gate, reminders only while open; Android → no gate, optional one-tap Install (or menu instructions); desktop → no gate, optional Install only where the browser offers it, note that reminders arrive while the browser is running; in-app browsers (Instagram, Gmail, …) → "open in your browser" first; no push support → skip the permission step; permission denied → a re-allow hint for that platform only.
- **Rules:** the owner's register key never goes to invited accounts (#33 syncs it only within the owner's own account); user text escaped; reminder notes only when reminders *won't* arrive with the app closed.
- **QA:** server + security change → fresh QA review before release (done: ship after fixes; all 8 findings fixed – per-account cap of 5 notification devices, invited accounts never get the register key, purge hardening, wizard fixes).
- **Added:** 2026-11-25
- **Shipped:** v1.17.0 (2026-11-25). Server: D1 migration 0002 + invites table applied, Worker deployed with 25 accounts / 60 devices.

### 36. Count habits: past-day dots count one at a time
- **What:** on the Habits tab (active habits), tapping a completion dot for a previous day of a count habit adds one completion per tap, as tapping today does, instead of marking the whole day done.
- **Added:** 2026-11-25
- **Decided (2026-11-25):** taps keep counting past the target (+1, +2… per #37). To undo a mistaken tap on a past day, long-press that dot for − / + / Done (as #38).
- **Shipped:** v1.18.0 (2026-11-26)

### 37. Count habits: "+N" badge when going over the goal
- **What:** at the goal, the dot is filled with a checkmark (as now). Above the goal, a small badge appears on the dot: **+1** at goal + 1, **+2** at goal + 2, and so on.
- **Added:** 2026-11-25
- **Decided (2026-11-25):** the badge shows on both Today's rows and the Habits tab dots.
- **Shipped:** v1.18.0 (2026-11-26)

### 38. Long-press a counter for quick + / −
- **What:** long-pressing a count habit's counter shows + and − buttons to add or remove completions quickly, plus a **Done** button to close them.
- **Note:** a long-press on the row still opens the item menu; only a long-press on the counter itself opens + / −.
- **Added:** 2026-11-25
- **Decided (2026-11-25):** + / − on both Today's rows and the Habits tab dots (past days too, see #36).
- **Shipped:** v1.18.0 (2026-11-26)

### 39. Swipe actions on tasks and habits (Today and Habits tabs)
- **What:** swipe right on a task or habit row → view details; swipe left → mark as missed. These are defaults: Settings lets you pick the action for each direction.
- **Note:** today, a horizontal swipe anywhere on Today changes the day. A swipe that starts on a row will do the row action instead; the day can still be changed by swiping elsewhere and with the week strip.
- **Added:** 2026-11-25
- **Decided (2026-11-25):**
  - **Actions to choose from in Settings:** View details, Mark missed, Complete, Edit, Delete (with Undo), Off.
  - **Swiping a habit on the Habits tab** acts on *today*.
  - **Two actions per side, like iOS Mail:** swiping partway reveals two action buttons for that side; tap either one. Swiping all the way through commits the outermost action. Settings picks both actions (inner and outer) for each side.
  - **Defaults (change if wanted):** right: outer View details, inner Complete; left: outer Mark missed, inner Edit.
- **Shipped:** v1.18.0 (2026-11-26)

### 40. Count habits: complete-by times for all instances or each instance
- **What:** for a count habit with a target (e.g. 3) and "by a certain time":
  - By default the field reads **Complete all by** with one time.
  - A checkbox **Complete each by a time** shows one "Complete by" field per instance (3 for a target of 3).
  - The **Warn me before** setting is shared by all instances (no separate value per instance).
- **On Today:** still one row per habit. It shows the earliest complete-by time that is still active. An instance's time stays active until that instance is completed or its time passes, then the row moves on to the next instance's time. Example: the 1st time passes with no completion and you tap once. That completion counts as the 1st instance, and the row shows the 2nd instance's time until the 2nd completion or until that time passes, and so on.
- **Added:** 2026-11-25
- **Decided (2026-11-25):** with per-instance times, the "Warn me before" reminder fires for each instance's own time, only while that instance isn't done yet. If the target goes down (e.g. 3 → 2), the extra times are dropped.
- **Shipped:** v1.18.0 (2026-11-26)

### 41. Calendar tab → pull-down month calendar on Today; all-time stats → avatar menu
- **What:**
  - Remove the Calendar tab.
  - On Today, pulling down on the week strip expands it into the full month calendar shown on the Calendar tab today: habit completion shading, task dots, mood, workout and starred days, plus the legend (screenshot, 2026-11-25). The rest of Today moves down.
  - Scrolling, or tapping a date, shrinks it back to the week strip. After scrolling, the strip shows what it showed before; after a tap, it shows the week of the tapped day, with that day selected.
  - The all-time stats move to the avatar menu.
- **Added:** 2026-11-25
- **Decided (2026-11-25):** "all-time stats" means the summary on today's Calendar tab; the avatar menu opens it as its own screen.
- **Shipped:** v1.18.0 (2026-11-26)

### 42. Remove the progress card at the top of Today
- **What:** remove the progress card from the top of the Today tab entirely.
- **Added:** 2026-11-25
- **Decided (2026-11-25):** the day's % ring disappears completely; it doesn't move anywhere else.
- **Shipped:** v1.18.0 (2026-11-26)

### 43. The focused text box always stays above the on-screen keyboard
- **What:** whenever the on-device keyboard opens, the text box being typed into must be pushed up / scrolled so it sits fully above the keyboard and anything attached to it (iOS accessory/autofill bar), everywhere in the app. Known failing place: entering an invitee's name (Settings › Account › Invite someone). Expected: more places.
- **Added:** 2026-11-25
- **Shipped:** v1.18.0 (2026-11-26)

### 44. Reminder text encrypted so only the phone can read it
- **What:** closed-app reminder text (task/habit names, times) is no longer stored on the push server in plaintext: each device encrypts it with its own key and only that device can read the notification. Applies to everyone.
- **Added:** 2026-11-25
- **Shipped:** v1.18.0 (2026-11-26)

### 45. Swipe to delete revoked invites
- **What:** in Settings › Account › Invite someone, a revoked invite can be swiped left to delete it for good (Undo for a few seconds). Only revoked invites.
- **Added:** 2026-11-25
- **Decided (2026-11-25):** invites of any status (unused, expired, used) can be revoked; Delete only once revoked. Revoking a used invite only marks the list entry ("Revoked · used by <username>"); the friend's account and devices are untouched.
- **Shipped:** v1.18.0 (2026-11-26)


### 47. Habits with no goal ('no goal habits')
- **What:** Habits can be added just to record when they happen: no day count or target. All no-goal habits are grouped together at the bottom of the Today page.
- **Decided (user, 2026-11-30, mockup review):** no "+ Log" button. Each no-goal habit shows a plus sign in the circle's place that fills with that day's count; tap = +1; press and hold opens the same −/+ pad counted habits use.
- **Decided (main session, 2026-11-30):** no-goal habits have no target, no streak, no "missed" warnings, and do not count toward day progress/percentages or stats completion rates; habit detail shows the per-day counts (history). They can't be marked missed. Creating one: a "No goal" option in the habit form. Schema change: goal type `none` (migration 8 → 9, import validation and sync normalizers accept it; old data loads unchanged).
- **Decided (user, 2026-11-30):** No-goal group stays above Future tasks.
- **Built (v1.21.0):** goal type `none`; Today group "No goal" (after Anytime, above Future tasks); plus circle fills with the day's count; tap +1, hold = − / + pad (no target shown); habit detail "History" list; Habits tab shows "N this week" instead of a streak.
- **Added:** 2026-11-30 (feedback #1)
- **Shipped:** v1.21.0 (2026-11-30)

### 48. Dropdowns don't close after choosing
- **What:** Choosing a swipe action from the dropdown in Settings leaves the menu open. Same for other dropdowns in the app. Fix them all.
- **Added:** 2026-11-30 (feedback #2)
- **Shipped:** v1.20.0 (2026-11-30)

### 49. Dropdowns match the app's look and feel
- **What:** Every dropdown/select in the app should be styled like the rest of the app.
- **Added:** 2026-11-30 (feedback #3)
- **Shipped:** v1.22.0 (2026-11-30). Every `select.input` has an accent caret and the app's input look; on touch screens a tap opens an app-styled list in a sheet (`js/picker.js`, `initSelectPickers`), while the native `<select>` stays the source of truth (keyboard, screen readers, desktop mouse, existing handlers; #48 blur kept).

### 50. Smooth calendar expand/collapse
- **What:** Animate the calendar expansion in and out smoothly.
- **Added:** 2026-11-30 (feedback #4)
- **Shipped:** v1.22.0 (2026-11-30). The header's height eases between sizes (~250 ms, `animateHead` in `js/views/today.js`); closing through a re-render (picked day, Today chips) animates the new header from the old height; no animation under `prefers-reduced-motion`.

### 51. Settings sheet overhaul
- **What:** Rearrange Settings to be more usable: tabs, collapsible sections, sub-sheets behind buttons or compact layouts. Put settings where they make sense (e.g. workout settings linked from the Workouts page). Things needed only once should not sit prominently at the top. Settings that aren't obvious get a small tappable ⓘ that opens an explanation modal.
- **Decided (user, 2026-11-30, mockup review):** workout settings stay in Settings only (no link from the Workouts tab; Settings is reachable from every tab). Mockup layout approved: category list → sub-pages, Advanced / Your data at the bottom, ⓘ info popups.
- **Added:** 2026-11-30 (feedback #5)
- **Shipped:** v1.23.0. Settings home = category list + account card + version line; pages `#settings/<general|today|reminders|weather|workouts|journal|account|profiles|data|advanced>` and `#settings/ownserver`; `#settings/all` is the old single long page (not linked in the UI; older test suites use it). Journal & sleep has no settings yet (a note). ⓘ via `js/info.js`. Tests `tests/t62.js`.

### 52. Today button collapses an expanded calendar
- **What:** Tapping the Today button while the calendar is expanded should collapse it.
- **Added:** 2026-11-30 (feedback #6)
- **Shipped:** v1.20.0 (2026-11-30)

### 53. Sleep tracking (with the journal)
- **What:** Off by default. Journal tab gets a Stats tab for sleep and journaling stats. Settings: a daily reminder to record sleep and/or one to journal (each on/off). Another option: an in-app pop-up modal (not a phone notification) the first time the app is opened each day, with a time (e.g. first open after 6 am); it can be snoozed until the next app open. Sleep asks 'How did you sleep?' with 5 options (1 worst to 5 best); optional estimated time to sleep, time woke up, and number of interruptions. Every field is optional each day. 'How did you sleep?' replaces the journal's mood option; the journal is just the journal.
- **Decided (user, 2026-11-30, mockup review):** mockup approved.
- **Decided (2026-11-30):** the old mood options are deleted from the code altogether (no migration, nothing kept).
- **Added:** 2026-11-30 (feedback #7)
- **Shipped:** v1.24.0 (2026-12-01). Settings › Journal & sleep (`settings.sleep`: on, askTime, sleepReminder, journalReminder), the morning check-in (`js/sleep.js`, first open after the set time; Later = ask again next open; Skip today stores `skipped: true`), Journal tabs Entries / Stats (`js/views/journalStats.js`), daily reminders through the local timers and the closed-app push rules (kind `task`, url `./#journal`, no server change). New data `sleep: { date: { rating, asleep, woke, wakeups } }` (schema 11, import validation, sync records `sleep/<date>`). The journal mood is removed from the code; old entries keep their note (a mood-only entry has nothing left). Tests `t66`.

### 54. Welcome-tour habits
- **What:** In the optional preloaded habits: remove Morning stretch; add Morning prayer and Evening prayer.
- **Decided (user, 2026-11-30):** Morning prayer complete-by 9:00 AM; Evening prayer complete-by 11:59 PM.
- **Added:** 2026-11-30 (feedback #8)
- **Shipped:** v1.20.0 (2026-11-30)

### 55. Delete a profile and its data
- **What:** Add a way in Settings to delete a profile and all its data. Not recoverable.
- **Added:** 2026-11-30 (feedback #9)
- **Shipped:** v1.23.0. Settings › Profiles: a Delete button per profile (two confirms, "not recoverable"; the last profile can't be deleted), the same path as the profile menu (`confirmDeleteProfile`, synced profiles are removed from the account via `profileDeleted`).

### 56. Custom accent colour
- **What:** Add an option for a custom accent colour.
- **Decided (user, 2026-11-30):** ready-made colours (checked for light and dark mode) **plus** a free colour picker.
- **Added:** 2026-11-30 (feedback #10)
- **Shipped:** v1.22.0 (2026-11-30). Settings › Appearance: 9 ready-made colours (added Violet, Cyan, Graphite, all readable in light and dark) plus a free colour picker. `settings.accent = 'custom'` + `settings.accentCustom` (`#rrggbb`); light/dark shades derived in `js/theme.js` `deriveAccent` (>= 4.5:1 for white text on the light accent, >= 5:1 against the dark surface for the dark accent). Bad hex/ids fall back safely. Schema 10 (migration 9→10).

### 57. Swipe-action settings mockup and new defaults
- **What:** Show a mockup of a line item with the two swipe actions on each side; tapping one lets you change its action. Defaults: outer swipe right = mark missed; outer swipe left = complete. Remove swipe actions from the Habits page.
- **Decided (user, 2026-11-30, mockup review):** inner swipe defaults: swipe right inner = Edit, swipe left inner = Details (outer: right = Missed, left = Complete).
- **Added:** 2026-11-30 (feedback #11)
- **Shipped:** v1.22.0 (2026-11-30). Settings › Swipe actions is a mockup row with the four buttons (a native select laid over each, so a tap opens the action list); swipe actions removed from the Habits tab (Today rows only). Migration 9→10: swipe settings still exactly the old defaults become the new ones; changed ones are kept.

### 58. Pull down at top does nothing
- **What:** Swiping down from the top of the page should do nothing; nothing moves.
- **Added:** 2026-11-30 (feedback #12)
- **Shipped:** v1.20.0 (2026-11-30)

### 59. Remove the duplicate time under the title
- **What:** Habits and tasks already show their time/'by time' on the left; don't repeat it under the title.
- **Added:** 2026-11-30 (feedback #13)
- **Shipped:** v1.20.0 (2026-11-30)

### 60. Avatar photo gets habit-icon features
- **What:** Avatar photos allow Genmoji etc. like habit icons. For both avatars and habit icons, scale, rotate and position emoji/Genmoji the way an uploaded image can be.
- **Added:** 2026-11-30 (feedback #14)
- **Shipped:** v1.22.0 (2026-11-30). Avatars: a "Use image / Genmoji" panel (paste Genmoji, emoji or image) like habit icons, plus Scale / rotate for an emoji or photo avatar. Habit form: Scale / rotate for emoji, Genmoji and photo icons. An adjusted emoji is stored as a small PNG icon (the emoji text stays as the fallback) and an adjusted avatar emoji is baked onto its colour as a JPEG photo avatar. One editor: `js/cropper.js`.

### 61. Counted-habit circle fill is wrong
- **What:** On counted habits the circles fill oddly: sharp edges sometimes go outside the circle, it doesn't look like a pie slice, and part of the border is filled while another part is dimmed.
- **Added:** 2026-11-30 (feedback #15)
- **Shipped:** v1.20.0 (2026-11-30)

### 62. Stray dash on first tap of a counted habit
- **What:** Tapping a counted habit the first time shows a dash to the left of the large circle. Find out what it is and fix it.
- **Decided (user, 2026-11-30):** remove the − button; press and hold for the −/+ pad.
- **Added:** 2026-11-30 (feedback #16)
- **Shipped:** v1.20.0 (2026-11-30)

### 63. Dim checkmark remains after un-completing a habit
- **What:** After completing and then un-completing a habit, a dim checkmark stays. It should animate out and fade away.
- **Added:** 2026-11-30 (feedback #17)
- **Shipped:** v1.20.0 (2026-11-30)

### 64. Habit cards must wrap all fields
- **What:** Task items wrap fine on Today but habits do not. Every field on the cards should wrap.
- **Added:** 2026-11-30 (feedback #18)
- **Shipped:** v1.20.0 (2026-11-30)

### 65. Swipe actions close with any opposite swipe
- **What:** When swipe actions are open, any swipe in the opposite direction closes them, not only a full swipe back.
- **Added:** 2026-11-30 (feedback #19)
- **Shipped:** v1.20.0 (2026-11-30)

### 66. Page-peel swipe animation
- **What:** Replace the slide animation with a page peel, like turning a page, that reveals the swipe actions.
- **Added:** 2026-11-30 (feedback #20)
- **Decided (user, 2026-11-30, prototype review) – replaces the "page peel" idea:** a **lift-out** swipe. The row pops toward you (scale 1.07 over the first ~28 px, deeper shadow) and slides level sideways (no rotation, no arc). A recessed slot shows behind it; the two actions sit in darker wells and rise like elevators (scale 0.5 → 1 with a small overshoot, dark overlay fading), outer first, then inner. A short swipe holds open; past halfway the outer action widens to fill the slot and the row slides away, then it fires. `prefers-reduced-motion`: plain slide.
- **Shipped:** v1.22.0 (2026-11-30). One `render()` in `js/rowSwipe.js` holds the whole reveal (transform/opacity only; the row's card look moves to `li::after` while swiping, the slot/wells are counter-transformed so they stay put). Open width 158 px, wells 74 px.

### 67. Some reminders show generic text
- **What:** Some notifications still arrive with generic reminder text instead of the detailed text, even without 'hide reminder text'. Probably habits made before reminders were encrypted. Investigate and fix.
- **Decided (main session, 2026-11-30):** investigate (suspected: items/rules created before reminder text was encrypted have no encrypted text and are never re-uploaded); fix client-side so every existing reminder gets its detailed text, one-time re-upload of rules on update; no server secret or device changes.
- **Built (v1.21.0):** root cause: a server rule without readable `enc` (rules stored before 1.18.0 and stripped by migration 0003, or sealed under another device key) makes the service worker show the generic "Reminder / Open Daily Tracker to see it"; the app re-sent only when the schedule hash changed (or on open), and a key mismatch was never flagged. Fix: `push.js` re-sends the whole schedule once per device after this update (`sealedV` / `RESEAL_VERSION`), and the service worker now flags a push sealed under another key so the app re-sends.
- **QA round (v1.21.0):** live data showed the phone's last schedule upload was days old although the app opens daily, so the upload was not landing. A realistic schedule is accepted by the real Worker (t60), so the likely cause is client-side: an exception while building/sealing the rules rejected silently (no error, no retry, Settings still "On"), or a hung request/lock blocking every later sync. Now: failures before the upload are recorded, warned about and retried; a hung sync is abandoned after 20 s / 60 s; requests time out after 30 s; an upload older than 36 h stops counting as "covered" (local timers resume) and Settings says so; a push with no `enc` also flags the app to re-send.
- **Update (QA, v1.21.0):** live D1 showed the phone's schedule last uploaded Nov 27 while the app synced daily; the server accepts the schedule (t60), so the cause is client-side: `syncNow` errors were swallowed and requests could hang. Fixed with error state + retry/backoff, timeouts, and a 36 h "not reached the server" fallback to local timers. Confirm on the phone after the update.
- **Added:** 2026-11-30 (feedback #21)
- **Shipped:** v1.21.0 (2026-11-30)

### 68. Decide about 'Sign in with Google' (household)
- **What:** Help decide whether to keep the household Google sign-in (set up with another bot, shared with other apps).
- **Decided (2026-11-30):** remove the ToozBudgeting connection (`js/household.js`, `js/householdConfig.js`, the toozbudgeting-bank Worker use, `tests/t56.js`, `tests/household-server.js`, the SYNC.md section). Keep a standalone Google sign-in for Daily Tracker: **Google plus a passphrase, staying end-to-end encrypted** (Google proves who they are, a passphrase unlocks the data key on each new device, the recovery key stays; the server holds nothing that can decrypt). The Google OAuth client belongs to the owner's one server.
- **Decided (user, 2026-11-30, later):** **no connection to ToozBudgeting at all**. Google sign-in is an **optional** way in, alongside username + password (which stays; **no switch to email**). Google + passphrase as above, with Daily Tracker's **own** Google OAuth client (the owner creates it in Google Cloud when Release 4 is built).
- **Added:** 2026-11-30 (feedback #22)
- **Removal shipped:** v1.23.0: `js/household.js`, `js/householdConfig.js`, `S.signInWithLink`, `tests/t56.js`, `tests/household-server.js` and the docs are gone; accounts with `via: 'google'` stay normal signed-in accounts. Google + passphrase sign-in **Shipped v1.23.1** (#68 fully done): optional "Continue with Google" on the first screen, the sign-in sheet and Create account; Settings › Account & sync › Add/Remove Google sign-in, Change passphrase, Add a password (Google-made accounts have none until added); popup mode, no redirect URI; server stores only a hash of `sub` + the passphrase wrap (migration 0005, var `GOOGLE_CLIENT_ID`). See SYNC.md › Google sign-in; tests `t64`, `server/test/google.test.mjs`.

### 69. Clean up sign-in, sync and reminders setup
- **What:** Tidy the sign-in settings. Staying on device only is fine. Explain how sign-in, sync and reminders-with-server work. A person who gets the app link should be walked through setting it all up for themselves, with an option to copy an AI prompt that guides them. As simple as possible.
- **Decided (2026-11-30):** one server (the owner's) for everyone invited, via invite codes. Walkthrough covers install, account (invite → Google or password) and reminders. Connecting your own server shrinks to a short advanced note (existing URL fields stay). **Updated 2026-11-30:** it becomes the Settings › Advanced "Use your own server" walkthrough described in #46 (backup → own server via AI prompt → import).
- **Decided (user, 2026-11-30, later): strongly encourage, never require, an account.** The first screen leads with sign-in (Google or username/password); "Use without an account" sits behind a warning (data lives only on this phone; closed-app reminders are off), plus an occasional "back up or sign in" reminder. Deleted friends (#46) keep using the app on their device.
- **Added:** 2026-11-30 (feedback #23)
- **Shipped:** v1.23.0. First screen: Sign in / I have an invite / Use without an account (behind a warning); backup nudge for device-only users with data (`js/nudge.js`, every 14 days, local date in `dailyTracker:backupNudge`; automation skips it unless `dailyTracker:nudgeTest` is set); ⓘ explanations for sign-in, sync and reminders.

### 70. Pinch-to-scale and two-finger rotate for images
- **What:** Avatar and habit-icon images shouldn't rotate in 90° steps only. Support pinch to scale and two-finger rotate, also when editing an existing image.
- **Added:** 2026-11-30 (feedback #24)
- **Shipped:** v1.22.0 (2026-11-30). The editor takes any rotation (two-finger twist, Angle slider, shift+wheel, plus the 90° button) and pinch scale, for new and for existing images (a stored icon/avatar is edited again from its stored image). Transparent images/emoji can be scaled below the frame (min 0.4×).

### 71. Sticky tab menu scrolls after the app stays open all night
- **What:** After the app was open overnight, the sticky tab menu began scrolling with the page when reopened (user has a screenshot).
- **Added:** 2026-11-30 (feedback #25)
- **Shipped:** v1.20.0 (2026-11-30)

### 72. Missed and Completed section on Today
- **What:** Move completed habits and tasks into the Missed section and rename it 'Missed and completed'. Place that section above the schedule but below missed tasks from previous days.
- **Decided (user, 2026-11-30, mockup review):** mockup approved.
- **Decided (main session, 2026-11-30):** everything marked complete or missed today leaves the Schedule/Anytime and appears in "Missed and completed"; un-completing returns it to the Schedule. Hidden when empty. The old "Unfinished from earlier" card is now "Missed earlier". The section is not collapsible.
- **Added:** 2026-11-30 (feedback #26)
- **Shipped:** v1.21.0 (2026-11-30)

### 73. Late-completed tasks count on the day completed
- **What:** A task from an earlier day that is completed later is marked complete for the day it was completed, and shows in that day's Missed and completed section.
- **Decided (2026-11-30).**
- **Decided (main session, 2026-11-30):** completing an overdue task from an earlier day records it as completed on the day it was actually completed (today's local date key): it shows in today's "Missed and completed" with "· from <original short date>", counts toward today's completion, and its original day shows it as missed (not completed) in history/calendar/stats. The original due date stays stored. Recurring tasks: the late completion is credited to the completion day the same way. Undo restores exactly.
- **Built (v1.21.0):** one-off: `done` + `doneOn` (the day finished, later than `date`); `occursOn`/`isTaskDone` put it on both days (done only on `doneOn`). Repeating: ticking a past occurrence leaves it not done on its day and adds a done one-off copy dated today with `lateOf` = {series id, occurrence date} (un-check removes the copy). Applies to any not-done task ticked on a day before today. Server (`server/src/recur.js`) needs no change.
- **Added:** 2026-11-30 (feedback #27)
- **Shipped:** v1.21.0 (2026-11-30)

### 74. Missed habits show tick marks on habit details
- **What:** Habit details show little tick marks on days marked missed. Marking missed should do nothing different except hide the item in the Missed section of Today.
- **Added:** 2026-11-30 (feedback #28)
- **Shipped:** v1.20.0 (2026-11-30)

### 75. Bible reading plan habit
- **What:** If a habit is added that looks like Bible reading (Bible reading, read the Bible, Bible…), ask whether to add a Bible-in-a-year plan. This makes a special habit type: instead of the completion circle, a button opens the plan sheet. First time: a form for which plan and the start date. Offer the 10 most-used plans (Bible in a year, twice a year, and more intensive plans suited to Reformed Baptists). Setting: the habit counts complete for the day on either 'any Bible reading' or 'must complete the day's plan readings'. Missed day: the plan moves out one day and shows '[#] days behind' (none when on time); more misses keep pushing the end date and the count. Example: miss a day with Matt 1–3 → that day is missed; next day reading those chapters completes the next day's habit and the plan is 1 day behind; reading both days' readings completes the habit and catches the plan up, but the missed day stays missed. The sheet shows only that day's reading, each passage its own line to tick, plus a 'show me tomorrow's readings' button to get ahead or catch up. Reading a whole next day moves the end date left one day, and the next day shows the next readings. Partial reading of the next day: that day shows the same plan again with finished passages ticked, and the end date doesn't change; a full day plus a partial moves the end date left one day and the partial day shows its ticked passages.
- **Decided (user, 2026-11-30, mockup review):** passages are checked off with the same marker as habits on Today (tap to complete, tap again to uncomplete), not tick boxes. Mockup otherwise approved.
- **Decided (user, 2026-11-30):** launch with **3 plans**: M'Cheyne, a straight (canonical) Bible in a year, and a chronological plan. More can be added later.
- **Added:** 2026-11-30 (feedback #29)
- **Shipped:** v1.24.0 (2026-12-01) with Bible in a year and Chronological; **M'Cheyne shipped v1.25.0** from the user-supplied calendar PDF (365 days, four readings each: family 1, family 2, secret 1, secret 2; fixture `tests/fixtures/mcheyne.json`, which the test checks day by day). Two typos in the PDF were corrected: Mar 6 secret 2 = 2 Corinthians 5, May 11 secret 1 = Isaiah 9:8-21, 10:1-4. M'Cheyne is first in `PLANS` and the default in the setup sheet; stored ids unchanged. Default selection is now M'Cheyne (was Bible in a year in v1.24.0). **Also v1.25.0: Bible in 90 days** (`days90`): whole chapters in canonical order in 90 days, generated by us (weight per chapter = half verse volume, half chapter count; Psalms use real verse counts, other books the book's average verses per chapter; dynamic programming over contiguous days), 9-18 chapters a day. Plans now have their own length (`planLength(planId)` in `js/bibleLogic.js`; end date = start + length - 1; finished after the last day). Stored plan days are capped at the longest plan (`PLAN_DAYS` = 365) in import, store and sync validation so switching plans never drops ticks; days past a plan's end are kept but not shown. Picker order: M'Cheyne, Bible in a year, Bible in 90 days, Chronological. Habit field `bible: { plan, start, mode: 'any' | 'plan' }`, progress `state.bible = { habitId: { planDay: [date|null per passage] } }` (schema 11, import validation, sync records `bible/<habitId>/<day>`), maths in `js/bibleLogic.js` (end date = start + 364 + (scheduled day - days read - 0 or 1); see the header comment), UI in `js/biblePlan.js`. Detection: a new habit whose name has the word Bible (not school, class, club, app, store, memorise). The sheet opens on the first unfinished day (or the day just finished today) and "Show me tomorrow's readings" goes on from there. A partial day never moves the end date. Tests `bibleLogic` (node), `t65`.
