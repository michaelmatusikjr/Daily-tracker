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

### 298. No install option once installed – Done 4.23.2 (2026-12-25; tests t148 S13e–g) (user, 2026-12-25)
Mick: "The option to install the app in the settings can be removed when the app is installed." Both the full Settings and the Guide’s About.

### 297. Habits are checked off only by their own people – Done 4.23.1 (2026-12-24; tests t159 H, O9, O19, Z) (user, 2026-12-24)
Mick: "I, even as an owner, shouldn’t be able to check off household members’ habits. Just tasks. Their habits are up to them." Rules: docs/sync/households-hh.md.

### 296. Guide: today's household tasks – Done 4.23.0 (2026-12-24; tests t159 Y) (user, 2026-12-24)
Mick: "there should be a shortcut that has all of the household tasks listed for that day", under How's the house doing?

### 295. Hand-offs: a number of days for times-a-week tasks, and the person asked answers first – Done 4.22.0 (2026-12-24; tests t118 A–D, R, Y, unit handOffWeek) (user, 2026-12-24)
Mick: handing off an "n times in a week" task "would ask the user how many days"; it "retains how many times that task has already been completed that week and when it gets handed back, it continues with however many times it was completed by the other person plus what was already there". A request goes straight to the person asked; after a member's no the owners assign it "(including the person who said no) or send it back to the originator". Full app and Guide. Rules: `households-asks.md`.

### 294. Guide: shortcuts on the first screen, I need help, I did something for someone else – Done 4.21.0, 4.21.1 (2026-12-24; tests t148 N, t159 X) (user, 2026-12-24)
Mick: "should all be shortcuts instead of tiles", the new one to "Mark tasks complete that they're allowed to mark off"; "rename the I can't do something shortcut to I need help", with a tile for one task and one for being away. The third tile (another day, skip, missed) is Claude's suggestion, not answered yet.

### 293. Guide: people's pictures in each look – Done 4.20.0 (2026-12-24; t148 F2, every look) (user, 2026-12-24)
Mick: "incorporate the avatars into each look where it makes sense or appropriate." Rules: `docs/guide.md`.

### 292. Guide: what you follow and what is late, on that person's card – Done 4.18.0 (2026-12-24; tests t148 F5, t159 V, unit guideRules) (user, 2026-12-24)
Mick: "I should be able to see all their tasks that I follow, too, not just household tasks", and members' cards belong behind a tile on that person's screen, not in Something needs me. Requests, thank-yous and Mick's own late items stay there. The bottom tiles are called shortcuts. 4.19.0: House has Needs attention for everyone at once, and Someone's away as a shortcut (Mick, 2026-12-24).

### 291. New sets announced full screen; stay-on ends with the workout – Done 4.17.0 (2026-12-24; tests t149, unit keepAwake) (user, 2026-12-24)
Mick: "I often forget to look at the number of reps during warm up sets." The flip stays for sets already seen.

### 290. Guide: a big moment for every check-off – Done 4.16.0 (2026-12-24; tests t168) (user, 2026-12-24)
Mick: "When I tap a tile to complete a habit or a task or whatever, there should be some type of transition or animation that is pretty big and matches the look". Rules: docs/guide.md.

### 289. Guide: Coming up asks whose tasks – Done 4.15.0 (2026-12-24; tests t155 T1–T8, t159 U, unit guideAhead) (user, 2026-12-24)
Mick: "should show three options, my upcoming tasks, my households upcoming tasks, and mine and my households upcoming tasks. Then, Any one time tasks ahead should be displayed along with the next instance of any repeating tasks for the relevant party."

### 288. Guide: tiles instead of text links – Done 4.14.1 (2026-12-24; every Guide suite, `tests/guideLooks.js`) (user, 2026-12-24)
Mick: "I still want them to be tiles that fit with the look … but make sure they’re clearly different than the others", in every look. The first card was renamed: "What’s on the schedule for today."

### 287. Guide: Missed yesterday and the last seven days – Done 4.11.0 (2026-12-24; tests t153, t148 Y, unit guidePast) (user, 2026-12-24)
Mick: "easy ways to access habits and tasks that I missed yesterday to check off anything I did but just forgot to mark complete". Of three mockups Mick took the tile and the date together: items count for the day they belong to, own tasks too. Guide only; the full app still counts a task from an earlier day as finished today.

### 280. Guide: five looks – Done 4.3.0, 4.3.1 (2026-12-23; tests t148 L1–L6, t148 and t151 in every look, unit guideLooks) (user, 2026-12-23)
Of ten designs Mick wanted all, "in the guide settings only under "look." The current look can be removed", then five per app so the two apps differ; for ToozDaily "make the default … colorfields instead of Bento". Forms over the Guide: "match them too" (4.3.1). Replaces the Folder corners (#279, 4.2.1); its "a bit more contrast than the background" for section rows still holds. Rules: docs/guide.md. 4.13.1 (tests t148 C10–C11): the tapped color "fills the screen and becomes the new background color. That color should not be used for any tile on the next screen" (Mick, 2026-12-24).

### 273. Phones stay in portrait – Done 3.56.0 (2026-12-23; tests t150, unit portrait) (user, 2026-12-23)
- Mick: "on a phone, the app should be locked in portrait orientation. Only on iPad or similar tablet and desktop should a landscape orientation work." iOS has no lock for web apps (manifest `orientation` and `screen.orientation.lock` both unsupported through iOS 27.3), so `js/portrait.js` locks Android and shows a "Turn your phone upright" cover on iPhone. The manifest stays `any`: it can't tell a phone from a tablet.
