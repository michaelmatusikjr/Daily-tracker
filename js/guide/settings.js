// Guide › Settings: six topics, each a small screen of cards (six at most). Every change uses the full Settings' own code;
// what can hold any number of items opens its page there, and that page's back button returns here.
import { h, choose, openSheet, toast } from '../ui.js';
import { ctx } from '../ctx.js';
import * as F from '../family.js';
import * as S from '../sync.js';
import * as HH from '../household.js';
import * as W from '../watch.js';
import { getState, update, getActiveProfile, APP_VERSION } from '../store.js';
import { ACCENTS } from '../theme.js';
import { accentPicker } from '../accentPicker.js';
import { fmtTime } from '../dates.js';
import { reminderStatus, reminderProblem, ensureReminderPermission } from '../reminders.js';
import { reschedule } from '../notify.js';
import { switchNotifications } from '../notifSwitch.js';
import { dayTimes, setDayTimes } from '../dayLists.js';
import { SWIPE_LABELS } from '../rowSwipe.js';
import { barOptions } from '../barbell.js';
import { recordPrefs, strengthSpecs, distanceName, describeTime } from '../workouts.js';
import { openProfileEditor } from '../profiles.js';
import { openSignInSheet } from '../account.js';
import { openSignOut, openDeleteAccount } from '../account/manage.js';
import { openEraseDevice } from '../eraseDevice.js';
import { exportData, importFile, resetAll } from '../backup.js';
import { googleOnly } from '../google.js';
import { isOwner as ownsServer } from '../invites.js';
import { openReleaseNotes } from '../whatsNew.js';
import { isStandalone } from '../pwa.js';
import { canSetAway, myAwayPick } from './away.js';
import { setGuide } from './index.js';
import { LOOKS, guideLook, setGuideLook } from './looks.js';

const now = () => getState().settings;
const set = (key, value) => update((s) => { s.settings[key] = value; });
const time = (t) => fmtTime(t, now().timeFormat);
const lower = (t) => t[0].toLowerCase() + t.slice(1);
const listOr = (l, none) => (l.length ? l.join(', ') : none);

// ---------- kinds of cards ----------
const page = (label, small, route, at = null) => ({ label, small, run: () => {
  ctx.ui.guideBack = route.split('/')[1];
  if (at) ctx.ui.scrollTo = at;
  ctx.go(route);
} });
const flip = (label, on, a, b, save) => ({ label, small: on ? a : b, run: () => save(!on) });
const onOff = (label, on, save) => flip(label, on, 'On', 'Off', save);
/** One of a few: [[value, name]]. */
const oneOf = (label, value, options, save) => ({ label, small: options.find(([v]) => v === value)?.[1], run: async () => {
  const v = await choose(label, null, options.map(([x, name]) => ({ value: { x }, label: name, style: x === value ? 'primary' : 'secondary' })).concat({ value: null, label: 'Cancel', style: 'ghost' }));
  if (v && v.x !== value) save(v.x);
} });
/** A time; `off` adds an Off button that saves null. */
const clock = (label, value, first, save, off = true) => ({ label, small: value ? time(value) : 'Off', run: () => {
  const input = h('input.input', { type: 'time', value: value || first, 'aria-label': label });
  const done = (v) => { sheet.close(); if (v !== value) save(v); };
  const sheet = openSheet({ title: label, content: input, cancel: true, footer: [
    off && value ? h('button.btn.secondary', { type: 'button', onclick: () => done(null) }, 'Turn off') : null,
    h('button.btn.primary', { type: 'button', onclick: () => { if (/^\d{2}:\d{2}$/.test(input.value)) done(input.value); } }, 'Save'),
  ] });
} });

// ---------- look ----------
const THEMES = [['system', 'Auto'], ['light', 'Light'], ['dark', 'Dark']];
const nameIn = (options, v) => options.find(([x]) => x === v)?.[1] || '';
const colorName = () => ACCENTS.find((a) => a.id === now().accent)?.name || 'Your own';
function pickColor() { const sheet = openSheet({ title: 'Full app color', cancel: true, content: accentPicker(() => sheet.close()) }); }
function openToToday() {
  const turn = (on) => { setGuide(on); ctx.rebuildNav(); ctx.go(on ? 'guide' : 'today'); };
  turn(false);
  toast('The Guide is off. Settings › General turns it back on.', { action: 'Undo', onAction: () => turn(true), duration: 9000 });
}

