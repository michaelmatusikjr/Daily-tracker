// What's new: newest release on top, keep 10. { version, date, items: [{ kind: 'feature'|'change'|'look', title, text }], fixes: [] }
// Shown only from Settings; updates apply quietly with no banner (user, 2026-12-16).
import { h, openSheet } from './ui.js';
import { fmtDateShort } from './dates.js';

export const RELEASES = [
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
  { version: '4.7.0', date: '2026-12-24',
    items: [
      { kind: 'feature', title: 'Guide: the days ahead', text: 'In the Guide, What’s next for me? now has Coming up: a card for each day ahead with its tasks and habits, where you can add a task, move one, skip one or finish it early. Done today lists what you finished or marked missed, and one tap puts it back. The order of items without a time is under Settings, then My day.' }],
    fixes: [] },
  { version: '4.6.0', date: '2026-12-24',
    items: [
      { kind: 'feature', title: 'Guide: your habits', text: 'In the Guide you can now see every habit, put them in order, bring back an archived one, fill in earlier days on a calendar, link a habit to workouts, add a reading plan, archive or delete. Open Settings, then My day, then Habits, or tap a habit under progress.' }],
    fixes: [] },
  { version: '4.5.0', date: '2026-12-24',
    items: [
      { kind: 'feature', title: 'Guide: exercises and past workouts', text: 'In the Guide you can now change, repeat or delete a past workout, and add, rename, archive or delete an exercise. Open Settings, then Workouts, then Exercises, or Workouts under progress. Each exercise has one card to start it, log it, see its records or change it.' }],
    fixes: [] },
  { version: '4.4.2', date: '2026-12-24',
    items: [
      { kind: 'change', title: 'Guide: Pitched in by task', text: 'In the Guide’s progress screens, a person’s Pitched in page now lists tasks, most often done first. Tap a task to see who did it for whom, how often, and each time.' },
    ],
    fixes: [] },
  { version: '4.4.1', date: '2026-12-24',
    items: [
      { kind: 'change', title: 'Guide: Cancel at the bottom', text: 'In the middle of something in the Guide, like setting days away or choosing who a new task is for, the bottom button is now Cancel. It drops what you started and goes back to the card before it. Forms that open over the Guide have Cancel too. In the Guide’s settings, the Settings button is gone from the bottom.' }],
    fixes: [] },
  { version: '4.4.0', date: '2026-12-23',
    items: [
      { kind: 'feature', title: 'Devices sign up for notifications by themselves', text: 'Opening the app signs the device up for notifications, as long as the device allows them and you haven’t switched them off in the app. A signed-in device that was never asked shows a Turn on notifications button on Today.' },
      { kind: 'change', title: 'Unused devices stop getting notifications', text: 'A device that hasn’t opened the app for 60 days is removed from notifications. A few days before, it gets one last alert. Opening the app keeps them on, and a removed device signs up again when you open the app there.' }],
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
