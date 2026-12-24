// Turning notifications on or off for this device. Used by Settings and the Guide.
import { confirmDialog, toast } from './ui.js';
import { update } from './store.js';
import { notifySupported, requestPermission, reschedule, showNotification } from './notify.js';
import { activeReminders, reminderStatus, setSwitchedOff } from './reminders.js';
import { autoEnablePush } from './push.js';
import { upcomingReminders } from './upcomingReminders.js';

const set = (on) => { update((s) => { s.settings.notifications = on; }); };

/** How many reminders this person has, household items assigned to them included. */
export function reminderCount() {
  const household = new Set(upcomingReminders().filter((r) => r.household).map((r) => r.key.split(':')[1])).size;
  return activeReminders().total + household;
}
export const countText = (n) => `${n} reminder${n === 1 ? '' : 's'}`;

export async function switchNotifications(on) {
  if (!on) {
    const n = reminderCount();
    if (n && !(await confirmDialog('Turn off notifications?', `${countText(n)} won’t fire while notifications are off.`, { ok: 'Turn off', danger: true }))) return;
    set(false); setSwitchedOff(true); reschedule(); return;
  }
  if (!notifySupported()) { toast(reminderStatus() === 'needs-install' ? 'Add the app to your Home Screen first' : 'Notifications are not supported here'); return; }
  const p = await requestPermission();
  if (p === 'granted') { set(true); setSwitchedOff(false); reschedule(); autoEnablePush(); } else { set(false); toast(p === 'denied' ? 'Notifications are blocked – see the help text' : 'Permission was not granted'); }
}
export async function sendTest() {
  if (!(await showNotification('ToozDaily', 'Notifications are working 👍', 'test'))) toast('Could not show a notification');
}
