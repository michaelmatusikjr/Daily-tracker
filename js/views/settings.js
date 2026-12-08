import { appHeader } from '../header.js';
import { h, segmented, toast, confirmDialog, iconBtn, choose, openSheet } from '../ui.js';
import { icon } from '../icons.js';
import { getState, update, replaceState, exportPayload, validateImport, defaultState, APP_VERSION, isStorageOk, getActiveProfile, getProfiles, addProfile, replaceAllProfiles, unreadableProfiles, mutateProfileData, uid } from '../store.js';
import { pruneWeatherCache } from '../weather.js';
import { ctx } from '../ctx.js';
import { ACCENTS } from '../theme.js';
import { todayKey } from '../dates.js';
import { notifySupported, requestPermission, showNotification, reschedule } from '../notify.js';
import { canInstall, promptInstall, isIOS, isStandalone } from '../pwa.js';
import { showOnboarding } from '../onboarding.js';
import { openReleaseNotes } from '../whatsNew.js';
import { ensureCategory } from '../forms.js';
import { reminderStatus, reminderProblem, activeReminders, blockedHelp, ensureReminderPermission } from '../reminders.js';
import { addWorkoutLine, removeWorkoutLine, setWorkoutLineHabit, setWorkoutLineTypes, setWeatherUnits, setWeatherOn } from '../actions.js';
import { askWeatherPlace } from '../weatherUi.js';
import { strengthSpecs, MAX_SETS, MAX_REPS, linkable, recordPrefs, MAX_TRACKED, distanceName, distLabel, toKm, readTime, describeTime } from '../workouts.js';
import { CAPS, WORKOUT_TYPES, MAX_WORKOUT_LINES } from '../store.js';
import { habitText } from '../habitIcon.js';
import { SWIPE_LABELS } from '../rowSwipe.js';
import { setCustomAccentVars } from '../theme.js';
import { pushCoversReminders, pushConfigured, pushConfig, setPushConfig, pushEnabled, pushStatus, enablePush, disablePush, hideTextOn, setHideText, afterDataRemoved } from '../push.js';
import { accountSection, profilesSection, accountSignInPage, accountDevicesPage } from '../account.js';
import { friendsBlock } from '../friends.js';
import { inviteRow } from '../invites.js';
import { infoBtn } from '../info.js';
import { colorSwatch } from '../colorPick.js';
import { avatarEl } from '../profiles.js';
import { householdPage, householdCat } from '../householdUi.js';
import { externalOpen } from '../extGuard.js';
import { ownServerPage } from '../ownServer.js';
import { openEraseDevice } from '../eraseDevice.js';
import { storageSection, goToStorage } from '../clearCompleted.js';
import { hasAccount, isSynced, syncedIds, forgetKept, syncState, syncStatus, accountsAvailable } from '../sync.js';
import { profileUsage, fmtBytes, storageMessage, exportSize, exportFiles, importFiles, deleteFiles, deleteProfileFiles, reIdPhotos } from '../attachments.js';

/** The free colour picker next to the ready-made swatches: previews live, saves only on Done (#81), Cancel restores. */
function customAccent(set) {
  const on = set.accent === 'custom';
  return colorSwatch({
    value: set.accentCustom, checked: on, label: 'Custom accent colour',
    onPreview: (c) => setCustomAccentVars(c),
    onCommit: (c) => update((s) => { s.settings.accent = 'custom'; s.settings.accentCustom = c; }),
    onRestore: () => { const cur = getState().settings; setCustomAccentVars(cur.accent === 'custom' ? cur.accentCustom : null); },
  });
}

/**
 * The swipe-actions mockup: a sample row with its four buttons. Each button holds a real <select> laid over it
 * (data-side / data-pos, the value is the action), so a tap opens the action list and keyboard / screen readers work.
 * Swiping right shows the buttons on the left of the row (outer at the screen edge), swiping left those on the right.
 */
function swipeMockup(set) {
  const btn = (side, pos, edge) => {
    const val = set.swipe[side][pos];
    const sel = h('select.input.swipe-select', {
      'aria-label': `Swipe ${side}, ${pos === 'outer' ? 'outer action (full swipe)' : 'inner action'}`, dataset: { side, pos },
      onchange: (e) => update((s) => { s.settings.swipe = { ...s.settings.swipe, [side]: { ...s.settings.swipe[side], [pos]: e.target.value } }; }),
    }, ['details', 'missed', 'complete', 'edit', 'delete', 'off'].map((a) => h('option', { value: a, selected: val === a }, SWIPE_LABELS[a])));
    return h(`div.swm-btn.sw-${val}${edge}`, { 'data-pos': pos }, icon(SWIPE_ICONS[val], { size: 20 }), h('span.swm-label', SWIPE_SHORT[val]), sel);
  };
  return h('div.swipe-mock',
    h('p.set-desc.pad', 'Swipe a row partway to show two buttons; swipe all the way to run the outer one. Tap a button below to change what it does.'),
    h('div.swm-labels', h('span', 'Swipe right'), h('span', 'Swipe left')),
    h('div.swm-line',
      h('div.swm-side.right', btn('right', 'outer', '.outer'), btn('right', 'inner', '')),
      h('div.swm-row', { 'aria-hidden': 'true' }, h('span.swm-check'), h('span.swm-lines', h('i'), h('i.short'))),
      h('div.swm-side.left', btn('left', 'inner', ''), btn('left', 'outer', '.outer'))),
    h('p.set-desc.pad', 'Outer = runs on a full swipe. Delete can be undone from the message that appears. Swipe actions work on Today; swiping anywhere else still changes the day.'));
}
const SWIPE_ICONS = { details: 'list', missed: 'skip', complete: 'check', edit: 'edit', delete: 'trash', off: 'x' };
const SWIPE_SHORT = { details: 'Details', missed: 'Missed', complete: 'Complete', edit: 'Edit', delete: 'Delete', off: 'Off' };

const setSetting = (key, value, silent = false) => update((s) => { s.settings[key] = value; }, { silent });

function row(label, desc, control, cls = '') {
  return h(`div.set-row${cls}`, h('div.set-text', h('span.set-label', label), desc ? h('span.set-desc', desc) : null), control);
}

function toggle(checked, label, onChange) {
  return h('button.switch', { type: 'button', role: 'switch', 'aria-checked': String(checked), 'aria-label': label, onclick: () => onChange(!checked) }, h('span.knob'));
}

