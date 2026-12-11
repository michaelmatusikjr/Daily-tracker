// Edit times, diffing local edits against the shadows, pulling and decrypting remote records.
import { RETIRED_SETTINGS, SCHEMA_VERSION, clearPreMigration, defaultSettings, getProfiles, hashOf, migrateExercise, mutateProfileData, reIdProfile, readPreMigration, readProfileState, uid } from '../store.js';
import { copyProfileFiles, deleteFiles } from '../attachments.js';
import { setRegisterKeyStamper, validRegisterKey } from '../push.js';
import * as C from '../syncCrypto.js';
import { ACCT_COMBINE, ACCT_HH_TRUST, ACCT_REGISTER_KEY, HH_PREF_OF_KEY, changed, deviceId, newer, patchState, readState } from './state.js';
import { SyncError, authed, serverNow } from './api.js';
import { flatten, isObj, legacyBibleAlias, parseKey, renameLegacyBible, validateValue } from './flatten.js';
import { dropKept, epochKeysOf, loadShadow, noteAcctEpoch, ridCache, ridUnder } from './shadows.js';
import { checkAlive, set_progress, syncedProfiles } from './cycle.js';
import { ownerWritable } from './acctRecords.js';

/**
 * Edit time: (offset-corrected) now, or 1 more than the record's previous time, so a new edit always
 * wins over the previous one – even when that one has a time ahead of now (e.g. a device whose clock
 * was fast) – up to 23 hours ahead (the server refuses times more than a day ahead). Only when the
 * previous time is beyond that does the edit get now (it may then lose to that record).
 */
const FUTURE_CAP = 23 * 3600000;
export function nextT(e) {
  const now = Math.round(serverNow());
  const after = (e ? e[1] : 0) + 1;
  return after > now + FUTURE_CAP ? now : Math.max(now, after);
}
// Register key edits are stamped with this clock and device id (push.js keeps the key).
setRegisterKeyStamper((prevT) => ({ t: nextT([null, prevT || 0]), dev: deviceId() }));

/**
 * Hashes of the records the schema 11 → 12 migration rewrites, as they were before it (set/workoutHabit, bible/…, auto/…), or null.
 * When the shadow still holds exactly that hash, a different value now comes from the migration, not from an edit.
 */
function preMigHashes(pid) {
  const b = readPreMigration(pid);
  if (!b) return null;
  const m = new Map();
  if (isObj(b.workoutHabit)) m.set(`${pid}/set/workoutHabit`, hashOf(b.workoutHabit));
  if (isObj(b.workoutRecords)) m.set(`${pid}/set/workoutRecords`, hashOf(b.workoutRecords)); // schema 15 drops marathons
  // Schema 16 adds `implement` (bodyweight type → strength): each exercise's hash before, and the hash the migration alone makes of it (`exMigrated`).
  // A change counts as the migration only when the record is exactly that; a real edit made right after the upgrade is not hidden by it.
  m.exMigrated = new Map();
  if (Array.isArray(b.exercises)) for (const e of b.exercises) if (isObj(e) && typeof e.id === 'string') { m.set(`${pid}/ex/${e.id}`, hashOf(e)); const x = migrateExercise(e); if (x) m.exMigrated.set(`${pid}/ex/${e.id}`, hashOf(x)); }
  if (isObj(b.bible)) for (const [hid, days] of Object.entries(b.bible)) if (isObj(days)) for (const [n, v] of Object.entries(days)) m.set(`${pid}/btick/${hid}/r0/${n}`, hashOf(v)); // see legacyBibleAlias
  // Schema 16 drops task `priority`: a task counts as unedited only when its current value is the old one minus `priority`.
  if (isObj(b.taskHashes)) {
    m.stripped = new Map();
    for (const [id, hh] of Object.entries(b.taskHashes)) {
      if (!Array.isArray(hh)) continue;
      m.set(`${pid}/task/${id}`, hh[0]); m.stripped.set(`${pid}/task/${id}`, hh[1]);
    }
  }
  if (isObj(b.autoHabit)) for (const [hid, days] of Object.entries(b.autoHabit)) if (isObj(days)) for (const d of Object.keys(days)) m.set(`${pid}/auto/${hid}/${d}`, hashOf(true));
  return m;
}
/**
 * A habit record that differs from its shadow only by what the schema 12 → 13 migration adds (#101): `bible.run` 'r0' (and no other run
 * fields, no ended runs) or a Past plans entry for 1.24–1.25 leftover ticks (run 'r0', plan unknown). Such a change is not an edit: it
 * keeps the shadow's time, so a newer run change from another device wins over a device that upgrades late.
 */
