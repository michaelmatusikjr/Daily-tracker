// What's new: newest release on top, keep 10. { version, date, items: [{ kind: 'feature'|'change'|'look', title, text }], fixes: [] }
// Shown only from Settings; updates apply quietly with no banner (user, 2026-12-16).
import { h, openSheet } from './ui.js';
import { fmtDateShort } from './dates.js';

export const RELEASES = [
  { version: '4.43.0', date: '2027-01-01',
    items: [{ kind: 'feature', title: 'Completed tasks in the Guide', text: 'House and each person’s day list what the others finished today and yesterday. Tap a task for its details, Say thank you or Mark incomplete.' },
      { kind: 'change', title: 'Notifications while the app is open', text: 'The app now shows a message with an Open button for a new notification, for when the phone doesn’t pass your tap on.' }],
    fixes: ['Tapping a notification opens its task more reliably when the app is already open.'] },
  { version: '4.42.2', date: '2027-01-01',
    items: [],
    fixes: ['When you make a household habit only yours, the others keep their past days with it, on Today and in Stats.'] },
  { version: '4.42.1', date: '2026-12-31',
    items: [],
    fixes: ['A task done early and unchecked later goes back to the day it was due.', 'Someone taken off a household habit keeps their past days on Today and in Stats, and they no longer show as done by whoever took over.', 'A times-a-week habit is no longer late once its week is done, and a household one leaves the Guide’s list.', 'A household habit with several times a day shows the next time once one is done.', 'A copy of a finished task is for today, or its own day if that is still ahead.', 'A habit you share keeps all its past check-offs after you rename it or take it back.', 'A week that runs into a new month or year counts once, where it starts.', 'Long task names under From earlier have the whole line.'] },
  { version: '4.42.0', date: '2026-12-31',
    items: [{ kind: 'feature', title: 'Last month and Last year in Stats', text: 'The period menu in Stats has both, so the month and the year that just ended stay one tap away.' }],
    fixes: ['Someone taken off a household habit and put back keeps their earlier days, missed ones too. The days in between don’t count.', 'A task done late in the evening keeps its day after you travel to another time zone.', 'Sleep vs your day counts household habits.', 'Linked to workouts shows only on habits it works for.', 'Near a record says how many days it takes to beat your best, not to tie it.', 'Stats and the Guide show the same change in habits.'] },
  { version: '4.41.0', date: '2026-12-31',
    items: [{ kind: 'feature', title: 'Who did it and who missed it', text: 'A shared task’s history, in Stats and in the Guide, has a line for each person with how many times they did it and missed it. Tap a person to see only theirs.' }],
    fixes: ['A task you shared, or took back from the household, no longer counts its past days twice.', 'Household habits count from each person’s own first day, and a habit you shared keeps its earlier missed days.', 'Habit tips count household habits.', 'A day you move or hand off stays in its task’s history.', 'A one-time task finished late says Done on its card, and can be marked not done there.', 'A household task done late in the evening stays on its day in another time zone, for check-offs from now on.'] },
  { version: '4.40.0', date: '2026-12-31',
    items: [
      { kind: 'feature', title: 'A history for every task', text: 'Stats, and Progress in the Guide, open on your tasks. Each one shows how often it was done and missed. Tap it for every time it was assigned: the day, who did it, and if it was done, late or missed. Tap a line for that day’s details. Filter by person and by missed, late or done, or switch to By day.' },
      { kind: 'feature', title: 'Times-a-week tasks, week by week', text: 'A task set to a number of times a week shows how many weeks hit the number, and each week’s count.' },
      { kind: 'feature', title: 'Habit progress for each person', text: 'Everyone sees their own habits, with the household ones counted in. Owners can also look at each member’s habits, only to look.' },
      { kind: 'change', title: 'Stats has three tabs', text: 'Tasks, Habits and More, where workouts and sleep are. One period applies to all of them, 30 days to start. Household history moved here from Settings, and the Pitched in and Shared tasks cards are gone.' }],
    fixes: ['Household tasks nobody did now count as missed.', 'Household habits count as habits, no longer as tasks, so past numbers can change.', 'A deleted household task keeps its name in the history, from now on.', 'Long tips in Stats no longer run under the arrow.'] },
  { version: '4.39.0', date: '2026-12-31',
    items: [{ kind: 'feature', title: 'Household tasks from an earlier day', text: 'In the Guide, tap the date and pick a day, then switch between Mine and Household. Household lists everyone’s household tasks from that day: what wasn’t done, and what was done and by whom. Tap one to see it or mark it complete.' }],
    fixes: [] },
  { version: '4.38.2', date: '2026-12-31',
    items: [{ kind: 'change', title: 'Guide: House opens a person’s day', text: 'For owners, tapping someone in House goes right to their day, with no screen in between. Needs attention is a shortcut there, and their household settings are under More.' }],
    fixes: ['Guide: a late habit no longer shows as late when you look at someone else’s day.'] },
  { version: '4.38.1', date: '2026-12-31',
    items: [],
    fixes: ['Guide: your own picture shows next to your tasks when a list also has other people’s, such as Coming up for everyone and Find, and on the card of a household task that is yours. A task that several people share shows the household’s picture.'] },
  { version: '4.38.0', date: '2026-12-31',
    items: [{ kind: 'feature', title: 'Details from a notification', text: 'Tap a notification about a household member’s task to see who completed it and when, with the task’s other details. From there you can say thank you or mark it incomplete. In the Guide, the card has the same.' }],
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
