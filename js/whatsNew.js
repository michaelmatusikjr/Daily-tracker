// What's new: newest release on top, keep 10. { version, date, items: [{ kind: 'feature'|'change'|'look', title, text }], fixes: [] }
// Shown only from Settings; updates apply quietly with no banner (user, 2026-12-16).
import { h, openSheet } from './ui.js';
import { fmtDateShort } from './dates.js';

export const RELEASES = [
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
  { version: '3.49.0', date: '2026-12-22',
    items: [
      { kind: 'feature', title: 'Half-typed items wait for you', text: 'If a new task, habit or workout log closes before you add it, what you typed is there the next time you open that form, even after the app was closed. Tap Start fresh to clear it.' }],
    fixes: [] },
  { version: '3.48.0', date: '2026-12-22',
    items: [
      { kind: 'change', title: 'Counts include your household items', text: 'The bars under the days, the month calendar and “Everything done” now count household items that are yours, so earlier days can look different. The number next to Anytime counts every row in that list.' },
      { kind: 'look', title: '“Late” means the same everywhere', text: 'Anything past its time reads Late in red, with the time it was due, for the person who has to do it and for everyone who sees it. Notices say Late too, instead of Past due.' }],
    fixes: [] },
  { version: '3.47.0', date: '2026-12-22',
    items: [
      { kind: 'change', title: 'A shorter wait when you open the app', text: 'Opening the app or coming back to it still loads everyone’s updates before you can tap anything, but it now asks for all of them at the same time, so the wait is much shorter.' }],
    fixes: [] },
  { version: '3.46.2', date: '2026-12-22',
    items: [
      { kind: 'change', title: 'No more tips on Today', text: 'The four short tips at the top of Today are gone, and so is Show tips again in Settings. Everything they described still works the same way.' }],
    fixes: ['The app could fail to open without a connection right after an update.'] },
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
