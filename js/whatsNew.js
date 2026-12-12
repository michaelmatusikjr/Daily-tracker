// What's new. Each release: add an object at the TOP of RELEASES and drop the oldest, so 10 stay:
//   { version, date: 'YYYY-MM-DD', items: [{ kind: 'feature' | 'change' | 'look', title, text }], fixes: ['…'] }
// Plain words. `dailyTracker:whatsNewSeen` holds the last version seen.
import { h, openSheet } from './ui.js';
import { icon } from './icons.js';
import { APP_VERSION, getState } from './store.js';
import { fmtDateShort } from './dates.js';

export const RELEASES = [
  { version: '2.7.5', date: '2026-12-12',
    items: [
      { kind: 'feature', title: 'Up for grabs', text: 'Hand off… now has Up for grabs, and so does Who does it when you make a task. Everyone else in the household sees it on their Requests card and can tap I’ll take it. The first one to tap gets it. It stays yours until someone does, and owners can remove it.' },
      { kind: 'feature', title: 'Give or trade a turn', text: 'On a take-turns household task, Hand off… now offers Just this turn, Trade turns, For a while, or From now on. The turns carry on as before after that.' },
    ],
    fixes: ['If you follow a household task, you weren’t told when it was done or late on a phone that had signed in again. That phone gets them again once it’s opened.', 'On a take-turns task, Hand off… didn’t let you pick the other person taking turns. Now you can.'] },
  { version: '2.7.4', date: '2026-12-12',
    items: [
      { kind: 'look', title: 'Pitched in opens right on the page', text: 'On a person’s Stats, the two Pitched in counts are now tabs. The tasks show right under them, newest first, each with a count and who it was for or who did it. Tap a task to see each time under it. On Everyone, tap a name to see their tasks the same way.' },
    ],
    fixes: [] },
  { version: '2.7.3', date: '2026-12-12',
    items: [
      { kind: 'feature', title: 'Hand off a task for a while', text: 'Hand off… on a repeating task now asks for how long: from now on, just one day, or for a while. It comes back to your list after that, and you see a faded “covering” line on the days someone else has it.' },
      { kind: 'change', title: 'Faster household notices', text: 'When someone checks off a household task, the people following it are told right away, even if the app is closed straight after.' },
    ],
    fixes: ['Owners had no Hand off… on a household task they had assigned to someone. It’s in the task’s menu now: pick who takes it over, and past check-offs go with it.'] },
  { version: '2.7.2', date: '2026-12-12',
    items: [
      { kind: 'feature', title: 'See which tasks someone pitched in on', text: 'On Stats, tap “Did others’ tasks” or “Others did theirs”, or a name under Pitched in, to see each task with how many times it happened. Tap a task to see every time, with the date and time and who it was for or who did it. It follows the period you picked.' },
    ],
    fixes: [] },
  { version: '2.7.1', date: '2026-12-12',
    items: [
      { kind: 'change', title: 'Told when a task you asked for is done', text: 'When someone finishes a task you asked them to do, you get a notification.' },
    ],
    fixes: ['If someone checked off a household task after its day, the people following it weren’t told. Now they are, for check-offs up to two days late.'] },
  { version: '2.7.0', date: '2026-12-12',
    items: [
      { kind: 'feature', title: 'Household faces on Stats', text: 'In a household, Stats has a row of faces at the top. Owners can tap a person to see how their habits are going, read only. Tap Everyone for the household page.' },
      { kind: 'feature', title: 'Who pitched in', text: 'The Everyone page counts how often each person did someone else’s task, with a grid of who covered for whom. Pick this week, month, year or your own dates.' },
      { kind: 'feature', title: 'Counts for each shared task', text: 'Tap a shared task on the Everyone page, or open its details on Today, to see how many times each person did it and who covered whose turns.' },
    ],
    fixes: [] },
  { version: '2.6.2', date: '2026-12-12',
    items: [
      { kind: 'feature', title: 'See who did a household task', text: 'Open a household task’s details. If everyone has to do it, you see who has done it and who hasn’t yet. If one person is enough, you see who did it and when.' },
      { kind: 'change', title: 'Tasks done for someone else are counted', text: 'When you check off a task someone asked you to do, the household can see that you did it and when, so it can count in household stats.' },
    ],
    fixes: [] },
  { version: '2.6.1', date: '2026-12-11',
    items: [
      { kind: 'change', title: 'Settings › Habits is for setting up', text: 'The habit list in Settings no longer has check-off buttons or the row of days, so you can’t log a habit there by accident. Check habits off on Today or on the habit’s own page.' },
      { kind: 'feature', title: 'Reorder every habit', text: 'Every habit in Settings › Habits now has a handle you can drag, including habits with a set time. On Today, habits with a set time still show in time order.' },
    ],
    fixes: [] },
  { version: '2.6.0', date: '2026-12-11',
    items: [
      { kind: 'feature', title: 'Ask someone to do a task', text: 'In a household, pick who does it when you add a task. They accept it, or an owner approves, and it goes on their list.' },
      { kind: 'feature', title: 'Hand off a task', text: 'Long-press a task and choose Hand off… to pass it to someone else. For a repeating task, they take it from today on. Habits stay yours.' },
      { kind: 'feature', title: 'Requests on Today', text: 'Requests waiting for you, and answers to yours, show in a card at the top of Today.' },
    ],
    fixes: [] },
  { version: '2.5.4', date: '2026-12-11',
    items: [
      { kind: 'change', title: 'Stats on one page', text: 'Stats is now one page you scroll: this week’s habits, tasks done and workout days at the top, each with an arrow showing how it compares with the same days last week. Tap This month, This year, Last 14 days or Last 30 days to change every number at once.' },
      { kind: 'look', title: 'Your habits at a glance', text: 'Under the numbers, a small line shows how your habits went day by day, and each habit shows its rate for the period. Tap a habit to open it. Workouts and Journal & sleep follow further down.' },
      { kind: 'change', title: 'Habits list moved to Settings', text: 'Adding, ordering and archiving habits is now in Settings › Habits. The button at the bottom of Stats takes you there.' },
    ],
    fixes: [] },
];

