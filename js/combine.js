// One profile per account (BACKLOG #151; SYNC.md › One profile per account): combining several profiles into one.
// No DOM here (the UI is js/combineUi.js). Parts:
//  - pure: mergedId, planCombine (the merge), redirectKey / redirectValue / redirectRecord (re-keying a merged-away
//    profile's record into the target, used by js/sync.js and js/household.js). Same inputs → same output, so a crashed
//    combine is recomputed from its snapshot and every device redirects a row to exactly the same value;
//  - the local state machine (startCombine → snapped → written → done, resumeCombine, undoCombine) with its snapshot
//    in IndexedDB `dailyTracker-combine`.
import {
  normalize, migrate, hashOf, PROFILE_COLORS, getProfiles, getActiveProfile, readProfileState, rawProfileData,
  profileMeta, getActiveId, commitCombine, restoreCombine, getExternal, defaultState, freezeProfiles, ensureStored,
} from './store.js';

const DEVICE_ONLY_SETTINGS = ['notifications', 'onboarded']; // as js/sync.js (never synced)

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));

// ---------- ids ----------
function fnv(str, seed = 0x811c9dc5) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
/** The id a merged-away profile's item gets in the target: a pure function of (source pid, kind, id); 15 characters. */
export function mergedId(P, kind, id) {
  const a = fnv(`${P}\0${kind}\0${id}`).toString(36).padStart(7, '0');
  const b = fnv(`${id}\0${kind}\0${P}`, 0x9747b28c).toString(36).padStart(7, '0');
  return 'm' + a + b;
}
/** The id of the category named after a profile. */
export const profileCatId = (pid) => 'pc' + mergedId(pid, 'pcat', '').slice(1);
const nameKey = (n) => String(n || '').trim().toLowerCase();
export const blockHeader = (label) => `— ${label} —`;

// ---------- transforms of one source's items (shared by the planner and the redirect) ----------
// m = the marker fields: { into, label, cat, cats, exNames, orderOff, todayOff }
const mapCat = (P, m, c) => (c === null || c === undefined || c === '' ? m.cat : isObj(m.cats) && m.cats[c] ? m.cats[c] : mergedId(P, 'cat', c));
function taskOf(P, m, t) {
  const out = { ...clone(t), id: mergedId(P, 'task', t.id), category: mapCat(P, m, t.category), order: (Number.isFinite(t.order) ? t.order : 0) + (m.orderOff || 0) };
  if (Number.isFinite(t.todayOrder)) out.todayOrder = t.todayOrder + (m.todayOff || 0);
  if (isObj(t.earlyOf)) out.earlyOf = { ...t.earlyOf, id: mergedId(P, 'task', t.earlyOf.id) };
  if (isObj(t.lateOf)) out.lateOf = { ...t.lateOf, id: mergedId(P, 'task', t.lateOf.id) };
  return out;
}
function habitOf(P, m, x) {
  const out = { ...clone(x), id: mergedId(P, 'habit', x.id), category: mapCat(P, m, x.category), order: (Number.isFinite(x.order) ? x.order : 0) + (m.orderOff || 0) };
  if (Number.isFinite(x.todayOrder)) out.todayOrder = x.todayOrder + (m.todayOff || 0);
  return out;
}
function exOf(P, m, e) {
  const name = isObj(m.exNames) && typeof m.exNames[e.id] === 'string' ? m.exNames[e.id] : e.name;
  return { ...clone(e), id: mergedId(P, 'ex', e.id), name };
}
const woOf = (P, m, w) => ({ ...clone(w), id: mergedId(P, 'wo', w.id), exerciseId: mergedId(P, 'ex', w.exerciseId) });

function sleepLine(e) {
  if (!e) return '';
  if (e.skipped) return 'Sleep: skipped';
  const parts = [];
  if (e.rating) parts.push(`${e.rating}★`);
  if (e.asleep || e.woke) parts.push(`${e.asleep || '?'}–${e.woke || '?'}`);
  if (Number.isInteger(e.wakeups)) parts.push(`${e.wakeups} wake-up${e.wakeups === 1 ? '' : 's'}`);
  return 'Sleep: ' + (parts.join(', ') || 'logged');
}
/** Split a note into T's own part and its labelled blocks: { head, blocks: [{ label, body }] }. */
function splitNote(note) {
  const re = /\n\n— (.{1,60}) —\n/g;
  const out = { head: '', blocks: [] };
  let m, last = 0, cur = null;
  const s = String(note || '');
  while ((m = re.exec(s))) {
    const chunk = s.slice(last, m.index);
    if (cur) cur.body = chunk; else out.head = chunk;
    cur = { label: m[1], body: '' };
    out.blocks.push(cur);
    last = re.lastIndex;
  }
  if (cur) cur.body = s.slice(last); else out.head = s;
  return out;
}
const joinNote = ({ head, blocks }) => head + blocks.map((b) => `\n\n${blockHeader(b.label)}\n${b.body}`).join('');
/** Set (or with body null remove) the block of `label` in a note; the sleep line (`Sleep: …` at its end) kept apart. */
function setBlock(note, label, { body, sleep } = {}) {
  const n = splitNote(note);
  let b = n.blocks.find((x) => x.label === label);
  const split = (txt) => { const lines = String(txt || '').split('\n'); const i = lines.length - 1; return /^Sleep: /.test(lines[i]) ? { text: lines.slice(0, i).join('\n'), sleep: lines[i] } : { text: String(txt || ''), sleep: '' }; };
  const curParts = b ? split(b.body) : { text: '', sleep: '' };
  const text = body === undefined ? curParts.text : body ?? '';
  const sl = sleep === undefined ? curParts.sleep : sleep ?? '';
  const nb = [text, sl].filter(Boolean).join('\n');
  if (!nb) { if (b) n.blocks = n.blocks.filter((x) => x !== b); }
  else if (b) b.body = nb;
  else { b = { label, body: nb }; n.blocks.push(b); }
  return joinNote(n);
}

