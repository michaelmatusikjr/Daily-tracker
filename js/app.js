// App bootstrap: routing, rendering, timers, PWA wiring.
import { initSelectPickers } from './picker.js';
import { load, subscribe, getState, getLoadFailure, resolveLoadFailure, onSaveError, onSaveOk, getActiveProfile, handleStorageEvent, pendingLegacy, resolveLegacy, legacyTargetProfile, isStorageOk } from './store.js';
import { ctx } from './ctx.js';
import { h, closeAllSheets, isSheetOpen, confirmDialog, toast, choose } from './ui.js';
import { takeover } from './takeover.js';
import { icon, appMark } from './icons.js';
import { applyTheme, showLook } from './theme.js';
import { hashNow, hashStep, initBack, swapHash } from './backStep.js';
import { todayKey, monthStart, isValidKey, onWeekStartChange } from './dates.js';
import { guideOn, guideShows, guideGo, guideTakes, guideTakesEntry, guideWaits, hasRequests, openGuideNotice, openMine, openOwnNews, openReview, openTheirNews, renderGuide, reviewHas } from './guide/index.js';
import { guideLook } from './guide/looks.js';
import { renderToday, resetCalendar } from './views/today.js';
import { renderHabitDetail } from './views/habitDetail.js';
import { renderStats, showHistory } from './views/stats.js';
import { renderSettings } from './views/settings.js';
import { openTaskForm, openHabitForm } from './forms.js';
import { addArc } from './addArc.js';
import { maybeNudge } from './nudge.js';
import { maybeShowRemovedNotice } from './ownServer.js';
import { showOnboarding, startFirstRun, startInviteFlow } from './onboarding.js';
import { initSleepPrompt } from './sleep.js';
import { captureInviteFromUrl, clearPendingInvite } from './invites.js';
import * as HH from './household.js';
import { openJoinLink, maybeShowGone } from './householdUi.js';
import { takeGoogleReturn, finishGoogleReturn } from './householdGoogle.js';
import { registerSW, onInstallChange, safeReload, isStandalone } from './pwa.js';
import { reschedule } from './notify.js';
import { initPush, scheduleSync, onPushChange } from './push.js';
import { renderWorkouts, renderExercise } from './views/workouts.js';
import { openWorkoutForm } from './workoutForm.js';
import { openStartOrLog, activeBanner, getActive, openWorkoutScreen, checkLeft } from './activeWorkout.js';
import { openProfileEditor } from './profiles.js';
import { save, takeWorkoutHabitNote, APP_VERSION as APP_VERSION_STR, getProfiles, readProfileState, switchProfile, freezeStorage } from './store.js';
import { openTaskView } from './taskView.js';
import { openHabitView } from './habitSheet.js';
import { dropPhotoStore } from './dropPhotos.js';
import { goToStorage } from './clearCompleted.js';
import { initNoZoom, resetZoomIfStuck } from './noZoom.js';
import { initTaps } from './taps.js';
import { initKeyboard, resetKeyboardState } from './keyboard.js';
import { initPinBars } from './pinBars.js';
import { initPortrait } from './portrait.js';
import { reconcileDeviceProfiles, reconcileFailed } from './account.js';
import { takeDisplayNameRefusal } from './sync.js';
import { initSync, onSyncChange, profileReset, syncState, forgetKept, hasAccount, accountsAvailable, isSynced, isSignedIn, syncNow } from './sync.js';
import { initFreshGate } from './freshGate.js';
import { updateProfile, getExternal, normalizeProfileName } from './store.js';
import { initWatch, scheduleSync as scheduleWatchSync } from './watch.js';
import { initHhRemind } from './hhRemind.js';
import { initDayLists, openDayCard } from './dayLists.js';
import { initThanks, openAsked, showPending } from './thanks.js';
import { mergedId } from './combine.js';
import { initTapLink, keepTap, linkOpened, takeTap } from './tapLink.js';
import { flushNotifications } from './notifyLog.js';
import { finalTarget, getRetired } from './store.js';

const GUIDE_TAB = { id: 'guide', label: 'Guide', icon: 'compass' };
const TABS = [
  { id: 'today', label: 'Today', icon: 'today' },
  { id: 'workouts', label: 'Workouts', icon: 'dumbbell' },
  { id: 'stats', label: 'Stats', icon: 'stats' },
  { id: 'settings', label: 'Settings', icon: 'settings', desktopOnly: true },
];
const TITLES = { guide: 'Guide', today: 'Today', habit: 'Habit', workouts: 'Workouts', exercise: 'Exercise', stats: 'Stats', settings: 'Settings' };