const KINDS = { feature: 'New', change: 'Changed', look: 'New look' };
const SEEN_KEY = 'dailyTracker:whatsNewSeen';
const vparts = (v) => String(v || '').split('.').map((n) => parseInt(n, 10) || 0);
const vcmp = (a, b) => { const x = vparts(a), y = vparts(b); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };

const entry = (r) => h('section.wn-rel',
  h('h3.wn-rel-title', r.label || `Version ${r.version}`, r.date ? h('span.wn-rel-date', fmtDateShort(r.date)) : null),
  r.summary ? h('p.wn-rel-text', r.summary) : null,
  r.items.length ? h('ul.wn-rel-list', r.items.map((it) => h('li', h('b', it.title), ' – ', it.text, h('span.wn-badge.small', { class: 'k-' + it.kind }, KINDS[it.kind] || 'New')))) : null,
  r.fixes.length ? h('div.wn-rel-fixes', h('p.wn-rel-sub', 'Fixes'), h('ul.wn-rel-list', r.fixes.map((f) => h('li', f)))) : null);

/** Settings › What's new: every release's text, newest first. */
export function openReleaseNotes() {
  return openSheet({ title: 'What’s new', cls: 'wn-sheet', content: h('div.wn-notes', RELEASES.map(entry)) });
}

/** Releases newer than `seen` up to this version (newest first); just the current one when `seen` is unknown. */
export function unseenReleases(seen) {
  const upTo = RELEASES.filter((r) => vcmp(r.version, APP_VERSION) <= 0);
  const list = seen ? upTo.filter((r) => vcmp(r.version, seen) > 0) : upTo.slice(0, 1);
  return list.filter((r) => r.items.length || r.fixes.length);
}

