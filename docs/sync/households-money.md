# Money for helping (rules built, not wired in yet)

Code: `js/moneyRules.js` (pure rules, `tests/unit/moneyRules.test.mjs`). To build on top of the hand-off approvals: the shared records, values and counteroffers, the money screens in the full app and the Guide.

## Decisions

- Mick: owners set a task's value; helpers are paid for what the assigned person missed, split when more than one helped; a request with no value can be answered with a price, which the asker accepts or counters.
- Picked on cards: "Agreed hand-offs always pay" (even when the target is met) and "Pay it or work it off" (debts clear with cash or by doing the other person's task).
- Mick, on unasked help with a times-a-week task: it's "kept on that person‘s own profile and the other household member who is required to do the task can’t see it until the week ends"; if they hit the target "they never knew", if they miss it "it gets revealed how much was done by other members of the household and how much money they owe". Only a hand-off uses up the target.
- So that help can't be written to the done space (the assigned person's phone reads it) and sends no notice or thank-you during the week; the helper's phone shares it after a missed week.
- Suggested, open to change: weekly targets settle when the week ends; no value on tasks for several people at once; an agreed price is locked; a permanent hand-off owes nothing.

## The rules

- `settle`: what the assigned person owes for one week of a times-a-week task, or one day of any other (times 1). An agreed completion pays its price even when the target is met, and counts toward the target. Unasked helpers share the value for each time still missed, split by how many each did.
- `helpHidden`: unasked help on a times-a-week task is hidden from the person it was for until the week is over and missed. An owner's phone holds the helper's own records, so every screen, notice, history and count there has to ask this too.
- `balances`: one net amount per pair. Debts both ways cancel, which is how helping back works a debt off.
