// Day count with household items.
import { getExternal } from './store.js';
import { dayProgress, addEntries } from './logic.js';
import { dayEntries } from './family.js';

export const dayCount = (st, k) => addEntries(dayProgress(st, k), dayEntries(k, getExternal()?.aid || null).mine);
