# Task history

What Stats › Tasks and the Guide's Progress count (`js/taskLog.js` for the rules, `js/taskHistory.js` for whose data and the words). Both screens read the same rows, so their numbers always agree.

## One row per time a task was assigned
- **done**: finished on its day. **late**: finished on a later day. **open**: past its day and still to do. **missed**: too late to do.
- A repeating task is missed once its next day has come. Until then it is open. A one-time task stays open until someone does it.
- A day that isn't over has no row until the task is done.
- The row goes by the day the task was assigned, not the day it was finished.
- "To" is whose turn it was, "by" is who did it. A task anyone may do that nobody did is missed by nobody in particular.
- A person's page has the rows assigned to them and the ones they did.
- A task whose repeat was changed or that was handed on stays one task (`key`). One-time tasks share one line under By task.
- A deleted household task keeps its check-offs under By day, with the name the phone stored before it went (`js/household/names.js`, this device only). By task leaves it out.

## Times-a-week tasks
- A week's state is hit, short, now (under way) or part (counts neither way).
- One box per week: how many times it was done, out of how many.
- A week that came up short is one miss, on its last day.
- A week that the task started or stopped partway through counts neither way, unless it stopped after the number was hit.
- Weeks belong to the period in which they end.

## Who sees what
- Owners see everyone's own tasks and habits, as last synced to their phone. They only look at habits; nobody checks off another person's.
- Members see their own tasks and the household ones the app shows them anyway.

## Habits
A person's habit numbers include the household habits they are on (`js/houseHabits.js`). Days someone sits out don't count.
