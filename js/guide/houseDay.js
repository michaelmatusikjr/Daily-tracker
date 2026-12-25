// Guide: today's household tasks, everyone's in one list, done ones last. A tap opens the task's card.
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
function card(x) {
  const e = x.e, aid = personOf(e), base = { label: x.title, who: aid }, toCard = { id: 'news', about: 'family', itemId: e.id, k: e.date, tab: x.title };
  if (isDone(e)) return { ...base, small: `Done by ${[...new Set(F.doersOf(e).map((d) => nameOf(d.by).replace('You', 'you')))].join(', ')}`, to: toCard };
  const s = subOf(x);
  return { ...base, small: [whose(e), s.text].filter(Boolean).join(' · '), warn: s.warn, to: aid && aid !== F.model().me ? { id: 'item', key: x.key, aid, tab: x.title } : toCard };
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
