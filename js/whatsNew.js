// What's new: newest release on top, keep 10. { version, date, items: [{ kind: 'feature'|'change'|'look', title, text }], fixes: [] }
// Shown only from Settings; updates apply quietly with no banner (user, 2026-12-16).
import { h, openSheet } from './ui.js';
import { fmtDateShort } from './dates.js';

export const RELEASES = [
  { version: '4.22.0', date: '2026-12-24',
    items: [
      { kind: 'feature', title: 'Hand off a times-a-week task for a number of days', text: 'Handing off a task like “4 times a week” now asks how many days. What’s already done that week goes with it, what the other person does counts too, and you carry on from there when it comes back.' },
      { kind: 'change', title: 'Asking for help goes to that person first', text: 'When a member asks someone to do a task, the request goes straight to them, and a yes is enough. If a member says no, an owner picks someone else, or the same person after all, or sends it back. An owner who is asked can do the same.' }],
    fixes: [] },
  { version: '4.21.0', date: '2026-12-24',
    items: [
      { kind: 'feature', title: 'Guide: I did something for someone else', text: 'A new shortcut on the first screen. Pick a person, then check off what you did for them. Household items count as done by you. Owners also see that person’s own tasks and habits, which always count as done by that person.' },
      { kind: 'change', title: 'Guide: I need help', text: 'I can’t do something is now I need help. Hand off one task, say you’ll be away, or do something another day. It and Add something are now shortcuts at the bottom of the first screen.' }],
    fixes: [] },
  { version: '4.20.0', date: '2026-12-24',
    items: [
      { kind: 'look', title: 'Guide: people’s pictures', text: 'Where the Guide is about a person, it now shows their picture: on the cards to pick someone, next to the title of their screens, in lists of who did what, and when someone else finished something. Each look has its own way: Color fields cuts them out in ink, Bento makes them tiles, Editorial prints black and white portraits, Conversation puts them in front of the message, and Orbit turns them into planets.' }],
    fixes: [] },
  { version: '4.19.0', date: '2026-12-24',
    items: [
      { kind: 'feature', title: 'Guide: everyone’s late items in one go', text: 'How’s the house doing? now has a Needs attention shortcut that takes you through the late items of the whole household, one card at a time. Someone’s away is a shortcut there too, so the cards are only people.' }],
    fixes: [] },
  { version: '4.18.0', date: '2026-12-24',
    items: [
      { kind: 'feature', title: 'Guide: see what you follow on each person’s screen', text: 'When an owner taps How’s the house doing? and then a person, the screen now also lists that person’s own tasks and habits you follow, next to their household ones. Tap one to open it in their day.' },
      { kind: 'change', title: 'Guide: Something needs me is only about you', text: 'Other people’s late items are no longer there. They are on that person’s screen, behind the new Needs attention tile at the bottom.' }],
    fixes: [] },
  { version: '4.17.0', date: '2026-12-24',
    items: [
      { kind: 'feature', title: 'Each new set gets the whole screen', text: 'When you start a workout or move to a new set, the screen clears to show which set it is, how many reps and how much weight, in very large type. Tap to skip ahead. Sets you have already seen still flip.' }],
    fixes: ['The screen could stay on after a workout was finished.'] },
  { version: '4.16.1', date: '2026-12-24', items: [],
    fixes: ['In the Guide’s Color fields look, the card under your thumb no longer comes to the top while you scroll. In the other looks, cards no longer react to a scroll either.'] },
  { version: '4.16.0', date: '2026-12-24',
    items: [
      { kind: 'feature', title: 'Guide: a big moment when you finish something', text: 'Checking off a task or habit in the Guide now fills the screen for about a second, then shows what is left. Each look has its own: Color fields floods the screen with the card’s color, Bento pops up tiles, Editorial strikes the headline and stamps it, Conversation answers you, and Orbit turns the item into a sun. A tap skips it, and Undo works the whole time.' }],
    fixes: [] },
  { version: '4.15.0', date: '2026-12-24',
    items: [
      { kind: 'feature', title: 'Guide: Coming up shows tasks, not dates', text: 'In the Guide, Coming up now asks whose upcoming tasks you want: yours, your household’s, or both together. Each list has every one-time task ahead and the next time of each repeating task, in order. Tap one to finish it early, move it or skip it. Look at one day still opens a single day.' },
      { kind: 'change', title: 'Guide: how to install the app', text: 'Install the app, under About in the Guide’s settings, now shows the steps in the Guide instead of opening the full app.' }],
    fixes: ['The notice about tomorrow’s list, and reading ahead in a Bible plan, no longer leave the Guide.'] },
  { version: '4.14.1', date: '2026-12-24',
    items: [
      { kind: 'look', title: 'Guide: tiles instead of text links', text: 'Coming up, Habits, Done today and every other underlined text in the Guide is now a tile with an icon and a few words on what it does. Each look has its own shape for them, so they stand apart from the items you check off. Count something is now called Add one to a count, and What’s next for me? is now What’s on the schedule for today?' }],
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
