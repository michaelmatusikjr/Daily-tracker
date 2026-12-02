// What's new: the release list (data), the snip builders (small animated illustrations) and the tour.
//
// ============ HOW TO ADD A RELEASE (do this in every release; it is only a data edit) ============
// 1. Add a new object at the TOP of RELEASES below (newest first):
//      { version: '1.21.0', date: '2026-12-05',
//        items: [ { kind: 'feature', title: 'Short title', text: 'One plain sentence, no jargon.', snip: 'holdPad' } ],
//        fixes: [ 'Plain-words bug fix.', 'Another fix.' ] }
//    - kind is 'feature' (brand new), 'change' (works differently now), 'look' (new look) or 'recap' ("Recently added": a feature from an earlier
//      release shown again). Label shown automatically.
//    - snip is optional: the id of a builder in SNIPS (see below). No snip = card with an icon only.
//    - demo is optional: the id of a page in js/demos.js. The viewer then shows Tooz acting it out on a practice copy of the app
//      (demo.html), and Settings › What's new gets a "Show me" button for the item. See .claude/skills/tooz-walkthrough/.
//    - items may be [] and fixes may be [] (a release with neither is silent: no tour, notes still listed).
//    - Only the NEWEST release is toured automatically; older ones stay as text in Settings > What's new.
// 2. Need a new illustration? Add one function to SNIPS: it returns a DOM element built with h(), using the
//    app's own classes (.habit-row, .emoji-bubble, .habit-check ...) and `--c` for colours (never hard-coded
//    colours, so light/dark and the accent follow). Put its keyframes in css/styles.css under "What's new snips",
//    and make them stop under `@media (prefers-reduced-motion: reduce)` (show the final state instead).
// 3. Bump VERSION in sw.js and APP_VERSION in js/store.js as usual. The tour shows once per device when
//    APP_VERSION is newer than the version stored in localStorage `dailyTracker:whatsNewSeen`.
// =======================================================================================================
import { ls } from './demo.js';
import { h, openSheet, reducedMotion, isSheetOpen } from './ui.js';
import { icon } from './icons.js';
import { APP_VERSION, getState } from './store.js';
import { fmtDateShort } from './dates.js';
import { biometric } from './platform.js';

export const RELEASES = [
  { version: '1.27.0', date: '2026-12-01',
    items: [
      { kind: 'change', title: 'What’s new, shown for real', text: 'Tooz now acts each new thing out on a practice copy of the app. His taps and swipes really work, but nothing of yours changes.', snip: 'tooz', demo: 'intro' },
      { kind: 'recap', title: 'Swipe a row', text: 'Swipe a task or habit sideways to find its buttons, like Complete and Details. You choose them in Settings.', demo: 'swipe' },
      { kind: 'recap', title: 'Counted habits: press and hold', text: 'Press and hold a counted habit, like Water, for a small pad with − and +. Handy for logging several at once.', demo: 'hold' },
      { kind: 'recap', title: 'Missed and completed', text: 'Finished and missed items move into one tidy section on Today, so what is left is what is still to do.', demo: 'missed' },
      { kind: 'recap', title: 'Bible reading plans', text: 'Give a habit like Bible reading a plan such as M’Cheyne. Tick each chapter as you read it and see how many days ahead or behind you are.', demo: 'bible' },
      { kind: 'recap', title: 'Sleep tracking', text: 'Turn it on in Settings and the app asks “How did you sleep?” each morning. Journal Stats shows your last 14 days.', demo: 'sleep' },
    ],
    fixes: [
      'The Meet Tooz demo no longer takes over your own screen: it runs on the practice copy.',
    ] },
  { version: '1.26.0', date: '2026-12-01',
    items: [
      { kind: 'feature', title: 'Meet Tooz', text: 'Tooz the bear, an animated guide, will now show you new things as they arrive.', snip: 'tooz' },
    ],
    fixes: [] },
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
      'Weather for your current location works again when the main weather service is overloaded: in the US the app now falls back to the National Weather Service.',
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
      { kind: 'look', title: 'Settings in categories', text: 'Settings is now a short list: General, Today & tasks, Reminders, Weather, Workouts and more. Tap one to open its page. A small ⓘ next to the less obvious settings explains them.', snip: 'setCats' },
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

const KINDS = { feature: 'New', change: 'Changed', look: 'New look', recap: 'Recently added' };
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
    h('div.card.set-cat-list', [['Reminders', 'bell'], ['Weather', 'cloud'], ['Workouts', 'dumbbell']].map(([t, ic], i) => h(`div.set-cat.snip-cat${i === 0 ? '.on' : ''}`, h('span.set-cat-ic', icon(ic, { size: 18 })), h('span.set-text', h('span.set-label', t)), icon('chevronRight', { size: 18 }))))),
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
  workoutRecords: () => h('div.snip.snip-records', { 'aria-hidden': 'true' },
    h('div.card', ['1-rep max', '3×5 max', '5×5 max'].map((t, i) => h('div.set-pick', { 'aria-checked': i === 2 ? 'false' : 'true' }, h(`span.set-box${i === 2 ? '.snip-box-on' : ''}`, i === 2 ? null : icon('check', { size: 16 })), h('span.set-label', t))))),
  firstSetup: () => h('div.snip.snip-first', { 'aria-hidden': 'true' },
    h('span.btn.secondary.block', 'Habit reminders'), h('span.btn.secondary.block', 'Workouts'), h('span.btn.secondary.block', 'Week start'), h('span.btn.secondary.block', 'Appearance')),
  tooz: () => {
    const el = h('div.snip.snip-tooz', { 'aria-hidden': 'true' });
    import('../vendor/tooz/tooz.js').then(({ default: Tooz }) => {
      el.append(Tooz.portrait({ size: 110, pose: { armR: 140, eyes: 'happy', mouth: 'grin', blush: .6 } }));
    }).catch(() => { /* no Tooz (not cached yet): show nothing */ });
    return el;
  },
  prayers: () => h('div.snip.snip-prayers', { 'aria-hidden': 'true' },
    h('div.snip-in', habitRow('🙏', 'Morning prayer', 'by 9:00 AM', h('span.habit-check'), '#8b5cf6')),
    h('div.snip-in.d2', habitRow('🌙', 'Evening prayer', 'by 11:59 PM', h('span.habit-check'), '#6366f1'))),
};

