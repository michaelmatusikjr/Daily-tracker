// What's new: newest release on top, keep 10. { version, date, items: [{ kind: 'feature'|'change'|'look', title, text }], fixes: [] }
// Shown only from Settings; updates apply quietly with no banner (user, 2026-12-16).
import { h, openSheet } from './ui.js';
import { fmtDateShort } from './dates.js';

export const RELEASES = [
  { version: '4.15.0', date: '2026-12-24',
    items: [
      { kind: 'feature', title: 'Guide: Coming up shows tasks, not dates', text: 'In the Guide, Coming up now asks whose upcoming tasks you want: yours, your household’s, or both together. Each list has every one-time task ahead and the next time of each repeating task, in order. Tap one to finish it early, move it or skip it. Look at one day still opens a single day.' },
      { kind: 'change', title: 'Guide: how to install the app', text: 'Install the app, under About in the Guide’s settings, now shows the steps in the Guide instead of opening the full app.' }],
    fixes: ['The notice about tomorrow’s list, and reading ahead in a Bible plan, no longer leave the Guide.'] },
  { version: '4.14.0', date: '2026-12-24',
    items: [
      { kind: 'feature', title: 'Guide: run the household', text: 'In the Guide, Settings › Household now does it all: invite and add people, change a role, reset a password, link Google, follow someone, put people in order, see household tasks and history, set the picture and the first day of the week, and leave or delete the household. The same questions and warnings come up as in the full app, and nothing changes there.' }],
    fixes: [] },
  { version: '4.13.1', date: '2026-12-24',
    items: [
      { kind: 'look', title: 'Guide: the color you tap stays', text: 'In the Color fields look, the color of the card you tap fills the screen and stays as the background of the next one. The cards there use the other colors. Going back brings the earlier colors back.' }],
    fixes: [] },
  { version: '4.13.0', date: '2026-12-24',
    items: [
      { kind: 'feature', title: 'Guide: reminders and lists', text: 'In the Guide, Settings now has your reminders one by one: turn each on or off and choose how early it comes. Reminders also has a test notification and the notifications of the last 7 days. Categories are under My day. Under Workouts you choose which records to track and which habits a workout checks off. In a household, members choose there which household tasks they hear about.' },
      { kind: 'change', title: 'Full app: Undo for a deleted category', text: 'Deleting a category, in the full app or the Guide, can now be undone.' }],
    fixes: [] },
  { version: '4.12.0', date: '2026-12-24',
    items: [
      { kind: 'feature', title: 'Guide: someone else’s day', text: 'Owners can now open another person’s day in the Guide. Tap How’s the house doing?, pick the person, then Open their day. Check something off for them, move it, hand it off, add a task or habit, fill in earlier days on a habit, or see their progress. Every card says whose day it is, and Start over or Settings takes you back to your own.' },
      { kind: 'change', title: 'Guide: a shortcut to your habits', text: 'What’s next for me? now has Habits at the bottom, which opens the full list of your habits. It is still under Settings, My day too.' }],
    fixes: [] },
  { version: '4.11.0', date: '2026-12-24',
    items: [
      { kind: 'feature', title: 'Guide: Missed yesterday', text: 'When habits or tasks from yesterday are still open, the Guide’s first screen has a Missed yesterday card. Tap what you did and it counts for yesterday, streaks included. A second tap takes it back.' },
      { kind: 'feature', title: 'Guide: go back up to seven days', text: 'Tap the date at the top of the Guide to choose one of the last seven days and check off what you did then. A bar shows which day you’re on, with Back to today.' }],
    fixes: [] },
  { version: '4.10.1', date: '2026-12-24',
    items: [
      { kind: 'change', title: 'Settings: only what matters where you are', text: 'The Guide’s settings no longer have what changes only the full app: its theme, its color and the swipes on Today. Those are in the full app’s Settings, which now mention the Guide only in the switch that turns it on.' }],
    fixes: [] },
  { version: '4.10.0', date: '2026-12-24',
    items: [
      { kind: 'feature', title: 'Guide: account and data', text: 'In the Guide, open Settings, then Account and data. Ways to sign in, your devices, storage, archived tasks, the server, friends and invites are now cards there instead of pages of the full app. Everything that asked first still does. This is a change to the Guide only; the full app stays as it was.' }],
    fixes: [] },
  { version: '4.9.0', date: '2026-12-24',
    items: [
      { kind: 'feature', title: 'Guide: deeper stats', text: 'The Guide’s progress cards now go as deep as the Stats page. You can look at last week, last month, last year or any dates, read what stands out in your habits one at a time, compare records across exercises, see sleep averages, and see who did each household task. Owners can also see another person’s habits and tasks. This changes the Guide only; the full app is the same.' }],
    fixes: [] },
  { version: '4.8.0', date: '2026-12-24',
    items: [
      { kind: 'feature', title: 'Guide: hand-offs and thank-yous as cards', text: 'Something needs me in the Guide now deals out hand-offs to answer and thank-yous one card at a time. A hand-off shows the task’s notes. When someone did a task for you, a quick reply is one tap, or write your own message. A thank-you someone sent you gets a card too, and tapping its notification opens it. This is only in the Guide; the full app stays as it was.' },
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
