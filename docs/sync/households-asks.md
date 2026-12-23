# Task requests (2.6.0; schema 25; server: thanks route takes kind `ask`; did rows 2.6.2, schema 26; covers 2.7.3, schema 27)

Household people ask each other to do a task, or pass one of their own tasks on. An owner approves a member's request (3.25.0: the app no longer offers the person asked Accept; an accept written by an older app still counts, so old requests keep their outcome). An owner's own request needs no answer. Habits are never passed. A repeating task can also be covered: handed off for some days only (2.7.3). Still to come: Up for grabs, I'm away, day swaps.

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

## Covers (2.7.3)

A request with `src` on a repeating task may carry `end` (`start`..`end`, under 92 days; `normHead` drops it otherwise). `exp` is then the earlier of 3 days on and `end`. The receiver's copy gets `endsOn` = `end` (never later than the giver's own `endsOn`; `occursOn` stops after it, the push rule gets `until`). The giver's phone, once the receiver's marker is there, adds the days the task happens in the span to its `exceptions` (`askRules.coverDays`) instead of archiving it, then writes its own marker `ask/<writer>/<id>/m/<giver>` (`gave`) so its other phones don't add them again. An owner's later no takes those days out of `exceptions` again and deletes the giver's marker. The giver's Today shows each covered day as a dimmed "<name>'s covering" line (`coveredOn`); after `end` both people get a "cover ended" line on the Requests card until OK. A cover's request is kept until 14 days after `end`, even past 30 days. Older apps (schema 26) would read a cover as a full hand-off, so its rows carry schema 27, which those apps skip until they update. A household check-off's done notice is sent at once (the row is already on the server); a person's own check-off still waits for the sync cycle that carries it.

## Up for grabs (2.7.5)

A request with `grab: true` names no `to` (`normHead` rejects one that does). Anyone in the household but `from` may accept; nobody approves it, and an owner's grab is not approved by itself. The first accept wins, except that an owner's decline ("Remove") beats any accept. Once taken, `buildAsks` sets `to` to the taker and the follow-up runs as for any request. Older apps (2.7.4 and before) can't read the head and skip it.

## Turn swaps (2.7.5)

A take-turns item's `rot.swaps` maps a day to the person whose turn it is that day instead (`normRot` keeps the latest 60, valid ids only). `turnOf`: the day's completion record's `turn`, then a swap for a person still in the item, then the rotation. Swaps don't move the count, so the rotation carries on as before. Owners set them from Hand off… (`openFamilyHandOff`): Just this turn, Trade turns (the other person's next turn goes back), For a while (each of the giver's turns in the span). An order change keeps future swaps for people still in it. Older apps ignore swaps and show the plain rotation.

## Handed off (2.7.7) and I'm away (2.8.1)

A received task keeps `handedOff: true` beside `forWho`; its `did/` rows carry `ho: true`. A take-turns day done by the person a turn was given or traded to records `cov` (whose turn it was, js/turns.js `coverOf`). Stats count both for the giver, tagged Handed off.

