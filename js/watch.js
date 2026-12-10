// Households stage 4b: Watch (an item, or a whole person), "done" / "past due" notifications and Nudge
// (BACKLOG #149; SYNC.md › Households › Stage 4 and "Stage 4b as built"; server/src/watch.js).
//
// The watch list is the account-private record `acct/hh/watches` (js/sync.js; latest edit wins across the watcher's devices):
//   item:   { id, scope: 'item',   ref, kr, src, title, person, kinds: ['done','pastdue'], at }
//           src = { t: 'p', aid, pid, kind: 'task'|'habit', itemId } (a person's task / habit) or { t: 'f', itemId } (a family item)
//   person: { id, scope: 'person', aid, kr: aid, person, kinds: [union], by: { habit: kinds|null, task: kinds|null }, at }
//           (#169: Follow habits / Follow tasks, each with its own Done / Past due / Both; no `by` = both, with `kinds`)
// Household tasks: the owners listed in the item's `followers`, and anyone who followed it in its details (the account-private
// record `acct/hh/follow`, js/family.js `following`), watch it through AUTOMATIC entries built here (`autoEntries`): never in the list.
// An Anyone task also tells every assigned person and the following owners when it's past due ("<task> has not been completed by …").
// Any of the watcher's devices mirrors it to the server (`PUT /api/household/watches`, full replace) as OPAQUE entries:
//   tag = b64url(HMAC(watchKey of the item's keyring at its current epoch, "w:" + ref))  ("w:*" = the person)
// A person watch is expanded here into one past-due entry per timed item of that person's profile. The text of a past-due
// notification is made here too (AES-GCM under the keyring's notifyKey, aad = watch id). The server never sees names.
//
// Done: when an item is completed (own check-offs through the store, an owner's check-off for someone, a family item), the
// device asks which tags are watched on that keyring and, when this one is, posts the event (tags + encrypted text).
// Nudge (owners only): `POST /api/household/nudge`, text under the RECIPIENT's account keyring notifyKey.
// Service worker: the notifyKeys this device holds are kept in IndexedDB `dailyTracker-push › kv › hh` (js/pushKey.js).
import * as S from './sync.js';
import * as C from './syncCrypto.js';
import * as HH from './household.js';
import * as F from './family.js';
import { getState, getExternal, getActiveProfile, readProfileState, subscribe } from './store.js';
import { todayKey, addDays, fmtTime, isValidKey, startOfWeek } from './dates.js';
import { tasksOn, isTaskDone, activeHabits, habitDone, isNoGoal } from './logic.js';
import { setHouseholdKeys, householdKeys, takeHouseholdUnreadable, setHouseholdNames, householdNames } from './pushKey.js';
import { pushEnabled, accountToken } from './push.js';
import { toast } from './ui.js';
import './familyRemind.js'; // registers the household reminders with js/push.js and js/notify.js (#169)

const I = () => S.hhInternals;
const te = new TextEncoder();
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const MAX_ENTRIES = 200;
const GRACE_MIN = 15;
const ROT_HORIZON = 35; // days ahead a Take turns past-due rule is valid (re-sent every day the app is open)
const RESEND_MS = 12 * 3600000;
const OUT_KEY = 'dailyTracker:watchOut';
const SENT_KEY = 'dailyTracker:watchSent';
const LINK_KEY = 'dailyTracker:watchDevice';

export class WatchError extends Error { constructor(code, message) { super(message); this.code = code; } }

// ---------- availability ----------
let apiOk = false;
async function refreshApi() { if (!I().readState().token) { apiOk = false; return false; } try { apiOk = !!(await I().householdWatchApi()); } catch { apiOk = false; } return apiOk; }
/** Does this device offer Watch and Nudge? (a household with the 1.11.0 server, signed in) */
export const available = () => apiOk && !!F.model() && !!I().readState().token;
const myAid = () => I().readState().accountId || null;
const isOwner = () => F.model()?.role === 'owner';

// ---------- keys ----------
export function curEpoch(kr) {
  const s = I().readState();
  const info = (s.hhView?.keyrings || []).find((k) => k.id === kr);
  if (info && Number.isSafeInteger(info.epoch)) return info.epoch;
  return kr === s.accountId ? s.hh?.maxSeen?.[s.accountId] || 0 : null;
}
/** { notifyKey, watchKey } of keyring `kr` at epoch `e`, or null when this device doesn't hold them. */
export async function ringKeys(kr, e) {
  const keys = await I().getKeys();
  if (!keys) return null;
  const k = kr === keys.accountId ? await I().epochKeysOf(keys, e) : (await C.loadKeyring(kr))?.epochs?.[e] || null;
  return k?.notifyKey && k?.watchKey ? k : null;
}
const concat = (a, b) => { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; };
/** The watch tag of `ref` ("*habit" / "*task" = a whole person's habits / tasks, #169) under keys `k`. */
export async function tagOf(k, ref) { return C.b64u(new Uint8Array(await crypto.subtle.sign('HMAC', k.watchKey, te.encode('w:' + ref)))); }
/** b64url(iv ‖ AES-GCM(JSON)) with aad = id (the service worker reads it with the same key). */
export async function seal(notifyKey, id, obj) {
  const iv = C.randomBytes(12);
  return C.b64u(concat(iv, new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(String(id)) }, notifyKey, te.encode(JSON.stringify(obj))))));
}
/**
 * 2.1 (#172 item 15): open a household push the service worker couldn't read ({ kr, e, id, enc, kind, from }, kept in its history entry)
 * with this page's keys. → { title, body, url } as the worker would have shown it (thanks / dofor titled with the server-proven sender
 * `from`), or null when this device still doesn't hold the key.
 */
