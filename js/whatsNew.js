// What's new: newest release on top, keep 10. { version, date, items: [{ kind: 'feature'|'change'|'look', title, text }], fixes: [] }
// Shown only from Settings; updates apply quietly with no banner (user, 2026-12-16).
import { h, openSheet } from './ui.js';
import { fmtDateShort } from './dates.js';

export const RELEASES = [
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
  { version: '3.22.1', date: '2026-12-18',
    items: [],
    fixes: ['Tapping the sleep reminder now opens one “How did you sleep?” sheet. Before, the morning check-in could open too, so two sheets showed one on top of the other.'] },
  { version: '3.22.0', date: '2026-12-17',
    items: [
      { kind: 'change', title: 'Past-due notices: the person first, owners 15 minutes later', text: 'When a household task with a time is past due, the person who has to do it is now told right at its time. Owners who follow the task hear about it 15 minutes later, and only if it still isn’t done. Tasks assigned to just one person now send that person a past-due notice too. If your own reminder for the task already goes off at its time, you get just that one.' },
    ],
    fixes: [] },
  { version: '3.21.0', date: '2026-12-17',
    items: [
      { kind: 'feature', title: 'All, Mine and Household on someone else’s day', text: 'When an owner opens another person’s day, the All, Mine and Household chips are there too, counted from that person’s side: Mine is their own tasks and the household tasks that are theirs today. Another owner’s day now lists every household task, the way it looks on their own phone. The chip you pick there is remembered on its own, so it never changes the one on your own Today.' },
    ],
    fixes: [] },
  { version: '3.20.3', date: '2026-12-16',
    items: [
      { kind: 'change', title: 'Quiet updates', text: 'The app now updates in the background without showing a What’s new message. You can still read about each update in Settings › What’s new.' },
    ],
    fixes: [] },
  { version: '3.20.2', date: '2026-12-16',
    items: [
      { kind: 'look', title: 'More room for workout numbers', text: 'The set, weight and reps row has more space above, below and between its columns, and the weight column is a little wider. Weights like 142.5 keep “lbs” on the same line; when the weight is that long, all three numbers get a bit smaller together so they still match.' },
    ],
    fixes: [] },
  { version: '3.20.1', date: '2026-12-16',
    items: [
      { kind: 'look', title: 'Workout numbers line up', text: 'While you lift, the set, weight and reps numbers are now the same size and sit level with each other, with their labels lined up above.' },
    ],
    fixes: [] },
  { version: '3.20.0', date: '2026-12-16',
    items: [
      { kind: 'feature', title: 'See your tasks, the household’s, or both', text: 'In a household, Today now has three chips under the week: All, Mine and Household. Mine shows your own tasks and habits plus household tasks that are yours today: assigned to you, your turn, or ones anyone can do. Household shows every household task, yours included. Each chip shows how many are still left today, and the app remembers your choice.' },
    ],
    fixes: [] },
  { version: '3.19.0', date: '2026-12-16',
    items: [
      { kind: 'feature', title: 'End date for repeating tasks', text: 'When you add or edit a repeating task, pick an End date under Repeat. It’s the last day the task can show: a task that repeats on Mondays with an end date on a Friday shows for the last time on the Monday before, and the form names that day. Leave it blank and the task keeps repeating. On a times-a-week task, the end date runs to the Saturday of that week, so the last week is a whole one. Your past check-offs stay. Owners can set one on household tasks too.' },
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
