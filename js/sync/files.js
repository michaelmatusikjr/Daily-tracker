// Sync internals that households (js/household.js) use, and clearing the combine notes.
import { changed, deviceId, newer, patchState, readState } from './state.js';
import { api, authed, noteOffset, serverNow } from './api.js';
import { applyRecords, emptyBase } from './flatten.js';
import { Aborted, getKeys, withLock } from './cycle.js';
import { nextT } from './diff.js';
import { ownerWritable } from './acctRecords.js';
import { householdApiKnown, householdRemindApi, householdThanksApi } from './keys.js';
import { authKeyOf } from './passkeys.js';

// ---------- for households (js/household.js) ----------
export const hhInternals = {
  api, authed, noteOffset, householdApiKnown, householdRemindApi, householdThanksApi, getKeys, deviceId, readState, patchState, changed, withLock,
  editTime: (prevT) => nextT([null, prevT || 0]), serverNow: () => Math.round(serverNow()), newer,
  applyRecords, emptyBase, ownerWritable, aborted: (e) => e instanceof Aborted, authKeyOf,
};

export function clearCombineNotes() { if ((readState().combineNotes || []).length) patchState({ combineNotes: [] }); }
