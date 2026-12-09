// This person's own order of the household's people (#171.3): an account-private record (`acct/hh/order`, js/sync.js), so it
// syncs only to their own devices. Used wherever the person sees household people listed: Settings › Household › People,
// "Assign to" (F.assignees), the avatar menu and the Household tab. Without a saved order: you first, then the others by name.
import * as HH from './household.js';

const aidOf = (x) => (x && (x.aid ?? x.accountId)) || '';
const nameOf = (x) => String((x && (x.name || x.displayName || x.username)) || '');
/** The saved order (account ids), or []. */
export const savedOrder = () => { try { return HH.tabPrefs().order || []; } catch { return []; } };
/** `list` of people ({ aid | accountId, me?, name | username }) in this person's order; people missing from the saved order come last (you first, then by name). */
export function sortPeople(list) {
  const ord = savedOrder();
  const idx = new Map(ord.map((a, i) => [a, i]));
  const dflt = (a, b) => (b.me ? 1 : 0) - (a.me ? 1 : 0) || nameOf(a).localeCompare(nameOf(b));
  if (!ord.length) return [...list].sort(dflt);
  return [...list].sort((a, b) => {
    const ia = idx.has(aidOf(a)), ib = idx.has(aidOf(b));
    if (ia && ib) return idx.get(aidOf(a)) - idx.get(aidOf(b));
    if (ia !== ib) return ia ? -1 : 1;
    return dflt(a, b);
  });
}
/** Save a new order (every person's account id, in order). */
export function saveOrder(aids) { HH.setTabPref('order', aids.length ? aids.slice(0, 500) : null); }
