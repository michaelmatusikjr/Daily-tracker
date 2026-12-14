# 3.0: readable data, no encryption keys

Binding from 3.0.0 (app and server). Where an older topic file describes keys, wraps, keyrings, epochs, recovery keys,
device approval, a signed roster or sealed notices, this file wins: those parts are history.

Decided by the user (2026-12-11): drop end-to-end encryption; no data export for it; owners reset members' passwords;
no recovery keys. The switch itself shipped in 2.9.0 (every record rewritten readable); 3.0 removes the key code.

## What 3.0 changes

- Records are stored readable. The record format is unchanged: `rid` and `blob` are still written by `syncCrypto.js`
  under the fixed `C.PLAIN` (`C.PLAIN_PRIV` for `acct/*`) values, so rows written by 2.9.x read the same.
- No encryption keys on the device. Sign-in gives a session and nothing else: there is no lock, no "Unlock your data",
  no recovery key, no "approve from another device", no Google passphrase and no passkey PRF unlock. A passkey or
  Google signs in directly.
- One-time cleanup on the first 3.0 start (`js/sync/dropKeys.js`): the old key store is cleared, old lock fields go,
  and one full pull runs. On a signed-out device it only sets its done mark. Remove it once no device runs a version
  before 3.0.
- Households have no keyrings, grants, rotation or signed roster. The server's member list and roles are the
  authority. An invite link is `#hh=<id 22>.<secret 43>.<m|o>`; older links with a fingerprint part still parse.
  `householdReady()` needs a complete full pull of this account (`privPulled === 'plain'`) and no legacy register key.

## Server API 3

- `GET /api/health` answers `appApi: 3`. The app offers sign-in and households only on such a server.
- Every account path (`/api/account*`, `/api/sync/*`, `/api/invites*`, `/api/household*`, `/api/google*`,
  `/api/passkey*`) needs the header `X-App-Api: 3`; without it: 409 `UPDATE_APP` ("Update the app to continue"). An app
  from before 3.0 then asks to update and changes nothing.
- Push body: `{ records: [{ rid, t, dev, blob, private? }] }`. Rows are stored at epoch 0.
- New accounts and household spaces get `plain_at` set at creation.

## Sign-in and passwords

- Change password: the current password, or none within 15 minutes of a passkey sign-in. Other devices sign in again.
- Forgot password: a passkey still signs in; otherwise a household owner resets it (below). There is no other way back.
- Signing in again to the same account ends the old session on the server; the phone's notification link stays.
- Owner reset: Settings › Household › a member › Reset password. `POST /api/household/members/<accountId>/password`
  with `{ newAuthKey, pwSalt, authKey? }` (the owner's own password when the session isn't fresh). Only an owner, only
  for a person with the member role in the same household (never another owner: a co-owner can't take over the
  account that runs the household). The member's sessions end; their data is untouched. Limited per day.
- Owner links Google (3.1.0; co-owners and Google's account chooser 3.1.1, docs/sync/google.md): Settings › Household › a person › Link Google. `POST /api/household/members/<accountId>/google` `{ google: { challengeId, idToken }, authKey? }` (owner of the same household, any other member or co-owner, not yourself, proof as for reset, shares the 10/day limit); replaces a linked Google account; 409 `GOOGLE_IN_USE` when that Google account is linked elsewhere (or is the owner's own). The member stays signed in. `GET /api/household` gives owners `google` (linked?) per person. Step one of Google-only sign-in: passwords and passkeys go once every account has Google.

## Notices

- Household notices (done, past due, nudge, thanks, assign, ask, reminder) carry their text as base64url JSON in `enc`
  (padded to the server's minimum). The service worker reads it directly; text it can't read still names the sender
  from the server's `from`.
- Watch tags are a SHA-256 of the keyring name and the item reference: the server still never sees item names.

## The server tidy

Migration 0013 (server 3.2.0) drops `records_e2e`, the key tables (`account_keys`, `key_grants`, `links`), the key
columns of accounts, passkeys and households, `plain_at`, and the photo tables (removed in 2.8.0). It runs once every
device runs 3.0, with the user's OK and a D1 restore point first.

## Testing

`tests/unit/syncRecords.test.mjs` (records), `server/test/*` (API 3, owner reset), browser suites t39, t43, t64, t68
(sign-in), t95–t99, t103, t114, t122 (households, notices, old lock). Raw API calls in tests send `X-App-Api: 3`.