// ---------- reminders ----------
const WARN = [[0, 'Off'], [5, '5 min before'], [10, '10 min before'], [15, '15 min before'], [30, '30 min before'], [60, '1 hour before'], [120, '2 hours before']];
const warnOptions = (v) => (WARN.some(([m]) => m === v) ? WARN : [...WARN, [v, `${v} min before`]].sort((a, b) => a[0] - b[0]));

// ---------- household ----------
const home = () => HH.status();
const people = () => [...(F.model()?.people.values() || [])];
const hasHousehold = (st) => S.hasAccount() && (st.available || st.household || st.joining || st.gone);
function houseLine(st) {
  if (st.waiting?.length) return { small: `${st.waiting.length} waiting to join`, warn: true };
  if (st.joining) return { small: 'Waiting to be added' };
  const n = st.people?.length || 0;
  return { small: !st.household ? 'Not set up' : n > 1 ? `${n} people` : 'Just you' };
}
let nudge = { at: 0, aid: null, on: null }; // the server holds this one, so it is asked for when the screen shows
function nudgeCard() {
  const aid = F.model()?.me;
  if (nudge.aid !== aid) nudge = { at: 0, aid, on: null };
  if (Date.now() - nudge.at > 15000) {
    const mine = nudge;
    mine.at = Date.now();
    W.whoWatches().then((d) => { const was = mine.on; mine.on = !d.muteNudges; if (mine.on !== was) ctx.rerender(); }).catch(() => { mine.failed = true; ctx.rerender(); });
  }
  if (nudge.on === null) return { label: 'Owners can nudge me', small: nudge.failed ? 'Couldn’t check right now' : 'Checking…', run: () => { if (nudge.failed) { nudge = { at: 0, aid, on: null }; ctx.rerender(); } } };
  return onOff('Owners can nudge me', nudge.on, async (on) => {
    const mine = nudge;
    try { mine.on = !(await W.setMuteNudges(!on)); mine.at = Date.now(); ctx.rerender(); } catch (e) { toast(e?.message || 'That didn’t work. Try again.', { force: true }); }
  });
}

// ---------- account and data ----------
function bringIn() {
  const input = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, id: 'gd-import', onchange: () => { importFile(input); input.remove(); } });
  document.getElementById('gd-import')?.remove(); // left over from a file picker that was closed
  document.body.append(input);
  input.click();
}

const TOPICS = {
  setLook: { tab: 'Look', icon: 'sparkles', line: () => ({ small: guideLook().name }) },
  setRemind: { tab: 'Reminders', icon: 'bell', line: () => {
    if (reminderStatus() !== 'ok') return { small: 'Off' };
    const { am } = S.hasAccount() ? dayTimes() : {};
    return { small: am ? `On, list at ${time(am)}` : 'On' };
  } },
  setDay: { tab: 'My day', icon: 'sun', line: () => ({ small: `Swipe right: ${lower(SWIPE_LABELS[now().swipe.right.outer])}` }) },
  setWork: { tab: 'Workouts', icon: 'dumbbell', line: () => ({ small: `${now().weightUnit === 'kg' ? 'kg' : 'lbs'}, ${now().distanceUnit === 'km' ? 'km' : 'miles'}` }) },
  setHouse: { tab: 'Household', icon: 'home', line: () => houseLine(home()), when: () => hasHousehold(home()) },
  setAccount: { tab: 'Account and data', icon: 'user', line: () => (S.syncTrouble() ? { small: 'Needs a look', warn: true } : { small: S.hasAccount() ? 'Signed in' : 'On this device only' }) },
};
const swipe = (side, pos) => oneOf(pos === 'outer' ? 'All the way' : 'Partway', now().swipe[side][pos], Object.entries(SWIPE_LABELS),
  (v) => update((s) => { s.settings.swipe = { ...s.settings.swipe, [side]: { ...s.settings.swipe[side], [pos]: v } }; }));

