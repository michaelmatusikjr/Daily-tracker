# Backlog

Ideas waiting to be built. Newest at the bottom. Items move to "Done" once shipped; after each release only the Open items and that release's items are kept (git history has the rest).

## Open

### 111. Deeper test dedupe (follow-up to #110, user wants a clearly smaller set)
- #110 merged 75 → 66 suites without deleting any assertion. Still to do: remove assertions that duplicate each other across the larger suites (Bible, workouts, sync, settings) and merge larger flows where it doesn't hurt parallel speed. Keep every still-meaningful check; report suites/checks/time before and after.

### 102. What's new and welcome tour on a demo copy, shown by Tooz (1.28.0, reverted in 1.28.1)
- Built on branch `claude/whats-new-demo` (demo mode, the shared tour viewer, Tooz demo pages, welcome tour; tests t77–t79) and released as 1.28.0 on 2026-12-02. The user tried it and asked to cancel and revert: **1.28.1 restores 1.27.0's code exactly** (only the version and an empty 1.28.1 release entry differ). The work stays on the branch if it is picked up again.
- 1.28.2 then removed Tooz altogether; t58/t62 updated for 1.28.2.

<!-- Items 123–142: user request 2026-12-03, clarified in a Q&A the same day. Decisions marked "(user)" are the user's. Suggested batches: A = quick UI/behaviour fixes (#123–#132), B = workouts (#133–#137), C = sign-in rework (#138–#142, needs QA: accounts/sync/data safety). -->

### 143. Pre-migration stash: fill missing keys for non-active profiles (QA low, 1.33.0 re-check)
- `readPreMigration` (js/store.js ~965) returns an existing stash as is. A non-active synced profile that still holds a leftover 1.32 stash (no `exercises`) and is diffed by sync's `readProfileForSync` before `stashStoredIfOld` runs gets "now" times on its exercises (a late-upgrade overwrite). Rare (needs a 1.32 cycle that never reached the diff). Fix: when the stash lacks keys and the stored data is below SCHEMA_VERSION, fill them from `preMigBits(parsed)`. Add the missing Miniflare test for the exercise late-upgrade case (t70/t77 style).
### 144. Sign-in: harden the key restart against a second open tab (QA, 1.34.0 re-check)
- After an empty-account restart, another open tab of the app can still push with the old keys (it waits on the sync lock with the old keys cached), and in a narrow chain write the old keys back (saveKeys of stale keys via GET /api/account → noteSalt, or resolveRekey outside the lock). Fix (~10 lines): do dropRekey + storeKeys inside the same withLock as the restart request; at the start of each locked cycle re-read the keys record from IndexedDB and abort if its `check` differs or it holds `rekey`; make saveKeys compare-and-swap on `check`; run resolveRekey under the lock. Also keep photo transfers stopped while `keys.rekey` exists (an undecided restart currently resumes them).
- Not reachable in the iPhone Home Screen app (one window); desktop browsers with two tabs only.
- SYNC.md's section status line still says the app isn't built: update it.

### 148. Follow-ups of the sign-in rework (#138), not yet scheduled
- **Remove the legacy salt code** (`L(name)`, the legacy recovery field, the passphrase reader, `kdf 1` branches) in a later release, once the Friends list shows every account switched; unswitched friends who never return can be deleted by the owner from the Friends list (their data stays on their phone).
- Push notification "Approve a new device?" for the device-approval flow (SYNC.md › Approve from another device).

