# Backlog

Ideas waiting to be built. Newest at the bottom. Items move to "Done" once shipped; after each release only the Open items and that release's items are kept (git history has the rest).

## Open

### 122. Sign-out Remove: close the last re-check window (QA low, found in 1.31.1 review)
- In `signOut({ remove })` (js/sync.js `finish`), `removeBlocker()` runs before `stopFiles`, the logout call, `clearShadows`/`clearKeys`, and `removeProfileLocal`/`deleteProfileFiles` run after the lock is released: an edit or photo added in another tab in that window is removed unchecked. Existed before 1.31.1; now reachable with photos. Fix: remove the profiles inside `finish` right after a final re-check (or re-run `unsyncedReport()` there). Also: the in-lock photo check makes a network call while holding the cross-tab lock (up to 90 s per batch); give the check call a shorter timeout.
- Tests: in t45, make the in-lock re-check refuse (e.g. the server stops reporting `fA1` after `checkRemove` passed): `signOut({ remove: true })` → `ok: false` and the photo still on the device. t58: a seen version newer than the app (downgrade) shows no tour.

### 111. Deeper test dedupe (follow-up to #110, user wants a clearly smaller set)
- #110 merged 75 → 66 suites without deleting any assertion. Still to do: remove assertions that duplicate each other across the larger suites (Bible, workouts, sync, settings) and merge larger flows where it doesn't hurt parallel speed. Keep every still-meaningful check; report suites/checks/time before and after.

### 102. What's new and welcome tour on a demo copy, shown by Tooz (1.28.0, reverted in 1.28.1)
- Built on branch `claude/whats-new-demo` (demo mode, the shared tour viewer, Tooz demo pages, welcome tour; tests t77–t79) and released as 1.28.0 on 2026-12-02. The user tried it and asked to cancel and revert: **1.28.1 restores 1.27.0's code exactly** (only the version and an empty 1.28.1 release entry differ). The work stays on the branch if it is picked up again.
- 1.28.2 then removed Tooz altogether; t58/t62 updated for 1.28.2.

<!-- Items 123–142: user request 2026-12-03, clarified in a Q&A the same day. Decisions marked "(user)" are the user's. Suggested batches: A = quick UI/behaviour fixes (#123–#132), B = workouts (#133–#137), C = sign-in rework (#138–#142, needs QA: accounts/sync/data safety). -->

### 123. Habits: remove the Reorder button; drag handles on Anytime habits only
- Drop the Reorder button from the Habits screen. Only **Anytime** habits can be reordered, using drag handles shown directly in that section. Habits with a time keep their time order.

### 124. Read-Bible habit: offer the reading plan on the first completion, not on creation
- The "Add a Bible reading plan?" sheet appears the **first time** the habit is marked complete, not when it's created. Asked once per habit, never again after that (yes or no).

### 125. First-run preferences: nothing preselected, clearer, Sunday first
- No option is selected by default on any step (units, week start, theme, accent…). Make it obvious these are the user's preferences: intro text such as "Choose how you like things; you can change these later in Settings", and a visible selected state.
- Week start: **Sunday on the left**, Monday on the right. A skipped step (or Skip all) applies the defaults: **Sunday** for week start, and today's defaults for the rest.

### 126. Bug: the last two accent swatches show purple
- The last two accent colours in `ACCENTS` (`js/theme.js`) don't apply. Choosing one gives purple. Fix in Settings and the first-run form.

### 127. Use the accent colour more across the app (options first)
- Places (user): **tab bar** (selected tab), **progress** (bars, streak flames, habit check fills), **headers** (screen titles/section headers or an accent line), **controls** (toggles, selected segment, checkboxes).
- **Style picked (user, 2026-12-03): "Accent pill + titles".** Selected tab: a soft accent pill (`--accent-soft`) behind an accent icon + label. Screen titles tinted with the accent; section headers get a short accent underline. Progress bars, habit check fills, streak flames, toggles, the selected segment and checkboxes in the accent. Keep text contrast (custom accents already get light/dark shades).
- (Options were proposed per CLAUDE.md.) User note: there should be **no "today's progress ring"** anywhere. If one exists, remove it.

### 128. Custom colour picker: clear commit button; narrow screens
- Add a **Done** button that commits the colour (Cancel/close restores the previous one, as `onRestore` does today). The picker must fit and work at narrow widths (iPhone SE/mini, 320 px).