// ---------- Settings home and its category pages (#51) ----------
// The home is a list of categories; each opens a page (#settings/<id>) with a back button. "#settings/all" renders every
// category on one long page (the old layout: older bookmarks and the older test suites use it; it is not linked from the UI).
const CATS = [
  { id: 'general', title: 'General', sub: 'Theme, units, install', ic: 'sun' },
  { id: 'today', title: 'Today & tasks', sub: 'Defaults, swipes, categories', ic: 'check' },
  { id: 'reminders', title: 'Reminders', sub: 'Notifications, closed-app reminders', ic: 'bell' },
  { id: 'weather', title: 'Weather', sub: 'Temperature unit', ic: 'cloud', when: (st) => st.settings.weather.on },
  { id: 'workouts', title: 'Workouts', sub: 'Units, linked habit', ic: 'dumbbell' },
  { id: 'journal', title: 'Journal & sleep', sub: 'Sleep tracking, reminders', ic: 'book' },
];
// Account & sync (with profiles, #87) opens from the avatar card at the top of the home, so it isn't listed again (v1.24.0).
const CAT_ACCOUNT = { id: 'account', title: 'Account & sync', sub: 'Sign in, profiles, invites', ic: 'user' };
const CATS_2 = [
  { id: 'data', title: 'Your data', sub: 'Backup, storage', ic: 'download' },
];
const CAT_ADV = { id: 'advanced', title: 'Advanced', sub: 'Server, keys', ic: 'key' };
const ALL_CATS = [...CATS, CAT_ACCOUNT, ...CATS_2, CAT_ADV];

export function renderSettings(arg = null) {
  const root = h('div.view.view-settings');
  const ACCT_SUBS = { 'account/signin': 'Ways to sign in', 'account/devices': 'Signed-in devices' };
  const hhArg = arg === 'household' ? '' : /^household\//.test(arg || '') ? arg.slice(10) : null; // #settings/household[/<account id>]
  const sub = hhArg !== null ? 'household' : arg === 'all' || arg === 'ownserver' || ACCT_SUBS[arg] ? arg : ALL_CATS.some((c) => c.id === arg) ? arg : null;
  const cat = ALL_CATS.find((c) => c.id === sub);
  const title = sub === 'household' ? 'Household' : sub === 'ownserver' ? 'Use your own server' : ACCT_SUBS[sub] || (cat ? cat.title : 'Settings');
  const back = !sub ? { label: 'Back to Today', onclick: () => ctx.go('today') }
    : sub === 'household' ? (hhArg ? { label: 'Back to Household', onclick: () => ctx.go('settings/household') } : { label: 'Back to Settings', onclick: () => ctx.go('settings') })
    : sub === 'ownserver' ? { label: 'Back to Advanced', onclick: () => ctx.go('settings/advanced') }
      : ACCT_SUBS[sub] ? { label: 'Back to Account', onclick: () => ctx.go('settings/account') }
      : { label: 'Back to Settings', onclick: () => ctx.go('settings') };
  root.append(appHeader({ cls: 'detail', back, title }));

  if (!isStorageOk() && (!sub || sub === 'all' || sub === 'data')) {
    root.append(h('div.card.warn-card', icon('alert', { size: 18 }), 'Your browser is blocking storage, so changes may not be saved. Try leaving private browsing mode.'));
  }
  if (!sub) { root.append(settingsHome()); return root; }
  if (sub === 'household') { root.append(...householdPage(hhArg ? decodeURIComponent(hhArg) : null)); return root; }
  // Another person's profile is open: the settings shown would be theirs, and only tasks, habits and logs can be edited there.
  if (externalOpen() && sub !== 'account' && !sub.startsWith('account/')) {
    root.append(h('section.card.set-card.ext-note', { role: 'status' }, h('p.set-label', 'Settings belong to each person'), h('p.set-desc', 'You’re looking at another person’s profile, so its settings can’t be changed here. Go back to your own profile (the button at the top) to change yours.')));
    return root;
  }
  const nodes = sub === 'all' ? [
    ...secAccount(true), ...secGeneral(), ...secWeather(), ...secWorkouts(), ...secReminders(), ...secToday(), ...secData(), ...secAdvanced(),
  ] : sub === 'ownserver' ? [ownServerPage({ exportData: () => exportData(true), importFile })]
    : sub === 'account/signin' ? [accountSignInPage()] : sub === 'account/devices' ? [accountDevicesPage()]
    : { general: secGeneral, today: secToday, reminders: secReminders, weather: secWeather, workouts: secWorkouts, journal: secJournal, account: () => secAccount(false), data: secData, advanced: secAdvanced }[sub]();
  root.append(...nodes.filter(Boolean));
  return root;
}

function settingsHome() {
  const profile = getActiveProfile();
  const s = syncState();
  let line;
  if (hasAccount()) { const st = syncStatus(); line = `Signed in as ${s.displayName || s.username || 'your account'}${st?.kind === 'ok' ? ` · ${st.text.toLowerCase()}` : ''}`; }
  else line = accountsAvailable() ? 'On this device only · tap to sign in or back up' : 'On this device only';
  const cat = (c) => h('button.set-cat', { type: 'button', 'data-cat': c.id, onclick: () => ctx.go('settings/' + c.id) },
    h('span.set-cat-ic', icon(c.ic, { size: 18 })), h('span.set-text', h('span.set-label', c.title), h('span.set-desc', c.sub)), icon('chevronRight', { size: 18 }));
  return h('div.set-home',
    h('button.card.set-acct-card', { type: 'button', id: 'set-home-account', 'aria-label': `${profile.name}: account, sync and profiles`, onclick: () => ctx.go('settings/account') },
      avatarEl(profile, 44), h('span.set-text', h('span.set-label', profile.name), h('span.set-desc', line), h('span.set-desc', 'Account, sync and profiles')), icon('chevronRight', { size: 18 })),
    (() => { const r = householdCat(() => ctx.go('settings/household')); return r ? h('div.card.set-cat-list', r) : null; })(),
    h('div.card.set-cat-list', CATS.filter((c) => !c.when || c.when(getState())).map(cat)),
    h('div.card.set-cat-list', CATS_2.map(cat)),
    h('div.card.set-cat-list', cat(CAT_ADV)),
    h('p.set-version', `Daily Tracker ${APP_VERSION}`, !isStandalone() ? [' · ', h('button.link-btn', { type: 'button', onclick: () => ctx.go('settings/general') }, 'Install the app')] : null));
}

/** The Weather on Today switch (#107): on asks where first (nothing changes until a choice is made), off just turns it off. */
function weatherToggle(on) {
  const t = toggle(on, 'Weather on Today', (next) => (next ? askWeatherPlace() : setWeatherOn(false)));
  t.id = 'set-weather-on';
  return t;
}

