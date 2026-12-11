// What's new: the release list (data) and the release notes, as text only (no tour, no animations).
// Each release: add an object at the TOP of RELEASES (newest first) and drop the oldest, so 10 stay:
//   { version, date: 'YYYY-MM-DD', items: [{ kind: 'feature' | 'change' | 'look', title, text }], fixes: ['…'] }
// Plain words, no jargon. localStorage `dailyTracker:whatsNewSeen` holds the last version seen.
import { h, openSheet } from './ui.js';
import { icon } from './icons.js';
import { APP_VERSION, getState } from './store.js';
import { fmtDateShort } from './dates.js';

export const RELEASES = [
  { version: '2.4.2', date: '2026-12-11',
    items: [
      { kind: 'change', title: 'What’s new shows the last 10 updates', text: 'Settings › What’s new now lists the ten most recent updates instead of every one since the start.' },
    ],
    fixes: ['Behind-the-scenes tidy-up of the sync code; nothing changes in how syncing works.'] },
  { version: '2.4.1', date: '2026-12-10',
    items: [
      { kind: 'change', title: 'Done notifications wait for the sync', text: 'When someone checks off an item you follow, the notification is sent only after their check-off has synced, so it’s already done when you open the app. If they close the app too quickly, the notification comes the next time they open it.' },
      { kind: 'change', title: 'Checking off from someone’s Today', text: 'When an owner checks off a task while viewing a member’s Today, it counts as if the member did it, so the member isn’t asked to say thanks.' },
      { kind: 'change', title: 'Thank-you cards show once', text: 'A thank-you card appears the first time you open the app after someone did your task. If you close it without answering, it doesn’t come back. Long-press the task and choose Send a thank you anytime.' },
    ],
    fixes: ['A check-off now starts syncing right away instead of after a short pause.'] },
  { version: '2.4.0', date: '2026-12-10',
    items: [
      { kind: 'look', title: 'A new Reminders page', text: 'Settings › Reminders starts with the notifications switch. My Reminders lists your habits, repeating tasks and upcoming one-time tasks, each with its time and an on/off switch. Below it, tap a household member or a household task or habit to choose Off, Done, Late or Both right there.' },
      { kind: 'change', title: 'Owners follow household items', text: 'Every owner follows a new household task or habit by default (uncheck anyone in Followed by). Members get its notifications only when it’s assigned to them. Owners don’t follow members’ own tasks and habits unless they choose to.' },
      { kind: 'change', title: 'Simpler task form', text: 'Duration is gone, Start time is now Time, and the reminder choice appears once a time is set. New tasks no longer get a 6 AM reminder.' },
      { kind: 'feature', title: 'Noon check-in', text: 'If you haven’t opened the app by noon and still have tasks for today, a notification tells you how many. Tap it to open Today.' },
      { kind: 'change', title: 'Another person’s Settings', text: 'While you’re looking at someone’s account, Settings shows their own Settings as they see it (view-only), and the banner says “<name>’s account”.' },
    ],
    fixes: ['Habits done a few times a week, and Everyone household items, can now send a late notification.'] },
  { version: '2.3.0', date: '2026-12-10',
    items: [
      { kind: 'feature', title: 'Household notifications list', text: 'Settings › Reminders now lists everyone and every household task or habit you follow. Tap one to change what it tells you or stop following it. One-time tasks that are already done aren’t shown.' },
      { kind: 'change', title: 'No automatic following', text: 'A new household task is followed only by the person who made it. Other owners are no longer added for you.' },
      { kind: 'change', title: 'Owner or member in the menu', text: 'The people in your account menu now say Owner or Member. While you’re looking at someone’s day, Completed tasks, Notifications and Settings open theirs.' },
      { kind: 'look', title: 'Cleaner week strip', text: 'The handle under the week strip on Today is gone (pull the strip down to open the month), and the Mine | Household switch sits right below it.' },
    ],
    fixes: [] },
  { version: '2.2.3', date: '2026-12-10',
    items: [
      { kind: 'change', title: 'Updates install themselves', text: 'When a new version is ready, the app switches to it on its own as soon as you aren’t typing or have a form open. No more Reload button.' },
      { kind: 'change', title: 'A What’s new banner', text: 'After an update a small banner says what version you’re on. Tap it to read what changed, or swipe it away.' },
    ],
    fixes: [] },
  { version: '2.2.2', date: '2026-12-10',
    items: [
      { kind: 'change', title: 'What’s new is plain text', text: 'After an update, the app shows what changed as a short list instead of an animated tour. Settings › What’s new still lists every update.' },
    ],
    fixes: [] },
  { version: '2.2.1', date: '2026-12-10',
    items: [
      { kind: 'look', title: 'A clearer thank-you card', text: 'The card now says who did which task, for you, and when. Tap one of three illustrated replies to send it right away, or Add a message to write your own. Not now closes it.' },
    ],
    fixes: [] },
  { version: '2.2.0', date: '2026-12-10',
    items: [
      { kind: 'feature', title: 'Send a thank you', text: 'Press and hold any household task someone else completed and tap Send a thank you. Pick a quick reply or write your own; they get it as a notification.' },
      { kind: 'change', title: 'Thank-you prompts for your tasks', text: 'The thank-you card now comes up only when a task assigned to you was done by someone else: your own task, your turn on a Take turns task, or an Anyone can complete task you\'re assigned to. Following a task, or being one of the others who can check it off, no longer brings it up. Each completion is asked about only once: close the card and it won\'t come back (press and hold the task to thank them later).' },
      { kind: 'change', title: 'Weather is gone', text: 'The weather line on Today and its settings have been removed, and the app no longer asks for your location.' },
    ],
    fixes: [] },
  { version: '2.1.0', date: '2026-12-10',
    items: [
      { kind: 'change', title: 'Assigning household tasks', text: 'With two or more people, choose Everyone separately (each person does their own) or Anyone can complete (one check does it for all). Anyone can complete shows in each person\'s own list.' },
      { kind: 'feature', title: 'Let others check it off', text: 'Switch on Let others check it off and pick who can help: everyone else in the household, or just the people you choose. It works for one person too, even yourself, and makes it a Family task.' },
      { kind: 'change', title: 'Take turns order', text: 'Take turns is now a switch under Anyone can complete. Drag the people\'s cards next to the numbers to set the order. Helpers you pick can check it off too.' },
      { kind: 'look', title: 'Family colour', text: 'Family tasks have their own colour and say Family on their side bar. A task for just one person, or Everyone separately, looks like an ordinary task.' },
      { kind: 'change', title: 'Up to date before you edit', text: 'When you open the app, it gets the latest changes first (Updating…). Anything you tap meanwhile happens right after, on the latest version, so you don\'t undo someone else\'s change. Edit forms only save what you changed.' },
      { kind: 'change', title: 'Habits live in Stats', text: 'The Habits tab is gone. Stats › Habits lists your habits (add, reorder, archive) and tapping a habit opens its page.' },
      { kind: 'change', title: 'Habit page', text: 'The month calendar is at the top: tap days to mark them done. The separate tap-to-toggle-today button is gone.' },
      { kind: 'look', title: 'Household tab', text: 'Rows on the Household tab look and swipe like the rows on Mine.' },
      { kind: 'change', title: 'Your account in the avatar menu', text: 'Tap your own account at the top of the avatar menu to go back to your day; it shows the check while you\'re on it.' },
    ],
    fixes: [
      'Thank-you notes now say who sent them, and Notification history shows the sender and the message.',
      'Notifications say what was done and by whom, and tapping one opens that item. Household notifications no longer fall back to a vague "open the app to see".',
      'Setting your first reminder turns on reminders with the app closed right away, instead of on the next app open.',
      'When someone completes a household task you follow, you get one notification instead of two.',
      'Viewing someone else\'s day shows just their name in the bar, without the username.',
    ] },
  { version: '2.0.0', date: '2026-12-09',
    items: [
      { kind: 'feature', title: 'Say thank you', text: 'When someone does a task for you, or finishes one you follow, a card lets you thank them with a quick reply or your own message. They get it as a notification, and both of you find it in Notification history.' },
      { kind: 'feature', title: 'Take turns', text: 'Assign a household task to two or more people and choose Take turns: each day (or each time it repeats) it goes to the next person. History shows whose turn it was and who did it.' },
      { kind: 'feature', title: 'Reminders on household tasks', text: 'Household tasks can have a reminder. It goes to the people the task is assigned to (on Take turns, only that day\'s person), even if they haven\'t opened the app since, and stops once the task is done.' },
      { kind: 'feature', title: 'Done for you', text: 'When someone else does a task that was assigned to you, you\'re told who did it.' },
      { kind: 'feature', title: 'Household settings tabs', text: 'Settings › Household has People, History and Habits & Tasks. Habits & Tasks lists household habits, and tasks with repeating ones first, then upcoming ones by date.' },
      { kind: 'feature', title: 'Reorder people', text: 'Drag people in Settings › Household › People into the order you like. Your order is used wherever you see household people listed.' },
      { kind: 'feature', title: 'Anyone can do', text: 'Household tasks anyone can check off now show on Mine in an Anyone can do group, so they\'re easy to find.' },
      { kind: 'feature', title: 'See your upcoming reminders', text: 'Tap the reminders count in Settings to see what\'s coming in the next 7 days, including household tasks assigned to you.' },
      { kind: 'change', title: 'Closed-app reminders are automatic', text: 'There\'s no switch any more: once notifications are allowed, reminders arrive even when the app is closed. In Safari on iPhone or iPad, Settings shows how to add the app to your Home Screen to get them.' },
      { kind: 'change', title: 'Someone else\'s day', text: 'Viewing another person\'s day shows a slim bar with their name and Back to mine. Your own account is at the top of the avatar menu: tap it to go back too.' },
      { kind: 'change', title: 'Household tab swipes', text: 'Swipe left to check off (all the way: Nudge). Swipe right to edit (all the way: View details). Watch and Hide are gone from the press-and-hold menu: follow items from their details, and hidden items show again.' },
      { kind: 'change', title: 'Follow household habits', text: 'Household habits can be followed from their details too. Items you watched before are now followed.' },
    ],
    fixes: [
      'Household notifications that showed only "Household update" now show their text; one that can\'t be read still says what kind it is and opens Notification history.',
    ],
  },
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
  // Swipe away: up or sideways past 40 px dismisses; less springs back.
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
 * Called once at app start. A brand-new install (onboarding not done) just records the version, silently.
 * An update shows the What's new banner once no welcome tour or sign-in/setup gate is up, then records it.
 * Browser automation (navigator.webdriver) skips it unless localStorage `dailyTracker:whatsNewTest` is set, so
 * older test suites that seed data without the key are not covered by the banner.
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
    if (!getState().settings.onboarded) { writeSeen(APP_VERSION); return; } // reset/sign-in flow in between: treat as fresh
    if (document.querySelector('.onboarding') || document.hidden) { setTimeout(tick, 1000); return; }
    writeSeen(APP_VERSION);
    showUpdateBanner(list);
  };
  setTimeout(tick, 800);
}
