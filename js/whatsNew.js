// What's new: newest release on top, keep 10. { version, date, items: [{ kind: 'feature'|'change'|'look', title, text }], fixes: [] }
// Shown only from Settings; updates apply quietly with no banner (user, 2026-12-16).
import { h, openSheet } from './ui.js';
import { fmtDateShort } from './dates.js';

export const RELEASES = [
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
  { version: '3.18.0', date: '2026-12-16',
    items: [
      { kind: 'feature', title: 'Photos for task pictures', text: 'A task’s picture can now be a photo or a Genmoji, just like a habit’s. When you add or edit a task, tap Change next to Picture, then Choose photo… or paste one in. You can scale or rotate it, or tap Remove photo to go back to an emoji. Owners can give household tasks a photo too.' },
    ],
    fixes: [] },
  { version: '3.17.0', date: '2026-12-15',
    items: [
      { kind: 'feature', title: 'Picture and color for every task', text: 'When you add or edit a task, tap Change next to Picture to pick its emoji and its background color. Owners can do this for household tasks too: a task with its own picture shows it with the household picture as a small badge, and one without keeps showing the household picture. On a repeating task, the change shows on every day.' },
    ],
    fixes: ['Editing a household habit now keeps the icon you pick. Before, it went back to a check mark when you saved.'] },
  { version: '3.16.0', date: '2026-12-15',
    items: [
      { kind: 'look', title: 'One line for whose turn it is', text: 'On a household task that people take turns on, the row now shows one line: the turns symbol, the picture of the person whose turn it is, and “Maddie’s turn.” The separate picture and name above it are gone.' },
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
