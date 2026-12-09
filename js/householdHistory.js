// Settings › Household › History (1.47.0, BACKLOG #168): every completion of the household's family items, newest first, grouped
// by day, with a person filter. What shows is what js/family.js `history()` allows (the same entitlement as the Household tab).
// Tapping a line opens the item's details card (the opener a notification uses, #169). All text goes through h().
import { h } from './ui.js';
import { icon } from './icons.js';
import { ctx } from './ctx.js';
import * as F from './family.js';
import * as W from './watch.js';
import { getState } from './store.js';
import { todayKey, toKey, fmtDateShort, fmtTime } from './dates.js';
import { openHhLink } from './householdTab.js';

const WINDOW_DAYS = 90;
let filter = null;          // an account id, or null = everyone
let tries = 0;                // retries while the family model builds
let windowDays = WINDOW_DAYS; // grows by 90 with "Show more"

const dayOf = (e) => (e.at ? toKey(new Date(e.at)) : e.k);
const dayLabel = (k, today) => {
  if (k === today) return 'Today';
  const y = new Date(); y.setDate(y.getDate() - 1);
  return k === toKey(y) ? 'Yesterday' : fmtDateShort(k);
};
const clock = (at, fmt) => { const d = new Date(at); return fmtTime(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, fmt); };

async function open(e) {
  const own = await openHhLink(W.familyItemLink(e.id, e.k));
  if (own) ctx.openDeepLink?.(own);
}

/** The page's nodes. */
export function historyPage() {
  const m = F.model();
  const all = F.history();
  if (m && all) tries = 0;
  if (!m || !all) {
    // The family model builds in the background the first time: look again shortly.
    if (++tries <= 10) setTimeout(() => { if (location.hash === '#settings/household/history') ctx.rerender?.(); }, 700);
    return [h('section.set-group', h('div.card.set-card', h('p.set-desc.pad', { id: 'hh-hist-empty' }, tries > 10 ? 'Couldn’t load the history. Sync and try again.' : 'Loading…')))];
  }
  const people = [...m.people.values()].sort((a, b) => (b.me - a.me) || a.name.localeCompare(b.name));
  if (filter && !people.some((p) => p.aid === filter)) filter = null;
  const today = todayKey();
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - windowDays);
  const cutKey = toKey(cutoff);
  const rows = all.filter((e) => (!filter || e.aid === filter));
  const shown = rows.filter((e) => dayOf(e) >= cutKey);
  const more = rows.length > shown.length;
  const fmt = getState().settings.timeFormat;
  const chip = (aid, label) => h('button.chip', { type: 'button', role: 'radio', 'aria-checked': String(filter === aid), dataset: { aid: aid || '' }, onclick: () => { filter = aid; ctx.rerender(); } }, label);
  const out = [];
  if (people.length > 1) out.push(h('div.chips.hh-hist-chips', { role: 'radiogroup', 'aria-label': 'Show completions by' }, chip(null, 'Everyone'), ...people.map((p) => chip(p.aid, p.me ? `${p.name} (you)` : p.name))));
  if (!shown.length) {
    out.push(h('section.set-group', h('div.card.set-card', h('p.set-desc.pad', { id: 'hh-hist-empty' }, rows.length ? 'Nothing in this period.' : filter ? 'Nothing completed by this person yet.' : 'Nothing has been completed yet. Check-offs of family items show up here.'))));
  }
  const groups = new Map();
  for (const e of shown) { const k = dayOf(e); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); }
  for (const [k, list] of groups) {
    out.push(h('section.set-group.hh-hist-day', { dataset: { day: k } }, h('h2.set-title', dayLabel(k, today)),
      h('div.card.set-card', list.map((e) => {
        const title = e.deleted ? 'Deleted item' : (e.title || 'Untitled');
        const body = [h('span.set-text', h('span.set-label', title), h('span.set-desc', `${e.turn ? (e.turn === e.aid ? `${e.turnName}’s turn` : `${e.turnName}’s turn · done by ${e.name}`) : e.name} · ${e.at ? clock(e.at, fmt) : fmtDateShort(e.k)}`))];
        const attrs = { dataset: { id: e.id, k: e.k, aid: e.aid, deleted: String(e.deleted) } };
        if (e.deleted) return h('div.set-row.hh-hist-row.deleted', attrs, ...body);
        return h('button.set-row.acct-nav.hh-hist-row', { type: 'button', ...attrs, onclick: () => open(e) }, ...body, icon('chevronRight', { size: 18 }));
      }))));
  }
  if (more) out.push(h('div.set-actions', h('button.btn.secondary', { type: 'button', id: 'hh-hist-more', onclick: () => { windowDays += WINDOW_DAYS; ctx.rerender(); } }, 'Show more')));
  return out;
}
/** Back to the defaults (each time the page is opened from the Household page). */
export function resetHistory() { filter = null; windowDays = WINDOW_DAYS; tries = 0; }
