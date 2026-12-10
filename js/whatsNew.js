// What's new: the release list (data), the snip builders (small animated illustrations) and the tour.
//
// ============ HOW TO ADD A RELEASE (do this in every release; it is only a data edit) ============
// 1. Add a new object at the TOP of RELEASES below (newest first):
//      { version: '1.21.0', date: '2026-12-05',
//        items: [ { kind: 'feature', title: 'Short title', text: 'One plain sentence, no jargon.', snip: 'holdPad' } ],
//        fixes: [ 'Plain-words bug fix.', 'Another fix.' ] }
//    - kind is 'feature' (brand new), 'change' (works differently now) or 'look' (new look). Label shown automatically.
//    - snip is optional: the id of a builder in SNIPS (see below). No snip = card with an icon only.
//    - tour: true on an item puts it in the tour (significant new features only; ask the user when unsure). Every item and fix is
//      always listed as text in Settings > What's new. Fixes never appear in the tour.
//    - items may be [] and fixes may be [] (a release with no `tour` items shows no tour at all, notes still listed).
//    - Only the NEWEST release is toured automatically; older ones stay as text in Settings > What's new.
//    - To keep an older release's tour pages in the tour that is replayed by hand (Settings > What's new > Replay tour), list its
//      version in TOUR_KEEP below (its `tour: true` items are then shown after the current release's own). Kept pages never
//      pop up on their own: the automatic tour after an update looks at the current release's items only, so a release
//      without `tour` items shows nothing after updating.
// 2. Need a new illustration? Add one function to SNIPS: it returns a DOM element built with h(), using the
//    app's own classes (.habit-row, .emoji-bubble, .habit-check ...) and `--c` for colours (never hard-coded
//    colours, so light/dark and the accent follow). Put its keyframes in css/styles.css under "What's new snips",
//    and make them stop under `@media (prefers-reduced-motion: reduce)` (show the final state instead).
// 3. Bump VERSION in sw.js and APP_VERSION in js/store.js as usual. The tour shows once per device when
//    APP_VERSION is newer than the version stored in localStorage `dailyTracker:whatsNewSeen`.
// =======================================================================================================
import { h, openSheet, reducedMotion, isSheetOpen } from './ui.js';
import { icon } from './icons.js';
import { APP_VERSION, getState } from './store.js';
import { fmtDateShort } from './dates.js';
import { biometric } from './platform.js';
import { REPLY_ART } from './thanksArt.js';

const REPLIES_SNIP = ['Thank you!', 'You’re the best', 'Lifesaver!']; // as js/thanks.js REPLIES (not imported: thanks.js pulls in sync)

/** Older releases whose `tour: true` pages stay in the replayed tour (see the header). */
export const TOUR_KEEP = [];

