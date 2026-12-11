# Households: the client API (js/household.js)

Part of the sync contract; index: [SYNC.md](../../SYNC.md). For the UI: Settings › Household, the profile menu, the Household tab.

```
API for the UI (all async unless noted). Errors are HouseholdError { code, message (plain words to show) }, or a
SyncError from js/sync.js (status 0: offline). `unlockWith` = { password } (or { recovery }) when the data key isn't on
this device right now (error code NEED_UNLOCK: ask for the password, then call again with it).

  status() (sync, from cache) → {
    available,             // the server has households (else hide Household)
    household: null | { id, name, role: 'owner'|'member', createdAt },
    joining: null | { inviter: username, role, at },   // accepted, waiting for an owner to confirm
    people: [{ accountId, username, role, me, verified, joinedAt,
               profiles: [{ pid, name, avatar }] }],  // profiles: owners only (other accounts' synced profiles)
    canSeeMine: [username],   // the owners (verified roster): "These people can see your synced profiles"
    waiting: [{ id, username, name, role, canConfirm, verified }],  // owners: accepted invites to confirm / reject
    invites: [{ id, name, role, expiresAt }],         // owners: open invites
    unverified: [username],   // members the device couldn't verify ("Couldn't verify <name>")
    notices: [{ id, text }],  // one-time notes (e.g. a rejected acceptance whose MAC didn't verify); ackNotice(id)
    gone: null | { at },       // "You're no longer in the household" (show once; ackGone())
    needsUnlock,               // a rotation or key grant waits for the data key (unlock once)
    error: null | string,      // the last household sync problem (plain words)
  }
  onChange(fn) → unsubscribe        refresh() → status() after a sync (also syncs)
  ready() → { ok, reason }          (sync.householdReady: NOT_SIGNED_IN, LOCKED_OR_PAUSED, SERVER_TOO_OLD,
                                     NO_PRIVATE_KEYS, NOT_PULLED, LEGACY_REGISTER_KEY; plus NO_KEY_PAIR)
  createHousehold({ name, unlockWith }) → status()
       codes: NOT_READY (+ reason), IN_HOUSEHOLD, NO_KEY_PAIR, SECURITY_UPDATE_FIRST, NEED_UNLOCK, LIMIT
  makeInvite({ name, role: 'member'|'owner', unlockWith }) → { id, link, expiresAt }
       codes: NOT_OWNER, TOO_MANY_INVITES, HOUSEHOLD_FULL, NEED_UNLOCK
  revokeInvite(id)
  parseInviteLink(hashOrUrl) (sync) → { id, secret, fpr, role } | null      inviteFromLocation() (sync, clears #hh=)
  peekInvite(fragment) → { id, role, name, inviter: { accountId, username }, expiresAt }   (works signed out)
       codes: INVITE_INVALID ("isn't valid any more"), INVITE_UNVERIFIED ("can't be verified")
  acceptInvite(fragment, { unlockWith }) → { state: 'accepted', inviter }   (then "Waiting for <inviter> to confirm")
       codes: NOT_READY, IN_HOUSEHOLD, NO_KEY_PAIR, INVITE_INVALID, INVITE_UNVERIFIED, NEED_UNLOCK
  declineInvite(fragment)
  New accounts: sync.createAccount({ username, password, householdInvite: fragment }) makes the account with the
  invite (codes in its message: INVITE_SIGNUP_NOT_ALLOWED), then call acceptInvite(fragment) (it waits for the first
  sync and the key pair).
  confirmJoin(inviteId, { unlockWith }) → status()     codes: NOT_VERIFIABLE, NOT_INVITER, INVITE_STATE, NEED_UNLOCK
  rejectJoin(inviteId)
  setRole(accountId, 'owner'|'member', { unlockWith })  codes: LAST_OWNER, UNVERIFIED, NEED_UNLOCK
  removeMember(accountId, { unlockWith })               codes: LAST_OWNER, UNVERIFIED, NEED_UNLOCK
  leave({ unlockWith })                                 codes: LAST_OWNER, NEED_UNLOCK
  deleteHousehold({ password })                         codes: WRONG_PASSWORD (403)
  openProfile(accountId, pid) → bool  (store.openExternal; actions.js edits go to that person's account)
  closeProfile() (sync)               getOpenProfile() (sync) → { aid, pid, meta, person } | null
  editableKinds = ['task', 'habit', 'log']   (everything else of another person's profile is read-only)
  signOutCheck() → { pending: [{ accountId, username, n }], text | null }   ("N changes to Sam's profiles haven't
       synced and will be lost"; call before sync.signOut)
  ackGone(), ackNotice(id)
  Family items (stage 3; the UI uses js/family.js): famModel() (sync) → { hid, me, role, owners, people: Map aid → { aid, username,
       name, avatar, role, me }, items: Map id → { id, kind, mode, who, fields, loc, author, also ('all' | [aid] | null: who else may check it off, 2.1), followers (account ids | null) }, done: Map id → Map date →
       { any, per: { aid }, only } } | null;  famWrite([{ space: 'items' | 'done' | 'own' | <accountId>, k, v }]) (v null
       deletes; queued, pushed by the next sync; NOT_ALLOWED for what the writer rules forbid);  famNorm(k, v, sv);
       famKey.*;  onFamilyChange(fn) → unsubscribe;  famAvailable().
```
