# Money for helping (on hold; rules built, not wired in)

Code: `js/moneyRules.js` (pure rules, `tests/unit/moneyRules.test.mjs`). To build on top of the hand-off approvals: the shared records, values and counteroffers, the money screens in the full app and the Guide.

## Decisions

- Mick: owners set a task's value; helpers are paid for what the assigned person missed, split when more than one helped; a request with no value can be answered with a price, which the asker accepts or counters.
- Picked on cards: "Agreed hand-offs always pay" (even when the target is met) and "Pay it or work it off" (debts clear with cash or by doing the other person's task).
- Mick, on unasked help with a times-a-week task: it's "kept on that person‘s own profile and the other household member who is required to do the task can’t see it until the week ends"; if they hit the target "they never knew", if they miss it "it gets revealed how much was done by other members of the household and how much money they owe". Only a hand-off uses up the target.
- Mick, on where that applies: "only … for tasks that are assigned to one particular person for that day or week", so a task that is one person's alone, or a take-turns task for the person whose turn it is, never one anyone can do. The people who can see it during the week are "the others who are allowed to sign it off".
- So that help goes in the done space under a key of its own, never as a normal check-off, and sends the assigned person no notice or thank-you during the week. Every household phone can decrypt it, as with requests (`households-asks.md` › Privacy); the app hides it from the assigned person.
- Suggested, open to change: weekly targets settle when the week ends; no value on tasks for several people at once; an agreed price is locked; a permanent hand-off owes nothing.

## The rules

- `settle`: what the assigned person owes for one week of a times-a-week task, or one day of any other (times 1). An agreed completion pays its price even when the target is met, and counts toward the target. Unasked helpers share the value for each time still missed, split by how many each did.
- `helpHidden`: who can't see unasked help on a times-a-week task: the person it was for, until the week is over and missed, and anyone who may not check the task off. Every screen, notice, history and count that reads it has to ask this.
- `balances`: one net amount per pair. Debts both ways cancel, which is how helping back works a debt off.