/** A block's text without its sleep line. */
function blockText(body) { const lines = String(body || '').split('\n'); return /^Sleep: /.test(lines[lines.length - 1]) ? lines.slice(0, -1).join('\n') : String(body || ''); }
/** Every block label used in a set of journal entries. */
function labelsIn(journal) { const out = new Set(); for (const e of Object.values(journal || {})) for (const b of splitNote(e?.note).blocks) out.add(b.label); return out; }
/** `base`, else `base 2`, `base 3` … : the first not in `taken` (≤ 60 characters). */
function uniqueLabel(base, taken) {
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) { const suf = ` ${i}`; const l = base.slice(0, 60 - suf.length).trimEnd() + suf; if (!taken.has(l)) return l; }
}
const sameFamily = (label, base) => label === base || (label.startsWith(base + ' ') && /^\d+$/.test(label.slice(base.length + 1)));

// ---------- the planner ----------
/**
 * planCombine({ target, sources, settingsFrom, shadowKeysT, id, at, notifications })
 *  target / sources: { pid, meta: { name, avatar }, data (normalized), synced }, sources in the order shown.
 *  settingsFrom: the pid whose settings are kept. shadowKeysT: Set of the LIVE keys in T's sync shadow (tombstones left out:
 *  an item T deleted after an Undo comes back with a re-combine; empty when not synced).
 *  notifications: whether any participant had notifications on here.
 * → { data, meta (name/avatar when T ≠ S, else null), markers: { P: marker }, summary }
 * Pure: no uid(), no Date.now() (id and at come in).
 */