function secGeneral() {
  const set = getState().settings;
  const accents = h('div.swatches', { role: 'radiogroup', 'aria-label': 'Accent color' },
    ACCENTS.map((a) => h('button.swatch', {
      type: 'button', role: 'radio', 'aria-checked': String(set.accent === a.id), 'aria-label': a.name, title: a.name,
      style: { '--c': a.color }, onclick: () => setSetting('accent', a.id),
    })),
    customAccent(set));
  // Install
  let installCtl;
  if (isStandalone()) installCtl = row('Install app', 'Installed. You are using the app version.', h('span.badge.ok', icon('check', { size: 14 }), 'Installed'));
  else if (canInstall()) installCtl = row('Install app', 'Add Daily Tracker to your home screen. Works offline.', h('button.btn.primary.small', { type: 'button', onclick: async () => { await promptInstall(); ctx.rerender(); } }, icon('download', { size: 16 }), 'Install'));
  else if (isIOS()) {
    installCtl = h('div.set-row.col',
      h('div.set-text', h('span.set-label', 'Install on iPhone / iPad'),
        h('ol.ios-steps',
          h('li', 'Open this page in Safari.'),
          h('li', 'Tap the Share button ', icon('share', { size: 15 }), ' in the toolbar.'),
          h('li', 'Choose “Add to Home Screen”, then tap Add.'))));
  } else installCtl = row('Install app', 'Use your browser menu (“Install app” or “Add to Home screen”). The option appears once the browser allows it.', h('span.badge', icon('phone', { size: 14 }), 'Browser menu'));
  installCtl.id = 'set-install';
  return [
    group('Appearance',
      row('Theme', null, segmented([
        { value: 'system', label: 'Auto', icon: 'monitor' }, { value: 'light', label: 'Light', icon: 'sun' }, { value: 'dark', label: 'Dark', icon: 'moon' },
      ], set.theme, (v) => setSetting('theme', v), { label: 'Theme', small: true })),
      row('Accent color', null, accents, '.col'),
      set.accent === 'custom' ? h('p.set-desc.pad', 'Your colour is lightened or darkened automatically in light and dark mode so text on it stays readable.') : null),
    group('Preferences',
      row('Week starts on', null, segmented([{ value: 1, label: 'Monday' }, { value: 0, label: 'Sunday' }], set.weekStart, (v) => setSetting('weekStart', v), { label: 'Week starts on', small: true })),
      row('Time format', null, segmented([{ value: '12', label: '12h' }, { value: '24', label: '24h' }], set.timeFormat, (v) => setSetting('timeFormat', v), { label: 'Time format', small: true }))),
    group('Weather',
      row('Weather on Today', set.weather.on ? 'Shows the forecast under the week strip. Weather settings are in the Weather page.' : 'Show the forecast under the week strip. You choose where first: your location or a city.', weatherToggle(set.weather.on))),
    group('App', installCtl),
    group('What’s new',
      h('p.set-desc.pad', 'What changed in each version of Daily Tracker.'),
      h('div.set-actions',
        h('button.btn.secondary', { id: 'whatsnew-open', type: 'button', onclick: () => openReleaseNotes() }, icon('sparkles', { size: 18 }), 'What’s new'),
        h('button.btn.ghost', { type: 'button', onclick: () => showOnboarding() }, icon('sparkles', { size: 18 }), 'Show welcome tour'))),
  ];
}

function secToday() {
  const st = getState();
  const set = st.settings;
  // Categories
  const catInput = h('input.input', { type: 'text', placeholder: 'New category', maxlength: 40, 'aria-label': 'New category name' });
  // Defaults for new tasks and habit warnings (per profile)
  const td = set.taskDefaults || { on: true, anytimeReminderTime: '06:00' };
  const warnOpts = [[0, 'Off'], [5, '5 min'], [10, '10 min'], [15, '15 min'], [30, '30 min'], [60, '1 hour'], [120, '2 hours']];
  if (!warnOpts.some(([m]) => m === set.habitWarnDefault)) warnOpts.push([set.habitWarnDefault, `${set.habitWarnDefault} min`]);
  warnOpts.sort((x, y) => x[0] - y[0]);
  const warnSel = h('select.input', { 'aria-label': 'Habit warning before the complete-by time', id: 'set-habit-warn', onchange: (e) => setSetting('habitWarnDefault', Number(e.target.value)) },
    warnOpts.map(([m, l]) => h('option', { value: String(m), selected: m === set.habitWarnDefault }, l)));
  const anyTime = h('input.input', {
    type: 'time', id: 'set-anytime-reminder', value: td.anytimeReminderTime, 'aria-label': 'Reminder time for Anytime tasks',
    onchange: (e) => { if (/^\d{2}:\d{2}$/.test(e.target.value)) setSetting('taskDefaults', { ...td, anytimeReminderTime: e.target.value }); else e.target.value = td.anytimeReminderTime; },
  });
  const infoRow = (label, info, desc, control) => h('div.set-row', h('div.set-text', h('span.set-label', label, info), desc ? h('span.set-desc', desc) : null), control);
  return [
    // Swipe actions on Today rows (v1.22: a mockup row; tap a button to choose its action).
    group('Swipe actions', swipeMockup(set)),
    group('Defaults',
      infoRow('Default reminders for new tasks', infoBtn('Default reminders', ['New tasks get a reminder automatically: Anytime tasks at the time below, timed tasks at the time of the event.', 'You can still change or remove the reminder on any task. Tasks you already have are not changed.']),
        'New tasks get a reminder: Anytime tasks at the time below, timed tasks at the time of the event. You can change or remove it on any task. Existing tasks are not changed.',
        toggle(td.on, 'Default reminders for new tasks', (on) => setSetting('taskDefaults', { ...td, on }))),
      td.on ? row('Anytime reminder time', 'When Anytime tasks remind you on their day.', anyTime) : null,
      infoRow('Habit warning', infoBtn('Habit warning', ['For a habit with a “complete by” time, you get a heads-up this long before the time if it isn’t done yet, for example “10 minutes left”.', 'Each habit can change or turn off its own warning.']),
        'For habits with a “complete by” time: “N minutes left” if it isn’t done yet. Each habit can change or turn off its own.', warnSel)),
    group('Task categories',
      h('ul.cat-list', st.categories.map((c) => h('li.cat-item',
        h('span.dot', { style: { background: c.color } }), h('span.cat-name', c.name),
        iconBtn('trash', `Delete category ${c.name}`, async () => {
          if (!(await confirmDialog('Delete category?', `Tasks in “${c.name}” will keep existing without a category.`, { ok: 'Delete', danger: true }))) return;
          update((s) => { s.categories = s.categories.filter((x) => x.id !== c.id); s.tasks.forEach((t) => { if (t.category === c.id) t.category = null; }); });
        })))),
      h('form.inline-form', {
        onsubmit: (e) => {
          e.preventDefault();
          const v = catInput.value.trim();
          if (!v) return;
          ensureCategory(v);
          ctx.rerender();
        },
      }, catInput, h('button.btn.secondary', { type: 'submit' }, icon('plus', { size: 16 }), 'Add'))),
  ];
}

function secWeather() {
  const set = getState().settings;
  if (!set.weather.on) return []; // the weather settings are only here while weather is on (Settings › General)
  return [group('Weather',
    row('Temperature', null, segmented([{ value: 'F', label: '°F' }, { value: 'C', label: '°C' }], set.weather.units, (v) => setWeatherUnits(v), { label: 'Temperature unit', small: true })),
    h('p.set-desc.pad', 'Approximate location is sent to the weather service (about 1 km for the forecast, about 100 m to look up the city name). Change the location from the pin on Today’s weather line.'))];
}