### 149. Household: owners, members, family items, Family board (user, 2026-12-07)
Decisions (user):
- **One login per person.** Every person in the household signs in on their own phone (no managed profiles without a login). An account can have several profiles (e.g. Personal, Work), each with its own settings (as today). The user's current profiles are all theirs and stay in their account.
- **Household = a group of accounts** with two roles. **Owners** see all profiles of every member and of the other owners (owners share with each other), can add/edit habits and tasks in them, choose which profiles appear on their Today, and choose to be notified when chosen items are done or past due. **Members** can't see owners' data but can see which people can see their profiles. Invites (owner makes them) add someone as owner or member.
- **Encryption: one key per account, not per profile.** Owners receive a copy of each household account's data key (wrapped to the owner's own key pair); members never receive owners' keys. Per-profile keys are only needed if a member could hide some profiles, which isn't wanted. Shared family items use a separate household key that everyone in the household holds. Removing someone later means re-encrypting (rotating) the affected keys. The design goes in SYNC.md first; data-safety → opus design + QA.
- **Family items** (habits and tasks): owners only create/edit them. Each item is set to **Anyone can do it** (one check completes it for all), **Everyone does it** (each person has their own check), or **Only <person>** (only that person, and the owners, see it). Completing one can notify anyone who asked to be notified.
- **Design chosen: C, the Family board, refined (user, 2026-12-07).** Today gets tabs `Mine | Household`. The Household tab is **one combined schedule**, laid out like Today: every chosen household profile's habits and tasks (and family items) together in time order. Each row shows the **person's avatar, account name + profile name**, the habit/task, and its **status** (done / not yet / past due). The rows stay clean: **every other option is a swipe action or in the press-and-hold menu**, reusing `js/rowSwipe.js` and `js/itemMenu.js` (e.g. check off, Watch: notify me when done / past due, Nudge, Edit, Open <person>'s day, Hide from my Household tab). Family items show a "Family" tag; "Everyone does it" items show who has done them. Watch also works for a whole person (from the press-and-hold menu on any of their rows). A "Nudge" sends that person a gentle push. Setup: one guided "Start a household" flow. (Replaces the earlier per-person rows with progress rings.)
- **Settings cleanup (all of it):** Settings › Account becomes one row (name + sync status) opening its own page. On that page, Face ID, Google, password and recovery key become one "Ways to sign in" list; Devices and Delete account move lower. Friends and invite codes move to Advanced › Server; "Get set up" moves into Notifications.
- **Stages:** (1) Settings cleanup; (2) households, roles, invites, key sharing, owners viewing/editing members' profiles; (3) family items; (4) the Family board, Watch, notifications (done / past due), Nudge.

## Done

### Release 1.35.0 – Done – workouts (user decisions in #145–#147)

### 145. Active workout: one arrow + "Scoreboard" set readout (user picked mockup B, 2026-12-07) – Done 1.35.0
- Every set is one step (warm-ups from the plan, then each work set). The −/+ counter, the arrow pair and the pips go; a scoreboard (SET | WEIGHT | REPS columns, no card box) and one full-width "Next set ›" button ("Last set", disabled, on the last one) replace them. "Skip to work sets" and "Add warm-up sets" stay.
- Review: swipe right / ArrowLeft shows the previous step without resetting anything; a pill "Warm-up 2 took 0:42" with "Back to current"; Next steps forward until back at the current step.
- A second, smaller line under the workout timer shows the elapsed time of the current step ("Set 2 · 0:15"), also while reviewing. Mockup: option B.

### 146. Set times: each step records how long it took – Done 1.35.0 (schema 18)
- Active state gains `cur`, `view`, `stepStart`, `times` ({ w, wt, r, s } per completed step; skipped warm-ups `skip: true`). Complete saves them on the workout as `setTimes` (max 60); editing keeps them; hand-logged workouts have none. Workout history rows show "Warm-ups 0:42 · 0:38 · Sets 1:10 · 1:25" and the total. SCHEMA_VERSION 17 → 18 (no-op migration; older apps pause syncing instead of dropping the field).

### 147. Workouts tab: Exercises / History switch (user picked this option) – Done 1.35.0
- Segmented switch (remembered per device). History: every workout, newest first, month headings, `entryRow` rows, lazy load 30 at a time, date-range chips (All, 30 days, 90 days, This year, Custom), count line, category tabs also filter.
