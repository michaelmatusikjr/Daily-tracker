# Accounts and sync: server API

Part of the sync contract; index: [SYNC.md](../../SYNC.md).

## Server API (Worker, JSON, CORS as today)
All `/api/account/*`, `/api/sync/*`, `/api/passkey/*` responses include `now`. Errors: `{ error }` with 400/401/403/404/409/413/429.
Session auth: `Authorization: Bearer <session token>` (32 random bytes b64url; server stores SHA-256 only). Sessions last 400 days, `last_seen` updated at most hourly.

| Method path | Body → response |
|---|---|
| `POST /api/account/create` (header `X-Register-Key`, **or** `X-Invite-Code: <single-use invite code>` from the owner, backlog #35; the code is spent atomically with the account insert) | `{ username, authKey, wrappedPw, wrappedRec, recAuth, deviceName }` → `{ accountId, token }`. 409 if the username is taken. |
| `POST /api/account/login` | `{ username, authKey, deviceName }` → `{ accountId, token, wrappedPw }`. Unknown user and wrong key give the same 401 "Wrong username or password". |
| `POST /api/account/recover` | `{ username, recAuth, newAuthKey, newWrappedPw, deviceName }` – but the client needs `wrappedRec` first, so this is two steps: `POST /api/account/recover/start { username, recAuth }` → `{ wrappedRec }` (401 if wrong); then `POST /api/account/recover/finish { username, recAuth, newAuthKey, newWrappedPw, deviceName }` → `{ accountId, token }`; finishing ends every other session. |
| `POST /api/account/password` (auth) | `{ authKey, newAuthKey, newWrappedPw }` → `{ ok }`; ends every other session (this one stays) |
| `POST /api/account/logout` (auth) | → `{ ok }` (ends this session) |
| `DELETE /api/account` (auth) | `{ authKey }` → `{ ok }`: deletes account, sessions, passkeys, records |
| `GET /api/account` (auth) | → `{ accountId, username, passkeys: [{ id, name, createdAt, prf }], sessions: [{ id, deviceName, lastSeen, current }] }` |
| `DELETE /api/account/session/<id>` (auth) | sign another device out |
| `GET /api/sync/pull?since=<seq>&limit=<n≤1000>` (auth) | → `{ records: [{ rid, seq, t, dev, blob }], seq, more }` ordered by seq |
| `POST /api/sync/convert` | removed in 3.0 (the 2.9.0 switch is done); API 3 rules: `docs/sync/plain.md` |
| `POST /api/sync/push` (auth) | `{ records: [{ rid, t, dev, blob }] }` (≤ 500, blob ≤ 256 KB b64, body ≤ 4 MB) → `{ seq, accepted: n, stale: [rid…] }`. Server upserts each record only if `(t, dev)` is greater than the stored one; every accepted write gets the account's next `seq`. |
| `POST /api/passkey/register/options` (auth) | → `{ challengeId, options }` (PublicKeyCredentialCreationOptions JSON: rp `{ id: <origin hostname>, name: "ToozDaily" }`, user id = account id bytes, `residentKey: required`, `userVerification: required`, alg -7 and -257, `attestation: none`, excludeCredentials) |
| `POST /api/passkey/register` (auth) | `{ challengeId, credential (JSON-serialised, b64url fields), name, wrappedPrf? }` → `{ ok, id }` |
| `POST /api/passkey/login/options` | → `{ challengeId, options }` (empty allowCredentials, `userVerification: required`) |
| `POST /api/passkey/login` | `{ challengeId, credential, deviceName }` → `{ accountId, username, token, wrappedPrf? }` |
| `POST /api/passkey/prf` (auth) | `{ id, wrappedPrf }` – attach a PRF wrap to an existing passkey |
| `DELETE /api/passkey/<id>` (auth) | remove a passkey |

Server-side rules:
- Stored password verifier: `HMAC-SHA-256(key = random 16-byte per-account salt, message = authKey)`, compared in constant time. Same for `recAuth` (its own salt); an unknown username does the same work against a dummy salt. `authKey` and `recAuth` are already 256-bit outputs of the client's PBKDF2 (600 000 iterations) / HKDF, so a fast keyed hash is enough on the server (a server-side PBKDF2 would not fit the Workers free plan's 10 ms CPU limit).
- Rate limits (existing `rate` table): login/recover failures 10/hour per username and 30/hour per IP; create 5/hour per IP; passkey login 30/hour per IP; push 600/hour and pull 1200/hour per account.
- Limits: 200 000 records and 200 MB of blobs per account (413 beyond); `MAX_ACCOUNTS` var (default 10).
- Challenges: single-use, 5-minute expiry, bound to their purpose (and account for registration).
- WebAuthn verification: `clientDataJSON.type`, `challenge`, `origin` ∈ ALLOWED_ORIGINS; `rpIdHash` = SHA-256(origin hostname); UP and UV flags set; signature over `authData || SHA-256(clientDataJSON)` with the stored COSE key (ES256: convert DER → raw r||s; RS256: RSASSA-PKCS1-v1_5 SHA-256); sign count: reject a non-zero count that doesn't increase. Minimal CBOR decoder for the attestation object and COSE key. No attestation verification (`none`).
- Never log tokens, authKeys, blobs.
- New D1 tables go in `schema.sql` (`CREATE TABLE IF NOT EXISTS`, safe to re-run on the live DB) – no change to existing tables. Purge expired challenges in the cron's purge.

