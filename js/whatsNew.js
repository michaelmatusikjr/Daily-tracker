// What's new. Each release: add an object at the TOP and drop the oldest, so 10 stay:
//   { version, date: 'YYYY-MM-DD', items: [{ kind: 'feature' | 'change' | 'look', title, text }], fixes: ['…'] }
// Plain words. `dailyTracker:whatsNewSeen` holds the last version seen.
import { h, openSheet } from './ui.js';
import { icon } from './icons.js';
import { APP_VERSION, getState } from './store.js';
import { fmtDateShort } from './dates.js';

export const RELEASES = [
  { version: '3.1.0', date: '2026-12-12',
    items: [
      { kind: 'feature', title: 'Link Google for someone', text: 'Owners can link a member’s Google account: Settings › Household, tap the person, then Link Google, and continue with their Google account. Settings › Household shows how many people have Google linked. This is the first step to signing in with Google only.' },
    ],
    fixes: [] },
  { version: '3.0.0', date: '2026-12-12',
    items: [
      { kind: 'change', title: 'Forgot your password?', text: 'An owner of your household can set a new password for you: Settings › Household, tap the person, then Reset password. You can also sign in with a passkey and change your password in Settings › Account without the old one.' },
      { kind: 'change', title: 'Recovery keys are gone', text: 'Recovery keys and approving a new phone from another one aren’t needed any more. A new phone signs in with your password, a passkey or Google.' },
      { kind: 'change', title: 'Notices you can read anywhere', text: 'Household notices show the same on every phone, so a re-linked phone no longer shows unreadable notices.' },
    ],
    fixes: [] },
  { version: '2.9.5', date: '2026-12-12',
    items: [],
    fixes: ['Opening the app after it sat in the background could ask for your password again, because iPhone briefly lost the app’s saved sign-in storage. Now the app tries again and stays signed in.'] },
  { version: '2.9.4', date: '2026-12-12',
    items: [{ kind: 'change', title: 'Undoing a check-off', text: 'In a household, members can undo only what they checked off themselves. Owners can undo anyone’s.' }],
    fixes: [] },
  { version: '2.9.3', date: '2026-12-12',
    items: [],
    fixes: ['After closing the keyboard or switching back from another app, the bottom bar and + button could get stuck in the middle of the screen, covering your list until you reopened the app. Now they snap back to the bottom on their own.'] },
  { version: '2.9.2', date: '2026-12-12',
    items: [{ kind: 'change', title: 'Shared tasks count too', text: 'When a task is shared by two or more people and someone else does it, Stats counts it as pitching in for each of them. The person who did it is counted once.' }],
    fixes: [] },
  { version: '2.9.1', date: '2026-12-12',
    items: [],
    fixes: ['When someone helped with a task that belongs to one person, like feeding the dogs for someone else, Stats didn’t count it as pitching in. Now it does, for past check-offs too.'] },
  { version: '2.9.0', date: '2026-12-12',
    items: [
      { kind: 'change', title: 'Simpler sync', text: 'Your account’s data is no longer scrambled on the server, which makes syncing simpler and faster to fix. The first time each phone opens this version it switches its own account over, once. Your password still keeps other people out.' },
    ],
    fixes: [] },
  { version: '2.8.1', date: '2026-12-12',
    items: [
      { kind: 'feature', title: 'I’m away', text: 'Settings › Household › I’m away. Pick your dates, then choose for each task: skip those days, move a one-time task to when you’re back, put it up for grabs, give it to someone, or ask an owner to find someone. Others in the household see that you’re away.' },
      { kind: 'feature', title: 'Owners can find someone', text: 'When someone who’s away asks an owner for help, the owner gets a Find someone button on the Requests card, and an Away card for take-turns tasks.' },
    ],
    fixes: ['On a take-turns task, Just this turn and For a while listed people who don’t take turns, and picking them did nothing. Now only people who take turns are listed.'] },
  { version: '2.8.0', date: '2026-12-12',
    items: [
      { kind: 'change', title: 'Journal removed', text: 'The Journal tab, its quick add and its reminder are gone, and journal entries are deleted from this phone and your account. Sleep tracking stays, with its own page in Settings › Sleep and on Stats.' },
      { kind: 'change', title: 'Task photos removed', text: 'Tasks no longer have photos. Photos already added are deleted from this phone and your account, which frees up storage. Habit pictures stay.' },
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
