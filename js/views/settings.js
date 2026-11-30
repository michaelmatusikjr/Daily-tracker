import { appHeader } from '../header.js';
import { h, segmented, toast, confirmDialog, iconBtn, choose } from '../ui.js';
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
import { reminderStatus, reminderProblem, activeReminders, blockedHelp } from '../reminders.js';
import { setWorkoutHabit, setWeatherUnits } from '../actions.js';
import { habitText } from '../habitIcon.js';
import { SWIPE_LABELS } from '../rowSwipe.js';
import { setCustomAccentVars } from '../theme.js';
import { pushCoversReminders, pushConfigured, pushConfig, setPushConfig, pushEnabled, pushStatus, enablePush, disablePush, hideTextOn, setHideText, afterDataRemoved } from '../push.js';
import { accountSection, profilesSection } from '../account.js';
import { storageSection, goToStorage } from '../clearCompleted.js';
import { hasAccount, isSynced, syncedIds, forgetKept } from '../sync.js';
import { profileUsage, fmtBytes, storageMessage, exportSize, exportFiles, importFiles, deleteFiles, deleteProfileFiles, reIdPhotos } from '../attachments.js';

/** The free colour picker next to the ready-made swatches: previews live while dragging, saves when the picker closes. */
function customAccent(set) {
  const on = set.accent === 'custom';
  const input = h('input.swatch-color', { type: 'color', value: set.accentCustom, 'aria-label': 'Custom accent colour' });
  const label = h('label.swatch.swatch-custom', { title: 'Custom colour', 'data-checked': String(on), style: { '--c': set.accentCustom } }, input, h('span.swatch-custom-name', 'Custom'));
  input.addEventListener('input', () => { label.style.setProperty('--c', input.value); setCustomAccentVars(input.value); });
  input.addEventListener('change', () => update((s) => { s.settings.accent = 'custom'; s.settings.accentCustom = input.value; }));
  return label;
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

export function renderSettings() {
  const st = getState();
  const set = st.settings;
  const root = h('div.view.view-settings');
  const profile = getActiveProfile();
  root.append(appHeader({ cls: 'detail', back: { label: 'Back to Today', onclick: () => ctx.go('today') }, title: 'Settings' }));

  // Account (sync across devices) with the profiles list – only when a server is set up.
  root.append(accountSection() || profilesSection());

  if (!isStorageOk()) {
    root.append(h('div.card.warn-card', icon('alert', { size: 18 }), 'Your browser is blocking storage, so changes may not be saved. Try leaving private browsing mode.'));
  }

  // Appearance
  const accents = h('div.swatches', { role: 'radiogroup', 'aria-label': 'Accent color' },
    ACCENTS.map((a) => h('button.swatch', {
      type: 'button', role: 'radio', 'aria-checked': String(set.accent === a.id), 'aria-label': a.name, title: a.name,
      style: { '--c': a.color }, onclick: () => setSetting('accent', a.id),
    })),
    customAccent(set));
  root.append(group('Appearance',
    row('Theme', null, segmented([
      { value: 'system', label: 'Auto', icon: 'monitor' }, { value: 'light', label: 'Light', icon: 'sun' }, { value: 'dark', label: 'Dark', icon: 'moon' },
    ], set.theme, (v) => setSetting('theme', v), { label: 'Theme', small: true })),
    row('Accent color', null, accents, '.col'),
    set.accent === 'custom' ? h('p.set-desc.pad', 'Your colour is lightened or darkened automatically in light and dark mode so text on it stays readable.') : null));

  // Preferences
  root.append(group('Preferences',
    row('Week starts on', null, segmented([{ value: 1, label: 'Monday' }, { value: 0, label: 'Sunday' }], set.weekStart, (v) => setSetting('weekStart', v), { label: 'Week starts on', small: true })),
    row('Time format', null, segmented([{ value: '12', label: '12h' }, { value: '24', label: '24h' }], set.timeFormat, (v) => setSetting('timeFormat', v), { label: 'Time format', small: true }))));

  // Swipe actions on Today rows (v1.22: a mockup row; tap a button to choose its action).
  root.append(group('Swipe actions', swipeMockup(set)));

  // Weather line on Today
  root.append(group('Weather',
    row('Temperature', null, segmented([{ value: 'F', label: '°F' }, { value: 'C', label: '°C' }], set.weather.units, (v) => setWeatherUnits(v), { label: 'Temperature unit', small: true })),
    h('p.set-desc.pad', 'Approximate location is sent to the weather service (about 1 km for the forecast, about 100 m to look up the city name). Change the location from the pin on Today’s weather line.')));

  // Workouts: units + optional habit link
  const checkHabits = st.habits.filter((x) => !x.archived && x.goal.type === 'check');
  const wh = set.workoutHabit || { habitId: null, filter: 'any' };
  const linkedOk = checkHabits.some((x) => x.id === wh.habitId);
  const habitSel = h('select.input', {
    'aria-label': 'Habit to check off when you log a workout',
    onchange: (e) => setWorkoutHabit(e.target.value || null),
  }, h('option', { value: '', selected: !linkedOk }, 'None'), checkHabits.map((x) => h('option', { value: x.id, selected: x.id === wh.habitId }, habitText(x))));
  root.append(group('Workouts',
    row('Weight', null, segmented([{ value: 'lb', label: 'lbs' }, { value: 'kg', label: 'kg' }], set.weightUnit, (v) => setSetting('weightUnit', v), { label: 'Weight unit', small: true })),
    row('Distance', null, segmented([{ value: 'mi', label: 'mi' }, { value: 'km', label: 'km' }], set.distanceUnit, (v) => setSetting('distanceUnit', v), { label: 'Distance unit', small: true })),
    h('p.set-desc.pad', 'Each workout keeps the unit it was logged in; everything is shown converted to these units.'),
    h('div.set-row.col',
      h('div.set-text', h('span.set-label', 'Check off a habit when I log a workout'),
        h('span.set-desc', checkHabits.length ? 'Optional. Logging a matching workout checks the habit for that day; removing the workout un-checks it unless you checked it yourself.' : 'Optional. Create a check-off habit (e.g. “Exercise”) to use this.')),
      habitSel,
      linkedOk ? h('div.wrap-seg', segmented([{ value: 'any', label: 'Any workout' }, { value: 'strength', label: 'Strength' }, { value: 'bodyweight', label: 'Bodyweight' }, { value: 'cardio', label: 'Cardio' }], wh.filter,
        (val) => setWorkoutHabit(wh.habitId, val), { label: 'Which workouts count', small: true })) : null,
      h('p.field-hint', 'Only check-off habits can be linked. Changing the habit removes the old habit’s automatic checks; your own checks stay.'))));

  // Categories
  const catInput = h('input.input', { type: 'text', placeholder: 'New category', maxlength: 40, 'aria-label': 'New category name' });
  root.append(group('Task categories',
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
    }, catInput, h('button.btn.secondary', { type: 'submit' }, icon('plus', { size: 16 }), 'Add'))));

  // Reminders
  const rStatus = reminderStatus();
  const active = activeReminders();
  const notifOn = rStatus === 'ok';
  const count = active.total;
  const countText = `${count} reminder${count === 1 ? '' : 's'}`;
  let banner = null;
  if (count && !notifOn) {
    banner = h('div.reminder-banner.warn', { role: 'status' }, icon('bellOff', { size: 18 }),
      h('span', h('b', `${countText} won’t appear. `), reminderProblem(rStatus) || ''),
      rStatus === 'needs-install' ? h('button.link-btn.inline', { type: 'button', onclick: () => document.getElementById('set-install')?.scrollIntoView({ block: 'center', behavior: 'smooth' }) }, 'How to add it') : null);
  } else if (count) {
    banner = h('div.reminder-banner.ok', { role: 'status' }, icon('bell', { size: 18 }), h('span', pushCoversReminders()
      ? `${countText} set.`
      : `${countText} set. They appear while Daily Tracker is open or was recently used.`));
  }
  let notifDesc = pushCoversReminders() ? null : 'Reminders fire while the app is open or was recently used. Browsers cannot guarantee reminders when the app is fully closed.';
  if (rStatus === 'needs-install') notifDesc = 'On iPhone, add the app to your Home Screen first to enable notifications.';
  else if (rStatus === 'unsupported') notifDesc = 'This browser does not support notifications.';
  else if (rStatus === 'denied') notifDesc = `Notifications are blocked for this app. ${blockedHelp()}`;
  root.append(group('Reminders',
    banner,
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
    ...pushRows()));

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
  root.append(group('Defaults',
    row('Default reminders for new tasks', 'New tasks get a reminder: Anytime tasks at the time below, timed tasks at the time of the event. You can change or remove it on any task. Existing tasks are not changed.',
      toggle(td.on, 'Default reminders for new tasks', (on) => setSetting('taskDefaults', { ...td, on }))),
    td.on ? row('Anytime reminder time', 'When Anytime tasks remind you on their day.', anyTime) : null,
    row('Habit warning', 'For habits with a “complete by” time: “N minutes left” if it isn’t done yet. Each habit can change or turn off its own.', warnSel)));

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
  root.append(group('App', installCtl));

  // Storage
  root.append(storageSection(group));

  // Data
  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: () => importFile(fileInput) });
  root.append(group('Your data',
    h('p.set-desc.pad', hasAccount() ? 'Everything is stored on this device; synced profiles are also in your account. Export saves all profiles on this device in one file.' : 'Everything is stored only on this device. Export saves all profiles in one file.'),
    photoUsageRow(),
    includePhotosRow(),
    h('div.set-actions',
      h('button.btn.secondary', { type: 'button', onclick: () => exportData(includePhotos) }, icon('download', { size: 18 }), 'Export JSON'),
      h('button.btn.secondary', { type: 'button', onclick: () => fileInput.click() }, icon('upload', { size: 18 }), 'Import JSON'),
      fileInput),
    h('div.set-actions',
      h('button.btn.ghost', { type: 'button', onclick: () => showOnboarding() }, icon('sparkles', { size: 18 }), 'Show welcome tour'),
      h('button.btn.danger-ghost.wrap', { type: 'button', onclick: resetAll }, icon('trash', { size: 18 }), `Reset ${profile.name}’s data`))));

  root.append(group('What’s new',
    h('p.set-desc.pad', 'What changed in each version of Daily Tracker.'),
    h('div.set-actions', h('button.btn.secondary', { id: 'whatsnew-open', type: 'button', onclick: () => openReleaseNotes() }, icon('sparkles', { size: 18 }), 'What’s new'))));

  root.append(h('footer.about',
    h('p', h('b', 'Daily Tracker'), ` · version ${APP_VERSION}`),
    h('p.muted.small', hasAccount() ? 'Works offline · End-to-end encrypted sync · No tracking' : 'Works offline · No account needed · No tracking'),
    h('p.muted.small', 'Profiles are for convenience and aren’t private from each other.')));
  return root;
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
    h('p.set-desc', 'Optional. With your own free server (see server/README.md in the app’s code), reminders arrive even when the app is closed.'),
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
  } catch {
    toast('Export failed', { force: true });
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
      replaceState(data); forgetKept([profile.id]).catch(() => {}); toast('Backup imported'); await restorePhotos(() => getActiveProfile().id);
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
  const name = getActiveProfile().name;
  const where = isSynced(getActiveProfile().id) ? 'on this device and in your account (every signed-in device)' : 'on this device';
  if (!(await confirmDialog(`Reset ${name}’s data?`, `This deletes ${name}’s tasks, habits, workouts and journal ${where}. Other profiles are kept.`, { ok: 'Yes, continue', danger: true }))) return;
  if (!(await confirmDialog('Are you absolutely sure?', 'This cannot be undone. Consider exporting a backup first.', { ok: 'Delete everything', danger: true }))) return;
  const fresh = defaultState();
  fresh.settings = { ...getState().settings, onboarded: true, notifications: false, workoutHabit: { habitId: null, filter: 'any' } };
  const pid = getActiveProfile().id;
  // A copy kept from an account (signed out): the reset is local only, so it must never be resumed
  // against its preserved shadow (that would tombstone everything in the account).
  if (!isSynced(pid)) await forgetKept([pid]).catch(() => {});
  replaceState(fresh);
  deleteProfileFiles(pid); // its photos go too
  ctx.setDate(todayKey());
  toast(`${name}’s data was reset`);
  pruneWeatherCache();
  afterDataRemoved(); // turns closed-app reminders off when nothing needs them any more
}
