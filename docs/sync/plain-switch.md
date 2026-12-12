# The encryption switch (app 2.9.0, server migration 0012)

The user decided (2026-12-11) to drop end-to-end encryption. This file is the contract for the one-time switch from
encrypted rows to readable rows. It is removable with the switch code in the cleanup release (see the end).

## What changes on the server

- `accounts.plain_at` and `hh_spaces.plain_at` (migration 0012): set once that space's rows were rewritten readable.
  A space with `plain_at` is "switched".
- `records_e2e` (migration 0012): the space's old encrypted rows, moved there in the same transaction that writes the
  readable ones, so a restore never needs a device. Same columns as `records` plus `moved_at`. Not synced, not counted
  in `accounts.records`/`bytes` or `hh_spaces.records`/`bytes`, deleted with the account or household.
- A readable row: `rid = b64u(SHA-256("daily-tracker/plain/p|" + key))` (43 chars; `q|` for an account-private row),
  `blob = b64u(UTF-8 JSON of the record)`, `epoch = 0`. `writer` and `private` keep their meaning.

## The API

- `GET /api/sync/pull?…&plain=1`: the answer carries `plain: true | false` for the space. A switched space without
  `plain=1` answers 409 `UPDATE_APP` (an app from before 2.9.0 can't read readable rows). Old-row counts (`oldRows`) are
  0 for a switched space.
- `POST /api/sync/push` with `plain: true`: only to a switched space (else 409 `NOT_PLAIN`). A push without it to a
  switched space answers 409 `UPDATE_APP`. Both are checked inside the write batch, so a switch in between can't mix rows.
- `POST /api/sync/convert[?space=<id>]` `{ seq, records: [{ rid, t, dev, blob, private?, from }], skip: [rid] }` →
  `{ seq, converted, moved, plain: true }`. One guarded batch: copy every old row to `records_e2e`, delete them, insert
  the readable rows (writer taken from the `from` row), set `seq`/`records`/`bytes`/`plain_at`. Refused unless:
  - the caller may switch the space: its own account (`acct` spaces, another person's account, are refused 403), or a
    household space when the caller is an owner;
  - `seq` is the space's current seq (409 `CHANGED`), and every old rid is named exactly once in `from` ∪ `skip`;
  - each `from` row exists with the same `t`/`dev`/`private`; `private` only on the own account;
  - the space isn't switched yet (409 `PLAIN`).
  Rate limit 20/hour per account; body up to 24 MB.
- `GET /api/sync/e2e-sample` (auth) → `{ records: [{ rid, blob }] }`: up to 20 of the own account's old epoch-0 shared
  rows from `records_e2e`, so a device that kept its keys can still check them after a sign-in (`recordsOpenWith`).
- `GET /api/health` has `plainApi: 1`.

## Who switches what (app)

- Each account's own device switches its own account, at the end of a sync cycle (`js/sync/cycle.js` → `switchOwn`),
  once it holds the private keys. Private rows (`acct/*`) can only be read there, so nobody else can do it.
- An owner's device switches the household's items, done and owners spaces while syncing them
  (`js/household/spaceSync.js`). An owner never switches a member's account.
- The rewrite (`js/sync/plainRows.js`, pure): every row is checked (rid, t, dev) under the keys of its epoch; for each
  key the newest (t, dev) wins; losers and rows that can't be read go to `skip` (they stay only in `records_e2e`). A
  missing epoch key answers `wait`: nothing is sent, the next cycle tries again.
- After a failure a space is tried again after 10 minutes (`mayTry`/`noteTry`). 409 `PLAIN` counts as done.
- Every pull says whether the space is switched, and the app reads and writes the way the server says
  (`plainKeysOf`; household spaces keep `plain` per space). So a restore of D1 to before the switch puts every device
  back on encrypted rows by itself, and a member whose own account isn't switched yet still reads and writes a switched
  household.
- Every person has to open 2.9.0 once for their own account to switch. Until then their old rows stay encrypted.

## Deploying

Server first: run the Deploy server workflow with `migration: 0012_plain_switch.sql` (it saves a D1 restore point
first), then publish the app. An app on a server without the switch sees no `plain` in pulls and changes nothing.

## Cleanup release (about a week after every account and household space shows `plain_at`)

Remove the switch code (`js/sync/plainSwitch.js`, `js/sync/plainRows.js`, `server/src/plainSwitch.js`, the convert
route), the encryption (keyrings, grants, wraps, epochs, `UPDATE_APP` for unswitched spaces), drop `records_e2e` and the
key tables, switch notices and watch tags to readable text, and add owners resetting a member's password.

## Testing

`server/test/plain-switch.test.mjs` (server), `tests/unit/plainSwitch.test.mjs` (rewrite), `tests/t120.js`
(real Worker in Miniflare, port 8855: owner and member phones, held back and switched, a second device, an old app).
