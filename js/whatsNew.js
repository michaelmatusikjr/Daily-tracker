// What's new: newest release on top, keep 10. { version, date, items: [{ kind: 'feature'|'change'|'look', title, text }], fixes: [] }
// Shown only from Settings; updates apply quietly with no banner (user, 2026-12-16).
import { h, openSheet } from './ui.js';
import { fmtDateShort } from './dates.js';

export const RELEASES = [
  { version: '3.34.0', date: '2026-12-21',
    items: [
      { kind: 'change', title: 'Tap the last rep you finished', text: 'When you finish a workout and tap No, tap the last rep you finished: it and every rep before it stay filled, and every rep after it is marked missed. Tap the last filled rep again to mark it missed too.' },
    ],
    fixes: [] },
  { version: '3.33.0', date: '2026-12-21',
    items: [
      { kind: 'change', title: 'Household tasks stay until the next one is due', text: 'A repeating household task that isn’t done on its day now stays on Today in the From earlier card, with its date, until the next one is due. Checking it off there counts for the day it was due. Once the next one is due, the earlier one shows as missed on its day. It works the same in All, Mine and Household, and on another person’s day.' },
    ],
    fixes: [] },
  { version: '3.32.1', date: '2026-12-21',
    items: [],
    fixes: ['When an owner hands a household task to someone from now on, that person now gets a notification too. Before, only the person it came from was told.'] },
  { version: '3.32.0', date: '2026-12-21',
    items: [
      { kind: 'change', title: 'Finishing a workout is one question', text: 'Complete workout now asks only “Did you finish all 25 reps?” Yes saves the workout right away. No shows one dot for each rep, all filled in; tap the reps you missed, then Save workout. Sets you never started are already empty. The log form no longer opens when you finish.' },
    ],
    fixes: [] },
  { version: '3.31.0', date: '2026-12-21',
    items: [
      { kind: 'feature', title: 'Hand off a repeating task for a day or a while', text: 'When a repeating household task belongs to one person, Hand off now asks For how long: just the day you opened it from, for a while, or from now on. The other days stay with that person. Take-turns tasks work as before.' },
    ],
    fixes: [] },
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
