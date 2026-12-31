// Task requests.
import { h, openSheet, toast } from './ui.js';
import { getState, update, getExternal, getActiveProfile, subscribe } from './store.js';
import * as HH from './household.js';
import * as F from './family.js';
import * as S from './sync.js';
import * as W from './watch.js';
import { personAvatar } from './assignUi.js';
import { todayKey, fmtDateShort, fmtTime, addDays, fromKey } from './dates.js';
import { ctx } from './ctx.js';
import { askKey, expOf, isYes, receivedTask, giverStop, coverDays, KEEP_MS, SRC_RE, hoffKey, startOf, wkKey, didKey, DID_KEEP_DAYS, COVER_MAX_DAYS } from './askRules.js';
import { occursOn, isTaskDone, isPerWeek } from './logic.js';
import { icon } from './icons.js';
import { daysField, pickPerson, sayNo } from './handOffParts.js';
import { daysSoFar, planWeeks } from './weekShare.js';
import { askedLink } from './thanks.js';
import { famAskRows, settleYes, tidyFamAsks } from './famHandOff.js';

const SEEN_KEY = 'dailyTracker:askSeen';
const SHOW_MS = 14 * 86400000; // an answered request shows on the card this long, until dismissed
const rnd22 = () => { const b = crypto.getRandomValues(new Uint8Array(16)); return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const nameOf = (aid) => F.personOf(aid)?.name || 'Someone';
const spanText = (a, b) => (a === b ? fmtDateShort(a) : `${fmtDateShort(a)} to ${fmtDateShort(b)}`);
const once = (t) => !t.recur || t.recur.type === 'none';

export const asksOn = () => { const m = F.model(); return !!m && m.people.size >= 2; };
const asks = () => [...(F.model()?.asks?.values() || [])];

function seen() { try { const o = JSON.parse(localStorage.getItem(SEEN_KEY) || '{}'); return o && typeof o === 'object' ? o : {}; } catch { return {}; } }
function dismiss(id) {
  const o = seen(); o[id] = Date.now();
  for (const [k, at] of Object.entries(o)) if (Date.now() - at > 2 * KEEP_MS) delete o[k];
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(o)); } catch { }
  ctx.rerender();
}

/** The task fields that travel with a request: never photos or a category (those belong to the sender's profile). */
function travelling(t) {
  const out = { title: t.title, notes: t.notes || '', date: t.date, time: t.time || null, duration: t.duration || null, reminder: t.reminder ?? null, reminderAt: t.reminderAt || null, recur: t.recur || { type: 'none', days: [], interval: 2 }, exceptions: t.exceptions || [] };
  if (t.fixedDay) out.fixedDay = true;
  if (t.noRemind) out.noRemind = true;
  if (t.endsOn) out.endsOn = t.endsOn;
  return out;
}

export async function notice(aid, title, body) {
  if (!aid || aid === F.model()?.me) return;
  try { await W.sendNotice(aid, nameOf(aid), 'ask', { title: title.slice(0, 160), body: String(body || '').slice(0, 240), url: '#open/notifs' }); } catch { /* a notice is best effort */ }
}
const write = (recs) => HH.famWrite(Object.entries(recs).map(([k, v]) => ({ space: 'done', k, v })));

/** Ask `to` to do `task` (a new one, or `src`: the giver's own task, handed off). An owner's request is approved at once.
 * cover { start, end }: a repeating task handed off for those days only. days: a times-a-week task's count so far, when `task` can't say. */
