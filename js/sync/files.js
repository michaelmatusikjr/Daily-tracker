// Sync internals that households (js/household.js) use, and clearing the combine notes.
import { changed, deviceId, newer, patchState, readState } from './state.js';
import { api, authed, serverNow } from './api.js';
import { applyRecords, emptyBase } from './flatten.js';
import { epochKeysOf } from './shadows.js';
import { Aborted, getKeys, withLock } from './cycle.js';
import { nextT } from './diff.js';
import { ownerWritable } from './acctRecords.js';
import { householdRemindApi, householdThanksApi, householdWatchApi } from './keys.js';
import { keyOnHand } from './approveWrap.js';
import { authKeyOf } from './passkeys.js';
import { verifiedDataKey } from './google.js';

// ---------- for households (js/household.js) ----------
export const hhInternals = {
  api, authed, householdWatchApi, householdRemindApi, householdThanksApi, getKeys, keyOnHand, verifiedDataKey, deviceId, readState, patchState, changed, withLock,
  editTime: (prevT) => nextT([null, prevT || 0]), serverNow: () => Math.round(serverNow()), epochKeysOf, newer,
  applyRecords, emptyBase, ownerWritable, aborted: (e) => e instanceof Aborted, authKeyOf,
};

export function clearCombineNotes() { if ((readState().combineNotes || []).length) patchState({ combineNotes: [] }); }