export const SETTINGS_SCREENS = {
  settings: () => ({
    tab: 'Settings', title: 'What do you want to change?',
    picks: Object.entries(TOPICS).filter(([, t]) => !t.when || t.when()).map(([id, t]) => {
      // Without a household there is one thing to do there: start or join one.
      if (id === 'setHouse' && !home().household) return { ...page(t.tab, null, 'settings/household'), icon: t.icon, ...t.line() };
      return { label: t.tab, icon: t.icon, ...t.line(), to: { id } };
    }),
    next: { label: 'About ToozDaily', to: { id: 'setAbout' } },
  }),
  setLook: () => ({
    tab: 'Look', title: 'How should it look?',
    picks: [
      { label: 'Guide look', small: guideLook().name, to: { id: 'setGuideLook' } },
      oneOf('Full app theme', now().theme, THEMES, (v) => set('theme', v)),
      { label: 'Full app color', small: colorName(), run: pickColor },
      flip('Clock', now().timeFormat === '24', '24-hour', '12-hour', (on) => set('timeFormat', on ? '24' : '12')),
      oneOf('Opens to', 'guide', [['guide', 'Guide'], ['today', 'Today (turns the Guide off)']], openToToday),
    ],
  }),
  setGuideLook: () => ({
    tab: 'Guide look', title: 'Which look do you want?',
    picks: LOOKS.map((l) => ({ label: l.name, small: l.about, on: l === guideLook(), run: ({ repaint }) => { setGuideLook(l.id); repaint(); } })),
  }),
  setRemind() {
    const status = reminderStatus(), on = status === 'ok', td = now().taskDefaults || { on: true, anytimeReminderTime: '06:00' }, lists = dayTimes();
    return {
      tab: 'Reminders', title: 'When should it remind you?', say: on ? null : reminderProblem(status), warn: !on,
      picks: [
        onOff('Notifications', on, switchNotifications),
        S.hasAccount() && clock('Morning list', lists.am, '06:00', (am) => setDayTimes({ am })),
        S.hasAccount() && clock('Afternoon list', lists.pm, '16:00', (pm) => setDayTimes({ pm })),
        onOff('Remind me of new tasks', td.on, (v) => set('taskDefaults', { ...td, on: v })),
        oneOf('Habit warning', now().habitWarnDefault, warnOptions(now().habitWarnDefault), (v) => set('habitWarnDefault', v)),
        page('My reminders', 'See or change each one', 'settings/reminders', 'set-my-reminders'),
      ],
    };
  },
  setDay: () => ({
    tab: 'My day', title: 'How should your day work?',
    picks: [
      { label: 'Swipe right', small: SWIPE_LABELS[now().swipe.right.outer], to: { id: 'setSwipe', side: 'right' } },
      { label: 'Swipe left', small: SWIPE_LABELS[now().swipe.left.outer], to: { id: 'setSwipe', side: 'left' } },
      { label: 'Sleep check-in', small: now().sleep.on ? `After ${time(now().sleep.askTime)}` : 'Off', to: { id: 'setSleep' } },
      { label: 'Order of my list', small: 'What has no time', to: { id: 'listOrder' } },
      { label: 'Habits', small: 'Add, order, archive', to: { id: 'habits' } },
      page('Categories', 'Add or remove', 'settings/today', 'set-categories'),
    ],
  }),
  setSwipe: ({ side }) => ({ tab: `Swipe ${side}`, title: `What should a swipe ${side} do?`, picks: [swipe(side, 'outer'), swipe(side, 'inner')] }),
  setSleep() {
    const sl = now().sleep, patch = (p) => set('sleep', { ...now().sleep, ...p }), r = sl.sleepReminder;
    return {
      tab: 'Sleep', title: 'Ask how you slept?',
      picks: [
        onOff('Morning check-in', sl.on, (on) => patch({ on })),
        sl.on && clock('Ask after', sl.askTime, '06:00', (askTime) => patch({ askTime }), false),
        sl.on && clock('Remind me to record it', r.on ? r.time : null, r.time, async (t) => {
          patch({ sleepReminder: t ? { ...r, on: true, time: t } : { ...r, on: false } });
          if (t) await ensureReminderPermission();
          reschedule();
        }),
      ],
    };
  },
  setWork() {
    const kg = now().weightUnit === 'kg', bars = barOptions(now().weightUnit).map((b) => `${b} ${kg ? 'kg' : 'lbs'}`);
    const names = (Array.isArray(now().workoutHabit) ? now().workoutHabit : []).map((l) => getState().habits.find((x) => x.id === l.habitId)?.name).filter(Boolean);
    return {
      tab: 'Workouts', title: 'How do you work out?',
      picks: [
        flip('Weight', kg, 'Kilograms', 'Pounds', (on) => set('weightUnit', on ? 'kg' : 'lb')),
        flip('Distance', now().distanceUnit === 'km', 'Kilometers', 'Miles', (on) => set('distanceUnit', on ? 'km' : 'mi')),
        flip('Barbell', !!now().barLight, bars[1], bars[0], (on) => set('barLight', on)),
        { label: 'Exercises', small: 'Add, rename, archive', to: { id: 'exercises' } },
        { label: 'Records', small: 'What to track', to: { id: 'setRecords' } },
        page('Checks off a habit', listOr(names, 'None yet'), 'settings/workouts', 'wh-block'),
      ],
    };
  },
  setRecords() {
    const p = recordPrefs(getState()), max = p.strength.includes('1rm');
    return {
      tab: 'Records', title: 'Which records count?',
      picks: [
        onOff('1-rep max', max, (on) => set('workoutRecords', { ...p, strength: on ? [...p.strength, '1rm'] : p.strength.filter((x) => x !== '1rm') })),
        page('Sets and reps', listOr(strengthSpecs(p.strength).filter((b) => b.id !== '1rm').map((b) => `${b.sets}×${b.reps}`), 'None yet'), 'settings/workouts', 'rec-strength'),
        page('Time for a distance', listOr(p.distances.map((km) => distanceName(km, now().distanceUnit)), 'None yet'), 'settings/workouts', 'rec-dist-block'),
        page('Distance for a time', listOr(p.times.map(describeTime), 'None yet'), 'settings/workouts', 'rec-time-block'),
      ],
    };
  },
  setHouse() {
    const st = home();
    if (!hasHousehold(st) || !st.household) return null;
    const owner = st.household.role === 'owner', others = people().filter((p) => !p.me), away = myAwayPick();
    return {
      tab: 'Household', title: 'What about the household?',
      picks: [
        { ...page('People', others.length ? `You, ${others.map((p) => p.name).join(', ')}` : 'Just you', 'settings/household'), ...(st.waiting?.length ? houseLine(st) : {}) },
        canSetAway() ? { label: 'Someone’s away', small: 'Set or change the days', to: { id: 'whoAway' } } : away,
        W.available() && page('What I hear about', 'Done and late tasks', 'settings/reminders', owner && others.length ? 'set-hh-members' : 'set-hh-items'),
        owner && W.available() && nudgeCard(),
        page('Household tasks', 'Habits too', 'settings/household/items'),
        page('History', 'Who changed what', 'settings/household/history'),
      ],
    };
  },
  setAccount() {
    const signedIn = S.hasAccount(), trouble = S.syncTrouble();
    return {
      tab: 'Account and data', title: 'What about your account?', say: trouble?.text, warn: !!trouble,
      picks: [
        { label: 'Name and picture', small: signedIn ? S.syncState().displayName || getActiveProfile().name : getActiveProfile().name, run: () => openProfileEditor(getActiveProfile(), { onDone: () => ctx.rerender() }) },
        signedIn && page('Ways to sign in', googleOnly() ? 'Google' : 'Password, passkeys, Google', 'settings/account/signin'),
        signedIn && page('My devices', 'Where you’re signed in', 'settings/account/devices'),
        !signedIn && S.accountsAvailable() && { label: 'Sign in', small: 'Same data on every device', run: () => openSignInSheet() },
        { label: 'Backup', small: 'Save or bring in', to: { id: 'setBackup' } },
        { label: 'Server and invites', small: 'For advanced use', to: { id: 'setServer' } },
        { label: signedIn ? 'Sign out or erase' : 'Reset or erase', to: { id: 'setErase' } },
      ],
      links: [trouble && page('See what to do', null, 'settings/account')],
    };
  },
  setBackup: () => ({ tab: 'Backup', title: 'Save or bring in?', picks: [
    { label: 'Save a backup', small: 'One file', run: () => exportData() },
    { label: 'Bring in a backup', small: 'Add to or replace yours', run: bringIn },
    page('Storage', 'What takes up space', 'settings/data', 'set-storage'),
  ] }),
  setServer: () => ({ tab: 'Server', title: 'What about the server?', picks: [
    page('Reminder server', 'Address and keys', 'settings/advanced'),
    page('Use my own server', 'Step by step', 'settings/ownserver'),
    ownsServer() && page('Friends and invites', null, 'settings/advanced', 'set-friends'),
    page('Opening check', 'How long it takes', 'settings/advanced', 'gate-times'),
  ] }),
  setErase: () => ({ tab: 'Erase', title: 'What should go?', picks: [
    S.hasAccount() && { label: 'Sign out', small: 'On this device', run: () => openSignOut() },
    { label: 'Reset my data', small: 'Asks twice first', run: resetAll },
    { label: 'Erase this device', small: 'Offers a backup first', run: () => openEraseDevice({ exportData }) },
    S.hasAccount() && { label: 'Delete my account', small: 'Asks first', run: () => openDeleteAccount() },
  ] }),
  setAbout: () => ({ tab: 'About', title: `ToozDaily ${APP_VERSION}`, picks: [
    { label: 'What’s new', small: 'Last 10 versions', run: () => openReleaseNotes() },
    page('Install the app', isStandalone() ? 'Installed' : 'Add it to your Home Screen', 'settings/general', 'set-install'),
  ] }),
};
