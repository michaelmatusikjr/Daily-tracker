// When a repeating task was last done.
import { h } from './ui.js';
import { icon } from './icons.js';
import { diffDays, fmt, fmtDateShort, toKey, todayKey } from './dates.js';
import { isRecurring } from './logic.js';
import { halvesOf } from './taskEdit.js';
import { doneBy, halvesOf as famHalves, isHousehold, model, personOf, whoOn } from './family.js';

/** [{ day }], newest first. A day finished late counts on the day it was finished; skipped and missed days don't count. */
export function ownDone(tasks, t) {
  if (!isRecurring(t)) return [];
  const parts = halvesOf(tasks, t), days = new Set();
  for (const x of parts) for (const k in x.doneDates || {}) if (x.doneDates[k]) days.add(k);
  for (const x of tasks) if (x.done && parts.some((y) => y.id === (x.lateOf || x.earlyOf)?.id)) days.add(x.doneOn || x.date);
  return [...days].sort().reverse().map((day) => ({ day }));
}
/** The same for a household task: [{ day, who }], without the parts from before it was theirs to see. */
export function familyDone(id) {
  const m = model(), days = new Map();
  for (const it of m && isRecurring(m.items.get(id)?.fields || {}) ? famHalves(id) : []) {
    if (m.role !== 'owner' && !it.who.includes(m.me) && !isHousehold(it)) continue;
    for (const [k, e] of m.done.get(it.id) || []) {
      const who = doneBy(m, it, k);
      if (!who.length || it.fields.exceptions?.includes(k) || (it.mode === 'everyone' && who.length < whoOn(m, it, k).length)) continue;
      const r = [e.any, e.only, ...Object.values(e.per)].filter((x) => x?.n > 0 && Number.isFinite(x.at)).sort((a, b) => b.at - a.at)[0];
      const day = r ? r.d || toKey(new Date(r.at)) : k;
      days.set(day, new Set([...(days.get(day) || []), ...who.map((a) => (a === m.me ? 'you' : personOf(a)?.name || 'someone'))]));
    }
  }
  return [...days].sort((a, b) => b[0].localeCompare(a[0])).map(([day, who]) => ({ day, who: [...who] }));
}
export function ago(k, today = todayKey()) {
  const n = diffDays(k, today);
  return n <= 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`;
}
const and = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);
const dayText = (k) => (diffDays(k, todayKey()) > 300 ? fmt(k, { month: 'short', day: 'numeric', year: 'numeric' }) : fmtDateShort(k));
const text = ({ day, who }) => `${dayText(day)}, ${ago(day)}${who ? `, by ${and(who)}` : ''}`;
export const lastLine = (rows) => (rows.length ? `Last done ${text(rows[0])}` : null);
export const lastSection = (rows) => (rows.length ? h('section.tv-section.tv-last', { 'aria-label': 'Last done' }, h('h3.tv-head', 'Last done'), rows.slice(0, 3).map((x) => h('div.tv-line', icon('check', { size: 16 }), h('span', text(x))))) : null);