const cardArt = (it) => (it.snip && SNIPS[it.snip] ? SNIPS[it.snip]() : h('div.snip.snip-icon', { 'aria-hidden': 'true' }, icon('sparkles', { size: 40 })));

/** The release the tour is about (newest with something to show), or null. */
export const tourRelease = () => RELEASES.find((r) => r.version === APP_VERSION && (r.items.length || r.fixes.length)) || null;

/** The pages of a release's viewer: one per item, then the bug fixes. */
function pagesOf(release) {
  const pages = release.items.map((it) => ({ badge: KINDS[it.kind] || 'New', badgeKind: it.kind, art: it.demo ? null : cardArt(it), title: it.title, text: it.text, demo: it.demo || null }));
  if (release.fixes.length) pages.push({ badge: 'Fixes', badgeKind: 'fixes', art: h('div.snip.snip-icon', { 'aria-hidden': 'true' }, icon('check', { size: 40 })), title: 'Bug fixes', list: release.fixes, demo: null });
  return pages;
}

/** Where the practice copy lives (relative, so the GitHub Pages sub-path works), with the person's theme and accent so it looks like their app. */
function demoUrl() {
  const u = new URL('demo.html', document.baseURI);
  const s = getState().settings;
  if (s.theme === 'light' || s.theme === 'dark') u.searchParams.set('theme', s.theme);
  if (s.accent) u.searchParams.set('accent', s.accent);
  if (s.accent === 'custom' && s.accentCustom) u.searchParams.set('custom', s.accentCustom);
  return u.href;
}

/**
 * The What's new viewer (a full-screen dialog): a page per feature (badge, title, one line) over one practice copy of the app
 * (demo.html in a single iframe) where Tooz acts the feature out for real. Skip closes everything; swipe (or Next) goes to the next
 * page; Replay plays the page again on a fresh copy. The iframe is covered by a swipe-catcher: the person never operates the copy,
 * their horizontal swipes page the viewer and taps do nothing. `at` is the page to open on (an index).
 */