### Server details as built (server 1.7.0; these are part of the contract)
- **Formats** (strict, 400 otherwise): `authKey`, `recAuth`, `newAuthKey` = 32 bytes b64url (43 chars, no padding); `wrappedPw`, `wrappedRec`, `newWrappedPw`, `wrappedPrf` = exactly 60 bytes (iv 12 + ciphertext 32 + tag 16; 80 chars); `rid` 32 bytes (43 chars); `dev` 16 bytes (22 chars); `blob` b64url, 38–262 144 chars; `t` integer ms in `[0, now + 1 day]`; `deviceName` / passkey `name` 1–60 chars after trimming, no control characters. The server trims and lower-cases `username` itself.
- **Responses** (every one, errors included, carries `now`):
  - create → `201 { accountId, username, token, sessionId }`; wrong/missing register key 403 "Wrong register key"; cap reached 503 "Account limit reached"; taken 409 "Username is taken".
  - login → `{ accountId, username, token, sessionId, wrappedPw }`; 401 "Wrong username or password".
  - recover/start → `{ wrappedRec }`; recover/finish → `{ accountId, username, token, sessionId }`; 401 "Wrong username or recovery key".
  - passkey/login → `{ accountId, username, token, sessionId, wrappedPw, wrappedPrf }` (`wrappedPrf` null when none). **`wrappedPw` is included** so a passkey sign-in without PRF can unlock with the password without another call (for the recovery key, call recover/start).
  - Too many attempts → 429 "Too many attempts, try again later" (failure limits) or "Too many requests, try again later".
  - A wrong current password on a signed-in call (`/api/account/password`, `DELETE /api/account`) is **403 "Wrong password"**, not 401: 401 ("Not signed in") always means the session is gone, so the client should treat it as signed out.
  - `GET /api/account` → `{ accountId, username, records, bytes, passkeys: [{ id, name, createdAt, lastUsed, prf }], sessions: [{ id, deviceName, createdAt, lastSeen, current }] }`.
  - `DELETE /api/account/session/<id>` → `{ ok, current }`; 404 "Session not found". `POST /api/passkey/prf` and `DELETE /api/passkey/<id>` → `{ ok }`, 404 "Passkey not found".
  - passkey/register → `200 { ok, id }`; 409 if already registered or at 20 passkeys.
- **Seq:** strictly increasing per account but **not contiguous** (a push reserves one number per record it sends). Use the pull's `seq` as the next `since`; the push's `seq` (account seq after the write) is not a pull cursor. Pull pages are also capped at 4 MB of blobs (always at least one record); keep pulling while `more`. `stale` lists rids the server kept because its copy's `(t, dev)` is greater **or equal**. A push is all-or-nothing (one D1 transaction); duplicate rids in one push keep the latest.
- **Limits:** a push that would add records or bytes beyond the account limits is refused whole with 413 "Account storage is full"; pushes that don't grow usage (e.g. smaller tombstones) still go through.
- **Rate limits:** the failure counters (10/h per username, 30/h per IP) are shared by login, recover start/finish, password change and account delete; once over, even the right key gets 429 for the rest of the hour. Successes don't count. Passkey login options and passkey login: 30/h per IP each. Register options + register: 30/h per account. Other signed-in account calls: 600/h per account.
- **WebAuthn:** rpId = hostname of the request `Origin` (which must be in ALLOWED_ORIGINS), and `clientDataJSON.origin` must **equal** the request Origin; `crossOrigin: true` is refused. `options.user.id` is the account id string (it is already the b64url of the 16 id bytes – decode it to bytes). The server doesn't add the PRF extension to the options: the client adds `extensions.prf.eval.first`. A `response.userHandle`, when sent, must equal the account id. Sign count: if the new or stored count is non-zero, the new one must be greater (authenticators that always report 0 are fine). Both login and register answer 400 "Wrong or expired challenge" for a missing, used, expired, wrong-purpose or other-account challenge; other passkey sign-in failures are 401 with a short reason. IP addresses can't be rpIds in browsers: local tests must use `http://localhost:…`, not `127.0.0.1`.

### Quiet devices (server 3.11.0, `server/src/quiet.js`)
- `devices.last_seen` is when the app was last opened on the device: only the open app calls `PUT /api/schedule` and `POST /api/subscription` (every start, and on coming back after 12 hours). Pushes never touch it.
- 56 days without an open: one alert ("Open ToozDaily to keep notifications"), sent on the hour between 10 AM and 8 PM device time, kept by the push service for 3 days. `warned_at` counts only while it is later than `last_seen`. It is set only once delivered (negative = a try that wasn't); a failed send is tried again the next hour.
- 60 days, and at least 3 days after the alert: the daily purge (03:00 UTC) deletes the device with its rules, sent marks and household tie. Without a delivered alert only the 180-day purge applies. An older row with the same endpoint as a newer one gets no alert and goes after 60 days.
- The removed device's next open gets 401 on its schedule and registers again (`js/push.js reRegister`).
- Automatic sign-up (`autoEnablePush`, every open): permission granted, an account or register key, and not switched off in the app (`dailyTracker:notifChoice`, `js/reminders.js`).
