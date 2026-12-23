// Today's top card when reminders can't show on this device.
// Browser automation skips it unless localStorage `dailyTracker:noticeTest` is set (it would shift every layout).
import { h } from './ui.js';
import { icon } from './icons.js';
import { ctx } from './ctx.js';
import { pushNeeds } from './push.js';
import { reminderStatus, activeReminders, ensureReminderPermission } from './reminders.js';

const QUIET_KEY = 'dailyTracker:remindersQuiet';
const QUIET_MS = 7 * 864e5;
const automationSkips = () => { try { return !!navigator.webdriver && !localStorage.getItem('dailyTracker:noticeTest'); } catch { return false; } };

export function remindersNotice() {
  if (automationSkips()) return null;
  const status = reminderStatus();
  if (status === 'ok') return null;
  const n = activeReminders().total;
  // Household notices need the permission too, so a signed-in phone is asked even with no reminders of its own.
  if (!n && pushNeeds() !== 'allow') return null;
  try { if (Date.now() - Number(localStorage.getItem(QUIET_KEY) || 0) < QUIET_MS) return null; } catch { /* show it */ }
  const fixable = status === 'off' || status === 'default';
  const turnOn = h('button.btn.primary.small', { type: 'button', id: 'rem-turn-on', onclick: async () => {
    if (!fixable) { ctx.go('settings/reminders'); return; }
    turnOn.disabled = true;
    await ensureReminderPermission();
    ctx.rerender();
  } }, icon('bell', { size: 16 }), !fixable ? 'How to fix' : n ? 'Turn on reminders' : 'Turn on notifications');
  const later = h('button.link-btn', { type: 'button', onclick: () => {
    try { localStorage.setItem(QUIET_KEY, String(Date.now())); } catch { /* ignore */ }
    ctx.rerender();
  } }, 'Not now');
  return h('div.today-notice.rem-notice', { role: 'status' },
    icon('bellOff', { size: 18 }),
    h('span.tn-text', n ? `${n} reminder${n === 1 ? '' : 's'} won’t appear on this phone.` : 'Notifications aren’t set up on this phone.'),
    h('span.tn-actions', turnOn, later));
}
