// What's new: newest release on top, keep 10. { version, date, items: [{ kind: 'feature'|'change'|'look', title, text }], fixes: [] }
// Shown only from Settings; updates apply quietly with no banner (user, 2026-12-16).
import { h, openSheet } from './ui.js';
import { fmtDateShort } from './dates.js';

export const RELEASES = [
  { version: '3.30.0', date: '2026-12-21',
    items: [
      { kind: 'change', title: 'Repeating tasks stay until the next one is due', text: 'If you don’t finish a repeating task on its day, it now stays on Today in the From earlier card, with its date, until the next one is due. Checking it off there counts as done late. Once the next one is due, the earlier one counts as missed. This works the same for tasks someone hands to you. Times-a-week tasks keep their own rules.' },
      { kind: 'change', title: 'Repeating tasks are done on their own days', text: 'Repeating tasks no longer show in Future tasks to finish early. “Must be done on this day” is now only offered for one-time tasks, since repeating tasks always work that way.' },
    ],
    fixes: [] },
  { version: '3.29.1', date: '2026-12-21',
    items: [
      { kind: 'change', title: 'Simpler Assign to', text: 'A new task is for just you. Tap Someone else to open a list of everyone in the household and tick who it’s for, one person or several. Under the list are two switches: Everyone gets their own task, and Take turns. Both start off, which means any one of the people ticked can check it off. Only one switch can be on at a time.' },
      { kind: 'change', title: 'Automatic task pictures', text: 'A new task always gets its picture from its title. The list of suggested emojis is gone. Under Change you can still type your own emoji or add a photo or Genmoji, and go back to the automatic one.' },
    ],
    fixes: ['A stray “null” no longer shows under the Household task switch when it’s off.'] },
  { version: '3.29.0', date: '2026-12-21',
    items: [
      { kind: 'look', title: 'New workout screen layout', text: 'The set now shows in one colored card, “Workout set 2 of 5”, with the reps and weight as “5 × 225”. The two timers sit side by side in their own tiles, and the set timer shows your last rest. Pause is a big square button right beside Next set, and Return to app is at the top. The Skip to work sets button is gone: tap Next set to move through warm-ups.' },
    ],
    fixes: [] },
  { version: '3.28.0', date: '2026-12-21',
    items: [
      { kind: 'feature', title: 'Hand off from anywhere', text: 'Owners can now hand off any household task from its menu or its details sheet, including from Settings › Household › Habits & Tasks. When the task belongs to several people, you pick whose part first. Members can hand off their household tasks too.' },
      { kind: 'change', title: 'An owner approves members’ hand-offs', text: 'When a member hands off a task or asks someone else to do one, every owner gets a notification and one owner’s Approve is enough. The person it goes to sees it once it’s approved. Up for grabs works as before.' },
      { kind: 'feature', title: 'Set someone else as away', text: 'Owners can set another person as away in Settings › Household › that person: pick the dates, then skip, move or hand off each of their tasks on those days. They get a notification, and they can end it with I’m back.' },
    ],
    fixes: [] },
  { version: '3.27.0', date: '2026-12-21',
    items: [
      { kind: 'change', title: 'Sign in with Google only', text: 'Everyone in your household now has Google linked, so Google is the one way to sign in. The sign-in screen is a single Continue with Google button. Passwords and passkeys (Face ID) no longer sign in, and the password settings are gone. When the app needs to check it’s you, like before deleting the household, you continue with Google. Devices that are already signed in stay signed in.' },
    ],
    fixes: [] },
  { version: '3.26.0', date: '2026-12-21',
    items: [
      { kind: 'look', title: 'Bigger workout timers and Next button', text: 'The workout timer and the set timer now sit side by side under the exercise name, both 50% bigger, and the Next set button is 50% taller. The barbell picture shrinks to make room.' },
      { kind: 'change', title: 'Pause stops the timers', text: 'Pause workout now stops both timers until you tap Resume workout. To leave the workout running, tap Return to app without pausing. Closing the app never pauses a workout.' },
      { kind: 'look', title: 'Set header and one reps line', text: 'Each set now shows a colored header, “Workout set 2 of 5”, in a color from your accent’s color triad, and one line under it, such as “5 reps at 225 lbs”.' },
      { kind: 'feature', title: 'Rest time worked out for you', text: 'When you tap Next set or Complete workout, the app works out your rest as the set timer minus about 10 seconds a rep. The last rest shows under the timers, and each set’s rest shows in the workout history.' },
    ],
    fixes: [] },
  { version: '3.25.0', date: '2026-12-21',
    items: [
      { kind: 'change', title: 'Late check-offs name the day', text: 'When someone checks off a task or habit for an earlier day, the notification owners get now says which day it counts for, like “Completed by Max for Sat, Dec 20”. Habits checked off for yesterday or the day before now send that notification too.' },
    ],
    fixes: [] },
  { version: '3.24.1', date: '2026-12-19',
    items: [],
    fixes: ['Reminders that arrive with the app closed now show their real text even when the phone can’t unlock it. Before, a reminder could say only “Reminder: Open Daily Tracker to see it”. The app now keeps a copy of your reminder texts on this phone to fall back on.'] },
  { version: '3.24.0', date: '2026-12-18',
    items: [
      { kind: 'change', title: 'Move household tasks in Anytime', text: 'Household tasks in the Anytime list now have a drag handle, so you can put them anywhere among your own anytime tasks and habits, in All, Mine and Household. The order is yours: moving a household task never changes where it sits for anyone else in the household. On someone else’s day, household tasks stay where they are.' },
    ],
    fixes: [] },
  { version: '3.23.0', date: '2026-12-18',
    items: [
      { kind: 'feature', title: 'Start the week on Monday', text: 'Owners can now pick Sunday or Monday in Settings › Household › Week starts on. It applies to everyone in the household: Stats, times-a-week counts and their dots, catch-up warnings and reminders, and the daily task lists. Past weeks regroup too, so all your history lines up with the new start day. Nothing you checked off changes; it’s only counted in a different week.' },
    ],
    fixes: [] },
];

const KINDS = { feature: 'New', change: 'Changed', look: 'New look' };
const entry = (r) => h('section.wn-rel',
  h('h3.wn-rel-title', r.label || `Version ${r.version}`, r.date ? h('span.wn-rel-date', fmtDateShort(r.date)) : null),
  r.summary ? h('p.wn-rel-text', r.summary) : null,
  r.items.length ? h('ul.wn-rel-list', r.items.map((it) => h('li', h('b', it.title), ' – ', it.text, h('span.wn-badge.small', { class: 'k-' + it.kind }, KINDS[it.kind] || 'New')))) : null,
  r.fixes.length ? h('div.wn-rel-fixes', h('p.wn-rel-sub', 'Fixes'), h('ul.wn-rel-list', r.fixes.map((f) => h('li', f)))) : null);

export function openReleaseNotes() {
  return openSheet({ title: 'What’s new', cls: 'wn-sheet', content: h('div.wn-notes', RELEASES.map(entry)) });
}