/** The notes opened from the banner: the unseen releases as text, with a way to the full list. */
export function showUpdateNotes(releases) {
  if (!releases.length) return null;
  const sheet = openSheet({
    title: `What’s new in ${releases[0].version}`, cls: 'wn-sheet wn-update',
    content: h('div.wn-notes', releases.map(entry)),
    footer: h('button.btn.secondary.block', { type: 'button', id: 'wn-all', onclick: () => { sheet.close(); setTimeout(openReleaseNotes, 300); } }, 'All updates'),
  });
  return sheet;
}

/** The banner after an update. It stays until tapped (opens the notes), swiped away (any direction) or closed with ×. */
export function showUpdateBanner(releases) {
  document.querySelector('.wn-toast')?.remove();
  if (!releases.length) return null;
  let gone = false;
  const dismiss = (dx = 0, dy = -40) => {
    if (gone) return; gone = true;
    el.classList.remove('show', 'dragging');
    el.style.transform = `translate(calc(-50% + ${dx}px), ${dy}px)`; el.style.opacity = '0';
    setTimeout(() => el.remove(), 300);
  };
  const open = h('button.wn-toast-open', { type: 'button', onclick: () => { if (moved) return; dismiss(); showUpdateNotes(releases); } },
    `Updated to ${releases[0].version}`, h('b', 'What’s new ›'));
  const close = h('button.icon-btn.small', { type: 'button', 'aria-label': 'Dismiss', onclick: () => dismiss() }, icon('x', { size: 16 }));
  const el = h('div.wn-toast', { role: 'status' }, open, close);
  let x0 = null, y0 = 0, moved = false;
  el.addEventListener('pointerdown', (e) => { if (e.target.closest('.icon-btn')) return; x0 = e.clientX; y0 = e.clientY; moved = false; el.classList.add('dragging'); });
  el.addEventListener('pointermove', (e) => {
    if (x0 === null) return;
    const dx = e.clientX - x0, dy = Math.min(0, e.clientY - y0);
    if (Math.abs(dx) > 6 || dy < -6) moved = true;
    el.style.transform = `translate(calc(-50% + ${dx}px), ${dy}px)`;
  });
  const end = (e) => {
    if (x0 === null) return;
    const dx = e.clientX - x0, dy = e.clientY - y0; x0 = null; el.classList.remove('dragging');
    if (Math.abs(dx) > 40) dismiss(dx > 0 ? 400 : -400, 0);
    else if (dy < -24) dismiss();
    else el.style.transform = '';
    setTimeout(() => { moved = false; }, 0);
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  document.body.append(el);
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('show')));
  return el;
}

// ---- Automatic showing: once per device after an update ----
const readSeen = () => { try { return localStorage.getItem(SEEN_KEY); } catch { return null; } };
const writeSeen = (v) => { try { localStorage.setItem(SEEN_KEY, v); } catch { /* ignore */ } };

/**
 * At app start: a new install records the version silently; an update shows the banner once no tour or gate is up.
 * Tests (navigator.webdriver) skip it unless `dailyTracker:whatsNewTest` is set.
 */
export function initWhatsNew() {
  const seen = readSeen();
  if (seen === APP_VERSION) return;
  if (!getState().settings.onboarded) { if (seen === null) writeSeen(APP_VERSION); return; }
  const list = unseenReleases(seen);
  if (!list.length) { writeSeen(APP_VERSION); return; }
  try { if (navigator.webdriver && !localStorage.getItem('dailyTracker:whatsNewTest')) return; } catch { /* ignore */ }
  const tick = () => {
    if (readSeen() === APP_VERSION) return;
    if (!getState().settings.onboarded) { writeSeen(APP_VERSION); return; }
    if (document.querySelector('.onboarding') || document.hidden) { setTimeout(tick, 1000); return; }
    writeSeen(APP_VERSION);
    showUpdateBanner(list);
  };
  setTimeout(tick, 800);
}