export async function openSealed(hh) {
  try {
    if (!hh || typeof hh.kr !== 'string' || !Number.isSafeInteger(hh.e) || typeof hh.enc !== 'string' || typeof hh.id !== 'string') return null;
    const k = await ringKeys(hh.kr, hh.e).catch(() => null);
    if (!k) return null;
    const raw = C.unb64u(hh.enc);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12), additionalData: te.encode(String(hh.id)) }, k.notifyKey, raw.slice(12));
    const o = JSON.parse(new TextDecoder().decode(pt));
    let title = String(o.title || '').slice(0, 160);
    let body = String(o.body || '').slice(0, 240);
    // A done note without a name (the doer's name wasn't known on their device): the server-proven poster (#172 item 18).
    if (hh.kind === 'done' && (!body || body === 'Completed') && typeof hh.from === 'string' && F.personOf(hh.from)?.name) body = `Completed by ${F.personOf(hh.from).name}`.slice(0, 240);
    const url = typeof o.url === 'string' && /^#open\/[A-Za-z0-9._~%!*'()\/-]{1,400}$/.test(o.url) && !o.url.includes('..') ? o.url : '';
    if (hh.kind === 'thanks' || hh.kind === 'dofor') {
      const who = (typeof hh.from === 'string' && F.personOf(hh.from)?.name) || 'Someone';
      title = (hh.kind === 'thanks' ? `${who}: ${title || 'Thank you!'}` : `${who} did ${title || 'a task'} for you`).slice(0, 160);
    }
    return { title, body, url };
  } catch { return null; }
}
const sha22 = async (text) => C.b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(text)))).slice(0, 22);
const rnd22 = () => C.b64u(C.randomBytes(16));

// ---------- the list ----------
/** A watch's kinds as a clean list: 'done', 'pastdue' or both (anything else = both, the default). */
export const normKinds = (k) => {
  const a = Array.isArray(k) ? ['done', 'pastdue'].filter((x) => k.includes(x)) : [];
  return a.length ? a : ['done', 'pastdue'];
};
/** "Done", "Past due" or "Done and past due". */
export const kindsLabel = (k) => { const n = normKinds(k); return n.length === 2 ? 'Done and past due' : n[0] === 'done' ? 'Done' : 'Past due'; };
export const watchList = () => S.getHhPrefs().watches || [];
export const itemWatch = (ref) => watchList().find((w) => w.scope === 'item' && w.ref === ref) || null;
export const personWatch = (aid) => watchList().find((w) => w.scope === 'person' && w.aid === aid) || null;
/** What a person watch follows: { habit: kinds|null, task: kinds|null } (a watch made before #169 follows both with its `kinds`). */
export function personBy(w) {
  if (!w) return { habit: null, task: null };
  const ok = (k) => (Array.isArray(k) && k.length ? normKinds(k) : null);
  if (w.by && typeof w.by === 'object') return { habit: ok(w.by.habit), task: ok(w.by.task) };
  const k = normKinds(w.kinds);
  return { habit: k, task: k };
}
const unionKinds = (by) => normKinds([...(by.habit || []), ...(by.task || [])]);
/** Follow (or stop following) a person's habits or tasks: `what` 'habit' | 'task', `kinds` null = off. → 'on' | 'off'. Rejects WatchError. */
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
/** fn() runs when the watch list changes (to redraw rows). */
export function onWatchChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emitChange() { listeners.forEach((fn) => { try { fn(); } catch { /* ignore */ } }); }

/**
 * What a Household-tab row (householdTab.js `dayRows`) can be watched as: { ref, kr, src, title, person } or null.
 * Personal rows: keyring = the person's account; family rows: the household key, or (an Only item) the person's account.
 */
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
/** Watch (or stop watching) one item. → 'on' | 'off'. Rejects WatchError. */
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
/** Watch (or stop watching) a whole person (their own profile, never yourself). → 'on' | 'off'. */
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
/** Stop watching one item by its ref (Settings › Reminders › Household notifications). → true when it was watched. */
export function unwatchItem(ref) {
  const list = watchList().filter((w) => !(w.scope === 'item' && w.ref === ref));
  if (list.length === watchList().length) return false;
  saveList(list);
  return true;
}
/** Change what an existing watch (an item `ref`, or a person: pass `{ aid }`) tells you: 'done', 'pastdue' or both. → true when it changed. */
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
/** Follow (on, with `kinds` 'done' / 'pastdue' / both) or stop following a household item in its details (#169). */
export function followItem(id, on, kinds = null) {
  F.setFollow(id, on, kinds);
  scheduleSync(0);
  emitChange();
}
/** Can this row ever be past due (a time of day and a schedule that maps)? */
export async function canBePastDue(r) {
  const t = targetOfRow(r);
  if (!t) return false;
  const it = await itemOf({ src: t.src, person: t.person });
  return !!(it && ruleFor(it.kind, it.item, todayKey()));
}
/** The note shown after turning a watch on (only when the notification won't reach a closed app). */
export const onNote = () => pushNote();