export const RELEASES = [
  { version: '2.2.1', date: '2026-12-10',
    items: [
      { kind: 'look', tour: true, snip: 'thanksCard', title: 'A clearer thank-you card', text: 'The card now says who did which task, for you, and when. Tap one of three illustrated replies to send it right away, or Add a message to write your own. Not now closes it.' },
    ],
    fixes: [] },
  { version: '2.2.0', date: '2026-12-10',
    items: [
      { kind: 'feature', tour: true, snip: 'thankMenu', title: 'Send a thank you', text: 'Press and hold any household task someone else completed and tap Send a thank you. Pick a quick reply or write your own; they get it as a notification.' },
      { kind: 'change', title: 'Thank-you prompts for your tasks', text: 'The thank-you card now comes up only when a task assigned to you was done by someone else: your own task, your turn on a Take turns task, or an Anyone can complete task you\'re assigned to. Following a task, or being one of the others who can check it off, no longer brings it up. Each completion is asked about only once: close the card and it won\'t come back (press and hold the task to thank them later).' },
      { kind: 'change', title: 'Weather is gone', text: 'The weather line on Today and its settings have been removed, and the app no longer asks for your location.' },
    ],
    fixes: [] },
  { version: '2.1.0', date: '2026-12-10',
    items: [
      { kind: 'change', title: 'Assigning household tasks', text: 'With two or more people, choose Everyone separately (each person does their own) or Anyone can complete (one check does it for all). Anyone can complete shows in each person\'s own list.' },
      { kind: 'feature', title: 'Let others check it off', text: 'Switch on Let others check it off and pick who can help: everyone else in the household, or just the people you choose. It works for one person too, even yourself, and makes it a Family task.' },
      { kind: 'change', title: 'Take turns order', text: 'Take turns is now a switch under Anyone can complete. Drag the people\'s cards next to the numbers to set the order. Helpers you pick can check it off too.' },
      { kind: 'look', title: 'Family colour', text: 'Family tasks have their own colour and say Family on their side bar. A task for just one person, or Everyone separately, looks like an ordinary task.' },
      { kind: 'change', title: 'Up to date before you edit', text: 'When you open the app, it gets the latest changes first (Updating…). Anything you tap meanwhile happens right after, on the latest version, so you don\'t undo someone else\'s change. Edit forms only save what you changed.' },
      { kind: 'change', title: 'Habits live in Stats', text: 'The Habits tab is gone. Stats › Habits lists your habits (add, reorder, archive) and tapping a habit opens its page.' },
      { kind: 'change', title: 'Habit page', text: 'The month calendar is at the top: tap days to mark them done. The separate tap-to-toggle-today button is gone.' },
      { kind: 'look', title: 'Household tab', text: 'Rows on the Household tab look and swipe like the rows on Mine.' },
      { kind: 'change', title: 'Your account in the avatar menu', text: 'Tap your own account at the top of the avatar menu to go back to your day; it shows the check while you\'re on it.' },
    ],
    fixes: [
      'Thank-you notes now say who sent them, and Notification history shows the sender and the message.',
      'Notifications say what was done and by whom, and tapping one opens that item. Household notifications no longer fall back to a vague "open the app to see".',
      'Setting your first reminder turns on reminders with the app closed right away, instead of on the next app open.',
      'When someone completes a household task you follow, you get one notification instead of two.',
      'Viewing someone else\'s day shows just their name in the bar, without the username.',
    ] },
  { version: '2.0.0', date: '2026-12-09',
    items: [
      { kind: 'feature', tour: true, snip: 'thanks', title: 'Say thank you', text: 'When someone does a task for you, or finishes one you follow, a card lets you thank them with a quick reply or your own message. They get it as a notification, and both of you find it in Notification history.' },
      { kind: 'feature', title: 'Take turns', text: 'Assign a household task to two or more people and choose Take turns: each day (or each time it repeats) it goes to the next person. History shows whose turn it was and who did it.' },
      { kind: 'feature', title: 'Reminders on household tasks', text: 'Household tasks can have a reminder. It goes to the people the task is assigned to (on Take turns, only that day\'s person), even if they haven\'t opened the app since, and stops once the task is done.' },
      { kind: 'feature', title: 'Done for you', text: 'When someone else does a task that was assigned to you, you\'re told who did it.' },
      { kind: 'feature', title: 'Household settings tabs', text: 'Settings › Household has People, History and Habits & Tasks. Habits & Tasks lists household habits, and tasks with repeating ones first, then upcoming ones by date.' },
      { kind: 'feature', title: 'Reorder people', text: 'Drag people in Settings › Household › People into the order you like. Your order is used wherever you see household people listed.' },
      { kind: 'feature', title: 'Anyone can do', text: 'Household tasks anyone can check off now show on Mine in an Anyone can do group, so they\'re easy to find.' },
      { kind: 'feature', title: 'See your upcoming reminders', text: 'Tap the reminders count in Settings to see what\'s coming in the next 7 days, including household tasks assigned to you.' },
      { kind: 'change', title: 'Closed-app reminders are automatic', text: 'There\'s no switch any more: once notifications are allowed, reminders arrive even when the app is closed. In Safari on iPhone or iPad, Settings shows how to add the app to your Home Screen to get them.' },
      { kind: 'change', title: 'Someone else\'s day', text: 'Viewing another person\'s day shows a slim bar with their name and Back to mine. Your own account is at the top of the avatar menu: tap it to go back too.' },
      { kind: 'change', title: 'Household tab swipes', text: 'Swipe left to check off (all the way: Nudge). Swipe right to edit (all the way: View details). Watch and Hide are gone from the press-and-hold menu: follow items from their details, and hidden items show again.' },
      { kind: 'change', title: 'Follow household habits', text: 'Household habits can be followed from their details too. Items you watched before are now followed.' },
    ],
    fixes: [
      'Household notifications that showed only "Household update" now show their text; one that can\'t be read still says what kind it is and opens Notification history.',
    ],
  },
  { version: '1.49.0', date: '2026-12-09',
    items: [
      { kind: 'feature', tour: true, snip: 'notifHistory', title: 'Notification history', text: 'Your avatar menu has Notifications: everything your devices showed you in the last 7 days, newest first. Tap one to open the item.' },
      { kind: 'feature', title: 'Owners see notification history', text: 'Owners can open Settings › Household › a person › Notifications to see what that person got. Entries appear after that person opens the app.' },
      { kind: 'change', title: 'Assignment notifications are instant', text: 'Being assigned a task now sends its own notification right away. It is no longer limited like nudges, and muting nudges doesn\'t block it.' },
    ],
    fixes: [],
  },
  { version: '1.48.0', date: '2026-12-09',
    items: [
      { kind: 'feature', title: 'Follow people', text: 'On a person\'s page in Settings › Household, owners can turn on Follow habits and Follow tasks, and choose Done, Past due or Both for each.' },
      { kind: 'feature', title: 'Follow household tasks', text: 'Follow or unfollow a household task in its details. When you create a household task, Followed by lists every owner, all checked to start.' },
      { kind: 'feature', title: 'Household notifications', text: 'People are told when a task is assigned to them, and tapping the notification opens it. Tasks for one person, or that everyone must do, remind each person at their time. When a task anyone can do is past due, the people it\'s assigned to and the owners are told who hasn\'t done it.' },
      { kind: 'feature', title: 'Household tab: household items only', text: 'The Household tab on Today now lists only household tasks and habits, and the Choose people option is gone. When an owner opens someone\'s Today, it also shows the household items assigned to that person, just as they see them.' },
      { kind: 'feature', title: 'Bigger Assign to rows', text: 'Assign to lists each person in a large row with their photo, name and a round check. Tap anywhere on the row to pick them.' },
      { kind: 'feature', title: 'Workout history days', text: 'Each workout in your history shows its day of the month in large type on the left. Swipe a workout left to delete it, with Undo. The trash icon is gone.' },
      { kind: 'feature', title: 'Change days from the calendar', text: 'Swiping Today no longer moves to another day. Use the week strip or the calendar.' },
      { kind: 'feature', title: 'Hide reminder text removed', text: 'Reminders always show their text.' },
    ],
    fixes: [
      'Reminder sync no longer says it timed out about once a minute. A short sync problem now shows a warning only after 5 minutes.',
      'Your own photo shows on Settings › Household, and every owner\'s photo shows on the Household tab.',
    ] },
  { version: '1.47.0', date: '2026-12-09',
    items: [
      { kind: 'feature', tour: true, snip: 'hhHistory', title: 'Household history', text: 'Settings › Household › History lists every family item anyone has completed, newest first and grouped by day, with who did it and when. Filter by person, and tap a line to open the item\'s details. Finished one-off items stay findable there.' },
      { kind: 'feature', title: 'Archived tasks', text: 'Tasks you moved to the family used to be hidden for good. Settings › Storage › Archived tasks (shown when you have some) lets you look at each one and delete it, with Undo. Deleting also frees its photos.' },
    ],
    fixes: [] },
  { version: '1.46.0', date: '2026-12-09',
    items: [
      { kind: 'feature', tour: true, snip: 'hhWatchKinds', title: 'Choose what a watch tells you', text: 'When you turn Watch on, pick Done, Past due or Both. Change it later from the same menu: Change watch…. Both is the default, as before.' },
      { kind: 'feature', title: 'Watch a person, hear about family items', text: 'If you watch a person, you are now also told when they complete a shared family item (Anyone, Everyone or Only), not just their own items. You still get one notification, even if you also watch that item.' },
      { kind: 'feature', title: 'Check off for someone (owners)', text: 'For an "Everyone does it" item, owners can press and hold its Household row and choose Check off for… to tick it for another person, or undo it. The row then shows who did it.' },
    ],
    fixes: [] },
  { version: '1.45.0', date: '2026-12-09',
    items: [
      { kind: 'feature', tour: true, snip: 'hhOpen', title: 'Anyone can check it off', text: 'When an owner assigns an item, a new switch "Anyone in the household can check it off" lets everyone see it on their Household tab and tick it. The row then says "Done by Sam", and watchers are told as usual.' },
      { kind: 'feature', tour: true, snip: 'hhNudgePick', title: 'Nudge anyone', text: 'Nudge… in a Household row opens a list of everyone in the household. The people who haven\'t done the item are ticked; pick who to nudge and send. One message tells you who got it.' },
      { kind: 'feature', title: 'Tap a photo to see it bigger', text: 'In the Household tab, Settings › Household and Assign to, tapping someone\'s photo opens it large. Tap, swipe down or press Close to dismiss.' },
      { kind: 'feature', title: 'View details in the Household tab', text: 'Press and hold any Household row and choose View details to open the same details card a notification opens.' },
      { kind: 'change', title: 'Members can\'t leave a household', text: 'Only an owner can remove a member, so Settings › Household no longer offers Leave to members. Owners keep Leave and Delete household.' },
      { kind: 'change', title: 'Members can\'t turn nudges off', text: 'Let owners nudge me is now an owner-only switch; members always receive nudges.' },
      { kind: 'change', title: 'Names from your invite', text: 'Until someone sets their own name, the household shows the name the owner typed on the invite (for example Maddie) with their @username under it, instead of just the username.' },
      { kind: 'change', title: 'Shorter household notifications', text: 'Notifications put the item first so it isn\'t cut off on an iPhone: "✓ Feed the dogs" / "Completed by Sam", "Sam nudged you" / "Feed the dogs", and "⏰ Feed the dogs" / "Past due · Sam · was due 6:00 PM".' },
    ],
    fixes: [] },
  { version: '1.44.0', date: '2026-12-09',
    items: [
      { kind: 'feature', tour: true, snip: 'missWarn', title: 'Missed-habit warnings', text: 'A daily habit you missed yesterday turns amber on Today; missed two days or more, it turns red and bold. Weekly habits warn the same way: amber when you missed last week\'s goal, red when you missed it several weeks in a row, until you meet this week\'s goal.' },
      { kind: 'change', title: 'Late tasks show only where they were finished', text: 'A task you finish late now shows on the day you finished it and no longer sits on its earlier due days as not done. Undo brings it back.' },
      { kind: 'change', tour: true, snip: 'hhMissed', title: 'Missed items stay in the Household tab', text: 'Items someone marked as missed now show in a Missed section at the bottom of the Household tab (collapsed, dimmed, with the person\'s avatar) instead of disappearing.' },
      { kind: 'change', tour: true, snip: 'hhNudge', title: 'Nudges name the item', text: 'A nudge now says what it is about: "Sam nudged you to Take vitamins", and tapping it opens that habit or task.' },
      { kind: 'change', tour: true, snip: 'hhDone', title: 'Done notifications open the details', text: 'Watch notifications now read "Take vitamins completed by Alex". Tapping one opens the item\'s details, even for another person\'s item or a family item.' },
      { kind: 'change', title: 'Household invite links work as the code', text: 'The invite link you were sent works in every invite box: paste it into "I have an invite" in the installed app, or into Create account. No register key is needed. The Safari install screen has a Copy invite button.' },
      { kind: 'change', title: 'Quieter Account page', text: 'Settings › Account no longer shows sync details while everything works. If sync stops (offline, an error, paused or signed out) a warning appears there, on the Settings card and in the account menu, with Try again where it helps. Your username shows in your profile row.' },
    ],
    fixes: ['The word Bodyweight on the workout board now fits its cell instead of being far too big.'] },
  { version: '1.43.0', date: '2026-12-08',
    items: [
      { kind: 'feature', title: 'Watch', text: 'In the Household tab, press and hold an item and choose Watch to be notified when it\'s done or past due, or watch a whole person. Members can see who watches their items in Settings › Household.' },
      { kind: 'feature', title: 'Nudge', text: 'Owners can send someone a gentle nudge from the Household tab. Anyone can turn nudges off with Let owners nudge me in Settings › Household.' },
    ],
    fixes: [] },
  { version: '1.42.0', date: '2026-12-08',
    items: [
      { kind: 'feature', title: 'Household tab', text: 'In a household, Today has Mine and Household. Household is one schedule for everyone you can see: each row shows the person, the item and whether it\'s done, not yet or past due. Swipe to check off; press and hold for Edit, Open their day or Hide. Choose people picks whose items appear.' },
      { kind: 'feature', title: 'Your account is you', text: 'Your name and picture are now one: Settings › Account › Name & picture. The menu behind your picture is your account menu.' },
      { kind: 'feature', title: 'Signing in on a used device', text: 'If this device already has data when you sign in, you choose whether to add it to your account or remove it from the device. Nothing is hidden away.' },
      { kind: 'feature', title: 'Undo for Replace my data', text: 'Replacing your data with a backup can be undone.' },
    ],
    fixes: ['A name change made offline is no longer undone at the next sync.'] },
  { version: '1.41.0', date: '2026-12-08',
    items: [
      { kind: 'feature', title: 'One profile per account', text: 'Your account is now your profile. If you have several profiles, a Combine profiles card walks you through putting them together: a backup is saved first, you pick whose settings to keep, and each old profile becomes a category so nothing gets mixed up. Undo is there for 10 minutes, and the backup from before stays in Settings › Your data for 30 days.' },
      { kind: 'feature', title: 'Habit categories', text: 'Habits can have a category, just like tasks.' },
      { kind: 'feature', title: 'Import into this profile', text: 'Importing a backup now adds it to your profile (importing the same backup twice adds nothing) or replaces it, instead of making a new profile.' },
    ],
    fixes: [] },
  { version: '1.40.0', date: '2026-12-08',
    items: [
      { kind: 'feature', title: 'Assign to', text: 'Household owners: new tasks and habits have an Assign to section. Check yourself, anyone else in the household, or several people. With two or more, choose whether everyone must do it or anyone can. Assigned items show on each person\'s Today with a Family tag; items you gave only to others are in a Family group at the bottom of your Today.' },
      { kind: 'feature', title: 'Move to the family', text: 'Turning one of your own tasks or habits into a family item keeps its past check-offs in your history. Undo brings it back.' },
    ],
    fixes: [] },
  { version: '1.39.1', date: '2026-12-08',
    items: [],
    fixes: ['The Name row is now on the main Account page, right under your account, instead of inside Ways to sign in.'] },
  { version: '1.39.0', date: '2026-12-08',
    items: [
      { kind: 'feature', title: 'Your name', text: 'Settings › Account › Name: pick how your name is shown, with capitals, spaces or emoji. Household members and your invites show it, with your username under it as your @handle. You still sign in with your username.' },
    ],
    fixes: [] },
  { version: '1.38.2', date: '2026-12-08',
    items: [],
    fixes: ['Start a household works on a phone that first synced before 1.38: it now downloads your account once more instead of waiting for a download that never started.'] },
  { version: '1.38.1', date: '2026-12-08',
    items: [],
    fixes: ['Start a household works on a phone that signed in a while ago: the password you enter now unlocks the keys households need, and the app finishes syncing before it checks again.', 'When a household can’t start yet, the message now says why.'] },
  { version: '1.38.0', date: '2026-12-08',
    items: [
      { kind: 'feature', title: 'Households', text: 'Settings › Household: start a household and invite people with a link, as a member or an owner. Owners confirm who joins, change roles and remove people; anyone can leave. Members see which owners can see their profiles. Everything stays end-to-end encrypted.' },
      { kind: 'feature', title: 'Other people’s profiles', text: 'Owners find the household’s profiles under Household in the profile menu. Opening one shows whose it is, with Back to mine; owners can view and edit its tasks, habits and logs.' },
      { kind: 'change', title: 'Safer sign-out', text: 'Signing out warns you when edits to someone else’s profile haven’t synced yet.' },
    ],
    fixes: [] },
  { version: '1.37.0', date: '2026-12-07',
    items: [
      { kind: 'change', title: 'Groundwork for households', text: 'Behind the scenes, the app and the sync server are getting ready for households: sharing chosen profiles with family, still end-to-end encrypted. Nothing changes on screen yet.' },
      { kind: 'change', title: 'The register key is kept private', text: 'If you run the server, its register key now syncs in a private space of your account that is never shared with anyone else, even in a household.' },
    ],
    fixes: [] },
  { version: '1.36.0', date: '2026-12-07',
    items: [
      { kind: 'change', tour: true, snip: 'acctRows', title: 'A tidier Account page', text: 'Settings › Account now shows just your account, your profiles and two rows: Ways to sign in (username, password, Google, passkeys, recovery key) and Signed-in devices, each on its own page.' },
      { kind: 'change', title: 'Get set up is in Reminders', text: 'The Get set up guide for closed-app reminders now lives in Settings › Reminders.' },
      { kind: 'change', title: 'Friends and invites in Advanced', text: 'If you run the server, Friends and invites are now in Settings › Advanced.' },
    ],
    fixes: [] },
  { version: '1.35.0', date: '2026-12-07',
    items: [
      { kind: 'feature', tour: true, snip: 'oneNext', title: 'One button for every set', text: 'The workout screen now shows a scoreboard with the set, the weight and the reps, and one big Next set button that takes you through the warm-ups and the work sets alike. Swipe right to look at an earlier set; nothing is reset, and Back to current brings you back.' },
      { kind: 'feature', tour: true, snip: 'setTimes', title: 'Set times', text: 'A second timer under the workout clock times the set you are on. When you finish, each set’s time is saved with the workout and shown in its history, with the total.' },
      { kind: 'feature', tour: true, snip: 'historySwitch', title: 'Workout history', text: 'The Workouts tab has an Exercises and History switch. History lists every workout, newest first, grouped by month, and loads more as you scroll. Filter it by 30 days, 90 days, this year or your own dates, and by category.' },
    ],
    fixes: [] },
  { version: '1.34.0', date: '2026-12-04',
    items: [
      { kind: 'change', title: 'A password for every account', text: 'Every account now has a username and password. Continue with Google is simply another way into the same account, and the old passphrase is gone. You can disconnect Google at any time.' },
      { kind: 'feature', title: 'A one-time security update', text: 'The first time you sign in after this update, a short screen moves your account to a new, stronger kind of key: confirm your password, tap once for your passkey, and keep, renew or skip your recovery key. You can put it off for 7 days; after that, uploading pauses until it is done (downloading keeps working).' },
      { kind: 'feature', title: 'Change your username', text: 'Settings › Account now has Username and Change password near the top. Renaming keeps your password, passkeys and recovery key working.' },
      { kind: 'feature', title: 'Approve a new device from your phone', text: 'Forgot your password? A new device can ask by username and show a 6-digit code; type it on a device where you are signed in to let it in, then choose a new password. Each device can switch this off.' },
      { kind: 'change', title: 'Recovery key is optional', text: 'Sign-up offers a recovery key but you can skip it. Without a passkey that unlocks your data, the app warns that a forgotten password and a lost recovery key mean your data is lost for good. Add, replace or remove it later in Settings › Account.' },
      { kind: 'change', title: 'Sign in with passkey', text: 'The sign-in button now says “Sign in with passkey”, with a note that it uses Face ID or Touch ID. Settings › Account shows one Sign-in methods list, and the extra Face ID button in Sync settings is gone.' },
      { kind: 'change', title: 'Friends see the update', text: 'If you run the server, the Friends list shows whether each friend has done the security update.' },
    ],
    fixes: ['Settings no longer offers to turn on Face ID sign-in right after you signed in with it.', 'A Google account that isn’t linked yet now leads to Create account instead of an error.'] },
  { version: '1.33.1', date: '2026-12-04', items: [],
    fixes: ['The end of the barbell in a workout is drawn cleanly, without the odd extra piece sticking out.'] },
  { version: '1.33.0', date: '2026-12-04',
    items: [
      { kind: 'feature', title: 'Pick your equipment', tour: true, text: 'Every strength exercise now has equipment: Barbell, Dumbbell, Kettlebell, Bodyweight or Machine. The Workouts tab and the PRs card get a tab for each kind you use, and the workout screen draws your equipment. Dumbbell, kettlebell and machine exercises can add warm-up sets on demand.', snip: 'implements' },
      { kind: 'feature', title: 'New exercise from the Start sheet', text: 'The Start a workout sheet has “New exercise”: name it, pick its equipment and start right away.' },
      { kind: 'look', title: 'A tidier barbell', text: 'The barbell in the workout screen has a cleaner end with a collar, a bar sleeve that fits five plates a side, and a longer one when you load more.' },
      { kind: 'change', title: 'Barbell warm-ups use bigger plates', text: 'The warm-up steps now lean to weights that need the fewest plates on each side (within 10 lb or 5 kg of the even split).' },
      { kind: 'change', title: 'A workout in progress comes back', text: 'If you close the app in the middle of a workout, it opens again on the workout screen where you left it.' },
    ],
    fixes: [] },
  { version: '1.32.0', date: '2026-12-03',
    items: [
      { kind: 'change', title: 'Task priority is gone', text: 'Tasks no longer have a priority: the field, the flag, the Priority filter and the “!!” shortcut in quick add are removed. The priority saved on your old tasks is deleted too.' },
      { kind: 'change', title: 'Habits: drag to reorder', text: 'The Reorder button is gone. Habits in the Anytime section have a drag handle (or use the arrow keys on it); habits with a time keep their time order.' },
      { kind: 'change', title: 'Bible reading plan offered at the first check-off', text: 'A Bible-reading habit now offers its reading plan the first time you complete it, once, instead of when you create it.' },
      { kind: 'change', title: 'Clearer first-run choices', text: 'The set-up questions on a new install start with nothing chosen and say they are your preferences. Weeks start on Sunday on the left; skipping a question keeps the usual defaults (Sunday weeks).' },
      { kind: 'look', title: 'More of your accent colour', text: 'Screen titles take your accent colour, section headers get a short accent line, and the selected tab, selected options and streak counts use it too.' },
      { kind: 'change', title: 'Custom colour picker', text: 'The colour sheet has a colour code you can type, a clear Done button and fits small phone screens.' },
      { kind: 'change', title: 'Sign out and keep your photos safe', text: 'If some photos haven’t uploaded, “Remove from this device” now tells you how many would be lost and lets you Wait or Remove anyway. Only the photos listed are lost, and anything new that appears while signing out stops it and asks again.' },
      { kind: 'feature', title: 'Erase this device', text: 'Settings › Advanced can wipe everything the app keeps on this device (profiles, photos, settings, reminders), after offering a backup and a second confirmation. Your account and its data stay on the server, and the app starts like a fresh install.' },
      { kind: 'change', title: 'Friends list for the owner only', text: 'The Friends list shows only while you are signed in on a device that has the register key, with your own (not an invited) account.' },
    ],
    fixes: ['The Cyan and Graphite accent colours (and Violet) showed the default purple; they now use their own colours.', 'Signing out with “Remove from this device” can no longer remove an edit or photo that arrived at the last moment.'] },
  { version: '1.31.1', date: '2026-12-03',
    items: [],
    fixes: ['Signing out with “Remove from this device” no longer says a photo hasn’t been uploaded when every photo is already in your account.'] },
  { version: '1.31.0', date: '2026-12-03',
    items: [
      { kind: 'feature', title: 'Workouts as tiles', tour: true, text: 'The Workouts tab now has a tab for each kind of exercise you have (Barbell, Bodyweight, Cardio and so on) with a tile for each exercise showing your last session. Tap a tile for the exercise screen: your latest workout on top, then your history, with a filled trophy for a current record and an outline for one that has since been beaten.', snip: 'woTiles' },
      { kind: 'change', title: 'Personal records, your way', tour: true, text: 'The PRs card has the same tabs as Workouts (one per kind of equipment you have, plus Cardio). Strength exercises show each best by sets × reps with the 1-rep max last, and you can drag (or use the arrow keys on) an exercise’s handle to put your favourites first. The order is saved in your profile. Recent records is gone.', snip: 'prTabs' },
      { kind: 'feature', title: 'A celebration for new records', tour: true, text: 'Beat a record and the plates slam onto the bar with a PR stamp, with your old and new numbers. Cardio breaks a finish-line tape and bodyweight flips the rep counter. With Reduce Motion on, you get a still card instead.', snip: 'prSlam' },
      { kind: 'feature', title: 'Log lifts with sets × reps picks', tour: true, text: 'Strength entries start from your usual sets × reps picks and fill in the weight from your last successful lift at that sets × reps. Weight moves in 5 lb (2.5 kg) steps. Switch off “Completed all reps” and enter the reps you got: a missed lift never counts toward a sets × reps record, but still counts toward your 1-rep max.', snip: 'failedLift' },
      { kind: 'feature', title: 'Start a workout', tour: true, text: 'Adding a strength workout asks Start or Log. Start shows the Previous and Best weight, then opens a full-screen workout with a timer, a barbell with numbered plates (45 or 35 lb bar), the warm-up sets worked out for you, a work-set counter and a sticky Pause and Complete. The screen stays awake, and leaving it keeps a banner you can tap to return.', snip: 'startWorkout' },
      { kind: 'feature', title: 'Habit insights carousel', text: 'The Habits stats now lead with a swipeable carousel of insights about your habits.' },
      { kind: 'change', title: 'Marathons removed', text: 'Half marathon and marathon are no longer offered as cardio distances. Your cardio workouts stay; only those two records go.' },
    ],
    fixes: ['A habit checked off by a linked workout now records the time it was done, like any other check-off.'] },
  { version: '1.30.0', date: '2026-12-02',
    items: [
      { kind: 'feature', title: 'A Stats tab', tour: true, text: 'Stats now has its own tab between Workouts and Journal. Switch between Overview, Habits, Workouts and Journal (or swipe). Overview shows your 30-day habit completion, workout days and days journaled; Habits adds an insight carousel, each habit’s rate and a 12-week grid; Workouts leads with progress charts and your progress table, with more stats behind a button; Journal has your sleep, how it shapes your day, and journaling streaks. The old Stats pages in Habits, Workouts, Journal and the profile menu are gone.', snip: 'statsTab' },
    ],
    fixes: [] },
  { version: '1.29.0', date: '2026-12-02',
    items: [
      { kind: 'change', title: 'Cardio distances match your unit', text: 'Tracked cardio distances now start from your distance unit: in miles you get 1 mi, 2 mi, 10 mi, half marathon and marathon; in kilometers 5K, 10K, half marathon and marathon. A list you already changed by hand stays as you made it.', snip: 'distancesByUnit' },
      { kind: 'feature', title: 'Your own sets × reps records', tour: true, text: 'In Settings › Workouts, switch the 1-rep max on or off and add any sets × reps best you like, such as 3×8 or 4×6. Your existing picks and records carry over.', snip: 'strengthOwn' },
      { kind: 'feature', title: 'A Bible reading example', text: 'The example habit is now “Read Bible” and offers a Bible reading plan when you add the examples. Habits named like Scripture or “Time in the Word” offer a plan too.', snip: 'biblePlan' },
      { kind: 'feature', title: 'Several habits per workout', text: 'Check off a habit now takes lines: each line links one habit to the kinds of workout that check it (strength, bodyweight, cardio). Your current link is line 1; use Add line for more.', snip: 'habitLines' },
    ],
    fixes: [] },
  // 1.28.2 removes Tooz the bear from the app (user, 2026-12-02); 1.28.1 undid 1.28.0. 1.28.1 is silent; 1.28.2 lists the change as a fix.
  { version: '1.28.2', date: '2026-12-02', items: [],
    fixes: ['Tooz the bear is gone: What’s new and the welcome tour are back to the cards they used before.'] },
  { version: '1.28.1', date: '2026-12-02', items: [], fixes: [] },
  { version: '1.27.0', date: '2026-12-02',
    items: [
      { kind: 'feature', title: 'New, ended and picked-up Bible plans', text: 'When you finish a reading plan, the plan offers to start another; from the next day the habit is a normal check-off habit until you do. You can also end a plan before it’s finished in Plan settings. The days you read stay in your history, and Plan settings lists your past plans. Starting a plan you stopped earlier asks whether to pick up where you left off or start over.', snip: 'biblePlanRuns' },
    ],
    fixes: [
      'Changing to a different plan, or taking a plan off and adding one again, no longer carries the old plan’s ticks over to the new one.',
    ] },
  { version: '1.26.0', date: '2026-12-01', items: [], fixes: [] },
  { version: '1.25.4', date: '2026-12-01',
    items: [],
    fixes: [
      'A Bible reading plan that starts later leaves the habit a normal check-off habit until its start date; the plan button appears that day.',
      'Reading plan setup now asks what counts as done first, then the start date, then which plan.',
    ] },
  { version: '1.25.3', date: '2026-12-01',
    items: [],
    fixes: [
      'Tapping a passage in the Bible plan on a future day now jumps to today and marks that passage read there.',
    ] },
  { version: '1.25.2', date: '2026-12-01',
    items: [],
    fixes: [
      'Tapping a profile that’s on this device only now switches to it, instead of opening Account.',
      'Account & sync: each profile keeps Edit and Delete on one line; “On this device only” and “Sync to account” sit on a small line below it.',
    ] },
  { version: '1.25.1', date: '2026-12-01',
    items: [],
    fixes: [
      'Tapping a habit on a future day now says that habits can only be completed on the day (or later), instead of doing nothing.',
      'The Bible plan button now reads “Show me the next day’s readings”, since you can keep reading ahead.',
    ] },
  { version: '1.25.0', date: '2026-12-01',
    items: [
      { kind: 'change', title: 'Sign in with Face ID', text: 'Face ID (or your phone’s fingerprint or face unlock) is now the first way to sign in. After you sign in with Google or a password, one tap turns it on. It unlocks your encrypted data on your devices, and your Apple devices share it through iCloud Keychain, so a new account with Google no longer needs a passphrase. The passphrase stays as a backup in Settings › Account & sync, and your recovery key still works.', snip: 'faceIdSignIn' },
      { kind: 'feature', title: 'M’Cheyne and 90-day Bible plans', text: 'Robert Murray M’Cheyne’s calendar is now a reading plan: 4 readings a day, the Old Testament once and the New Testament and Psalms twice a year. It is the first choice when you add a plan. There is also a new Bible in 90 days plan: the whole Bible, about 13 chapters a day.', snip: 'biblePlan' },
    ],
    fixes: [
      'Checking off a habit when you log a workout is how you asked for it: you choose one habit, then tick which kinds of workout check it (strength, bodyweight, cardio). If you had linked several habits, the first one is kept.',
      'Habits with no goal now show up in Stats, with the days you logged them, the total, and your current and longest run of logged days.',
      'In a Bible reading plan, a reading like Gen 1–3 now shows as one row per chapter, each with its own check. “Day’s readings done” means every chapter is ticked. Your earlier ticks are carried over.',
      'A habit named like Bible reading that has no plan now has an “Add a reading plan” button in its details and in its edit form. Its history stays.',
    ] },
  { version: '1.24.0', date: '2026-12-01',
    items: [
      { kind: 'feature', title: 'Sleep tracking', text: 'Turn it on in Settings › Journal & sleep. The first time you open the app each morning it asks “How did you sleep?” (1 to 5, and optionally when you fell asleep, woke up and how often you woke). Journal now has Entries and Stats, with your sleep for the last 14 days and your journaling streaks. The journal’s mood picker is gone.', snip: 'sleepCheckin' },
      { kind: 'feature', title: 'Bible reading plan', text: 'Add a habit like “Bible reading” and the app offers a reading plan (Bible in a year, or Chronological). The habit gets a Plan button: tick each passage as you read it, and see how many days behind or ahead you are. “Show me the next day’s readings” lets you read ahead.', snip: 'biblePlan' },
      { kind: 'feature', title: 'Choose your workout records', text: 'Settings › Workouts now lets you pick which strength bests to track (1-rep max, 3×5, 5×5 and more) and add any cardio distances and times you like. You can also check off a habit when you log a workout.', snip: 'workoutRecords' },
      { kind: 'feature', title: 'A quick setup on a new phone', text: 'On a brand-new install, a short, skippable form asks about habit reminders, workout settings, week start and appearance before the welcome tour. Everything can still be changed in Settings.', snip: 'firstSetup' },
    ],
    fixes: [
      'The month calendar now eases in and out smoothly, both when it opens and when it closes.',
      'Account, sync and profiles now open from your picture at the top of Settings, instead of separate Settings categories.',
    ] },
  { version: '1.23.1', date: '2026-12-01',
    items: [
      { kind: 'feature', title: 'Continue with Google', text: 'Sign in with your Google account as well as your username and password. Your data stays end-to-end encrypted: a passphrase you choose unlocks it on a new device, and your recovery key still works. Add it in Settings › Account & sync.', snip: 'googleSignIn' },
    ],
    fixes: [] },
  { version: '1.23.0', date: '2026-11-30',
    items: [
      { kind: 'look', title: 'Settings in categories', text: 'Settings is now a short list: General, Today & tasks, Reminders, Workouts and more. Tap one to open its page. A small ⓘ next to the less obvious settings explains them.', snip: 'setCats' },
      { kind: 'feature', title: 'Your friends, and deleting an account', text: 'If you run the server: Settings › Account & sync lists the friends you invited, when they last synced and how much space they use. You can delete an account; their data stays on their own phone, and their app tells them once.', snip: 'friendList' },
      { kind: 'feature', title: 'Use your own server', text: 'Settings › Advanced › Use your own server walks you through moving to a free server of your own: back up, copy a ready-made prompt for an AI assistant that guides you, connect, create your account and import.', snip: 'ownServer' },
      { kind: 'change', title: 'A clearer first screen', text: 'The first screen leads with Sign in. Using the app without an account is still fine, but it comes after a short warning, and now and then the app offers to back up or sign in.', snip: 'firstScreen' },
      { kind: 'change', title: 'Try colours before you keep them', text: 'The custom colour picker shows your choice right away, but only saves when you tap Done. Cancel puts the old colour back.', snip: 'colorTry' },
      { kind: 'feature', title: 'Your own colour for habits', text: 'A habit’s colour can now be any colour you like: use the rainbow swatch next to the ready-made ones.', snip: 'habitColor' },
    ],
    fixes: [
      'The scroll bar no longer shows on the main screens (scrolling still works).',
      'The − and + buttons for counted habits no longer zoom the page when you tap fast, and − at zero simply does nothing.',
      'The month calendar opens and closes a little slower, which looks smoother.',
      'Missed and completed on Today starts closed; tap it to open. It closes again when you leave the screen.',
    ] },
  { version: '1.22.0', date: '2026-11-30',
    items: [
      { kind: 'look', title: 'Dropdowns match the app', text: 'Every dropdown now looks like the rest of the app. On your phone, tapping one opens a clean list in the app’s colours with your choice ticked.', snip: 'picker' },
      { kind: 'change', title: 'Smoother month calendar', text: 'Pulling down the month calendar and closing it now glide open and shut instead of jumping.', snip: 'calSlide' },
      { kind: 'feature', title: 'Your own accent colour', text: 'Settings › Appearance has a few more ready-made colours and a colour picker for any colour you like. It is lightened or darkened for light and dark mode so text stays readable.', snip: 'accentPick' },
      { kind: 'change', title: 'Swipe actions, at a glance', text: 'Settings shows a sample row with its four swipe buttons; tap one to change what it does. New defaults: swipe right for Missed (then Edit), swipe left for Complete (then Details). If you had changed yours, they stay. Swipe actions are gone from the Habits tab.', snip: 'swipeMock' },
      { kind: 'look', title: 'Rows lift out when you swipe', text: 'Swiping a row now lifts it out of its slot toward you and slides it level to the side. The two actions rise up one at a time, the main one first. With Reduce Motion on, rows just slide.', snip: 'liftOut' },
      { kind: 'feature', title: 'Scale, rotate and move icons', text: 'Avatars can now use any emoji, Genmoji or photo like habit icons do. Emoji, Genmoji and photos can all be made bigger or smaller, turned to any angle (pinch and twist with two fingers) and moved, also when you edit an existing icon.', snip: 'iconTwist' },
    ],
    fixes: [] },
  { version: '1.21.0', date: '2026-11-30',
    items: [
      { kind: 'change', title: 'Missed and completed', text: 'Everything you finish or mark missed today now sits in one section above your Schedule. Un-check something and it goes back to the Schedule.', snip: 'missedDone' },
      { kind: 'feature', title: 'Habits with no goal', text: 'Make a habit that just records when it happens (coffee, a headache). Tap its plus to add one; press and hold for − and +. It has no streak and never counts as missed.', snip: 'noGoal' },
      { kind: 'change', title: 'Late tasks count on the day you finish them', text: 'Finish a task from an earlier day and it counts for today, marked “from” its old date. The old day still shows it as not done.', snip: 'lateDone' },
    ],
    fixes: [
      'Every reminder now arrives with its full text. Your phone sends all its reminders to the server once more after this update, so older ones that showed a generic “Reminder” are fixed.',
    ] },
  { version: '1.20.0', date: '2026-11-30',
    items: [
      { kind: 'change', title: 'Counted habits: press and hold', text: 'Press and hold the circle of a counted habit (like glasses of water) to get − and + buttons. The small − button is gone from the row.', snip: 'holdPad' },
      { kind: 'change', title: 'New tour habits', text: 'The example habits are now Morning prayer (by 9 AM) and Evening prayer (by 11:59 PM).', snip: 'prayers' },
    ],
    fixes: [
      'Dropdowns close after you choose an option.',
      'Tapping Today closes the open month calendar.',
      'Pulling down at the top of a page no longer moves it.',
      'Habits with a time show it once, not twice.',
      'Counted habits on the Habits tab fill as a clean pie slice.',
      'Un-completing a habit no longer leaves a faint checkmark.',
      'Long habit names and details wrap instead of being cut off.',
      'Open swipe buttons close with any swipe the other way.',
      'The tab bar stays put after the app sits open overnight.',
      'Days marked missed no longer show tick marks in habit details.',
    ] },
  { version: '1.0.0', date: null, label: 'Initial release', summary: 'Everything from the first version up to 1.19.0: tasks, habits, workouts and records, journal, calendar, stats, profiles, reminders, accounts with end-to-end encrypted sync, and photos on tasks.', items: [], fixes: [] },
];