/** A multi-select row: a checkbox on the left, label + optional description (#83, #84). */
function checkRow(label, desc, checked, onChange, attrs = {}) {
  return h('button.set-pick', { type: 'button', role: 'checkbox', 'aria-checked': String(checked), ...attrs, onclick: () => onChange(!checked) },
    h('span.set-box', { 'aria-hidden': 'true' }, checked ? icon('check', { size: 16 }) : null),
    h('span.set-text', h('span.set-label', label), desc ? h('span.set-desc', desc) : null));
}

function secWorkouts() {
  const st = getState();
  const set = st.settings;
  const prefs = recordPrefs(st);
  const lines = Array.isArray(set.workoutHabit) ? set.workoutHabit : [];
  const rec = (patch) => setSetting('workoutRecords', { ...prefs, ...patch });
  const unit = set.distanceUnit;
  // --- cardio: distances and times the user adds ---
  const distIn = h('input.input', { type: 'text', inputmode: 'decimal', id: 'rec-dist', placeholder: unit === 'km' ? 'e.g. 3 (km)' : 'e.g. 3 (mi)', 'aria-label': `Distance to track, in ${distLabel(unit)}` });
  const timeIn = h('input.input', { type: 'text', id: 'rec-time', placeholder: 'e.g. 30 (minutes) or 1h', 'aria-label': 'Time to track' });
  const distErr = h('p.form-error', { role: 'alert' });
  const timeErr = h('p.form-error', { role: 'alert' });
  const addDist = () => {
    const v = parseFloat(String(distIn.value).replace(',', '.'));
    if (!(v > 0) || v > CAPS.distance) { distErr.textContent = 'Enter a distance greater than 0.'; return; }
    const km = Math.round(toKm(v, unit) * 1000) / 1000;
    if (prefs.distances.some((d) => Math.abs(d - km) / km <= 0.01)) { distErr.textContent = 'That distance is already tracked.'; return; }
    if (prefs.distances.length >= MAX_TRACKED) { distErr.textContent = `You can track up to ${MAX_TRACKED} distances.`; return; }
    rec({ distances: [...prefs.distances, km] });
  };
  const addTime = () => {
    const r = readTime(timeIn.value, 'cardio');
    if (r.error || !(r.sec > 0)) { timeErr.textContent = r.error || 'Enter a time, like 30 or 1h15m.'; return; }
    if (prefs.times.some((t) => Math.abs(t - r.sec) / r.sec <= 0.01)) { timeErr.textContent = 'That time is already tracked.'; return; }
    if (prefs.times.length >= MAX_TRACKED) { timeErr.textContent = `You can track up to ${MAX_TRACKED} times.`; return; }
    rec({ times: [...prefs.times, r.sec] });
  };
  const chip = (text, label, onRemove, attrs) => h('li.rec-chip', attrs, h('span', text), h('button.icon-btn', { type: 'button', 'aria-label': label, onclick: onRemove }, icon('x', { size: 14 })));
  const checkHabits = st.habits.filter(linkable);
  const typeLabels = { strength: ['Strength', 'Barbell, dumbbell, kettlebell and machine lifts'], bodyweight: ['Bodyweight', 'Exercises with the Bodyweight implement: push-ups, pull-ups and the like'], cardio: ['Cardio', 'Runs, rides and other timed or distance work'] };
  // --- strength: the 1-rep max switch and the person's own sets × reps bests (#105) ---
  const setsIn = h('input.input', { type: 'text', inputmode: 'numeric', id: 'rec-sets', placeholder: 'Sets', maxlength: 2, 'aria-label': 'Sets' });
  const repsIn = h('input.input', { type: 'text', inputmode: 'numeric', id: 'rec-reps', placeholder: 'Reps', maxlength: 2, 'aria-label': 'Reps' });
  const strErr = h('p.form-error', { role: 'alert' });
  const addStrength = () => {
    const n = (el) => (/^\d{1,2}$/.test(el.value.trim()) ? Number(el.value.trim()) : NaN);
    const sets = n(setsIn), reps = n(repsIn);
    if (!(sets >= 1 && sets <= MAX_SETS && reps >= 1 && reps <= MAX_REPS)) { strErr.textContent = `Enter sets (1 to ${MAX_SETS}) and reps (1 to ${MAX_REPS}).`; return; }
    if (sets === 1 && reps === 1) { strErr.textContent = 'One set of one rep is the 1-rep max: use the switch above.'; return; }
    const id = `${sets}x${reps}`;
    if (prefs.strength.includes(id)) { strErr.textContent = 'That one is already tracked.'; return; }
    if (prefs.strength.length >= MAX_TRACKED) { strErr.textContent = `You can track up to ${MAX_TRACKED} strength records.`; return; }
    rec({ strength: [...prefs.strength, id] });
  };
  const customSets = strengthSpecs(prefs.strength).filter((b) => b.id !== '1rm');
  // --- workout → habit lines (#106) ---
  const typesText = (types) => (types.length === WORKOUT_TYPES.length ? 'All workouts' : WORKOUT_TYPES.filter((t) => types.includes(t)).map((t) => typeLabels[t][0]).join(', '));
  /** The workouts dropdown of a line: a multi-select sheet that stays open for several ticks until Done (at least one type stays ticked). */
  const openTypes = (i) => {
    const list = h('div.set-checks');
    const cur = () => { const l = (getState().settings.workoutHabit || [])[i]; return l ? l.types : [...WORKOUT_TYPES]; };
    const draw = () => list.replaceChildren(...WORKOUT_TYPES.map((t) => checkRow(typeLabels[t][0], typeLabels[t][1], cur().includes(t), (on) => {
      const next = WORKOUT_TYPES.filter((x) => (x === t ? on : cur().includes(x)));
      if (next.length) { setWorkoutLineTypes(i, next); draw(); }
    }, { dataset: { type: t } })));
    draw();
    const sheet = openSheet({ title: 'Which workouts check it off', cls: 'wh-sheet', content: list,
      footer: [h('span'), h('button.btn.primary', { type: 'button', id: 'wh-types-done', onclick: () => sheet.close() }, 'Done')] });
  };
  const lineEl = (l, i) => {
    const taken = new Set(lines.filter((x, n) => n !== i).map((x) => x.habitId).filter(Boolean));
    const options = checkHabits.filter((x) => !taken.has(x.id));
    const sel = h('select.input.wh-habit', { id: `wh-habit-${i}`, 'aria-label': `Habit for line ${i + 1}`, dataset: { line: String(i) }, onchange: (e) => setWorkoutLineHabit(i, e.target.value || null) },
      h('option', { value: '', selected: !l.habitId }, 'Choose a habit'),
      ...options.map((x) => h('option', { value: x.id, selected: l.habitId === x.id }, habitText(x))));
    return h('div.wh-line', { dataset: { line: String(i) } },
      h('div.wh-line-head', h('span.set-label', `Line ${i + 1}`), iconBtn('trash', `Remove line ${i + 1}`, () => removeWorkoutLine(i), 'wh-remove')),
      h('div.wh-line-body',
        h('label.wh-field', h('span.set-desc', 'Habit'), sel),
        h('div.wh-field', h('span.set-desc', 'Workouts'),
          h('button.input.wh-types', { type: 'button', id: `wh-types-${i}`, 'aria-haspopup': 'dialog', 'aria-label': `Workouts for line ${i + 1}: ${typesText(l.types)}`, onclick: () => openTypes(i) },
            h('span', typesText(l.types)), icon('chevronDown', { size: 16 })))));
  };
  return [group('Workouts',
    row('Weight', null, segmented([{ value: 'lb', label: 'lbs' }, { value: 'kg', label: 'kg' }], set.weightUnit, (v) => setSetting('weightUnit', v), { label: 'Weight unit', small: true })),
    row('Distance', null, segmented([{ value: 'mi', label: 'mi' }, { value: 'km', label: 'km' }], set.distanceUnit, (v) => setSetting('distanceUnit', v), { label: 'Distance unit', small: true })),
    h('p.set-desc.pad', 'Each workout keeps the unit it was logged in; everything is shown converted to these units.')),
  group('Records to track',
    h('div.set-row.col', { id: 'rec-strength' },
      h('div.set-text', h('span.set-label', 'Strength', infoBtn('Strength records', ['A 1-rep max is the heaviest weight you lifted for at least one rep. Add your own sets × reps bests too: “3×5” is the heaviest weight you managed for 3 sets of at least 5 reps at that weight on one day, and so on.', 'Nothing is deleted when you turn one off: the workouts stay, and the record comes back if you turn it on again.'])),
        h('span.set-desc', 'Records show up on the exercise page and as a 🏆 when you beat one.')),
      h('div.set-checks', checkRow('1-rep max', 'Heaviest weight for one rep', prefs.strength.includes('1rm'),
        (on) => rec({ strength: on ? [...prefs.strength, '1rm'] : prefs.strength.filter((id) => id !== '1rm') }), { dataset: { best: '1rm' } })),
      h('ul.rec-chips', customSets.map((b) => chip(`${b.sets}×${b.reps}`, `Stop tracking ${b.sets}×${b.reps}`, () => rec({ strength: prefs.strength.filter((id) => id !== b.id) }), { dataset: { best: b.id } }))),
      h('div.inline-form', setsIn, h('span.rec-x', { 'aria-hidden': 'true' }, '×'), repsIn, h('button.btn.secondary', { type: 'button', id: 'rec-sets-add', onclick: addStrength }, icon('plus', { size: 16 }), 'Add')), strErr,
      h('span.set-desc', 'Add your own sets × reps, like 3 × 5 or 5 × 5: the heaviest weight for that many sets of at least that many reps.')),
    h('div.set-row.col', { id: 'rec-dist-block' },
      h('div.set-text', h('span.set-label', 'Cardio: best time for a distance', infoBtn('Distances', ['Your best time at each distance you track. A workout counts when its distance is within 2% of the distance (for example 3.1 mi counts as a 5K).'])),
        h('span.set-desc', 'Add any distances you like.')),
      h('ul.rec-chips', prefs.distances.map((km) => chip(distanceName(km, unit), `Stop tracking ${distanceName(km, unit)}`, () => rec({ distances: prefs.distances.filter((x) => x !== km) }), { dataset: { km: String(km) } }))),
      h('div.inline-form', distIn, h('button.btn.secondary', { type: 'button', id: 'rec-dist-add', onclick: addDist }, icon('plus', { size: 16 }), 'Add')), distErr),
    h('div.set-row.col', { id: 'rec-time-block' },
      h('div.set-text', h('span.set-label', 'Cardio: best distance for a time', infoBtn('Times', ['Your farthest distance in each time you track, like 30 minutes. A workout counts when its time is within 2% of the time.'])),
        h('span.set-desc', 'Add any times you like (none by default).')),
      h('ul.rec-chips', prefs.times.map((sec) => chip(describeTime(sec), `Stop tracking ${describeTime(sec)}`, () => rec({ times: prefs.times.filter((x) => x !== sec) }), { dataset: { sec: String(sec) } }))),
      h('div.inline-form', timeIn, h('button.btn.secondary', { type: 'button', id: 'rec-time-add', onclick: addTime }, icon('plus', { size: 16 }), 'Add')), timeErr)),
  group('Check off a habit',
    h('div.set-row.col', { id: 'wh-block' },
      h('div.set-text', h('span.set-label', 'Habits that workouts check off', infoBtn('Check off a habit', ['Each line links one of your check-off habits (for example “Exercise” or “Move”) to the kinds of workout that check it. When you log a matching workout, every linked habit is checked for the day.', 'If you remove the workout, the check is removed too, unless you checked the habit yourself. Removing a line or changing its habit removes only the checks a workout made.'])),
        h('span.set-desc', checkHabits.length ? 'Optional. Add a line for each habit.' : 'Optional. Create a check-off habit (e.g. “Exercise”) to use this.')),
      h('div.wh-lines', { id: 'wh-lines' }, lines.map(lineEl)),
      lines.length < Math.min(MAX_WORKOUT_LINES, checkHabits.length) ? h('button.btn.secondary.wh-add', { type: 'button', id: 'wh-add', onclick: () => addWorkoutLine() }, icon('plus', { size: 16 }), 'Add line') : null,
      h('p.field-hint', 'Only check-off habits can be linked. A habit can be on one line only.')))];
}

