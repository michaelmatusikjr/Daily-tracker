// Watch, Follow, "done" / "past due" notifications and Nudge for households (docs/sync/households-stage4.md,
// households-followups.md; server/src/watch.js). The watch list is the account-private record `acct/hh/watches`; household
// items are followed through automatic entries (`autoEntries`), never kept in the list. The server gets only opaque entries:
// tag = b64url(SHA-256(keyring + ref)), notice texts as base64url JSON (readable since 3.0).
import * as S from './sync.js';
import * as C from './syncCrypto.js';
import * as HH from './household.js';
import * as F from './family.js';
import { getState, getExternal, getActiveProfile, readProfileState, subscribe } from './store.js';
import { todayKey, addDays, fmtTime, isValidKey, startOfWeek, weekStartDay, fmt } from './dates.js';
import { pausedFrom } from './habitPause.js';
import { tasksOn, isTaskDone, activeHabits, habitDone, isNoGoal, lateFrom } from './logic.js';
import { setHouseholdNames, householdNames } from './pushKey.js';
import { pushEnabled } from './push.js';
import { link } from './noticeLink.js';
import { toast } from './ui.js';
import { remindsAtDue } from './familyRemind.js';

const I = () => S.hhInternals;
const te = new TextEncoder();
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const MAX_ENTRIES = 200;
const GRACE_MIN = 15;
const ASSIGNEE_GRACE_MIN = 0; // the person who has to do it hears the moment it's past due, following owners GRACE_MIN later (Mick, 2026-12-17)
const ROT_HORIZON = 35; // days ahead a Take turns past-due rule is valid (re-sent every day the app is open)
const RESEND_MS = 12 * 3600000;
const OUT_KEY = 'dailyTracker:watchOut';
const SENT_KEY = 'dailyTracker:watchSent';

export class WatchError extends Error { constructor(code, message) { super(message); this.code = code; } }

// ---------- availability ----------
// True until the server says no: early and offline too.
let apiOk = true;
async function refreshApi() { if (I().readState().token) apiOk = (await I().householdApiKnown()) ?? apiOk; }
export const available = () => apiOk && !!F.model() && !!I().readState().token;
const myAid = () => I().readState().accountId || null;
const isOwner = () => F.model()?.role === 'owner';

// ---------- notice texts ----------
/** Epochs are gone since 3.0: always 0 while signed in (null = can't post yet). */
export function curEpoch(kr) {
  const s = I().readState();
  return s.token && s.accountId && typeof kr === 'string' && kr ? 0 : null;
}
export async function ringKeys(kr) { return typeof kr === 'string' && kr ? { kr } : null; }
export async function tagOf(k, ref) { return C.b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(`daily-tracker/tag|${k.kr}|w:${ref}`)))); }
/** b64url(JSON), padded to the server's 24-character minimum (the service worker reads it the same way). */
export async function seal(_k, _id, obj) {
  let j = JSON.stringify(obj ?? {});
  while (j.length < 18) j += ' ';
  return C.b64u(te.encode(j));
}
export async function openSealed(hh) {
  try {
    if (!hh || typeof hh.enc !== 'string' || typeof hh.id !== 'string') return null;
    const o = JSON.parse(new TextDecoder().decode(C.unb64u(hh.enc)));
    if (!isObj(o)) return null;
    let title = String(o.title || '').slice(0, 160);
    let body = String(o.body || '').slice(0, 240);
    if (hh.kind === 'done' && (!body || /^Completed( for .+)?$/.test(body)) && typeof hh.from === 'string' && F.personOf(hh.from)?.name) body = `Completed by ${F.personOf(hh.from).name}${body.slice(9)}`.slice(0, 240);
    const url = typeof o.url === 'string' && /^#open\/[A-Za-z0-9._~%!*'()\/-]{1,400}$/.test(o.url) && !o.url.includes('..') ? o.url : '';
    if (hh.kind === 'thanks' || hh.kind === 'dofor') {
      const who = (typeof hh.from === 'string' && F.personOf(hh.from)?.name) || 'Someone';
      title = (hh.kind === 'thanks' ? `${who}: ${title || 'Thank you!'}` : `${who} did ${title || 'a task'} for you`).slice(0, 160);
    }
    if (hh.kind === 'ask') title = `${(typeof hh.from === 'string' && F.personOf(hh.from)?.name) || 'Someone'} ${title || 'sent you a task request'}`.slice(0, 160);
    return { title, body, url };
  } catch { return null; }
}
const sha22 = async (text) => C.b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(text)))).slice(0, 22);
const rnd22 = () => C.b64u(C.randomBytes(16));

// ---------- the list ----------
export const normKinds = (k) => {
  const a = Array.isArray(k) ? ['done', 'pastdue'].filter((x) => k.includes(x)) : [];
  return a.length ? a : ['done', 'pastdue'];
};
export const kindsLabel = (k) => { const n = normKinds(k); return n.length === 2 ? 'Done and late' : n[0] === 'done' ? 'Done' : 'Late'; };
export const watchList = () => S.getHhPrefs().watches || [];
export const itemWatch = (ref) => watchList().find((w) => w.scope === 'item' && w.ref === ref) || null;
export const personWatch = (aid) => watchList().find((w) => w.scope === 'person' && w.aid === aid) || null;
export function personBy(w) {
  if (!w) return { habit: null, task: null };
  const ok = (k) => (Array.isArray(k) && k.length ? normKinds(k) : null);
  if (w.by && typeof w.by === 'object') return { habit: ok(w.by.habit), task: ok(w.by.task) };
  const k = normKinds(w.kinds);
  return { habit: k, task: k };
}
const unionKinds = (by) => normKinds([...(by.habit || []), ...(by.task || [])]);
export async function setPersonFollow(aid, name, what, kinds) {
  if (!available()) throw new WatchError('UNAVAILABLE', 'Following isn’t available right now.');
  if (!aid || aid === myAid()) throw new WatchError('UNAVAILABLE', 'You can’t follow yourself.');
  const list = [...watchList()];
  const i = list.findIndex((w) => w.scope === 'person' && w.aid === aid);
  const by = { ...personBy(i >= 0 ? list[i] : null), [what]: kinds ? normKinds(kinds) : null };
  if (!by.habit && !by.task) { if (i >= 0) { list.splice(i, 1); saveList(list); } return 'off'; }
  if (i < 0) {
    await needKeys(aid);
    if (list.length >= 100) throw new WatchError('LIMIT', 'You can watch up to 100 items and people. Stop watching one first.');
    list.push({ id: await sha22('p:' + aid), scope: 'person', aid, kr: aid, person: String(name || '').slice(0, 60), kinds: unionKinds(by), by, at: Date.now() });
  } else list[i] = { ...list[i], person: String(name || list[i].person || '').slice(0, 60), kinds: unionKinds(by), by, at: Date.now() };
  saveList(list);
  return 'on';
}
const saveList = (list) => { S.setHhPref('watches', list.length ? list : null); scheduleSync(0); emitChange(); };
const listeners = new Set();
export function onWatchChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emitChange() { listeners.forEach((fn) => { try { fn(); } catch { /* ignore */ } }); }