// ---------- past-due rules ----------
const RECUR_OK = new Set(['daily', 'weekdays', 'weekly', 'monthly', 'interval']);
const near = (keys, from) => [...new Set(keys)].filter((k) => isValidKey(k) && k >= from).sort().slice(-400);
/**
 * The past-due rule of a task or habit (a profile's, or a family item's fields): { time, graceMin, recur, date?, exceptions,
 * skipDates } in the reminder-rule shape the server validates and schedules (server/src/recur.js); null when it has no time of
 * day or a schedule that doesn't map (weekly "X per week", no goal, archived).
 */
export function ruleFor(kind, x, today = todayKey(), opt = {}) {
  const from = addDays(today, -1);
  if (!x) return null;
  if (kind === 'task') {
    if (x.archived || typeof x.time !== 'string' || !isValidKey(x.date)) return null;
    const type = RECUR_OK.has(x.recur?.type) ? x.recur.type : 'none';
    if (type === 'none') {
      if (x.done || x.date < from || x.missedDates?.[x.date]) return null;
      return { time: x.time, graceMin: GRACE_MIN, recur: { type: 'none' }, date: x.date, exceptions: [], skipDates: [] };
    }
    const recur = { type, start: x.date, ...(type === 'weekly' ? { days: [...(x.recur.days || [])] } : {}), ...(type === 'interval' ? { interval: Math.max(1, x.recur.interval || 1) } : {}) };
    return { time: x.time, graceMin: GRACE_MIN, recur, exceptions: near(x.exceptions || [], from), skipDates: near([...Object.keys(x.doneDates || {}).filter((k) => x.doneDates[k]), ...Object.keys(x.missedDates || {})], from) };
  }
  if (x.archived || isNoGoal(x) || typeof x.target !== 'string') return null;
  const type = x.schedule?.type;
  const start = isValidKey(x.createdAt) && x.createdAt < today ? x.createdAt : today;
  let recur;
  if (type === 'daily') recur = { type: 'daily', start };
  else if (type === 'days' && (x.schedule.days || []).length) recur = { type: 'weekly', start, days: [...x.schedule.days] };
  else if (type === 'perWeek' && Array.isArray(opt.done)) {
    // "X / week" (2.4.0; household habits, where the completions are known: `opt.done` = the day keys): past due at its time on the
    // last day of the week when the week's goal isn't met. Weeks already at the goal skip that day.
    const ws = Number.isInteger(opt.weekStart) ? opt.weekStart : 1, times = Math.max(1, x.schedule.times || 1);
    const skip = [];
    for (let w = startOfWeek(from, ws); w <= addDays(today, 21); w = addDays(w, 7)) {
      const end = addDays(w, 6);
      if (opt.done.filter((k) => k >= w && k <= end).length >= times) skip.push(end);
    }
    return { time: x.target, graceMin: GRACE_MIN, recur: { type: 'weekly', start, days: [(ws + 6) % 7] }, exceptions: [], skipDates: near([...skip, ...Object.keys(x.missed || {})], from) };
  }
  else return null;
  return { time: x.target, graceMin: GRACE_MIN, recur, exceptions: [], skipDates: near(Object.keys(x.missed || {}), from) };
}

/** The data of an item a watch refers to: { kind, item, person } or null (not on this device any more). */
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
const pastDueText = (title, person, time, fmt, url = null) => ({ title: `⏰ ${title}`.slice(0, 160), body: `Past due · ${person ? person + ' · ' : ''}was due ${fmtTime(time, fmt || getState().settings?.timeFormat || '12')}`.slice(0, 240), ...(url ? { url } : {}) });