function secJournal() {
  const set = getState().settings;
  const sl = set.sleep;
  const patch = (p) => setSetting('sleep', { ...sl, ...p });
  const timeInput = (id, label, value, onSet) => h('input.input', {
    type: 'time', id, value, 'aria-label': label,
    onchange: (e) => { if (/^\d{2}:\d{2}$/.test(e.target.value)) onSet(e.target.value); else e.target.value = value; },
  });
  const infoRow = (label, info, desc, control) => h('div.set-row', h('div.set-text', h('span.set-label', label, info), desc ? h('span.set-desc', desc) : null), control);
  const remind = (key, label, desc) => {
    const r = sl[key];
    const turn = async (on) => {
      patch({ [key]: { ...r, on } });
      if (on) await ensureReminderPermission();
      reschedule();
    };
    return [
      row(label, desc, toggle(r.on, label, turn)),
      r.on ? row('Time', null, timeInput(`set-${key}-time`, `${label} time`, r.time, (t) => { patch({ [key]: { ...r, time: t } }); reschedule(); })) : null,
    ];
  };
  return [
    group('Sleep',
      infoRow('Track my sleep', infoBtn('Sleep tracking', ['Turns on a short morning check-in: “How did you sleep?” with a 1 to 5 rating, and optionally when you fell asleep, when you woke up and how often you woke in the night.', 'Every part is optional. Journal › Stats shows how your sleep has been.']),
        'Off by default. Asks “How did you sleep?” the first time you open the app each morning.', toggle(sl.on, 'Track my sleep', (on) => patch({ on }))),
      sl.on ? row('Ask after', 'The check-in shows on the first open after this time. “Later” asks again next time you open the app; “Skip today” skips the day.', timeInput('set-sleep-ask', 'Ask after', sl.askTime, (t) => patch({ askTime: t }))) : null),
    group('Daily reminders',
      ...(sl.on ? remind('sleepReminder', 'Remind me to record my sleep', 'A notification each morning if you haven’t recorded last night yet.') : []),
      ...remind('journalReminder', 'Remind me to journal', 'A notification each day if you haven’t written an entry yet.'),
      h('p.set-desc.pad', 'Like other reminders, these need notifications turned on (Settings › Reminders).')),
  ];
}

