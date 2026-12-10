// App bootstrap: routing, rendering, timers, PWA wiring.
import { initSelectPickers } from './picker.js';
import { load, subscribe, getState, getLoadFailure, resolveLoadFailure, onSaveError, onSaveOk, getActiveProfile, handleStorageEvent, pendingLegacy, resolveLegacy, legacyTargetProfile, isStorageOk } from './store.js';
import { ctx } from './ctx.js';
import { h, closeAllSheets, isSheetOpen, confirmDialog, toast, choose } from './ui.js';
import { takeover } from './takeover.js';
import { icon } from './icons.js';
import { applyTheme } from './theme.js';
import { todayKey, monthStart, isValidKey } from './dates.js';
import { renderToday, resetCalendar } from './views/today.js';
import { renderHabitDetail } from './views/habitDetail.js';
import { renderStats } from './views/stats.js';
import { renderJournal } from './views/journal.js';
import { renderSettings } from './views/settings.js';
import { openQuickAdd, openHabitForm } from './forms.js';
import { maybeNudge } from './nudge.js';
import { maybeShowRemovedNotice } from './ownServer.js';
import { showOnboarding, startFirstRun, startInviteFlow } from './onboarding.js';
import { initWhatsNew } from './whatsNew.js';
import { initSleepPrompt } from './sleep.js';
import { captureInviteFromUrl, clearPendingInvite } from './invites.js';
import * as HH from './household.js';
import { openJoinLink, maybeShowGone } from './householdUi.js';
import { registerSW, onInstallChange, safeReload } from './pwa.js';
import { reschedule } from './notify.js';
import { initPush, scheduleSync, onPushChange } from './push.js';
import { renderWorkouts, renderExercise } from './views/workouts.js';
import { openWorkoutForm } from './workoutForm.js';
import { openStartOrLog, activeBanner, getActive, openWorkoutScreen } from './activeWorkout.js';
import { openJournalForm } from './journalForm.js';
import { openProfileEditor } from './profiles.js';
import { startupAccountCheck } from './secUpdate.js';
import { initApprovals } from './deviceLink.js';
import { save, takeWorkoutHabitNote, APP_VERSION as APP_VERSION_STR, storedDataProfileIds, getProfiles, readProfileState, switchProfile, freezeStorage } from './store.js';
import { openTaskView } from './taskView.js';
import { openHabitView } from './habitSheet.js';
import { renderCompleted } from './views/completed.js';
import { collectGarbage } from './attachments.js';
import { goToStorage } from './clearCompleted.js';
import { initNoZoom, resetZoomIfStuck } from './noZoom.js';
import { initKeyboard, resetKeyboardState } from './keyboard.js';
import { reconcileDeviceProfiles, reconcileFailed } from './account.js';
import { takeDisplayNameRefusal } from './sync.js';
import { initSync, onSyncChange, profileReset, syncState, forgetKept, hasAccount, accountsAvailable, isSynced, isSignedIn, syncNow } from './sync.js';
import { initFreshGate } from './freshGate.js';
import { updateProfile, getExternal, normalizeProfileName } from './store.js';
import { initWatch } from './watch.js';
import { initHhRemind } from './hhRemind.js';
import { initThanks, showPending } from './thanks.js';
import { refreshWeather } from './weather.js';
import { mergedId } from './combine.js';
import { flushNotifications } from './notifyLog.js';
import { finalTarget, getRetired } from './store.js';

const TABS = [
  { id: 'today', label: 'Today', icon: 'today' },
  { id: 'workouts', label: 'Workouts', icon: 'dumbbell' },
  { id: 'stats', label: 'Stats', icon: 'stats' },
  { id: 'journal', label: 'Journal', icon: 'book' },
  { id: 'settings', label: 'Settings', icon: 'settings', desktopOnly: true },
];
// On phones Settings has no tab: it opens from the profile menu (avatar on Today) or #settings.
// The wide-screen side nav also lists it.
const TITLES = { completed: 'Completed', today: 'Today', habit: 'Habit', workouts: 'Workouts', exercise: 'Exercise', stats: 'Stats', journal: 'Journal', settings: 'Settings' };

const main = document.getElementById('main');
const nav = document.getElementById('nav');
let lastRoute = null;
let lastTabIdx = -1;
const tabIdxOf = (name) => TABS.findIndex((t) => t.id === (name === 'habit' ? 'stats' : name === 'exercise' ? 'workouts' : name));
let lastToday = todayKey();

