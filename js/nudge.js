// An occasional, dismissable "back up or sign in" nudge for people who only use the app on this device and have data (#69).
// At most every 14 days; the last-shown date (a local date key) is kept per device in localStorage. Never required.
import { choose, isSheetOpen } from './ui.js';
import { getState } from './store.js';
import { hasAccount, accountsAvailable } from './sync.js';
import { todayKey, fromKey } from './dates.js';
import { ctx } from './ctx.js';

export const NUDGE_KEY = 'dailyTracker:backupNudge';
export const NUDGE_DAYS = 14;
const read = () => { try { return localStorage.getItem(NUDGE_KEY) || ''; } catch { return ''; } };
const write = (v) => { try { localStorage.setItem(NUDGE_KEY, v); } catch { /* ignore */ } };
const hasData = () => { const s = getState(); return !!(s.tasks?.length || s.habits?.length || s.workouts?.length || s.exercises?.length || Object.keys(s.logs || {}).length || Object.keys(s.journal || {}).length); };

/** Whole days between two local date keys (b - a). */
const daysBetween = (a, b) => Math.round((fromKey(b) - fromKey(a)) / 86400000);

export function nudgeDue(today = todayKey()) {
  if (hasAccount() || !getState().settings.onboarded || !hasData()) return false;
  const last = read();
  return !/^\d{4}-\d{2}-\d{2}$/.test(last) || daysBetween(last, today) >= NUDGE_DAYS;
}

/** Shows the nudge when due (browser automation skips it unless localStorage dailyTracker:nudgeTest is set). */
export async function maybeNudge() {
  try { if (navigator.webdriver && !localStorage.getItem('dailyTracker:nudgeTest')) return false; } catch { /* ignore */ }
  if (!nudgeDue() || isSheetOpen() || document.querySelector('.onboarding') || document.hidden) return false;
  write(todayKey()); // counted as shown right away: dismissing or ignoring both wait another 14 days
  const choices = [{ value: 'backup', label: 'Back up now', style: 'primary' }];
  if (accountsAvailable()) choices.unshift({ value: 'signin', label: 'Sign in or make an account', style: 'primary' });
  choices.push({ value: null, label: 'Not now', style: 'ghost' });
  const c = await choose('Back up your data?', 'Your tasks and habits live only on this phone. If it is lost or reset they are gone. A backup file or an account keeps them safe.', choices);
  if (c === 'signin') ctx.go('settings/account');
  else if (c === 'backup') ctx.go('settings/data');
  return true;
}
