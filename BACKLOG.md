# Backlog

Ideas waiting to be built. Newest at the bottom. Items move to "Done" once shipped; after each release only the Open items and that release's items are kept (git history has the rest).

## Open

<!-- Closed without building (user, 2026-12-07): #102 (demo tour; the work stays on branch claude/whats-new-demo), #143 (pre-migration stash fill), #144 (second-tab key restart hardening), and the legacy salt code removal from #148. -->

### 148. Push notification "Approve a new device?" (on hold, user 2026-12-07)
- For the device-approval flow (SYNC.md › Approve from another device): notify the signed-in devices when a new device asks to be let in. On hold until the user asks for it.

### 149. Household: owners, members, family items, Family board (user, 2026-12-07)
Decisions (user):
- **One login per person.** Every person in the household signs in on their own phone (no managed profiles without a login). An account can have several profiles (e.g. Personal, Work), each with its own settings (as today). The user's current profiles are all theirs and stay in their account.
- **Household = a group of accounts** with two roles. **Owners** see all profiles of every member and of the other owners (owners share with each other), can add/edit habits and tasks in them, choose which profiles appear on their Today, and choose to be notified when chosen items are done or past due. **Members** can't see owners' data but can see which people can see their profiles. Invites (owner makes them) add someone as owner or member.
- **Encryption: one key per account, not per profile.** Owners receive a copy of each household account's data key (wrapped to the owner's own key pair); members never receive owners' keys. Per-profile keys are only needed if a member could hide some profiles, which isn't wanted. Shared family items use a separate household key that everyone in the household holds. Removing someone later means re-encrypting (rotating) the affected keys. The design goes in SYNC.md first; data-safety → opus design + QA.
- **Family items** (habits and tasks): owners only create/edit them. Each item is set to **Anyone can do it** (one check completes it for all), **Everyone does it** (each person has their own check), or **Only <person>** (only that person, and the owners, see it). Completing one can notify anyone who asked to be notified.
- **Design chosen: C, the Family board, refined (user, 2026-12-07).** Today gets tabs `Mine | Household`. The Household tab is **one combined schedule**, laid out like Today: every chosen household profile's habits and tasks (and family items) together in time order. Each row shows the **person's avatar, account name + profile name**, the habit/task, and its **status** (done / not yet / past due). The rows stay clean: **every other option is a swipe action or in the press-and-hold menu**, reusing `js/rowSwipe.js` and `js/itemMenu.js` (e.g. check off, Watch: notify me when done / past due, Nudge, Edit, Open <person>'s day, Hide from my Household tab). Family items show a "Family" tag; "Everyone does it" items show who has done them. Watch also works for a whole person (from the press-and-hold menu on any of their rows). A "Nudge" sends that person a gentle push. Setup: one guided "Start a household" flow. (Replaces the earlier per-person rows with progress rings.)
- **Settings cleanup (all of it):** Settings › Account becomes one row (name + sync status) opening its own page. On that page, Face ID, Google, password and recovery key become one "Ways to sign in" list; Devices and Delete account move lower. Friends and invite codes move to Advanced › Server; "Get set up" moves into Notifications.
- **Design for stages 2–4:** SYNC.md › "Households (backlog #149, stage 2–4)" (binding contract; all its "Decisions for the user" are answered).
- **Design questions answered (user, 2026-12-07):** see SYNC.md › Households › Decisions for the user (removed person's copies deleted; one household; owner confirms joins; owners see all synced data, said on Join; Nudge owners only; members see who watches their items).
- **Decision (user, 2026-12-07, QA M1): "Only your households."** A household invite creates a new account only when the inviting household has an owner of the server owner's own (`accounts.invited = 0`); otherwise 403 `INVITE_SIGNUP_NOT_ALLOWED`. Those households can still invite existing accounts. (SYNC.md › Households › Decisions 7.)
- **Settings › Household layout (user, 2026-12-08): A, one list page.** People (avatar, name, role; tap → person page with Make owner / Make member / Remove), Waiting to join (Confirm / Reject), Open invites (revoke), an Invite button (name + role → link with Share / Copy), members' "Who can see your profiles", Leave / Delete household at the bottom. Signed-in accounts without a household see one "Start a household" button.
- **Build split 2 (stage 2b): Done 1.38.0** (2026-12-08): stage-2 blockers (t95), `js/household.js` layer (t96), Settings › Household layout A + `#hh=` link + profile-menu Household section (`js/householdUi.js`, `js/extGuard.js`, t97). Choices: SYNC.md › Stage 1 as built #22 and Stage 2 as built. Left open from stage 2: owners can't view other people's photos yet.
- **Stage 3 UI chosen (user, 2026-12-08): "Assign to" in the task/habit form** (the user's own design, replacing the Anyone/Everyone/Only picker):
  - The New/Edit task and habit forms get an **Assign to** section (owners only; members' forms don't show it). It lists the current user first (checked by default), then every other household person (avatar + display name), each with a checkbox; several can be checked.
  - When **two or more** people are checked, a toggle appears: **Everyone selected must complete** / **Anyone selected can complete**.
  - Mapping to SYNC.md › Stage 3 (main-session choice): only the current user checked → an ordinary item (unchanged). Exactly one *other* person → `mode: 'only'` in that person's account (`fam/<hid>/item/<id>`). Two or more people (with or without the current user) → items space `item/<id>`, `mode: 'anyone' | 'everyone'`, `who: [aid…]`. Accepted: items-space items are readable by every household device (household key); the app shows them only to the people in `who` (and owners).
  - Assigned items show on each assigned person's **Today** in the normal list (time order) with a small "Family" tag; Everyone items show the avatars of who has done it today. Owners also see family items they assigned to others (until stage 4a's Household tab) in a "Family" group at the bottom of Today.
  - Editing: owners can change Assign to among family modes. Turning an existing personal item into a family item (or back) is a move: confirm "Past check-offs stay in your history", with Undo.
- **Build split 3 (stage 3): Done 1.40.0** (2026-12-08): family items with Assign to (`js/family.js`, `js/assignUi.js`, `js/views/familyRows.js`, t99), schema 19, tasks can be archived (moving a task to the family keeps its history). Choices: SYNC.md › Stage 3 as built. Opus QA two rounds. Left open: no completion history view for family items; owners can't tick an Everyone item for someone else from the UI; archived tasks can't be viewed or deleted in the UI yet (their photos stay).
- **Build split 4a (Household tab): Done 1.42.0** (schema 21; `js/householdTab.js`, `tests/t101.js`; choices: SYNC.md › Stage 4a as built). **Build split 4b (Watch, done / past due, Nudge): Done 1.43.0** (server 1.11.0 deployed 2026-12-08, migration 0009 **applied live**) (server 1.11.0, migration **0009_household_watch.sql**, `js/watch.js`, `server/src/watch.js`, `tests/t103.js`; choices: SYNC.md › Stage 4b as built; Opus QA: approve with fixes M1–M4, L1–L4 fixed). **All #149 stages done.** Follow-ups: #168.
- **Changed in 1.48.0 (user, #169):** the Household tab shows household (family) items only, with no personal rows and no "Choose people"; owners see a person's assigned family items on that person's Today; Follow habits/tasks per person lives on the Settings › Household person page.
- **Stages:** (1) Settings cleanup – Done 1.36.0; (2a) foundation – Done 1.37.0; (2b) households, roles, invites, key sharing, owners viewing/editing members' profiles – Done 1.38.0; (3) family items; (4) the Family board, Watch, notifications (done / past due), Nudge.

### 164. Owner-made password reset link (user, 2026-12-09: option "Owner makes a reset link")
- On a household person's page, an owner taps **Make a password reset link**. The owner's device unwraps that person's data key (owners already hold it) and seals it under a one-time secret that exists only in the link (`#reset=…`); the server stores the sealed key + a hash of a token derived from the secret, never the secret. The link works once, expires after 24 h, and using it sets a new password (new authKey + wrappedPw) and signs out the person's other devices (like recovery). Owners can reset other owners the same way; members can't make links. The person is told (push/next sign-in) that a reset link was made for them.
- New server route(s) + migration; data-safety → opus design (SYNC.md section first) + opus QA. Every household key call sends `keyAuth` (SYNC.md #14).
- **Design done, waiting for the user (2026-12-09):** `docs/design-164-reset-link.md`. Owners do NOT hold a person's dataKey (only their account keyring), so the design adds an escrow (R1: each account uploads its dataKey wrapped under a key derived from its own keyring epoch; deleted on every rotation). R2 residual risk: an owner who makes and opens a link learns that dataKey permanently (visible to the person and all owners). Build only after the user approves R1 + R2.
- **Deferred to a later release (user, 2026-12-09).** When picked up: offer the three choices again (build with a one-time 'enter your password once' prompt for existing members / build without it / not now); the user had them explained in plain terms and wants it later.

### 168. Household follow-ups (main session, 2026-12-09; from #149 stages 3–4b)
Not started; low priority while the user is the only person in the household. Show the user 3 options for any new screen first (CLAUDE.md › New features).
- **Family-item history:** no completion history view for family items (who did what, when). ~~**Chosen (user, 2026-12-09): Household history page**~~ **Done 1.47.0** (`js/householdHistory.js`, `F.history()`, `#settings/household/history`; owners see everything, members their items + open ones; last 90 days + Show more) – Settings › Household › History: every family completion (one-off and repeating), newest first ("Feed the dogs · Maddie · Dec 8, 7:12 PM"), filter by person, tap a line → the item's details card. Finished one-off items stay findable there.
- ~~**Everyone items on someone's behalf**~~ **Done 1.46.0:** owners get "Check off for…" on an Everyone row (picker of the item's other people; tap again to undo); `F.setCountFor`.
- **Archived tasks:** tasks archived by a move to the family can't be viewed or deleted in the UI; their photos stay referenced and are never cleaned up. ~~**Chosen (user, 2026-12-09): Archived list**~~ **Done 1.47.0** (`js/archivedTasks.js`, `deleteArchivedTask` in actions.js) – Settings › Storage › Archived tasks: view each read-only, delete with Undo; deleting frees its photos (after Undo's window).
- **Other people's photos:** owners can't view photos on another person's tasks (left open since stage 2). **Not now (user, 2026-12-09).**
- ~~**Person-watch for family items**~~ **Done 1.46.0:** an Anyone / Everyone completion also posts a second event on the doer's (or the person ticked for) account keyring with the same event id, so a person watcher is told and a watcher of both sees one notification (same tag). Client only; the server is unchanged.
- ~~**Per-watch choice**~~ **Done 1.46.0:** Done / Past due / Both (default Both) chosen in a small sheet when turning Watch on, changed from the same menu ("Change watch (…)…"); `kinds` is used end to end (the server already honoured it; a past-due-only watch still sends its entry so a completion cancels the push).
- **Smaller notes (SYNC.md › Stage 4b as built):** the offline event outbox keeps at most 1 day / 20 events; past due uses the watcher's time zone; deleting an archived (or any) watched task leaves the watcher's list incomplete until the watch is removed; a device that can't build the full watch list skips mirroring it (a deleted watched item blocks that device's mirror until the watch is removed).

### 179. Slim down code and docs (user, 2026-12-11)
Plan agreed with the user: docs split and size check (done, no release); 2.4.2 splits `js/sync.js` into `js/sync/`, trims its comments and keeps the last 10 release notes; next release splits `js/household.js` and `js/store.js` and trims comments repo-wide; then a read-only D1 check, and the one-time migrations (`js/sync/combineMarkers.js`, `combineSync.js`, `securityUpdate.js`, profile merge) go only with the user's yes. Browser suites must pass before each release ships (user, 2026-12-11). Sync files keep their data-safety comments above the 10% rule, capped at today's share (user, 2026-12-11).
Status: docs split done; 2.4.2 (sync split) and 2.4.3 (household / store / account splits, repo-wide comment trim to 8.8%, logic rules in `docs/logic-rules.md`) done; D1 check passed; 2.4.4 removed the app side of the one-time migrations (Security update, dormant profile merge; QA reviewed); 2.4.5 removed the server side (`/api/account/kdf/*`, the 403 sync pause), deployed 2026-12-11 through the Deploy server workflow (`.github/workflows/deploy-server.yml`; D1 Time Travel bookmark first, cron check after). Left: the before/after recap; moving logic tests to Node is ongoing.

### 182. Household requests, part 2 (user, 2026-12-11)
- Temporary hand-offs of a repeating task ("just this one" or "for a while", then it comes back), with a dimmed "<name>'s covering" line on the giver's Today and a notice when it ends. Up for grabs: offer a task to anyone. "I'm away": asks how long, then who takes each task. Day swaps on a rotation ("I'll take today if you take tomorrow"), accepted or owner-approved, then turns go back to normal. Mick (Dec 11): an owner's answer beats a member's; between owners the later wins (done in 2.6.0).

### 202. t17 P1 fails in the evening in America/New_York (found 2026-12-14)
- `today` is taken in Node (UTC on CI) while the page runs in New York, so between 00:00 and 05:00 UTC the per-week habit log lands on "tomorrow" and server and app recurrences differ (Dec 15–17 for h3). Test-only: take today in the page's time zone.

## Done

### 314. An owner hands a turn to anyone in the household – Done 4.33.0 (2026-12-30; tests t118 N7–N15, unit handOffWeek, hhStats) (user, 2026-12-30)
Mick: an owner can hand tasks off to anyone in the household, not only the people taking turns. A member's request still offers only those people. Rules: `docs/sync/households-asks.md` › Turn swaps.

### 313. Pause habits while away, last done, yearly and 2nd Tuesday repeats, Find – Done 4.32.0 (2026-12-30; tests t179, t180, unit pause, repeats, find) (user, 2026-12-30)
Mick picked "All four", then "B: Pick habit by habit", "A: On the task's card", "1: Two rows of buttons" (grouped at his ask) and "A: At the top". Rules in docs/logic-rules.md. Household habits can't be paused.

### 320. Guide: the household's tasks on an earlier day – Done 4.39.0 (2026-12-31; tests t159 Z1 to Z7) (user, 2026-12-31)
- Mick: "Whenever I change the date there should be an option to see the household tasks from that day as well not just mine." A Mine / Household switch on the day's card. The full app's Today had it already.

### 319. Details for a tapped notification about someone else's task – Done 4.38.0 (2026-12-31; tests t182, unit finish) (user, 2026-12-31)
- Who and when, the task's details, Say thank you and Mark incomplete with Undo, in the full app and on the Guide's card. Their personal tasks open over the owner's own day; their day is a button away.

### 318. Thank-yous: the right name, and for tasks you asked for – Done 4.37.1, server 3.12.1 (2026-12-31; tests t113 U7b, t118 I1c to I1h, server household-watch) (user, 2026-12-31)
A notice named the owner who marked it, not the helper; a finished personal request led to no thank-you.

### 317. One-time household tasks stay on Today until done – Done 4.37.0, server 3.12.0 (2026-12-31; tests t101 R6 to R8, unit carryOver, server day-notices) (user, 2026-12-31)
Asked whether a missed one-time task should stay on the assigned person's own Today page until it's done, Mick said "Yes". Rules: docs/logic-rules.md › Carry-over.

### 316. Guide: others' late habits stay quiet, overdue tasks need attention – Done 4.36.1 (2026-12-31; tests t159 V7b to V7e, unit guideRules) (user, 2026-12-31)
Mick: "The things that need my attention from my household are tasks that are late and overdue (haven’t been done from previous days)." Rules: docs/guide.md.

### 312. Fourth flaw review: the other 8 fixes – Done 4.31.1 (2026-12-30; tests t177, t178) (user, 2026-12-30)
Mick: "Just fix it and go live with it." Late alerts, a yes to a request (docs/logic-rules.md › Whose day it was), removing someone, requests for a changed chore, an owner taking over, typed numbers, Undo of a missed task, added backups.

### 311. Fourth flaw review: 7 fixes, a list of what gets cleared, Coming up by day – Done 4.31.0 (2026-12-30; tests t151, t155, t159, t173, unit) (user, 2026-12-29)
Mick picked "All flaws plus b and c". A checked-off day stays and counts after its repeat changes. Not picked: one "I did all of these" button for yesterday.

### 315. Guide tiles found at a glance: an icon and one word – Done 4.34.0 (2026-12-31; tests t148 A8, guideLooks) (user, 2026-12-31)
Picked from three mockups in all five looks; the other two were big pictures in a square and late things growing big. Tasks show their own icon there, too.

### 310. Third flaw review: 15 fixes before 4.30.0 went out – Done 4.30.0 (2026-12-30; tests t175, t176, unit habitRules) (user, 2026-12-29)
Mick: "Fix all 15 first"; a habit changed between daily and times a week: "Start over". Rules: docs/logic-rules.md.

### 309. Second flaw review: 28 fixes and Mick's own request – Done 4.30.0 (2026-12-29; tests t173, t174, unit finish, taskEdit, habitRules, syncMerge) (user, 2026-12-29)
Mick: "I think I would like all od these fixed", all but number 10. Of the mockups Mick took 1B, 2B, 11A, 12A and 29B, all five small screen changes, and one number over every Progress chart. Past days keep their goal and repeat, a late task asks when it was done, unlinking keeps the days, a workout left running asks, chores of someone removed are passed on, both names stay. Rules: `docs/logic-rules.md`, `docs/sync/records.md` › Merged fields.

### 308. Quick taps all count – Done 4.29.1 (2026-12-29; test t172) (user, 2026-12-29)
Mick: "how should we fix that problem so we don’t have to worry about it?" A quick second tap was dropped (two thumbs, a redraw during the tap, the Guide's check-off screen) or hit whatever had moved under the finger, so the wrong task was checked off. Rules: `js/taps.js`.

### 307. Habit form with the schedule first; Orbit's ball; Move or skip something – Done 4.29.0 (2026-12-29; tests t171, t148, unit guideLooks) (user, 2026-12-29)
Of three mockups each, Mick took 6A for the form (Guide and full app) and 7A for the ball, and said yes to the new name when nobody else is in the household. Rules: docs/guide.md.

### 306. Messages in their own space above the bottom buttons – Done 4.28.2 (2026-12-29; tests t170, t34 C) (user, 2026-12-29)
Of three mockups Mick took 3B, the small pill, for every message in the Guide and the full app. Rules: docs/guide.md.

### 302. Guide: a number on the ToozDaily name instead of a card – Done 4.27.0 (2026-12-28; tests t148 A4, A4b, C1, C6, F10b, t159 O27) (user, 2026-12-28)
Mick: "should just be a numbered badge somewhere that fits the theme" and "I don’t need a whole tile for it." Of three mockups (on the name, beside the start question, next to the date) Mick took the name. Rules: docs/guide.md.

### 298. Mark complete asks who did it – Done 4.24.0, 4.24.1 (2026-12-25; tests t148 F3, F5c, W, unit whoDid) (user, 2026-12-25)
Mick: on another member's card, "mark it complete then it should ask if I did it or if the person who was assigned did it", and "If more than one household member is allowed to do the task they should be available too." Rules: docs/guide.md.
