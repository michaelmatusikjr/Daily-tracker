# Asking the server everything at once

Part of the sync contract; index: [SYNC.md](../../SYNC.md). User, 2026-12-22: keep the opening wait (everyone's updates load before any tap), make it shorter.

## What is asked together
- `runCycle` (js/sync/cycle.js) stamps local edits first, then calls `askAhead()` right before the own account's pull. js/household/ahead.js asks at once for the server check (`/api/health`, once per app start), the household, the items and done spaces, and, for an owner, each other person's data. The spaces come from the last known household (`hhView`); without one only the household is asked for.
- The own account's rows are pulled once. The `own` household space reads its `fam/` records from that same answer when it starts at or before the space's own cursor, else it pulls for itself.
- A `syncNow()` asked for before a cycle has started is covered by that cycle. One asked for while a cycle runs still gets a cycle afterwards. (Coming back to the app asks twice in the same moment.)

## What stays in order
- **Only the asking is early.** Answers are merged one at a time: own account (merge, then upload), household, items, done, own `fam/`, each person, each followed by its own upload. A failure stays inside its space, as before.
- An answer is used only when it fits: the same cursor, a space the current household still has, asked for less than 30 s ago. Otherwise it is asked for again.
- An early request that failed is asked once more when its turn comes. A refusal (403) therefore counts only from a new request, because it drops that person's copy on this device.
- An early answer's clock sample (`now`, see records.md › Clock) counts when the answer is taken, so the order of arrival never shifts edit times.
- The sign-out check (`alive`) runs after each answer is taken and before anything of it is stored.
- The opening check (js/freshGate.js) still ends only when the whole cycle has, or after 8 s.
- Server limits are per account and space per hour, so asking together uses no more of them; a household has at most 12 accounts.

## Testing
`tests/t146.js` (Miniflare 8860): asked before the first answer, own data once, every order of answers, one failing or slow, offline, two devices on one item, people removed or signed out meanwhile. `MEASURE=1` also prints the waits with 50, 150 and 300 ms added to each answer.