export function targetOfRow(r) {
  const m = F.model();
  if (!m || !r) return null;
  if (r.kind === 'family') {
    const e = r.family;
    const only = e.mode === 'only';
    const kr = only ? e.who[0] : `hk:${m.hid}`;
    return { ref: only ? `fam/${m.hid}/item/${r.id}` : `item/${r.id}`, kr, src: { t: 'f', itemId: r.id }, title: r.title, person: only ? F.personOf(e.who[0])?.name || '' : '', personal: only, aid: only ? e.who[0] : null };
  }
  if (!r.aid || !r.pid) return null;
  return { ref: `${r.pid}/${r.kind}/${r.id}`, kr: r.aid, src: { t: 'p', aid: r.aid, pid: r.pid, kind: r.kind, itemId: r.id }, title: r.title, person: r.personName || '', personal: true, aid: r.aid };
}

const pushNote = () => (pushEnabled() ? '' : ' Turn on notifications for this device in Settings › Notifications so it reaches you with the app closed.');
async function needKeys(kr) {
  const e = curEpoch(kr);
  if (e === null || !(await ringKeys(kr, e))) throw new WatchError('NO_KEYS', 'This device doesn’t hold the keys for that yet. Sync once and try again.');
}
export async function toggleItem(r, kinds = null) {
  if (!available()) throw new WatchError('UNAVAILABLE', 'Watching isn’t available right now.');
  const t = targetOfRow(r);
  if (!t) throw new WatchError('UNAVAILABLE', 'That item can’t be watched.');
  const list = [...watchList()];
  const had = list.findIndex((w) => w.scope === 'item' && w.ref === t.ref);
  if (had >= 0 && kinds) { setKinds({ ref: t.ref }, kinds); return 'on'; } // a choice made on an existing watch: ensure on, never remove
  if (had >= 0) { list.splice(had, 1); saveList(list); return 'off'; }
  await needKeys(t.kr);
  if (list.length >= 100) throw new WatchError('LIMIT', 'You can watch up to 100 items and people. Stop watching one first.');
  list.push({ id: await sha22('i:' + t.ref), scope: 'item', ref: t.ref, kr: t.kr, src: t.src, title: String(t.title || '').slice(0, 120), person: String(t.person || '').slice(0, 60), kinds: normKinds(kinds), at: Date.now() });
  saveList(list);
  return 'on';
}
export async function togglePerson(aid, name, kinds = null) {
  if (!available()) throw new WatchError('UNAVAILABLE', 'Watching isn’t available right now.');
  if (!aid || aid === myAid()) throw new WatchError('UNAVAILABLE', 'You can’t watch yourself.');
  const list = [...watchList()];
  const had = list.findIndex((w) => w.scope === 'person' && w.aid === aid);
  if (had >= 0 && kinds) { setKinds({ aid }, kinds); return 'on'; }
  if (had >= 0) { list.splice(had, 1); saveList(list); return 'off'; }
  await needKeys(aid);
  if (list.length >= 100) throw new WatchError('LIMIT', 'You can watch up to 100 items and people. Stop watching one first.');
  const k0 = normKinds(kinds);
  list.push({ id: await sha22('p:' + aid), scope: 'person', aid, kr: aid, person: String(name || '').slice(0, 60), kinds: k0, by: { habit: k0, task: k0 }, at: Date.now() });
  saveList(list);
  return 'on';
}
export function unwatchItem(ref) {
  const list = watchList().filter((w) => !(w.scope === 'item' && w.ref === ref));
  if (list.length === watchList().length) return false;
  saveList(list);
  return true;
}
export function setKinds(target, kinds) {
  const list = [...watchList()];
  const i = list.findIndex((w) => (target.aid ? w.scope === 'person' && w.aid === target.aid : w.scope === 'item' && w.ref === target.ref));
  if (i < 0) return false;
  const k = normKinds(kinds);
  if (JSON.stringify(list[i].kinds) === JSON.stringify(k)) return false;
  list[i] = { ...list[i], kinds: k, ...(list[i].scope === 'person' ? { by: { habit: k, task: k } } : {}), at: Date.now() };
  saveList(list);
  return true;
}
export function followItem(id, on, kinds = null) {
  F.setFollow(id, on, kinds);
  scheduleSync(0);
  emitChange();
}
export async function canBePastDue(r) {
  const t = targetOfRow(r);
  if (!t) return false;
  const it = await itemOf({ src: t.src, person: t.person });
  return !!(it && ruleFor(it.kind, it.item, todayKey()));
}
export const onNote = () => pushNote();

// ---------- past due ----------
const RECUR_OK = new Set(['daily', 'weekdays', 'weekly', 'monthly', 'interval']);
const near = (keys, from) => [...new Set(keys)].filter((k) => isValidKey(k) && k >= from).sort().slice(-400);
/**
 * The past-due rule of a task or habit in the reminder-rule shape the server validates (server/src/recur.js); null when
 * it has no time of day or a schedule that doesn't map.
 */