export function showWhatsNewTour(release = tourRelease(), { onClose = null, at = 0 } = {}) {
  if (!release || document.querySelector('.onboarding')) return;
  const prevFocus = document.activeElement;
  const pages = pagesOf(release);
  if (!pages.length) return;
  const track = h('div.ob-track.wn-track', { tabindex: '-1' });
  const dots = h('div.ob-dots', { role: 'tablist', 'aria-label': 'Features' });
  pages.forEach((c, i) => {
    track.append(h(`section.ob-slide.wn-card${c.demo ? '' : '.wn-nodemo'}`, { 'aria-roledescription': 'slide', 'aria-label': `${i + 1} of ${pages.length}` },
      h('span.wn-badge', { class: 'k-' + c.badgeKind }, c.badge),
      c.art,
      h('h2.ob-title', c.title),
      c.text ? h('p.ob-text', c.text) : null,
      c.list ? h('ul.wn-fixes', c.list.map((f) => h('li', f))) : null));
    dots.append(h('button.ob-dot', { type: 'button', role: 'tab', 'aria-label': `Go to ${c.title}`, onclick: () => goTo(i) }));
  });
  const frame = h('iframe.wn-frame', { title: 'A practice copy of the app', tabindex: '-1', 'aria-hidden': 'true' });
  const catcher = h('div.wn-catcher', { 'aria-hidden': 'true' });
  const stage = h('div.wn-stage', frame, catcher);
  const count = h('span.wn-count', { 'aria-live': 'polite' });
  const next = h('button.btn.primary.ob-next', { type: 'button', onclick: () => (current() < pages.length - 1 ? goTo(current() + 1) : close()) }, 'Next');
  const replay = h('button.btn.ghost.small.wn-replay', { type: 'button', onclick: () => run(current()) }, icon('refresh', { size: 16 }), 'Replay');
  const skip = h('button.btn.ghost.ob-skip', { type: 'button', onclick: () => close() }, 'Skip');
  const root = h('div.onboarding.ob-whatsnew.wn-viewer', { role: 'dialog', 'aria-modal': 'true', 'aria-label': `What’s new in ${release.version}` },
    h('div.ob-panel',
      h('div.ob-top', h('span.ob-brand', icon('sparkles', { size: 16 }), `What’s new in ${release.version}`), count, skip),
      track, stage,
      h('div.ob-foot', dots, replay, next)));
  const current = () => Math.min(pages.length - 1, Math.max(0, Math.round(track.scrollLeft / Math.max(1, track.clientWidth))));
  const goTo = (i) => track.scrollTo({ left: Math.max(0, Math.min(pages.length - 1, i)) * track.clientWidth, behavior: reducedMotion() ? 'auto' : 'smooth' });

  // ---- the practice copy: reloaded and played again on every page ----
  let token = 0, shown = -1, closed = false, defs = null;
  const stopDemo = () => { try { frame.contentWindow?.__demo?.stop?.(); } catch { /* the copy is gone or still loading */ } };
  const loadFrame = () => new Promise((resolve) => {
    const done = () => { frame.removeEventListener('load', done); resolve(); };
    frame.addEventListener('load', done);
    if (frame.src && frame.contentWindow) { try { frame.contentWindow.location.replace(demoUrl()); return; } catch { /* fall through */ } }
    frame.src = demoUrl();
  });
  async function run(i) {
    const mine = ++token;
    stopDemo();
    shown = i;
    const pg = pages[i];
    root.classList.toggle('wn-nostage', !pg.demo);
    root.dataset.demo = pg.demo ? 'loading' : 'none';
    replay.hidden = !pg.demo;
    if (!pg.demo) return;
    try {
      defs = defs || (await import('./demos.js')).DEMOS;
      const def = defs[pg.demo];
      if (!def) return;
      await loadFrame();
      if (mine !== token || closed) return;
      const api = frame.contentWindow.__demo;
      await api.ready;
      if (mine !== token || closed) return;
      await def.setup?.(api);
      if (mine !== token || closed) return;
      root.dataset.demo = 'playing';
      await api.play(def.steps(api));
      if (mine === token) root.dataset.demo = 'done';
    } catch (e) {
      if (mine === token) root.dataset.demo = 'error';
      try { console.warn('What’s new demo:', e); } catch { /* ignore */ }
    }
  }

  function sync() {
    const c = current();
    [...dots.children].forEach((d, i) => d.setAttribute('aria-selected', String(i === c)));
    next.textContent = c === pages.length - 1 ? 'Done' : 'Next';
    count.textContent = `${c + 1} of ${pages.length}`;
    [...track.children].forEach((s, i) => s.classList.toggle('active', i === c)); // snips restart their animation when shown
  }
  // A page change starts that page's demo once the track has settled (a smooth scroll fires many events).
  let settle = 0;
  track.addEventListener('scroll', () => {
    requestAnimationFrame(sync);
    clearTimeout(settle);
    settle = setTimeout(() => { if (!closed && current() !== shown) run(current()); }, 140);
  }, { passive: true });

  // ---- swipe-catcher: horizontal swipes page the viewer, taps do nothing ----
  let sx = null, sy = 0;
  catcher.addEventListener('pointerdown', (e) => { sx = e.clientX; sy = e.clientY; });
  const endSwipe = (e) => {
    if (sx === null) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    sx = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.3) goTo(current() + (dx < 0 ? 1 : -1));
  };
  catcher.addEventListener('pointerup', endSwipe);
  catcher.addEventListener('pointercancel', () => { sx = null; });
  catcher.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); });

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
    if (e.key === 'ArrowRight') goTo(current() + 1);
    if (e.key === 'ArrowLeft') goTo(current() - 1);
  }
  document.addEventListener('keydown', onKey);
  const behind = [...document.querySelectorAll('body > .app, body > .fab, body > .skip-link, body > #toasts')];
  behind.forEach((el) => el.setAttribute('inert', ''));
  function close() {
    if (closed) return;
    closed = true; token++;
    clearTimeout(settle);
    stopDemo();
    behind.forEach((el) => el.removeAttribute('inert'));
    document.removeEventListener('keydown', onKey);
    root.classList.remove('show');
    setTimeout(() => root.remove(), 250);
    if (prevFocus && document.contains(prevFocus)) prevFocus.focus?.();
    onClose?.();
  }
  document.body.append(root);
  requestAnimationFrame(() => {
    root.classList.add('show');
    const start = Math.max(0, Math.min(pages.length - 1, at));
    track.scrollLeft = start * track.clientWidth;
    sync();
    next.focus();
    run(start);
  });
}

