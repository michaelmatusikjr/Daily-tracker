# Client sync state (localStorage)

Part of the sync contract; index: [SYNC.md](../../SYNC.md).

The persisted sync state lives in localStorage under `dailyTracker:sync` (js/sync/state.js) and is shared by every tab, so every change is a read-modify-write (`patchState`).

| Field | Meaning |
|---|---|
| `dev` | This device's id (22 base64url characters). |
| `accountId`, `username`, `token`, `sessionId`, `serverUrl` | Who is signed in, and where. |
| `synced: [pid]` | Profiles that sync with the account. |
| `cursor`, `full`, `fresh: {pid: 1}` | Pull position and the profiles that still need a first full push. |
| `deletes: {pid: t}` | Profile deletes still to push. |
| `waitReadable: {pid: 1}`, `merge: {pid: 1}` | Profiles waiting until their records can be read, or to be merged. |
| `offset` | Server clock offset. |
| `lastOk`, `error`, `paused: {sv}`, `expired`, `locked`, `signingOut` | Status shown in Settings › Account. |
| `pulled` | A full pull completed for this account. |
| `known: {pid: name \| null}` | Profiles the account has a meta record for; null means deleted. |
| `kept: {pid: accountId}` | Copies kept at sign-out, each with its preserved shadow in IndexedDB under `kept:<pid>`; kept across sign-outs. |
| `keptDeletes: {pid: {a: accountId, t}}` | Profile deletes still to push when signing in to that account again. |
| `refusedDeletes: {pid: 1}` | Profile deletes the server refused twice; still pending. |
| `cantSync: {tooLarge, refused, deletes}` | Counts of what can't be uploaded, for Settings › Account. |
| `resumed: {pid: 1}` | Kept copies resumed at sign-in whose first full pull hasn't been applied yet. An account delete of one leaves it as device-only instead of deleting it. |
| `rkp: [t, dev]` | Newest private register key record known to be in the account. `rk` is the same for the shared record, read only with a server before 1.9.0. |
| `legacyRk: [t, dev, epoch]` | A shared `acct/registerKey` written before 1.37, still to be tombstoned. |
| `behind` | The last pull didn't apply everything. |
| `skipped` | A pulled record couldn't be read or validated, so photo clean-up in the account waits. |

Until a page has applied one complete pull it assumes it's behind (`behindMem`), because a reload or another tab must not forget a `behind` that couldn't be written while storage was full.