/** `targetCategory: false` leaves the target's own items exactly as they are (no category written: other devices' offline edits survive); `sourceCategory: false` gives the source items no category either. */
export function planCombine({ target, sources, settingsFrom, shadowKeysT = new Set(), id = '', at = 0, notifications = null, targetCategory = true, sourceCategory = true }) {
  const T = target.pid;
  const all = [target, ...sources];
  const out = clone(target.data);
  const has = (kind, x) => shadowKeysT.has(`${T}/${kind}/${x}`);
  const taskIds = new Set(out.tasks.map((t) => t.id)), habitIds = new Set(out.habits.map((x) => x.id));
  const exIds = new Set(out.exercises.map((e) => e.id)), woIds = new Set(out.workouts.map((w) => w.id));
  const exNames = new Set(out.exercises.map((e) => nameKey(e.name)));
  let orderMax = Math.max(-1, ...out.tasks.map((t) => t.order || 0), ...out.habits.map((x) => x.order || 0));
  let todayMax = Math.max(-1, ...[...out.tasks, ...out.habits].filter((x) => Number.isFinite(x.todayOrder)).map((x) => x.todayOrder));
  const summary = { profiles: [], journalShared: 0, sleepShared: 0, renamed: [], linksDropped: [], settingsDropped: [], target: T, settingsFrom };
  const markers = {};
  const usedLabels = labelsIn(out.journal); // block labels are unique within T's journal and this plan (#151 H3)
  const catByName = () => new Map(out.categories.map((c) => [nameKey(c.name), c.id]));
  const colorOf = (p, i) => (p.meta?.avatar?.type === 'emoji' && /^#[0-9a-f]{6}$/i.test(p.meta.avatar.color) ? p.meta.avatar.color : PROFILE_COLORS[i % PROFILE_COLORS.length]);
  const profileCat = (p, i) => {
    const name = String(p.meta?.name || 'Profile').trim().slice(0, 40) || 'Profile';
    const found = catByName().get(nameKey(name));
    if (found) return found;
    const cid = profileCatId(p.pid);
    if (!out.categories.some((c) => c.id === cid)) out.categories.push({ id: cid, name, color: colorOf(p, i) });
    return cid;
  };
  const count = (d) => ({ tasks: d.tasks.length, habits: d.habits.length, workouts: d.workouts.length, journal: Object.keys(d.journal || {}).length });

  // T's own items without a category get T's profile category (C3).
  const tCat = targetCategory ? profileCat(target, 0) : null;
  if (tCat) {
    for (const t of out.tasks) if (!t.category || !out.categories.some((c) => c.id === t.category)) t.category = tCat;
    for (const x of out.habits) if (!x.category || !out.categories.some((c) => c.id === x.category)) x.category = tCat;
  }
  summary.profiles.push({ pid: T, name: target.meta?.name, ...count(target.data), category: tCat ? out.categories.find((c) => c.id === tCat)?.name : null });

  // Sleep: which source's entry is moved for a date T has none for: S's if S is a source, else the first one's.
  const sOrder = [...sources].sort((a, b) => (a.pid === settingsFrom ? -1 : b.pid === settingsFrom ? 1 : 0));
  const sleepFrom = {};
  for (const src of sOrder) for (const d of Object.keys(src.data.sleep || {})) {
    if (out.sleep[d] || has('sleep', d) || sleepFrom[d]) continue;
    sleepFrom[d] = src.pid;
  }

  sources.forEach((src, si) => {
    const P = src.pid, d = src.data;
    const same = P === T; // an import of T's own backup: ids are T's already
    const base = String(src.meta?.name || 'Profile').trim().slice(0, 60) || 'Profile';
    const label = uniqueLabel(base, usedLabels);
    usedLabels.add(label);
    const m = { into: T, id, at, label, cat: null, cats: {}, exNames: {}, orderOff: orderMax + 1, todayOff: todayMax + 1 };
    // Categories: by name, else added under a mapped id. Dangling category ids (no such category) → the profile category.
    for (const c of d.categories || []) {
      const found = catByName().get(nameKey(c.name));
      if (found) { m.cats[c.id] = found; continue; }
      const nid = same ? c.id : mergedId(P, 'cat', c.id);
      if (!out.categories.some((x) => x.id === nid)) out.categories.push({ id: nid, name: c.name, color: c.color });
      m.cats[c.id] = nid;
    }
    m.cat = same || !sourceCategory ? null : profileCat(src, si + 1);
    for (const x of [...d.tasks, ...d.habits]) if (x.category && !m.cats[x.category]) m.cats[x.category] = m.cat || x.category;
    const tid = (kind, x) => (same ? x : mergedId(P, kind, x));
    // Exercises: renamed on a name clash, never merged.
    for (const e of d.exercises) {
      const nid = tid('ex', e.id);
      if (exIds.has(nid) || has('ex', nid)) continue;
      let name = e.name;
      if (exNames.has(nameKey(name))) {
        const room = 60 - name.length - 3;
        name = room >= 1 ? `${name} (${label.slice(0, room)})` : `${name.slice(0, 60 - 3 - Math.min(label.length, 12))} (${label.slice(0, 12)})`;
        m.exNames[e.id] = name;
        summary.renamed.push({ from: e.name, to: name });
      }
      exNames.add(nameKey(name));
      exIds.add(nid);
      out.exercises.push(same ? { ...clone(e), name } : exOf(P, m, e));
    }
    for (const w of d.workouts) {
      const nid = tid('wo', w.id);
      if (woIds.has(nid) || has('wo', nid)) continue;
      woIds.add(nid);
      out.workouts.push(same ? clone(w) : woOf(P, m, w));
    }
    const catFor = (x) => (same ? (x.category ? m.cats[x.category] || x.category : x.category) : undefined);
    for (const t of d.tasks) {
      const nid = tid('task', t.id);
      if (taskIds.has(nid) || has('task', nid)) continue;
      taskIds.add(nid);
      const nt = same ? { ...clone(t), category: catFor(t) ?? null } : taskOf(P, m, t);
      if (same) { nt.order = (t.order || 0) + m.orderOff; if (Number.isFinite(t.todayOrder)) nt.todayOrder = t.todayOrder + m.todayOff; }
      out.tasks.push(nt);
    }
    const movedHabits = new Set();
    for (const x of d.habits) {
      const nid = tid('habit', x.id);
      if (habitIds.has(nid) || has('habit', nid)) continue;
      habitIds.add(nid); movedHabits.add(x.id);
      const nh = same ? { ...clone(x), ...(catFor(x) ? { category: catFor(x) } : {}) } : habitOf(P, m, x);
      if (same) { nh.order = (x.order || 0) + m.orderOff; if (Number.isFinite(x.todayOrder)) nh.todayOrder = x.todayOrder + m.todayOff; }
      out.habits.push(nh);
    }
    for (const [field, also] of [['logs', null], ['autoHabit', null], ['bible', null], ['bibleRuns', null]]) {
      void also;
      for (const [hid, v] of Object.entries(d[field] || {})) if (movedHabits.has(hid)) out[field][tid('habit', hid)] = clone(v);
    }
    // Journal: a labelled block per source, under a label no other block has (never replacing one). Skipped when the
    // same text is already there: T's whole note, or a block of this name (or "name 2" …) with exactly this text
    // (a re-import or a re-combine).
    for (const [date, e] of Object.entries(d.journal || {})) {
      const cur = out.journal[date];
      if (cur && (cur.note === e.note || splitNote(cur.note).blocks.some((b) => sameFamily(b.label, base) && blockText(b.body) === e.note))) continue;
      if (cur) summary.journalShared++;
      const note = setBlock(cur ? cur.note : '', label, { body: e.note });
      out.journal[date] = { note, updatedAt: Math.max(cur?.updatedAt || 0, e.updatedAt || 0) || undefined };
      if (out.journal[date].updatedAt === undefined) delete out.journal[date].updatedAt;
    }
    for (const [date, e] of Object.entries(d.sleep || {})) {
      if (sleepFrom[date] === P) { out.sleep[date] = clone(e); continue; }
      const line = sleepLine(e);
      const cur = out.journal[date];
      if (cur && splitNote(cur.note).blocks.some((b) => sameFamily(b.label, base) && b.body.split('\n').pop() === line)) continue;
      summary.sleepShared++;
      const note = setBlock(cur ? cur.note : '', label, { sleep: line });
      out.journal[date] = { note, ...(cur?.updatedAt ? { updatedAt: cur.updatedAt } : {}) };
    }
    orderMax = Math.max(orderMax, ...out.tasks.map((t) => t.order || 0), ...out.habits.map((x) => x.order || 0));
    todayMax = Math.max(todayMax, ...[...out.tasks, ...out.habits].filter((x) => Number.isFinite(x.todayOrder)).map((x) => x.todayOrder));
    if (!same) markers[P] = m;
    summary.profiles.push({ pid: P, name: src.meta?.name, ...count(d), category: m.cat ? out.categories.find((c) => c.id === m.cat)?.name : null });
  });

  // Settings: all synced settings are S's (ids mapped when S is a source); device-only ones stay this device's.
  const S = all.find((p) => p.pid === settingsFrom) || target;
  const set = clone(S.data.settings);
  if (S.pid !== T && markers[S.pid]) {
    set.workoutHabit = (set.workoutHabit || []).map((l) => ({ ...l, habitId: l.habitId ? mergedId(S.pid, 'habit', l.habitId) : l.habitId }));
    set.exerciseOrder = (set.exerciseOrder || []).map((x) => mergedId(S.pid, 'ex', x));
  }
  for (const k of DEVICE_ONLY_SETTINGS) set[k] = out.settings[k];
  set.onboarded = true;
  set.notifications = notifications === null ? all.some((p) => !!p.data.settings.notifications) : !!notifications;
  out.settings = set;
  for (const p of all) {
    if (p.pid === S.pid) continue;
    summary.settingsDropped.push(p.meta?.name);
    if ((p.data.settings.workoutHabit || []).some((l) => l.habitId)) summary.linksDropped.push(p.meta?.name);
  }
  const data = normalize(out);
  const meta = S.pid !== T ? { name: S.meta.name, avatar: S.meta.avatar } : null;
  return { data, meta, markers, summary };
}

// ---------- redirect (sync: a merged-away profile's record → the target) ----------
const KEY_RE = /^([A-Za-z0-9_-]{1,40})\/(meta|task|habit|cat|ex|wo|log|auto|journal|sleep|bible|btick|set)(?:\/(.+))?$/;
/** The target key of a source record key, or null (meta, settings, a category that maps onto one of T's by name). Journal/sleep: see redirectRecord. */
export function redirectKey(P, m, k) {
  const r = KEY_RE.exec(k);
  if (!r || r[1] !== P) return null;
  const [, , kind, rest] = r;
  const T = m.into;
  switch (kind) {
    case 'task': case 'habit': case 'ex': case 'wo': return `${T}/${kind}/${mergedId(P, kind, rest)}`;
    case 'log': case 'auto': { const d = /^(.+)\/(\d{4}-\d{2}-\d{2})$/.exec(rest || ''); return d ? `${T}/${kind}/${mergedId(P, 'habit', d[1])}/${d[2]}` : null; }
    case 'btick': { const b = /^(.+)\/([A-Za-z0-9_-]{1,40})\/(\d{1,3})$/.exec(rest || ''); return b ? `${T}/btick/${mergedId(P, 'habit', b[1])}/${b[2]}/${b[3]}` : null; }
    case 'cat': {
      const to = isObj(m.cats) ? m.cats[rest] : null;
      if (to) return to.startsWith('m') && to === mergedId(P, 'cat', rest) ? `${T}/cat/${to}` : null; // mapped onto T's by name: never renamed from P
      return `${T}/cat/${mergedId(P, 'cat', rest)}`;
    }
    case 'journal': case 'sleep': return `${T}/${kind}/${rest}`;
    default: return null;
  }
}
/** The redirected value of an id-kind record (task, habit, ex, wo, cat; logs and ticks unchanged). v null → null. */
export function redirectValue(P, m, k, v) {
  if (v === null || v === undefined) return null;
  const kind = KEY_RE.exec(k)?.[2];
  if (kind === 'task') return taskOf(P, m, v);
  if (kind === 'habit') return habitOf(P, m, v);
  if (kind === 'ex') return exOf(P, m, v);
  if (kind === 'wo') return woOf(P, m, v);
  if (kind === 'cat') return { ...v, id: mergedId(P, 'cat', v.id) };
  return clone(v);
}
/**
 * A source record → { k, v } in the target, or null (dropped). `tState` = T's current data (journal/sleep depend on it:
 * the block of P's label is replaced; sleep goes into T's sleep when T has none for the date, else into the block's line).
 */
export function redirectRecord(P, m, k, v, tState) {
  const r = KEY_RE.exec(k);
  if (!r || r[1] !== P) return null;
  const kind = r[2], T = m.into;
  if (kind === 'journal' || kind === 'sleep') {
    const date = r[3];
    const cur = tState?.journal?.[date]?.note || '';
    if (kind === 'journal') {
      const note = setBlock(cur, m.label, { body: v ? v.note : null });
      return { k: `${T}/journal/${date}`, v: note.trim() ? { note, updatedAt: v?.updatedAt || tState?.journal?.[date]?.updatedAt } : null, fresh: true };
    }
    if (v && !tState?.sleep?.[date]) return { k: `${T}/sleep/${date}`, v: clone(v), fresh: true };
    const note = setBlock(cur, m.label, { sleep: v ? sleepLine(v) : null });
    if (note === cur) return null;
    return { k: `${T}/journal/${date}`, v: note.trim() ? { note, ...(tState?.journal?.[date]?.updatedAt ? { updatedAt: tState.journal[date].updatedAt } : {}) } : null, fresh: true };
  }
  const nk = redirectKey(P, m, k);
  return nk ? { k: nk, v: redirectValue(P, m, k, v) } : null;
}

/** A marker read from a record: the fields above, or null when it isn't one. */
export function markerOf(v) {
  return isObj(v) && isObj(v.merged) ? v.merged : null;
}

// ---------- the local state machine ----------
const STATE_KEY = 'dailyTracker:combine';
export const readCombine = () => { try { const s = JSON.parse(localStorage.getItem(STATE_KEY) || 'null'); return isObj(s) && s.v === 1 ? s : null; } catch { return null; } };
const writeCombine = (s) => { try { if (s) localStorage.setItem(STATE_KEY, JSON.stringify(s)); else localStorage.removeItem(STATE_KEY); return true; } catch { return false; } };

function idb(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('dailyTracker-combine', 1);
    open.onupgradeneeded = () => { if (!open.result.objectStoreNames.contains('snap')) open.result.createObjectStore('snap'); };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('snap', mode);
      let out;
      const r = fn(tx.objectStore('snap'));
      if (r && 'onsuccess' in r) r.onsuccess = () => { out = r.result; };
      tx.oncomplete = () => { db.close(); resolve(out); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error || new Error('IndexedDB')); };
    };
  });
}
export const loadSnapshot = (id) => idb('readonly', (s) => s.get(id)).catch(() => null);
const saveSnapshot = (snap) => idb('readwrite', (s) => s.put(snap, snap.id));
const dropSnapshot = (id) => idb('readwrite', (s) => s.delete(id)).catch(() => {});
const allSnapshots = () => idb('readonly', (s) => s.getAll()).catch(() => []);

