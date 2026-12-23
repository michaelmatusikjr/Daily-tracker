import { getState, update } from './store.js';
import { toast } from './ui.js';
import { isIOS, isStandalone } from './pwa.js';
import { todayKey } from './dates.js';
import { isRecurring, habitWarns, dailyReminders } from './logic.js';

const isAndroid = () => /android/i.test(navigator.userAgent);

/** 'ok' | 'off' (app setting off) | 'default' | 'denied' | 'needs-install' (iOS Safari tab) | 'unsupported' */
export function reminderStatus() {
  if (!('Notification' in window)) return isIOS() && !isStandalone() ? 'needs-install' : 'unsupported';
  const p = Notification.permission;
  if (p === 'denied') return 'denied';
  if (p === 'default') return 'default';
  return getState().settings.notifications ? 'ok' : 'off';
}

export function blockedHelp() {
  if (isIOS()) return 'On iPhone/iPad: Settings › Notifications › ToozDaily (or “Daily”, its old name) › Allow Notifications.';
  if (isAndroid()) return 'On Android: tap the lock icon next to the address (or long-press the app icon › App info) › Notifications › Allow.';
  return 'Click the lock/site icon in the address bar › Notifications › Allow, then reload.';
}

export function reminderProblem(status = reminderStatus()) {
  switch (status) {
    case 'denied': return `Notifications are blocked for this app – reminders won't appear. ${blockedHelp()}`;
    case 'needs-install': return 'On iPhone, reminders need ToozDaily added to your Home Screen first.';
    case 'unsupported': return "This browser can't show notifications, so reminders won't appear.";
    case 'default': return 'Reminders need notification permission. You will be asked when you set one.';
    case 'off': return 'Notifications are off in Settings, so reminders won’t appear.';
    default: return null;
  }
}

// `settings.notifications` is also false on a device never set up, so switching off is kept apart.
const CHOICE_KEY = 'dailyTracker:notifChoice';
const readChoice = () => { try { return localStorage.getItem(CHOICE_KEY); } catch { return 'off'; } };
export const switchedOff = () => readChoice() === 'off';
export function setSwitchedOff(off) { try { localStorage.setItem(CHOICE_KEY, off ? 'off' : 'auto'); } catch { } }
// First run: in use with notifications off counts as switched off (nothing tells which it was).
export function initNotifChoice() {
  if (readChoice() !== null) return;
  const { onboarded, notifications } = getState().settings;
  setSwitchedOff(!!onboarded && !notifications && 'Notification' in window && Notification.permission !== 'default');
}

const setNotifications = (on) => update((s) => { s.settings.notifications = on; });

/** Call from the user gesture that sets a reminder. */
export async function ensureReminderPermission() {
  const status = reminderStatus();
  if (status === 'ok' || status === 'denied' || status === 'unsupported' || status === 'needs-install') return status;
  if (status === 'off') {
    setNotifications(true); setSwitchedOff(false);
    import('./push.js').then((m) => m.autoEnablePush()).catch(() => {});
    toast('Notifications turned on so your reminder can appear');
    return 'ok';
  }
  let result = 'default';
  try { result = await Notification.requestPermission(); } catch { result = Notification.permission; }
  if (result === 'granted') {
    setNotifications(true); setSwitchedOff(false);
    import('./push.js').then((m) => m.autoEnablePush()).catch(() => {});
    return 'ok';
  }
  if (result === 'denied') toast('Notifications were blocked, so reminders won’t appear', { duration: 6000 });
  return reminderStatus();
}

export function activeReminders(state = getState()) {
  const today = todayKey();
  const tasks = state.tasks.filter((t) => !t.archived && ((t.reminder !== null && t.time) || (!t.time && t.reminderAt)) && (isRecurring(t) || (!t.done && t.date >= today)));
  const habits = state.habits.filter((h) => habitWarns(state, h).length > 0 && !h.archived);
  const daily = dailyReminders(state);
  return { tasks, habits, daily, total: tasks.length + habits.length + daily.length };
}

export const canFire = () => reminderStatus() === 'ok';
