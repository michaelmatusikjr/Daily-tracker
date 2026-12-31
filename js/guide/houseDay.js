// Guide: today's household tasks.
import * as F from '../family.js';
import { todayKey } from '../dates.js';
import { carriedEntries } from '../householdTab.js';
import { famItem, subOf } from './data.js';
import { orderItems } from './rules.js';

const isDone = (e) => (e.mode === 'everyone' ? e.doneBy.length === e.who.length : e.done);
/** The one person a task is for that day; null when several share it. */
const personOf = (e) => (e.mode === 'rotate' ? e.turn : e.who.length === 1 ? e.who[0] : null);
const nameOf = (aid) => { const p = F.personOf(aid); return p?.me ? 'You' : p?.name || 'Someone'; };
const whose = (e) => { const aid = personOf(e); return aid ? nameOf(aid) : e.mode === 'everyone' ? `Everyone · ${e.doneBy.length} of ${e.who.length} done` : 'Anyone’s'; };

function tasks() {
  const today = todayKey(), day = F.dayEntries(today), old = carriedEntries(null, today);
  const all = [...old.mine, ...old.group, ...day.mine, ...day.group].filter((e) => e.kind === 'task').map((e) => famItem(e, today));
  return { open: orderItems(all.filter((x) => !isDone(x.e))), done: all.filter((x) => isDone(x.e)) };
}
/** The card of one of today's household tasks: on its person's screen, or its own. */
export function cardStep(x) {
  const e = x.e, aid = personOf(e);
  return aid && aid !== F.model().me && !isDone(e) ? { id: 'item', key: x.key, aid, tab: x.title } : { id: 'news', about: 'family', itemId: e.id, k: e.date, tab: x.title };
}
function card(x) {
  const e = x.e, base = { label: x.title, pic: x, who: personOf(e) };
  if (isDone(e)) return { ...base, small: `Done by ${[...new Set(F.doersOf(e).map((d) => nameOf(d.by).replace('You', 'you')))].join(', ')}`, to: cardStep(x) };
  const s = subOf(x);
  return { ...base, small: [whose(e), s.text].filter(Boolean).join(' · '), warn: s.warn, to: cardStep(x) };
}

export function houseDayLink() {
  const { open, done } = tasks();
  return { label: 'Today’s household tasks', small: open.length ? `${open.length} left${done.length ? `, ${done.length} done` : ''}` : done.length ? 'All done' : 'None today', icon: 'checklist', to: { id: 'houseDay' } };
}
export const HOUSE_DAY = {
  houseDay() {
    if (!F.model()) return null;
    const { open, done } = tasks();
    return {
      tab: 'Today', title: open.length || !done.length ? 'Today’s household tasks' : 'Every household task is done',
      say: open.length || done.length ? null : 'There are none today.',
      picks: open.map(card), groups: done.length ? [{ title: 'Done', picks: done.map(card) }] : [],
    };
  },
};
