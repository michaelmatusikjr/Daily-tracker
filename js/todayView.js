// The Today view: All, Mine (your own items plus household items that are yours today) or Household. Kept per device:
// one choice for your own day, a separate one for other people's days an owner opens, so looking in never changes yours.
export const VIEWS = ['all', 'mine', 'hh'];
const KEY = 'dailyTracker:todayView';
const keyOf = (other) => (other ? KEY + 'Other' : KEY);

export function savedView(other = false) {
  try { const v = localStorage.getItem(keyOf(other)); return VIEWS.includes(v) ? v : 'all'; } catch { return 'all'; }
}
export function saveView(v, other = false) {
  try { localStorage.setItem(keyOf(other), v); } catch { /* private mode: the choice lasts until the app closes */ }
}
/**
 * Whether a view shows one part of the day. own: your own tasks and habits. mine: household items that are yours today
 * (assigned to you, your turn, or anyone can do it). other: everyone else's, including other people's turns you can help with.
 */
export const shows = (view, part) => view === 'all' || (view === 'mine' ? part !== 'other' : part !== 'own');
/** Each chip's count: what is still left today in that view. */
export const viewCounts = ({ own = 0, mine = 0, other = 0 }) => ({ all: own + mine + other, mine: own + mine, hh: mine + other });
