# One Today list (Mine / Household tabs removed)

Mick, Dec 13: "I don't like the two tabs there. I just want them all on the same tab." He picked the mixed timeline.

1. **One list:** Today has no Mine / Household switch. Other people's household items (`F.dayEntries(k).group`) mix into your own Schedule (by time) and Anytime, after your own items. Checked-off household items (yours and other people's, `e.done`) move to Done at the bottom like your own; un-checking brings them back. Owners see every household item; members see household items (`isHousehold`) and the ones they can help with (`canDo`).
2. **Rows:** your own family items keep `familyRow` (js/views/familyRows.js). Other people's use `householdRow(rowOf(e, k))` (js/householdTab.js): the person's photo and name, status chip, "you can help" when `canDo`, the Household swipe and menu actions (Nudge, Watch, Check off for…). Class `.hh-other` makes the title a little lighter so yours stand out.
3. **Anyone can do** is gone as a section: those items are in the same list with "you can help".
4. **Someone else's day** (an owner looking in): a member's shows only the items that person can help with; another owner's shows every household item, as on their phone (3.21.0). The All / Mine / Household chips show there too, counted from that person's side, with a separate saved choice (`dailyTracker:todayViewOther`).
5. **Same time:** your tasks, then your habits and family items, then other people's.
6. The old `dailyTracker:todayTab` key is no longer read. `dayRows(k)` still returns every row (watch and nudge code use it).