const SNAP_DAYS = 30;
const UNDO_MS = 10 * 60000;
/** The newest snapshot still kept (30 days), for Settings › Storage › "Save the backup from before combining". */
export async function latestSnapshot() {
  const list = (await allSnapshots()) || [];
  const now = Date.now();
  const cur = readCombine();
  const unfinished = (s) => !!cur && cur.id === s.id && cur.step !== 'done'; // never dropped; shown while markers wait too
  for (const s of list) if (now - (s.at || 0) > SNAP_DAYS * 86400000 && !unfinished(s)) await dropSnapshot(s.id);
  const live = list.filter((s) => now - (s.at || 0) <= SNAP_DAYS * 86400000 || unfinished(s));
  return live.sort((a, b) => b.at - a.at)[0] || null;
}
/** A snapshot as an ordinary multi-profile backup file (photos not included: they are still on this device). */
export function snapshotBackup(snap) {
  return {
    app: 'daily-tracker', format: 'profiles', exportedAt: new Date(snap.at).toISOString(), activeId: snap.activeId,
    profiles: snap.profiles.map((x) => {
      let data = null;
      try { data = x.raw ? migrate(JSON.parse(x.raw)) : defaultState(); } catch { data = null; }
      return data ? { id: x.id, name: x.meta.name, avatar: x.meta.avatar, data } : { id: x.id, name: x.meta.name, avatar: x.meta.avatar, unreadable: true, raw: x.raw || '' };
    }),
  };
}