const main = document.getElementById('main');
const nav = document.getElementById('nav');
const onDay = () => ['today', 'guide'].includes(parseRoute().name);
let lastRoute = null;
let lastTabIdx = -1;
const tabIdxOf = (name) => TABS.findIndex((t) => t.id === (name === 'habit' ? 'stats' : name === 'exercise' ? 'workouts' : name));
let lastToday = todayKey();

function parseRoute() {
  const [name, ...rest] = hashNow().replace(/^#\/?/, '').split('/');
  const arg = rest.join('/');
  if (name === 'calendar') return { name: 'today', arg: null, legacyCalendar: true };
  if (name === 'habits') return { name: 'settings', arg: 'habits', legacyHabits: true };
  if (arg === 'household/history') return { name: 'stats', arg: null, oldHistory: true };
  return { name: TITLES[name] ? name : 'today', arg: arg ? decodeURIComponent(arg) : null };
}

function buildNav() {
  nav.replaceChildren(
    h('div.nav-brand', h('span.brand-mark', { 'aria-hidden': 'true' }, appMark()), h('span', 'ToozDaily')),
    ...(guideOn() ? [GUIDE_TAB, ...TABS] : TABS).map((t) => h(`a.nav-item${t.desktopOnly ? '.desktop-only' : ''}`, {
      href: '#' + t.id, dataset: { tab: t.id },
      onclick: t.id === 'today' ? () => { ctx.ui.date = todayKey(); if (parseRoute().name === 'today') render(); } : null,
    },
      h('span.nav-icon', icon(t.icon, { size: 22 })), h('span.nav-label', t.label))));
}

/** Where a tapped notification lands under its sheet. */
const land = () => swapHash(guideShows() ? '#guide' : '#today');

/**
 * "#open/task|habit/<profileId>/<id>/<date>" (a tapped reminder). The hash is replaced with "#today" first, so back /
 * reload don't trigger it again.
 */
function openDeepLink(hash = location.hash) {
  linkOpened(hash);
  if (guideShows() && getExternal()) HH.closeProfile(); // the Guide's cards for a notification are about your own day
  if (hash === '#today') { if (guideShows()) { land(); closeAllSheets(); openReview(); } return; }
  if (/^#open\/notifs(\/|$)/.test(hash)) {
    land();
    closeAllSheets();
    if (hash === '#open/notifs' && guideShows()) { openGuideNotice(); return; }
    ctx.ui.date = todayKey();
    render();
    let focus = '';
    try { focus = decodeURIComponent(hash.slice('#open/notifs/'.length)); } catch { }
    if (/^did:/.test(focus)) { openAsked(focus.slice(4), guideShows() ? { review: openReview, here: guideWaits() } : {}); return; }
    import('./notifyLog.js').then(async (mod) => { const to = await mod.itemLinkOf(focus).catch(() => null); if (to) openDeepLink(to); else if (guideShows() && (hasRequests() || reviewHas(focus))) openReview(`note:${focus}`); else mod.openNotifications({ focus }); }).catch(() => {});
    return;
  }
  if (/^#open\/hhf?\//.test(hash)) {
    const guide = guideShows() && hash.startsWith('#open/hhf/');
    if (!guide && guideShows()) { land(); closeAllSheets(); if (openTheirNews(hash)) return; }
    if (guide) land(); else swapHash('#today');
    closeAllSheets();
    ctx.ui.date = todayKey();
    const waited = guide && !guideTakes(hash) ? guideWaits() : null;
    if (guide && !waited) return;
    render();
    import('./householdTab.js').then((mod) => mod.openHhLink(hash, { takes: (e) => !!waited && guideTakesEntry(e) })).then((own) => { waited?.(); if (own) openDeepLink(own); else if (!guide) setTimeout(() => { try { showPending(); } catch { } }, 700); }).catch(() => {});
    return;
  }
  const day = /^#open\/day\/(\d{4}-\d{2}-\d{2})$/.exec(hash);
  if (day) {
    land();
    closeAllSheets();
    ctx.ui.date = todayKey();
    if (guideShows() && day[1] <= todayKey()) { openMine(); return; } // what's left from an earlier day is on that list too
    if (guideShows() && isValidKey(day[1]) && guideGo(`today/${day[1]}`)) return;
    render();
    if (isValidKey(day[1])) openDayCard(day[1], { onToday: () => { ctx.ui.date = day[1]; ctx.go('today'); } });
    return;
  }
  if (guideShows()) { land(); if (guideTakes(hash)) { closeAllSheets(); return; } }
  const m = /^#open\/(task|habit|journal)\/([^/]+)\/([^/]+)\/(\d{4}-\d{2}-\d{2})$/.exec(hash);
  land();
  closeAllSheets();
  let kind, pid, id, date;
  try { [, kind, pid, id, date] = m.map((x) => decodeURIComponent(x)); } catch { m && (m.length = 0); }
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
    switchProfile(pid);
    syncTheme();
    toast(`Switched to ${profile.name}`, { force: true });
  }
  // Daily reminder links keep the 'journal' kind; only the sleep one ('sr') is still sent.
  if (kind === 'journal') {
    // The sleep check-in is a sheet, so it opens over the Guide.
    const stats = id === 'sr' && !(guideShows() && getState().settings.sleep.on);
    if (stats) ctx.ui.statsFocus = 'sleep';
    if (stats) swapHash('#stats');
    render();
    if (id === 'sr' && getState().settings.sleep.on) setTimeout(() => import('./sleep.js').then((m) => m.openSleepCheckin(todayKey())), 300);
    return;
  }
  if (guideShows()) { ctx.ui.date = todayKey(); openOwnNews(kind, id, date); return; }
  ctx.ui.date = date;
  render();
  cancelRestore();
  const sel = kind === 'task' ? `.task[data-id="${CSS.escape(id)}"]` : `.habit-row[data-id="${CSS.escape(id)}"]`;
  const row = document.querySelector(sel);
  if (row) {
    row.scrollIntoView({ block: 'center' });
    cancelRestore();
    row.classList.add('pulse');
    setTimeout(() => row.classList.remove('pulse'), 2400);
    (row.querySelector('.task-main, .habit-row-main') || row.querySelector('button'))?.focus({ preventScroll: true });
  }
  if (kind === 'task') { setTimeout(() => openTaskView(id, date, { fromNotification: true }), row ? 350 : 0); return; }
  setTimeout(() => openHabitView(id, date, { fromNotification: true }), row ? 350 : 0);
}