export async function sendRequest({ to, task, src = null, from = null, cover = null, own = false, days = null }) {
  const m = F.model();
  if (!m) throw new Error('You’re not in a household.');
  const me = m.me;
  const giver = from || me;
  const grab = to === '*';
  if (to === giver) throw new Error('That’s already their task.');
  const today = todayKey();
  const id = rnd22();
  const t = travelling(task);
  const cv = src && cover && !once(t) ? cover : null;
  const start = cv ? cv.start : once(t) || t.date > today ? t.date : today;
  const owner = m.role === 'owner';
  // An owner's hand-off is done at once; a member's is noted by whoever answers it.
  const hoff = owner && src && !grab ? { [hoffKey(me, id, id)]: { from: giver, to, start, ...(cv ? { end: cv.end } : {}), at: Date.now() } } : {};
  const wk = src && isPerWeek(t) ? { [wkKey(me, id)]: { days: days || daysSoFar(task, start, cv?.end), at: Date.now() } } : {};
  await write({ ...hoff, ...wk, [askKey.ask(me, id)]: { ...(grab ? { grab, ...(own ? { own } : {}) } : { to }), from: giver, ...(src ? { src } : {}), start, ...(cv ? { end: cv.end } : {}), exp: expOf(t, today, cv?.end), at: Date.now(), task: t } });
  const span = cv ? ` (${spanText(cv.start, cv.end)})` : '';
  if (grab) {
    for (const p of F.assignees()) if (p.aid !== giver && (!own || m.owners.has(p.aid))) notice(p.aid, own ? 'is away and asks you to find someone' : cv ? 'needs someone to cover a task' : 'put a task up for grabs', t.title + span);
  } else if (owner) {
    notice(to, cv ? 'asked you to cover a task' : 'gave you a task', t.title + span);
    if (giver !== me) notice(giver, `passed your task to ${nameOf(to)}${cv ? ' for a while' : ''}`, t.title + span);
  } else notice(to, cv ? 'asks if you can cover a task' : 'asks if you can help with a task', t.title + span);
  return id;
}

/** a: accept | decline | approve | assign (an owner; `to`: who gets it instead) | cancel. Syncs first, so an answer that came in meanwhile wins. */
export async function answer(id, a, to = null) {
  await S.syncNow().catch(() => false);
  const m = F.model();
  const x = m?.asks?.get(id);
  if (!x || x.state !== 'open') { toast(x ? 'This request was already answered.' : 'This request is gone.', { force: true }); return false; }
  const yes = x.src && ['accept', 'approve', 'assign'].includes(a), mine = a === 'accept';
  const hoff = yes ? { [hoffKey(m.me, id, id)]: { from: x.from, to: mine ? m.me : to || x.to, start: startOf(x, { day: todayKey() }), ...(x.end ? { end: x.end } : {}), at: Date.now(), ask: { by: x.author, at: x.at }, ...(x.grab ? { grab: true } : {}), ...(mine ? { took: true } : {}) } } : {};
  await write({ [askKey.ans(x.author, id, m.me)]: { a, day: todayKey(), at: Date.now(), h: x.t, ...(a === 'assign' ? { to } : {}) }, ...hoff });
  const title = x.task.title;
  if (a === 'accept') {
    notice(x.author, x.grab ? 'took the task you put up for grabs' : x.src ? 'said yes and takes your task' : 'said yes to your task', title);
    if (x.grab && x.from !== x.author) notice(x.from, 'took over your task', title);
    toast('It’s yours. Added to your list');
  }
  else if (a === 'approve' || a === 'assign') { const p = to || x.to; notice(x.author, `gave your task to ${nameOf(p)}`, title); notice(p, 'gave you a task', title); toast(p === m.me ? 'It’s yours. Added to your list' : `It goes on ${nameOf(p)}’s list.`); }
  else if (a === 'decline' && x.to === m.me && m.role !== 'owner') {
    for (const o of m.owners) notice(o, `can’t take a task ${nameOf(x.author)} asked for help with`, title);
    toast('An owner decides what happens next');
  }
  else if (a === 'decline') { notice(x.author, x.grab ? 'removed your request' : 'sent your task back to you', title); toast(x.grab ? 'Removed' : `Sent back to ${nameOf(x.author)}`); }
  else toast('Request canceled');
  return true;
}
/** Owners: who gets it after a no, the person who said no included. */
function reassign(x) {
  const said = x.no?.by || (x.to === F.model().me ? x.to : null);
  pickPerson({ title: 'Who takes it?', task: x.task.title, hint: `From ${nameOf(x.from)}. ${whenText(x)}. It goes straight onto their list.`, people: F.assignees().filter((p) => p.aid !== x.from), said: said ? { [said]: 'Said no' } : {}, onPick: (p) => answer(x.id, 'assign', p.aid) });
}