### 129. Remove task priority, including its data (user)
- Remove priority from the task form, chips (`PRIORITIES`, `prio-*`), sorting and quick-add parsing (`!!` and the hint text in `js/forms.js`).
- **Delete the stored data too (user, 2026-12-03):** a migration (schema bump) strips `priority` from every task in every profile. Import and synced records from older app versions drop the field when read, so it never comes back. Undo isn't needed for this; the user asked for the data to go.

### 130. Sign-out "Remove from this device": warn about unuploaded photos, then allow (user)
- Today it refuses while photos haven't uploaded. New: show "N photos haven't synced and will be lost", with **Remove anyway** and **Wait**. Photos that did sync are never a blocker. Remove anyway deletes the local copies (and their pending uploads). Interacts with #122 (do both together; the re-check stays, it just leads to the warning instead of a refusal).

### 131. Delete all profiles / reset the app on this device
- Settings › Advanced: "Erase this device". Two-step confirm that names what goes (all profiles, photos, settings, reminders on this device), with an offer to export a backup first. If signed in: sign out first. Data in the account stays on the server; only this device is wiped (say so). Closed-app reminders for this device are unregistered.
- Afterwards the app starts exactly like a fresh install (first screen → welcome sequence).

### 132. Friends list: only for the signed-in server owner
- Settings › Account › Friends shows only when **signed in** on a device that holds the register key **and** the signed-in account is the owner's (not an invited account). Hidden when signed out.

