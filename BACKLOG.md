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

### 201. Google-only sign-in, part 2: remove passwords and passkeys (user, 2026-12-12)
- Once a D1 check shows all 5 accounts have Google: sign-in, create and invites become Google only; change password, owner password reset and passkeys go; old server routes answer 410 `UPDATE_APP`; owner proof becomes a fresh Google sign-in. Restore point and Mick's OK before the server update.

### 202. t17 P1 fails in the evening in America/New_York (found 2026-12-14)
- `today` is taken in Node (UTC on CI) while the page runs in New York, so between 00:00 and 05:00 UTC the per-week habit log lands on "tomorrow" and server and app recurrences differ (Dec 15–17 for h3). Test-only: take today in the page's time zone.

## Done

### 229. One whose-turn line on take-turns rows – Done 3.16.0 (2026-12-15; tests t114 D) (user, 2026-12-15)
- The turns icon, the turn person's avatar and "Maddie's turn" in one element (`turnText`); household rows drop their separate avatar + name for take-turns items. Other modes unchanged.

### 228. Times-a-week household tasks with Anyone and Everyone – Done 3.15.2 (2026-12-15; unit perWeek memberWeek) (user, 2026-12-15)
- Anyone: one shared count. Everyone: each person's own N. `memberWeek`: an outsider sees whoever is furthest behind. No Past due / Not done chip on these rows.

### 227. "Must be done on this day" off times-a-week tasks – Done 3.15.1 (2026-12-15; test t131 D4–D5) (user, 2026-12-15)
- The box only keeps tasks out of Future tasks, which skips times-a-week anyway.

### 226. Times-a-week tasks – Done 3.15.0, server 3.5.0 (2026-12-15; tests t131, unit perWeek, server day-notices) (user, 2026-12-15)
- Repeat › Times a week… (1–6, Sunday to Saturday): shows every day until it's done that many times, then hides until Sunday; once a day. Rows show dots and "2 of 4 this week"; "Needed every day to reach 4" / "Last day…" / "Can't reach…" when the days left only just cover the count, plus an 8 AM catch-up reminder that day. Details show this week and the weeks before. Reminders go to the server as daily with the met days skipped. Schema 29 (no migration) so older apps pause sync instead of dropping `times`. Take turns isn't offered with it.

### 225. Weeks start on Sunday for everyone – Done 3.14.0 (2026-12-15; tests unit habits, t28 R7, t51 B3–D3, t66 A6, t130) (user, 2026-12-15)
- The week-start setting is gone. `normalize()` pins `settings.weekStart` to 0, so a Monday saved or synced by an older version is replaced; the field stays so sync records line up. `js/firstRun.js` (it only set Sunday for new profiles) was removed.

### 224. Ask before a second nudge within 2 minutes – Done 3.13.0, server 3.4.0 (2026-12-14; tests t103 G6–G9, server household-watch RECENT) (user, 2026-12-14)
- The app sends a hash of household + item as `tag`; any owner's repeat nudge to the same person within 2 minutes gets 409 RECENT `{ by }`, and the picker asks "[owner] just nudged [member] to “[task]” less than 2 minutes ago" with Nudge anyway (`force`) and Dismiss.

### 223. Checked-off household items move to Done on Today – Done 3.12.1 (2026-12-14; tests t101 G11–G15) (user, 2026-12-14)
- `e.done` household entries (yours and other people's) leave Schedule/Anytime for the Done group (`doneFamily` in `doneSection`, sorted by check-off time via `doersOf`). Everyone items move once your own part is done.

### 222. Last week and a custom date range in Stats – Done 3.12.0 (2026-12-14; tests t130, t66, t31, t118 J5, unit pulse, unit hhStats) (user, 2026-12-14)
- Last week (`lastWeek` in `js/pulseLogic.js`) runs Sunday to Saturday, compared with the week before. Custom… opens `openRangePicker` (`js/views/widgets.js`): a scrolling month calendar, two taps in either order (`tapPick`) or a drag (`dragPick`) with auto-scroll near the edges; touch: sideways drag or a 220 ms press then drag selects, a quick up/down swipe scrolls. Done applies; Clear empties; Esc keeps the old range. Label `rangeLabel` shows on the button and card headers. Household stats use the same picker in place of the two date inputs.

### 221. Household picture uses the avatar editor – Done 3.11.1 (2026-12-14; tests t114 E8–E15, t61, t102) (user, 2026-12-14)
- The picture part of Name & picture moved to `js/avatarPicker.js`; Settings › Household › Picture uses it. Stored as `meta.avatar` (normAvatar); a 3.10.0 `meta.photo` still reads as a photo.

### 220. Swipe actions on a computer – Done 3.11.0 (2026-12-14; tests t129) (user, 2026-12-14)
- With a mouse on a window at least 700 px wide, Today rows and workout history rows show their swipe actions as buttons after a short hover (`hoverActions` in `js/rowSwipe.js`); keyboard focus shows them too. Week arrows and a month calendar button show only there. Phones are unchanged.

### 219. Household tasks a person checked off didn't count in their own Stats – Done 3.10.1 (2026-12-14; tests t124 C1–C8, unit hhStats) (user, 2026-12-14)
- Mick unchecked Mickey's Laundry Day and checked it off again from Mickey's Today; the record (by Mickey, on its own day) was right, but a household task done by the person themselves counted nowhere in their Stats (only cross-person check-offs show, as Pitched in). Tasks done now adds household check-offs by that person (`hhDoneBy` via `doerOf`), with an "N household" note and a "Household tasks done" line on the Tasks card. No data repair.

### 218. Household photo, task pictures and times under the title – Done 3.10.0 (2026-12-14; tests t114 E7–E12, t126 E, t35, t37, t53, t54, unit taskEmoji) (user, 2026-12-14)
- Side bars are hidden (kept for screen readers). Owners set one household photo (items-space `meta.photo`, about 128 px JPEG) that marks household items; a house shows until then. Own tasks show an emoji picked from the title (`js/taskEmoji.js`) or chosen in the form (`task.emoji`). Scheduled rows show the time under the title (`.meta.when`); the time column is gone.

### 217. UI/UX review release 3: household presets, Stats due so far, dated delete choices, low Undo toast, backup button, notices-off warning, tidier menu, American spellings – Done 3.9.0 (2026-12-14; tests t128, t114 P, t125 D3b, t34, t124) (user, 2026-12-14)
