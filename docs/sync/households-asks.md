# Task requests (2.6.0; schema 25; server: thanks route takes kind `ask`; did rows 2.6.2, schema 26)

Household people ask each other to do a task, or pass one of their own tasks on. The person asked accepts, or an owner approves. An owner's own request needs no answer. Habits are never passed. Release 2 adds temporary hand-offs and Up for grabs.

Code: `js/askRules.js` (pure rules, `tests/unit/askRules.test.mjs`), `js/household/asks.js` (checking rows, building the model), `js/asks.js` (sending, answering, the follow-up, the Requests card, Hand off, "Who does it"). Browser test `tests/t118.js` (Miniflare 8853).

## Records (done space, household key)

Members may write the done space but not the items space or other people's accounts, so a request lives in the done space and each person's own phone does its part.

Every key names its writer, so a row anyone else plants under it is never applied and the writer's own value is written again (`family.js donePassed`, `askRules.askPlanted`).

- `ask/<writer>/<id>` written by the asker: `{ to, from, src?, start, exp, at, task }`. `from` is whose task it is (the asker, or for an owner passing someone's task, that person). `src` is the giver's task id when an existing task is handed off; a new task from the form has none. `task` is checked with the import normalizer; it carries title, notes, date, time, duration, reminder, repeat, skipped days, fixed day. Never photos or a category: those belong to the giver's profile.
- `ask/<writer>/<id>/a/<aid>` written by `aid`: `{ a: accept | decline | approve | cancel, day, at, h }`. `h` is the edit time of the request it answers; if the asker rewrites the request, older answers stop counting.
- `ask/<writer>/<id>/m/<aid>` written by the receiver once their phone has added the task: `{ at }`. Only the receiver's marker counts.

Writer rules, applied on receipt (`askRules.headAllowed`, `answerAllowed`): a request is written by `from` or an owner, and `to`, `from` and the writer are all in the household. Accept: only `to`. Approve: owners. Decline: `to` or an owner. Cancel: the asker or `from`. A row breaking a rule is ignored, as everywhere in the done space. Two requests with the same id (only possible by planting) are both ignored, since the id becomes the receiver's task id.

## The outcome

`askRules.resolve`: a request written by an owner is approved at once. Otherwise, of the allowed answers to this version made on or before `exp`, an owner's beats any member's (Mick's rule): the latest owner answer by edit time `t` wins; with no owner answer the earliest member answer wins; ties go by account id, so every device agrees. If an owner's no lands after a member's yes was acted on, the receiver's copy is archived if still untouched (no edits or check-offs) and the giver's handed-off task is unarchived. No winner: open, or expired once today is past `exp`. `exp` is a one-off task's own day (today if past), or 3 days on for a repeating task.

Known edges, accepted for a household: `t` and `day` are the answering device's own clock, so answers made offline can arrive later and change the winner; the app syncs before every answer and only offers answers while a request is open. If the receiver's phone had already added the task, it stays (they can delete it); the giver's copy only retires after the receiver's marker, so nothing is lost either way.

## The follow-up (each phone, for its own person)

`processAsks` runs on every household model change, only on the signed-in person's own day, fully pulled and unlocked (never in another person's open profile):

- Receiver, on yes and no `m` marker yet: adds the task with id = the request id (so two of their phones can't add it twice), starting on `startOf` (the request's start, or the answer's day if later; a repeating task gets `clearedBefore` there so older days aren't theirs). The copy keeps `forWho` = `from`, the member it was done for, so Stats can count help given; it lives in the receiver's own data like any task, not in the household space. Then writes `m`. With `m` present the task is never made again, so deleting it sticks.
- Giver (`from`), on yes with `src` and once the receiver's marker is there: archives that task with `archivedOn` = the one-off's day, or the start day for a repeating one, and `passedTo`. Its past check-offs stay; it shows under Archived tasks as handed off.
- Requests more than 30 days old (by their edit time) get no follow-up. Their writer deletes a finished one; answers and markers left without their request are deleted by their own writers 30 days after they were made. Nobody deletes an answer or marker while its request is there, so a finished request never reopens.
- Only on a profile that syncs to the account; a device-only profile never receives tasks.

## Done for someone else (2.6.2)

`did/<writer>/<task>/<day>` in the done space: `{ for, at, title }`, written only by `writer` (the key rule as above). Each phone mirrors its own check-offs of tasks that carry `forWho` (request copies): one row per done day (a one-off: its done day; a repeating task: each day in `doneDates`; an early or late copy: the series id and its day), `at` from `completedAt` / `doneAt`. Un-checking deletes the row; rows older than 400 days are deleted. `model.did` is `[{ by, task, day, for, at, title }]`, the writer's own rows only, both people in the household, never `for` themselves. When a new row is shared (checked off in the last hour), the writer's phone also sends `for` one `dofor` notice through the thanks route. Household stats count these, plus the household items' own `done/` rows (`{ n, at, by }`), for "did a task for someone else".

## What people see

- Members' new-task form has "Who does it" (Me or another person); owners keep Assign to. Picking someone sends a request instead of saving the task.
- Task menu › Hand off…: one's own task, or for an owner any person's task from their open day. Done one-offs, early/late copies and a task already being handed off can't be.
- Today's Requests card: to the receiver (Accept, Decline), owners (Approve, Decline), the asker (Waiting, Cancel); answered requests show their outcome for 14 days until dismissed with OK (kept per device). Cancelled ones don't show.
- Notices go through the thanks route with kind `ask`, sealed under the household keyring; the server names the sender. An unreadable one reads "<name> sent you a task request".

## Privacy

A did row shares only that the task was done, when, and its title, which the request already shared. Requests sit in the done space, so every household device can decrypt them, like family items in the items space. The app only shows a request to its receiver, giver, asker and owners.
