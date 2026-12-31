// Guide › Settings: six topics, each a small screen of cards (six at most). Every change uses the full Settings' own code
// and stays in the Guide. What changes only the full app (its theme, color and swipes) stays out.
import { h, choose, openSheet, toast } from '../ui.js';
import { ctx } from '../ctx.js';
import * as S from '../sync.js';
import * as HH from '../household.js';
import { getState, update, APP_VERSION } from '../store.js';
import { fmtTime } from '../dates.js';
import { reminderStatus, reminderProblem, ensureReminderPermission } from '../reminders.js';
import { reschedule } from '../notify.js';
import { sendTest, switchNotifications } from '../notifSwitch.js';
import { dayTimes, setDayTimes } from '../dayLists.js';
import { barOptions } from '../barbell.js';
import { recordPrefs, strengthSpecs, distanceName, describeTime } from '../workouts.js';
import { openReleaseNotes } from '../whatsNew.js';
import { canInstall, isIOS, isInstalled, promptInstall } from '../pwa.js';
import { houseLine, hasHousehold } from './household.js';
import { ACCOUNT_SCREENS } from './account.js';
import { recordList } from './list.js';
import { setGuide } from './index.js';
import { LOOKS, guideLook, setGuideLook } from './looks.js';
import { replay } from './backdrop.js';

const now = () => getState().settings;
const set = (key, value) => update((s) => { s.settings[key] = value; });
const time = (t) => fmtTime(t, now().timeFormat);
const listOr = (l, none) => (l.length ? l.join(', ') : none);

// ---------- kinds of cards ----------
const flip = (label, on, a, b, save) => ({ label, small: on ? a : b, run: () => save(!on) });
export const onOff = (label, on, save) => flip(label, on, 'On', 'Off', save);
/** One of a few: [[value, name]]. */
export const oneOf = (label, value, options, save) => ({ label, small: options.find(([v]) => v === value)?.[1], run: async () => {
  const v = await choose(label, null, options.map(([x, name]) => ({ value: { x }, label: name, style: x === value ? 'primary' : 'secondary' })).concat({ value: null, label: 'Cancel', style: 'ghost' }));
  if (v && v.x !== value) save(v.x);
} });
/** A time; `off` adds an Off button that saves null. */
export const clock = (label, value, first, save, off = true) => ({ label, small: value ? time(value) : 'Off', run: () => {
  const input = h('input.input', { type: 'time', value: value || first, 'aria-label': label });
  const done = (v) => { sheet.close(); if (v !== value) save(v); };
  const sheet = openSheet({ title: label, content: input, cancel: true, footer: [
    off && value ? h('button.btn.secondary', { type: 'button', onclick: () => done(null) }, 'Turn off') : null,
    h('button.btn.primary', { type: 'button', onclick: () => { if (/^\d{2}:\d{2}$/.test(input.value)) done(input.value); } }, 'Save'),
  ] });
} });

// ---------- look ----------
function openToToday() {
  const turn = (on) => { setGuide(on); ctx.rebuildNav(); ctx.go(on ? 'guide' : 'today'); };
  turn(false);
  toast('The Guide is off. Settings › General turns it back on.', { action: 'Undo', onAction: () => turn(true), duration: 9000 });
}

// ---------- reminders ----------
const WARN = [[0, 'Off'], [5, '5 min before'], [10, '10 min before'], [15, '15 min before'], [30, '30 min before'], [60, '1 hour before'], [120, '2 hours before']];
const warnOptions = (v) => (WARN.some(([m]) => m === v) ? WARN : [...WARN, [v, `${v} min before`]].sort((a, b) => a[0] - b[0]));

const TOPICS = {
  setLook: { tab: 'Look', icon: 'sparkles', line: () => ({ small: guideLook().name }) },
  setRemind: { tab: 'Reminders', icon: 'bell', line: () => {
    if (reminderStatus() !== 'ok') return { small: 'Off' };
    const { am } = S.hasAccount() ? dayTimes() : {};
    return { small: am ? `On, list at ${time(am)}` : 'On' };
  } },
  setDay: { tab: 'My day', icon: 'sun', line: () => ({ small: now().sleep.on ? `Sleep check-in after ${time(now().sleep.askTime)}` : 'Sleep, habits, categories' }) },
  setWork: { tab: 'Workouts', icon: 'dumbbell', line: () => ({ small: `${now().weightUnit === 'kg' ? 'kg' : 'lbs'}, ${now().distanceUnit === 'km' ? 'km' : 'miles'}` }) },
  setHouse: { tab: 'Household', icon: 'home', line: () => houseLine(HH.status()), when: () => hasHousehold(HH.status()) },
  setAccount: { tab: 'Account and data', icon: 'user', line: () => (S.syncTrouble() ? { small: 'Needs a look', warn: true } : { small: S.hasAccount() ? 'Signed in' : 'On this device only' }) },
};

