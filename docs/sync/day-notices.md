# Daily task lists (item 8, server 3.3.0; every task of the day since server 3.8.0)

Mick (2026-12-14): "a notification to go out for each member at the start of the day (default is 6am, but it's configurable in the settings) that lists the anytime tasks only for that day that are assigned to them. No need to put household tasks there unless the household task is assigned to them for that day. Another notification goes out (again, configurable) when it's 4pm for any anytime tasks that have still not been done for that day." He picked "the server builds them" (over lists the phone builds ahead of time), so the list is right on the day even when no phone was opened.

Mick (2026-12-21): "it should include all tasks for that day whether they are anytime tasks or not." Timed tasks joined the list (server 3.8.0).

## The setting

- `settings.dayLists = { am: 'HH:MM' | null, pm: 'HH:MM' | null }`, default `{ am: '06:00', pm: '16:00' }`; `null` turns that list off. Synced like any setting (`<pid>/set/dayLists`); older apps skip the unknown key.
- Settings › Reminders › **Daily task lists** (signed-in accounts only): a switch and a time per list. `js/dayLists.js`.
- The app sends `PUT /api/account/day-notices { am, pm, tz }` (tz = the phone's `Intl` zone) after a sync cycle when the times, the zone or the account changed, at most once a day otherwise, and at once on a change in Settings. A 404 (a server before 3.3.0) is remembered for a day.

## Server

- Table `day_notices (account_id PK, am, pm, tz, next_at, next_kind 'am'|'pm', next_date, updated_at)` (migration 0014). Both times off deletes the row; the purge drops rows of accounts that are gone.
- `next_at` is the earlier of the two times strictly after now, in `tz` (`recur.js localToUTC`: a spring-forward gap fires when the clocks jump, fall-back fires once).
- Cron (every minute, `dayCron`): rows with `next_at <= now`, 50 a run. Each row first moves to its next time (compare-and-set on `next_at`, so two runs never send twice); a time missed by more than 15 minutes is skipped, never sent late.
- The list (`server/src/dayList.js`, mirrors Today): the person's tasks due that day, timed and anytime, not done and not marked missed: first every timed task (their own and household) by time, then their own anytime tasks in Today's order, then household anytime tasks. Own tasks: `js/logic.js tasksOn`, `occursOn`. Household **tasks** that are theirs that day: Only items in their account, Everyone / Anyone items that list them, a Take-turns item on their turn (`js/turns.js turnOf`), and not checked off (Everyone: their own check; Anyone and Take turns: anyone's). Habits are left out. Since server 3.10.0 the list starts with **From earlier** (Mick, 2026-12-21), as Today's card: own one-off tasks past their day (`overdueTasks`), own repeating tasks carried until the next one is due (`carriedTasks`), and household tasks that were theirs on the carried day and aren't done for it (`leftDay`; one-time ones too since server 3.12.0); a line starts with that day, "• Dec 19 title". Writer rules as on the phones (`js/household/family.js rebuildFam`): items only from owners, check-offs from the person or an owner, Anyone check-offs from members; records whose key doesn't match their rid are passed over.
- Nothing left: no notice. Otherwise one push to each of the person's devices (their own and household-linked ones):
  `{ hh: { kr: '', e: 0, id: 'day:<am|pm>:<date>', enc, kind: 'day' }, url: './#today', tag: 'day:<date>' }`, `enc` = base64url JSON `{ title, body, url: '#open/day/<date>' }` (the url since server 3.9.0). Title "Today’s tasks: N" (morning) or "Still to do today: N" (afternoon); body one "• title" line per task (a timed one starts with its time, "• 9:30 AM title", 12-hour; the title 60 characters at most), then "+ N more" within 240 characters. The same tag per day: the afternoon list replaces the morning one.
- The Worker imports `js/logic.js`, `js/turns.js` and `js/dates.js` (wrangler bundles them). **A change to those files runs the server tests too.** Miniflare needs `modulesRoot` at the repo root (all server tests and browser suites set it).

## The day card (app 3.42.0)

Mick (2026-12-21): "When the notification is tapped, it should pull up a condensed list of all the tasks for that person for that day on a single card." He picked mockup A (two-part list). `#open/day/<date>` (app.js `openDeepLink`) opens Today and the card (`js/dayLists.js` › the day card, rows from `js/logic.js dayRows`): the date, "N left · N done", a progress bar, From earlier (on today only: the same carried tasks, each with its day; a check-off counts for that day), Schedule (timed tasks by time, own and household, done ones struck through), Anytime (open ones in Today's order), then "Done: …". Each row has a check that ticks it as on Today (household rules from `js/family.js canTick`); Open Today closes it on that day. Missed tasks and habits are left out, as in the notice.

## Not changed

- The noon check-in (2.4.0, "You have N tasks scheduled for today", from the phone) still comes.
- Per-task reminders are unchanged.

## Testing

`server/test/day-notices.test.mjs` (route, list rules, text, cron once / late / empty, purge, migration) and `tests/t125.js` (Miniflare 8871: defaults reach the server, Settings changes, a list built from the app's synced records shown by the real `sw.js`).