export function ruleFor(kind, x, today = todayKey(), opt = {}) {
  const from = addDays(today, -1);
  if (!x) return null;
  if (kind === 'task') {
    if (x.archived || typeof x.time !== 'string' || !isValidKey(x.date) || x.recur?.type === 'perWeek') return null; // times a week: never past due on a day
    const type = RECUR_OK.has(x.recur?.type) ? x.recur.type : 'none';
    if (type === 'none') {
      if (x.done || x.date < from || x.missedDates?.[x.date]) return null;
      return { time: x.time, graceMin: GRACE_MIN, recur: { type: 'none' }, date: x.date, exceptions: [], skipDates: [] };
    }
    const ends = isValidKey(x.endsOn) ? x.endsOn : null;
    if (ends && ends < from) return null; // over: changed or given to someone else from some day on
    const recur = { type, start: x.date, ...(type === 'weekly' ? { days: [...(x.recur.days || [])] } : {}), ...(type === 'interval' ? { interval: Math.max(1, x.recur.interval || 1) } : {}) };
    return { time: x.time, graceMin: GRACE_MIN, recur, exceptions: near(x.exceptions || [], from), skipDates: near([...Object.keys(x.doneDates || {}).filter((k) => x.doneDates[k]), ...Object.keys(x.missedDates || {})], from), ...(ends ? { until: ends } : {}) };
  }
  if (x.archived || isNoGoal(x) || typeof x.target !== 'string') return null;
  const type = x.schedule?.type;
  const start = isValidKey(x.createdAt) && x.createdAt < today ? x.createdAt : today;
  let recur;
  if (type === 'daily') recur = { type: 'daily', start };
  else if (type === 'days' && (x.schedule.days || []).length) recur = { type: 'weekly', start, days: [...x.schedule.days] };
  else if (type === 'perWeek' && Array.isArray(opt.done)) {
    const ws = Number.isInteger(opt.weekStart) ? opt.weekStart : weekStartDay(), times = Math.max(1, x.schedule.times || 1);
    const skip = [];
    for (let w = startOfWeek(from, ws); w <= addDays(today, 21); w = addDays(w, 7)) {
      const end = addDays(w, 6);
      if (opt.done.filter((k) => k >= w && k <= end).length >= times || pausedFrom(x, w).some((k) => k <= end)) skip.push(end);
    }
    return { time: x.target, graceMin: GRACE_MIN, recur: { type: 'weekly', start, days: [(ws + 6) % 7] }, exceptions: [], skipDates: near([...skip, ...Object.keys(x.missed || {})], from) };
  }
  else return null;
  return { time: x.target, graceMin: GRACE_MIN, recur, exceptions: pausedFrom(x, from), skipDates: near(Object.keys(x.missed || {}), from) };
}

async function itemOf(w) {
  if (w.src?.t === 'f') {
    const it = F.itemById(w.src.itemId);
    return it ? { kind: it.kind, item: it.item, person: w.person || '' } : null;
  }
  if (w.src?.t !== 'p') return null;
  const { aid, pid, kind, itemId } = w.src;
  let st = null;
  if (aid === myAid()) st = getExternal() ? readProfileState(pid) : getActiveProfile()?.id === pid ? getState() : readProfileState(pid);
  else st = (await HH.tabProfiles().catch(() => [])).find((p) => p.aid === aid && p.pid === pid)?.data || null;
  const item = st && (kind === 'task' ? (st.tasks || []).find((t) => t.id === itemId) : (st.habits || []).find((x) => x.id === itemId));
  return item ? { kind, item, person: w.person || '', fmt: st.settings?.timeFormat } : null;
}
const pastDueText = (title, person, time, fmt, url = null) => ({ title: `⏰ ${title}`.slice(0, 160), body: `Late · ${person ? person + ' · ' : ''}was due ${fmtTime(time, fmt || getState().settings?.timeFormat || '12')}`.slice(0, 240), ...(url ? { url } : {}) });

