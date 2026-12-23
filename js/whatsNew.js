// What's new: newest release on top, keep 10. { version, date, items: [{ kind: 'feature'|'change'|'look', title, text }], fixes: [] }
// Shown only from Settings; updates apply quietly with no banner (user, 2026-12-16).
import { h, openSheet } from './ui.js';
import { fmtDateShort } from './dates.js';

export const RELEASES = [
  { version: '3.57.0', date: '2026-12-23',
    items: [
      { kind: 'feature', title: 'Guide: someone’s away', text: 'Owners get a Someone’s away card under House. It asks who, until when, which tasks they can still do while away, and what happens to the rest. Your own days away are under “I can’t do something”, with the same questions.' },
      { kind: 'change', title: 'Tasks you can still do while away', text: 'The away form in Settings now has “I can still do it” for each task. A member’s tasks can go to someone or to an owner to sort out, so an owner always decides. Up for grabs is only for owners there.' },
      { kind: 'change', title: 'More notifications open in the Guide', text: 'With the Guide on, these now open there too: the morning and afternoon task lists, finished items, other people’s own tasks, and the sleep check-in.' }],
    fixes: ['Tasks already done that day are no longer listed when you set someone as away.'] },
  { version: '3.56.0', date: '2026-12-23',
    items: [
      { kind: 'change', title: 'Phones stay upright', text: 'The app is for portrait only on a phone. An iPhone doesn’t let a web app stop the screen from turning, so if you turn it sideways, the app asks you to turn it back; what you had open is still there. Tablets and computers work in landscape as before.' }],
    fixes: [] },
  { version: '3.55.1', date: '2026-12-23',
    items: [],
    fixes: ['In the Guide, something left from an earlier day now has a red tag with its day, like the Late tag.'] },
  { version: '3.55.0', date: '2026-12-23',
    items: [
      { kind: 'look', title: 'The workout screen flips to the next set', text: 'When you move to another set, the whole screen lifts, turns over and lands with that set on the other side. Going back turns it the other way. With Reduce Motion on, it fades instead.' }],
    fixes: [] },
  { version: '3.54.0', date: '2026-12-23',
    items: [
      { kind: 'feature', title: 'Guide tab', text: 'A new way to use the app: it asks “What do you need?” and a few big cards take you there. What needs you comes one card at a time: act on it, or swipe it away for later. It’s off until you turn it on in Settings › General. When it’s on, the app opens to it on that device, and tapped notifications open there too. Full app takes you to Today, which hasn’t changed.' }],
    fixes: [] },
  { version: '3.53.1', date: '2026-12-23',
    items: [],
    fixes: ['The screen could turn off during a workout after you went to the Home Screen and came back.'] },
  { version: '3.53.0', date: '2026-12-22',
    items: [
      { kind: 'feature', title: 'See who handed a task off', text: 'A task’s details now show who handed it off, who approved it if someone did, and when. Hand-offs made from this version on are remembered; some from the last month show too.' }],
    fixes: [] },
  { version: '3.52.0', date: '2026-12-22',
    items: [
      { kind: 'change', title: 'Hand off is easier to find', text: 'Owners now get Hand off when they press and hold someone else’s household task on Today. The card for one of your own tasks shows Hand off as a button instead of under More.' }],
    fixes: ['Hand off no longer shows on a task that’s already done that day.', 'Tapping a notice could open the app without the task’s details, or show the task as not done.'] },
  { version: '3.51.0', date: '2026-12-22',
    items: [
      { kind: 'change', title: '“Did it for you” only when it was yours', text: 'You’re told someone did a household item for you only when it was your turn, or yours alone. When several people could have done it, nobody is told. The thank-you card follows the same rule, and Done and Late notices are unchanged.' }],
    fixes: [] },
  { version: '3.50.0', date: '2026-12-22',
    items: [
      { kind: 'change', title: 'A tap on a household item opens its details', text: 'Tapping any household task or habit on Today now opens its details card, whoever it belongs to, for members too. Owners find Edit, Hand off and Nudge there. Your own tasks and habits open as before, and so do swipes and press-and-hold.' }],
    fixes: ['A household item’s details could show the word “null” when you weren’t following it.'] },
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