let busy = false, again = false;
export async function processAsks() {
  if (busy) { again = true; return; }
  busy = true;
  try {
    do { again = false; await processOnce(); } while (again);
  } finally { busy = false; }
}
// The did/ rows mirror this person's check-offs of tasks done for someone else (forWho), so the household can count them.
function didRows(m) {
  const me = m.me, since = addDays(todayKey(), -DID_KEEP_DAYS), want = new Map(), rows = {};
  const hoIds = new Set(asks().filter((x) => x.src).map((x) => x.id)); // also for tasks received before 2.7.7
  const add = (id, d, at, t) => { if (SRC_RE.test(id) && d && d >= since) want.set(didKey(me, id, d), { for: t.forWho, at: Math.round(at || fromKey(d).getTime()), title: String(t.title || '').slice(0, 160), ...(t.handedOff || hoIds.has(id) ? { ho: true } : {}) }); };
  for (const t of getState().tasks) {
    if (!t.forWho || t.forWho === me) continue;
    const of = t.earlyOf || t.lateOf;
    if (of) { if (t.done) add(of.id, of.date, t.completedAt, t); } else if (t.recur && t.recur.type !== 'none') { for (const d of Object.keys(t.doneDates || {})) if (t.doneDates[d]) add(t.id, d, t.doneAt?.[d], t); } else if (t.done) add(t.id, t.doneOn || t.date, t.completedAt, t);
  }
  const have = new Map((m.did || []).filter((x) => x.by === me).map((x) => [didKey(me, x.task, x.day), x]));
  for (const [k, v] of want) { const x = have.get(k); if (!x || x.for !== v.for || x.at !== v.at || x.title !== v.title || !!x.ho !== !!v.ho) rows[k] = v; }
  // A hand-off that was deleted afterwards was still done: the giver's week counts it.
  const ids = new Set(getState().tasks.map((t) => t.id));
  for (const [k, x] of have) if (!want.has(k) && !(x.ho && !ids.has(x.task) && x.day >= since)) rows[k] = null;
  return rows;
}
// An answer that arrives late can change who has it: a copy made for the earlier outcome is archived while untouched.
function dropCopy(x, me) {
  if (x.madeBy.includes(me) && x.from !== me) {
    const t = getState().tasks.find((y) => y.id === x.id);
    if (t && !t.archived && !t.done && !t.updatedAt && !Object.keys(t.doneDates || {}).length) update((s) => { const y = s.tasks.find((z) => z.id === x.id); if (y && !y.archived) { y.archived = true; y.archivedOn = todayKey(); } });
  }
}
// An owner's no after a yes: the giver's task comes back too.
function undoFlip(x, me, rows) {
  dropCopy(x, me);
  if (x.from === me && x.src && x.end) { if (x.gave) { uncover(x); rows[askKey.made(x.author, x.id, me)] = null; } return; }
  if (x.from === me && x.src) {
    const t = getState().tasks.find((y) => y.id === x.src);
    if (t?.archived && t.passedTo === x.to) update((s) => { const y = s.tasks.find((z) => z.id === x.src); if (y) { delete y.archived; delete y.archivedOn; delete y.passedTo; y.updatedAt = Date.now(); } });
  }
}
// A cover skips the giver's days in it; taking it back gives them back.
function uncover(x) {
  update((s) => { const y = s.tasks.find((z) => z.id === x.src); if (y && y.exceptions?.length) { y.exceptions = y.exceptions.filter((k) => k < x.start || k > x.end); y.updatedAt = Date.now(); } });
}
async function processOnce() {
  const st = S.syncState();
  // Only household rows, so also while someone else's day is open.
  if (st.token && (await HH.famPulled())) await settleYes().catch(() => { /* tried again at the next change */ });
  const m = F.model();
  // Only on this person's own synced profile, signed in and fully pulled: never into another person's open profile.
  if (!m || getExternal() || !st.token || !st.pulled || !S.syncedIds().includes(getActiveProfile()?.id) || !(await HH.famPulled())) return;
  const me = m.me;
  const rows = {};
  for (const x of asks()) {
    // A month on, only the request's writer deletes it; nobody acts on it any more.
    if (x.old) { if (x.author === me && x.state !== 'open') rows[askKey.ask(me, x.id)] = null; continue; }
    if (!isYes(x.state)) { if (x.state !== 'open') undoFlip(x, me, rows); continue; }
    if (x.to !== me) dropCopy(x, me);
    if (x.to === me && !x.made) {
      if (!getState().tasks.some((t) => t.id === x.id)) {
        const task = receivedTask(x.task, x.id, x.start, x.from, x.end || null, !!x.src);
        update((s) => {
          if (s.tasks.some((t) => t.id === x.id)) return;
          const order = s.tasks.reduce((n, t) => Math.max(n, t.order || 0), 0) + 1;
          s.tasks.push({ ...task, order, createdAt: Date.now() });
        });
      }
      rows[askKey.made(x.author, x.id, me)] = { at: Date.now() };
    }
    // The giver's copy retires (a cover: skips those days) only once the receiver's phone has added theirs.
    if (x.from === me && x.src && x.made && x.end) {
      if (!x.gave) {
        const t = getState().tasks.find((y) => y.id === x.src);
        if (t && !t.archived) {
          const days = coverDays(t, x.start, x.end).filter((k) => !(t.exceptions || []).includes(k));
          if (days.length) update((s) => { const y = s.tasks.find((z) => z.id === x.src); if (y) { y.exceptions = [...(y.exceptions || []), ...days].sort(); y.updatedAt = Date.now(); } });
        }
        rows[askKey.made(x.author, x.id, me)] = { at: Date.now() };
      }
    } else if (x.from === me && x.src && x.made) {
      const t = getState().tasks.find((y) => y.id === x.src);
      if (t && !t.archived) {
        const stop = giverStop(t, x.start);
        update((s) => { const y = s.tasks.find((z) => z.id === x.src); if (y && !y.archived) { y.archived = true; y.archivedOn = stop; y.passedTo = x.to; y.updatedAt = Date.now(); } });
      }
    }
  }
  for (const o of m.askOrphans || []) {
    if (o.aid !== me || !(Date.now() - o.t > KEEP_MS)) continue;
    const [w, id] = o.hk.split('/');
    rows[o.made ? askKey.made(w, id, me) : askKey.ans(w, id, me)] = null;
  }
  Object.assign(rows, planWeeks(m));
  const did = didRows(m);
  Object.assign(rows, did);
  if (Object.keys(rows).length) await write(rows);
  await tidyFamAsks();
  // The person who asked hears once, after the row is shared: new rows only, checked off in the last hour.
  const had = new Set((m.did || []).map((x) => didKey(x.by, x.task, x.day)));
  for (const [k, v] of Object.entries(did)) {
    if (!v || had.has(k) || told.has(k) || Date.now() - v.at > 3600000) continue;
    told.add(k);
    try { await W.sendNotice(v.for, nameOf(v.for), 'dofor', { title: v.title || 'a task', body: 'The task you asked for is done. Tap to say thanks', url: askedLink(...k.split('/').slice(2), m.me) }); } catch { /* best effort */ }
  }
}
const told = new Set();
HH.onFamilyChange(() => { processAsks().catch(() => {}); });
let didT = 0;
subscribe(() => { clearTimeout(didT); didT = setTimeout(() => { if (F.model()) processAsks().catch(() => {}); }, 2000); });

