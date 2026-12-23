// What's new: newest release on top, keep 10. { version, date, items: [{ kind: 'feature'|'change'|'look', title, text }], fixes: [] }
// Shown only from Settings; updates apply quietly with no banner (user, 2026-12-16).
import { h, openSheet } from './ui.js';
import { fmtDateShort } from './dates.js';

export const RELEASES = [
  { version: '4.3.0', date: '2026-12-23',
    items: [
      { kind: 'look', title: 'Guide: five new looks', text: 'The Guide has a new design, and you can choose it: Color fields, Bento, Editorial, Conversation or Orbit. In the Guide, open Settings, then Look, then Guide look. A tap changes it at once, on this device only. Color fields is on to start with and replaces the earlier look. Each look has its own colors; the full app keeps the theme and color you chose.' }],
    fixes: [] },
  { version: '4.2.1', date: '2026-12-23',
    items: [
      { kind: 'look', title: 'Guide: cards join their tabs', text: 'In the Guide, tabs now sit directly on the card, like a folder. The card stays in place and what’s on it scrolls inside, so its top is never cut off. Section names are full-width bands.' }],
    fixes: [] },
  { version: '4.2.0', date: '2026-12-23',
    items: [
      { kind: 'feature', title: 'Guide: a settings guide', text: 'Settings at the bottom of the Guide opens six topics: Look, Reminders, My day, Workouts, Household, and Account and data. Each card shows what is set now, and a tap changes it. No screen has more than six cards. Reminders, habits, categories and household tasks open their usual pages, and the back arrow there returns to the Guide.' }],
    fixes: [] },
  { version: '4.1.2', date: '2026-12-23',
    items: [
      { kind: 'change', title: 'Guide: two buttons at the bottom', text: 'The bottom of the Guide now has only Full app and Settings. Adding, what needs you and the house are cards on the first screen; tap ToozDaily at the top to get there from anywhere.' }],
    fixes: [] },
  { version: '4.1.1', date: '2026-12-23',
    items: [
      { kind: 'change', title: 'Guide: one Pitched in card per person', text: 'Under progress, each person at home has one card: how many tasks they did for others, and how many others did for them. Tap it to see who they pitched in for and who pitched in for them.' }],
    fixes: [] },
  { version: '4.1.0', date: '2026-12-23',
    items: [
      { kind: 'change', title: 'The app is now called ToozDaily', text: 'Daily Tracker has a new name everywhere in the app. Your data, account and web address stay the same. An icon already on an iPhone or iPad can keep its old name, Daily; the app works the same under it.' }],
    fixes: [] },
  { version: '4.0.0', date: '2026-12-23',
    items: [
      { kind: 'change', title: 'Version 4: the Guide', text: 'The Guide tab changes how you can use the app, so the version moves to 4. It asks “What do you need?” and takes you there, brings up what needs you one card at a time, sets days away, shows your progress, and opens tapped notifications. Nothing else changes in this release. The Guide is off until you turn it on in Settings › General.' }],
    fixes: [] },
  { version: '3.58.0', date: '2026-12-23',
    items: [
      { kind: 'feature', title: 'Guide: check your progress', text: 'A new “I want to check progress” card shows habits, tasks, workouts, sleep, the house and who pitched in, one number per card, for this week, month or year. Tap a card for its chart, tap a bar to zoom in to a month, a week or a day, and tap a record to open it. The tabs on top take you back out.' }],
    fixes: [] },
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