function secReminders() {
  const rStatus = reminderStatus();
  const active = activeReminders();
  const notifOn = rStatus === 'ok';
  const count = active.total;
  const countText = `${count} reminder${count === 1 ? '' : 's'}`;
  let banner = null;
  if (count && !notifOn) {
    banner = h('div.reminder-banner.warn', { role: 'status' }, icon('bellOff', { size: 18 }),
      h('span', h('b', `${countText} won’t appear. `), reminderProblem(rStatus) || ''),
      rStatus === 'needs-install' ? h('button.link-btn.inline', { type: 'button', onclick: () => { ctx.ui.scrollTo = 'set-install'; ctx.go('settings/general'); } }, 'How to add it') : null);
  } else if (count) {
    banner = h('div.reminder-banner.ok', { role: 'status' }, icon('bell', { size: 18 }), h('span', pushCoversReminders()
      ? `${countText} set.`
      : `${countText} set. They appear while Daily Tracker is open or was recently used.`));
  }
  let notifDesc = pushCoversReminders() ? null : 'Reminders fire while the app is open or was recently used. Browsers cannot guarantee reminders when the app is fully closed.';
  if (rStatus === 'needs-install') notifDesc = 'On iPhone, add the app to your Home Screen first to enable notifications.';
  else if (rStatus === 'unsupported') notifDesc = 'This browser does not support notifications.';
  else if (rStatus === 'denied') notifDesc = `Notifications are blocked for this app. ${blockedHelp()}`;
  return [group('Reminders',
    banner,
    getSetUpRow(),
    row('Notifications', notifDesc, toggle(notifOn, 'Notifications', async (on) => {
      if (!on) {
        if (count && !(await confirmDialog('Turn off notifications?', `${countText} won’t fire while notifications are off.`, { ok: 'Turn off', danger: true }))) return;
        setSetting('notifications', false); reschedule(); return;
      }
      if (!notifySupported()) { toast(rStatus === 'needs-install' ? 'Add the app to your Home Screen first' : 'Notifications are not supported here'); return; }
      const p = await requestPermission();
      if (p === 'granted') { setSetting('notifications', true); reschedule(); }
      else { setSetting('notifications', false); toast(p === 'denied' ? 'Notifications are blocked – see the help text' : 'Permission was not granted'); }
    })),
    notifOn ? h('div.set-actions', h('button.btn.secondary.small', {
      type: 'button', onclick: async () => { const ok = await showNotification('Daily Tracker', 'Notifications are working 👍', 'test'); if (!ok) toast('Could not show a notification'); },
    }, icon('bell', { size: 16 }), 'Send test')) : null,
    ...pushRows(),
    reminderHowItWorks())];
}

/** "Get set up" (moved here from Account): closed-app reminders aren't on for this signed-in device yet. */
function getSetUpRow() {
  if (!hasAccount() || !pushConfigured() || pushEnabled()) return null;
  return h('div.set-row.col',
    h('span.set-label', 'Get set up'),
    h('span.set-desc', 'Closed-app reminders aren’t on for this device yet. The setup guide turns them on in a few taps and sends a test notification.'),
    h('div.set-actions', h('button.btn.secondary.small', { type: 'button', id: 'acct-setup', onclick: () => ctx.startInviteFlow?.({ start: 'notify' }) }, icon('bell', { size: 16 }), 'Set up notifications')));
}

/** Short ⓘ explanation of how reminders work with and without the server (#69). */
function reminderHowItWorks() {
  return h('div.set-row', h('div.set-text', h('span.set-label', 'How reminders work', infoBtn('How reminders work', [
    'While the app is open or was used recently, reminders come from your phone itself. Phones can’t promise that when the app is fully closed.',
    'To get reminders even with the app closed, a small server sends them as push notifications. It needs an account on a server (from an invite) and the “Remind me even when the app is closed” switch.',
    'The server can’t read your reminder text: it is encrypted on your phone first. “Hide reminder text” hides it on the lock screen as well.',
  ]))));
}

function secAccount(all) {
  if (all) return [accountSection({ deletable: true }) || profilesSection({ deletable: true })];
  // Profiles live here too (#87): with an account server they are inside the Account card, without one in their own card.
  return [accountSection({ deletable: true }) || profilesSection({ deletable: true })];
}

function secData() {
  const profile = getActiveProfile();
  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: () => importFile(fileInput) });
  return [
    storageSection(group),
    group('Your data',
      h('p.set-desc.pad', hasAccount() ? 'Everything is stored on this device; synced profiles are also in your account. Export saves all profiles on this device in one file.' : 'Everything is stored only on this device. Export saves all profiles in one file.'),
      photoUsageRow(),
      includePhotosRow(),
      h('div.set-actions',
        h('button.btn.secondary', { type: 'button', onclick: () => exportData(includePhotos) }, icon('download', { size: 18 }), 'Export JSON'),
        h('button.btn.secondary', { type: 'button', onclick: () => fileInput.click() }, icon('upload', { size: 18 }), 'Import JSON'),
        fileInput),
      h('div.set-actions',
        h('button.btn.danger-ghost.wrap', { type: 'button', onclick: resetAll }, icon('trash', { size: 18 }), `Reset ${profile.name}’s data`))),
  ];
}

/** Friends and invite codes (owner only; both render nothing for everyone else). */
function friendsGroup() {
  const fr = friendsBlock(() => ctx.rerender());
  const inv = inviteRow();
  return fr || inv ? group('Friends and invites', fr, inv) : null;
}

function secAdvanced() {
  return [
    group('Reminder server', ...pushServerRows()),
    friendsGroup(),
    group('Use your own server',
      h('div.set-row', h('div.set-text', h('span.set-label', 'Use your own server', infoBtn('Your own server', [
        'Daily Tracker syncs and sends closed-app reminders through a small server. You can run your own free one on Cloudflare instead of using the default server.',
        'It works by backing up your data, creating an account on your server and importing the backup there. The walkthrough has a prompt you can paste into an AI assistant to guide you.',
      ])), h('span.set-desc', 'Run your own free server for sync and closed-app reminders. Your data moves over with a backup.')),
      h('button.btn.secondary.small', { type: 'button', id: 'own-server-open', onclick: () => ctx.go('settings/ownserver') }, 'Open'))),
    group('Erase this device',
      h('div.set-row.col', h('span.set-desc', 'Deletes every profile, photo, setting and reminder on this device and starts like a fresh install. If you are signed in, what is uploaded to your account stays on the server.'),
        h('div.set-actions', h('button.btn.danger-ghost.wrap', { type: 'button', id: 'erase-device', onclick: () => openEraseDevice({ exportData: () => exportData(true) }) }, icon('trash', { size: 18 }), 'Erase this device')))),
  ];
}

