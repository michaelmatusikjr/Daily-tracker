// What's new: newest release on top, keep 10. { version, date, items: [{ kind: 'feature'|'change'|'look', title, text }], fixes: [] }
// `dailyTracker:whatsNewSeen` holds the last version seen.
import { h, openSheet } from './ui.js';
import { icon } from './icons.js';
import { APP_VERSION, getState } from './store.js';
import { fmtDateShort } from './dates.js';

export const RELEASES = [
  { version: '3.10.0', date: '2026-12-14',
    items: [
      { kind: 'feature', title: 'A household photo', text: 'Owners can add a photo in Settings › Household. It marks household tasks and habits on Today in place of the colored side bar. It also stands for Everyone when you pick whose stats to see. Until a photo is added, a small house shows instead.' },
      { kind: 'feature', title: 'A picture for each task', text: 'Your tasks show a picture picked from the title, like a tooth for “Call the dentist”, in place of the gray square. To choose your own, tap Change under Picture in the task form.' },
      { kind: 'look', title: 'Times under the title', text: 'Scheduled tasks and habits show their time on the line under the title, so the title gets the full width of the row.' },
      { kind: 'look', title: 'Tighter rows, roomier lists', text: 'The colored side bars are gone, which closes the gap at the left of each row, and there’s more space between your Anytime list and the household one.' },
    ],
    fixes: [] },
  { version: '3.9.1', date: '2026-12-14',
    items: [
      { kind: 'look', title: 'Roomier + menu', text: 'The Task, Habit and Workout buttons that fan out from + are bigger, with larger words, and sit farther apart so they no longer overlap, even on the smallest iPhone.' },
    ],
    fixes: [] },
  { version: '3.9.0', date: '2026-12-14',
    items: [
      { kind: 'change', title: 'Simpler household assigning', text: 'When you add a task or habit, pick Just me, Someone else, Take turns (for repeating tasks) or Everyone separately. Every other choice is under More options, and a line at the bottom says in plain words who does it and who gets the reminder.' },
      { kind: 'change', title: 'Clearer Stats', text: 'The Habits tile now says how many habits were due so far (like “3 of 5 due so far”), so a lone early check-off no longer reads as 100%. The Tasks card adds “Still to do today”.' },
      { kind: 'change', title: 'Deleting a repeating task', text: 'The choices now name the day, like “Just Mon, Dec 14”. The Undo message shows near the bottom of the screen instead of covering the top.' },
      { kind: 'feature', title: 'Back up your data', text: 'If you aren’t signed in, the Account sheet explains that your data lives only on this phone and offers a Back up or sign in button.' },
      { kind: 'look', title: 'Tidier menus and words', text: 'In a task’s details, More no longer repeats Edit and Mark done. Settings › Reminders warns when notices are off on this phone, settings descriptions match what’s inside, and the app uses American spellings throughout.' },
    ],
    fixes: ['Screen readers read “Compared with null” on the All time Stats tiles. They now say “Summary”.'] },
  { version: '3.8.0', date: '2026-12-14',
    items: [
      { kind: 'feature', title: 'Workouts check off a habit', text: 'Open a habit and turn on “Linked to workouts”, and logging any workout checks it off for that day. The example Workout habit is linked for you.' },
      { kind: 'change', title: '1-rep max', text: 'The 1-rep max now comes only from sets of exactly one rep, so a heavy set of 3 no longer counts as one. Your first single shows as “First 1-rep max”.' },
      { kind: 'change', title: 'Easier new exercises', text: 'A new exercise starts on the equipment its name suggests (Goblet squat: Kettlebell), which you can change. Strength or Cardio comes first, Cardio needs no equipment, and the “pick the equipment” message now sits right under the choices.' },
      { kind: 'change', title: 'Ending a workout early', text: 'Complete workout stays small until your last set. Ending sooner asks “End with N sets left?” first.' },
      { kind: 'look', title: 'Habit history', text: 'Days before a habit started are blank in its month and history grid, the grid fits the screen (6 months on a phone), and it says “1 completion”.' },
      { kind: 'look', title: 'Workout categories', text: 'The category filter on Workouts is a row of chips, shown once you have exercises in 2 or more categories.' },
    ],
    fixes: [] },
  { version: '3.7.0', date: '2026-12-14',
    items: [
      { kind: 'feature', title: 'A new + button', text: 'Tap + on Today and pick Task, Habit or Workout from the little fan of buttons, or press and hold + and slide to one. Quick add is gone, so every new task gets the full form, with repeats. Return still adds the task.' },
      { kind: 'change', title: 'A quicker start', text: 'New phones now see one welcome screen (your name and an optional set of example habits) and go straight to Today. Small hints on Today show the rest, like pulling down on the week to see the month.' },
      { kind: 'change', title: 'Missed and Done', text: 'Anything you missed now sits in its own Missed group at the top of Today with a red “Missed” label. Finished items gather in a Done group at the very bottom.' },
      { kind: 'look', title: 'Calmer rows', text: 'The Habit and Task labels on Today rows are gone, tasks get a checkbox icon so titles line up, and times fit on one line. In dark mode the check circles are brighter. The + button no longer covers the last row.' },
      { kind: 'change', title: 'Turn on reminders', text: 'When reminders are off on this phone, one notice at the top of Today has a button to turn them on, in place of a bell on every row.' },
    ],
    fixes: [] },
  { version: '3.6.0', date: '2026-12-14',
    items: [
      { kind: 'feature', title: 'Bring back a deleted day', text: 'Open a repeating household task (Settings › Household › Tasks) to see the days deleted from it, each with Restore. A restored day comes back for everyone, with any check-off it had, also in Stats › Pitched in. If you deleted “This and every one after”, you can bring those days back too. Days skipped with I’m away show here as well. Only owners see this list.' },
    ],
    fixes: [] },
  { version: '3.5.1', date: '2026-12-14',
    items: [],
    fixes: ['Deleting just one day of a repeating household task left that day’s check-off in Stats › Pitched in and in the household history. It now goes with the day. A household task deleted for good no longer shows in Pitched in either; the history page still lists it as a deleted item.'] },
  { version: '3.5.0', date: '2026-12-14',
    items: [
      { kind: 'feature', title: 'Morning and afternoon task lists', text: 'Each morning you get a notice with your anytime tasks for the day, including household tasks that are yours that day. In the afternoon, another notice lists the ones still not done. They come at 6 AM and 4 PM unless you change them in Settings › Reminders, under Anytime task lists, where each one can also be turned off.' },
    ],
    fixes: [] },
  { version: '3.4.1', date: '2026-12-14',
    items: [
      { kind: 'look', title: 'Bigger pictures', text: 'People’s pictures on task rows are a third bigger and overlap less, and the pictures in Nudge, Check off for and hand-off lists are bigger too, so it’s easier to see who’s who.' },
    ],
    fixes: [] },
  { version: '3.4.0', date: '2026-12-14',
    items: [
      { kind: 'change', title: 'One Today list', text: 'The Mine and Household tabs on Today are gone. Other people’s household tasks and habits now sit in your own Schedule and Anytime, by time, with the person’s picture and in lighter text so yours stand out. The ones you can check off say “you can help”.' },
      { kind: 'change', title: 'Household task or habit', text: 'When you make or edit a shared item, the switch now says Household task or Household habit. Everyone in the household can see it, and the people you tick can check it off too. Owners aren’t listed because they always can. Items that were set to let others check off are household items now.' },
      { kind: 'feature', title: 'Check off or nudge from your own row', text: 'Owners can use Check off for… and Nudge… from the menu on their own shared items on Today.' },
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