const KINDS = { feature: 'New', change: 'Changed', look: 'New look' };
const SEEN_KEY = 'dailyTracker:whatsNewSeen';

// ---- Snips: tiny live illustrations from the app's own pieces. Animated by CSS (styles.css, "What's new snips"). ----
const habitRow = (emoji, name, sub, right, c = 'var(--accent)') =>
  h('div.habit-row', { style: { '--c': c } },
    h('div.habit-row-main', h('span.emoji-bubble', emoji), h('div.habit-row-text', h('span.habit-name', name), h('span.habit-sub', sub))),
    right);
export const SNIPS = {
  holdPad: () => h('div.snip.snip-hold', { 'aria-hidden': 'true' },
    habitRow('💧', 'Water', '3 of 8 glasses', h('span.habit-check.snip-circle', h('span.snip-finger')), '#0ea5e9'),
    h('div.counter-pad.snip-pad', { style: { '--c': '#0ea5e9' } },
      h('span.cp-btn.snip-minus', '−'), h('span.cp-value', '3'), h('span.cp-btn.snip-plus', '+'))),
  missWarn: () => h('div.snip.snip-miss', { 'aria-hidden': 'true' },
    h('div.snip-in', habitRow('📚', 'Read', h('span.miss-text', 'Missed yesterday'), h('span.habit-check'), '#f59e0b')),
    h('div.snip-in.d2', habitRow('🏃', 'Run 3×', h('span.miss-text', 'Missed goal 2 weeks in a row'), h('span.habit-check'), '#ef4444'))),
  hhMissed: () => h('div.snip.snip-hhm', { 'aria-hidden': 'true' },
    h('div.section-head.snip-in', h('h2.section-title', icon('check', { size: 16 }), 'Missed · 2'), h('span.muted.small', icon('chevronDown', { size: 16 }))),
    h('div.snip-in.d2', { style: { opacity: '.7' } }, habitRow('🧹', 'Sweep', 'Sam · Marked missed', h('span.hh-status.missed', 'Missed'), '#0ea5e9'))),
  hhNudge: () => h('div.snip.snip-hhn', { 'aria-hidden': 'true' },
    h('div.snip-in.card', h('b', 'Sam nudged you'), h('span.muted.small', 'Take vitamins'))),
  hhDone: () => h('div.snip.snip-hhn', { 'aria-hidden': 'true' },
    h('div.snip-in.card', h('b', '✓ Take vitamins'), h('span.muted.small', 'Completed by Alex'))),
  hhOpen: () => h('div.snip.snip-hhn', { 'aria-hidden': 'true' },
    h('div.snip-in.card', h('b', 'Feed the dogs'), h('span.muted.small', 'Family · Anyone can check it off')),
    h('div.snip-in.d2.card', h('b', '✓ Feed the dogs'), h('span.muted.small', 'Done by Sam'))),
  hhWatchKinds: () => h('div.snip.snip-hhn', { 'aria-hidden': 'true' },
    h('div.snip-in.card', h('b', 'Watch this item'), h('span.muted.small', '○ Done   ○ Past due   ◉ Both'))),
  hhHistory: () => h('div.snip.snip-hhn', { 'aria-hidden': 'true' },
    h('div.snip-in.card', h('b', 'Yesterday'), h('span.muted.small.hist-line', h('span', 'Feed the dogs · Sam'), h('span', '7:12 PM')), h('span.muted.small.hist-line', h('span', 'Take out trash · Maddie'), h('span', '6:40 PM')))),
  thanks: () => h('div.snip.snip-hhn', { 'aria-hidden': 'true' },
    h('div.snip-in.card', h('b', 'Sam did Feed the dogs for you'), h('span.muted.small', 'Thank you!   You’re the best   Lifesaver!')),
    h('div.snip-in.d2.card', h('b', 'You: Thank you!'), h('span.muted.small', 'Sent to Sam'))),
  thanksCard: () => h('div.snip.snip-hhn', { 'aria-hidden': 'true' },
    h('div.snip-in.card', h('b', 'Sam covered for you'), h('span.muted.small', '“Feed the dogs” · today, 7:12 AM')),
    h('div.snip-in.d2.thanks-tiles', REPLIES_SNIP.map((t, i) => h('span.thanks-tile', REPLY_ART[i](), h('span.thanks-tile-label', t))))),
  thankMenu: () => h('div.snip.snip-hhn', { 'aria-hidden': 'true' },
    h('div.snip-in.card', h('b', '✓ Feed the dogs'), h('span.muted.small', 'Done by Sam')),
    h('div.snip-in.d2.card', h('b', 'Send a thank you'), h('span.muted.small', 'Thank you!   You’re the best   Lifesaver!'))),
  notifHistory: () => h('div.snip.snip-hhn', { 'aria-hidden': 'true' },
    h('div.snip-in.card', h('b', 'Notifications'), h('span.muted.small.hist-line', h('span', 'Sam assigned you · Feed the dogs'), h('span', 'Dec 9, 7:12 PM')), h('span.muted.small.hist-line', h('span', 'Take out trash'), h('span', 'Dec 9, 6:40 PM')))),
  hhNudgePick: () => h('div.snip.snip-hhn', { 'aria-hidden': 'true' },
    h('div.snip-in.card', h('b', 'Nudge…'), h('span.muted.small', '☑ Sam   ☑ Maddie   ☐ Alex'))),
  missedDone: () => h('div.snip.snip-mc', { 'aria-hidden': 'true' },
    h('div.section-head.snip-in', h('h2.section-title', icon('check', { size: 16 }), 'Missed and completed'), h('span.muted.small', '2')),
    h('div.snip-in', habitRow('🙏', 'Morning prayer', 'Done 6:40 AM', h('span.habit-check.done', icon('check', { size: 22 })), '#8b5cf6')),
    h('div.snip-in.d2', { style: { opacity: '.7' } }, habitRow('🤸', 'Stretch 10 min', 'Marked missed', h('span.habit-check'), '#0ea5e9')),
    h('div.section-head.snip-in.d2', h('h2.section-title', icon('clock', { size: 16 }), 'Schedule'))),
  noGoal: () => h('div.snip.snip-nogoal', { 'aria-hidden': 'true' },
    habitRow('☕', 'Coffee', '2 today', h('span.habit-check.nogoal.snip-plus', icon('plus', { size: 22 })), '#b45309'),
    habitRow('🤕', 'Headache', 'Last: Nov 24', h('span.habit-check.nogoal', icon('plus', { size: 22 })), '#ef4444')),
  lateDone: () => h('div.snip.snip-late', { 'aria-hidden': 'true' },
    h('div.section-head.snip-in', h('h2.section-title', icon('check', { size: 16 }), 'Missed and completed'), h('span.muted.small', '1')),
    h('div.snip-in.d2', habitRow('🧾', 'Pay the water bill', `Done 8:15 AM · from ${fmtDateShort('2026-11-27')}`, h('span.habit-check.done', icon('check', { size: 22 })), 'var(--accent)'))),
  picker: () => h('div.snip.snip-picker', { 'aria-hidden': 'true' },
    h('div.input.snip-select', h('span', 'Reminder'), h('span.snip-caret')),
    h('div.snip-list',
      ['None', 'At the time', '10 minutes before', '1 hour before'].map((t, i) => h(`div.pick-item${i === 2 ? '[aria-checked=true].snip-pick-on' : ''}`, h('span.pick-label', t), i === 2 ? icon('check', { size: 20 }) : h('span.pick-gap'))))),
  calSlide: () => h('div.snip.snip-cal', { 'aria-hidden': 'true' },
    h('div.snip-calbox',
      h('div.snip-strip', [...'MTWTFSS'].map((d, i) => h(`span.snip-day${i === 2 ? '.on' : ''}`, d))),
      h('div.snip-month', Array.from({ length: 28 }, (_, i) => h(`span.snip-cell${i === 9 ? '.on' : ''}`, String(i + 1)))),
      h('span.cal-grab-bar.snip-grab'))),
  accentPick: () => h('div.snip.snip-accent', { 'aria-hidden': 'true' },
    h('div.swatches', ['#5b5bd6', '#0f9488', '#e11d63', '#d97706', '#16a34a'].map((c) => h('span.swatch', { style: { '--c': c } })), h('span.swatch.swatch-custom.snip-custom', { 'data-checked': 'true' })),
    h('div.snip-accent-demo', h('span.btn.primary.small', 'Save'), h('span.chip-btn', 'Today'))),
  swipeMock: () => h('div.snip.snip-swm', { 'aria-hidden': 'true' },
    h('div.swm-line',
      h('div.swm-side', h('div.swm-btn.sw-missed.outer', icon('skip', { size: 20 }), h('span.swm-label', 'Missed')), h('div.swm-btn.sw-edit', icon('edit', { size: 20 }), h('span.swm-label', 'Edit'))),
      h('div.swm-row', h('span.swm-check'), h('span.swm-lines', h('i'), h('i.short'))),
      h('div.swm-side', h('div.swm-btn.sw-details', icon('list', { size: 20 }), h('span.swm-label', 'Details')), h('div.swm-btn.sw-complete.outer', icon('check', { size: 20 }), h('span.swm-label', 'Complete'))))),
  liftOut: () => h('div.snip.snip-lift', { 'aria-hidden': 'true' },
    h('div.snip-liftbox',
      h('div.snip-liftslot',
        h('div.swm-btn.sw-details.snip-well.w2', icon('list', { size: 20 }), h('span.swm-label', 'Details')),
        h('div.swm-btn.sw-complete.snip-well.w1', icon('check', { size: 20 }), h('span.swm-label', 'Complete'))),
      h('div.swm-row.snip-liftrow', h('span.swm-check'), h('span.swm-lines', h('i'), h('i.short'))))),
  iconTwist: () => h('div.snip.snip-icontw', { 'aria-hidden': 'true' },
    h('div.snip-frame', h('span.snip-emoji', '🦊'), h('span.snip-twofinger.a'), h('span.snip-twofinger.b'))),
  setCats: () => h('div.snip.snip-cats', { 'aria-hidden': 'true' },
    h('div.card.set-cat-list', [['Reminders', 'bell'], ['Workouts', 'dumbbell'], ['Journal & sleep', 'book']].map(([t, ic], i) => h(`div.set-cat.snip-cat${i === 0 ? '.on' : ''}`, h('span.set-cat-ic', icon(ic, { size: 18 })), h('span.set-text', h('span.set-label', t)), icon('chevronRight', { size: 18 }))))),
  acctRows: () => h('div.snip.snip-acct', { 'aria-hidden': 'true' },
    h('div.card', [['Ways to sign in', 'Password · Face ID · Google'], ['Signed-in devices', 'This device and 2 others']].map(([t, d], i) => h(`div.set-row.acct-nav.snip-acctrow${i === 0 ? '.on' : ''}`, h('span.set-text', h('span.set-label', t), h('span.set-desc', d)), icon('chevronRight', { size: 18 }))))),
  friendList: () => h('div.snip.snip-friends', { 'aria-hidden': 'true' },
    h('div.card', h('ul.friend-list', [['J', 'jake_r', 'Synced 2 days ago'], ['S', 'sarah.m', 'Inactive · 74 days ago']].map(([c, n, t], i) => h(`li${i === 1 ? '.snip-friend-gone' : ''}`, h('span.friend-ic', c), h('div.set-text', h('span.set-label', n), h('span.set-desc', t)), h('span.btn.danger-ghost.small', 'Delete account')))))),
  ownServer: () => h('div.snip.snip-own', { 'aria-hidden': 'true' },
    h('div.card', h('ol.own-steps', ['Back up your data', 'Create your free server', 'Connect this app', 'Create account, then import'].map((t, i) => h(`li.snip-step${i === 0 ? '.done' : ''}`, h('span.set-label', t)))))),
  googleSignIn: () => h('div.snip.snip-first.snip-google', { 'aria-hidden': 'true' },
    h('span.btn.secondary.block.snip-gbtn', h('span.snip-g', 'G'), 'Continue with Google'),
    h('span.snip-pass', h('span.snip-pass-label', 'Passphrase'), h('span.snip-dots', '••••••••••')),
    h('span.btn.primary.block.snip-unlock', icon('check', { size: 16 }), 'Unlocked on this device')),
  faceIdSignIn: () => h('div.snip.snip-first.snip-faceid', { 'aria-hidden': 'true' },
    h('span.btn.primary.block.snip-fbtn', icon('key', { size: 16 }), biometric().signIn),
    h('span.btn.secondary.block.snip-small', 'Continue with Google'),
    h('span.btn.ghost.block.snip-unlock', icon('check', { size: 16 }), 'Unlocked on this device')),
  firstScreen: () => h('div.snip.snip-first', { 'aria-hidden': 'true' },
    h('span.btn.primary.block', 'Sign in'), h('span.btn.secondary.block', 'I have an invite'), h('span.btn.ghost.block.snip-small', 'Use without an account')),
  colorTry: () => h('div.snip.snip-accent', { 'aria-hidden': 'true' },
    h('div.swatches', ['#5b5bd6', '#0f9488', '#e11d63'].map((c) => h('span.swatch', { style: { '--c': c } })), h('span.swatch.swatch-custom.snip-custom', { 'data-checked': 'true' })),
    h('div.snip-accent-demo', h('span.btn.ghost.small', 'Cancel'), h('span.btn.primary.small', 'Done'))),
  habitColor: () => h('div.snip.snip-accent', { 'aria-hidden': 'true' },
    habitRow('🧘', 'Stretch', 'Every day', h('span.habit-check'), '#12ab34'),
    h('div.swatches', ['#0ea5e9', '#f43f5e', '#f59e0b'].map((c) => h('span.swatch', { style: { '--c': c } })), h('span.swatch.swatch-custom.snip-custom', { 'data-checked': 'true' }))),
  sleepCheckin: () => h('div.snip.snip-sleep', { 'aria-hidden': 'true' },
    h('div.sleep-rates', [['1', 'Awful'], ['2', 'Poor'], ['3', 'OK'], ['4', 'Good'], ['5', 'Great']].map(([n, w], i) => h(`span.sleep-rate${i === 3 ? '.snip-rate-on' : ''}`, h('span.sleep-num', n), h('span.sleep-word', w)))),
    h('div.card.sleep-optional', h('div.set-row.sleep-row', h('span.set-label', 'Fell asleep around'), h('span.t', '10:45 PM')), h('div.set-row.sleep-row', h('span.set-label', 'Woke up'), h('span.t', '6:20 AM')))),
  biblePlan: () => h('div.snip.snip-bible', { 'aria-hidden': 'true' },
    h('div.bible-head', h('h3.bible-title', 'Bible reading'), h('span.tag.warn', '1 day behind')),
    h('ul.card.bible-readings', [['Gen 4–6', true], ['Ps 1–3', false]].map(([t, on], i) => h('li.bible-reading', { style: { '--c': '#8b5cf6' } }, h(`span.habit-check${on ? '.done' : ''}${i === 1 ? '.snip-bible-tick' : ''}`, icon('check', { size: 22 })), h('span.bible-ref', t))))),
  biblePlanRuns: () => h('div.snip.snip-bible', { 'aria-hidden': 'true' },
    h('div.bible-head', h('h3.bible-title', 'Bible reading')),
    h('div.bible-note', 'You have read the whole plan. Well done!'),
    h('span.btn.primary.block.snip-newplan', 'Start a new plan'),
    h('div.card.bible-past', h('div.bible-past-row', h('span.set-text', h('span.set-label', 'Chronological'), h('span.set-desc', 'Jan 5 – Mar 2 · Ended at day 57 of 365'))))),
  workoutRecords: () => h('div.snip.snip-records', { 'aria-hidden': 'true' },
    h('div.card', ['1-rep max', '3×5 max', '5×5 max'].map((t, i) => h('div.set-pick', { 'aria-checked': i === 2 ? 'false' : 'true' }, h(`span.set-box${i === 2 ? '.snip-box-on' : ''}`, i === 2 ? null : icon('check', { size: 16 })), h('span.set-label', t))))),
  distancesByUnit: () => h('div.snip.snip-records', { 'aria-hidden': 'true' },
    h('div.card', h('div.set-row', h('span.set-label', 'Distance'), h('div.segmented.small', h('span.seg.active', 'mi'), h('span.seg', 'km'))),
      h('ul.rec-chips', ['1 mi', '2 mi', '10 mi', 'Half marathon', 'Marathon'].map((t) => h('li.rec-chip', h('span', t)))))),
  strengthOwn: () => h('div.snip.snip-records', { 'aria-hidden': 'true' },
    h('div.card', h('div.set-pick', { 'aria-checked': 'true' }, h('span.set-box', icon('check', { size: 16 })), h('span.set-label', '1-rep max')),
      h('ul.rec-chips', ['3×5', '4×6'].map((t) => h('li.rec-chip', h('span', t)))),
      h('div.inline-form', h('span.input', '3'), h('span.rec-x', '×'), h('span.input', '8'), h('span.btn.secondary.snip-box-on', icon('plus', { size: 16 }), 'Add')))),
  habitLines: () => h('div.snip.snip-records', { 'aria-hidden': 'true' },
    h('div.card', [['Exercise', 'Strength, Cardio'], ['Move', 'All workouts']].map(([a, b], i) => h('div.wh-line', h('div.wh-line-head', h('span.set-label', `Line ${i + 1}`)), h('div.wh-line-body', h('span.input', a), h(`span.input${i === 1 ? '.snip-box-on' : ''}`, b)))))),
  firstSetup: () => h('div.snip.snip-first', { 'aria-hidden': 'true' },
    h('span.btn.secondary.block', 'Habit reminders'), h('span.btn.secondary.block', 'Workouts'), h('span.btn.secondary.block', 'Week start'), h('span.btn.secondary.block', 'Appearance')),
  statsTab: () => h('div.snip.snip-stats', { 'aria-hidden': 'true' },
    h('div.snip-seg', ['Overview', 'Habits', 'Workouts', 'Journal'].map((t, i) => h(`span${i === 0 ? '.on' : ''}`, t))),
    h('div.snip-tiles', h('div.snip-tile.grow', h('b', '82%'), h('small', 'Habits')), h('div.snip-tile', h('b', '12'), h('small', 'Workouts')), h('div.snip-tile', h('b', '21/30'), h('small', 'Journal')))),
  woTiles: () => h('div.snip.snip-wo', { 'aria-hidden': 'true' },
    h('div.snip-seg', ['Barbell', 'Bodyweight', 'Cardio'].map((t, i) => h(`span${i === 0 ? '.on' : ''}`, t))),
    h('div.snip-grid', [['Squat', '235 lbs · 3×5'], ['Bench press', '185 lbs · 3×5'], ['Deadlift', '315 lbs · 1×5'], ['Press', '115 lbs · 3×5']].map(([a, b]) => h('div.snip-tile', h('b', a), h('small', b))))),
  prTabs: () => h('div.snip.snip-wo', { 'aria-hidden': 'true' },
    h('div.snip-seg', ['Barbell', 'Bodyweight', 'Cardio'].map((t, i) => h(`span${i === 0 ? '.on' : ''}`, t))),
    h('div.card', [['Squat', '235', '275'], ['Bench', '185', '215']].map(([n, a, b]) => h('div.snip-prrow', h('span.snip-grip', '⋮⋮'), h('b', n), h('span', a), h('span', b))))),
  implements: () => h('div.snip.snip-wo', { 'aria-hidden': 'true' },
    h('div.snip-seg', ['Barbell', 'Dumbbell', 'Kettlebell', 'Machine'].map((t, i) => h(`span${i === 1 ? '.on' : ''}`, t))),
    h('div.snip-grid', [['Curl', '30 lbs · 3×10'], ['Row', '60 lbs · 3×8'], ['Swing', '53 lbs · 3×15'], ['Leg press', '270 lbs · 3×10']].map(([a, b]) => h('div.snip-tile', h('b', a), h('small', b))))),
  prSlam: () => h('div.snip.snip-wo.snip-slam', { 'aria-hidden': 'true' },
    h('div.snip-bar', h('i.snip-plate.p1'), h('i.snip-plate.p2'), h('i.snip-plate.p3')), h('span.snip-pr', 'PR')),
  failedLift: () => h('div.snip.snip-wo', { 'aria-hidden': 'true' },
    h('div.card', h('div.set-row', h('span.set-label', 'Completed all reps'), h('span.switch', { 'aria-checked': 'false' }, h('span.knob'))),
      h('div.inline-form', h('span.input', '245'), h('span.rec-x', '×'), h('span.input', '3 of 5')))),
  startWorkout: () => h('div.snip.snip-wo', { 'aria-hidden': 'true' },
    h('div.snip-timer', '12:48'), h('div.snip-bar', h('i.snip-plate.p1'), h('i.snip-plate.p2'), h('i.snip-plate.p3')),
    h('div.snip-seg', h('span.on', 'Warm-up 3 of 5'), h('span', '180 lbs'))),
  oneNext: () => h('div.snip.snip-wo.snip-one', { 'aria-hidden': 'true' },
    h('div.snip-board',
      h('div.snip-bcell', h('small', 'SET'), h('span.snip-swap', h('b.snip-a', '1'), h('b.snip-b', '2')), h('small', 'of 3')),
      h('div.snip-bcell', h('small', 'WEIGHT'), h('b', '235')),
      h('div.snip-bcell', h('small', 'REPS'), h('b', '5'))),
    h('div.snip-next', 'Next set ›')),
  setTimes: () => h('div.snip.snip-wo.snip-times', { 'aria-hidden': 'true' },
    h('div.snip-split', 'Set 2 · 0:', h('span.snip-swap.snip-sec', h('b.snip-a', '14'), h('b.snip-b', '15'))),
    h('div.snip-hrow', h('b', 'Squat'), h('small', '235 lbs · 3 × 5'), h('small.snip-t', 'Warm-ups 0:42 · 0:38 · Sets 1:10 · 1:25 · Total 4:55'))),
  historySwitch: () => h('div.snip.snip-wo.snip-hist', { 'aria-hidden': 'true' },
    h('div.snip-seg', h('span', 'Exercises'), h('span.on', 'History')),
    h('div.snip-mhead', 'Dec 2026'),
    ['Squat · 235 lbs', 'Run · 3 mi'].map((t) => h('div.snip-hrow.snip-in', h('b', t))),
    h('div.snip-mhead', 'Nov 2026'),
    h('div.snip-hrow.snip-in.d2', h('b', 'Deadlift · 315 lbs'))),
  prayers: () => h('div.snip.snip-prayers', { 'aria-hidden': 'true' },
    h('div.snip-in', habitRow('🙏', 'Morning prayer', 'by 9:00 AM', h('span.habit-check'), '#8b5cf6')),
    h('div.snip-in.d2', habitRow('🌙', 'Evening prayer', 'by 11:59 PM', h('span.habit-check'), '#6366f1'))),
};