// The sync side (js/sync.js registers itself: no import cycle). Signed out / no sync: null.
let syncSide = null;
export function setCombineSync(api) { syncSide = api; }
// Hooks for the crash tests (tests/t100.js): window.__combineCrashAt = 'snapped' | 'midWrite' | 'written'.
const crashAt = (step) => { if (typeof window !== 'undefined' && window.__combineCrashAt === step) throw new Error('crash test: ' + step); };

const participantsReadable = (ids) => ids.every((id) => readProfileState(id) !== null);
const anyActiveWorkout = (ids) => ids.find((id) => { try { return !!localStorage.getItem('dailyTracker:active:' + id); } catch { return false; } }) || null;

/**
 * What the Combine sheet may offer: { ok, reason, profiles: [{ id, name, synced, deviceOnly, kept, readable }] }.
 * `include` (optional): the pids that would be combined (checked).
 */
export function combineCheck(include = null) {
  const profiles = getProfiles().map((p) => {
    const sy = syncSide ? syncSide.info(p.id) : { synced: false, deviceOnly: false, kept: false };
    return { id: p.id, name: p.name, avatar: p.avatar, ...sy, readable: readProfileState(p.id) !== null };
  });
  const ids = include || profiles.filter((p) => p.synced || !profiles.some((x) => x.synced)).map((p) => p.id);
  const res = { ok: false, reason: null, profiles };
  if (ids.length < 2) { res.reason = 'Choose at least two profiles.'; return res; }
  const st = readCombine();
  if (st && st.step !== 'done') { res.reason = 'Profiles are being combined. Finishing that first…'; return res; }
  if (getExternal()) { res.reason = 'Go back to your own profile first.'; return res; }
  if (!participantsReadable(ids)) { res.reason = 'A profile can’t be read on this device.'; return res; }
  const w = anyActiveWorkout(ids);
  if (w) { res.reason = `Finish or discard the workout in progress in ${profiles.find((p) => p.id === w)?.name || 'a profile'} first.`; return res; }
  if (syncSide) { const why = syncSide.blocked(ids); if (why) { res.reason = why; return res; } }
  else if (profiles.some((p) => ids.includes(p.id) && p.kept)) { res.reason = 'Sign in to combine a profile kept from your account.'; return res; }
  res.ok = true;
  return res;
}