// ---------- Requests card ----------
function whenText(x) {
  const t = x.task;
  if (once(t)) return `${fmtDateShort(t.date)}${t.time ? ', ' + fmtTime(t.time, getState().settings.timeFormat) : ''}`;
  if (x.end) return `${x.start === x.end ? 'Just ' : ''}${spanText(x.start, x.end)}${t.time ? ', ' + fmtTime(t.time, getState().settings.timeFormat) : ''}`;
  return `Repeats, from ${fmtDateShort(x.start)}${t.time ? ', ' + fmtTime(t.time, getState().settings.timeFormat) : ''}`;
}
export function cardItems() {
  const m = F.model();
  if (!m?.asks) return [];
  const me = m.me, owner = m.role === 'owner', s = seen();
  const out = [];
  for (const x of asks().sort((a, b) => b.at - a.at)) {
    // A cover that ended: both people hear once, on the card.
    if (x.end && isYes(x.state) && x.made && todayKey() > x.end && !s[`${x.id}:end`] && (x.from === me || x.to === me)) { out.push({ x, kind: x.from === me ? 'backToMe' : 'coverDone', key: `${x.id}:end` }); continue; }
    if (x.state === 'open') {
      if (x.grab) { if (x.author === me || x.from === me) out.push({ x, kind: 'sent' }); else if (!x.own || owner) out.push({ x, kind: 'grab' }); continue; }
      if (x.author === me || x.from === me) out.push({ x, kind: 'sent' });
      else if (x.no) { if (owner) out.push({ x, kind: 'pick' }); } // the person asked said no
      else if (x.to === me) out.push({ x, kind: 'toMe' });
    } else if (!s[x.id] && Date.now() - x.at < SHOW_MS && x.state !== 'cancelled') {
      if (x.author === me && !(x.state === 'approved' && x.by === me)) out.push({ x, kind: 'outcome' });
      else if (x.to === me && x.state === 'approved' && x.by !== me) out.push({ x, kind: 'given' });
      else if (x.from === me && x.author !== me && isYes(x.state)) out.push({ x, kind: 'passed' });
    }
  }
  return out;
}
function lineOf({ x, kind }) {
  const to = nameOf(x.to), by = nameOf(x.author);
  switch (kind) {
    case 'backToMe': return `${to}’s cover ended. It’s back on your list`;
    case 'coverDone': return `Your cover for ${nameOf(x.from)} ended`;
    case 'toMe': return x.end ? `${by} asks if you can cover` : x.src ? `${by} asks if you can take over` : `${by} asks if you can help`;
    case 'pick': return `${nameOf(x.no.by)} can’t do this for ${nameOf(x.from)}`;
    case 'sent': return x.own ? 'Waiting for an owner to find someone' : x.grab ? 'Up for grabs, waiting for someone' : x.no ? `${nameOf(x.no.by)} can’t. Waiting for an owner to decide` : `Waiting for ${to}`;
    case 'grab': return x.own ? `${nameOf(x.from)} is away and asks you to find someone` : x.from !== x.author ? `${by} put ${nameOf(x.from)}’s task up for grabs` : x.end ? `${by} needs someone to cover` : `${by} put this up for grabs`;
    case 'given': return `${nameOf(x.by)} gave you`;
    case 'passed': return `${by} passed your task to ${to}`;
    default: return x.grab && x.state === 'accepted' ? `${to} took it` : x.grab && x.state === 'expired' ? 'Nobody took it' : x.grab && x.state === 'declined' ? `${nameOf(x.by)} ${x.own ? 'found someone' : 'removed it'}` : x.state === 'accepted' ? `${to} said yes` : x.state === 'approved' ? (x.by === x.to ? `${to} takes it` : `${nameOf(x.by)} gave it to ${to}`) : x.state === 'expired' ? (x.no ? 'No owner answered in time' : `${to} didn’t answer`) : `${nameOf(x.by)} sent it back to you`;
  }
}
function act(btn, fn) {
  return async () => {
    const all = [...(btn.parentElement?.querySelectorAll('.btn') || [btn])]; // one answer at a time: Decline can't follow an Approve under way
    all.forEach((b) => { b.disabled = true; });
    try { await fn(); } catch (e) { toast(e?.message || 'That didn’t work. Try again.', { force: true }); } finally { all.forEach((b) => { b.disabled = false; }); }
  };
}
function button(label, cls, fn) { const b = h(`button.btn.small${cls}`, { type: 'button' }, label); b.onclick = act(b, fn); return b; }
/** The Requests card's rows, each with its own buttons (the Guide shows them one at a time). */
export function requestRows() {
  if (getExternal()) return [];
  const items = cardItems();
  const fam = famAskRows(button, () => ctx.rerender());
  const rows = items.map((it) => {
    const { x, kind } = it;
    const person = F.personOf(kind === 'sent' || kind === 'outcome' || kind === 'backToMe' ? x.to : kind === 'coverDone' ? x.from : x.author);
    const btns = kind === 'grab' && x.own ? [button('Find someone', '.primary', () => import('./away.js').then((a) => a.findSomeone(x)))]
      : kind === 'grab' ? [button('I’ll take it', '.primary', () => answer(x.id, 'accept')), F.model()?.role === 'owner' ? button('Remove', '.secondary', () => answer(x.id, 'decline')) : null].filter(Boolean)
      : kind === 'toMe' ? [button('I’ll do it', '.primary', () => answer(x.id, 'accept')), button('I can’t', '.secondary', () => (F.model()?.role === 'owner' ? sayNo({ task: x.task.title, name: nameOf(x.author), someoneElse: () => reassign(x), back: () => answer(x.id, 'decline') }) : answer(x.id, 'decline')))]
      : kind === 'pick' ? [button('Pick someone', '.primary', () => reassign(x)), button('Send it back', '.secondary', () => answer(x.id, 'decline'))]
      : kind === 'sent' ? [button('Cancel', '.secondary', () => answer(x.id, 'cancel'))]
      : [button('OK', '.secondary', () => dismiss(it.key || x.id))];
    return h('li.ask-row', { dataset: { id: x.id, kind } },
      person ? personAvatar(person, 36) : null,
      h('div.ask-text', h('span.meta.ask-line', lineOf(it)), h('span.ask-title', x.task.title), h('span.meta.ask-when', whenText(x))),
      h('div.ask-btns', btns));
  });
  return [...rows, ...fam];
}
export function requestsCard() {
  const rows = requestRows();
  return rows.length ? h('section.card.asks-card', { 'aria-label': 'Requests' }, h('h2.section-title', 'Requests'), h('ul.ask-list', rows)) : null;
}

