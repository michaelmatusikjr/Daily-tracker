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
- **Design for stages 2–4:** SYNC.md › "Households (backlog #149, stage 2–4)" (binding contract; its "Decisions for the user" need answers before stage 2 is built).
- **Design questions answered (user, 2026-12-07):** see SYNC.md › Households › Decisions for the user (removed person's copies deleted; one household; owner confirms joins; owners see all synced data, said on Join; Nudge owners only; members see who watches their items).
- **Build split 1 (server 1.9.0 + app foundation, no visible change):** built 2026-12-07 on `claude/optimistic-clarke-g1d6g9` (migration 0007, `/api/household/*`, spaces/epochs/writer/replaces, key pair at unlock, epoch-aware own sync; SYNC.md › Households › Stage 1 as built), awaiting QA and release.
- **Stages:** (1) Settings cleanup – Done 1.36.0; (2) households, roles, invites, key sharing, owners viewing/editing members' profiles; (3) family items; (4) the Family board, Watch, notifications (done / past due), Nudge.

## Done

### Release 1.36.0 – Done – #149 stage 1 (Settings cleanup)
- Settings › Account: head (name, status, Sync now), Profiles, then two rows that open their own pages: **Ways to sign in** (`#settings/account/signin`: Username, Password, Google, Passkeys, Recovery key, approve-devices, old passphrase note; no duplicate Password row) and **Signed-in devices** (`#settings/account/devices`); Sign out / Delete account at the bottom. "Get set up" moved to Settings › Reminders; Friends and invites moved to Settings › Advanced. One tour page (`acctRows` snip). Test: t92. Stages 2–4 of #149 remain open.