`away/<aid>` in the done space: `{ start, end, at, fam }`, written only by `aid`, up to 3 months; `fam` lists household task ids they ask an owner to cover. js/away.js applies each pick on the person's own phone: skip (personal: `exceptions`; take turns: swaps to the next person; a task theirs alone: the item's `exceptions`, kept through later edits), move (a one-time task to the day after), up for grabs, give to someone (a cover request), or ask an owner (an up-for-grabs request with `own: true`: only owners see it and may take it; an owner's Find someone sends a new request from the member and closes it with a decline). Owners see an Away card on Today while any asked day is still the member's. Turn swaps only go to people who take turns (a swap to anyone else was ignored by turnOf). Since 3.57.0 members don't get up for grabs here: nobody approves a grab, and Mick wants every task a member hands off approved.

## Owners set someone away, members ask to hand off household tasks (3.25.0)

`away/<owner>/<aid>` in the done space: an owner's away row for someone else, same value as `away/<aid>` with `fam` ignored, written only by that owner. `buildAway` keeps each person's latest row by `at` (`by` = the owner who set it, else null), so coming back writes an ended row (yesterday to yesterday) rather than deleting, which would bring back an older row. An owner's sheet lists that person's tasks: their own tasks come from the owner's copy of their profile and are skipped or moved with `editProfileData` (or the open day), hand-offs go out as owner requests from that person, household turns swap as for the owner's own. The person gets a notice. Older apps ignore the new key.

`hask/<writer>/<id>`: a member asks to hand their part of a household task on: `{ item, to, how: one | while | all, start, end (while), exp, at, title }`; `hask/<writer>/<id>/a/<aid>`: `{ a: approve | decline | cancel, at, h }`. Approve and decline are owners', cancel the writer's; the first approve to this version decides, else the earliest answer (one owner is enough; an approve has already made its change). Owners' own rows and requests to oneself are ignored. The approving owner's phone makes the change first (js/famHandOff.js `applyHandOff`: swaps for a turn or a while, the person replaced in `who` from now on), then writes the answer. `exp`: the turn's day, the end of a while, or 3 days on. The writer deletes a finished request after 30 days; answers left without one go 30 days after they were made. Every owner gets a notice when one is sent. Older apps skip these keys.

Owners have Hand off on every household task's menu and details sheet; when it isn't plain whose part, they pick the person first. A repeating task that is one person's alone (not times a week) can also go for Just one day or For a while (3.29.0): the receiver gets a copy for those days (a one-time task, or the task with `endsOn`), saved first, then the days go into the original's `exceptions`; a member's `hask` with one or while does the same on approval.

## Who handed it off (3.53.0)

`hoff/<writer>/<item>/<id>` in the done space: `{ from, to, start, end?, at, ask?: { by, at }, turn?, took?, grab? }`, written by whoever made the hand-off happen: the owner who did it or approved it (`ask`: the member who asked), or the person who took it from up for grabs. `<item>` is the task the new person has (a request's id, the household item, or its copy for some days), `<id>` the request's id when there was one. `buildHoffs` takes only owners' rows and a taker's own, uses the request's own outcome while it is still there (so hand-offs from the month before 3.53.0 show too), and gives `model.hoffs`. `shownHoffs` picks what a day's card shows. The writer deletes its rows after 400 days. Older apps skip these keys; `DONE_GEN` (js/household/ahead.js) makes a phone read the done space in full once after it updates, so it gets the rows it passed over.

## What people see

- Members' new-task form has "Who does it" (Me or another person); owners keep Assign to. Picking someone sends a request instead of saving the task.
- Task menu › Hand off…: one's own task, or for an owner any person's task from their open day. A repeating task asks For how long: From now on, Just one day, or For a while (from, until). Household (Assign to) tasks: owners have Hand off… in the row's menu (`openFamilyHandOff`), which swaps that person for another in the item at once (`F.saveItem`; a one-person item's past check-offs move with it). Members ask an owner instead (hask, below). Done one-offs, early/late copies and a task already being handed off can't be.
- Up for grabs: a row in Hand off… (two or more others) and an option in Who does it. Everyone else sees "<name> put this up for grabs" with I'll take it (owners also Remove); the giver sees "Up for grabs, waiting for someone" with Cancel, then "<name> took it" or "Nobody took it".
- Today's Requests card: to the receiver (Accept, Decline), owners (Approve, Decline), the asker (Waiting, Cancel); answered requests show their outcome for 14 days until dismissed with OK (kept per device). Cancelled ones don't show.
- Notices go through the thanks route with kind `ask`, sealed under the household keyring; the server names the sender. An unreadable one reads "<name> sent you a task request".

## Privacy

A did row shares only that the task was done, when, and its title, which the request already shared. Requests sit in the done space, so every household device can decrypt them, like family items in the items space. The app only shows a request to its receiver, giver, asker and owners.
