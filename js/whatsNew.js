// What's new: newest release on top, keep 10. { version, date, items: [{ kind: 'feature'|'change'|'look', title, text }], fixes: [] }
// Shown only from Settings; updates apply quietly with no banner (user, 2026-12-16).
import { h, openSheet } from './ui.js';
import { fmtDateShort } from './dates.js';

export const RELEASES = [
  { version: '4.32.0', date: '2026-12-30',
    items: [
      { kind: 'feature', title: 'Pause habits while you’re away', text: 'I’m away now asks which habits to pause. Paused days don’t count against you, and those streaks wait. Do one anyway and it still counts.' },
      { kind: 'feature', title: 'Find something by name', text: 'Tap the magnifying glass at the top of the Guide or Today. It looks through names and notes, finished tasks and archived habits, too.' },
      { kind: 'feature', title: 'Yearly, and the 2nd Tuesday', text: 'A task can repeat once a year, or on the same weekday of the month, like the 2nd Tuesday or the last Friday.' },
      { kind: 'feature', title: 'Last done', text: 'Open a repeating task to see the last three times it was done. A household task says who did it.' },
      { kind: 'change', title: 'A shorter Repeat', text: 'Pick Never, Daily, Weekly, Monthly or Yearly, then the details. The next three dates show below. Everything you could set before is still there.' }],
    fixes: [] },
  { version: '4.31.1', date: '2026-12-30',
    items: [],
    fixes: [
      'No more “Late” alerts for a chore someone no longer has, or for the old part of a chore whose repeat changed.',
      'When someone says yes to taking a chore from now on, the days before stay with whoever did them. Days that moved to the wrong name go back where the app can tell who did them.',
      'Finished chores stay in the household’s history, under that person’s name, when someone is removed. Older household counts can go up.',
      'A request follows a chore that changes while it waits. If it no longer fits, both people are told.',
      'An owner can take over a chore only one other person does.',
      'Every N days and habit goals keep the number you type, or say what is allowed.',
      'Undo after checking off a task marked missed marks it missed again.',
      'A backup you add keeps a task whose repeat changed as one task.'] },
  { version: '4.31.0', date: '2026-12-29',
    items: [
      { kind: 'feature', title: 'See what gets cleared', text: 'Clear completed tasks has See which ones, which lists every task that would go, before you clear.' },
      { kind: 'change', title: 'Guide: Coming up by day', text: 'Upcoming tasks stand under one heading for each day, with late ones first. Tasks marked “Must be done on this day” are listed, too.' }],
    fixes: [
      'Clear completed tasks goes by the day you finished a late task, not the day it was due.',
      'When you change how often a task repeats for past days, too, the days you checked off stay on their days and in every total. Some past “Tasks done” numbers go up.',
      'The best streak this year no longer drops to 0 on Jan 1 while a streak is still going.',
      'Guide: the habits chart no longer shows 0% for today before anything is done.',
      'Duplicate on a past day of a task whose repeat you changed makes a copy that starts now. Before, the copy never showed.',
      'The buttons in the new habit form fit a small or zoomed screen.'] },
  { version: '4.30.0', date: '2026-12-29',
    items: [
      { kind: 'feature', title: 'Late tasks ask when you did them', text: 'Check off a task from an earlier day and it asks when you finished it: just now, yesterday, the day it was due, or another day and time. A task that is on time is still one tap. Its message has Change, and a finished task shows when it was done, with Change there too. Household tasks work the same way, in the Guide and the full app.' },
      { kind: 'change', title: 'A new goal or repeat day leaves the past alone', text: 'Change a habit’s goal or days, or the day a task repeats, and it counts from today on. Past days keep what they had. To change them as well, tick the box that shows up in the form. When a habit goes between daily and times a week, its streak starts over and the old best stays.' },
      { kind: 'feature', title: 'Did you finish it?', text: 'If a workout is still running and nothing was tapped for two hours, the app asks about it the next time you open it. It’s logged on the day you did it, at your last tap, or you can pick another time, keep going, or throw it away.' },
      { kind: 'change', title: 'Unlinking a habit keeps its days', text: 'Turn off the workout link, or change the habit to one you count, and the days it already has stay. The message says so and has Remove them.' },
      { kind: 'feature', title: 'Who does their chores?', text: 'Removing someone from the household first asks who takes the tasks only they had: anyone, you, someone else, or delete them.' },
      { kind: 'change', title: 'Guide: tap a bar to see its number', text: 'The charts under Progress show one number, on the latest day. Tap another bar and its number shows there. Tap it again to open that day.' },
      { kind: 'change', title: 'A chore passed on keeps its past', text: 'Give a repeating household task to other people, or share it another way, and the days before stay as they were, with the name of who did them. The new people start today.' },
      { kind: 'change', title: 'Going back keeps your place', text: 'Going back with a form open closes only the form. If you changed something, it asks first. The same goes for tapping outside it or swiping it down.' },
      { kind: 'change', title: 'Smaller changes', text: 'A missed dose says Late, with its time. Saving a very long or very short night asks first. Categories can be renamed. Notes in Settings have room under them.' }],
    fixes: [
      'A workout you stopped early still counts, and your rep records, totals and chart use the reps you really did.',
      'Coming back early from being away brings your skipped tasks back.',
      'When two people finish the same household task, both names stay, and each can take back their own. When you count on two phones at once, both count.',
      'Late tasks no longer count as done on the day in Stats, a habit marked missed counts as missed right away, and the first partial week of a new weekly habit isn’t judged.',
      'An archived habit stays in the scores of the days it had, a running workout keeps the unit it started with, and dumbbells and kettlebells go in steps of 5 lb everywhere.',
      '“The whole series” deletes a repeating task you changed along the way, too, and Undo brings all of it back. Undo of a deleted habit brings back its workout link.',
      'Making an old task repeat starts it today, a goal can be up to 99,999, a new habit whose time has passed can be checked off on its first day, and “times a week” names the days of your week.'] },
  { version: '4.29.1', date: '2026-12-29', items: [],
    fixes: [
      'Quick taps now all count. Before, checking off two tasks quickly could skip the second one, or check off the task below it, because the list had already moved up. The same goes for two thumbs at once and a tap while the screen is updating.',
      'A double tap no longer checks off the next task, or presses a button on the screen that just opened.'] },
  { version: '4.29.0', date: '2026-12-29',
    items: [
      { kind: 'change', title: 'Habit form: how often and how much come first', text: 'When you add or edit a habit, the settings that decide how it works now come right after the name. Icon, color and category are one row below them. Tap it to change them. A new habit gets an icon that fits its name, like 💧 for Drink water, until you choose one.' },
      { kind: 'change', title: 'Guide: the ball in Orbit opens today’s schedule', text: 'The glowing ball in the middle of the Orbit look is now a button. It opens today’s schedule and shows how many are left. When something was missed yesterday, Missed yesterday is in the middle, as before.' },
      { kind: 'change', title: 'Guide: Move or skip something', text: 'If you don’t share a household, I need help on the start page is now called Move or skip something, since that is what it does.' }],
    fixes: [] },
  { version: '4.28.2', date: '2026-12-29',
    items: [{ kind: 'look', title: 'Messages no longer cover anything', text: 'Messages like “Done: Stretch” are now a small pill in their own space, just above the bottom buttons in the Guide and above the tab bar in the full app. The rest of the screen makes room, so no card, name or button is covered. In a form or a workout, the pill sits above that screen’s own buttons. Undo and View work as before.' }],
    fixes: [] },
  { version: '4.28.1', date: '2026-12-29', items: [],
    fixes: ['Guide: after you add a task or a habit, log a workout or finish one, a short message now says so, like “Added: Buy milk”, with Undo. Undo takes it back out. After finishing a workout, it opens the workout again on the set you were on.'] },
  { version: '4.28.0', date: '2026-12-28',
    items: [
      { kind: 'feature', title: 'Move one day of a repeating task', text: 'A repeating task can now go to another day just once. Choose Move just this one and pick the day. The task keeps repeating as usual, and one Undo puts everything back. In the Guide it’s under I need help and on a task’s card in Coming up. In the full app, press and hold the task. It works for household tasks too, for owners, and everyone keeps their turns.' },
      { kind: 'feature', title: 'Guide: log something else on an earlier day', text: 'Yesterday and the days before now have a Log something else shortcut. It lists habits that weren’t due that day and what you already checked off, and it can add a task to that day.' },
      { kind: 'change', title: 'Guide: earlier days ask how many', text: 'Tapping a habit you count, like glasses of water, on an earlier day now opens − and + instead of filling the whole goal. All 8 is one more tap.' }],
    fixes: ['Guide: a habit you can’t do today goes straight to Mark as missed, since that was the only choice.'] },
  { version: '4.27.1', date: '2026-12-28', items: [],
    fixes: [
      'Add task and Create habit no longer seem to do nothing when the name is empty. The form jumps to the empty box and says what it needs.',
      'A habit that is late now counts as not done in Stats and in the Guide’s Progress. Before, the score could say 100% with a late habit. Habits without a time still have until the end of the day, and streaks haven’t changed.',
      'Filling in days for a habit you count, like glasses of water: a tap on a day now opens − and +, so you can enter 5 of 8. All 8 is there too.',
      'The word “null” no longer shows on the New exercise form, on the Workouts page, or when clearing old completed tasks.'] }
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