async function build() {
  const out = [];
  let incomplete = false; // keys or data this device lacks (yet): its list would be a partial copy, which must not replace the server's
  const today = todayKey();
  const gone = new Set();
  for (const w of watchList()) {
    if (w.scope === 'item' && w.src?.t === 'f' && F.model() && !F.itemById(w.src.itemId)) { gone.add(w.id); continue; }
    const e = curEpoch(w.kr);
    const keys = e === null ? null : await ringKeys(w.kr, e);
    if (!keys) { incomplete = true; continue; } // no keys on this device (yet): not sent, kept in the list
    const wk = normKinds(w.kinds), kd = wk.includes('done'), kp = wk.includes('pastdue');
    if (w.scope === 'item') {
      let ent = null;
      if (kp) {
        const it = await itemOf(w);
        if (!it) incomplete = true;
        const rule = it && ruleFor(it.kind, it.item, today);
        if (rule) ent = { id: w.id, keyring: w.kr, epoch: e, tag: await tagOf(keys, w.ref), scope: 'item', kinds: kd ? ['done', 'pastdue'] : ['pastdue'], parent: w.id, rule, plain: pastDueText(w.title || it.item.title || it.item.name || '', w.person || it.person, rule.time, it.fmt, linkOfSrc(w.src, 'today')), keys };
      }
      if (!ent && kd) ent = { id: w.id, keyring: w.kr, epoch: e, tag: await tagOf(keys, w.ref), scope: 'item', kinds: ['done'], parent: w.id };
      if (ent) out.push(ent);
    } else {
      const by = personBy(w);
      for (const what of ['habit', 'task']) {
        const kk = by[what];
        if (kk?.includes('done')) out.push({ id: `${w.id}${what === 'habit' ? 'h' : 't'}`, keyring: w.kr, epoch: e, tag: await tagOf(keys, '*' + what), scope: 'person', kinds: ['done'], parent: w.id });
      }
      if (!(by.habit?.includes('pastdue') || by.task?.includes('pastdue'))) continue;
      const prof = (await HH.tabProfiles().catch(() => [])).filter((p) => p.aid === w.aid);
      if (!prof.length) incomplete = true;
      for (const p of prof) {
        const st = p.data || {};
        const items = [...(by.task?.includes('pastdue') ? (st.tasks || []).map((x) => ['task', x]) : []), ...(by.habit?.includes('pastdue') ? (st.habits || []).map((x) => ['habit', x]) : [])];
        for (const [kind, x] of items) {
          const rule = ruleFor(kind, x, today);
          if (!rule) continue;
          const ref = `${p.pid}/${kind}/${x.id}`;
          out.push({ id: `${w.id.slice(0, 11)}_${(await sha22('x:' + ref)).slice(0, 20)}`, keyring: w.kr, epoch: e, tag: await tagOf(keys, ref), scope: 'item', kinds: ['pastdue'], rule, parent: w.id,
            plain: pastDueText(kind === 'task' ? x.title : x.name, w.person, rule.time, st.settings?.timeFormat, personalItemLink(p.aid, p.pid, kind, x.id, 'today')), keys });
        }
      }
    }
  }
  if (gone.size) { const kept = watchList().filter((w) => !gone.has(w.id)); S.setHhPref('watches', kept.length ? kept : null); emitChange(); }
  const auto = { incomplete: false, fmt: getState().settings?.timeFormat };
  out.push(...await autoEntries(today, auto));
  if (auto.incomplete) incomplete = true;
  const seen = new Set();
  const dedup = [];
  for (const x of out.sort((a, b) => (a.parent === a.id ? 0 : 1) - (b.parent === b.id ? 0 : 1))) {
    const key = `${x.keyring}|${x.tag}|${x.scope}`;
    if (x.scope === 'item' && !x.noDedup && seen.has(key) && x.kinds.length === 1 && x.kinds[0] === 'pastdue') continue;
    if (x.kinds.includes('pastdue')) seen.add(key);
    dedup.push(x);
  }
  const res = dedup.slice(0, MAX_ENTRIES);
  res.incomplete = incomplete;
  return res;
}
// ---------- household tasks (#169) ----------
const joinNames = (names) => (names.length <= 1 ? names[0] || '' : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
/**
 * Entries this device mirrors for household items it follows or is assigned (never kept in the watch list). Take turns
 * rules end after ROT_HORIZON days. `incomplete` is set on the returned list when keys are missing.
 */
export async function autoEntries(today, state) {
  const m = F.model();
  const out = [];
  if (!m) return out;
  const me = myAid(), owner = m.role === 'owner';
  for (const it of m.items.values()) {
    const e = F.itemById(it.id);
    const only = it.mode === 'only';
    const ref = only ? `fam/${m.hid}/item/${it.id}` : `item/${it.id}`;
    const kr = only ? it.who[0] : `hk:${m.hid}`;
    if (itemWatch(ref)) continue;
    const pref = F.followPref(it.id);
    const follows = F.following(e, m);
    const assigned = it.who.includes(me);
    const fk = normKinds(pref?.kinds);
    let wantDone = follows && fk.includes('done');
    let wantPast = follows && fk.includes('pastdue') && it.mode !== 'everyone' && !(only && assigned);
    if (only && assigned) wantPast = pref ? !!pref.on && fk.includes('pastdue') : true;
    const atDue = (rule) => (rule ? { ...rule, graceMin: ASSIGNEE_GRACE_MIN } : null);
    let rotTargets = [], everyTargets = [];
    if (it.mode === 'everyone') {
      // Each entry sits on that person's account keyring with the tag of `famx/<hid>/<id>`, which only their own check-off
      // posts, so one person's check-off cancels only their own.
      const prefPast = pref ? !!pref.on && fk.includes('pastdue') : null;
      const ownerFollows = owner && (pref ? prefPast : Array.isArray(it.followers) ? it.followers.includes(me) : true);
      everyTargets = ownerFollows ? it.who : assigned && (pref ? prefPast : true) ? [me] : [];
    } else if (it.mode === 'anyone') {
      // A follow choice wins: it must be on AND include Past due (F2); with none, the default applies.
      const prefPast = pref ? !!pref.on && fk.includes('pastdue') : null;
      const gets = assigned ? (pref ? prefPast : true) : owner && (pref ? prefPast : Array.isArray(it.followers) ? it.followers.includes(me) : true);
      if (gets) wantPast = true;
    } else if (it.mode === 'rotate') {
      const prefPast = pref ? !!pref.on && fk.includes('pastdue') : null;
      const ownerFollows = owner && (pref ? prefPast : Array.isArray(it.followers) ? it.followers.includes(me) : true);
      rotTargets = ownerFollows ? it.who : assigned && (pref ? prefPast : true) ? [me] : [];
      wantPast = rotTargets.length > 0;
    }
    if (everyTargets.length) {
      const title0 = (it.kind === 'task' ? it.fields.title : it.fields.name) || '';
      const pref0 = `famx/${m.hid}/${it.id}`;
      for (const aid of everyTargets) {
        if (aid === me && remindsAtDue(it)) continue;
        const days = F.doneDays(it.id, aid);
        const rule0 = pastRule(it, days, today, state);
        const rule = aid === me ? atDue(rule0) : rule0;
        if (!rule) continue;
        const ep = curEpoch(aid);
        const k2 = ep === null ? null : await ringKeys(aid, ep);
        if (!k2) continue;
        const rid = `a${(await sha22('ae:' + ref + ':' + aid)).slice(0, 21)}`;
        const name = F.personOf(aid)?.name || 'someone';
        out.push({ id: rid, keyring: aid, epoch: ep, tag: await tagOf(k2, pref0), scope: 'item', parent: rid, noDedup: true, kinds: ['pastdue'], rule, keys: k2,
          plain: aid === me ? pastDueText(title0, '', rule.time, state.fmt, familyItemLink(it.id, 'today')) : { title: `⏰ ${title0}`.slice(0, 160), body: `${title0} has not been completed by ${name}`.slice(0, 240), url: familyItemLink(it.id, 'today') } });
      }
    }
    if (!wantDone && !wantPast) continue;
    const e0 = curEpoch(kr);
    const keys = e0 === null ? null : await ringKeys(kr, e0);
    if (!keys) continue; // no keys for this one (yet): skip it alone, never hold back the whole list (F4)
    const id = `a${(await sha22('a:' + ref)).slice(0, 21)}`;
    const base = { id, keyring: kr, epoch: e0, tag: await tagOf(keys, ref), scope: 'item', parent: id };
    let ent = null;
    const title = (it.kind === 'task' ? it.fields.title : it.fields.name) || '';
    if (wantPast && it.mode === 'rotate') {
      const days = F.doneDays(it.id);
      const rule0 = ruleFor('task', { ...it.fields, done: days.length > 0, doneDates: Object.fromEntries(days.map((d) => [d, true])) }, today);
      if (rule0) {
        const far = addDays(today, ROT_HORIZON), until = rule0.until && rule0.until < far ? rule0.until : far;
        let first = true;
        for (const aid of rotTargets) {
          const skip = [];
          for (let d = addDays(today, -1); d <= until; d = addDays(d, 1)) if (F.turnOf(m, it, d) !== aid) skip.push(d);
          const rule = { ...rule0, skipDates: [...new Set([...rule0.skipDates, ...skip])].sort().slice(-400), until, ...(aid === me ? { graceMin: ASSIGNEE_GRACE_MIN } : {}) };
          const name = F.personOf(aid)?.name || 'someone';
          const rid = `a${(await sha22('a:' + ref + ':' + aid)).slice(0, 21)}`;
          if (aid === me && remindsAtDue(it)) {
            if (wantDone && first) { out.push({ ...base, id: rid, parent: rid, noDedup: true, kinds: ['done'] }); first = false; }
            continue;
          }
          out.push({ ...base, id: rid, parent: rid, noDedup: true, kinds: wantDone && first ? ['done', 'pastdue'] : ['pastdue'], rule, keys,
            plain: { title: `⏰ ${title}`.slice(0, 160), body: `${title} has not been completed by ${name}`.slice(0, 240), url: familyItemLink(it.id, 'today') } });
          first = false;
        }
        continue;
      }
    } else if (wantPast) {
      const rule0 = pastRule(it, F.doneDays(it.id), today, state);
      const rule = !assigned ? rule0 : remindsAtDue(it) ? null : atDue(rule0);
      if (rule) {
        const names = only && assigned ? '' : joinNames(it.who.map((a) => F.personOf(a)?.name).filter(Boolean));
        const plain = it.mode === 'anyone'
          ? { title: `⏰ ${title}`.slice(0, 160), body: `${title} has not been completed by ${names}`.slice(0, 240), url: familyItemLink(it.id, 'today') }
          : { ...pastDueText(title, names, rule.time, state.fmt, familyItemLink(it.id, 'today')) };
        ent = { ...base, kinds: wantDone ? ['done', 'pastdue'] : ['pastdue'], rule, plain, keys };
      }
    }
    if (!ent && wantDone) ent = { ...base, kinds: ['done'] };
    if (ent) out.push(ent);
  }
  return out;
}
function pastRule(it, days, today, state) {
  const done = Object.fromEntries(days.map((d) => [d, true]));
  if (it.kind === 'task') return ruleFor('task', { ...it.fields, done: days.length > 0, doneDates: done }, today);
  const perWeek = it.fields.schedule?.type === 'perWeek';
  return ruleFor('habit', perWeek ? it.fields : { ...it.fields, missed: { ...(it.fields.missed || {}), ...done } }, today, { done: days, weekStart: weekStartDay() });
}
const sigOf = (list, tz) => JSON.stringify([tz, list.map((x) => [x.id, x.keyring, x.epoch, x.tag, x.scope, x.kinds, x.rule || null, x.plain || null])]);
const hashStr = (t) => { let h = 0; for (let i = 0; i < t.length; i++) h = (Math.imul(31, h) + t.charCodeAt(i)) | 0; return String(h); };

// ---------- mirror ----------
let timer = null, running = null;
export function scheduleSync(delay = 4000) {
  clearTimeout(timer);
  timer = setTimeout(() => { sync().catch(() => {}); }, delay);
}
const readSent = () => { try { return JSON.parse(localStorage.getItem(SENT_KEY) || 'null'); } catch { return null; } };
const writeSent = (v) => { try { if (v) localStorage.setItem(SENT_KEY, JSON.stringify(v)); else localStorage.removeItem(SENT_KEY); } catch { /* ignore */ } };
/** → 'sent' | 'same' | 'skip' | 'offline' | 'incomplete'. */
export async function sync({ force = false } = {}) {
  if (running) return running;
  running = (async () => {
    if (!available()) return 'skip';
    const aid = myAid();
    const prev = readSent();
    const list = await build();
    // A list that lacks keys or data this device doesn't have yet is not sent (the PUT replaces everything): the last one stays.
    if (list.incomplete) return 'incomplete';
    if (!list.length && (!prev || prev.aid !== aid)) return 'same';
    const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } })();
    const sig = hashStr(sigOf(list, tz));
    if (!force && prev && prev.aid === aid && prev.sig === sig && Date.now() - prev.at < RESEND_MS) return 'same';
    let entries = list;
    for (let attempt = 0; attempt < 2; attempt++) {
      const watches = [];
      for (const x of entries) {
        const w = { id: x.id, keyring: x.keyring, epoch: x.epoch, tag: x.tag, scope: x.scope, kinds: x.kinds };
        if (x.rule) { w.rule = x.rule; w.enc = await seal(null, x.id, x.plain); }
        watches.push(w);
      }
      try {
        await I().authed('PUT', '/api/household/watches', { tz, watches });
        writeSent({ aid, sig, at: Date.now() });
        return 'sent';
      } catch (e) {
        if (e?.status === 0) return 'offline';
        const ids = e?.data?.code === 'NOT_ENTITLED' || e?.code === 'NOT_ENTITLED' ? e?.data?.ids : null;
        if (attempt === 0 && Array.isArray(ids) && ids.length) {
          // Something is watched that this account can't read any more (left, demoted, keys): drop those and send the rest.
          const bad = new Set(entries.filter((x) => ids.includes(x.id)).map((x) => x.parent));
          const kept = watchList().filter((w) => !bad.has(w.id));
          if (kept.length !== watchList().length) S.setHhPref('watches', kept.length ? kept : null);
          entries = entries.filter((x) => !bad.has(x.parent));
          continue;
        }
        throw e;
      }
    }
    return 'skip';
  })().finally(() => { running = null; });
  return running;
}

