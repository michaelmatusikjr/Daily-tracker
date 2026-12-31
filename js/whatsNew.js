// What's new: newest release on top, keep 10. { version, date, items: [{ kind: 'feature'|'change'|'look', title, text }], fixes: [] }
// Shown only from Settings; updates apply quietly with no banner (user, 2026-12-16).
import { h, openSheet } from './ui.js';
import { fmtDateShort } from './dates.js';

export const RELEASES = [
  { version: '4.36.1', date: '2026-12-31',
    items: [{ kind: 'change', title: 'Guide: only tasks need your attention at home', text: 'Late habits of others in your household no longer count or show as late. Needs attention now has their tasks that are past their time and the ones left from earlier days, one-time household tasks too.' }],
    fixes: [] },
  { version: '4.36.0', date: '2026-12-31',
    items: [
      { kind: 'look', title: 'Guide: openings become the start page', text: 'In Color fields the bands settle into the stacked tiles, in Bento the big tiles shrink into place, and in Orbit the orb lands in the middle and turns like a globe to show what it opens.' },
      { kind: 'change', title: 'Guide: pick a look, see it open', text: 'Picking a look goes to the start page and plays its opening. Openings play only there.' }],
    fixes: ['Guide, Orbit look: the buttons at the bottom of the start page are solid and calm. Nothing circles them or passes behind them.'] },
  { version: '4.35.1', date: '2026-12-31',
    items: [],
    fixes: ['Guide, Orbit look: the dotted circles stay still, and only the balls travel around them.'] },
  { version: '4.35.0', date: '2026-12-31',
    items: [
      { kind: 'look', title: 'Guide: every look moves', text: 'Each look opens with its own big entrance, once each time you open the app. A tap skips it. After that the background moves slowly behind the tiles.' },
      { kind: 'look', title: 'Guide: tiles answer your tap', text: 'A tapped tile moves in the style of its look before the next page opens, and chart bars grow into place. In Orbit, tiles swing in along a curve and small moons circle the shortcuts.' }],
    fixes: [] },
  { version: '4.34.1', date: '2026-12-31',
    items: [{ kind: 'look', title: 'Orbit: the balls move', text: 'In the Guide’s Orbit look, the small balls now travel around their dotted circles: on the start page, around a person’s picture, and when you check something off.' }],
    fixes: ['Guide, Orbit look: the circle around a person’s picture is no longer cut off at the top.'] },
  { version: '4.34.0', date: '2026-12-30',
    items: [
      { kind: 'look', title: 'Guide: find things at a glance', text: 'The start page has an icon and one big word on each tile, in all five looks. What’s late is always in the same place. The three smaller tiles are now Add, Get help and Did it for someone, in one row.' },
      { kind: 'look', title: 'Guide: pictures on your tasks', text: 'Tasks and habits show their own icon or photo. A task without one shows an empty circle. Most other choices have an icon, too.' }],
    fixes: [] },
  { version: '4.33.0', date: '2026-12-30',
    items: [{ kind: 'change', title: 'Hand a turn to anyone', text: 'An owner can hand off a turn, or a while of turns, to anyone in the household, not only the people taking turns. The turns carry on as before afterwards. When an owner is away, their turns can go to anyone, too.' }],
    fixes: [] },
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