function parseRoute() {
  const [name, ...rest] = location.hash.replace(/^#\/?/, '').split('/');
  const arg = rest.join('/');
  // The Calendar tab is gone: an old "#calendar" link opens Today with the month calendar pulled down.
  if (name === 'calendar') return { name: 'today', arg: null, legacyCalendar: true };
  // 2.1.0: the Habits tab is gone; an old "#habits" link opens Stats › Habits (#172 item 13).
  if (name === 'habits') return { name: 'stats', arg: null, legacyHabits: true };
  return { name: TITLES[name] ? name : 'today', arg: arg ? decodeURIComponent(arg) : null };
}

function buildNav() {
  nav.replaceChildren(
    h('div.nav-brand', h('span.brand-mark', { 'aria-hidden': 'true' }, icon('check', { size: 16 })), h('span', 'Daily Tracker')),
    ...TABS.map((t) => h(`a.nav-item${t.desktopOnly ? '.desktop-only' : ''}`, {
      href: '#' + t.id, dataset: { tab: t.id },
      // Tapping the Today tab always means "today" (calendar day taps set a date explicitly).
      onclick: t.id === 'today' ? () => { ctx.ui.date = todayKey(); if (parseRoute().name === 'today') render(); } : null,
    },
      h('span.nav-icon', icon(t.icon, { size: 22 })), h('span.nav-label', t.label))));
}

/**
 * "#open/task|habit/<profileId>/<id>/<date>" (a tapped reminder): switch profile if needed, show
 * Today on that date, highlight the item and open its action menu. The hash is replaced with
 * "#today" first, so back/reload don't trigger it again.
 */
function openDeepLink(hash = location.hash) {
  if (/^#open\/notifs(\/|$)/.test(hash)) { // Notification history, at one entry (a thanks push, an unreadable household push; #171 items 4 and 10)
    try { history.replaceState(null, '', '#today'); } catch { /* ignore */ }
    closeAllSheets();
    ctx.ui.date = todayKey();
    render();
    let focus = '';
    try { focus = decodeURIComponent(hash.slice('#open/notifs/'.length)); } catch { /* ignore */ }
    import('./notifyLog.js').then(async (mod) => { const to = await mod.itemLinkOf(focus).catch(() => null); if (to) openDeepLink(to); else mod.openNotifications({ focus }); }).catch(() => {});
    return;
  }
  if (/^#open\/hhf?\//.test(hash)) { // a household notification (#156/#157): the item's details card, in that person's day when it isn't the signed-in person's own
    try { history.replaceState(null, '', '#today'); } catch { /* ignore */ }
    closeAllSheets();
    ctx.ui.date = todayKey();
    render();
    import('./householdTab.js').then((mod) => mod.openHhLink(hash)).then((own) => { if (own) openDeepLink(own); else setTimeout(() => { try { showPending(); } catch { /* ignore */ } }, 700); }).catch(() => {});
    return;
  }
  const m = /^#open\/(task|habit|journal)\/([^/]+)\/([^/]+)\/(\d{4}-\d{2}-\d{2})$/.exec(hash);
  try { history.replaceState(null, '', '#today'); } catch { /* ignore */ }
  closeAllSheets();
  let kind, pid, id, date;
  try { [, kind, pid, id, date] = m.map((x) => decodeURIComponent(x)); } catch { m && (m.length = 0); }
  // #151: a profile combined into another one: its target, with the item's mapped id (a journal link: the date only).
  if (m && !getProfiles().some((p) => p.id === pid) && finalTarget(pid)) {
    const to = finalTarget(pid);
    if (kind !== 'journal') { let cur = pid; while (cur !== to && getRetired()[cur]) { id = mergedId(cur, kind, id); cur = getRetired()[cur].into; } }
    pid = to;
  }
  const profile = m && getProfiles().find((p) => p.id === pid);
  const data = profile && readProfileState(pid);
  const exists = data && (kind === 'journal' ? true : kind === 'task' ? data.tasks.some((t) => t.id === id) : data.habits.some((x) => x.id === id));
  if (!exists) {
    ctx.ui.date = todayKey();
    render();
    toast('That reminder’s item was deleted.', { force: true });
    return;
  }
  if (!isValidKey(date)) {
    ctx.ui.date = todayKey();
    render();
    toast('That reminder’s date isn’t valid – showing today.', { force: true });
    return;
  }
  if (getActiveProfile()?.id !== pid) {
    switchProfile(pid); // re-renders with fresh view state
    syncTheme(); // always that profile's theme + accent (also on a cold launch, before subscribe() runs)
    toast(`Switched to ${profile.name}`, { force: true });
  }
  if (kind === 'journal') { // the daily sleep / journal reminders (#53): open the Journal tab (the sleep one asks right away)
    if (id === 'sr') ctx.ui.statsSection = 'journal'; // the sleep reminder opens Stats › Journal (sleep)
    try { history.replaceState(null, '', id === 'sr' ? '#stats' : '#journal'); } catch { /* ignore */ }
    render();
    if (id === 'sr' && getState().settings.sleep.on) setTimeout(() => import('./sleep.js').then((m) => m.openSleepCheckin(todayKey())), 300);
    else if (id === 'jr') setTimeout(() => openJournalForm(todayKey()), 300);
    return;
  }
  ctx.ui.date = date;
  render();
  cancelRestore();
  // Highlight the row (if it shows on that day) and open the item's menu.
  const sel = kind === 'task' ? `.task[data-id="${CSS.escape(id)}"]` : `.habit-row[data-id="${CSS.escape(id)}"]`;
  const row = document.querySelector(sel);
  if (row) {
    row.scrollIntoView({ block: 'center' });
    cancelRestore();
    row.classList.add('pulse');
    setTimeout(() => row.classList.remove('pulse'), 2400);
    (row.querySelector('.task-main, .habit-row-main') || row.querySelector('button'))?.focus({ preventScroll: true });
  }
  // A task opens its View sheet (the row stays highlighted behind it); a habit opens its menu.
  if (kind === 'task') { setTimeout(() => openTaskView(id, date, { fromNotification: true }), row ? 350 : 0); return; }
  setTimeout(() => openHabitView(id, date, { fromNotification: true }), row ? 350 : 0);
}

/** Apply the active profile's theme + accent (no-op when unchanged). */
let lastSettingsSig = null;
function syncTheme() {
  const st = getState();
  applyTheme(st.settings);
  lastSettingsSig = JSON.stringify(st.settings);
}

/** Keeps --head-h (used for scroll padding/margins) equal to the fixed header's height. */
let headObserver = null;
function trackHeaderHeight(head) {
  headObserver?.disconnect();
  const set = () => document.documentElement.style.setProperty('--head-h', (head ? head.offsetHeight + 8 : 0) + 'px');
  set();
  if (head && 'ResizeObserver' in window) { headObserver = new ResizeObserver(set); headObserver.observe(head); }
}

// Pending post-render scroll restore: cancelled by user input or an explicit scroll (deep link), but
// not by generic scroll events (iOS focus scroll, scroll anchoring are what the restore undoes).
let restoreGen = 0;
let ownY = null;
function ownScrollTo(y) { ownY = y; window.scrollTo(0, y); }
const cancelRestore = () => { restoreGen++; };
for (const ev of ['touchstart', 'touchmove', 'wheel', 'keydown', 'pointerdown']) window.addEventListener(ev, cancelRestore, { passive: true, capture: true });
// A render counts as user-caused only shortly after real input inside main (focus is no signal: iOS
// doesn't focus tapped buttons, and main itself has focus after every tab change).
let lastMainInput = -Infinity;
const markMainInput = (e) => { if (e.target instanceof Node && main.contains(e.target)) lastMainInput = performance.now(); };
for (const ev of ['pointerup', 'click', 'change', 'input', 'keydown']) window.addEventListener(ev, markMainInput, { passive: true, capture: true });

/** Identity of a focused control: tag + role + aria-label (or text) and its ordinal among identical ones. */
function focusIdentity(el, sel) {
  const key = (e) => [e.tagName, e.getAttribute('role') || '', e.getAttribute('aria-label') || (e.textContent || '').trim().slice(0, 80)].join('|');
  const k = key(el);
  const same = [...main.querySelectorAll(sel)].filter((e) => key(e) === k);
  return { k, n: same.indexOf(el), key };
}
function findByIdentity(id, sel) {
  return [...main.querySelectorAll(sel)].filter((e) => id.key(e) === id.k)[id.n] || null;
}

function render() {
  if (location.hash.startsWith('#open/')) { openDeepLink(); return; }
  let { name, arg, legacyCalendar, legacyHabits } = parseRoute();
  if (legacyHabits) { ctx.ui.statsSection = 'habits'; try { history.replaceState(null, '', '#stats'); } catch { /* ignore */ } }
  if (legacyCalendar) { ctx.ui.calOpen = true; ctx.ui.calMonth = monthStart(ctx.ui.date); try { history.replaceState(null, '', '#today'); } catch { /* ignore */ } }
  // "#today/2026-11-20" (from a reminder notification) opens that day, then the URL tidies up.
  if (name === 'today' && arg && /^\d{4}-\d{2}-\d{2}$/.test(arg)) {
    ctx.ui.date = arg;
    try { history.replaceState(null, '', '#today'); } catch { /* ignore */ }
    arg = null;
  }
  const routeKey = name + '/' + (arg || '');
  const changedRoute = routeKey !== lastRoute;
  if (changedRoute) ctx.ui.mcOpen = false; // #80: leaving a screen collapses "Missed and completed"
  // Remember which control had focus so keyboard users keep their place.
  const fk = document.activeElement?.closest?.('[data-fk]')?.dataset.fk;
  // A same-screen re-render caused by the user's own tap/keyboard in the view (focus is inside main)
  // keeps the exact scroll position and the focused control (iOS otherwise scrolls to wherever focus
  // lands once the tapped button is replaced). Background renders (tick, sync, storage) never scroll.
  const FOCUSABLE = 'button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])';
  const ae = document.activeElement;
  const userRender = !changedRoute && performance.now() - lastMainInput < 1000;
  const scrollY = window.scrollY;
  const fid = !fk && !changedRoute && ae && ae !== document.body && ae !== main && main.contains(ae) ? focusIdentity(ae, FOCUSABLE) : null;
  let view;
  switch (name) {
    case 'habit': view = renderHabitDetail(arg); break;
    case 'stats': view = renderStats(); break;
    case 'journal': view = renderJournal(); break;
    case 'completed': view = renderCompleted(); break;
    case 'settings': view = renderSettings(arg); break;
    case 'workouts': view = renderWorkouts(); break;
    case 'exercise': view = renderExercise(arg); break;
    default: view = renderToday();
  }
  // Slide in from the side of the tapped tab, but only when the tab/route really changed (re-renders
  // happen every minute and on every data change). Sub-tabs (Habits/Workouts) set ctx.slide.
  const tabIdx = tabIdxOf(name);
  let dir = null;
  if (changedRoute && lastRoute !== null && tabIdx >= 0 && lastTabIdx >= 0 && tabIdx !== lastTabIdx) dir = tabIdx > lastTabIdx ? 'r' : 'l';
  else if (!changedRoute && ctx.slide) dir = ctx.slide;
  ctx.slide = null;
  // #119: a paused workout keeps a banner under the header (it reopens the full-screen workout).
  const banner = activeBanner();
  if (banner) { const head = view.querySelector('.app-head'); if (head) head.after(banner); else view.prepend(banner); }
  if (dir) view.classList.add('slide-' + dir);
  else if (changedRoute) view.classList.add('enter');
  lastTabIdx = tabIdx;
  const failure = getLoadFailure();
  if (failure) view.prepend(loadFailureCard(failure));
  main.replaceChildren(view);
  trackHeaderHeight(view.querySelector('.app-head'));
  ctx.anim.clear();
  const activeTab = name === 'habit' ? 'stats' : name === 'exercise' ? 'workouts' : name;
  nav.querySelectorAll('.nav-item').forEach((a) => {
    if (a.dataset.tab === activeTab) {
      if (changedRoute && lastRoute !== null && a.getAttribute('aria-current') !== 'page') {
        const ic = a.querySelector('.nav-icon');
        ic?.classList.add('bounce');
        setTimeout(() => ic?.classList.remove('bounce'), 400);
      }
      a.setAttribute('aria-current', 'page');
    } else a.removeAttribute('aria-current');
  });
  document.title = `${TITLES[name]} · Daily Tracker`;
  fab.hidden = name === 'settings' || name === 'stats';
  if (name !== 'today') { ctx.ui.calOpen = false; resetCalendar(); }
  fab.setAttribute('aria-label', name === 'habit' ? 'New habit' : name === 'workouts' ? 'Start or log workout' : name === 'exercise' ? 'Log workout' : name === 'journal' ? 'New journal entry' : 'Quick add');
  if (changedRoute) {
    window.scrollTo(0, 0);
    if (lastRoute !== null) main.focus({ preventScroll: true });
  } else {
    if (fk) document.querySelector(`[data-fk="${CSS.escape(fk)}"]`)?.focus({ preventScroll: true });
    else if (fid) findByIdentity(fid, FOCUSABLE)?.focus({ preventScroll: true });
    if (userRender) {
      if (window.scrollY !== scrollY) ownScrollTo(scrollY);
      // Again after layout settles (fonts/images, iOS's own focus scroll) – unless the user scrolled
      // or something else (a deep link, a "Show" button) scrolled in the meantime.
      const gen = ++restoreGen;
      requestAnimationFrame(() => { if (gen === restoreGen && parseRoute().name === name && Math.abs(window.scrollY - scrollY) > 1) ownScrollTo(scrollY); ownY = null; });
    }
  }
  if (ctx.ui.scrollTo) { // e.g. the "storage full" banner: land on Settings › Storage
    const target = document.getElementById(ctx.ui.scrollTo);
    ctx.ui.scrollTo = null;
    if (target) requestAnimationFrame(() => target.scrollIntoView({ block: 'start' }));
  }
  lastRoute = routeKey;
}

function loadFailureCard(failure) {
  const exportRaw = () => {
    const url = URL.createObjectURL(new Blob([failure.raw ?? ''], { type: 'application/json' }));
    const a = h('a', { href: url, download: `daily-tracker-unreadable-data-${todayKey()}.json` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  const reset = async () => {
    if (!(await confirmDialog('Start fresh?', 'The unreadable data stays stored as a backup on this device, but the app will start empty and save new changes.', { ok: 'Start fresh', danger: true }))) return;
    // A synced profile is downloaded again from the account instead of uploading the empty data
    // (marked before the reset is saved, so a sync in another window never sees it as edits).
    const pid = getActiveProfile().id;
    const refetch = profileReset(pid);
    // Not synced (e.g. a copy kept from an account while signed out): the empty start must never be
    // resumed against the kept shadow (that would tombstone the account's copy). Forgotten first.
    if (!refetch) await forgetKept([pid]).catch(() => {});
    resolveLoadFailure();
    if (refetch) toast('Started fresh. Your old data is kept as a backup; the account’s copy is being downloaded.', { force: true });
    else toast('Started fresh. Your old data is still kept as a backup.');
  };
  return h('section.card.warn-card.load-fail', { role: 'alert' },
    h('div',
      h('p.load-fail-title', 'We couldn’t read your saved data'),
      h('p.set-desc', 'Nothing has been overwritten: a backup is stored on this device. Changes are not saved until you choose what to do.'),
      h('div.set-actions',
        h('button.btn.secondary.small', { type: 'button', onclick: exportRaw }, icon('download', { size: 16 }), 'Export raw data'),
        h('button.btn.danger-ghost.small', { type: 'button', onclick: reset }, icon('refresh', { size: 16 }), 'Reset'))));
}

let legacyOpen = false;
const LEGACY_TITLE = 'Changes from an older version';
/** An old (pre-1.3) tab kept writing after the upgrade: offer to bring those changes in. */
async function offerLegacyMerge() {
  if (legacyOpen || !pendingLegacy()) return;
  legacyOpen = true;
  const target = legacyTargetProfile();
  const name = target?.name || 'your data';
  const choice = await choose(LEGACY_TITLE,
    'Changes made in an older version of the app were found (probably a tab that was still open during the update). What should happen to them?', [
      { value: 'merge', label: `Merge into ${name}`, style: 'primary' },
      { value: 'discard', label: 'Discard', style: 'danger' },
    ]);
  legacyOpen = false;
  if (!choice) return; // closed: ask again next time
  if (choice === 'discard' && !(await confirmDialog('Discard those changes?', 'They can’t be recovered afterwards.', { ok: 'Discard', danger: true }))) { offerLegacyMerge(); return; }
  const res = resolveLegacy(choice, target?.id);
  const msg = { Merged: `Merged into ${name}`, Added: 'Added', Discarded: 'Older changes discarded', Unreadable: 'Those changes couldn’t be read', 'Storage full': 'Couldn’t save – storage is full' }[res] || res;
  toast(msg, res === 'Storage full' ? { force: true, action: 'Storage', onAction: goToStorage } : { force: true });
}

function rollover() {
  const t = todayKey();
  if (t === lastToday) return false;
  if (ctx.ui.date === lastToday) ctx.ui.date = t;
  if (ctx.ui.calMonth === monthStart(lastToday)) ctx.ui.calMonth = monthStart(t);
  lastToday = t;
  return true;
}

const fab = h('button.fab', { type: 'button', 'aria-label': 'Quick add', onclick: () => {
  if (isSheetOpen()) return; // ignore double-taps while a sheet is open
  const { name } = parseRoute();
  if (name === 'habit') openHabitForm(null);
  else if (name === 'workouts') openStartOrLog();
  else if (name === 'exercise') openWorkoutForm(null, { exerciseId: parseRoute().arg });
  else if (name === 'journal') openJournalForm(todayKey());
  else openQuickAdd();
} }, icon('plus', { size: 28 }));

ctx.rerender = render;
ctx.openDeepLink = (hash) => openDeepLink(hash); // the Household tab's "View details" for an own item (#169)
ctx.setDate = (k) => { ctx.ui.date = k; if (parseRoute().name === 'today') render(); };
ctx.go = (route) => {
  if (location.hash === '#' + route) render(); else location.hash = '#' + route;
};

function init() {
  initNoZoom();
  initKeyboard();
  initSelectPickers(); // #49: dropdowns open an app-styled list on touch screens
  // A native <select> keeps its picker open on iOS if the page re-renders while it has focus: blur it first.
  document.addEventListener('change', (e) => { if (e.target instanceof HTMLSelectElement) e.target.blur(); }, true);
  const hhInvite = HH.inviteFromLocation(); // "#hh=…" (a household invite) is read and removed from the address too
  const invite = captureInviteFromUrl(); // "#invite=CODE" is read and removed from the address before anything else
  load();
  applyTheme(getState().settings);
  buildNav();
  document.body.append(fab);
  // Forced weather refresh (fresh position + forecast) when the selected location is "current".
  const forceWeather = (always = false) => {
    const w = getState().settings.weather;
    if (getState().settings.onboarded && w && w.on && (always || w.selected === 'current')) refreshWeather(w, { auto: true });
  };
  forceWeather(); // once per app launch, before the first render so its own refresh doesn't double up
  render();
  syncTheme(); // the first render may have switched profile (cold launch from a notification)
  let scheduleTimer;
  subscribe((st, info = {}) => {
    const sNow = JSON.stringify(st.settings);
    if (sNow !== lastSettingsSig) { applyTheme(st.settings); lastSettingsSig = sNow; }
    if (info.profileSwitched) {
      // Fresh view state for the other person.
      closeAllSheets();
      Object.assign(ctx.ui, { date: todayKey(), calMonth: monthStart(todayKey()), calOpen: false, statsSection: 'overview', statsMore: false, statsEx: null, insightIdx: 0, detailMonth: null, habitsReorder: false, showArchived: false, journalQuery: '', workoutFilter: 'all', workoutDays: 30 });
      applyTheme(st.settings); lastSettingsSig = sNow;
    }
    render();
    clearTimeout(scheduleTimer);
    scheduleTimer = setTimeout(reschedule, 300);
    scheduleSync(); // push server copy (debounced; no-op unless push is on)
  });
  window.addEventListener('hashchange', () => {
    // A household invite link opened while the app is running.
    if (/^#hh=/i.test(location.hash)) { const hi = HH.inviteFromLocation(); if (hi) { closeAllSheets(); openJoinLink(hi); return; } }
    // An invite link opened while the app is running: take the code out of the address and open the wizard.
    if (/^#invite=/i.test(location.hash)) { const inv = captureInviteFromUrl(); if (inv.present) {
        if (accountsAvailable() && !hasAccount()) startInviteFlow({ code: inv.code }); else clearPendingInvite();
        return;
      } }
    closeAllSheets(); render();
  });
  // Keyboard shortcut: "n" opens quick add.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'n' && !e.metaKey && !e.ctrlKey && !e.altKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) && !isSheetOpen() && !document.querySelector('.onboarding')) {
      e.preventDefault();
      fab.click();
    }
  });
  // Keep "now" line fresh and roll over at midnight.
  // Re-plan reminders when notification permission changes (e.g. allowed in browser settings).
  let lastPerm = 'Notification' in window ? Notification.permission : 'unsupported';
  setInterval(() => {
    const perm = 'Notification' in window ? Notification.permission : 'unsupported';
    if (perm !== lastPerm) { lastPerm = perm; reschedule(); }
    if (rollover()) reschedule();
    if (parseRoute().name === 'today' && !document.body.classList.contains('sheet-open') && !document.activeElement?.matches?.('textarea, input')) render();
  }, 60000);
  /** After the app comes back (overnight, screen lock): undo stale viewport/keyboard/scroll-lock state so the sticky header and tab bar stay pinned. */
  function resumeSafety() {
    resetKeyboardState();
    resetZoomIfStuck();
    if (!document.querySelector('.sheet-root')) document.body.classList.remove('sheet-open'); // a stuck lock also blocks re-renders
    const head = document.querySelector('.app-head');
    if (head) { head.style.position = 'relative'; void head.offsetHeight; head.style.position = ''; trackHeaderHeight(head); } // forces WebKit to recompute sticky
    if (nav) { nav.style.display = 'none'; void nav.offsetHeight; nav.style.display = ''; } // same for the fixed bar
    window.scrollTo(0, window.scrollY); // drops any horizontal offset, keeps the vertical position
  }
  window.addEventListener('pageshow', resumeSafety);
  flushNotifications(); // #170: at start
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    resumeSafety();
    flushNotifications();
    rollover();
    forceWeather(); // first, so the render below doesn't start a second forecast request
    if (!document.body.classList.contains('sheet-open')) render();
    reschedule();
  });
  onInstallChange(() => { if (parseRoute().name === 'settings') render(); });
  reschedule();
  if (getLoadFailure()) {
    // Make sure the warning is seen: no scroll restoration, start at the top, and a toast too.
    try { history.scrollRestoration = 'manual'; } catch { /* ignore */ }
    window.scrollTo(0, 0);
    // Some browsers still restore scroll after load; reset again while the warning is up.
    const toTop = () => { if (getLoadFailure()) window.scrollTo(0, 0); };
    window.addEventListener('load', () => { toTop(); requestAnimationFrame(toTop); });
    window.addEventListener('pageshow', toTop);
    setTimeout(() => takeover({
      emoji: '⚠️', kind: 'alert', autoDismiss: false, message: 'Saved data couldn’t be read. Changes are paused until you choose.',
      action: 'Show', onAction: () => window.scrollTo({ top: 0, behavior: 'smooth' }),
    }), 300);
  }
  // Alarms were removed in 1.2.0: drop their leftover runtime state.
  try { localStorage.removeItem('dailyTracker:alarmRuntime'); } catch { /* ignore */ }
  // Saving can fail when the device's storage is full (e.g. many profile photos).
  // A failed save shows a banner that stays until a save works again (success toasts are muted meanwhile).
  const banner = document.getElementById('save-banner');
  const showBanner = (on) => { banner.hidden = !on; };
  banner.querySelector('[data-action="storage"]')?.addEventListener('click', () => goToStorage());
  onSaveError(() => showBanner(true));
  onSaveOk(() => showBanner(false));
  if (!isStorageOk()) showBanner(true);
  // Changes from other tabs: the profile list, this profile's data, or an old-version tab.
  // "Erase this device" in another window (#131): block editing with an overlay and write nothing; reload when it is done, or after a
  // watchdog if that window died. The marker is `start:<ms>` then `done`; a stale one is cleared on load.
  const ERASING = 'dailyTracker:erasing', ERASE_WATCHDOG_MS = 60000;
  let eraseOverlay = null;
  const onErasing = (v) => {
    if (typeof v === 'string' && v.startsWith('start:')) {
      if (eraseOverlay) return;
      freezeStorage();
      eraseOverlay = h('div.erasing-overlay', { role: 'alertdialog', 'aria-modal': 'true', 'aria-label': 'Erasing this device' }, h('p', 'Erasing this device in another window…'));
      document.body.append(eraseOverlay);
      setTimeout(() => location.reload(), ERASE_WATCHDOG_MS);
    } else if (v === 'done') location.reload();
  };
  window.addEventListener('storage', (e) => { if (e.key === ERASING) onErasing(e.newValue); });
  try {
    const m = localStorage.getItem(ERASING);
    if (m === 'done') setTimeout(() => { try { localStorage.removeItem(ERASING); } catch { /* ignore */ } }, 3000);
    else if (m && !(Date.now() - Number(m.split(':')[1]) < 120000)) localStorage.removeItem(ERASING); // a stale start marker
  } catch { /* ignore */ }
  window.addEventListener('storage', (e) => {
    const r = handleStorageEvent(e);
    if (!r) return;
    if (r.deletedElsewhere) {
      toast('Your data was deleted in another window.', { force: true, duration: 6000 });
    }
    if (r.legacyChanged) offerLegacyMerge();
    if (r.legacyResolved && legacyOpen) {
      // Another window answered the same question: close ours.
      const t = [...document.querySelectorAll('.sheet-root .sheet-title')].find((x) => x.textContent === LEGACY_TITLE);
      t?.closest('.sheet')?.querySelector('.sheet-head .icon-btn')?.click();
      toast('Older-version changes were handled in another window', { force: true });
    }
    if (r.profileChanged || r.external) reschedule();
  });
  // When another tab activates a new version, reload so we never run old code against new data.
  navigator.serviceWorker?.addEventListener?.('message', (e) => {
    if (e.data?.type === 'NOTIF_LOGGED') flushNotifications(); // #170: the worker showed a push: move it into the synced history
    if (e.data?.type === 'APP_UPDATED' && e.data.version && e.data.version !== APP_VERSION_STR) safeReload(e.data.version);
    // A tapped reminder notification: show its day in this window.
    if (e.data?.type === 'OPEN_URL' && typeof e.data.url === 'string') {
      try { const u = new URL(e.data.url, location.href); if (u.origin === location.origin && u.hash) {
        closeAllSheets();
        // Handle a reminder link directly (a hashchange can be missed when the hash is unchanged).
        if (u.hash.startsWith('#open/')) { try { history.replaceState(null, '', u.hash); } catch { /* ignore */ } openDeepLink(u.hash); } else location.hash = u.hash;
      } } catch { /* ignore */ }
    }
  });
  onPushChange(() => { if (parseRoute().name === 'settings' && !isSheetOpen()) render(); });
  // Account changes (signed in/out, a profile now syncing) change the "On this device only" marks.
  let syncSig = null;
  // Account = profile (1.42.0): the account's display name wins; the profile's name follows it (empty display name: the profile's name stays).
  const followDisplayName = () => {
    try {
      const s = syncState(), p = getActiveProfile();
      if (hasAccount() && s.displayName && !s.pendingDisplayName && !(s.keepProfileName && p && p.name === normalizeProfileName(s.keepProfileName)) && p && !getExternal() && isSynced(p.id) && p.name !== normalizeProfileName(s.displayName)) updateProfile(p.id, { name: s.displayName });
    } catch { /* ignore */ }
  };
  // Device data that wasn't added to the account yet (a closed sheet, an interrupted merge) is asked about again at the next start.
  let reconcileTried = false; // once per start: "Decide later" isn't asked again until the next start
  let reconcileWanted = false; // the app started signed in: the check waits for the download if it isn't done yet
  const reconcileSoon = () => {
    if (reconcileTried) return;
    try {
      const s = syncState();
      if (!reconcileWanted) return;
      if (!hasAccount() || !s.pulled || s.locked || getExternal() || getProfiles().length < 2 || isSheetOpen() || document.querySelector('.onboarding')) return;
      if (!getProfiles().some((p) => isSynced(p.id))) return;
      reconcileTried = true;
      reconcileDeviceProfiles().catch(reconcileFailed);
    } catch { /* ignore */ }
  };
  if (hasAccount()) reconcileWanted = true;
  setTimeout(reconcileSoon, 2500);
  onSyncChange(() => {
    followDisplayName();
    { const why = takeDisplayNameRefusal(); if (why) toast(`The account’s name wasn’t changed: ${why}. This device keeps the new name.`, { force: true, duration: 8000 }); }
    if (!isSheetOpen()) reconcileSoon();
    if (!hasAccount()) setTimeout(() => maybeShowRemovedNotice(), 300); // the owner removed this account: one-time notice
    const s = syncState();
    const sig = JSON.stringify([!!s.accountId, s.synced || []]);
    if (sig === syncSig) return;
    syncSig = sig;
    if (!isSheetOpen() && !document.activeElement?.matches?.('input, textarea')) render();
  });
  // Household changes (people, invites, another person's profile): redraw Settings › Household while it is open; say once if removed.
  HH.onChange(() => {
    if (/^#settings\/household/.test(location.hash) && !isSheetOpen() && !document.activeElement?.matches?.('input, textarea')) render();
    maybeShowGone();
  });
  // Family items (households stage 3) changed (a sync, or an edit from another tab's records): redraw Today unless the user is mid-edit.
  HH.onFamilyChange(() => { if (parseRoute().name === 'today' && !isSheetOpen() && !document.activeElement?.matches?.('input, textarea')) render(); });
  if (hhInvite) setTimeout(() => openJoinLink(hhInvite), 300);
  else if ((invite.present || invite.code) && accountsAvailable() && !hasAccount()) startInviteFlow({ code: invite.code });
  else if (invite.present || invite.code) { clearPendingInvite(); if (!getState().settings.onboarded) startFirstRun(); }
  else if (!getState().settings.onboarded) startFirstRun();
  else if (getActiveProfile()?.introPending) setTimeout(() => openProfileEditor(getActiveProfile(), { intro: true, onDone: () => offerLegacyMerge() }), 400);
  else setTimeout(() => offerLegacyMerge(), 500);
  // #137: a workout still in progress when the app starts (it was closed meanwhile) reopens its full-screen workout.
  if (!(invite.present || invite.code) && getState().settings.onboarded && !getActiveProfile()?.introPending && getActive()) setTimeout(() => { if (!isSheetOpen() && !document.querySelector('.onboarding')) openWorkoutScreen(); }, 0);
  initWhatsNew();
  // 1.24.0 let several habits be linked to workouts; now there is one. Say so once (the data was already converted when loaded).
  const dropped = takeWorkoutHabitNote(getActiveProfile()?.id);
  if (dropped) { save(); setTimeout(() => toast('Workouts now check off one habit. We kept the first one you had linked; the other checks stay as ordinary checks. You can change it in Settings › Workouts.', { force: true, duration: 9000 }), 400); }
  initSleepPrompt();
  // #80: sending the app to the background collapses Today's "Missed and completed" (not remembered across a reload either).
  document.addEventListener('visibilitychange', () => { if (document.hidden && ctx.ui.mcOpen) { ctx.ui.mcOpen = false; if (parseRoute().name === 'today') render(); } });
  setTimeout(() => { if (!getActiveProfile()?.introPending && !maybeShowRemovedNotice()) maybeNudge(); }, 2500);
  registerSW();
  initPush();
  initSync();
  initFreshGate({ isSignedIn, syncNow, syncState }); // 2.1 (#172 item 17): edits wait for the first sync after an open / resume
  initWatch(); // households stage 4b: Watch / done notifications / the service worker's keys
  initHhRemind(); // 2.0: household reminders scheduled on the server by the owner's device
  initThanks(); // 2.0: the Thank-you card and the "did it for you" notice
  // A signed-in, unswitched account gets its Security update once per start; requests to approve a new device (#138).
  setTimeout(() => { if (hasAccount()) startupAccountCheck().catch(() => {}); }, 3000);
  if (accountsAvailable()) initApprovals();
  // Photos no task refers to any more (in any profile), e.g. after a delete whose Undo window ended
  // while the app was closed: clean up a moment after start.
  setTimeout(() => {
    const ids = new Set();
    const states = getProfiles().map((p) => readProfileState(p.id));
    if (states.some((x) => !x)) return; // a profile can't be read: don't guess what it refers to
    for (const st of states) for (const t of st.tasks || []) for (const a of t.attachments || []) ids.add(a.id);
    // Profiles whose data is still stored but missing from the index (damaged index): keep their photos.
    const listed = new Set(getProfiles().map((x) => x.id));
    const orphanDataIds = new Set(storedDataProfileIds().filter((x) => !listed.has(x)));
    collectGarbage(ids, Date.now(), orphanDataIds).catch(() => { /* storage unavailable: nothing to clean */ });
  }, 3000);
}

init();
