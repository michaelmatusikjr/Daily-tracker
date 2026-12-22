// The day's count.
import { getExternal } from './store.js';
import { dayProgress, addEntries } from './logic.js';
import { dayEntries } from './family.js';

/** Your own items and the household ones that are yours that day. */
export const dayCount = (st, k) => addEntries(dayProgress(st, k), dayEntries(k, getExternal()?.aid || null).mine);