// ---------- push device ----------
async function linkDevice() { if (available()) await link(myAid()); } // js/noticeLink.js

// ---------- done ----------
const readOut = () => { try { const v = JSON.parse(localStorage.getItem(OUT_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const writeOut = (v) => { try { if (v.length) localStorage.setItem(OUT_KEY, JSON.stringify(v.slice(-20))); else localStorage.removeItem(OUT_KEY); } catch { /* ignore */ } };
async function post(d) {
  if (!available()) return 'skip';
  const id = rnd22(); // shared by the item event and the person event: both notifications carry the same tag, so a watcher of both sees one
  let res = await postOne(d.keyring, d.ref, d.person ? d.pkind || null : null, d, id);
  if (d.also && d.also !== d.keyring) {
    try { const r2 = await postOne(d.also, d.alsoRef || null, d.pkind || null, d, id); if (r2 === 'sent') res = 'sent'; } catch (e) { if (e?.status === 0) throw e; }
  }
  return res;
}
async function postOne(keyring, ref, pkind, d, id) {
  const epoch = curEpoch(keyring);
  if (epoch === null) return 'skip';
  const keys = await ringKeys(keyring, epoch);
  if (!keys) return 'skip';
  const w = await I().authed('GET', `/api/household/watched?keyring=${encodeURIComponent(keyring)}`);
  const watched = new Set(Array.isArray(w.tags) ? w.tags : []);
  const tags = [];
  if (ref) tags.push(await tagOf(keys, ref));
  if (pkind) tags.push(await tagOf(keys, '*' + pkind));
  if (!tags.some((t) => watched.has(t))) return 'none';
  await I().authed('POST', '/api/household/events', { events: [{ keyring, epoch, tags, date: d.date, id, enc: await seal(null, id, d.text) }] });
  return 'sent';
}
async function deliver(d) {
  try { await post(d); } catch (e) {
    if (e?.status === 0) writeOut([...readOut(), d]); // offline: later (it keeps its time), within a day
    // anything else: a notification is time-bound, not retried
  }
}
// Upload first: a completion is told only after the sync cycle that carries the check-off has finished, so a watcher
// never opens the app to an item that isn't done yet. A household check-off is already on the server: told at once.
function queueDone(d, stored) {
  if (stored) { deliver({ ...d, at: Date.now() }).catch(() => {}); return; }
  writeOut([...readOut(), { ...d, at: Date.now() }]);
  setTimeout(() => S.scheduleSync(0), 0);
}
export async function flushOutbox(before = 0) {
  const all = readOut().filter((d) => Date.now() - d.at < 86400000);
  const list = all.filter((d) => d.at < before);
  writeOut(all.filter((d) => d.at >= before)); // taken out before sending: a second flush never sends one twice
  for (const d of list) await deliver(d);
}
// ---------- taps ----------
// The url travels inside the notice text. The service worker uses it
// only when it is a same-scope relative "#open/…" hash (forms: docs/sync/households-2x.md).
const uc = encodeURIComponent;
export const ownItemLink = (kind, pid, id, date) => `#open/${kind}/${uc(pid)}/${uc(id)}/${date}`;
export const personalItemLink = (aid, pid, kind, id, date) => `#open/hh/${uc(aid)}/${uc(pid)}/${kind}/${uc(id)}/${date}`;
export const familyItemLink = (id, date) => `#open/hhf/${uc(id)}/${date}`;
export function linkOfSrc(src, date) {
  if (!src) return null;
  return src.t === 'f' ? familyItemLink(src.itemId, date) : personalItemLink(src.aid, src.pid, src.kind, src.itemId, date);
}

/** Days back whose check-offs are told: the server takes event dates up to 3 days old. */
const DONE_BACK = 2;
const dayWords = (k) => fmt(k, { weekday: 'short', month: 'short', day: 'numeric' });
/** forDay: the day the check-off counts for; an earlier day is named in the notice (Mick, 2026-12-21). */
export function itemDone({ keyring, ref, person, kind = 'task', also, alsoRef, name, title, url, by, date = todayKey(), forDay = date, stored = false }) {
  if (!available()) return;
  const late = isValidKey(forDay) && forDay < todayKey() ? dayWords(forDay) : '';
  const body = by && name ? `${by} checked off ${title || 'it'} for ${name}${late ? ` (for ${late})` : ''}` : `Completed${name ? ` by ${name}` : ''}${late ? ` for ${late}` : ''}`;
  const text = { title: `✓ ${title || 'An item'}`.slice(0, 160), body: body.slice(0, 240) };
  if (url) text.url = url;
  queueDone({ keyring, ref, person: !!person, pkind: person || also ? (kind === 'habit' ? 'habit' : 'task') : null, also: also || null, alsoRef: alsoRef || null, date, text }, stored);
}

let prevDone = null;
// A task finished late counts today but names its due day; a late copy of a repeating task is told under the original's
// ref so its followers hear of it. Habits can be checked off on earlier days, so those days are compared too.
function doneRefs(st, pid) {
  const k = todayKey(), oldest = addDays(k, -DONE_BACK);
  const out = new Map();
  for (const t of tasksOn(st, k)) {
    if (t.archived || !isTaskDone(t, k)) continue;
    const day = lateFrom(t, k) || k;
    const of = t.lateOf && day >= oldest ? t.lateOf.id : t.id;
    out.set(`${pid}/task/${t.id}`, { kind: 'task', id: t.id, ref: `${pid}/task/${of}`, title: t.title, day, date: day >= oldest ? day : k, linkDay: k });
  }
  const habits = activeHabits(st).filter((hb) => !isNoGoal(hb));
  for (let d = k; d >= oldest; d = addDays(d, -1)) for (const hb of habits) if (habitDone(st, hb, d)) out.set(`${pid}/habit/${hb.id}/${d}`, { kind: 'habit', id: hb.id, ref: `${pid}/habit/${hb.id}`, title: hb.name, day: d, date: d, linkDay: d });
  return out;
}
function onStore(st, info = {}) {
  const ex = getExternal();
  const aid = ex ? ex.aid : myAid();
  const pid = ex ? ex.pid : getActiveProfile()?.id;
  if (!pid) { prevDone = null; return; }
  const key = `${ex ? ex.aid : 'own'}/${pid}/${todayKey()}`;
  const cur = doneRefs(st, pid);
  const was = prevDone;
  prevDone = { key, refs: cur };
  if (!was || was.key !== key || Object.keys(info).length) return;
  if (!aid || !available()) return;
  const person = F.personOf(aid)?.name || '';
  for (const [key, x] of cur) if (!was.refs.has(key)) itemDone({ keyring: aid, ref: x.ref, person: true, kind: x.kind, name: person, title: x.title, url: personalItemLink(aid, pid, x.kind, x.id, x.linkDay), date: x.date, forDay: x.day });
}
F.onFamilyDone((e, forAid, { asThem = false } = {}) => {
  const m = F.model();
  if (!m) return;
  const only = e.mode === 'only';
  const aid = only ? e.who[0] : forAid || m.me;
  itemDone({ keyring: only ? e.who[0] : `hk:${m.hid}`, kind: e.kind, also: only ? null : aid, alsoRef: only ? null : `famx/${m.hid}/${e.id}`, ref: only ? `fam/${m.hid}/item/${e.id}` : `item/${e.id}`, person: only, name: F.personOf(aid)?.name || '', by: aid !== m.me && !asThem ? F.personOf(m.me)?.name || 'An owner' : null, title: (e.kind === 'task' ? e.item.title : e.item.name) || '', url: familyItemLink(e.id, e.date), date: e.date, stored: true });
});

// ---------- nudge ----------
export async function nudge(aid, name, item = null, { force = false } = {}) {
  if (!available() || !isOwner()) throw new WatchError('NOT_OWNER', 'Only owners can nudge.');
  const me = F.personOf(myAid())?.name || 'Someone';
  const text = { title: `${me} nudged you`.slice(0, 160), body: item && item.title ? String(item.title).slice(0, 240) : 'Open ToozDaily' };
  if (item && item.url) text.url = item.url;
  // The server sees only a hash of the item, enough to ask before a second nudge about it within 2 minutes.
  const hid = F.model()?.hid;
  const extra = item && item.id && hid ? { tag: await sha22(`nudge|${hid}|${item.id}`), ...(force ? { force: true } : {}) } : null;
  return sendPush(aid, name, text, '/api/household/nudge', extra);
}
async function sendPush(aid, name, text, route = '/api/household/nudge', extra = null, forcedId = null, ring = null) {
  const e = curEpoch(ring || aid);
  const keys = e === null ? null : await ringKeys(ring || aid, e);
  if (!keys) throw new WatchError('NO_KEYS', 'This device doesn’t hold the keys for that yet. Sync once and try again.');
  const id = forcedId || rnd22();
  const enc = await seal(null, id, text);
  const post = (r) => I().authed('POST', r, { to: aid, epoch: e, id, enc, ...(ring ? { keyring: ring } : {}), ...(extra || {}) });
  try {
    let res;
    // older server (before 1.13.0): no assign route
    try { res = await post(route); } catch (err) { if (route === '/api/household/assign' && err?.status === 404 && !err?.code) res = await post('/api/household/nudge'); else throw err; }
    return { delivered: res.delivered || 0, id };
  } catch (err) {
    if (err?.code === 'RECENT') { const w = new WatchError('RECENT', `${name || 'They'} was just nudged about this.`); w.by = err.data?.by || null; throw w; }
    if (err?.code === 'MUTED') throw new WatchError('MUTED', `${name || 'They'} turned nudges off.`);
    if (err?.code === 'ASSIGN_LIMIT') throw new WatchError('LIMIT', /today/.test(err.message || '') ? `${name || 'They'} already got a lot of assignment notices today.` : `Too many assignment notices to ${name || 'them'} this hour. Try again later.`);
    if (err?.code === 'THANKS_LIMIT') throw new WatchError('LIMIT', 'You’ve sent a lot of notices to them lately. Try again later.');
    if (err?.code === 'NOT_IN_HOUSEHOLD') throw new WatchError('FAILED', `${name || 'They'} isn’t in the household any more.`);
    if (err?.status === 404 && route === '/api/household/thanks') throw new WatchError('UNAVAILABLE', 'The server doesn’t support this yet.');
    if (err?.code === 'NUDGE_LIMIT') throw new WatchError('LIMIT', err.status === 429 && /today/.test(err.message) ? `${name || 'They'} ${name ? 'has' : 'have'} been nudged enough for today.` : `You nudged ${name || 'them'} a few times already. Try again in an hour.`);
    if (err?.code === 'EPOCH') throw new WatchError('EPOCH', 'The keys just changed. Sync once and try again.');
    if (err?.status === 0) throw new WatchError('OFFLINE', 'You’re offline.');
    throw new WatchError('FAILED', S.plainError(err));
  }
}

// ---------- assigned you (#169) ----------
export async function assignPush(items) {
  const out = [];
  const list = (Array.isArray(items) ? items : [items]).filter((x) => x && x.who?.length);
  if (!available() || !isOwner() || !list.length) return out;
  await S.syncNow().catch(() => false);
  const me = F.personOf(myAid())?.name || 'Someone';
  let failed = null;
  for (const it of list) for (const aid of new Set(it.who)) {
    if (aid === myAid()) continue;
    const text = { title: `${me} assigned you`.slice(0, 160), body: String(it.title || 'a task').slice(0, 240), url: familyItemLink(it.id, 'today') };
    try {
      const r = await sendPush(aid, F.personOf(aid)?.name || '', text, '/api/household/assign');
      out.push({ aid, id: it.id, status: r.delivered ? 'sent' : 'quiet' });
    } catch (e) {
      out.push({ aid, id: it.id, status: 'failed', message: e?.message || '' });
      failed = failed || { aid, e };
    }
  }
  if (failed && failed.e?.code !== 'OFFLINE' && !document.querySelector('#toasts .toast-action')) {
    const name = F.personOf(failed.aid)?.name || 'them';
    toast(`Couldn’t notify ${name}${failed.e?.code === 'LIMIT' ? (/today/.test(failed.e.message || '') ? ' (too many notices today)' : ' (too many notices this hour)') : ''}`, { force: true });
  }
  return out;
}
F.onFamilyAssigned((a) => { assignPush([a]).catch(() => {}); });

/** One notice through the thanks route: `kind` 'dofor', 'thanks' or 'ask'. The sender is proven only by the server (`hh.from`). */
export async function sendNotice(aid, name, kind, text) {
  if (!available() || !F.model()) throw new WatchError('UNAVAILABLE', 'Notices aren’t available right now.');
  const id = rnd22();
  const r = await sendPush(aid, name, typeof text === 'function' ? text(id) : text, '/api/household/thanks', { kind }, id, `hk:${F.model().hid}`); // sealed under the HOUSEHOLD keyring: a member holds no other member's own keys
  return { delivered: r.delivered, id };
}

/** status 'recent' (with `by`, who nudged) when someone nudged that person about this item under 2 minutes ago. */
export async function nudgeMany(people, item = null, opts = {}) {
  const out = [];
  for (const p of people) {
    try { const r = await nudge(p.aid, p.name, item && { id: item.id, title: item.title, url: typeof item.url === 'function' ? item.url(p.aid) : item.url }, opts); out.push({ aid: p.aid, name: p.name, status: r.delivered ? 'sent' : 'quiet' }); } catch (e) { out.push({ aid: p.aid, name: p.name, ...(e?.code === 'RECENT' ? { status: 'recent', by: e.by } : { status: 'failed', message: e?.message || 'That didn’t work.' }) }); }
  }
  return out;
}

// ---------- who watches me ----------
export async function whoWatches() {
  if (!available()) return { watchers: [], muteNudges: false };
  const r = await I().authed('GET', '/api/household/watchers');
  return { watchers: Array.isArray(r.watchers) ? r.watchers : [], muteNudges: !!r.muteNudges };
}
export async function setMuteNudges(mute) { return !!(await I().authed('POST', '/api/household/nudge/mute', { mute: !!mute })).muteNudges; }
export function watcherLine(w) {
  const name = w.displayName || w.username;
  const parts = [];
  if (w.person) parts.push('you');
  if (w.items) parts.push(`${w.items} of your ${w.items === 1 ? 'item' : 'items'}`);
  return `${name} watches ${parts.join(' and ') || 'your items'}`;
}

// ---------- worker names ----------
export async function publishNames() {
  try {
    const names = {};
    for (const p of F.model()?.people?.values() || []) if (p.aid && p.name) names[p.aid] = String(p.name).slice(0, 60);
    if (Object.keys(names).length && JSON.stringify(names) !== JSON.stringify(await householdNames())) await setHouseholdNames(names);
  } catch { /* ignore */ }
}

// ---------- Follow ----------
export function migrateItemWatches() {
  const m = F.model();
  if (!m) return 0;
  const keep = [];
  let n = 0;
  for (const w of watchList()) {
    if (w.scope === 'item' && w.src?.t === 'f' && typeof w.src.itemId === 'string' && m.items.has(w.src.itemId)) {
      // An Everyone item has no past due (nobody can be late for all): a follow of it holds done only.
      const kinds = m.items.get(w.src.itemId).mode === 'everyone' ? ['done'] : normKinds(w.kinds);
      if (!F.followPref(w.src.itemId)?.on) F.setFollow(w.src.itemId, true, kinds.length === 2 ? null : kinds);
      n++;
      continue;
    }
    keep.push(w);
  }
  if (n) saveList(keep);
  return n;
}

// ---------- start ----------
let started = false;
export function initWatch() {
  if (started) return;
  started = true;
  subscribe((st, info) => { try { onStore(st, info); } catch { /* never blocks an edit */ } });
  try { onStore(getState(), { seed: true }); } catch { /* ignore */ }
  const tick = () => {
    refreshApi().then(() => {
      publishNames().catch(() => {});
      try { migrateItemWatches(); } catch { /* retried at the next sync */ }
      if (!available()) return;
      linkDevice().catch(() => {});
      scheduleSync(2500);
    });
  };
  let tickTimer = null;
  S.onSyncChange(() => { clearTimeout(tickTimer); tickTimer = setTimeout(tick, 1200); });
  HH.onChange(() => { scheduleSync(2500); publishNames().catch(() => {}); });
  HH.onFamilyChange(() => { try { migrateItemWatches(); } catch { /* ignore */ } });
  window.addEventListener('online', () => { scheduleSync(1000); });
  S.onSyncCycle((r) => { if (r?.ok && r.startedAt) flushOutbox(r.startedAt).catch(() => {}); });
  setTimeout(tick, 1500);
}
// Tests and tools.
export const _test = { post, build, ruleFor, tagOf, seal, curEpoch, ringKeys, flushOutbox, publishNames, sendPush };
