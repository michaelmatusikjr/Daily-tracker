// One profile per account (#151; docs/sync/profile-merge.md): the planner that import and the sign-in reconcile use to
// add one profile's data to another, and the redirect of a merged-away profile's synced records. No DOM. Both are pure
// (same inputs → same output), so every device redirects a row to the same value.
import { normalize, PROFILE_COLORS } from './store.js';

const DEVICE_ONLY_SETTINGS = ['notifications', 'onboarded']; // as js/sync.js (never synced)

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));

// ---------- ids ----------
function fnv(str, seed = 0x811c9dc5) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
/** A pure function of (source pid, kind, id); 15 characters. */
export function mergedId(P, kind, id) {
  const a = fnv(`${P}\0${kind}\0${id}`).toString(36).padStart(7, '0');
  const b = fnv(`${id}\0${kind}\0${P}`, 0x9747b28c).toString(36).padStart(7, '0');
  return 'm' + a + b;
}
export const profileCatId = (pid) => 'pc' + mergedId(pid, 'pcat', '').slice(1);
const nameKey = (n) => String(n || '').trim().toLowerCase();
export const blockHeader = (label) => `— ${label} —`;

// ---------- transforms of one source's items (shared by the planner and the redirect) ----------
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

function blockText(body) { const lines = String(body || '').split('\n'); return /^Sleep: /.test(lines[lines.length - 1]) ? lines.slice(0, -1).join('\n') : String(body || ''); }
function labelsIn(journal) { const out = new Set(); for (const e of Object.values(journal || {})) for (const b of splitNote(e?.note).blocks) out.add(b.label); return out; }
function uniqueLabel(base, taken) {
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) { const suf = ` ${i}`; const l = base.slice(0, 60 - suf.length).trimEnd() + suf; if (!taken.has(l)) return l; }
}
const sameFamily = (label, base) => label === base || (label.startsWith(base + ' ') && /^\d+$/.test(label.slice(base.length + 1)));

// ---------- the planner ----------
/** shadowKeysT: LIVE keys in T's sync shadow (an item T deleted comes back with a re-combine). Pure: id and at come in. */
/** `targetCategory: false` writes no category on T's items, so other devices' offline edits survive. */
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
  const usedLabels = labelsIn(out.journal);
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

  const tCat = targetCategory ? profileCat(target, 0) : null;
  if (tCat) {
    for (const t of out.tasks) if (!t.category || !out.categories.some((c) => c.id === t.category)) t.category = tCat;
    for (const x of out.habits) if (!x.category || !out.categories.some((c) => c.id === x.category)) x.category = tCat;
  }
  summary.profiles.push({ pid: T, name: target.meta?.name, ...count(target.data), category: tCat ? out.categories.find((c) => c.id === tCat)?.name : null });

  const sOrder = [...sources].sort((a, b) => (a.pid === settingsFrom ? -1 : b.pid === settingsFrom ? 1 : 0));
  const sleepFrom = {};
  for (const src of sOrder) for (const d of Object.keys(src.data.sleep || {})) {
    if (out.sleep[d] || has('sleep', d) || sleepFrom[d]) continue;
    sleepFrom[d] = src.pid;
  }

  sources.forEach((src, si) => {
    const P = src.pid, d = src.data;
    const same = P === T;
    const base = String(src.meta?.name || 'Profile').trim().slice(0, 60) || 'Profile';
    const label = uniqueLabel(base, usedLabels);
    usedLabels.add(label);
    const m = { into: T, id, at, label, cat: null, cats: {}, exNames: {}, orderOff: orderMax + 1, todayOff: todayMax + 1 };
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
    // Journal: one labelled block per source, never replacing one; skipped when the same text is already there.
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
      if (to) return to.startsWith('m') && to === mergedId(P, 'cat', rest) ? `${T}/cat/${to}` : null;
      return `${T}/cat/${mergedId(P, 'cat', rest)}`;
    }
    case 'journal': case 'sleep': return `${T}/${kind}/${rest}`;
    default: return null;
  }
}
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

export function markerOf(v) {
  return isObj(v) && isObj(v.merged) ? v.merged : null;
}

// ---------- a merge an older version left unfinished on this device (the merge itself was removed in 2.4.4) ----------
const STATE_KEY = 'dailyTracker:combine';
const readCombine = () => { try { const s = JSON.parse(localStorage.getItem(STATE_KEY) || 'null'); return isObj(s) && s.v === 1 ? s : null; } catch { return null; } };
/** Sync and photo uploads stay held: the merge stopped after its snapshot, before its local write (Settings › Account says so). */
export const combineGate = () => {
  const st = readCombine();
  // 'started' wrote nothing and pushed nothing (the gate held sync): dropped, as the old resume did.
  if (st?.step === 'started') { try { localStorage.removeItem(STATE_KEY); } catch { /* next time */ } return false; }
  return !!st && st.step === 'snapped';
};
/** A written merge is done once its markers were accepted. */
export function markDone(id) {
  const s = readCombine();
  if (s && s.id === id && s.step === 'written') { s.step = 'done'; try { localStorage.setItem(STATE_KEY, JSON.stringify(s)); } catch { /* next time */ } }
}
