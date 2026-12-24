// Guide: "I did something for someone else": a person, then what you may check off for them. It counts as done by you.
import * as F from '../family.js';
import { household, theirOwnItems, subOf } from './data.js';
import { doneForThem } from './act.js';
import { openTheirs } from './their.js';

/** Your own share of an Everyone item isn't theirs: only owners can check off someone else's. */
const mayDo = (x, aid) => (x.their ? true : x.e.mode === 'everyone' ? F.isOwner() && x.e.who.includes(aid) : !x.e.mine && F.canTick(x.e));
/** Household items first. An owner also gets the person's own ones, which keep no record of who did them. */
const itemsFor = (p) => [...p.items.filter((x) => !x.their), ...(F.isOwner() ? theirOwnItems(p.aid) : [])].filter((x) => mayDo(x, p.aid));

export const forOtherLink = (people) => people.length > 0 && { label: 'I did something for someone else', small: 'Check it off for them', icon: 'check', to: { id: 'forWho' } };

export const FOR_SCREENS = {
  forWho() {
    const people = household();
    return people.length ? {
      tab: 'For someone', title: 'Who did you do it for?',
      picks: people.map((p) => { const n = itemsFor(p).length; return { label: p.name, who: p.aid, small: n ? `${n} to check off` : 'Nothing to check off', to: { id: 'forWhat', aid: p.aid } }; }),
    } : null;
  },
  forWhat({ aid }) {
    const p = household().find((x) => x.aid === aid);
    if (!p) return null;
    const list = itemsFor(p), own = list.some((x) => x.their);
    return {
      tab: p.name, who: aid, title: list.length ? `What did you do for ${p.name}?` : `Nothing to check off for ${p.name}`,
      say: !list.length ? null : own ? `What says “${p.name}’s own” counts as done by ${p.name}.` : 'One tap checks it off, as done by you.',
      picks: list.map((x) => { const s = subOf(x); return { label: x.title, small: [x.their && `${p.name}’s own`, s.text].filter(Boolean).join(' · '), warn: s.warn, run: x.their ? ({ go }) => openTheirs(x, go) : () => doneForThem(x, aid) }; }),
    };
  },
};
