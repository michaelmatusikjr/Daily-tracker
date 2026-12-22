// What's new: newest release on top, keep 10. { version, date, items: [{ kind: 'feature'|'change'|'look', title, text }], fixes: [] }
// Shown only from Settings; updates apply quietly with no banner (user, 2026-12-16).
import { h, openSheet } from './ui.js';
import { fmtDateShort } from './dates.js';

export const RELEASES = [
  { version: '3.47.0', date: '2026-12-22',
    items: [
      { kind: 'change', title: 'Counts include your household items', text: 'The bars under the days, the month calendar and “Everything done” now count household items that are yours, so earlier days can look different. The number next to Anytime counts every row in that list.' },
      { kind: 'look', title: '“Late” means the same everywhere', text: 'Anything past its time reads Late in red, with the time it was due, for the person who has to do it and for everyone who sees it. Notices say Late too, instead of Past due.' }],
      { kind: 'change', title: 'A shorter wait when you open the app', text: 'Opening the app or coming back to it still loads everyone’s updates before you can tap anything, but it now asks for all of them at the same time, so the wait is much shorter.' }],
    fixes: [] },
  { version: '3.46.2', date: '2026-12-22',
    items: [
      { kind: 'change', title: 'No more tips on Today', text: 'The four short tips at the top of Today are gone, and so is Show tips again in Settings. Everything they described still works the same way.' }],
    fixes: ['The app could fail to open without a connection right after an update.'] },
  { version: '3.46.1', date: '2026-12-22',
    items: [
      { kind: 'change', title: 'No more “Settings moved here” banner', text: 'The old note about Settings moving to your picture is gone from Today, including on a new phone or computer.' }],
    fixes: [] },
  { version: '3.46.0', date: '2026-12-22',
    items: [
      { kind: 'feature', title: 'Nudge from a task’s details', text: 'Owners get a Nudge button at the bottom right of a household item’s details, like the one that opens when you tap a past-due notice. It opens the list of who to nudge, and shows while someone else still has it to do.' }],
    fixes: [] },
  { version: '3.45.1', date: '2026-12-21',
    items: [],
    fixes: ['In the installed desktop app, the title bar now starts with Daily Tracker and the version, like Daily Tracker 3.45.1 · Today.'] },
  { version: '3.45.0', date: '2026-12-21',
    items: [
      { kind: 'look', title: 'App icon and version on desktop', text: 'On a computer, the sidebar shows the Daily Tracker app icon in your accent color, and the window’s title bar shows the app version after the page name.' }],
    fixes: [] },
  { version: '3.44.1', date: '2026-12-21',
    items: [
      { kind: 'change', title: 'Swipe the PR card away', text: 'The personal record card after a workout can be swiped away in any direction, and nothing behind it scrolls while it is showing.' }],
    fixes: [] },
  { version: '3.44.0', date: '2026-12-21',
    items: [
      { kind: 'change', title: 'Tasks from earlier days in your day lists', text: 'The morning and afternoon task lists and the day card now start with tasks from earlier days that aren’t done yet, each with the day it was due. Checking one off on the card counts for that day.' }],
    fixes: [] },
  { version: '3.43.0', date: '2026-12-21',
    items: [
      { kind: 'change', title: 'Sign-in and devices on Account & sync', text: 'Account & sync now shows that you sign in with Google and lists your signed-in devices right on the page, with no extra screens to open.' },
      { kind: 'change', title: 'No more usernames', text: 'Since everyone signs in with Google, usernames are gone from the app. New accounts ask for your name instead, and @handles no longer show under names.' }],
    fixes: [] },
  { version: '3.42.0', date: '2026-12-21',
    items: [
      { kind: 'feature', title: 'Your day on one card', text: 'Tap the morning or afternoon task list notice to see all of your tasks for that day on one card: the Schedule with times, then Anytime, with what’s done listed at the bottom. Tap a circle to check a task off, or Open Today to go to the full list.' }],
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
