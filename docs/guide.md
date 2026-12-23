# Guide tab

Mick (2026-12-23) asked for the Tooz app's Guide idea here: a few big cards that take you to what you need. Mick picked the "What do you need?" start screen of three mockups. Off by default; Settings › General › Guide tab turns it on for this device (`dailyTracker:guide` in localStorage). When on, a Guide item joins the tab bar and a plain launch opens on it. It takes the whole screen; Full app leaves it for Today.

- One white card to read, accent cards to choose, tabs for the cards behind. The bottom has only Full app and Settings (Mick, 2026-12-23); everything else starts from the first screen, one tap on the name away. Colors are the theme's own.
- Corners (Folder, Mick, 2026-12-23): with tabs, everything is on one card that joins them: square under the first tab (and at the right when the last tab reaches it), round elsewhere. The card stays put and scrolls inside a plain rim. Section rows are full-width bands, clearly darker or lighter than the card.
- Items come from the same rules as Today (`js/guide/data.js`) and every change goes through the app's own actions and sheets, so there is no second copy of any logic. Pressing and holding an item card opens its usual menu.
- Needs you (`review.js`) deals out: requests to answer, your late and left-over items, other people's late household items you can act on, and "did it for you" thanks. A swipe or Later only hides a card until the next review; nothing is saved.
- Tapped notifications (all open here): an open item comes first in the review; requests and their answers open the review, other household news the notification list; the day's task lists open your list; finished items, items that aren't due and other people's own items get a card (`news.js`); the sleep check-in opens over the Guide. Someone else's day and unreadable data stay with the full app.
- Settings (`settings.js`): six topics with their current values, then a small screen of cards each, six at most and no long list (Mick, 2026-12-23: "All settings brings up a too big, unorganized list"; picked "Six topics", like ToozBudgeting). About sits at the bottom. Changes use the full Settings' own code (`js/backup.js`, `js/notifSwitch.js`, `js/accentPicker.js`). What can hold any number of items opens its page there; `ctx.ui.guideBack` makes that page's back button return to the Guide.
- Away (`away.js`): owners from House, never listing themselves; your own from "I can't do something". Who, until when, which tasks they can still do, then one answer for the rest. A task that can't take that answer is asked about again, and nothing is saved before the last answer. It uses the Settings form's own functions (`js/away.js`).
- Members see only what Today shows them. "Max did it" and Nudge are for owners.
- I want to check progress (`progress.js`): a number card per area, then its chart and records. A bar zooms from a year to a month, a week and a day; the tabs zoom back out. The counting rules are the Stats page's own (`progressLogic.js` calls them), so the two always agree. Records open the app's own sheets.
- After 10 minutes away it starts over.

Code: `js/guide/` (`rules.js` is pure; screens are data in `screens.js`), `css/guide.css`, `tests/t148.js`, `tests/unit/guideRules.test.mjs`.

## Removing it
Delete those files and this one, and their lines in `sw.js`, `index.html`, `tests/run-all.sh`, `tests/test-map.txt`. In `js/app.js` remove what uses `guide*`, `GUIDE_TAB`, `inGuide` and `openReview`, and make `land()` go to `#today`. Remove the Guide group and `guideBack` in `js/views/settings.js` and the `guide-on` check in `js/thanks.js`. `requestRows`, `awayAsks`, `dismissThanks`, `opts.assign` and `takes` can stay.
