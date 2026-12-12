// Following a household item (#169): who is told when it's done or past due.
import * as HH from './household.js';
const model = () => HH.famModel();

export const followPref = (id) => (HH.tabPrefs().follow || []).find((x) => x.id === id) || null;
/** Their own choice wins; else an owner the creator left in "Followed by"; an older item without a list: every owner. */
export function following(e, m = model()) {
  if (!m || !e) return false;
  const p = followPref(e.id);
  if (p) return p.on;
  return m.role === 'owner' && (Array.isArray(e.followers) ? e.followers.includes(m.me) : true);
}
export function setFollow(id, on, kinds = null) {
  const m = model();
  const list = (HH.tabPrefs().follow || []).filter((x) => x.id !== id && (!m || m.items.has(x.id)));
  list.push({ t: 'f', id, on: !!on, ...(on && Array.isArray(kinds) && kinds.length ? { kinds: kinds.filter((k) => k === 'done' || k === 'pastdue') } : {}) });
  HH.setTabPref('follow', list.slice(-300));
}