let lastSettingsSig = null;
function syncTheme() {
  const st = getState();
  applyTheme(st.settings);
  lastSettingsSig = JSON.stringify(st.settings);
}

let headObserver = null;
function trackHeaderHeight(head) {
  headObserver?.disconnect();
  const set = () => document.documentElement.style.setProperty('--head-h', (head ? head.offsetHeight + 8 : 0) + 'px');
  set();
  if (head && 'ResizeObserver' in window) { headObserver = new ResizeObserver(set); headObserver.observe(head); }
}

// Pending scroll restore: cancelled by user input or an explicit scroll, not by generic scroll events (iOS focus
// scroll and scroll anchoring are what it undoes).
let restoreGen = 0;
let ownY = null;
function ownScrollTo(y) { ownY = y; window.scrollTo(0, y); }
const cancelRestore = () => { restoreGen++; };
for (const ev of ['touchstart', 'touchmove', 'wheel', 'keydown', 'pointerdown']) window.addEventListener(ev, cancelRestore, { passive: true, capture: true });
// User-caused only shortly after real input inside main (focus is no signal: iOS doesn't focus tapped buttons).
let lastMainInput = -Infinity;
const markMainInput = (e) => { if (e.target instanceof Node && main.contains(e.target)) lastMainInput = performance.now(); };
for (const ev of ['pointerup', 'click', 'change', 'input', 'keydown']) window.addEventListener(ev, markMainInput, { passive: true, capture: true });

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
  if (location.hash.startsWith('#open/')) {
    const hash = location.hash === '#open/today' ? '#today' : location.hash;
    if (hash !== '#today' || guideShows()) { keepTap(hash); openDeepLink(hash); return; }
    swapHash(hash);
  }
  let { name, arg, legacyCalendar, legacyHabits, oldHistory } = parseRoute();
  if (oldHistory) { showHistory(); swapHash('#stats'); }
  if (legacyHabits) swapHash('#settings/habits');
  if (legacyCalendar) { ctx.ui.calOpen = true; ctx.ui.calMonth = monthStart(ctx.ui.date); swapHash('#today'); }
  if (name === 'today' && arg && /^\d{4}-\d{2}-\d{2}$/.test(arg)) {
    ctx.ui.date = arg;
    swapHash('#today');
    arg = null;
  }
  const routeKey = name + '/' + (arg || '');
  const changedRoute = routeKey !== lastRoute;
  if (changedRoute) ctx.ui.doneOpen = false;
  const fk = document.activeElement?.closest?.('[data-fk]')?.dataset.fk;
  // A re-render caused by the user's own input keeps the scroll position and the focused control (iOS otherwise scrolls
  // to wherever focus lands). Background renders never scroll.
  const FOCUSABLE = 'button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])';
  const ae = document.activeElement;
  const userRender = !changedRoute && performance.now() - lastMainInput < 1000;
  const scrollY = window.scrollY;
  const fid = !fk && !changedRoute && ae && ae !== document.body && ae !== main && main.contains(ae) ? focusIdentity(ae, FOCUSABLE) : null;
  let view;
  switch (name) {
    case 'habit': view = renderHabitDetail(arg); break;
    case 'stats': view = renderStats(); break;
    case 'settings': view = renderSettings(arg); break;
    case 'workouts': view = renderWorkouts(); break;
    case 'exercise': view = renderExercise(arg); break;
    case 'guide': view = guideShows() ? renderGuide() : renderToday(); break;
    default: view = renderToday();
  }
  const inGuide = view.classList.contains('gd');
  document.body.classList.toggle('guide-on', inGuide);
  showLook(inGuide ? guideLook() : null, inGuide ? view.style.getPropertyValue('--bg') : '');
  const tabIdx = tabIdxOf(name);
  let dir = null;
  if (changedRoute && lastRoute !== null && tabIdx >= 0 && lastTabIdx >= 0 && tabIdx !== lastTabIdx) dir = tabIdx > lastTabIdx ? 'r' : 'l';
  else if (!changedRoute && ctx.slide) dir = ctx.slide;
  ctx.slide = null;
  const banner = inGuide ? null : activeBanner();
  if (banner) { const head = view.querySelector('.app-head'); if (head) head.after(banner); else view.prepend(banner); }
  if (dir) view.classList.add('slide-' + dir);
  else if (changedRoute && !inGuide) view.classList.add('enter');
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
  // An installed window puts the app's short name ("ToozDaily - ") in front of any title that doesn't start with it.
  document.title = isStandalone() ? `ToozDaily ${APP_VERSION_STR} · ${TITLES[name]}` : `${TITLES[name]} · ToozDaily ${APP_VERSION_STR}`;
  fab.hidden = name === 'settings' || name === 'stats';
  if (name !== 'today') { ctx.ui.calOpen = false; resetCalendar(); }
  fab.setAttribute('aria-label', name === 'habit' ? 'New habit' : name === 'workouts' ? 'Start or log workout' : name === 'exercise' ? 'Log workout' : 'Add');
  if (name !== 'today') arc.close();
  if (changedRoute) {
    window.scrollTo(0, 0);
    if (lastRoute !== null) main.focus({ preventScroll: true });
  } else {
    if (fk) document.querySelector(`[data-fk="${CSS.escape(fk)}"]`)?.focus({ preventScroll: true });
    else if (fid) findByIdentity(fid, FOCUSABLE)?.focus({ preventScroll: true });
    if (userRender) {
      if (window.scrollY !== scrollY) ownScrollTo(scrollY);
      // again after layout settles, unless something scrolled meanwhile
      const gen = ++restoreGen;
      requestAnimationFrame(() => { if (gen === restoreGen && parseRoute().name === name && Math.abs(window.scrollY - scrollY) > 1) ownScrollTo(scrollY); ownY = null; });
    }
  }
  if (ctx.ui.scrollTo) {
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
    // A synced profile is downloaded again instead of uploading the empty data (marked before the reset is saved, so a
    // sync in another window never sees it as edits).
    const pid = getActiveProfile().id;
    const refetch = profileReset(pid);
    // Not synced: the empty start must never be resumed against the kept shadow (that would tombstone the account's
    // copy). Forgotten first.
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
  if (!choice) return;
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

const fab = h('button.fab', { type: 'button', 'aria-label': 'Add', 'aria-haspopup': 'true', 'aria-expanded': 'false', onclick: () => {
  if (isSheetOpen()) return; // ignore double-taps while a sheet is open
  const { name } = parseRoute();
  if (name === 'habit') openHabitForm(null);
  else if (name === 'workouts') openStartOrLog();
  else if (name === 'exercise') openWorkoutForm(null, { exerciseId: parseRoute().arg });
  else arc.toggle();
} }, icon('plus', { size: 28 }));
const arc = addArc(fab, {
  isOn: () => parseRoute().name === 'today' && !isSheetOpen(),
  items: [
    { id: 'task', label: 'Task', icon: 'check', run: () => openTaskForm(null, { date: ctx.ui.date }) },
    { id: 'habit', label: 'Habit', icon: 'habits', run: () => openHabitForm(null) },
    { id: 'workout', label: 'Workout', icon: 'dumbbell', run: () => openStartOrLog() },
  ],
});

ctx.rerender = render;
ctx.rebuildNav = buildNav;
ctx.openDeepLink = (hash) => openDeepLink(hash);
ctx.setDate = (k) => { ctx.ui.date = k; if (parseRoute().name === 'today') render(); };
ctx.go = (route) => {
  if (parseRoute().name === 'guide' && guideShows() && guideGo(route)) return;
  if (location.hash === '#' + route) render(); else location.hash = '#' + route;
};

function init() {
  initNoZoom();
  initTaps();
  initKeyboard();
  initPinBars();
  initPortrait();
  initSelectPickers();
  // iOS keeps a native <select> picker open across a re-render: blur it first.
  document.addEventListener('change', (e) => { if (e.target instanceof HTMLSelectElement) e.target.blur(); }, true);
  const gBack = takeGoogleReturn(); // before routing: Google's answer is in the address
  const hhInvite = HH.inviteFromLocation();
  const invite = captureInviteFromUrl();
  initBack();
  load();
  HH.loadWeekStart();
  applyTheme(getState().settings);
  if (guideOn() && !location.hash) land();
  buildNav();
  document.body.append(fab);
  render();
  if (gBack) setTimeout(() => finishGoogleReturn(gBack), 300);
  syncTheme();
  let scheduleTimer;
  subscribe((st, info = {}) => {
    const sNow = JSON.stringify(st.settings);
    if (sNow !== lastSettingsSig) { applyTheme(st.settings); lastSettingsSig = sNow; }
    if (info.profileSwitched) {
      closeAllSheets();
      Object.assign(ctx.ui, { date: todayKey(), calMonth: monthStart(todayKey()), calOpen: false, statsPeriod: 'd30', statsTab: null, statsWho: null, statsMore: false, statsEx: null, insightIdx: 0, detailMonth: null, habitsReorder: false, showArchived: false, workoutFilter: 'all', workoutDays: 30 });
      applyTheme(st.settings); lastSettingsSig = sNow;
    }
    render();
    clearTimeout(scheduleTimer);
    scheduleTimer = setTimeout(reschedule, 300);
    scheduleSync();
  });
  // The household's week start changed: counts, stats and the reminders built from them all regroup.
  onWeekStartChange(() => { render(); clearTimeout(scheduleTimer); scheduleTimer = setTimeout(reschedule, 300); scheduleSync(0); scheduleWatchSync(0); });
  window.addEventListener('hashchange', () => {
    if (hashStep()) return;
    if (/^#hh=/i.test(location.hash)) { const hi = HH.inviteFromLocation(); if (hi) { closeAllSheets(); openJoinLink(hi); return; } }
    if (/^#invite=/i.test(location.hash)) { const inv = captureInviteFromUrl(); if (inv.present) {
        if (accountsAvailable() && !hasAccount()) startInviteFlow({ code: inv.code }); else clearPendingInvite();
        return;
      } }
    closeAllSheets(); render();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'n' && !e.metaKey && !e.ctrlKey && !e.altKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) && !isSheetOpen() && !document.querySelector('.onboarding')) {
      e.preventDefault();
      fab.click();
    }
  });
  let lastPerm = 'Notification' in window ? Notification.permission : 'unsupported';
  setInterval(() => {
    const perm = 'Notification' in window ? Notification.permission : 'unsupported';
    if (perm !== lastPerm) { lastPerm = perm; reschedule(); }
    if (rollover()) reschedule();
    if (onDay() && !document.body.classList.contains('sheet-open') && !document.activeElement?.matches?.('textarea, input')) render();
  }, 60000);
  /** After a resume: undo stale viewport / keyboard / scroll-lock state so the header and tab bar stay pinned. */
  function resumeSafety() {
    resetKeyboardState();
    resetZoomIfStuck();
    if (!document.querySelector('.sheet-root')) document.body.classList.remove('sheet-open'); // a stuck lock also blocks re-renders
    const head = document.querySelector('.app-head');
    if (head) { head.style.position = 'relative'; void head.offsetHeight; head.style.position = ''; trackHeaderHeight(head); } // forces WebKit to recompute sticky
    if (nav) { nav.style.display = 'none'; void nav.offsetHeight; nav.style.display = ''; }
    window.scrollTo(0, window.scrollY);
  }
  window.addEventListener('pageshow', resumeSafety);
  flushNotifications();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    resumeSafety();
    flushNotifications();
    rollover();
    if (!document.body.classList.contains('sheet-open')) render();
    reschedule();
    checkLeft();
  });
  onInstallChange(() => { if (parseRoute().name === 'settings') render(); });
  reschedule();
  if (getLoadFailure()) {
    try { history.scrollRestoration = 'manual'; } catch { }
    window.scrollTo(0, 0);
    const toTop = () => { if (getLoadFailure()) window.scrollTo(0, 0); };
    window.addEventListener('load', () => { toTop(); requestAnimationFrame(toTop); });
    window.addEventListener('pageshow', toTop);
    setTimeout(() => takeover({
      emoji: '⚠️', kind: 'alert', autoDismiss: false, message: 'Saved data couldn’t be read. Changes are paused until you choose.',
      action: 'Show', onAction: () => window.scrollTo({ top: 0, behavior: 'smooth' }),
    }), 300);
  }
  try { localStorage.removeItem('dailyTracker:alarmRuntime'); } catch { }
  // A failed save (storage full) shows a banner until a save works again.
  const banner = document.getElementById('save-banner');
  const showBanner = (on) => { banner.hidden = !on; };
  banner.querySelector('[data-action="storage"]')?.addEventListener('click', () => goToStorage());
  onSaveError(() => showBanner(true));
  onSaveOk(() => showBanner(false));
  if (!isStorageOk()) showBanner(true);
  // "Erase this device" in another window (#131): block editing and write nothing; reload when it is done, or after a
  // watchdog. Marker `start:<ms>` then `done`; a stale one is cleared on load.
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
    if (m === 'done') setTimeout(() => { try { localStorage.removeItem(ERASING); } catch { } }, 3000);
    else if (m && !(Date.now() - Number(m.split(':')[1]) < 120000)) localStorage.removeItem(ERASING);
  } catch { }
  window.addEventListener('storage', (e) => {
    const r = handleStorageEvent(e);
    if (!r) return;
    if (r.deletedElsewhere) {
      toast('Your data was deleted in another window.', { force: true, duration: 6000 });
    }
    if (r.legacyChanged) offerLegacyMerge();
    if (r.legacyResolved && legacyOpen) {
      const t = [...document.querySelectorAll('.sheet-root .sheet-title')].find((x) => x.textContent === LEGACY_TITLE);
      t?.closest('.sheet')?.querySelector('.sheet-head .icon-btn')?.click();
      toast('Older-version changes were handled in another window', { force: true });
    }
    if (r.profileChanged || r.external) reschedule();
  });
  // When another tab activates a new version, reload so we never run old code against new data.
  const fromWorker = (e) => {
    if (e.data?.type === 'NOTIF_LOGGED') flushNotifications();
    if (e.data?.type === 'APP_UPDATED' && e.data.version && e.data.version !== APP_VERSION_STR) safeReload(e.data.version);
    if (e.data?.type === 'OPEN_URL' && typeof e.data.url === 'string' && takeTap(e.data.at)) {
      try { const u = new URL(e.data.url, location.href); if (u.origin === location.origin && u.hash) {
        closeAllSheets();
        // a hashchange can be missed when the hash is unchanged
        if (u.hash.startsWith('#open/') || (u.hash === '#today' && guideShows())) { swapHash(u.hash); openDeepLink(u.hash); } else location.hash = u.hash;
      } } catch { }
    }
  };
  navigator.serviceWorker?.addEventListener?.('message', fromWorker);
  onPushChange(() => { if (parseRoute().name === 'settings' && !isSheetOpen()) render(); });
  let syncSig = null;
  // Account = profile: the account's display name wins.
  const followDisplayName = () => {
    try {
      const s = syncState(), p = getActiveProfile();
      if (hasAccount() && s.displayName && !s.pendingDisplayName && !(s.keepProfileName && p && p.name === normalizeProfileName(s.keepProfileName)) && p && !getExternal() && isSynced(p.id) && p.name !== normalizeProfileName(s.displayName)) updateProfile(p.id, { name: s.displayName });
    } catch { }
  };
  // Device data not yet added to the account is asked about again at the next start.
  let reconcileTried = false;
  let reconcileWanted = false;
  const reconcileSoon = () => {
    if (reconcileTried) return;
    try {
      const s = syncState();
      if (!reconcileWanted) return;
      if (!hasAccount() || !s.pulled || getExternal() || getProfiles().length < 2 || isSheetOpen() || document.querySelector('.onboarding')) return;
      if (!getProfiles().some((p) => isSynced(p.id))) return;
      reconcileTried = true;
      reconcileDeviceProfiles().catch(reconcileFailed);
    } catch { }
  };
  if (hasAccount()) reconcileWanted = true;
  setTimeout(reconcileSoon, 2500);
  onSyncChange(() => {
    followDisplayName();
    { const why = takeDisplayNameRefusal(); if (why) toast(`The account’s name wasn’t changed: ${why}. This device keeps the new name.`, { force: true, duration: 8000 }); }
    if (!isSheetOpen()) reconcileSoon();
    if (!hasAccount()) setTimeout(() => maybeShowRemovedNotice(), 300);
    const s = syncState();
    const sig = JSON.stringify([!!s.accountId, s.synced || []]);
    if (sig === syncSig) return;
    syncSig = sig;
    if (!isSheetOpen() && !document.activeElement?.matches?.('input, textarea')) render();
  });
  HH.onChange(() => {
    if (/^#(settings\/household|guide$)/.test(location.hash) && !isSheetOpen() && !document.activeElement?.matches?.('input, textarea')) render();
    maybeShowGone();
  });
  // A household change while a sheet was open (e.g. a request just sent from it) shows once the sheet closes.
  let famMissed = false;
  HH.onFamilyChange(() => { if (!onDay()) return; if (!isSheetOpen() && !document.activeElement?.matches?.('input, textarea')) render(); else famMissed = true; });
  document.addEventListener('sheets-closed', () => { if (famMissed && onDay()) { famMissed = false; setTimeout(() => { if (!isSheetOpen()) render(); }, 0); } });
  if (hhInvite) setTimeout(() => openJoinLink(hhInvite), 300);
  else if ((invite.present || invite.code) && accountsAvailable() && !hasAccount()) startInviteFlow({ code: invite.code });
  else if (invite.present || invite.code) { clearPendingInvite(); if (!getState().settings.onboarded) startFirstRun(); }
  else if (!getState().settings.onboarded) startFirstRun();
  else if (getActiveProfile()?.introPending) setTimeout(() => openProfileEditor(getActiveProfile(), { intro: true, onDone: () => offerLegacyMerge() }), 400);
  else setTimeout(() => offerLegacyMerge(), 500);
  if (!(invite.present || invite.code) && getState().settings.onboarded && !getActiveProfile()?.introPending && getActive()) setTimeout(() => { if (!isSheetOpen() && !document.querySelector('.onboarding')) openWorkoutScreen({ auto: true }); }, 0);
  const dropped = takeWorkoutHabitNote(getActiveProfile()?.id);
  if (dropped) { save(); setTimeout(() => toast('Workouts now check off one habit. We kept the first one you had linked; the other checks stay as ordinary checks. You can change it in Settings › Workouts.', { force: true, duration: 9000 }), 400); }
  initSleepPrompt();
  document.addEventListener('visibilitychange', () => { if (document.hidden && ctx.ui.doneOpen) { ctx.ui.doneOpen = false; if (parseRoute().name === 'today') render(); } });
  setTimeout(() => { if (!getActiveProfile()?.introPending && !maybeShowRemovedNotice()) maybeNudge(); }, 2500);
  registerSW();
  initPush();
  initSync();
  initFreshGate({ isSignedIn, syncNow, syncState }); // edits wait for the first sync after an open / resume
  initWatch();
  initHhRemind();
  initDayLists();
  initThanks();
  initTapLink(openDeepLink, fromWorker);
  setTimeout(dropPhotoStore, 3000);
}

init();
