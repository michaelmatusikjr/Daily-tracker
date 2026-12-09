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
- **Build split 4a (Household tab): Done 1.42.0** (schema 21; `js/householdTab.js`, `tests/t101.js`; choices: SYNC.md › Stage 4a as built). **Build split 4b (Watch, done / past due, Nudge): Done 1.43.0** (server 1.11.0 deployed 2026-12-08, migration 0009 **applied live**) (server 1.11.0, migration **0009_household_watch.sql**, `js/watch.js`, `server/src/watch.js`, `tests/t103.js`; choices: SYNC.md › Stage 4b as built; Opus QA: approve with fixes M1–M4, L1–L4 fixed). **All #149 stages done.** Follow-ups: #152.
- **Stages:** (1) Settings cleanup – Done 1.36.0; (2a) foundation – Done 1.37.0; (2b) households, roles, invites, key sharing, owners viewing/editing members' profiles – Done 1.38.0; (3) family items; (4) the Family board, Watch, notifications (done / past due), Nudge.

### 152. Household follow-ups (main session, 2026-12-09; from #149 stages 3–4b)
Not started; low priority while the user is the only person in the household. Show the user 3 options for any new screen first (CLAUDE.md › New features).
- **Family-item history:** no completion history view for family items (who did what, when).
- **Everyone items on someone's behalf:** owners can't tick an "Everyone does it" item for another person from the UI (the data layer already accepts it).
- **Archived tasks:** tasks archived by a move to the family can't be viewed or deleted in the UI; their photos stay referenced and are never cleaned up.
- **Other people's photos:** owners can't view photos on another person's tasks (left open since stage 2).
- **Person-watch for family items:** completing a family item doesn't notify someone who watches that whole person.
- **Per-watch choice:** a watch always covers both "done" and "past due"; no per-watch choice.
- **Smaller notes (SYNC.md › Stage 4b as built):** the offline event outbox keeps at most 1 day / 20 events; past due uses the watcher's time zone; a device that can't build the full watch list skips mirroring it (a deleted watched item blocks that device's mirror until the watch is removed).

## Done

### Release 1.43.0 – Done – #149 stage 4b (Watch, notifications, Nudge; server 1.11.0)
- See #149 › Build split 4b; SYNC.md › Stage 4b as built. Notes only; TOUR_KEEP unchanged.
- **Standing decision (#151):** one profile per account; the account is the profile (also in CLAUDE.md).