/** Settings › What's new: every release's text, newest first, plus Replay tour. */
export function openReleaseNotes() {
  const entry = (r) => h('section.wn-rel',
    h('h3.wn-rel-title', r.label || `Version ${r.version}`, r.date ? h('span.wn-rel-date', fmtDateShort(r.date)) : null),
    r.summary ? h('p.wn-rel-text', r.summary) : null,
    r.items.length ? h('ul.wn-rel-list', r.items.map((it, i) => h('li', h('b', it.title), ' – ', it.text, h('span.wn-badge.small', { class: 'k-' + it.kind }, KINDS[it.kind] || 'New'),
      it.demo ? h('button.btn.secondary.small.wn-showme', { type: 'button', onclick: () => { sheet.close(); setTimeout(() => showWhatsNewTour(r, { at: i }), 300); } }, icon('sparkles', { size: 16 }), 'Show me') : null))) : null,
    r.fixes.length ? h('div.wn-rel-fixes', h('p.wn-rel-sub', 'Fixes'), h('ul.wn-rel-list', r.fixes.map((f) => h('li', f)))) : null);
  const tour = tourRelease();
  const sheet = openSheet({
    title: 'What’s new', cls: 'wn-sheet',
    content: h('div.wn-notes', RELEASES.map(entry)),
    footer: tour ? h('button.btn.primary.block', { type: 'button', onclick: () => { sheet.close(); setTimeout(() => showWhatsNewTour(tour), 300); } }, icon('sparkles', { size: 18 }), 'Replay tour') : null,
  });
  return sheet;
}

// ---- Automatic showing: once per device after an update ----
const readSeen = () => { try { return ls.getItem(SEEN_KEY); } catch { return null; } };
const writeSeen = (v) => { try { ls.setItem(SEEN_KEY, v); } catch { /* ignore */ } };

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
  if (!tour) { writeSeen(APP_VERSION); return; }
  try { if (navigator.webdriver && !ls.getItem('dailyTracker:whatsNewTest')) return; } catch { /* ignore */ }
  const tick = () => {
    if (readSeen() === APP_VERSION) return;
    if (!getState().settings.onboarded) { writeSeen(APP_VERSION); return; } // reset/sign-in flow in between: treat as fresh
    if (document.querySelector('.onboarding') || isSheetOpen() || document.hidden || document.querySelector('.counter-pad')) { setTimeout(tick, 1000); return; }
    writeSeen(APP_VERSION);
    showWhatsNewTour(tour);
  };
  setTimeout(tick, 1200);
}
