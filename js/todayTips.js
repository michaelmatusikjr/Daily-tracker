// Today's top card: the reminders fix, else one small hint.
// Browser automation skips both unless localStorage `dailyTracker:tipsTest` is set (they would shift every layout).
import { h } from './ui.js';
import { icon } from './icons.js';
import { getState } from './store.js';
import { ctx } from './ctx.js';
import { reminderStatus, activeReminders, ensureReminderPermission } from './reminders.js';

const TIPS_KEY = 'dailyTracker:tips';
const QUIET_KEY = 'dailyTracker:remindersQuiet';
const QUIET_MS = 7 * 864e5;
export const HINTS = [
  { id: 'addArc', text: 'Tap + to add a habit, task or workout.' },
  { id: 'addHold', text: 'Shortcut: press and hold +, slide to Habit, Task or Workout, and let go.' },
  { id: 'monthPull', text: 'Pull down on the week for the month.' },
  { id: 'itemMenu', text: 'Tap a circle to check something off. Press and hold any item for more options.' },
];

function seen() { try { return JSON.parse(localStorage.getItem(TIPS_KEY) || '{}'); } catch { return {}; } }
function markSeen(id) { try { localStorage.setItem(TIPS_KEY, JSON.stringify({ ...seen(), [id]: true })); } catch { /* ignore */ } }
/** Settings › Show tips again. */
export function resetHints() {
  try { const s = seen(); HINTS.forEach((x) => delete s[x.id]); localStorage.setItem(TIPS_KEY, JSON.stringify(s)); } catch { /* ignore */ }
}
const automationSkips = () => { try { return !!navigator.webdriver && !localStorage.getItem('dailyTracker:tipsTest'); } catch { return false; } };

function remindersNotice() {
  const status = reminderStatus();
  if (status === 'ok') return null;
  const n = activeReminders().total;
  if (!n) return null;
  try { if (Date.now() - Number(localStorage.getItem(QUIET_KEY) || 0) < QUIET_MS) return null; } catch { /* show it */ }
  const fixable = status === 'off' || status === 'default';
  const turnOn = h('button.btn.primary.small', { type: 'button', id: 'rem-turn-on', onclick: async () => {
    if (!fixable) { ctx.go('settings/reminders'); return; }
    turnOn.disabled = true;
    await ensureReminderPermission();
    ctx.rerender();
  } }, icon('bell', { size: 16 }), fixable ? 'Turn on reminders' : 'How to fix');
  const later = h('button.link-btn', { type: 'button', onclick: () => {
    try { localStorage.setItem(QUIET_KEY, String(Date.now())); } catch { /* ignore */ }
    ctx.rerender();
  } }, 'Not now');
  return h('div.today-notice.rem-notice', { role: 'status' },
    icon('bellOff', { size: 18 }),
    h('span.tn-text', `${n} reminder${n === 1 ? '' : 's'} won’t appear on this phone.`),
    h('span.tn-actions', turnOn, later));
}

export function todayTips() {
  if (automationSkips()) return null;
  const notice = remindersNotice();
  if (notice) return notice;
  if (!getState().settings.onboarded) return null;
  const s = seen();
  const hint = HINTS.find((x) => !s[x.id]);
  if (!hint) return null;
  return h('div.today-notice.hint', { role: 'note', dataset: { hint: hint.id } },
    h('span.tn-text', hint.text),
    h('button.link-btn', { type: 'button', onclick: () => { markSeen(hint.id); ctx.rerender(); } }, 'Got it'));
}