const cardArt = (it) => (it.snip && SNIPS[it.snip] ? SNIPS[it.snip]() : h('div.snip.snip-icon', { 'aria-hidden': 'true' }, icon('sparkles', { size: 40 })));

/**
 * The release the tour is about: the current version's release when it has items marked `tour: true`; for a fix-only
 * patch release (e.g. 1.31.1) the newest toured release of the same line (1.31.x), so a device that skipped straight
 * to the patch still gets that tour and Replay tour keeps working; else null.
 */
export const tourItems = (r) => (r ? r.items.filter((it) => it.tour) : []);
const vparts = (v) => String(v || '').split('.').map((n) => parseInt(n, 10) || 0);
const vcmp = (a, b) => { const x = vparts(a), y = vparts(b); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };
const sameLine = (a, b) => { const x = vparts(a), y = vparts(b); return x[0] === y[0] && x[1] === y[1]; };
export const tourRelease = () => RELEASES.find((r) => sameLine(r.version, APP_VERSION) && vcmp(r.version, APP_VERSION) <= 0 && tourItems(r).length) || null;

/** The What's new tour for one release: swipeable cards (one per item, then the fixes), skippable. */
export function showWhatsNewTour(release = tourRelease(), { onClose = null } = {}) {
  if (!release || !tourItems(release).length || document.querySelector('.onboarding')) return;
  const prevFocus = document.activeElement;
  const cards = tourItems(release).map((it) => ({ badge: KINDS[it.kind] || 'New', badgeKind: it.kind, art: cardArt(it), title: it.title, text: it.text }));
  const track = h('div.ob-track', { tabindex: '-1' });
  const dots = h('div.ob-dots', { role: 'tablist', 'aria-label': 'Tour steps' });
  cards.forEach((c, i) => {
    track.append(h('section.ob-slide.wn-card', { 'aria-roledescription': 'slide', 'aria-label': `${i + 1} of ${cards.length}` },
      h('span.wn-badge', { class: 'k-' + c.badgeKind }, c.badge),
      c.art,
      h('h2.ob-title', c.title),
      c.text ? h('p.ob-text', c.text) : null,
      c.list ? h('ul.wn-fixes', c.list.map((f) => h('li', f))) : null));
    dots.append(h('button.ob-dot', { type: 'button', role: 'tab', 'aria-label': `Go to card ${i + 1}`, onclick: () => goTo(i) }));
  });
  const current = () => Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
  const goTo = (i) => track.scrollTo({ left: i * track.clientWidth, behavior: reducedMotion() ? 'auto' : 'smooth' });
  const next = h('button.btn.primary.ob-next', { type: 'button', onclick: () => (current() < cards.length - 1 ? goTo(current() + 1) : close()) }, 'Next');
  const skip = h('button.btn.ghost.ob-skip', { type: 'button', onclick: () => close() }, 'Skip');
  const root = h('div.onboarding.ob-whatsnew', { role: 'dialog', 'aria-modal': 'true', 'aria-label': `What’s new in ${release.version}` },
    h('div.ob-panel',
      h('div.ob-top', h('span.ob-brand', icon('sparkles', { size: 16 }), `What’s new in ${release.version}`), skip),
      track,
      h('div.ob-foot', dots, next)));
  function sync() {
    const c = current();
    [...dots.children].forEach((d, i) => d.setAttribute('aria-selected', String(i === c)));
    next.textContent = c === cards.length - 1 ? 'Done' : 'Next';
    [...track.children].forEach((s, i) => s.classList.toggle('active', i === c)); // snips restart their animation when shown
  }
  track.addEventListener('scroll', () => requestAnimationFrame(sync), { passive: true });
  function onKey(e) {
    if (e.key === 'Tab') {
      const f = [...root.querySelectorAll('button')].filter((x) => x.offsetParent !== null);
      const first = f[0], last = f[f.length - 1];
      if (!root.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      return;
    }
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight') goTo(Math.min(cards.length - 1, current() + 1));
    if (e.key === 'ArrowLeft') goTo(Math.max(0, current() - 1));
  }
  document.addEventListener('keydown', onKey);
  const behind = [...document.querySelectorAll('body > .app, body > .fab, body > .skip-link, body > #toasts')];
  behind.forEach((el) => el.setAttribute('inert', ''));
  function close() {
    behind.forEach((el) => el.removeAttribute('inert'));
    document.removeEventListener('keydown', onKey);
    root.classList.remove('show');
    setTimeout(() => root.remove(), 250);
    if (prevFocus && document.contains(prevFocus)) prevFocus.focus?.();
    onClose?.();
  }
  document.body.append(root);
  requestAnimationFrame(() => { root.classList.add('show'); sync(); next.focus(); });
}

/** The tour replayed by hand: the current release's tour pages, then the kept ones (TOUR_KEEP). Null when there are none. */
export function replayTour() {
  const cur = tourRelease();
  const kept = RELEASES.filter((r) => TOUR_KEEP.includes(r.version) && r !== cur);
  const items = [...tourItems(cur), ...kept.flatMap(tourItems)];
  return items.length ? { ...(cur || kept[0]), items } : null;
}

/** Settings › What's new: every release's text, newest first, plus Replay tour. */
export function openReleaseNotes() {
  const entry = (r) => h('section.wn-rel',
    h('h3.wn-rel-title', r.label || `Version ${r.version}`, r.date ? h('span.wn-rel-date', fmtDateShort(r.date)) : null),
    r.summary ? h('p.wn-rel-text', r.summary) : null,
    r.items.length ? h('ul.wn-rel-list', r.items.map((it) => h('li', h('b', it.title), ' – ', it.text, h('span.wn-badge.small', { class: 'k-' + it.kind }, KINDS[it.kind] || 'New')))) : null,
    r.fixes.length ? h('div.wn-rel-fixes', h('p.wn-rel-sub', 'Fixes'), h('ul.wn-rel-list', r.fixes.map((f) => h('li', f)))) : null);
  const tour = replayTour();
  const sheet = openSheet({
    title: 'What’s new', cls: 'wn-sheet',
    content: h('div.wn-notes', RELEASES.map(entry)),
    footer: tour ? h('button.btn.primary.block', { type: 'button', onclick: () => { sheet.close(); setTimeout(() => showWhatsNewTour(tour), 300); } }, icon('sparkles', { size: 18 }), 'Replay tour') : null,
  });
  return sheet;
}

// ---- Automatic showing: once per device after an update ----
const readSeen = () => { try { return localStorage.getItem(SEEN_KEY); } catch { return null; } };
const writeSeen = (v) => { try { localStorage.setItem(SEEN_KEY, v); } catch { /* ignore */ } };

/**
 * Called once at app start. A brand-new install (onboarding not done) just records the version, silently.
 * An update shows the tour once the app is idle (no welcome tour, sign-in/setup gate or sheet open), then records it.
 * Browser automation (navigator.webdriver) skips it unless localStorage `dailyTracker:whatsNewTest` is set, so
 * older test suites that seed data without the key are not covered by the tour.
 */
export function initWhatsNew() {
  if (readSeen() === APP_VERSION) return;
  if (!getState().settings.onboarded) { if (readSeen() === null) writeSeen(APP_VERSION); return; }
  const tour = tourRelease();
  const seen = readSeen();
  if (!tour || (seen && vcmp(seen, tour.version) >= 0)) { writeSeen(APP_VERSION); return; } // that tour was already seen (e.g. 1.31.0 → 1.31.1)
  try { if (navigator.webdriver && !localStorage.getItem('dailyTracker:whatsNewTest')) return; } catch { /* ignore */ }
  const tick = () => {
    if (readSeen() === APP_VERSION) return;
    if (!getState().settings.onboarded) { writeSeen(APP_VERSION); return; } // reset/sign-in flow in between: treat as fresh
    if (document.querySelector('.onboarding') || isSheetOpen() || document.hidden || document.querySelector('.counter-pad') || document.body.classList.contains('aw-open')) { setTimeout(tick, 1000); return; }
    writeSeen(APP_VERSION);
    showWhatsNewTour(tour);
  };
  setTimeout(tick, 1200);
}