function isRunMigrationOnly(k, v, shadowHash) {
  if (!/\/habit\//.test(k) || !isObj(v)) return false;
  const hist = v.bibleHistory || [];
  if (v.bible && (v.bible.run !== 'r0' || v.bible.from || v.bible.firstStart)) return false;
  if (!hist.every((r) => r.run === 'r0' && r.plan === null)) return false;
  if (!v.bible && !hist.length) return false;
  const pre = { ...v };
  delete pre.bibleHistory;
  if (v.bible) { const { run, ...b } = v.bible; pre.bible = b; } // eslint-disable-line no-unused-vars
  return hashOf(pre) === shadowHash;
}
/** Record local edits of one profile in its shadow (new/changed → pending, gone → pending tombstone). */
export function diffProfile(pid, meta, data, sh, dev) {
  let changedHere = renameLegacyBible(sh); // the shadow is saved with the new keys
  const pre = flatten(pid, meta, data);
  const old = preMigHashes(pid);
  // A recovered profile (index rebuilt with placeholder name/avatar) never produces a meta record
  // while the account's copy is known (its shadow): the account's name/avatar must not be overwritten.
  const mk = `${pid}/meta`, skipMeta = !!meta.recovered && !!sh[mk];
  for (const [k, v] of pre) {
    if (skipMeta && k === mk) continue;
    const h = hashOf(v), e = sh[k];
    if (!e || e[0] !== h) {
      // Changed only by the migration: keep the old time (still pending), so a newer remote edit wins instead of being overwritten.
      // A setting this device never synced whose value is just the default (a key a migration added, e.g. set/exerciseOrder) is not an edit either: time 0, so any remote value wins.
      const dflt = old && !e && k.startsWith(`${pid}/set/`) && hashOf(defaultSettings()[k.slice(pid.length + 5)]) === h;
      sh[k] = (old && e && old.get(k) === e[0] && (!old.stripped?.has(k) || old.stripped.get(k) === h) && (!old.exMigrated?.has(k) || old.exMigrated.get(k) === h)) || (e && isRunMigrationOnly(k, v, e[0])) ? [h, e[1], e[2], 1] : dflt ? [h, 0, '', 1] : [h, nextT(e), dev, 1];
      changedHere = true;
    }
  }
  for (const k of Object.keys(sh)) if (!(skipMeta && k === mk) && !pre.has(k) && sh[k][0] !== null) { sh[k] = [null, old && old.get(k) === sh[k][0] ? sh[k][1] : nextT(sh[k]), old && old.get(k) === sh[k][0] ? sh[k][2] : dev, 1]; changedHere = true; }
  if (old) clearPreMigration(pid); // its job is done once the shadow has seen the migrated values
  return changedHere;
}
/** Diff every readable synced profile (never an unreadable or to-be-downloaded one). Returns the pids changed. */
export function diffAll(s, shadows, dev) {
  const out = new Set();
  const fresh = s.fresh || {}, merge = s.merge || {};
  for (const prof of syncedProfiles(s)) {
    if (!prof.data || fresh[prof.pid] || merge[prof.pid]) continue;
    const sh = shadows.get(prof.pid) || {};
    shadows.set(prof.pid, sh);
    if (diffProfile(prof.pid, prof.meta, prof.data, sh, dev)) out.add(prof.pid);
  }
  return out;
}

/**
 * Before applying a full pull: a device-only profile with the id of an account profile (copies kept
 * from this same account were resumed before, see resumeKept) stays on this device under a new id. Its photos are copied (not moved),
 * so the account's copy keeps them too.
 */
export async function moveClashingProfiles(my, token, incoming) {
  const s = readState();
  const synced = new Set(s.synced || []), deletes = s.deletes || {};
  for (const r of incoming.values()) {
    if (r.p.kind !== 'meta' || r.v === null) continue;
    const pid = r.p.pid;
    if (synced.has(pid) || deletes[pid] || !getProfiles().some((p) => p.id === pid)) continue;
    await reIdWithPhotos(pid);
    checkAlive(my, token);
  }
}
/** Give a device profile a new id; its photos are copied to the new id. Returns the new id or null. */
export async function reIdWithPhotos(pid) {
  const nid = 'p' + uid();
  const data = readProfileState(pid);
  let map = new Map();
  try { map = await copyProfileFiles(data, nid); } catch { map = new Map(); }
  if (!reIdProfile(pid, nid)) { deleteFiles([...map.values()]).catch(() => {}); return null; }
  if (map.size && !mutateProfileData(nid, (st) => { for (const t of st.tasks) for (const a of t.attachments || []) if (map.has(a.id)) a.id = map.get(a.id); })) {
    deleteFiles([...map.values()]).catch(() => {}); // the copy keeps pointing at the original files
  }
  patchState((x) => { const k = { ...(x.kept || {}) }; delete k[pid]; return { kept: k }; });
  await dropKept(pid);
  return nid;
}

export async function loadShadows(s) {
  const m = new Map();
  for (const pid of s.synced || []) m.set(pid, await loadShadow(pid));
  return m;
}

export async function pullAll(my, token, since) {
  const all = [];
  let seq = since;
  let spaceEpoch = 0; // the account keyring's current epoch (an older server: always 0)
  let rotateDue = false, oldRows = 0;
  for (let page = 0; page < 10000; page++) {
    const r = await authed('GET', `/api/sync/pull?since=${seq}&limit=1000&epochs=1`);
    if (Number.isSafeInteger(r.epoch) && r.epoch >= 0) spaceEpoch = r.epoch;
    rotateDue = r.rotateDue === true; oldRows = Number.isSafeInteger(r.oldRows) ? r.oldRows : 0;
    // A rename on another device (#142) arrives with the pull.
    if (typeof r.username === 'string' && r.username && r.username !== readState().username && readState().token === token) { patchState({ username: r.username }); changed(); }
    // The display name (#150) set on another device arrives the same way (null = none; an older server sends nothing).
    if (r.displayName !== undefined && !readState().pendingDisplayName && (r.displayName || null) !== (readState().displayName || null) && readState().token === token) { patchState({ displayName: typeof r.displayName === 'string' && r.displayName ? r.displayName : null }); changed(); }
    checkAlive(my, token);
    const recs = Array.isArray(r.records) ? r.records : [];
    all.push(...recs);
    if (recs.length) { set_progress({ phase: 'down', n: all.length }); changed(); }
    if (!Number.isSafeInteger(r.seq) || r.seq < seq) throw new SyncError(500, 'Bad answer from the server');
    seq = r.seq;
    if (!r.more) break;
  }
  noteAcctEpoch(spaceEpoch);
  return { records: all, seq, epoch: spaceEpoch, rotateDue, oldRows };
}

/** Decrypt what's needed. Returns Map k → { p, v, t, dev } (latest per key), or throws { paused }. */
export async function decryptAll(my, token, keys, records, full) {
  const s = readState();
  const fresh = s.fresh || {};
  const shadowCache = new Map();
  const shadowFor = async (pid) => { if (!shadowCache.has(pid)) shadowCache.set(pid, await loadShadow(pid).catch(() => ({}))); return shadowCache.get(pid); };
  const out = new Map();
  let maxSv = 0, skipped = 0, noKeys = 0;
  for (const r of records) {
    if (!r || typeof r.rid !== 'string' || typeof r.blob !== 'string') continue;
    // Written by someone else (an owner, stage 2): `writer` is that account (null / absent: this account's own devices).
    const writer = typeof r.writer === 'string' && r.writer ? r.writer : null;
    if (r.private === true) {
      // An account-private record (acct/*, QA H2): under keys only this account's dataKey makes. Without them yet: passed
      // over (not "skipped": they are derived at the next unlock, which then pulls everything again).
      if (writer || !keys.pEnc || !keys.pMac) continue;
      const rec = await C.decryptRecord(keys.pEnc, r.rid, r.blob);
      if (!rec || typeof rec.k !== 'string' || !rec.k.startsWith('acct/') || rec.t !== r.t || rec.dev !== r.dev || (await C.ridOf(keys.pMac, rec.k)) !== r.rid) {
        console.warn('Sync: skipped a record that could not be read');
        skipped++;
        continue;
      }
      if (rec.k === ACCT_HH_TRUST) {
        // The household public keys this account's devices verified (js/household.js): private, so only this account writes it.
        const v = rec.v === undefined ? null : rec.v;
        if (v !== null && !isObj(v)) { skipped++; continue; }
        if (!out.hhTrust || newer(rec.t, rec.dev, out.hhTrust.t, out.hhTrust.dev)) out.hhTrust = { v, t: rec.t, dev: rec.dev };
        continue;
      }
      if (HH_PREF_OF_KEY[rec.k]) {
        // Household tab choices (stage 4a) and the watch list (stage 4b): an array or null, latest edit wins.
        const v = rec.v === undefined ? null : rec.v;
        if (v !== null && !Array.isArray(v)) { skipped++; continue; }
        const name = HH_PREF_OF_KEY[rec.k];
        out.hhPrefs = out.hhPrefs || {};
        if (!out.hhPrefs[name] || newer(rec.t, rec.dev, out.hhPrefs[name].t, out.hhPrefs[name].dev)) out.hhPrefs[name] = { v, t: rec.t, dev: rec.dev };
        continue;
      }
      if (rec.k === ACCT_COMBINE) {
        // A combine in progress on another device (#151): the Combine sheet waits for it.
        const v = rec.v === undefined ? null : rec.v;
        if (v !== null && !isObj(v)) { skipped++; continue; }
        if (!out.combine || newer(rec.t, rec.dev, out.combine.t, out.combine.dev)) out.combine = { v, t: rec.t, dev: rec.dev };
        continue;
      }
      if (rec.k !== ACCT_REGISTER_KEY) continue; // a later version's account record: not for this app
      const v = rec.v === undefined ? null : rec.v;
      if (v !== null && !validRegisterKey(v)) { console.warn('Sync: skipped a record that failed validation', 'acct'); skipped++; continue; }
      if (v !== null && (!out.acctPriv || newer(rec.t, rec.dev, out.acctPriv.t, out.acctPriv.dev))) out.acctPriv = { v, t: rec.t, dev: rec.dev };
      continue;
    }
    // Each row under its epoch's keys (rows without an epoch: an older server, epoch 0). No keys for it: unreadable here.
    const re = Number.isSafeInteger(r.epoch) && r.epoch > 0 ? r.epoch : 0;
    const ek = await epochKeysOf(keys, re);
    if (!ek) { console.warn('Sync: skipped a record of keys this device doesn’t have yet'); skipped++; noKeys++; continue; }
    // Known key and not newer than what we have: skip without decrypting (our own echoes, mostly).
    const known = re === 0 && ridCache.keysRef === keys ? ridCache.byRid.get(r.rid) : null;
    if (known && !full) {
      const pk = parseKey(known);
      const e = pk && !fresh[pk.pid] ? (await shadowFor(pk.pid))[known] : null;
      if (e && !newer(r.t, r.dev, e[1], e[2])) continue;
    }
    const rec = await C.decryptRecord(ek.encKey, r.rid, r.blob);
    if (!rec || typeof rec.k !== 'string' || rec.t !== r.t || rec.dev !== r.dev || (await ridUnder(keys, ek, rec.k)) !== r.rid) {
      console.warn('Sync: skipped a record that could not be read');
      skipped++;
      continue;
    }
    // Owner-write rules on the receiving side (QA M2): another account's writes count only for the kinds owners may edit
    // (task/, habit/, log/, and fam/ from stage 3). Anything else (meta and its tombstone, acct/*, settings, journal…) is
    // passed over: never applied, never deleted on the server, never "skipped" (it isn't this account's data).
    if (writer && !ownerWritable(rec.k)) {
      console.warn('Sync: ignored a record another account may not write');
      // Remembered so this device can re-assert its own value (reassertPassed, Stage 1 as built #22). acct/* never (no shadow).
      const pp = parseKey(rec.k);
      const cur = pp && out.passed?.get(rec.k);
      if (pp && (!cur || newer(rec.t, rec.dev, cur.t, cur.dev))) (out.passed ||= new Map()).set(rec.k, { t: rec.t, dev: rec.dev });
      continue;
    }
    if (Number.isInteger(rec.sv) && rec.sv > SCHEMA_VERSION) { maxSv = Math.max(maxSv, rec.sv); continue; }
    // Family records (households stage 3: Only items and their ticks) are read by js/household.js from its own pull of this
    // space; here they are neither profile data nor "skipped" (the sv check above still pauses an older app on them).
    if (rec.k.startsWith('fam/')) continue;
    if (rec.k === ACCT_REGISTER_KEY) {
      // The register key as written by apps before 1.37 (under the account keyring, which owners hold: QA H2). Still
      // read (latest edit wins), then moved to the private record and tombstoned here (pushPending). A tombstone is ignored.
      const v = rec.v === undefined ? null : rec.v;
      if (v !== null && !validRegisterKey(v)) { console.warn('Sync: skipped a record that failed validation', 'acct'); skipped++; continue; }
      if (!out.legacy || newer(rec.t, rec.dev, out.legacy.t, out.legacy.dev)) out.legacy = { v, t: rec.t, dev: rec.dev, epoch: re };
      if (v !== null && (!out.acct || newer(rec.t, rec.dev, out.acct.t, out.acct.dev))) out.acct = { v, t: rec.t, dev: rec.dev };
      continue;
    }
    if (rec.k.startsWith('acct/')) continue; // a later version's account record: not for this app
    let p = parseKey(rec.k);
    if (!p) { console.warn('Sync: skipped a record with an unknown key'); skipped++; continue; }
    if (p.kind === 'set' && RETIRED_SETTINGS.has(p.id)) continue; // a removed setting (an older device may still write it): ignored, not "skipped"
    const val = validateValue(p, rec.v === undefined ? null : rec.v, rec.sv);
    if (!val.ok) { console.warn('Sync: skipped a record that failed validation', p.kind); skipped++; continue; }
    let k = rec.k;
    if (p.kind === 'bible') {
      // A plan-tick record from a schema 11–12 app = run 'r0' (#101); this app never writes one (any newer one is ignored).
      if (Number.isInteger(rec.sv) && rec.sv >= 13) continue;
      ({ k, p } = legacyBibleAlias(p));
    }
    const prev = out.get(k);
    if (!prev || newer(rec.t, rec.dev, prev.t, prev.dev)) out.set(k, { p, v: val.v, t: rec.t, dev: rec.dev, sv: rec.sv });
    if (out.size % 500 === 0) checkAlive(my, token);
  }
  if (maxSv) {
    // Written by a newer app version: stop syncing until this app is updated (nothing applied).
    patchState({ paused: { sv: maxSv } });
    const err = new Error('paused'); err.paused = true; throw err;
  }
  out.skipped = skipped;
  out.noKeys = noKeys;
  return out;
}