/** giver: whose task it is (the open day's person by default); only owners hand off someone else's. k: the day looked at (not once it's done). */
/** Someone may still take day k of own task `id`: it must not move meanwhile, or both would have it. */
export const askedOut = (id, k) => asks().some((x) => x.src === id && (x.state === 'open' || (isYes(x.state) && !x.made)) && k >= x.start && (!x.end || k <= x.end));
export function canHandOff(t, giver = null, k = null) {
  const m = F.model();
  if (!asksOn() || !t || !SRC_RE.test(t.id) || t.archived || t.earlyOf || t.lateOf || (once(t) ? t.done : k && isTaskDone(t, k))) return false;
  const g = giver || getExternal()?.aid || m.me;
  if (asks().some((x) => x.src === t.id && x.from === g && (x.state === 'open' || (isYes(x.state) && !x.made)))) return false; // already being handed off
  return g === m.me && !getExternal() ? true : m.role === 'owner';
}
const GRAB = { aid: '*', name: 'Up for grabs' };
export function openHandOff(taskId, k = todayKey(), { oneDay = false } = {}) {
  const t = getState().tasks.find((x) => x.id === taskId);
  if (!canHandOff(t)) return;
  const m = F.model();
  const giver = getExternal()?.aid || m.me;
  const owner = m.role === 'owner';
  const people = F.assignees().filter((p) => p.aid !== giver);
  const status = h('p.form-error', { role: 'alert' });
  const today = todayKey();
  // A repeating task can be covered for a day or a while; the next day it happens is the default.
  let next = k < today ? today : k;
  for (let i = 0; i < 366 && (!occursOn(t, next) || (!once(t) && isTaskDone(t, next))); i++) next = addDays(next, 1);
  const count = isPerWeek(t) ? daysField({ first: next, task: t, done: (d) => isTaskDone(t, d), self: giver === m.me }) : null;
  const how = once(t) ? null : count ? h('select.input', { id: 'handoff-how', 'aria-label': 'For how long' }, h('option', { value: 'days' }, 'For some days'), h('option', { value: 'all' }, 'From now on'))
    : h('select.input', { id: 'handoff-how', 'aria-label': 'For how long' }, h('option', { value: 'all' }, 'From now on'), h('option', { value: 'one' }, 'Just one day'), h('option', { value: 'while' }, 'For a while'));
  const from = h('input.input', { type: 'date', value: next, min: today, 'aria-label': 'From' });
  const to = h('input.input', { type: 'date', value: addDays(next, 6), min: today, 'aria-label': 'Until' });
  const dates = h('div.handoff-dates', h('label.field-label', 'From'), from, h('label.field-label.handoff-until', 'Until'), to);
  const hint = h('p.field-hint');
  const sync = () => {
    const v = how?.value || 'all';
    dates.hidden = v === 'all' || !!count;
    if (count) count.el.hidden = v === 'all';
    to.hidden = v === 'one';
    dates.querySelector('.handoff-until').hidden = v === 'one';
    hint.textContent = v === 'all' ? (once(t) ? '' : 'They take it from today on. Past check-offs stay in the history.') : count ? '' : 'It comes back to your list after that. They see it on their list for those days.';
  };
  if (how && oneDay && !count) how.value = 'one';
  if (how) { how.onchange = sync; from.onchange = () => { if (to.value < from.value) to.value = from.value; }; }
  sync();
  const cover = () => {
    const v = how?.value || 'all';
    if (v === 'all') return null;
    if (count) return count.value();
    const a = from.value, b = v === 'one' ? from.value : to.value;
    if (!a || !b || a < today || b < a) throw new Error('Pick dates from today on.');
    if (addDays(a, COVER_MAX_DAYS - 1) < b) throw new Error('A cover can be up to 3 months. Pick “From now on” for longer.');
    if (!coverDays(t, a, b).length) throw new Error('This task doesn’t happen on those days.');
    return { start: a, end: b };
  };
  const pick = (p) => async () => {
    status.textContent = '';
    try {
      const cv = cover();
      await sendRequest({ to: p.aid, task: t, src: t.id, from: giver, cover: cv });
      sheet.close();
      const span = cv ? ` for ${spanText(cv.start, cv.end)}` : '';
      toast(p === GRAB ? `Up for grabs${span}. It stays on your list until someone takes it.` : owner ? `Handed off to ${p.name}${span}` : `Asked ${p.name}. It stays on your list until they say yes.`);
    } catch (e) { status.textContent = e?.message || 'That didn’t work. Try again.'; }
  };
  const sheet = openSheet({
    title: 'Hand off', cancel: true,
    content: h('div.handoff',
      h('p', h('strong', t.title)),
      how ? h('div.field', h('label.field-label', { for: 'handoff-how' }, 'For how long'), how, count?.el, dates) : null,
      hint,
      h('p.field-hint', owner ? 'It goes straight onto their list.' : 'They’re asked first. If they say no, an owner decides. Up for grabs goes to whoever takes it.'),
      h('div.assign-list', people.map((p) => h('button.task.assign-row.handoff-person', { type: 'button', onclick: pick(p), dataset: { aid: p.aid } }, personAvatar(p, 36), h('span.assign-name', p.name))),
        people.length > 1 ? h('button.task.assign-row.handoff-grab', { type: 'button', onclick: pick(GRAB) }, h('span.grab-icon', icon('share', { size: 22 })), h('span.assign-name', 'Up for grabs'), h('span.meta', 'Anyone can take it')) : null),
      status),
  });
}
/** Days of the giver's tasks that someone else covers, for a dimmed line on the giver's day. */
export { famHandOffFrom, swapTurns, openFamilyHandOff } from './famHandOff.js';
export function coveredOn(k) {
  const m = F.model();
  if (!m?.asks) return [];
  const giver = getExternal()?.aid || m.me;
  const tasks = getState().tasks;
  const out = [];
  for (const x of asks()) {
    if (!x.end || x.from !== giver || !isYes(x.state) || k < x.start || k > x.end) continue;
    const t = tasks.find((y) => y.id === x.src);
    if (t && occursOn({ ...t, exceptions: (t.exceptions || []).filter((d) => d !== k) }, k)) out.push({ t, who: nameOf(x.to) });
  }
  return out;
}
export function coveredSection(k) {
  const list = coveredOn(k);
  if (!list.length) return null;
  return h('section.section.covered-section', { 'aria-label': 'Covered by others' },
    h('ul.tasks.covered-list', list.map(({ t, who }) => h('li.task.covered-row', h('div.task-main', h('span.task-title', t.title), h('span.meta', `${who}’s covering`))))));
}
/** "Who does it" in a member's new-task form (owners have Assign to). value(): another person's id, or null for me. */
export function askField(initial = '') {
  const m = F.model();
  if (!asksOn() || m.role === 'owner' || getExternal()) return null;
  const sel = h('select.input', { id: 'task-who' }, h('option', { value: '' }, 'Me'), ...F.assignees().filter((p) => !p.me).map((p) => h('option', { value: p.aid }, p.name)), h('option', { value: '*' }, 'Up for grabs'));
  const hint = h('p.field-hint');
  const sync = () => { hint.hidden = !sel.value; hint.textContent = sel.value === '*' ? 'Anyone else in the household can take it. Nobody has it until then.' : 'They’re asked first. If they say no, an owner decides. Photos and the category stay with you.'; };
  if ([...sel.options].some((o) => o.value === initial)) sel.value = initial;
  sel.onchange = sync; sync();
  return { el: h('div.field.ask-field', h('label.field-label', { for: 'task-who' }, 'Who does it'), sel, hint), value: () => sel.value || null };
}
