// Persistent app state: the public API. The code lives in js/store/ by topic (CODEMAP.md).
export const APP_VERSION = '2.4.3';
export { ACCENT_IDS, DEFAULT_CUSTOM_ACCENT, JOURNAL_MAX, JOURNAL_STORE_MAX, MAX_WORKOUT_LINES, RETIRED_SETTINGS, SCHEMA_VERSION, SWIPE_ACTIONS, WORKOUT_TYPES, dataKey, defaultCategories, defaultSettings, defaultSleep, defaultState, defaultSwipe, normSleep, normSwipe, normWorkoutHabit, normWorkoutLines, takeWorkoutHabitNote, uid } from './store/schema.js';
export { NLOG_CAP, NLOG_ID_RE, NLOG_SLOTS, PROFILE_COLORS, RUN_RE, migrate, normAvatar, normBible, normBibleDay, normBibleHistory, normNlog, normNlogEntry, normSleepEntry, normalize, normalizeProfileName, validateImport } from './store/normalize.js';
export { CAPS, normSetTimes } from './store/workoutData.js';
export { clearPreMigration, freezeProfiles, freezeStorage, getLoadFailure, getState, handleStorageEvent, hashOf, hashStr, isStorageOk, load, migrateExercise, onSaveError, onSaveOk, readPreMigration, replaceState, resolveLoadFailure, save, storedDataProfileIds, subscribe, update } from './store/runtime.js';
export { addProfile, closeExternal, deleteProfile, getActiveProfile, getExternal, getIndexInfo, getProfiles, isFreshInstall, mutateProfileData, openExternal, profileHasContent, readProfileState, removePlaceholderProfile, replaceExternalData, setExternalBackend, switchProfile, unreadableProfiles, updateProfile } from './store/profiles.js';
export { addRemoteProfile, applyRemoteProfile, ensureStored, normalizers, reIdProfile, readProfileForSync, removeProfileLocal, reorderProfiles, updateProfileRemote } from './store/syncHelpers.js';
export { commitCombine, exportPayload, finalTarget, getActiveId, getRetired, profileMeta, rawProfileData, replaceAllProfiles, restoreCombine, retiredInto, setRetired } from './store/allProfiles.js';
export { legacyTargetProfile, mergeLegacyInto, pendingLegacy, resolveLegacy } from './store/legacy.js';
