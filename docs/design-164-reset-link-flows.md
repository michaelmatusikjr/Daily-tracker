# Owner-made password reset link (backlog #164) – design, part 2

Part 1 (the gap, model, crypto, escrow, server API, migration): [design-164-reset-link.md](design-164-reset-link.md).

## 6. Client flows and UI text (no "profile" in any text; short month names; `h()`/text nodes only)
### 6.1 Owner: make a link (`js/householdUi.js` person page `#settings/household/<aid>`; layer `js/household.js`)
- Row **Make a password reset link** on another person's page, owners only, hidden for the own page and on members' devices, and without `resetApi`.
  - Not ready (`resetReady` false, or this device lacks the target's current epoch): row disabled, sub-line "Available after <Name> opens Daily Tracker on a signed-in device."
- Tap → confirm sheet: title **"Reset <Name>'s password?"** Body: "You'll get a link for <Name>. Whoever opens it within 24 hours can choose a new password for <Name>'s account and see all of <Name>'s data. It works once. <Name>'s other devices will be signed out, and <Name> will be told you made it." Buttons **Make link** / Cancel. Needs the data key (`NEED_UNLOCK` → the existing password prompt).
- Layer `makeResetLink(aid, { unlockWith })` → `{ id, link, expiresAt, delivered }`: dataKey on hand → `keyAuth`; household view → target's keyring epoch `e` and `resetReady`; target must be a trusted roster person (`trustedNow`); `heldSecrets(keys, [aid])` → `es_e` (missing → `NOT_READY`); `kEsc`, new `id`, `s`, `token`/`tokenHash`, `sealed`; `enc` = AES-GCM(notifyKey of keyring `aid` epoch `e`, JSON `{ title: "Password reset link made", body: "By <maker name> · open the app to see it" }`, aad = id) (the `js/watch.js` sealing helper); POST; on 409 `EPOCH` refresh once and retry; `ID_TAKEN` → new id, retry. Codes for the UI: `NOT_OWNER`, `NOT_READY`, `NEED_UNLOCK`, `RESET_LIMIT`, `UNVERIFIED`. `s` is never stored.
- Result sheet: **"Reset link for <Name>"**, the link in a read-only box, **Share** / **Copy**, text "Works once, until <Dec 10, 3:14 PM>. Send it only to <Name>, in person or in a private message." Plus "<Name> was notified." or (delivered 0) "<Name> will see a note the next time they open Daily Tracker." **Cancel link** (→ DELETE).
- Below on the person page (owners): **Reset links** list from `resetLinks`: "Made by <maker> · Dec 9, 3:14 PM" + state: "Open until Dec 10, 3:14 PM" [Cancel] / "Used Dec 9, 3:20 PM" / "Opened, not used" / "Expired" / "Canceled by <who>" / "Replaced by a newer link" / "No longer valid".
- Join screen (accept invite) text gains: "…Owners can see all your synced data (including journal, sleep and workouts) and can make a password reset link for you." Members' "who can see" line: "These people can see your synced data and can reset your password: <owners>."

### 6.2 The person: opening the link (`#reset=` handler next to `#hh=` in `js/app.js` deep links; new `js/resetLink.js` for the sheet (add to `sw.js` precache and `tests/test-map.txt`); redeem functions in `js/sync.js`)
- The app reads `#reset=…` and removes it from the address bar at once (`history.replaceState`); `{ id, s }` stay in memory and `sessionStorage['dailyTracker:resetFlow']` (with `redeemSecret` once made) until done or canceled.
- Signed in as that account → "You're signed in as @<username>. To change your password use Settings › Account › Change password." [OK] [Cancel this link]. Signed in as another account → "This link is for @<username>. Sign out first to use it." Nothing is opened.
- Else `peekReset(fragment)` → sheet **"Set a new password"**: "For @<username> · link from <maker>" (display names via `shownName`), New password + Confirm (≥ 10), **Set password**. In a browser tab that isn't the installed app: a note "Using Daily Tracker from your Home Screen? Copy this link, open the app, tap Sign in › Forgot password? › Use a reset link, and paste it." [Copy link] (peek doesn't burn the link).
- **Set password** → `resetWithLink({ fragment, newPassword })` (`js/sync.js`, modelled on `recoverAccount`): `redeemSecret` → `start` → `resetUnseal` → `escrowUnwrap` → `unwrapAccountPriv` check (any failure: "This link can't be used. Ask <maker> for a new one." and **no finish**) → `passwordWrap(newPassword, dk)` (new random `pwSalt`) → `finish` with `keyAuth(dk)` → `resetForAccount` → `storeKeys(…, { wrappedPw, pwSalt, kdf: 2 })` → `startSession(r, uname, { via: 'reset' })` → `firstSync()`; state `flowKey` = dk so the private keys / approve wrap / escrow upkeep run as after a recovery. Then: "Your new password is set. Your other devices were signed out." (+ when `googleRemoved`: "Google sign-in was turned off; you can connect it again in Settings › Account.") Then the usual passkey offer / first download.
- Errors (plain words): `RESET_INVALID` "This reset link isn't valid."; `RESET_EXPIRED` "This reset link has expired. Ask <maker> for a new one."; `RESET_USED` "This reset link was already used."; `RESET_REVOKED` "This reset link was canceled."; `RESET_VOID`/`RESET_STALE` "This reset link no longer works. Ask an owner of your household for a new one."; `RESET_OPENED` "This link was opened on another device."; 429 as today.
- **Paste path:** the sign-in sheet's "Forgot password?" chooser (`js/account.js`) gets **Use a reset link** (only with `resetApi`): a text box + "Paste from clipboard"; `RESET_RE` finds the link inside pasted text; then the same sheet.

