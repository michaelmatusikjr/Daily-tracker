# Guide tab

Mick (2026-12-23) asked for the Tooz app's Guide idea here: a few big cards that take you to what you need. Mick picked the "What do you need?" start screen of three mockups. Off by default; Settings › General › Guide tab turns it on for this device (`dailyTracker:guide` in localStorage). When on, a Guide item joins the tab bar and a plain launch opens on it. It takes the whole screen; Full app leaves it for Today.

- One white card to read, accent cards to choose, tabs for the cards behind, pills along the bottom. Colors are the theme's own.
- Items come from the same rules as Today (`js/guide/data.js`) and every change goes through the app's own actions and sheets, so there is no second copy of any logic. Pressing and holding an item card opens its usual menu.
- Needs you (`review.js`) deals out: requests to answer, your late and left-over items, other people's late household items you can act on, and "did it for you" thanks. A swipe or Later only hides a card until the next review; nothing is saved.
- Tapped notifications: an open item comes first in the review, a request opens the review, and anything else opens its usual sheet over the Guide. Another person's own item, someone else's day and unreadable data stay with the full app.
- Members see only what Today shows them. "Max did it" and Nudge are for owners.
- After 10 minutes away it starts over.

Code: `js/guide/` (`rules.js` is pure; screens are data in `screens.js`), `css/guide.css`, `tests/t148.js`, `tests/unit/guideRules.test.mjs`.

## Removing it
Delete those files and this one, and their lines in `sw.js`, `index.html`, `tests/run-all.sh`, `tests/test-map.txt`. In `js/app.js` remove what uses `guide*`, `GUIDE_TAB`, `inGuide` and `openReview`, and make `land()` go to `#today`. Remove the Guide group in `js/views/settings.js` and the `guide-on` check in `js/thanks.js`. `requestRows`, `awayAsks`, `dismissThanks`, `opts.assign` and `takes` can stay.