export const SETTINGS_SCREENS = {
  settings: () => ({
    tab: 'Settings', title: 'What do you want to change?',
    picks: Object.entries(TOPICS).filter(([, t]) => !t.when || t.when()).map(([id, t]) => {
      return { label: t.tab, icon: t.icon, ...t.line(), to: { id } };
    }),
    next: { label: 'About ToozDaily', to: { id: 'setAbout' } },
  }),
  setLook: () => ({
    tab: 'Look', title: 'How should it look?',
    picks: [
      { label: 'Guide look', small: guideLook().name, to: { id: 'setGuideLook' } },
      flip('Clock', now().timeFormat === '24', '24-hour', '12-hour', (on) => set('timeFormat', on ? '24' : '12')),
      oneOf('Opens to', 'guide', [['guide', 'Guide'], ['today', 'Today (turns the Guide off)']], openToToday),
    ],
  }),
  setGuideLook: () => ({
    tab: 'Guide look', title: 'Which look do you want?',
    picks: LOOKS.map((l) => ({ label: l.name, small: l.about, on: l === guideLook(), run: ({ jump }) => { setGuideLook(l.id); replay(l.id); jump(); } })),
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
        { label: 'My reminders', small: 'See or change each one', to: { id: 'reminders' } },
      ],
      links: [on && { label: 'Send a test notification', small: 'To this device', icon: 'bell', run: sendTest }, { label: 'Past notifications', small: 'What was sent', icon: 'clock', to: { id: 'notices' } }],
    };
  },
  setDay: () => ({
    tab: 'My day', title: 'How should your day work?',
    picks: [
      { label: 'Sleep check-in', icon: 'moon', small: now().sleep.on ? `After ${time(now().sleep.askTime)}` : 'Off', to: { id: 'setSleep' } },
      { label: 'Order of my list', icon: 'reorder', small: 'What has no time', to: { id: 'listOrder' } },
      { label: 'Habits', icon: 'habits', small: 'Add, order, archive', to: { id: 'habits' } },
      { label: 'Categories', icon: 'tag', small: 'Add or delete', to: { id: 'categories' } },
    ],
  }),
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
        { label: 'Checks off a habit', small: listOr(names, 'None yet'), to: { id: 'workoutHabits' } },
      ],
    };
  },
  setRecords() {
    const p = recordPrefs(getState()), max = p.strength.includes('1rm');
    return {
      tab: 'Records', title: 'Which records count?',
      picks: [
        onOff('1-rep max', max, (on) => set('workoutRecords', { ...p, strength: on ? [...p.strength, '1rm'] : p.strength.filter((x) => x !== '1rm') })),
        { label: 'Sets and reps', small: listOr(strengthSpecs(p.strength).filter((b) => b.id !== '1rm').map((b) => `${b.sets}×${b.reps}`), 'None yet'), to: { id: 'track', what: 'strength' } },
        { label: 'Time for a distance', small: listOr(p.distances.map((km) => distanceName(km, now().distanceUnit)), 'None yet'), to: { id: 'track', what: 'distances' } },
        { label: 'Distance for a time', small: listOr(p.times.map(describeTime), 'None yet'), to: { id: 'track', what: 'times' } },
      ],
    };
  },
  ...ACCOUNT_SCREENS,
  setAbout: () => ({ tab: 'About', title: `ToozDaily ${APP_VERSION}`, picks: [
    { label: 'What’s new', small: 'Last 10 versions', run: () => openReleaseNotes() },
    isInstalled() ? null : { label: 'Install the app', small: 'Add it to your Home Screen', to: { id: 'install' } },
  ] }),
  install(step) {
    const tab = 'Install';
    if (isInstalled()) return { tab, title: 'It’s installed', say: 'Open it like any other app.' };
    if (canInstall()) return { tab, title: 'Install ToozDaily?', say: 'It opens like any other app and works offline.', picks: [{ label: 'Install it', run: async () => { await promptInstall(); ctx.rerender(); } }] };
    if (!isIOS()) return { tab, title: 'Use your browser’s menu', say: 'Choose “Install app” or “Add to Home screen” there. It shows up once the browser allows it.' };
    return { tab, title: 'Add it to your Home Screen', list: recordList(step, [
      { label: 'Open this page in Safari', value: '1' }, { label: 'Tap the Share button', value: '2' }, { label: 'Choose “Add to Home Screen”, then Add', value: '3' }]) };
  },
};