### 6.3 Notices to the person (`js/account.js`, from `accountInfo().resetLinks`)
- On app start / sign-in, for each entry not yet acknowledged on this device (localStorage `dailyTracker:resetSeen` = `{ [accountId]: { [id]: state } }`, re-shown when the state changed):
  - open: sheet **"Password reset link"**: "<maker> made a password reset link for you on Dec 9. It works once, until Dec 10, 3:14 PM. If you didn't ask for it, cancel it." [Cancel the link] [OK].
  - used (and this device didn't do it): "Your password was reset on Dec 9 with a link from <maker>. Not you? Sign in with a passkey or your recovery key and change your password, and tell <maker>." [OK].
  - opened, not used: "A reset link from <maker> was opened on Dec 9 but not used." [OK].
- Settings › Account shows the same open link as a warning row with Cancel while it is open.
- Push (made by the owner's device, decrypted by `sw.js` `decryptHousehold` with the person's own notifyKey): title "Password reset link made", body "By <maker> · open the app to see it"; signed out → the existing generic "Household update" fallback.

## 7. Edge cases
| Case | Behaviour |
|---|---|
| No escrow yet / escrow stale (rotation since; the person's devices never had the data key on hand since) | Row disabled, "Available after <Name> opens Daily Tracker on a signed-in device." Create → 409 `RESET_NOT_READY`. |
| Rotation of the person's keyring between make and use | Escrow deleted in the rotation batch → start 409 `RESET_STALE`; a new escrow (new epoch) is made at the person's next unlock; old links can't open it (different `kEsc`). |
| Maker demoted / removed / leaves / deletes account; person removed / leaves; household deleted | Links voided in the same batch; start/finish re-check in SQL anyway → `RESET_VOID`, nothing changed. |
| Two owners make links at once | Batches serialise; the later revokes the earlier (`replaced`); the earlier link answers `RESET_REVOKED`. |
| Link opened on two devices | The first start binds `redeemHash`; the other gets `RESET_OPENED`. Same device reloading within 15 min continues (sessionStorage). |
| Tab closed after start | After 15 min the link is dead ("Opened, not used"); the owner makes a new one. |
| Double tap on Set password / finish retried | `state='opened'` guard: one succeeds, the other 409 `RESET_USED` (the app treats it as success only if its own session came back). |
| Person changes their password meanwhile | Reset wins if it finishes later (latest write); all sessions end anyway. |
| Person signed in normally after the link was made | Sees the notice; can cancel; the link stays usable until canceled/expired. |
| Person has no push device | `delivered: 0`; the notice shows at next app start. |
| Owner resets another owner | Allowed (user's decision); every owner sees it in the audit list; the target is notified and can cancel. |
| Owner tries own page | No row; server 400 `SELF`. |
| Older app of the person | Links open in the current app (Pages); older installed apps show no notices (no harm). Older server | No `resetApi` → no UI. |
| The link reaches someone else (forwarded, preview, shoulder) | 24 h, once, cancel; the person and all owners see "Used"; the person's passkeys and recovery key still work to take the account back (but see R2: the data key is known to whoever used it). |

## 8. Threats
- **Malicious server:** sees `tokenHash`, `token` (at redeem), `sealed`, `wrappedEsc`, `enc`; never `s`, `sealKey`, `kEsc`, `es`, the dataKey. Swapping or replaying blobs fails AES-GCM (aads bind id/account/epoch) or gives the same dataKey; nothing is sent to finish on a failed check. It can refuse, delay, or skip notifications (availability, accepted as elsewhere), and it can always rewrite its own DB (sessions, verifiers) as today; it can't make a working link (needs `kEsc`).
- **Malicious member:** holds no other account keyring → can't derive any `kEsc`; server refuses `NOT_OWNER`. A member uploading a bogus own escrow only breaks their own reset (keyAuth required for the upload).
- **Ex-owner after removal:** links they made are void (SQL guard at start and finish); every account keyring rotates on an owner's removal/demotion and the escrows are deleted in the same batch, so their old epoch secrets derive only `kEsc`s with no ciphertext left on the server. Residual (R2): someone who had a database copy from while they were an owner, or who made **and opened** a link while an owner (the person was told; audit "Opened, not used"/"Used"), knows that person's dataKey, which never changes.
- **Link interception:** whoever uses it first gets the account and its dataKey. Mitigations: fragment only (never sent in HTTP, removed from the address bar), 24 h, once, bound to the first device by `redeemHash`, cancel by maker/owners/person, push + notices, audit for all owners; recovery key and passkeys survive the reset so the real person can take the account back.
- **Replay:** single use in SQL (`open → opened → used`), `redeemHash` binding, `sealed` cleared on any end state.
- **Races with rotation/removal:** every check that matters is inside the batch (owner, membership, escrow epoch); `CHANGED`/`RESET_VOID`/`RESET_STALE`, never a half reset.
- **Stolen owner session:** making a link needs the owner's `keyAuth` (data key on hand), not just a session token.

## 9. Decisions (picked; R1/R2 need the user's OK before building)
- **R1 Escrow under the account keyring** (§0): small/medium cost, no change to any unlock method or existing record; rejected (b) and (c) above. **Ask the user** to confirm, because #164's text assumed owners already hold the key.
- **R2 Accepted residual:** an owner who makes and opens a link learns that person's dataKey permanently (inherent in "owners can reset"; visible to the person and all owners). After that owner's removal it is useful only together with a copy of the server database. **Ask the user** to accept (same class as "a member colluding with the server operator", already accepted).
- R3 Same effects as `recover/finish` on kdf 2: Google unlinked (consistency with the user's recovery decision), recovery key + passkeys kept (the real person's way back after a misused link).
- R4 One open link per person; a new one replaces it.
- R5 Peek never burns; start binds to one device for 15 min; finish within that window.
- R6 The person, the maker or any owner can cancel; no password needed to cancel.
- R7 No extra code or typed username (the link is the credential; notices + audit instead).
- R8 Every household account escrows automatically (no opt-out; the user decided owners can reset); the Join text says so.
- R9 No `SCHEMA_VERSION` bump (no new record kinds); server 1.12.0, `resetApi: 1`.

## 10. Test plan
### Server: new `server/test/reset-link.test.mjs` (Miniflare; Node WebCrypto for the real derivations, as `link.test.mjs`)
- Escrow PUT: needs a household (403), `keyAuth` (missing/wrong 403, counted), current epoch (409 `EPOCH`), `rotate_due` (409 `ROTATE_PENDING`), replaces the row; `GET /api/household` `escrow` for self, `resetReady` only in owners' view and only while valid.
- Escrow deleted by: `POST /api/household/rotate` of that account keyring; owner removal / demotion rotations; owner leave (`rotate_due`); member leave/remove; household delete; account delete; purge of stale rows.
- Create: member 403 `NOT_OWNER`; self 400 `SELF`; outside household 403; no/stale escrow 409 `RESET_NOT_READY`; wrong epoch 409 `EPOCH`; maker without a grant of that epoch 403 `NOT_ENTITLED`; maker `keyAuth` missing/wrong 403; formats; 5/day per maker and 3/day per target (429); a second link revokes the first (`replaced`); `ID_TAKEN`; push sent to the target's devices with the given `enc` (fake fetch, payload shape); `delivered`.
- Peek: unknown id and wrong token give the same 403; codes for expired/used/revoked/void/stale; no state change.
- Start: first open binds `redeemHash`; same hash within 15 min repeats; another hash 409 `RESET_OPENED`; returns sealed/wrappedEsc/pub/wrappedPriv only then; expired at 24 h (clock); void after maker demoted/removed or target removed/left; stale after a rotation.
- Finish: wrong `redeemSecret` 403; wrong `keyAuth` 403 `RESET_KEY` (counted, link stays opened); window passed 409; success: new password logs in, old fails; every old session gone, new one `via 'reset'` (fresh proof works); Google unlinked + `googleRemoved`; passphrase cleared; recovery key and PRF wraps unchanged (`recover/start` still works); link `used`, `sealed` ''; repeat 409 `RESET_USED`; removal racing between start and finish → 409, account unchanged.
- Revoke: maker, other owner, target OK; a member who isn't the target 404; non-open 409.
- `GET /api/account` `resetLinks` for the target; household `resetLinks` only for owners.
- End-to-end crypto in Node: escrow → seal → unseal → unwrap gives the dataKey; tampered `sealed` / `wrappedEsc` / wrong aad fail.
- Migration 0010 on a 0009 database (re-run safe); `GET /api/health` `resetApi: 1`; purge (90 days, sealed cleared).
- Update `household.test.mjs` / `household-watch.test.mjs` only where the household view shape is asserted exactly.

### Browser: new `tests/t1NN.js` (next free number), Miniflare port **8844** (8843 is CLAUDE.md's "next free" and may be taken by the release in progress; update CLAUDE.md's list), app on `http://localhost:8080`; add to `run-all.sh` and `tests/test-map.txt` (`js/resetLink.js` and the reset parts of `js/household.js`, `js/householdUi.js`, `js/account.js`).
1. Owner A + member B (signed in, with tasks/journal) + owner C. B's device uploads an escrow after the join (server row, epoch matches); A's page for B shows the row enabled; on B's own page and on B's device (member) there is no row.
2. A makes a link (confirm text, NEED_UNLOCK prompt path once); B's still-signed-in context gets the notice at refresh → **Cancel the link** → A's list shows "Canceled by B"; opening the link → "was canceled".
3. A makes a new link; a fresh signed-out context D opens `…/#reset=…`: fragment gone from the URL, "For @b · link from A", sets a password → signed in, B's data appears (first pull decrypts), done message. B's first context gets signed out (401). New password signs in, old fails; B's recovery key still works. Another context signing in later sees "Your password was reset…". A's list: "Used".
4. Opening the used link → "already used"; expired link (server clock override) → "has expired"; same link opened in two contexts → second "opened on another device"; reload mid-flow continues.
5. Paste path: Sign in › Forgot password? › Use a reset link, paste a message containing the link.
6. A resets owner C; C notified; all owners' lists show it.
7. A removes member M (rotation of B's keyring by A's device) → B's escrow gone → A's row for B disabled with the "Available after…" text; an earlier open link → "no longer works"; B's device opens the app → escrow re-made → row enabled. A demoted after making a link → link "no longer works".
8. Test proxy tampering `sealed` (and separately `wrappedEsc`) in the start answer → "This link can't be used", no finish request seen, B's password unchanged.
9. 390 px screenshots: person page with Reset links list, result sheet, set-password sheet; t102-style scan: no "profile" in the new texts.
- Re-run affected suites: t96, t97 (household view shape, Join text), t101/t103 (household view consumers), t39/t41 (sign-in sheet), t58/t62 (version + release notes). Full run (accounts/sync/server touched).