/** Inputs of the planner from a snapshot (pure data). */
function planInput(state, snap) {
  const byId = new Map(snap.profiles.map((x) => [x.id, x]));
  const one = (pid) => {
    const x = byId.get(pid);
    let data;
    try { data = x.raw ? migrate(JSON.parse(x.raw)) : defaultState(); } catch { data = null; }
    return { pid, meta: { name: x.meta.name, avatar: x.meta.avatar }, data, synced: state.synced.includes(pid) };
  };
  const target = one(state.target);
  const sources = state.sources.map(one);
  const shadowKeysT = new Set(Object.entries(snap.shadows?.[state.target] || {}).filter(([, e]) => Array.isArray(e) && e[0] !== null).map(([k]) => k));
  const notifications = [target, ...sources].some((p) => p.data?.settings?.notifications);
  return { target, sources, settingsFrom: state.settingsFrom, shadowKeysT, id: state.id, at: state.at, notifications };
}
export function planFromSnapshot(state, snap) { return planCombine(planInput(state, snap)); }

/**
 * Preview for the sheet (no snapshot): the plan from the profiles as they are now. `order`: pids in the order shown.
 */
export function previewCombine({ include, settingsFrom }) {
  const st = pickTarget(include, settingsFrom);
  const one = (pid) => { const p = getProfiles().find((x) => x.id === pid); return { pid, meta: { name: p.name, avatar: p.avatar }, data: readProfileState(pid), synced: st.synced.includes(pid) }; };
  return planCombine({ target: one(st.target), sources: st.sources.map(one), settingsFrom, notifications: null });
}
/** Which pid stays: S when synced (or nothing synced), else the first synced one in the order given. */
function pickTarget(include, settingsFrom) {
  const synced = include.filter((id) => syncSide?.info(id).synced);
  const target = !synced.length || synced.includes(settingsFrom) ? settingsFrom : synced[0];
  return { target, sources: include.filter((id) => id !== target), synced, deviceOnly: include.filter((id) => !synced.includes(id)) };
}

let undoInfo = null; // { id, at, postHash } of this page's last combine (Undo only in the same page session)
let remoteTouched = false;
/** js/sync.js: a remote record was applied to the target since the combine (Undo is no longer offered). */
export function noteRemoteApplied(pid) { if (undoInfo && pid === undoInfo.target) remoteTouched = true; }

/**
 * Combine the profiles `include` (in the order shown), keeping the settings of `settingsFrom`. Resolves
 * { ok: true, target } or { ok: false, reason }. The backup step is the caller's (the sheet).
 */
