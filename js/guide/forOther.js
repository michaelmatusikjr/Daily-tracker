// Guide: doing things for others.
// Tasks only. What you check off here counts as done by you.
import * as F from '../family.js';
import { household, theirOwnItems, subOf } from './data.js';
import { orderItems } from './rules.js';
import { doneForThem } from './act.js';
import { openTheirs } from './their.js';

const anyones = (x) => !x.their && x.e.mode === 'anyone' && x.e.who.length > 1;
/** Your own share of an Everyone item isn't theirs: only owners can check off someone else's. */
const mayDo = (x) => x.kind === 'task' && (x.e.mode === 'everyone' ? F.isOwner() : F.canTick(x.e) && (!x.e.mine || anyones(x)));
/** An Everyone item is there once per person, one that anyone can do once. An owner also gets people's own ones, which keep no record of who did them. */
function rows() {
  const seen = new Set();
  return orderItems(household().flatMap((p) => [...p.items.filter((x) => !x.their && mayDo(x)), ...(F.isOwner() ? theirOwnItems(p.aid).filter((x) => x.kind === 'task') : [])].map((x) => ({ ...x, aid: p.aid, name: p.name }))))
    .filter((x) => !anyones(x) || (!seen.has(x.key) && seen.add(x.key)));
}

export const forOtherLink = (people) => people.length > 0 && { label: 'I did something for someone else', small: 'Check it off for them', icon: 'check', to: { id: 'forWhat' } };

export const FOR_SCREENS = {
  forWhat() {
    if (!household().length) return null;
    const list = rows();
    return {
      tab: 'For someone', title: list.length ? 'What did you do for someone?' : 'Nothing to check off for anyone',
      say: !list.length ? null : list.some((x) => x.their) ? 'Items marked as someone’s own count as done by that person.' : 'One tap checks it off, as done by you.',
      picks: list.map((x) => {
        const s = subOf(x);
        return { label: x.title, who: anyones(x) ? null : x.aid, small: [x.their ? `${x.name}’s own` : anyones(x) ? 'Anyone’s' : x.name, s.text].filter(Boolean).join(' · '), warn: s.warn, run: x.their ? ({ go }) => openTheirs(x, go) : () => doneForThem(x, x.aid) };
      }),
    };
  },
};