/** Everything the server should hold for the current watch list (entries are plain here; `plain` is sealed on send). */
async function build() {
  const out = [];
  let incomplete = false; // keys or data this device lacks (yet): its list would be a partial copy, which must not replace the server's
  const today = todayKey();
  const gone = new Set(); // watches of household items that no longer exist (the model is loaded): dropped from the list (F4)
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
        if (!it) incomplete = true; // not pulled to this device (yet), or gone
        const rule = it && ruleFor(it.kind, it.item, today);
        if (rule) ent = { id: w.id, keyring: w.kr, epoch: e, tag: await tagOf(keys, w.ref), scope: 'item', kinds: kd ? ['done', 'pastdue'] : ['pastdue'], parent: w.id, rule, plain: pastDueText(w.title || it.item.title || it.item.name || '', w.person || it.person, rule.time, it.fmt, linkOfSrc(w.src, 'today')), keys };
      }
      if (!ent && kd) ent = { id: w.id, keyring: w.kr, epoch: e, tag: await tagOf(keys, w.ref), scope: 'item', kinds: ['done'], parent: w.id };
      if (ent) out.push(ent); // "past due only" on an item without a time: nothing to send
    } else {
      const by = personBy(w);
      for (const what of ['habit', 'task']) {
        const kk = by[what];
        if (kk?.includes('done')) out.push({ id: `${w.id}${what === 'habit' ? 'h' : 't'}`, keyring: w.kr, epoch: e, tag: await tagOf(keys, '*' + what), scope: 'person', kinds: ['done'], parent: w.id });
      }
      if (!(by.habit?.includes('pastdue') || by.task?.includes('pastdue'))) continue;
      // The person's timed items, one past-due entry each (on this device: the server never sees what they are).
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
  // Items the person already watches on their own win over the expansion's copy of the same item.
  const seen = new Set(); // items that already have a past-due entry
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
// ---------- household tasks: the automatic entries (#169) ----------
const joinNames = (names) => (names.length <= 1 ? names[0] || '' : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
/**
 * The entries this device mirrors for household tasks it follows or is assigned (never kept in the watch list):
 *  - a follower (the item's `followers`, or who followed it in its details, unless they unfollowed): Done and Past due;
 *  - an Anyone task: every assigned person and the following owners get Past due, "<task> has not been completed by <assigned names>";
 *    a person following it also gets Done;
 *  - Everyone items: followers get Done on the household keyring, and Past due per person (2.4.0): one entry per assigned person on
 *    that person's account keyring (tag of famx/<hid>/<id>, which only that person's check-off posts); an assigned person their own;
 *  - Take turns (#171 item 9): past due only for that day's person: an assigned person gets one entry that skips the days that aren't
 *    their turn, a following owner one entry per person in the rotation (same tag, each skipping the other turns); rules end after
 *    ROT_HORIZON days (the device sends a fresh list every day it is open);
 *  - habits too (#171 item 11: Follow is available on household habits).
 * `incomplete` is set on the returned list when keys are missing.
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
    if (itemWatch(ref)) continue; // watched on its own
    const pref = F.followPref(it.id);
    const follows = F.following(e, m);
    const assigned = it.who.includes(me);
    const fk = normKinds(pref?.kinds);
    let wantDone = follows && fk.includes('done');
    let wantPast = follows && fk.includes('pastdue') && it.mode !== 'everyone' && !(only && assigned);
    let rotTargets = [], everyTargets = [];
    if (it.mode === 'everyone') {
      // 2.4.0: past due for each person separately (an owner following it: everyone assigned; an assigned person: themselves).
      // Each entry sits on that person's account keyring with the tag of `famx/<hid>/<id>`, which their own check-off also posts
      // (F.onFamilyDone → itemDone `also`), so one person's check-off cancels only their own.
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
        const days = F.doneDays(it.id, aid);
        const rule = pastRule(it, days, today, state);
        if (!rule) continue;
        const ep = curEpoch(aid);
        const k2 = ep === null ? null : await ringKeys(aid, ep);
        if (!k2) continue; // this device doesn't hold that person's keys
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
      // One entry per person whose turns this device reports (same tag: a completion cancels all of them; they skip each other's days).
      const days = F.doneDays(it.id);
      const rule0 = ruleFor('task', { ...it.fields, done: days.length > 0, doneDates: Object.fromEntries(days.map((d) => [d, true])) }, today);
      if (rule0) {
        const until = addDays(today, ROT_HORIZON);
        let first = true;
        for (const aid of rotTargets) {
          const skip = [];
          for (let d = addDays(today, -1); d <= until; d = addDays(d, 1)) if (F.turnOf(m, it, d) !== aid) skip.push(d);
          const rule = { ...rule0, skipDates: [...new Set([...rule0.skipDates, ...skip])].sort().slice(-400), until };
          const name = F.personOf(aid)?.name || 'someone';
          const rid = `a${(await sha22('a:' + ref + ':' + aid)).slice(0, 21)}`;
          out.push({ ...base, id: rid, parent: rid, noDedup: true, kinds: wantDone && first ? ['done', 'pastdue'] : ['pastdue'], rule, keys,
            plain: { title: `⏰ ${title}`.slice(0, 160), body: `${title} has not been completed by ${name}`.slice(0, 240), url: familyItemLink(it.id, 'today') } });
          first = false;
        }
        continue;
      }
    } else if (wantPast) {
      const rule = pastRule(it, F.doneDays(it.id), today, state);
      if (rule) {
        const names = joinNames(it.who.map((a) => F.personOf(a)?.name).filter(Boolean));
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
/** The past-due rule of a household item given the days it is complete (`days`). */
function pastRule(it, days, today, state) {
  const done = Object.fromEntries(days.map((d) => [d, true]));
  if (it.kind === 'task') return ruleFor('task', { ...it.fields, done: days.length > 0, doneDates: done }, today);
  const perWeek = it.fields.schedule?.type === 'perWeek';
  return ruleFor('habit', perWeek ? it.fields : { ...it.fields, missed: { ...(it.fields.missed || {}), ...done } }, today, { done: days, weekStart: state?.weekStart ?? getState().settings?.weekStart ?? 1 });
}
const sigOf = (list, tz) => JSON.stringify([tz, list.map((x) => [x.id, x.keyring, x.epoch, x.tag, x.scope, x.kinds, x.rule || null, x.plain || null])]);
const hashStr = (t) => { let h = 0; for (let i = 0; i < t.length; i++) h = (Math.imul(31, h) + t.charCodeAt(i)) | 0; return String(h); };

// ---------- mirroring to the server ----------
let timer = null, running = null;
/** Send the (expanded) watch list to the server when it changed (debounced). */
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
    if (!list.length && (!prev || prev.aid !== aid)) return 'same'; // nothing was ever sent
    const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } })();
    const sig = hashStr(sigOf(list, tz));
    if (!force && prev && prev.aid === aid && prev.sig === sig && Date.now() - prev.at < RESEND_MS) return 'same';
    let entries = list;
    for (let attempt = 0; attempt < 2; attempt++) {
      const watches = [];
      for (const x of entries) {
        const w = { id: x.id, keyring: x.keyring, epoch: x.epoch, tag: x.tag, scope: x.scope, kinds: x.kinds };
        if (x.rule) { w.rule = x.rule; w.enc = await seal(x.keys.notifyKey, x.id, x.plain); }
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

// ---------- tying this push device to the account ----------
async function linkDevice() {
  if (!available()) return;
  let st = null;
  try { st = JSON.parse(localStorage.getItem('dailyTracker:push') || 'null'); } catch { /* ignore */ }
  if (!st?.deviceId || !st?.token || !pushEnabled() || !accountToken()) return;
  const mark = `${myAid()}:${st.deviceId}`;
  if (localStorage.getItem(LINK_KEY) === mark) return;
  try { await I().authed('POST', '/api/household/device', { deviceId: st.deviceId, token: st.token }); localStorage.setItem(LINK_KEY, mark); } catch { /* retried on the next sync */ }
}

// ---------- done: telling the watchers ----------
const readOut = () => { try { const v = JSON.parse(localStorage.getItem(OUT_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const writeOut = (v) => { try { if (v.length) localStorage.setItem(OUT_KEY, JSON.stringify(v.slice(-20))); else localStorage.removeItem(OUT_KEY); } catch { /* ignore */ } };
/** Post one completion: { keyring, ref, pkind ('habit' | 'task': also the person's tag of that kind), also (a person's account id: tell the watchers of that whole person too), text: { title, body }, date }. → 'sent' | 'none' | 'skip'; throws on a network error. */
async function post(d) {
  if (!available()) return 'skip';
  const id = rnd22(); // shared by the item event and the person event: both notifications carry the same tag, so a watcher of both sees one
  let res = await postOne(d.keyring, d.ref, d.person ? d.pkind || null : null, d, id);
  if (d.also && d.also !== d.keyring) {
    try { const r2 = await postOne(d.also, d.alsoRef || null, d.pkind || null, d, id); if (r2 === 'sent') res = 'sent'; } catch (e) { if (e?.status === 0) throw e; /* not entitled to that person (any more): the item's watchers were told */ }
  }
  return res;
}
/** One event on keyring `keyring`: tags = [the item's, the person's of that kind (`pkind`)]; `ref` null = the person's tag only. */
async function postOne(keyring, ref, pkind, d, id) {
  let epoch = curEpoch(keyring);
  if (epoch === null) return 'skip';
  let keys = await ringKeys(keyring, epoch);
  if (!keys) return 'skip';
  const w = await I().authed('GET', `/api/household/watched?keyring=${encodeURIComponent(keyring)}`);
  if (Number.isSafeInteger(w.epoch) && w.epoch !== epoch) { epoch = w.epoch; keys = await ringKeys(keyring, epoch); if (!keys) return 'skip'; }
  const watched = new Set(Array.isArray(w.tags) ? w.tags : []);
  const tags = [];
  if (ref) tags.push(await tagOf(keys, ref));
  if (pkind) tags.push(await tagOf(keys, '*' + pkind));
  if (!tags.some((t) => watched.has(t))) return 'none';
  await I().authed('POST', '/api/household/events', { events: [{ keyring, epoch, tags, date: d.date, id, enc: await seal(keys.notifyKey, id, d.text) }] });
  return 'sent';
}
async function deliver(d) {
  try { await post(d); } catch (e) {
    if (e?.status === 0) writeOut([...readOut(), d]); // offline: later (it keeps its time), within a day
    // anything else (an old server, keys moved, rate limit): a notification is time-bound, not retried
  }
}
// Upload first (2.4.1): a completion is told only after the sync cycle that carries the check-off has finished, so a
// watcher never opens the app to an item that isn't done yet (iOS freezes a closed app before a slow upload ends; the
// notification then goes out with the data, the next time this device syncs). The check-off itself syncs at once.
function queueDone(d) {
  writeOut([...readOut(), { ...d, at: Date.now() }]);
  setTimeout(() => S.scheduleSync(0), 0); // after the store's own (debounced) request
}
/** Send the completions edited before `before` (the start of a complete sync cycle); later ones wait for the next. Only the last day's. */
export async function flushOutbox(before = 0) {
  const all = readOut().filter((d) => Date.now() - d.at < 86400000);
  const list = all.filter((d) => d.at < before);
  writeOut(all.filter((d) => d.at >= before)); // taken out before sending: a second flush never sends one twice
  for (const d of list) await deliver(d);
}
// ---------- notification tap targets (#156, #157) ----------
// The url travels inside the encrypted text ({ title, body, url }), so the server never sees item names or ids. The service
// worker uses it only when it is a same-scope relative "#open/…" hash. Forms (js/app.js openDeepLink, householdTab.js openHhLink):
//   #open/<task|habit>/<pid>/<id>/<date>       the signed-in person's own item (a nudge)
//   #open/hh/<aid>/<pid>/<task|habit>/<id>/<date>   an item of another account (the details card; owners open that person's day)
//   #open/hhf/<id>/<date>                      a family item
// <date> may be "today" (a past-due rule repeats; it means the day the notification is tapped).
const uc = encodeURIComponent;
export const ownItemLink = (kind, pid, id, date) => `#open/${kind}/${uc(pid)}/${uc(id)}/${date}`;
export const personalItemLink = (aid, pid, kind, id, date) => `#open/hh/${uc(aid)}/${uc(pid)}/${kind}/${uc(id)}/${date}`;
export const familyItemLink = (id, date) => `#open/hhf/${uc(id)}/${date}`;
/** The details link of a watch target (targetOfRow's `src`), or null. */
export function linkOfSrc(src, date) {
  if (!src) return null;
  return src.t === 'f' ? familyItemLink(src.itemId, date) : personalItemLink(src.aid, src.pid, src.kind, src.itemId, date);
}

/** Someone completed `ref` of keyring `kr` (`person`: the keyring is a person's account, so a watch on them matches too). `url`: where tapping opens (#157). */
export function itemDone({ keyring, ref, person, kind = 'task', also, alsoRef, name, title, url, by }) {
  if (!available()) return;
  // `by`: an owner ticked it for `name` (F9): "<owner> checked off <task> for <person>".
  const text = { title: `✓ ${title || 'An item'}`.slice(0, 160), body: by && name ? `${by} checked off ${title || 'it'} for ${name}`.slice(0, 240) : name ? `Completed by ${name}` : 'Completed' }; // iOS shows ~30 characters of the title (#170)
  if (url) text.url = url;
  queueDone({ keyring, ref, person: !!person, pkind: person || also ? (kind === 'habit' ? 'habit' : 'task') : null, also: also || null, alsoRef: alsoRef || null, date: todayKey(), text });
}

// Own check-offs (and an owner's while another person's day is open) are seen as changes of the open profile's state.
let prevDone = null; // { key, refs: Set }
function doneRefs(st, pid) {
  const k = todayKey();
  const out = new Map();
  for (const t of tasksOn(st, k)) if (!t.archived && isTaskDone(t, k)) out.set(`${pid}/task/${t.id}`, { kind: 'task', id: t.id, title: t.title });
  for (const hb of activeHabits(st)) if (!isNoGoal(hb) && habitDone(st, hb, k)) out.set(`${pid}/habit/${hb.id}`, { kind: 'habit', id: hb.id, title: hb.name });
  return out;
}
function onStore(st, info = {}) {
  const ex = getExternal();
  const aid = ex ? ex.aid : myAid();
  const pid = ex ? ex.pid : getActiveProfile()?.id;
  if (!pid) { prevDone = null; return; }
  const key = `${ex ? ex.aid : 'own'}/${pid}/${todayKey()}`; // the own account may sign in later in the same run
  const cur = doneRefs(st, pid);
  const was = prevDone;
  prevDone = { key, refs: cur };
  if (!was || was.key !== key || Object.keys(info).length) return; // first look, another profile or day, or a change that didn't come from this device's own edit
  if (!aid || !available()) return;
  const person = F.personOf(aid)?.name || '';
  for (const [ref, x] of cur) if (!was.refs.has(ref)) itemDone({ keyring: aid, ref, person: true, kind: x.kind, name: person, title: x.title, url: personalItemLink(aid, pid, x.kind, x.id, todayKey()) });
}
F.onFamilyDone((e, forAid, { asThem = false } = {}) => {
  const m = F.model();
  if (!m) return;
  const only = e.mode === 'only';
  const aid = only ? e.who[0] : forAid || m.me; // forAid: an owner ticked an Everyone item for that person
  itemDone({ keyring: only ? e.who[0] : `hk:${m.hid}`, kind: e.kind, also: only ? null : aid, alsoRef: only ? null : `famx/${m.hid}/${e.id}`, ref: only ? `fam/${m.hid}/item/${e.id}` : `item/${e.id}`, person: only, name: F.personOf(aid)?.name || '', by: aid !== m.me && !asThem ? F.personOf(m.me)?.name || 'An owner' : null, title: (e.kind === 'task' ? e.item.title : e.item.name) || '', url: familyItemLink(e.id, todayKey()) });
});

// ---------- nudge ----------
/**
 * Send `aid` a gentle push (owners). → { delivered }. Rejects WatchError with a plain message.
 * `item` = { title, url } names the habit / task in the body (title "<owner> nudged you", body "<item>", #156 / #170) and opens it when tapped.
 */
export async function nudge(aid, name, item = null) {
  if (!available() || !isOwner()) throw new WatchError('NOT_OWNER', 'Only owners can nudge.');
  const me = F.personOf(myAid())?.name || 'Someone';
  const text = { title: `${me} nudged you`.slice(0, 160), body: item && item.title ? String(item.title).slice(0, 240) : 'Open Daily Tracker' }; // #170: the item is the body
  if (item && item.url) text.url = item.url;
  return sendPush(aid, name, text);
}
/** One push to `aid` through the nudge route (owners only; text sealed under that person's account notifyKey). → { delivered }. Rejects WatchError. */
async function sendPush(aid, name, text, route = '/api/household/nudge', extra = null, forcedId = null, ring = null) {
  const e = curEpoch(ring || aid);
  const keys = e === null ? null : await ringKeys(ring || aid, e);
  if (!keys) throw new WatchError('NO_KEYS', 'This device doesn’t hold the keys for that yet. Sync once and try again.');
  const id = forcedId || rnd22();
  const enc = await seal(keys.notifyKey, id, text);
  const post = (r) => I().authed('POST', r, { to: aid, epoch: e, id, enc, ...(ring ? { keyring: ring } : {}), ...(extra || {}) });
  try {
    let res;
    // An older server (before 1.13.0) has no assign route: use the nudge route there. (The thanks route has no such fallback: members can't nudge.)
    try { res = await post(route); } catch (err) { if (route === '/api/household/assign' && err?.status === 404 && !err?.code) res = await post('/api/household/nudge'); else throw err; }
    return { delivered: res.delivered || 0, id };
  } catch (err) {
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

// ---------- "<creator> assigned you <task>" (#169, #170) ----------
/**
 * Tell the people just assigned household items ({ id, title, who: [aid] } each; owners only, called by js/family.js after the
 * save). One push per assignment (item and person), sent right away: "<creator> assigned you", body the task / habit; tapping opens
 * its details card. Waits for one sync so the item is on their device when they tap. Uses its own server route (#170: not Nudge:
 * the nudge mute and the nudge limits don't apply; 30 an hour per person). The owner gets a toast only for a real failure
 * (offline, keys, limit). Never throws. → [{ aid, id, status }].
 */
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

/**
 * One notice through the thanks route (#171 item 10; any household person to any other): `kind` 'dofor' ("<doer> did <task> for you") or
 * 'thanks' (the reply). Sealed under the HOUSEHOLD keyring `hk:<hid>` (every member holds it; a member holds no other member's own keys): any household member can read it, and the sender is proven only by the server (`hh.from`). → { delivered, id }. Rejects WatchError.
 */
export async function sendNotice(aid, name, kind, text) {
  if (!available() || !F.model()) throw new WatchError('UNAVAILABLE', 'Notices aren’t available right now.');
  const id = rnd22();
  const r = await sendPush(aid, name, typeof text === 'function' ? text(id) : text, '/api/household/thanks', { kind }, id, `hk:${F.model().hid}`); // sealed under the HOUSEHOLD keyring: a member holds no other member's own keys
  return { delivered: r.delivered, id };
}

/**
 * Nudge several people (#162): people = [{ aid, name }], one nudge each (the usual limits and mute apply per person).
 * → [{ aid, name, status: 'sent' | 'quiet' (no notifications on) | 'failed', message? }]; never throws.
 */
export async function nudgeMany(people, item = null) {
  const out = [];
  for (const p of people) {
    try { const r = await nudge(p.aid, p.name, item && { title: item.title, url: typeof item.url === 'function' ? item.url(p.aid) : item.url }); out.push({ aid: p.aid, name: p.name, status: r.delivered ? 'sent' : 'quiet' }); } catch (e) { out.push({ aid: p.aid, name: p.name, status: 'failed', message: e?.message || 'That didn’t work.' }); }
  }
  return out;
}

// ---------- who watches me, nudge mute ----------
/** { watchers: [{ accountId, username, displayName, items, person }], muteNudges } */
export async function whoWatches() {
  if (!available()) return { watchers: [], muteNudges: false };
  const r = await I().authed('GET', '/api/household/watchers');
  return { watchers: Array.isArray(r.watchers) ? r.watchers : [], muteNudges: !!r.muteNudges };
}
export async function setMuteNudges(mute) { return !!(await I().authed('POST', '/api/household/nudge/mute', { mute: !!mute })).muteNudges; }
/** "Sam watches 3 of your items and you" per watcher. */
export function watcherLine(w) {
  const name = w.displayName || w.username;
  const parts = [];
  if (w.person) parts.push('you');
  if (w.items) parts.push(`${w.items} of your ${w.items === 1 ? 'item' : 'items'}`);
  return `${name} watches ${parts.join(' and ') || 'your items'}`;
}

// ---------- notification keys for the service worker ----------
/**
 * Put the notify keys this device holds where the service worker can read them (`hh` in dailyTracker-push). It compares with what is
 * STORED (not a memory copy: sign-out empties the stored map), never wipes the map while the keys are merely unavailable (a locked or
 * still-loading app), and runs on every sync / household change, when the page comes back and when the worker flagged an unreadable push.
 */
export async function publishKeys({ force = false } = {}) {
  const map = {};
  const st = I().readState();
  const keys = await I().getKeys().catch(() => null);
  if (st.token && st.accountId && !keys) return; // locked / not loaded yet: what the worker has stays
  // 2.1 (#172 item 18, the root cause of "A task you follow was completed – Open Daily Tracker to see which"): the map used to be
  // rebuilt from scratch, so one failed keyring read (iOS often fails the first IndexedDB call after a resume, exactly when this runs)
  // or a device without the own epoch-0 notify key wrote a map WITHOUT the household keys, and every household push was unreadable
  // until the next publish. Now: the household keyrings don't depend on the own notify key, and a still-entitled keyring that can't
  // be read right now keeps the keys the worker already has. Only keyrings this account no longer has are dropped.
  let prev = {};
  try { prev = await householdKeys(); } catch { prev = null; }
  let missed = false;
  if (keys && st.token) {
    if (keys.notifyKey) map[`${keys.accountId}|0`] = keys.notifyKey;
    const rings = new Set([keys.accountId, ...(st.hhView?.keyrings || []).map((k) => k.id)]);
    for (const kr of rings) {
      let rec = null, failed = false;
      try { if (_test.failRead === kr) throw new Error('test: read fails'); rec = await C.loadKeyringStrict(kr); } catch { missed = true; failed = true; }
      for (const [e, k] of Object.entries(rec?.epochs || {})) if (k?.notifyKey && !(kr === keys.accountId && e === '0' && keys.notifyKey)) map[`${kr}|${e}`] = k.notifyKey;
      // Not readable right now: keep what the worker has for this keyring (a successful read is the truth: epochs gone are dropped).
      if (failed) for (const [name, key] of Object.entries(prev || {})) if (name.startsWith(kr + '|') && !(name in map)) map[name] = key;
    }
  }
  if (prev === null && missed) return; // nothing readable at all: leave the worker's keys as they are
  const sig = Object.keys(map).sort().join(',');
  const stored = prev ? Object.keys(prev).sort().join(',') : null;
  if (force || sig !== stored) await setHouseholdKeys(map);
  // The people's names (a thanks push is titled with its sender, proven by the server's `hh.from`).
  try {
    const names = {};
    for (const p of F.model()?.people?.values() || []) if (p.aid && p.name) names[p.aid] = String(p.name).slice(0, 60);
    if (Object.keys(names).length && JSON.stringify(names) !== JSON.stringify(await householdNames())) await setHouseholdNames(names);
  } catch { /* ignore */ }
}
/** The worker showed a household push it couldn't read: republish the keys and sync (the next push may then be readable). */
async function checkUnreadable() {
  let flagged = false;
  try { flagged = await takeHouseholdUnreadable(); } catch { /* ignore */ }
  if (flagged) { await publishKeys({ force: true }).catch(() => {}); S.syncNow().catch(() => {}); }
}

// ---------- item watches → Follow (#171 item 11) ----------
/**
 * Follow is the one way to follow a household item now (its details card). Every item watch of a household item (`src.t === 'f'`) is
 * moved into Follow with the same kinds, and removed from the watch list; watches of other people's own items and person watches stay.
 * Idempotent; runs when the household model is loaded. → the number moved.
 */
export function migrateItemWatches() {
  const m = F.model();
  if (!m) return 0;
  const keep = [];
  let n = 0;
  for (const w of watchList()) {
    if (w.scope === 'item' && w.src?.t === 'f' && typeof w.src.itemId === 'string' && m.items.has(w.src.itemId)) {
      // An Everyone item has no past-due (nobody can be "late" for all): a follow of it holds done only (SYNC.md › 2.0 #9 Watch → Follow).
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
/** Wire the watchers: completions, the list's mirror, the service worker's keys. Call once at start. */
export function initWatch() {
  if (started) return;
  started = true;
  subscribe((st, info) => { try { onStore(st, info); } catch { /* never blocks an edit */ } });
  try { onStore(getState(), { seed: true }); } catch { /* ignore */ } // the baseline: what is already done now
  const tick = () => {
    refreshApi().then(() => {
      publishKeys().catch(() => {});
      checkUnreadable().catch(() => {});
      try { migrateItemWatches(); } catch { /* retried at the next sync */ }
      if (!available()) return;
      linkDevice().catch(() => {});
      scheduleSync(2500);
    });
  };
  let tickTimer = null;
  S.onSyncChange(() => { clearTimeout(tickTimer); tickTimer = setTimeout(tick, 1200); });
  HH.onChange(() => { scheduleSync(2500); publishKeys().catch(() => {}); });
  HH.onFamilyChange(() => { try { migrateItemWatches(); } catch { /* ignore */ } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { publishKeys().catch(() => {}); checkUnreadable().catch(() => {}); } });
  window.addEventListener('focus', () => { publishKeys().catch(() => {}); });
  window.addEventListener('online', () => { scheduleSync(1000); }); // the account sync runs too; its hook below sends the completions
  S.onSyncCycle((r) => { if (r?.ok && r.startedAt) flushOutbox(r.startedAt).catch(() => {}); });
  setTimeout(tick, 1500);
}
// Tests and tools.
export const _test = { post, build, ruleFor, tagOf, seal, curEpoch, ringKeys, flushOutbox, publishKeys, sendPush, failRead: null };
