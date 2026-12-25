// Guide: who did a household task that is being marked complete.
import * as F from '../family.js';
import { askWho, completeAs, whoName } from '../whoDid.js';

export const WHO_SCREENS = {
  whoDid({ itemId, k, aid }) {
    const e = F.entryById(itemId, k), people = e ? askWho(e, aid) : [];
    return people.length ? {
      tab: 'Who did it', kicker: e.item.title, title: 'Who did it?',
      picks: people.map((by) => ({ label: whoName(by), who: by, run: async ({ quit }) => { if (await completeAs(e, by, aid)) quit(); } })),
    } : null;
  },
};
