# Owner-made password reset link (backlog #164) – design

Status: design (2026-12-09), not built. Server 1.12.0 (next minor after 1.11.0) + migration **0010** + app release. Data-safety → opus QA of server + crypto + the client flows. Where this section and earlier SYNC.md sections disagree, this one wins once built. The builder copies this into SYNC.md as a new section after "Display name (#150)" (heading `## Owner-made password reset link (#164, server 1.12.0)`).

## 0. The gap this design has to close (read first)
BACKLOG #164 says "owners already hold that person's data key". **They don't.** SYNC.md › Households › Crypto › Terms: the account's **dataKey never leaves the account**. Owners hold the person's **account keyring** (epoch secrets `es_e`; epoch 0 = HKDF(dataKey, `…/enc`) ‖ HKDF(dataKey, `…/rid`), one-way), not the dataKey. A password reset must produce `wrappedPw` = wrap(kek, **dataKey**), and every other part of the account hangs off the dataKey too (`privWrap` → the account key pair; `acct/*` private keys → trust record, register key, Household tab choices, watches; `keyAuth`). So the owner's device has nothing it can put in a link today.

**Bridge (chosen, decision R1): a reset escrow under the person's own account keyring.** Each household account's own device stores on the server `wrappedEsc` = the dataKey wrapped under a key derived from the **current epoch** of its own account keyring. Exactly the people entitled to that keyring (the account and the household's owners) can derive the escrow key; the server holds only the ciphertext and hands it out **only to someone redeeming a valid reset link**. The owner's device seals the *escrow key* (not the dataKey) into the link, so the owner's device never needs or sees the dataKey. Any rotation of the account keyring (every removal / demotion / leave touching owners) deletes the escrow on the server in the same batch, so former owners' epoch secrets open nothing.

Rejected alternatives:
- **(b) Grant the dataKey itself to owners** (wrapped to each owner's key pair, like a keyring grant). The dataKey never changes, so every past owner would keep it forever (it unwraps the account's private key: everything granted to the account afterwards, incl. new `hk`/`ok`/keyring epochs, becomes readable to an ex-owner with any copy of the grant rows), and an owner could do it silently with no audit. Small to build, unacceptable leak.
- **(c) Re-key on reset** (new dataKey; the owner seals the keyring epoch secrets it holds). Owners don't hold the private key or the `acct/*` private keys, so the person would lose their trust record, register key, Household tab choices and watches, and the immutable `pub` would have to change (roster, every grant, member trust). Large, and it breaks the binding invariants of stage 1–4.

## 1. Model
- **Who:** an owner makes a link for any other household person (member or owner; never themself). Members can't make links (server: 403 `NOT_OWNER`).
- **Link:** `<app URL>#reset=<id>.<s>`: `id` 22 chars (made on the owner's device), `s` = 32 random bytes (43 chars), only in the fragment. The server stores `tokenHash` (from `s`) and `sealed` (escrow key sealed under a key from `s`); it never sees `s`.
- **Works once, for 24 h**, revocable by the maker, any owner, or the person. One open link per person: making a new one revokes the earlier open one (same batch).
- **At use time** (server, in SQL inside the batch): the maker is still an **owner** of the household the person is still a **member** of, the escrow is still for the person's **current** keyring epoch (not `rotate_due`), and the link is not expired / used / revoked.
- **Using it:** the person sets a new password (new `authKey` + `wrappedPw` + random `pwSalt`, accountApi 2). Same effects as `recover/finish` on `kdf 2`: every session ends (the new one is created in the batch, `via 'reset'`), Google is unlinked, the old passphrase removed, `pw_due_at` cleared; **the recovery key and PRF passkeys are kept** (they wrap the same dataKey; they're the person's way back if someone else used the link).
- **Told:** at creation a push to the person's devices (end-to-end text, as Nudge) + a notice in the app (next start / sign-in) from `GET /api/account › resetLinks`; after use, the resetting device says so and the person's other devices see "Your password was reset…" at their next sign-in. All owners see the audit list on the person's page.
- Household accounts only (they are all `kdf 2` with a key pair). An account outside a household has no escrow and can't be reset this way.

## 2. Crypto (client, WebCrypto; all HKDF-SHA-256 with an **empty salt**; all b64url without padding)
New constants in `js/syncCrypto.js` (next to `HH`):
```
RS = { esc: 'daily-tracker/v1/reset-escrow', token: 'daily-tracker/v1/reset-token', seal: 'daily-tracker/v1/reset-seal' }
```
| Value | Derivation | Size |
|---|---|---|
| `kEsc(aid, e)` escrow key | HKDF(ikm = `es_e` (64 bytes) of account keyring `aid`, info `"daily-tracker/v1/reset-escrow"`, 256) | 32 bytes raw |
| `wrappedEsc` | b64url(iv12 ‖ AES-256-GCM(kEsc, dataKey (32), aad = UTF-8 `"daily-tracker/v1/reset-escrow|" + aid + "|" + e`)) | 60 bytes (80 chars) |
| `s` link secret | 32 random bytes | 43 chars |
| `token` | HKDF(s, info `"daily-tracker/v1/reset-token"`, 256) | 32 bytes (43 chars) |
| `tokenHash` | b64url(SHA-256(token bytes)) | 43 chars |
| `sealKey` | HKDF(s, info `"daily-tracker/v1/reset-seal"`, 256) → AES-256-GCM key | – |
| `sealed` | b64url(iv12 ‖ AES-GCM(sealKey, kEsc (32), aad = UTF-8 `"daily-tracker/v1/reset-seal|" + id + "|" + aid + "|" + e`)) | 60 bytes (80 chars) |
| `redeemSecret` | 32 random bytes, made by the redeeming device at start | 43 chars |
| `redeemHash` | b64url(SHA-256(redeemSecret bytes)) | 43 chars |

- `es_e` for **epoch 0** of the own keyring = `C.epochSecret0(dataKey)`; for e ≥ 1 it is re-opened from the account's own grant (`heldSecrets` in `js/household.js`, which only returns epochs the device stored after its sender checks) and must **not** be a read-only (`ro`) epoch. An owner's device gets the target's `es_e` the same way (`heldSecrets(keys, [aid], null)`). Raw `es`, `kEsc`, `s`, the dataKey: memory only, zeroed after use (`fill(0)`).
- New helpers: `escrowKey(es)`, `escrowWrap(kEsc, dk, aid, e)`, `escrowUnwrap(kEsc, wrapped, aid, e)` (null on failure), `resetToken(s)`, `resetTokenHash(token)`, `resetSeal(s, id, aid, e, kEsc)`, `resetUnseal(s, id, aid, e, sealed)` (null on failure), `resetFragment(id, s)` → `"reset=" + id + "." + s`, `parseResetFragment(text)`, and `RESET_RE = /#reset=([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/` (finds a link inside pasted text, like `HH.INVITE_RE`).
- Why each piece: `token` ≠ `sealKey` (independent HKDF infos), so the server, which sees `token` at peek/start/finish, learns nothing that opens `sealed`. `sealed` holds `kEsc`, not the dataKey or `es`: whoever has the link learns the dataKey (that is the purpose) but never the epoch secret, so a link can't be used to read anyone else's data or derive other keys of the keyring. The aads bind every blob to (link id, account, epoch): a server can't move a sealed key or an escrow between links, accounts or epochs.
- **Key check before anything is sent:** the redeeming device unseals `kEsc`, unwraps the dataKey, then `C.unwrapAccountPriv(dk, aid, wrappedPriv, pub)` (from the start answer) must succeed (x/y equal `pub`). Only then is `finish` sent (with `keyAuth(dk)`, which the server checks against `accounts.key_hash`). After finish, the first pull must decrypt with the key (as after device approval); a failure there is reported, the password change already happened with a key the server verified.

## 3. Escrow upkeep (the person's own device)
- **When:** in the household cycle (`js/household.js`, after the own-space cycle, under the same `withLock`) on any device of a household account that has the dataKey on hand (`keyOnHand()`: just signed in / unlocked, or this device's `approve` wrap), whenever `GET /api/household › escrow` is `null` or its `epoch` ≠ the own keyring's current epoch, and the own keyring is not `rotate_due` (rotate first; `beforeOwnPush` already does that with the data key). Also right after create household, accept (once confirmed) and an own-keyring rotation. Never needs a prompt: no data key on hand → skip silently (the owner's page says "not ready", §7).
- **Call:** `PUT /api/household/escrow { epoch, wrapped, keyAuth }`. 409 `EPOCH` → refetch the household view and retry once next cycle.
- After leaving / removal nothing is uploaded (the server refuses with 403 `NOT_IN_HOUSEHOLD` and deletes the row).

## 4. Server API (1.12.0)
All answers carry `now`; errors `{ error, code? }`. Formats strict (400): ids 22 chars; `token`, `tokenHash`, `redeemSecret`, `redeemHash`, `keyAuth`, `newAuthKey`, `pwSalt` 32 bytes (43 chars); `wrapped`, `sealed`, `newWrappedPw` exactly 60 bytes (80 chars); `enc` as nudge's; `epoch` integer ≥ 0; `deviceName` as today. `GET /api/health` adds `resetApi: 1` (the app hides every reset UI without it).

### 4.1 Signed in (session auth; household routes in `server/src/household.js` or a new `server/src/reset.js` called from `householdRoute` / `accountRoute`)
| Method path | Body → response |
|---|---|
| `PUT /api/household/escrow` | `{ epoch, wrapped, keyAuth }` → `{ ok, epoch }`. Caller must be in a household (403 `NOT_IN_HOUSEHOLD`), `kdf 2` (409 `SECURITY_UPDATE_FIRST`); `requireKeyAuth` (403, failure limits); `epoch` = `accounts.epoch` and `rotate_due IS NULL`, checked **in the upsert** (`INSERT … SELECT … WHERE EXISTS (accounts.epoch = ?e AND rotate_due IS NULL) AND EXISTS (member)` + `ON CONFLICT(account_id) DO UPDATE`; 0 changes → 409 `EPOCH { epoch }` or `ROTATE_PENDING`). 30/h per account. |
| `GET /api/household` | adds `escrow: { epoch } \| null` (the caller's own, only while valid); **owners only:** `members[].resetReady: bool` (a valid escrow exists for that member, not the caller) and `resetLinks: [{ id, target, maker, createdAt, expiresAt, state, openedAt, usedAt, endedAt, endedBy, endReason }]` (the household's links of the last 30 days). Members get neither. |
| `POST /api/household/reset-links` (owner) | `{ id, target, epoch, tokenHash, sealed, enc, keyAuth }` → `201 { id, expiresAt, delivered, revoked: [id…] }`. Checks in order: formats (400); `requireKeyAuth` of the **maker** (403; SYNC.md #14); caller is an owner (403 `NOT_OWNER`); `target ≠ caller` (400 `SELF`); target in the caller's household (403 `NOT_IN_HOUSEHOLD`); target's `epoch` = body `epoch`, not `rotate_due` (409 `EPOCH { epoch }`); valid escrow of that epoch (409 `RESET_NOT_READY`); caller HOLDS (target, epoch) (`HOLDS` SQL: a grant row; 403 `NOT_ENTITLED`); limits (429 `RESET_LIMIT`). One guarded batch: `abortIf` maker not owner / target not member of the same household / escrow not current (→ 409 `CHANGED`); `UPDATE reset_links SET state='revoked', ended_at, ended_by = maker, end_reason='replaced', sealed='' WHERE target = ? AND state IN ('open','opened')`; `INSERT` (409 `ID_TAKEN` on a clash, try another id). Then (outside the batch) push to the target's devices (`devicesOf` from `server/src/watch.js`, exported): payload `{ hh: { kr: target, e: epoch, id, enc }, url: './#settings/account', tag: 'reset:' + target }`; `delivered` = accepted pushes (0 is fine). |
| `DELETE /api/household/reset-links/<id>` | → `{ ok }`. Allowed for the maker, any current owner of the link's household, or the target (session only: it only takes access away, like revoke/decline). Others and unknown ids → 404. Only `open`/`opened` → `revoked` (`ended_by` = caller, `end_reason` = `'revoked'`, `sealed = ''`); else 409 `RESET_STATE`. |
| `GET /api/account` | adds `resetLinks: [{ id, maker: { accountId, username, displayName }, createdAt, expiresAt, state, openedAt, usedAt, endedAt, endReason }]`: links **for** the caller, last 30 days (the notices, §6). |

### 4.2 Not signed in (the person redeeming; `server/src/account.js` routes)
One answer for unknown id or wrong token: **403 `RESET_INVALID`** "This reset link isn't valid". Once the token matched, precise codes may be returned (only the link's holder learns them): 409 `RESET_EXPIRED`, `RESET_USED`, `RESET_REVOKED` (incl. replaced), `RESET_VOID` (maker no longer an owner / person no longer in that household / account changed), `RESET_STALE` (the escrow epoch moved: keys rotated since), `RESET_OPENED` (opened on another device). Rate limits: 30/h per IP for each of peek, start, finish (`rpk:`, `rst:`, `rfn:`); a wrong token counts in the IP failure limit (`lfi:`), as wrong recovery keys do.

| Method path | Body → response |
|---|---|
| `POST /api/account/reset/peek` | `{ id, token }` → `{ accountId, username, displayName, maker: { username, displayName }, expiresAt }`. Changes nothing (opening the link, copying it into the app, reloading never burns it). Applies all checks of start except the redeem binding. |
| `POST /api/account/reset/start` | `{ id, token, redeemHash }` → `{ accountId, username, epoch, sealed, wrappedEsc, pub, wrappedPriv, expiresAt }`. One guarded `UPDATE reset_links SET state='opened', opened_at = now, redeem_hash = ?h WHERE id = ? AND token_hash = ? AND expires_at > now AND (state = 'open' OR (state = 'opened' AND redeem_hash = ?h AND opened_at > now − 15 min)) AND <maker owner of target's household> AND <escrow epoch = link epoch = accounts.epoch, rotate_due NULL>`; 0 changes → diagnose → the codes above. The same `redeemHash` again within 15 min returns the same answer (a reload mid-flow). |
| `POST /api/account/reset/finish` | `{ id, token, redeemSecret, newAuthKey, newWrappedPw, pwSalt, keyAuth, deviceName }` → `{ accountId, username, displayName, token, sessionId, invited, googleRemoved, kdf: 2, pwSalt }`. Checks: link `opened`, `redeem_hash = SHA-256(redeemSecret)`, `opened_at > now − 15 min` (else 409 `RESET_EXPIRED`), not expired; `keyAuth` against the target's `key_hash` (403 `RESET_KEY` "This link doesn't match the account", counted in the IP failure limit; link stays opened); target `kdf = 2`. One batch (same shape as recover/finish kdf 2): (1) `UPDATE reset_links SET state='used', used_at = now, sealed = '' WHERE id = ? AND state='opened' AND redeem_hash = ? AND expires_at > now AND opened_at > now − 15 min AND <maker still owner, target still member of the same household>`; (2) `abortUnless` (→ 409 `RESET_USED` / `RESET_VOID` after diagnosis, nothing changed); (3) `UPDATE accounts SET auth_salt, auth_hash, wrapped_pw, pw_kdf_salt, updated_at, google_sub = NULL, wrapped_gp = NULL, pw_due_at = NULL WHERE id = ? AND kdf = 2`; (4) `abortUnless`; (5) `DELETE FROM sessions WHERE account_id = ?` (applied-guard as recover/finish); (6) the new session `via 'reset'`; (7) any other open link for the target → `revoked`, `end_reason 'used-other'`. `googleRemoved` = Google was linked. |

- `sessions.via` gains `'reset'`; it counts like `'recovery'` for the fresh-session proof (`strongConfirm` and the confirm-type list in `account.js`): the person just set the password.
- **Membership changes void links and drop escrows in the same batch** (UI accuracy; the SQL guards above are the real protection): `UPDATE reset_links SET state='void', ended_at, end_reason, sealed='' WHERE state IN ('open','opened') AND (maker = ?a OR target = ?a)` and `DELETE FROM reset_escrow WHERE account_id = ?a` for the account that is removed / leaves / is demoted (void only its made links: `maker = ?a`) / deleted; household delete: void all of the household, delete every member's escrow. **Every account-keyring rotation or `rotate_due` mark deletes that account's escrow**: add `DELETE FROM reset_escrow WHERE account_id = ?1` to `rotationStatements` (kind `acct`) and to `dueStatements` (accounts list). Account delete (`accountDeleteStatements` tail): delete its escrow and its links (as maker and target).
- **Purge** (daily, `purgeHousehold`): escrow rows whose account isn't a member, or whose epoch ≠ `accounts.epoch`, or `rotate_due` set; links: `open` past `expires_at` → `sealed=''` (state stays `open`, shown as expired), `opened` older than 15 min → `sealed=''`; rows 90 days after `created_at` deleted.
- **Limits:** create 5/day per maker (`d:rlm:`), 3/day per target (`d:rlt:`), counted on success; plus the household-management 120/h. Escrow PUT 30/h per account.
- Never log `token`, `tokenHash`, `sealed`, `wrappedEsc`, `redeemSecret`, `enc`, `keyAuth` (existing rule).

## 5. Migration 0010 (`server/migrations/0010_reset_links.sql`; same in `schema.sql`; new tables only, re-runnable; never edit 0001–0009)
```sql
-- Server 1.12.0 (owner-made password reset link, backlog #164). Run BEFORE deploying the 1.12.0 Worker.
CREATE TABLE IF NOT EXISTS reset_escrow (
  account_id TEXT PRIMARY KEY,
  epoch      INTEGER NOT NULL,      -- the account keyring epoch the escrow key is derived from
  wrapped    TEXT NOT NULL,         -- wrappedEsc (60 bytes b64url); only handed out by /api/account/reset/start
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS reset_links (
  id           TEXT PRIMARY KEY,    -- 22 chars, made by the maker's device (bound into the seal's aad)
  household_id TEXT NOT NULL,
  target       TEXT NOT NULL,
  maker        TEXT NOT NULL,
  epoch        INTEGER NOT NULL,    -- the target keyring epoch the link's escrow key belongs to
  token_hash   TEXT NOT NULL,
  sealed       TEXT NOT NULL,       -- '' once the link can't be used any more
  state        TEXT NOT NULL,       -- open, opened, used, revoked, void ('expired' / 'lapsed' are computed for display)
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,    -- created_at + 24 h
  opened_at    INTEGER,
  redeem_hash  TEXT,
  used_at      INTEGER,
  ended_at     INTEGER,
  ended_by     TEXT,
  end_reason   TEXT                 -- replaced, revoked, used-other, removed, left, demoted, household-deleted, account-deleted
);
CREATE INDEX IF NOT EXISTS reset_links_target ON reset_links (target, state);
CREATE INDEX IF NOT EXISTS reset_links_hh ON reset_links (household_id, created_at);
```
Deploy order (CLAUDE.md): D1 backup → 0010 → Worker 1.12.0 → app → `SELECT * FROM meta`. Displayed states: `open` + past expiry = **expired**; `opened` + 15 min passed without use = **opened, not used**.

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
