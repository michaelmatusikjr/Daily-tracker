# Backlog

Ideas waiting to be built. Newest at the bottom. Items move to "Done" once shipped; after each release only the Open items and that release's items are kept (git history has the rest).

## Open

### 145. Active workout: one arrow + "Scoreboard" set readout (user picked mockup B, 2026-12-07) – building in 1.35.0
- Every set is one step (warm-ups from the plan, then each work set). The −/+ counter, the arrow pair and the pips go; a scoreboard (SET | WEIGHT | REPS columns, no card box) and one full-width "Next set ›" button ("Last set", disabled, on the last one) replace them. "Skip to work sets" and "Add warm-up sets" stay.
- Review: swipe right / ArrowLeft shows the previous step without resetting anything; a pill "Warm-up 2 took 0:42" with "Back to current"; Next steps forward until back at the current step.
- A second, smaller line under the workout timer shows the elapsed time of the current step ("Set 2 · 0:15"), also while reviewing. Mockup: option B.

### 146. Set times: each step records how long it took (1.35.0, schema 18)
- Active state gains `cur`, `view`, `stepStart`, `times` ({ w, wt, r, s } per completed step; skipped warm-ups `skip: true`). Complete saves them on the workout as `setTimes` (max 60); editing keeps them; hand-logged workouts have none. Workout history rows show "Warm-ups 0:42 · 0:38 · Sets 1:10 · 1:25" and the total. SCHEMA_VERSION 17 → 18 (no-op migration; older apps pause syncing instead of dropping the field).

### 147. Workouts tab: Exercises / History switch (user picked this option, 1.35.0)
- Segmented switch (remembered per device). History: every workout, newest first, month headings, `entryRow` rows, lazy load 30 at a time, date-range chips (All, 30 days, 90 days, This year, Custom), count line, category tabs also filter.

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

## Done

### Release 1.34.0 – Done – sign-in rework (user decisions in #138)

### 138. Sign-in rework: username + password for every account; Google is an equal way in (user picked option "Password for all") – Done 1.34.0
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

### 139. Passkey wording: "Sign in with passkey" with a hint (user) – Done 1.34.0
- The button reads **Sign in with passkey** with a small line under it, "Uses Face ID or Touch ID" (device wording from `biometric()`). This also fixes the iPad that says Face ID but has Touch ID (item 15): no device-specific claim on the button. Other text that says "Face ID sign-in" switches to "passkey" in the same way.
- Design: `SYNC.md` › "Password for all + username change" › Client flows (Wording). Build with #138.

### 140. Settings › Account when signed in: fold "Face ID & passkeys" into one "Sign-in methods" list – Done 1.34.0
- Once signed in, the separate Face ID & passkeys section goes. One compact **Sign-in methods** list: Password, Google (connect/disconnect), Passkeys (add/remove), recovery key.
- **Layout (user, 2026-12-03):** **Username** (edit, #142) and **Change password** sit together near the top of the Account page, right under the signed-in summary, above sync details and sign-in methods.
- Bug: it says "Turn on Face ID sign-in" even right after signing in with Face ID. Don't offer it when this device's session came from a passkey or the account already has a PRF passkey from this device.
- Design: `SYNC.md` › "Password for all + username change" › Client flows (Settings › Account; The passkey offer: cause is `passkeySignIn`'s "keys already here" branch not recording the passkey; fix with a persisted `via: 'passkey'` and `dailyTracker:devicePasskeys`). Build with #138.

### 141. Remove the "Sign in with Face ID" button from Settings › Sync across devices – Done 1.34.0
- It's already in the sign-in sheet (#139 wording). Settings keeps a single Sign in entry.
- Design: `SYNC.md` › "Password for all + username change" › Client flows. Build with #138.

### 142. Change the sign-in username (user, 2026-12-03; build with #138) – Done 1.34.0
- Settings › Account: a **Username** row next to Change password, near the top (#140). Asks for the current password, then the new username (same rules: 3–40 of `[a-z0-9._-]`, unique, case-insensitive; "Username is taken" on a clash).
- **Crypto catch:** today `salt` = SHA-256("daily-tracker/v1/" + uname) feeds the password, recovery-key and passkey-PRF unlocks, so a plain rename would break them. The recovery key and passkeys must keep working without the user re-entering the recovery key. Likely design: freeze each account's salt at creation (the original name) and have the server hand it out at sign-in, answering unknown usernames with a deterministic fake salt (HMAC with a server secret) so usernames still can't be probed. Old sessions on other devices keep working; they show the new name after their next sync.
- Data safety + server + SYNC.md change: QA review required. Rate-limit renames.
- **Design: `SYNC.md` › "Password for all + username change"** (Crypto: random salts, one kind; The one-time switch; Server; Client flows › Username change). Replaces the sketch above (user, 2026-12-03): every wrap has its own random salt stored by the server, so no salt depends on the username; renames are allowed once the account has done its one-time Security update (`kdf: 2`); the recovery key and passkeys are carried over by that update, never by the rename. Former names stay reserved for their account (they no longer sign in). Renames: 3 per day per account.