/** "Remind me even when the app is closed" (only when a push server is configured) + Advanced. */
function pushRows() {
  const rows = [];
  if (pushConfigured()) {
    const on = pushEnabled();
    const ps = pushStatus();
    let busy = false;
    rows.push(row('Remind me even when the app is closed', null, toggle(on, 'Remind me even when the app is closed', async (want) => {
      if (busy) return;
      busy = true;
      if (want) {
        const r = await enablePush();
        if (!r.ok || r.warning) toast(r.ok ? r.warning : r.message, { duration: 8000, force: true });
      } else {
        await disablePush();
      }
      busy = false;
      ctx.rerender();
    })));
    rows.push(h(`p.set-desc.pad.push-status.${ps.kind}`, { role: 'status', 'aria-live': 'polite' }, ps.text));
    if (on) {
      rows.push(row('Hide reminder text', 'Notifications say “You have a reminder – tap to open” – no task or habit names are sent to your server or shown on the lock screen.',
        toggle(hideTextOn(), 'Hide reminder text', (v) => { setHideText(v); ctx.rerender(); })));
    }
  }
  return rows;
}

/** Settings › Advanced › Reminder server: the server address, public key and register key (this device's own). */
export function pushServerRows() {
  const rows = [];
  const cfg = pushConfig();
  const url = h('input.input', { type: 'url', value: cfg.serverUrl, placeholder: 'https://daily-tracker-push.you.workers.dev', 'aria-label': 'Push server URL', autocomplete: 'off', spellcheck: false });
  const key = h('input.input', { type: 'text', value: cfg.publicKey, placeholder: 'VAPID public key', 'aria-label': 'VAPID public key', autocomplete: 'off', spellcheck: false });
  const rkey = h('input.input', { type: 'password', value: cfg.registerKey, placeholder: 'Register key (from npm run setup-keys)', 'aria-label': 'Register key', autocomplete: 'off', spellcheck: false });
  const err = h('p.form-error', { role: 'alert' });
  const save = async (clear = false) => {
    try {
      const was = pushEnabled();
      const next = clear ? { serverUrl: '', publicKey: '', registerKey: '' } : { serverUrl: url.value, publicKey: key.value, registerKey: rkey.value };
      const cur = pushConfig();
      setPushConfig(next);
      const now = pushConfig();
      // Only a different server or key turns push off (the device is registered with the old one).
      const turnedOff = was && (now.serverUrl !== cur.serverUrl || now.publicKey !== cur.publicKey);
      if (turnedOff) await disablePush();
      let msg = 'Saved';
      if (turnedOff) msg = 'Saved. Turn closed-app reminders on again to use the new server.';
      else if (!was && pushConfigured()) msg = 'Saved. You can now turn on closed-app reminders.';
      if (clear && !turnedOff) msg = 'Push server settings cleared';
      toast(msg, { force: true });
      ctx.rerender();
    } catch (e) { err.textContent = e.message; }
  };
  rows.push(h('details.push-advanced', { open: ctx.ui.pushAdvancedOpen || null, ontoggle: (e) => { ctx.ui.pushAdvancedOpen = e.target.open; } },
    h('summary', 'Advanced: push server'),
    h('p.set-desc', 'Optional. With a server, reminders arrive even when the app is closed. To move to your own free server, use the walkthrough below (it backs up your data first).'),
    h('label.field-label', 'Server URL'), url,
    h('label.field-label', 'VAPID public key'), key,
    h('label.field-label', 'Register key'), rkey,
    h('p.set-desc', 'The register key lets this device sign up with your server; without it nobody else can use your server. It stays on this device.'), err,
    h('div.set-actions',
      h('button.btn.secondary.small', { type: 'button', onclick: () => save(false) }, 'Save'),
      cfg.overridden ? h('button.btn.ghost.small', { type: 'button', onclick: () => save(true) }, 'Clear') : null)));
  return rows;
}

function group(title, ...rows) {
  return h('section.set-group', h('h2.set-title', title), h('div.card.set-card', rows));
}

// ---- Photos in Settings › Your data ----
let includePhotos = true; // per session; default on
const allAttachmentIds = (payload) => payload.profiles.flatMap((p) => (p.data?.tasks || []).flatMap((t) => (t.attachments || []).map((a) => a.id)));
function photoUsageRow() {
  const el = h('p.set-desc.photo-usage', { 'aria-live': 'polite' });
  profileUsage(getActiveProfile().id).then((u) => {
    el.textContent = u.count ? `Photos (${getActiveProfile().name}): ${u.count} · ${fmtBytes(u.bytes)}` : `Photos (${getActiveProfile().name}): none`;
  }).catch((e) => { el.textContent = storageMessage(e); });
  return el;
}
function includePhotosRow() {
  const size = h('span.muted.small');
  const box = h('input', { type: 'checkbox', checked: includePhotos, onchange: () => { includePhotos = box.checked; } });
  exportSize(allAttachmentIds(exportPayload())).then((b) => { size.textContent = b ? ` (adds about ${fmtBytes(b)})` : ' (no photos yet)'; }).catch(() => {});
  return h('label.set-check', box, ' Include photos in the backup', size);
}

