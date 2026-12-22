// Households: the public API. The code lives in js/household/ by topic (CODEMAP.md); the API for the UI is docs/sync/household-api.md.
export { HouseholdError, editableKinds, hasLocalData, onChange, wipeLocal } from './household/core.js';
import './household/errors.js';
import './household/records.js';
export { alsoOf, famAvailable, famKey, famModel, famNorm, famPulled, famWrite, normAlso, normRot, onFamilyChange, ownAvatar } from './household/family.js';
export { closeProfile, editProfileData, getOpenProfile, openProfile, sessionGone, setTabPref, tabPrefs, tabProfiles } from './household/external.js';
import './household/spaceSync.js';
export { ackGone, ackNotice, afterOwn, askAhead } from './household/cycle.js';
export { INVITE_RE, acceptInvite, confirmJoin, createHousehold, declineInvite, deleteHousehold, inviteFromLocation, inviteFromText, leave, makeInvite, parseInviteLink, peekInvite, ready, rejectJoin, removeMember, revokeInvite, setHouseholdAvatar, setHouseholdWeekStart, setRole, signupHeader } from './household/flows.js';
export { householdAvatar, householdName, householdWeekStart, loadWeekStart, refresh, shownName, signOutCheck, status, withHandle } from './household/status.js';
