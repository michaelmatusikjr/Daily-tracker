---
name: tooz-walkthrough
description: Add, update or test Tooz the bear (the animated guide from michaelmatusikjr/tooz-kit) in this app. Use when asked to show a feature with Tooz, add a "Show me" demo to What's new, build an onboarding or tutorial walkthrough, make Tooz tap/swipe/drag/point at something, update the vendored Tooz files, or export a Tooz video/GIF of a feature. Covers the API, the full animation catalog, where Tooz hooks into this app's What's new, service worker precache rules, reduced motion, and how to test a tour with Playwright.
---

# Tooz walkthroughs

Tooz is a bear who acts out gestures on top of the real app screen. The engine is a vendored copy of `michaelmatusikjr/tooz-kit` in `vendor/tooz/` (`tooz.js` ES module, `tooz.iife.js` plain script, `catalog.json`, `VERSION`). **Never edit the vendored files.** Change tooz-kit instead and re-vendor.

Read `reference.md` (next to this file) for every animation, version, option and prop.

## 1. Before writing a demo
- **Check the vendored copy is current.** Compare `vendor/tooz/VERSION` with tooz-kit's `package.json` version. To update it, attach the repo (`add_repo michaelmatusikjr/tooz-kit`), run `npm ci && npm run build` there, then `tools/install.sh <this repo>`. If `vendor/tooz/` is missing, Tooz isn't installed yet: do section 4 first.
- **Pick targets that are stable.** Use ids or data attributes (`[data-tour="add"]`), not nth-child chains that break when content changes. Add a `data-tour` attribute to the app element if needed.
- **Make sure the target exists when the step runs.** Use a step's `before: async () => { openSheet(); await nextFrame(); }` to open the screen first, and `after` to close it.

## 2. Writing the steps (keep it short: 2–5 steps)
```js
tooz: [
  { do: 'swipe', target: '[data-tour="row"]', dir: 'left', variant: 'chain', say: 'Swipe a row <b>left</b> to snooze it', reveal: true },
  { do: 'point', target: '[data-tour="snoozed"]', variant: 'paw', say: 'Snoozed rows wait here' },
]
```
- `do` is the animation name, `variant` the version (`random` picks one), and `say` the bubble text. Use one short sentence in plain words, with `<b>` on the one key word.
- After any gesture that leaves him standing on what changed, add `reveal: true` (or `reveal: '<other target>'`), or a separate `{ do: 'reveal' }` step, so he moves out of the way and shows it.
- **Choosing a version:**
  - **Gestures:** `poke` / `paw` are clearest. Use a prop version (`chain`, `backPush`, `rope`, `stick`) for the one moment you want to be memorable, not every step.
  - **Showing things:** `point.paw` or `highlight.circle` for something small, `present.tada` for the headline feature, `reveal` after gestures.
  - **Entrances:** `enter.peekIn` or `enter.walkIn` are quiet. `parachute` / `drop` are louder, best for the first step of a big release.
- Tooz must never actually change data. Gestures are acted out only. Pass `onContact` only to show UI that is safe to show (for example, opening a menu that the next step closes).

## 3. Running it
```js
import Tooz from './vendor/tooz/tooz.js';      // or window.Tooz with tooz.iife.js
await Tooz.tour(steps, { id: `whatsnew-${APP_VERSION}-${item.title}`, once: false });
```
- A "Show me" button runs it on demand, so use `once: false`. For automatic first-run tours, use `once: true` with a versioned `id`.
- Skip (and Escape) are built in. Reduced motion is automatic: no travel, the target is highlighted, and the bubble text gets a Next button.
- His colour follows `--accent` automatically. If the app's accent variable has a different name, pass `color: 'var(--name)'`.

## 4. Installing Tooz into an app (once per app)
1. **Copy the files.** From tooz-kit, run `tools/install.sh <app repo>` to copy `dist/` into `vendor/tooz/` and this skill into `.claude/skills/tooz-walkthrough/`.
2. **Add the files to the service worker precache and bump its cache version** (see the app notes below). Without this, Tooz won't load offline.
3. **Add the hook in What's new:** an optional `tooz` array on a release item, plus a "Show me" button on that item's card. It closes the sheet, then runs `Tooz.tour(item.tooz)`. Items without `tooz` are unchanged.
4. **Add a Playwright test** (section 5) and a line in the app's handbook or CLAUDE.md saying where Tooz lives.

### App notes
- **Daily Tracker** (`michaelmatusikjr/Daily-tracker`):
  - What's new is `js/whatsNew.js`: `RELEASES[].items[]`, `showWhatsNewTour`, snips in `SNIPS`.
  - Add `./vendor/tooz/tooz.js` to the precache list in `sw.js`. Releases bump **both** `VERSION` in `sw.js` and `APP_VERSION` in `js/store.js`.
  - Tests go in `tests/tNN.js`, run through `tests/run-all.sh`.
  - Use `h()` / text nodes for bubble text built from user data. Tooz's `say` escapes text except `<b>`.
- **ToozBudgeting** (`michaelmatusikjr/ToozBudgeting`):
  - What's new is `js/whatsnew.js`: `RELEASES[].slides[]` with `demo`, `title`, `body`. Put `tooz` on a slide.
  - Imports carry a `?v=NNN` cache-buster, so import `./vendor/tooz/tooz.js?v=NNN` the same way.
  - Add the file to `SHELL` in `sw.js` and bump `CACHE`.
- **Tooz eReader** (`michaelmatusikjr/Tooz-eReader`):
  - The app is built from `src/` into one `index.html` (`sh tools/build.sh`). What's new is `src/g_extra.js` (`RELEASES`, `TOUR_SNIPS`, `whatsNewTour`).
  - Load `vendor/tooz/tooz.iife.js` as a script (or inline it in the build) and add it to `src/site/sw.js` `CACHE`.
  - **Its CLAUDE.md rules come first:** "new features: three options first" and "no explaining / delightful usefulness". Propose options before adding Tooz, keep him to opt-in "Show me" demos, and never put him in the reading view uninvited. The app already has an accent guide (`Drop` in `k_blob.js`); don't run both at once.

## 5. Testing a tour (Playwright, no waiting in real time)
```js
await page.evaluate(() => window.Tooz.clock.setManual(true));   // or the imported module's clock
await page.evaluate(() => { window.__t = Tooz.tour(STEPS, { once: false }); });
for (let i = 0; i < 400; i++) { await page.evaluate(() => Tooz.clock.advance(50)); }
```
- **Fail the test on any console warning starting with `[Tooz]`.** That means a target wasn't found.
- Screenshot a few frames and look at them. In particular, check that Tooz doesn't cover the thing he's showing at the end of a step.
- Export a video for release notes from tooz-kit: `npm run export -- swipe.chain --format mp4`. A recording of the real app is better: run the tour under a stepped clock and pipe screenshots to ffmpeg, as `tools/export.cjs` does.
