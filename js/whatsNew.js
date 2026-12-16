// What's new: newest release on top, keep 10. { version, date, items: [{ kind: 'feature'|'change'|'look', title, text }], fixes: [] }
// `dailyTracker:whatsNewSeen` holds the last version seen.
import { h, openSheet } from './ui.js';
import { icon } from './icons.js';
import { APP_VERSION, getState } from './store.js';
import { fmtDateShort } from './dates.js';

export const RELEASES = [
  { version: '3.20.2', date: '2026-12-16',
    items: [
      { kind: 'look', title: 'More room for workout numbers', text: 'The set, weight and reps row has more space above, below and between its columns, and the weight column is a little wider. Weights like 142.5 keep “lbs” on the same line; when the weight is that long, all three numbers get a bit smaller together so they still match.' },
    ],
    fixes: [] },
  { version: '3.20.1', date: '2026-12-16',
    items: [
      { kind: 'look', title: 'Workout numbers line up', text: 'While you lift, the set, weight and reps numbers are now the same size and sit level with each other, with their labels lined up above.' },
    ],
    fixes: [] },
  { version: '3.20.0', date: '2026-12-16',
    items: [
      { kind: 'feature', title: 'See your tasks, the household’s, or both', text: 'In a household, Today now has three chips under the week: All, Mine and Household. Mine shows your own tasks and habits plus household tasks that are yours today: assigned to you, your turn, or ones anyone can do. Household shows every household task, yours included. Each chip shows how many are still left today, and the app remembers your choice.' },
    ],
    fixes: [] },
  { version: '3.19.0', date: '2026-12-16',
    items: [
      { kind: 'feature', title: 'End date for repeating tasks', text: 'When you add or edit a repeating task, pick an End date under Repeat. It’s the last day the task can show: a task that repeats on Mondays with an end date on a Friday shows for the last time on the Monday before, and the form names that day. Leave it blank and the task keeps repeating. On a times-a-week task, the end date runs to the Saturday of that week, so the last week is a whole one. Your past check-offs stay. Owners can set one on household tasks too.' },
    ],
    fixes: [] },
  { version: '3.18.0', date: '2026-12-16',
    items: [
      { kind: 'feature', title: 'Photos for task pictures', text: 'A task’s picture can now be a photo or a Genmoji, just like a habit’s. When you add or edit a task, tap Change next to Picture, then Choose photo… or paste one in. You can scale or rotate it, or tap Remove photo to go back to an emoji. Owners can give household tasks a photo too.' },
    ],
    fixes: [] },
  { version: '3.17.0', date: '2026-12-15',
    items: [
      { kind: 'feature', title: 'Picture and color for every task', text: 'When you add or edit a task, tap Change next to Picture to pick its emoji and its background color. Owners can do this for household tasks too: a task with its own picture shows it with the household picture as a small badge, and one without keeps showing the household picture. On a repeating task, the change shows on every day.' },
    ],
    fixes: ['Editing a household habit now keeps the icon you pick. Before, it went back to a check mark when you saved.'] },
  { version: '3.16.0', date: '2026-12-15',
    items: [
      { kind: 'look', title: 'One line for whose turn it is', text: 'On a household task that people take turns on, the row now shows one line: the turns symbol, the picture of the person whose turn it is, and “Maddie’s turn.” The separate picture and name above it are gone.' },
    ],
    fixes: [] },
  { version: '3.15.2', date: '2026-12-15',
    items: [],
    fixes: ['A times-a-week household task for Everyone now counts each person on their own days. Before, an owner outside the group saw a day count only when everyone did it that same day, and the task’s details did the same.', 'Times-a-week household tasks no longer show “Past due” or “Not done” on a single day, the same as your own times-a-week tasks.'] },
  { version: '3.15.1', date: '2026-12-15',
    items: [],
    fixes: ['A times-a-week task no longer shows the “Must be done on this day” box. It never did anything for those tasks, since they have no set day.'] },
  { version: '3.15.0', date: '2026-12-15',
    items: [
      { kind: 'feature', title: 'Times a week', text: 'Pick Times a week… under Repeat to make a task like “Walk the dog, 4 times a week.” It shows every day, with dots and “2 of 4 this week,” until it’s done that many times. Then it’s gone until the week starts over on Sunday. It can be checked off once a day. If every day left is needed to reach the count, the row says so, and a reminder goes out at 8 AM that day. The task’s details show how many it got in the weeks before.' },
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
