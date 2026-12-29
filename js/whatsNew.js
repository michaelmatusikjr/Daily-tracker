// What's new: newest release on top, keep 10. { version, date, items: [{ kind: 'feature'|'change'|'look', title, text }], fixes: [] }
// Shown only from Settings; updates apply quietly with no banner (user, 2026-12-16).
import { h, openSheet } from './ui.js';
import { fmtDateShort } from './dates.js';

export const RELEASES = [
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
      'The word “null” no longer shows on the New exercise form, on the Workouts page, or when clearing old completed tasks.'] },
  { version: '4.27.0', date: '2026-12-28',
    items: [{ kind: 'change', title: 'Guide: what needs you is a number on the name', text: 'The Something needs me card is gone from the start page. A small number on ToozDaily, at the top of the Guide, now shows how many things need you. Tap it to go through them. It’s on every Guide screen, matches your look, and disappears when nothing needs you.' }],
    fixes: [] },
  { version: '4.26.0', date: '2026-12-28',
    items: [
      { kind: 'change', title: 'Guide: Coming up starts with today', text: 'Coming up now also lists the tasks not done yet today, with those left over from earlier days first. That goes for your own list, your household’s, and both together. Tap one to check it off or move it.' },
      { kind: 'change', title: 'Guide: Full app and Settings on the start page only', text: 'The two buttons at the bottom now show only on the Guide’s start page, so every other screen has more room. Tap ToozDaily at the top to get back there. Cancel still shows while you’re in the middle of something.' }],
    fixes: [] },
  { version: '4.25.0', date: '2026-12-25',
    items: [{ kind: 'feature', title: 'Guide: habits with no goal on earlier days', text: 'Forgot to mark a habit that has no goal? Tap the date at the top of the Guide and choose a day: those habits are now listed there under No goal. One tap adds one for that day. Add one to a count has a shortcut there too, An earlier day.' }],
    fixes: [] },
  { version: '4.24.2', date: '2026-12-25', items: [],
    fixes: ['Settings no longer shows Install the app once the app is installed, in the full app and in the Guide.'] },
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