async function exportData(withPhotos = true) {
  try {
    const payload = exportPayload();
    if (withPhotos) {
      const ids = allAttachmentIds(payload);
      if (ids.length) { toast('Preparing backup with photos…', { force: true }); payload.attachments = await exportFiles(ids); }
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: `daily-tracker-backup-${todayKey()}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('Backup downloaded', { force: true });
    return true;
  } catch {
    toast('Export failed', { force: true });
    return false;
  }
}

async function importFile(input) {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (file.size > 300 * 1024 * 1024) { toast('That file is too large'); return; }
  try {
    const raw = JSON.parse(await file.text());
    const parsed = validateImport(raw);
    // Photos (optional): stored in IndexedDB once the data import succeeded. Old backups have none.
    const idMap = new Map(); // backup profile id → id on this device (synced ids get a new one)
    const restorePhotos = async (profileIdFor) => {
      if (!Array.isArray(raw?.attachments) || !raw.attachments.length) return;
      try {
        const { stored, renamed, error } = await importFiles(raw.attachments, (pid) => profileIdFor(idMap.get(pid) || pid));
        // Files that had to get a new id (the old one belonged to another profile): update the tasks.
        const byProfile = new Map();
        for (const [oldId, r] of renamed) (byProfile.get(r.profileId) || byProfile.set(r.profileId, new Map()).get(r.profileId)).set(oldId, r.id);
        let unsaved = false;
        for (const [pid, map] of byProfile) {
          const ok = mutateProfileData(pid, (s) => { for (const t of s.tasks) for (const a of t.attachments || []) if (map.has(a.id)) a.id = map.get(a.id); });
          if (!ok) { unsaved = true; await deleteFiles([...map.values()]).catch(() => {}); } // drop the copies nothing points at
        }
        if (unsaved) throw new Error('some photos couldn’t be linked to their tasks (storage full?)');
        if (error) throw error; // after the references are fixed, so nothing keeps pointing at another profile's photo
        const n = stored.size;
        if (n) toast(`Backup imported with ${n} photo${n === 1 ? '' : 's'}`, { force: true });
      }
      catch (e) { toast(`Backup imported, but photos couldn’t be restored: ${e.message}`, { force: true, duration: 7000 }); }
    };
    const counts = (d) => `${d.tasks.length} tasks, ${d.habits.length} habits and ${d.workouts.length} workouts`;
    if (parsed.kind === 'multi') {
      const names = parsed.profiles.map((p) => p.name).join(', ');
      // Signed in: synced profiles stay as they are (an import never replaces account data). An
      // imported profile with a synced profile's id is added beside it as a device-only copy (new id);
      // the rest replace this device's other profiles and are device-only.
      const inAccount = hasAccount();
      const syncedNow = new Set(inAccount ? syncedIds() : []);
      const copies = parsed.profiles.filter((p) => syncedNow.has(p.id));
      const copyNote = copies.length
        ? ` ${copies.map((p) => p.name).join(', ')} ${copies.length === 1 ? 'is' : 'are'} also synced in your account: the account’s version${copies.length === 1 ? '' : 's'} stay${copies.length === 1 ? 's' : ''} unchanged, and the backup’s cop${copies.length === 1 ? 'y is' : 'ies are'} added as separate “On this device only” profile${copies.length === 1 ? '' : 's'}.`
        : '';
      const ok = await confirmDialog(inAccount ? 'Replace this device’s profiles?' : 'Replace everything?',
        `This backup has ${parsed.profiles.length} profile${parsed.profiles.length === 1 ? '' : 's'} (${names}). ${inAccount ? 'It will replace the profiles on this device that aren’t in your account. Profiles in your account stay in the account.' : 'It will replace all profiles and data on this device.'}${copyNote}`, { ok: 'Replace all', danger: true });
      if (!ok) return;
      for (const p of copies) {
        const nid = 'p' + uid();
        idMap.set(p.id, nid);
        if (parsed.activeId === p.id) parsed.activeId = nid;
        p.id = nid;
      }
      // Profiles on this device that can't be read are never removed without a separate, explicit yes.
      const stuck = unreadableProfiles(parsed.profiles.map((p) => p.id));
      let deleteUnreadable = false;
      if (stuck.length) {
        const c = await choose('Keep unreadable profiles?',
          `${stuck.map((p) => p.name).join(', ')} can’t be read on this device (a backup copy is kept). Keep ${stuck.length === 1 ? 'it' : 'them'} next to the imported profiles?`, [
            { value: 'keep', label: 'Keep (recommended)', style: 'primary' },
            { value: 'delete', label: 'Delete permanently', style: 'danger' },
            { value: null, label: 'Cancel import', style: 'ghost' },
          ]);
        if (!c) return;
        deleteUnreadable = c === 'delete';
      }
      parsed.profiles.forEach((p) => { if (p.data) p.data.settings.onboarded = true; });
      if (!replaceAllProfiles(parsed, { deleteUnreadable, keepIds: inAccount ? syncedIds() : [] })) { toast('Couldn’t import – this device’s storage is full', { force: true, action: 'Storage', onAction: goToStorage }); return; }
      await forgetKept(parsed.profiles.map((p) => p.id)).catch(() => {});
      toast('Backup imported');
      const ids = new Set(getProfiles().map((p) => p.id));
      await restorePhotos((pid) => (ids.has(pid) ? pid : getActiveProfile().id));
      return;
    }
    // Older single-profile backup: replace the current profile or add it as a new one.
    const data = parsed.data;
    data.settings.onboarded = true;
    const profile = getActiveProfile();
    const choice = await choose('Import backup', `This backup has ${counts(data)}.${isSynced(profile.id) ? ` Replacing ${profile.name}’s data also changes it in your account.` : ''}`, [
      { value: 'add', label: 'Add as new profile', style: 'primary' },
      { value: 'replace', label: `Replace ${profile.name}’s data`, style: 'danger' },
      { value: null, label: 'Cancel', style: 'ghost' },
    ]);
    if (choice === 'replace') {
      // Same as "add": fresh photo ids, so this profile never shares files with another one.
      if (Array.isArray(raw?.attachments)) raw.attachments = reIdPhotos(data, raw.attachments);
      if (!replaceState(data)) { toast('Go back to your own profile to import a backup.', { force: true }); return; }
      forgetKept([profile.id]).catch(() => {}); toast('Backup imported'); await restorePhotos(() => getActiveProfile().id);
    }
    if (choice === 'add') {
      // New ids for the photos, so the copy never shares files with an existing profile.
      if (Array.isArray(raw?.attachments)) raw.attachments = reIdPhotos(data, raw.attachments);
      const newId = addProfile({ name: 'Imported', data });
      if (newId) { toast('Backup added as profile “Imported” – rename it from the profile menu'); await restorePhotos(() => (typeof newId === 'string' ? newId : getActiveProfile().id)); }
      else toast('Couldn’t import – this device’s storage is full', { force: true, action: 'Storage', onAction: goToStorage });
    }
  } catch (e) {
    toast(e instanceof SyntaxError ? 'That file is not valid JSON' : (e.message || 'Import failed'), { duration: 6000 });
  }
}

async function resetAll() {
  if (externalOpen()) { toast('Go back to your own profile to reset its data.', { force: true }); return; } // another person's profile is open
  const name = getActiveProfile().name;
  const where = isSynced(getActiveProfile().id) ? 'on this device and in your account (every signed-in device)' : 'on this device';
  if (!(await confirmDialog(`Reset ${name}’s data?`, `This deletes ${name}’s tasks, habits, workouts and journal ${where}. Other profiles are kept.`, { ok: 'Yes, continue', danger: true }))) return;
  if (!(await confirmDialog('Are you absolutely sure?', 'This cannot be undone. Consider exporting a backup first.', { ok: 'Delete everything', danger: true }))) return;
  const fresh = defaultState();
  fresh.settings = { ...getState().settings, onboarded: true, notifications: false, workoutHabit: [] };
  const pid = getActiveProfile().id;
  // A copy kept from an account (signed out): the reset is local only, so it must never be resumed
  // against its preserved shadow (that would tombstone everything in the account).
  if (!isSynced(pid)) await forgetKept([pid]).catch(() => {});
  if (!replaceState(fresh)) { toast('Go back to your own profile to reset its data.', { force: true }); return; } // another person's profile is open
  deleteProfileFiles(pid); // its photos go too
  ctx.setDate(todayKey());
  toast(`${name}’s data was reset`);
  pruneWeatherCache();
  afterDataRemoved(); // turns closed-app reminders off when nothing needs them any more
}
