# Household items (`hh`; schema 28)

User, 2026-12-13: "Instead of let others check off, make the toggle say household task or household habit. Those allow the task or habit to be viewable by the whole household at least. Then if their name is checked, they can check it off, too. No need to have owners listed there since owners can always check off tasks and habits."

- **Record:** `hh: true` on items-space items of mode `anyone` or `rotate` only. `famNormItem` keeps it only as `true` on those modes (anything else drops the field, never the item). Schema 28 (migration 27 → 28 is the identity), so an older app pauses its household sync instead of re-saving an item without `hh`.
- **Meaning (js/family.js `isHousehold`):** `hh` or an `also` list. Every item that let others check it off before is a household item, so no stored item changes.
- **Visibility:** members see a household item even when it isn't theirs and they can't check it off (`dayEntries` puts it in `group` with `canDo` false); its history counts for them too. Owners see every item, as before.
- **Check-off** is unchanged: the assigned people, the members in `also`, and owners (`canTick`). Reminders still go only to the assigned people or the turn person.
- **Form (js/assignUi.js):** the switch reads "Household task" / "Household habit" (not offered for Everyone separately). Under it, the members who aren't assigned and aren't owners, each with a box: ticked ones go into `also`. An item stored as `also: 'all'` stays `'all'` while all of them stay ticked. `saveItem({ hh })`: undefined keeps the entry's value, so callers that only pass `also` (away, asks) keep it.
- One person + household on lives in the items space (mode `anyone`), as one person + helpers did; switching it on or off moves it, with the same confirm and Undo.
- **Week start (3.23.0):** the items-space `meta` record (name, picture) may carry `weekStart: 1` (Monday; absent = Sunday). Only owners write it, and a change to the name, picture or week start keeps the other fields (`metaWith`). Phones set `dates.js weekStartDay()` from it; the server's day lists read it from an owner's `meta` row.