export async function startCombine({ include, settingsFrom }) {
  if (!include.includes(settingsFrom)) return { ok: false, reason: 'Choose whose settings to keep.' };
  const check = combineCheck(include);
  if (!check.ok) return { ok: false, reason: check.reason };
  const pick = pickTarget(include, settingsFrom);
  const accountId = syncSide && pick.synced.length ? syncSide.accountId() : null;
  if (accountId) {
    const ok = await syncSide.syncNow();
    if (!ok) return { ok: false, reason: 'Couldn’t sync with your account just now. Check the connection and try again.' };
    const again = combineCheck(include);
    if (!again.ok) return { ok: false, reason: again.reason };
  }
  const run = async () => {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
    const state = { v: 1, id, at: Date.now(), step: 'started', target: pick.target, sources: pick.sources, settingsFrom, accountId, synced: pick.synced, deviceOnly: pick.deviceOnly, postHash: null };
    if (!writeCombine(state)) return { ok: false, reason: 'Not enough space on this device to combine; free some space.' };
    let snap;
    try {
      // Edits not yet in the sync shadows are recorded first (so a source's pending edits keep their own times).
      const shadows = accountId ? await syncSide.prepare(include) : {};
      const ids = [pick.target, ...pick.sources];
      ensureStored(getActiveId());
      snap = {
        id, at: state.at, activeId: getActiveId(), order: getProfiles().map((p) => p.id),
        profiles: ids.map((pid) => ({ id: pid, raw: rawProfileData(pid), meta: profileMeta(pid) })),
        shadows, photos: await photoOwners(ids), kept: syncSide ? syncSide.keptOf(ids) : {},
      };
      await saveSnapshot(snap);
    } catch (e) {
      writeCombine(null);
      return { ok: false, reason: /quota|space/i.test(String(e?.message || e)) ? 'Not enough space on this device to combine; free some space.' : 'Couldn’t start combining: ' + (e?.message || e) };
    }
    state.step = 'snapped';
    if (!writeCombine(state)) { writeCombine(null); dropSnapshot(id); return { ok: false, reason: 'Not enough space on this device to combine; free some space.' }; }
    crashAt('snapped');
    return writeFromSnapshot(state, snap, { fresh: true });
  };
  // One combine at a time across tabs: the state is re-read inside the lock (another tab may have started meanwhile).
  const guarded = () => withCombineLock(true, () => {
    const st = readCombine();
    if (st && st.step !== 'done') return { ok: false, reason: 'Profiles are being combined. Finishing that first…' };
    return run();
  });
  const res = syncSide && accountId ? await syncSide.locked(guarded) : await guarded();
  if (syncSide && accountId && !res.ok) syncSide.abort();
  if (res.ok && syncSide) syncSide.after();
  return res;
}

async function photoOwners(ids) {
  try {
    const { filesForProfile } = await import('./attachments.js');
    const out = {};
    for (const pid of ids) for (const f of await filesForProfile(pid)) out[f.id] = { profileId: f.profileId, taskId: f.taskId ?? null };
    return out;
  } catch { return {}; }
}

/** The write (snapped → written), from the snapshot. Idempotent: a crash anywhere in it is redone at the next start. */
async function writeFromSnapshot(state, snap, { fresh = false } = {}) {
  // 1. Nothing may have changed since the snapshot (an edit slipped in before the gate): then nothing is written.
  const plan = planFromSnapshot(state, snap);
  const retiredHere = (pid) => !getProfiles().some((p) => p.id === pid);
  const changedSince = () => snap.profiles.some((x) => {
    const now = rawProfileData(x.id);
    if (now === x.raw) return false;
    if (x.id === state.target && now !== null) { try { if (hashOf(JSON.parse(now)) === hashOf(plan.data)) return false; } catch { return true; } } // written before a crash
    if (x.id !== state.target && now === null && retiredHere(x.id)) return false;
    if (!fresh && now !== null && x.raw === null) return false;
    return true;
  });
  const seeds = state.accountId && syncSide && state.synced.includes(state.target);
  const giveUp = async () => {
    if (seeds) await syncSide.unseed(state, snap); // T's shadow as it was (a crash may have seeded it already)
    writeCombine(null);
    await dropSnapshot(state.id);
    freezeProfiles(null);
    return { ok: false, reason: 'Something changed, please check again.', changed: true };
  };
  if (changedSince()) return giveUp();
  // 2. Synced target: its shadow, seeded with the moved records' own times (js/sync.js).
  if (seeds) await syncSide.seed(state, snap, plan);
  crashAt('midWrite');
  // Again, synchronously right before the write (an edit may have landed while the shadow was saved).
  if (changedSince()) return giveUp();
  // 3. One synchronous step: the target's data, the sources removed, the sync state.
  if (!commitCombine({ target: state.target, data: plan.data, meta: plan.meta, sources: state.sources, at: state.at, id: state.id })) {
    return { ok: false, reason: 'Not enough space on this device to combine; free some space.' };
  }
  if (syncSide) syncSide.written(state, plan, snap);
  state.step = 'written';
  state.postHash = hashOf(plan.data);
  writeCombine(state);
  crashAt('written');
  await finishWrite(state, snap, plan);
  undoInfo = { id: state.id, at: Date.now(), target: state.target, postHash: state.postHash };
  remoteTouched = false;
  return { ok: true, target: state.target, plan };
}

/** After the write (idempotent): photos of moved tasks follow them; sources' shadows; reminders. */
async function finishWrite(state, snap, plan) {
  try {
    const { assignFiles } = await import('./attachments.js');
    const moved = new Map();
    for (const t of plan.data.tasks) for (const a of t.attachments || []) moved.set(a.id, t.id);
    for (const [fid, o] of Object.entries(snap.photos || {})) {
      if (o.profileId === state.target && !state.sources.includes(o.profileId)) continue;
      if (moved.has(fid)) await assignFiles([fid], moved.get(fid), state.target);
    }
  } catch { /* the photos stay where they are; opening them still works by id */ }
  if (syncSide) await syncSide.finish(state);
  else if (!state.accountId) { state.step = 'done'; writeCombine(state); }
  try { (await import('./push.js')).afterDataRemoved(); } catch { /* optional */ }
  try { (await import('./weather.js')).pruneWeatherCache(); } catch { /* optional */ }
}
/** js/sync.js: the markers were accepted (or there were none to push). */
export function markDone(id) { const s = readCombine(); if (s && s.id === id && s.step === 'written') { s.step = 'done'; writeCombine(s); } }