### 133. Start-a-workout modal: add a new strength exercise
- The Start sheet gets "New exercise" (with the implement picker from #135), which then starts it.

### 134. Barbell illustration: shorter bar ends, clean the sleeve/collar
- The bar's ends (sleeves past the plates) are a little shorter, and the end of the bar is drawn cleanly (no wonky collar/cap) in the active-workout illustration.

### 135. Implements for strength exercises; Bodyweight becomes a strength implement (user)
- Every strength exercise has a required **implement**, picked when it's created: **Barbell** (listed first), **Dumbbell**, **Kettlebell**, **Bodyweight**, **Machine / cable**. The implement is the exercise's category.
- **Bodyweight is no longer its own workout category** (user): existing bodyweight exercises become strength exercises with implement Bodyweight, through a migration (schema bump) that keeps their history and records (reps per day/week/month/year, longest hold). Added weight is optional for bodyweight.
- Existing exercises: the built-in barbell lifts get Barbell. Existing custom strength exercises get Barbell by migration; the exercise screen lets the user change it (or ask once at the next start, decided at build).
- The active-workout illustration matches the implement (barbell with plates, dumbbell, kettlebell, body, machine/cable stack).
- **Warm-ups by implement:** Barbell keeps the warm-up plan (#119 + #136). Dumbbell, kettlebell, machine/cable: **work sets only** by default, plus an **Add warm-up sets** button that fills 1–2 lighter sets at **about 50% and 75% of the work weight, rounded down to 5 lb** (2.5 kg). Only one set when the work weight is light (≈20 lb or less) (user). Bodyweight: no warm-ups by default.
- Workouts tab category tabs (#114) and stats follow the new categories.

### 136. Barbell warm-ups prefer bigger plates (user rule, ±10 lb)
- Applies only to barbell **warm-up** sets after the two bar sets (`warmupPlan` in `js/barbell.js`). Work sets are never changed.
- For each set, consider the weights within **±10 lb (±5 kg)** of the calculated one and pick the one needing the **fewest plates per side**; ties → the closer weight, then the lighter one. Each set must stay at least one step above the previous set and one step below the next (or the work weight), and within the max jump (90 lb / 40 kg). If nothing qualifies (e.g. warm-ups between 45 and 65), the calculated weight stays. Process sets in order, checking each against the already-adjusted previous set.
- Expected plans (45-lb bar, after the two bar sets): 135 → 65, 95, 115 · 185 → 75, 115, 145 · 225 → 95, 135, 185 · 275 → 95, 155, 225 · 315 → 115, 185, 245 · 365 → 135, 205, 275 · 405 → 135, 225, 315 (unchanged). Use these as test cases.

### 137. Reopen an active workout after the app was closed
- If a workout is still in progress when the app starts (or comes back from a closed state), open the full-screen active-workout screen automatically.

### 138. Sign-in rework: username + password for every account; Google is an equal way in (user picked option "Password for all")
- Covers items 17–23 of the request. Every account has a **username + password**. **Continue with Google** and the password are equal ways into the same account, depending only on the person's preference. Keeps end-to-end encryption.
- The **passphrase goes away**. The password is what unlocks data on a new device after a Google sign-in (or a synced passkey's PRF, or the recovery key). Migration for existing accounts: a Google-only account (no password) is asked to set a password at its next sign-in. Accounts with a passphrase convert to the password (the passphrase wrap is removed once a password wrap exists). Server keeps `LAST_UNLOCK` rules.
- **Sign up with Google** (item 20): the first sign-up offers Google (+ choose username + password, invite code/register key as today). Signing in with an unlinked Google account goes to sign-up ("No account is linked to this Google account yet. Create one") instead of the current error.
- **Disconnect Google** (item 21) is always available while signed in, because a password always exists.
- Needs: SYNC.md update (Google sign-in, Face ID first), server changes, a QA review (accounts/data safety). Build only from a written design reviewed against SYNC.md.
- **Design (2026-12-03, revised twice with the user's decisions): `SYNC.md` › "Password for all + username change (backlog #138–#142)"** covers #138–#142 in one release (server 1.8.0 + migration 0006; deploy migration → Worker → app). No server secret change (the fake-salt key lives in D1).
- **User's decisions (2026-12-03):** (1) "Choose a password" for accounts without one: "Not now" for 7 days, then sync pauses on that account's devices until a password is set. (2) The passphrase is removed lazily, once the password is proven. (3) Recovery-key password reset while signed out keeps unlinking Google. (4) Random per-wrap salts stored by the server, reached by a **one-time switch** per existing account (flag `kdf: 2`, one atomic server write) so the app ends up with one kind of salt: the **Security update** at the first sign-in after the update (password asked once after a passkey/Google sign-in; one passkey tap re-makes PRF unlock, anything not re-made becomes sign-in only; recovery key: type it to keep it, get a new one, or skip with the warning). Accounts with **no synced data** (server-checked inside the same transaction) silently restart their keys instead. Until an account switches, the lookup may reveal it (accepted, temporary). (5) Recovery is "layered end-to-end": synced passkey, **approve from another signed-in device** (new), the recovery key as a last resort, now **optional at sign-up** (warning when skipped without a passkey). No server-held keys, no email or Google reset.
- **Security update deferral (user, 2026-12-03):** "Not now" for 7 days, then sync pauses until it's done (same rule as decision 1).
- **Design approved by the user (2026-12-03)** as written in SYNC.md › "Password for all + username change". Build after 1.32.0 and the workouts batch are released.
- Follow-ups (not in this release): **remove the legacy salt code** (`L(name)`, the legacy recovery field, the passphrase reader, `kdf 1` branches) in a later release once the Friends list shows every account switched; unswitched friends who never return can be deleted by the owner from the Friends list (their data stays on their phone). Push notification "Approve a new device?".

### 139. Passkey wording: "Sign in with passkey" with a hint (user)
- The button reads **Sign in with passkey** with a small line under it, "Uses Face ID or Touch ID" (device wording from `biometric()`). This also fixes the iPad that says Face ID but has Touch ID (item 15): no device-specific claim on the button. Other text that says "Face ID sign-in" switches to "passkey" in the same way.
- Design: `SYNC.md` › "Password for all + username change" › Client flows (Wording). Build with #138.

### 140. Settings › Account when signed in: fold "Face ID & passkeys" into one "Sign-in methods" list
- Once signed in, the separate Face ID & passkeys section goes. One compact **Sign-in methods** list: Password, Google (connect/disconnect), Passkeys (add/remove), recovery key.
- **Layout (user, 2026-12-03):** **Username** (edit, #142) and **Change password** sit together near the top of the Account page, right under the signed-in summary, above sync details and sign-in methods.
- Bug: it says "Turn on Face ID sign-in" even right after signing in with Face ID. Don't offer it when this device's session came from a passkey or the account already has a PRF passkey from this device.
- Design: `SYNC.md` › "Password for all + username change" › Client flows (Settings › Account; The passkey offer: cause is `passkeySignIn`'s "keys already here" branch not recording the passkey; fix with a persisted `via: 'passkey'` and `dailyTracker:devicePasskeys`). Build with #138.

### 141. Remove the "Sign in with Face ID" button from Settings › Sync across devices
- It's already in the sign-in sheet (#139 wording). Settings keeps a single Sign in entry.
- Design: `SYNC.md` › "Password for all + username change" › Client flows. Build with #138.

### 142. Change the sign-in username (user, 2026-12-03; build with #138)
- Settings › Account: a **Username** row next to Change password, near the top (#140). Asks for the current password, then the new username (same rules: 3–40 of `[a-z0-9._-]`, unique, case-insensitive; "Username is taken" on a clash).
- **Crypto catch:** today `salt` = SHA-256("daily-tracker/v1/" + uname) feeds the password, recovery-key and passkey-PRF unlocks, so a plain rename would break them. The recovery key and passkeys must keep working without the user re-entering the recovery key. Likely design: freeze each account's salt at creation (the original name) and have the server hand it out at sign-in, answering unknown usernames with a deterministic fake salt (HMAC with a server secret) so usernames still can't be probed. Old sessions on other devices keep working; they show the new name after their next sync.
- Data safety + server + SYNC.md change: QA review required. Rate-limit renames.
- **Design: `SYNC.md` › "Password for all + username change"** (Crypto: random salts, one kind; The one-time switch; Server; Client flows › Username change). Replaces the sketch above (user, 2026-12-03): every wrap has its own random salt stored by the server, so no salt depends on the username; renames are allowed once the account has done its one-time Security update (`kdf: 2`); the recovery key and passkeys are carried over by that update, never by the rename. Former names stay reserved for their account (they no longer sign in). Renames: 3 per day per account.

## Done

### Release 1.31.0 – Done – workout logging & stats overhaul (user request 2026-12-03; decisions below are the user's)
Build as one release, items #112–#119. Options were proposed per CLAUDE.md; the user's picks are recorded in each item.

### 121. Bug: Remove from this device always refused when photos were on the device – Done 1.31.1
- signOut({ remove }) re-checks under its lock after setting `signingOut`, and `fileContext()`/`fileAlive()` refused while signing out, so `unsyncedPhotos()` couldn't ask the server and counted every local photo as pending. Fix: a read-only `check` context (`fileContext({ check: true })`) that survives `signingOut`. Test: t45 section G (real `signOut({ remove: true })` with downloaded photos).

### 112. Bug: a workout that checks a linked habit records no completion time – Done 1.31.0
- `syncHabitLink` (js/workouts.js) sets `logs[date]` but no `hb.doneAt[date]`. Record the time (Date.now()) like a manual check, so it shows in the Completed history etc. Removing the auto-check already deletes doneAt.

### 113. Habits insight carousel redesign (Stats › Habits) – Done 1.31.0
- Auto-advances every ~5 s, animating out/in; swipe left/right goes forward/back manually (restart the 5 s timer after a swipe; pause while the page/tab is hidden; respect prefers-reduced-motion: no motion, but still advances). Loops.
- More custom cards: each insight type gets its own custom illustration (inline SVG, app colours, light + dark). Shorter card (less height). **Remove the dots.** Keep it accessible (aria-roledescription carousel, live region off while auto-rotating, a keyboard way to move).

### 114. Workouts tab: category tabs + exercise tile grid; exercise screen order; history wording – Done 1.31.0
- Remove all filter pills (type pills and exercise chips). Instead, tabs across the top: **All** + one per category (Strength · Bodyweight · Cardio) **only for categories with at least one entry** (#6 below). Tabs fit across the screen; if they don't fit they wrap to further rows, every row the same full width (equal-width tabs per row).
- Below the tabs: the exercises (All = every category, grouped or mixed; a category = only its exercises). **User's pick: 2-column tile grid**: each tile has the type icon, exercise name, last session ("235 lbs · 3×5 · 2 days ago") and a gold trophy if its newest session set a current PR. Most recently trained first. Tapping a tile opens that exercise's screen (`#exercise/<id>`).
- Exercise screen: the most recent logged workout for that exercise sits at the very top. The history list is labelled **"Workout history"**. Trophies for PRs that were later beaten are **outline only**; only current PRs are filled/coloured.
- (#6) A category with no entries appears nowhere: not in tabs, stats tabs, or filters.

### 115. Stats › Workouts: "PRs" card – Done 1.31.0
- The Progress card is renamed **PRs**. Remove its Recent/A–Z sorting control; instead tabs **Strength (default) · Bodyweight · Cardio**, only categories with data shown.
- Strength: columns = each tracked Best N×M first (by sets, then reps), **1RM as the last column**. Exercises can be **dragged to rearrange** (order saved in the profile so it syncs; new exercises go at the end; long-press/drag handle that works on iPhone touch; keyboard alternative).
- Bodyweight: its existing bests (most reps day/week/month/year, longest hold). Cardio: best time for each tracked distance (#117).
- Remove the **Recent records** card.

### 116. PR celebration animation – Done 1.31.0
- When a logged workout sets a PR, play a celebration. **User's pick: "Plates slam on the bar"**: reuses the Start-workout barbell art (#119): plates slam onto the bar for the new PR weight, the bar flexes, then a "PR" stamp hits, with the record(s) named (old → new). Cardio: finish-line tape snaps; bodyweight: a rep counter flips. ~3 s, tap to dismiss; reduced-motion → a static card. Replaces the 🏆 toast for that save (keep Undo reachable).

### 117. Cardio records: best time per distance; drop marathons from settings – Done 1.31.0
- Remove Half marathon and Marathon from Settings › Workouts distance options (and from the defaults). Existing stored prefs that include them: drop them on read (no data is lost; workouts stay). Cardio PRs = best time for each tracked distance.

### 118. Strength log form: work weight/sets/reps prefill, 5-lb steps, failed reps – Done 1.31.0
- Logging a strength workout asks for the **work sets × reps** (easy quick picks such as 3×5, 5×5 from the tracked bests, but freely adjustable) and the **weight**. The weight is prefilled from the **last successful** workout for that exercise **at that sets × reps** (e.g. pick 3×5 → last successful 3×5 was 200 lbs → 200 shown). Weight adjusts only in steps of 5 (lbs; kg profiles: 2.5 kg).
- **Failures:** a "Completed all reps" switch (on by default); off → "Reps completed: N of total" stepper (e.g. 14 of 15, or 7 of 15 = failed on the 8th). Stored on the entry (new optional field; schema migration/normalize + import validation + sync must accept it; old entries = success).
- Failed workouts never count toward sets × reps PRs, **but** a failed workout with ≥ 1 completed rep whose weight beats the current 1RM counts as the 1RM PR.

### 119. Start vs Log; full-screen active workout (strength only) – Done 1.31.0
- Quick-add "Workout" and the Workouts tab "+" offer a choice: **Start a workout** or **Log a workout**. Exercise screen: "Log [exercise]" splits into **Start [exercise]** and **Log [exercise]**. **User's pick: Start is for strength exercises only** (bodyweight/cardio keep only Log; quick-add Start lists strength exercises).
- Start → pick target work sets × reps and weight (5-lb steps). After sets × reps are chosen, show **Previous** (last attempted/successful weight at that sets × reps) and **Best** (best successful weight at it), when they exist. Then **Start workout**.
- Full-screen workout screen: keeps the screen on (Screen Wake Lock, re-acquired on visibilitychange); timer counting up from 0:00; most prominent: a high-quality illustration of one end of a 45-lb barbell (switch to 35-lb, remembered per exercise; kg profiles 20/15 kg) loaded with coloured, numbered plates animated on/off as the weight changes. Plates per side: 45, 25, 10, 5, 2.5 lb (kg: 20, 10, 5, 2.5, 1.25).
- Walks through warm-ups to work sets: shows the current set's weight and reps; swipe for next/previous set; a "Skip to work sets" button. Work sets have a counter starting at 1 with − / + buttons.
- Sticky bottom: **Pause workout** (bottom left) returns to the app and shows a sticky, prominent-colour banner at the top of the app, "Return to active [exercise] workout", which reopens the screen; **Complete workout** (bottom right) opens the log form prefilled with sets, reps and weight (and date today). The active workout survives app reloads (stored per profile on the device; not synced). Timer keeps counting while paused-to-app (it measures the workout's elapsed time).
- **Warm-up rules:** first two warm-ups = bar only (deadlift, i.e. name contains "deadlift": 135 on the 45-lb bar / 105 on the 35-lb bar; if the work weight is ≤ that start, start at the bar). All weights in steps of 5. Warm-ups must rise by ≥ 5 (e.g. work 50 on a 45 bar → just the two bar sets, then work sets). Max jump between consecutive sets 90 lbs. **User's pick: aim for 5 warm-ups**: bar, bar, then 3 steps as even as possible (rounded to 5) to the work weight; more steps only if the 90-lb cap requires; fewer if the gap is too small for 5-lb rises. Reps: ≥ 5 warm-ups → last warm-up 2 reps, the one before 4, all earlier 5; exactly 4 warm-ups → last 3, the rest 5; < 4 → all 5. Examples: squat 235 → 45×5, 45×5, 95×5, 140×4, 190×2 → 235; deadlift 315 → 135×5, 135×5, 180×5, 225×4, 270×2 → 315.


### 120. Bug: a no-goal habit showed "N left this week" – Done 1.31.0
- A habit switched from X/week to No goal keeps its stored schedule (restored if the goal is switched back), but `isWeekly` and the push reminder rules now ignore it. Test: t85 F.