/** navigator.locks 'dailyTracker-combine' (where available): `ifAvailable` → { ok: false } when another tab holds it. */
function withCombineLock(ifAvailable, fn) {
  if (typeof navigator === 'undefined' || !navigator.locks?.request) return fn();
  return navigator.locks.request('dailyTracker-combine', ifAvailable ? { ifAvailable: true } : {}, (lock) => (lock ? fn() : { ok: false, reason: 'Profiles are being combined in another window.' }));
}

/** At app start, before the first sync cycle: finish a combine a reload interrupted. Resolves whether one was resumed. */
export function resumeCombine() {
  if (!readCombine()) return Promise.resolve(false);
  return withCombineLock(false, resumeLocked); // waits while another tab is still writing, then re-reads the state
}
async function resumeLocked() {
  const st = readCombine();
  if (!st) return false;
  if (st.step === 'started') { writeCombine(null); freezeProfiles(null); if (syncSide && st.accountId) syncSide.abort(); return false; } // nothing changed yet; other devices stop waiting
  if (st.step === 'done') return false;
  const snap = await loadSnapshot(st.id);
  if (!snap) { if (st.step === 'snapped') { writeCombine(null); if (syncSide && st.accountId) syncSide.abort(); } return false; }
  if (st.step === 'snapped') {
    const go = () => writeFromSnapshot(st, snap);
    const res = syncSide && st.accountId ? await syncSide.locked(go) : await go();
    undoInfo = null; // a reload ends the Undo window
    if (syncSide && st.accountId && !res.ok) syncSide.abort();
    if (syncSide) syncSide.after();
    return res.ok;
  }
  if (st.step === 'written') { await finishWrite(st, snap, planFromSnapshot(st, snap)); return true; }
  return false;
}
/** Another tab started combining: freeze writes to the participants until it has written (storage event). */
export function onCombineStorage(e) {
  if (e.key !== STATE_KEY) return;
  const st = readCombine();
  freezeProfiles(st && (st.step === 'started' || st.step === 'snapped') ? [st.target, ...st.sources] : null);
}
/** While a combine is being written here or elsewhere: no sync cycle, no photo pass. */
export const combineGate = () => { const st = readCombine(); return !!st && (st.step === 'started' || st.step === 'snapped'); };

/** Is Undo still offered? { ok, reason } */
export function canUndo() {
  const st = readCombine();
  if (!undoInfo || !st || st.id !== undoInfo.id) return { ok: false, reason: 'Undo is only offered right after combining.' };
  if (Date.now() - undoInfo.at > UNDO_MS) return { ok: false, reason: 'More than 10 minutes have passed.' };
  if (remoteTouched) return { ok: false, reason: 'Another device changed this profile; Undo isn’t possible. Your backup is in Settings › Your data.' };
  const raw = rawProfileData(undoInfo.target);
  let h = null;
  try { h = raw ? hashOf(JSON.parse(raw)) : null; } catch { h = null; }
  if (h !== undoInfo.postHash) return { ok: false, reason: 'The combined profile was edited since.' };
  return { ok: true };
}
/** Undo the last combine (same page session, < 10 minutes, no edits since). Resolves { ok, reason }. */
export async function undoCombine() {
  let c = canUndo();
  if (!c.ok) return c;
  const st = readCombine();
  if (st.accountId && syncSide) {
    if (!navigator.onLine) return { ok: false, reason: 'You’re offline. Undo needs a connection.' };
    await syncSide.syncNow(); // re-pull: an edit another device made to the combined profile (or redirected into it) refuses
    c = canUndo();
    if (!c.ok) return c;
  }
  const snap = await loadSnapshot(st.id);
  if (!snap) return { ok: false, reason: 'The copy from before combining is gone.' };
  const run = async () => {
    const again = canUndo(); // inside the lock: nothing may have changed since the check above
    if (!again.ok) return again;
    if (!restoreCombine({ profiles: snap.profiles, order: snap.order, activeId: snap.activeId })) return { ok: false, reason: 'Not enough space on this device.' };
    try { const { assignFiles } = await import('./attachments.js'); for (const [fid, o] of Object.entries(snap.photos || {})) await assignFiles([fid], o.taskId, o.profileId); } catch { /* best effort */ }
    if (syncSide) await syncSide.undo(st, snap);
    writeCombine(null);
    undoInfo = null;
    return { ok: true };
  };
  const res = syncSide && st.accountId ? await syncSide.locked(run) : await run();
  if (res.ok && syncSide) syncSide.after();
  try { (await import('./push.js')).afterDataRemoved(); } catch { /* optional */ }
  return res;
}
export const undoDeadline = () => (undoInfo ? undoInfo.at + UNDO_MS : 0);
export const activeProfileId = () => getActiveProfile()?.id;
