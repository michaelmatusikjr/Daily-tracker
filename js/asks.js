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
import { askKey, expOf, isYes, receivedTask, giverStop, coverDays, KEEP_MS, SRC_RE, didKey, DID_KEEP_DAYS, COVER_MAX_DAYS } from './askRules.js';
import { occursOn } from './logic.js';
import { icon } from './icons.js';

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

async function notice(aid, title, body) {
  if (!aid || aid === F.model()?.me) return;
  try { await W.sendNotice(aid, nameOf(aid), 'ask', { title: title.slice(0, 160), body: String(body || '').slice(0, 240), url: '#open/notifs' }); } catch { /* a notice is best effort */ }
}
const write = (recs) => HH.famWrite(Object.entries(recs).map(([k, v]) => ({ space: 'done', k, v })));

/** Ask `to` to do `task` (a new one, or `src`: the giver's own task, handed off). An owner's request is approved at once.
 * cover { start, end }: a repeating task handed off for those days only. */
export async function sendRequest({ to, task, src = null, from = null, cover = null, own = false }) {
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
  await write({ [askKey.ask(me, id)]: { ...(grab ? { grab, ...(own ? { own } : {}) } : { to }), from: giver, ...(src ? { src } : {}), start, ...(cv ? { end: cv.end } : {}), exp: expOf(t, today, cv?.end), at: Date.now(), task: t } });
  const span = cv ? ` (${spanText(cv.start, cv.end)})` : '';
  if (grab) {
    for (const p of F.assignees()) if (p.aid !== giver && (!own || m.owners.has(p.aid))) notice(p.aid, own ? 'is away and asks you to find someone' : cv ? 'needs someone to cover a task' : 'put a task up for grabs', t.title + span);
  } else if (owner) {
    notice(to, cv ? 'asked you to cover a task' : 'gave you a task', t.title + span);
    if (giver !== me) notice(giver, `passed your task to ${nameOf(to)}${cv ? ' for a while' : ''}`, t.title + span);
  } else notice(to, cv ? 'asked you to cover a task' : src ? 'asked you to take over a task' : 'asked you to do a task', t.title + span);
  return id;
}

/** a: accept | decline | approve | cancel. Syncs first, so an answer that came in meanwhile wins. */
export async function answer(id, a) {
  await S.syncNow().catch(() => false);
  const m = F.model();
  const x = m?.asks?.get(id);
  if (!x || x.state !== 'open') { toast(x ? 'This request was already answered.' : 'This request is gone.', { force: true }); return false; }
  await write({ [askKey.ans(x.author, id, m.me)]: { a, day: todayKey(), at: Date.now(), h: x.t } });
  const title = x.task.title;
  if (a === 'accept') {
    notice(x.author, x.grab ? 'took the task you put up for grabs' : 'accepted your request', title);
    if (x.grab && x.from !== x.author) notice(x.from, 'took over your task', title);
    toast(x.grab ? 'It’s yours. Added to your list' : 'Added to your list');
  }
  else if (a === 'approve') { notice(x.author, 'approved your request', title); notice(x.to, 'gave you a task', title); toast(`Approved. It goes on ${nameOf(x.to)}’s list.`); }
  else if (a === 'decline') { notice(x.author, 'declined your request', title); toast('Declined'); }
  else toast('Request cancelled');
  return true;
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
  for (const k of have.keys()) if (!want.has(k)) rows[k] = null;
  return rows;
}
// An owner's no that arrives after a member's yes: the receiver's untouched copy is archived, the giver's comes back.
function undoFlip(x, me, rows) {
  if (x.to === me && x.made) {
    const t = getState().tasks.find((y) => y.id === x.id);
    if (t && !t.archived && !t.done && !t.updatedAt && !Object.keys(t.doneDates || {}).length) update((s) => { const y = s.tasks.find((z) => z.id === x.id); if (y && !y.archived) { y.archived = true; y.archivedOn = todayKey(); } });
  }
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
  const m = F.model();
  const st = S.syncState();
  // Only on this person's own synced profile, signed in and fully pulled: never into another person's open profile.
  if (!m || getExternal() || !st.token || !st.pulled || st.locked || !S.syncedIds().includes(getActiveProfile()?.id) || !(await HH.famPulled())) return;
  const me = m.me;
  const rows = {};
  for (const x of asks()) {
    // A month on, only the request's writer deletes it; nobody acts on it any more.
    if (x.old) { if (x.author === me && x.state !== 'open') rows[askKey.ask(me, x.id)] = null; continue; }
    if (!isYes(x.state)) { if (x.state !== 'open') undoFlip(x, me, rows); continue; }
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
  const did = didRows(m);
  Object.assign(rows, did);
  if (Object.keys(rows).length) await write(rows);
  // The person who asked hears once, after the row is shared: new rows only, checked off in the last hour.
  const had = new Set((m.did || []).map((x) => didKey(x.by, x.task, x.day)));
  for (const [k, v] of Object.entries(did)) {
    if (!v || had.has(k) || told.has(k) || Date.now() - v.at > 3600000) continue;
    told.add(k);
    try { await W.sendNotice(v.for, nameOf(v.for), 'dofor', { title: v.title || 'a task', body: 'The task you asked for is done', url: '#open/notifs' }); } catch { /* best effort */ }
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
      if (x.to === me) out.push({ x, kind: 'toMe' });
      else if (x.author === me || x.from === me) out.push({ x, kind: 'sent' });
      else if (owner) out.push({ x, kind: 'approve' });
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
    case 'toMe': if (x.end) return x.from !== x.author ? `${by} asked you to cover for ${nameOf(x.from)}` : `${by} asked you to cover`;
      return x.src && x.from !== x.author ? `${by} asked you to take over ${nameOf(x.from)}’s task` : x.src ? `${by} asked you to take over` : `${by} asked you to do`;
    case 'approve': return `${by} asked ${to} to do`;
    case 'sent': return x.own ? 'Waiting for an owner to find someone' : x.grab ? 'Up for grabs, waiting for someone' : `Waiting for ${to}`;
    case 'grab': return x.own ? `${nameOf(x.from)} is away and asks you to find someone` : x.from !== x.author ? `${by} put ${nameOf(x.from)}’s task up for grabs` : x.end ? `${by} needs someone to cover` : `${by} put this up for grabs`;
    case 'given': return `${nameOf(x.by)} gave you`;
    case 'passed': return `${by} passed your task to ${to}`;
    default: return x.grab && x.state === 'accepted' ? `${to} took it` : x.grab && x.state === 'expired' ? 'Nobody took it' : x.grab && x.state === 'declined' ? `${nameOf(x.by)} ${x.own ? 'found someone' : 'removed it'}` : x.state === 'accepted' ? `${to} accepted` : x.state === 'approved' ? `${nameOf(x.by)} approved it for ${to}` : x.state === 'expired' ? `${to} didn’t answer` : x.by === x.to ? `${to} declined` : `${nameOf(x.by)} declined it`;
  }
}
function act(btn, fn) {
  return async () => {
    btn.disabled = true;
    try { await fn(); } catch (e) { toast(e?.message || 'That didn’t work. Try again.', { force: true }); } finally { btn.disabled = false; }
  };
}
function button(label, cls, fn) { const b = h(`button.btn.small${cls}`, { type: 'button' }, label); b.onclick = act(b, fn); return b; }
export function requestsCard() {
  if (getExternal()) return null;
  const items = cardItems();
  if (!items.length) return null;
  const rows = items.map((it) => {
    const { x, kind } = it;
    const person = F.personOf(kind === 'sent' || kind === 'approve' || kind === 'outcome' || kind === 'backToMe' ? x.to : kind === 'coverDone' ? x.from : x.author);
    const btns = kind === 'grab' && x.own ? [button('Find someone', '.primary', () => import('./away.js').then((a) => a.findSomeone(x)))]
      : kind === 'grab' ? [button('I’ll take it', '.primary', () => answer(x.id, 'accept')), F.model()?.role === 'owner' ? button('Remove', '.secondary', () => answer(x.id, 'decline')) : null].filter(Boolean)
      : kind === 'toMe' ? [button('Accept', '.primary', () => answer(x.id, 'accept')), button('Decline', '.secondary', () => answer(x.id, 'decline'))]
      : kind === 'approve' ? [button('Approve', '.primary', () => answer(x.id, 'approve')), button('Decline', '.secondary', () => answer(x.id, 'decline'))]
      : kind === 'sent' ? [button('Cancel', '.secondary', () => answer(x.id, 'cancel'))]
      : [button('OK', '.secondary', () => dismiss(it.key || x.id))];
    return h('li.ask-row', { dataset: { id: x.id, kind } },
      person ? personAvatar(person, 32) : null,
      h('div.ask-text', h('span.meta.ask-line', lineOf(it)), h('span.ask-title', x.task.title), h('span.meta.ask-when', whenText(x))),
      h('div.ask-btns', btns));
  });
  return h('section.card.asks-card', { 'aria-label': 'Requests' }, h('h2.section-title', 'Requests'), h('ul.ask-list', rows));
}

export function canHandOff(t) {
  const m = F.model();
  if (!asksOn() || !t || !SRC_RE.test(t.id) || t.archived || t.earlyOf || t.lateOf || (once(t) && t.done)) return false;
  const giver = getExternal()?.aid || m.me;
  if (asks().some((x) => x.src === t.id && x.from === giver && (x.state === 'open' || (isYes(x.state) && !x.made)))) return false; // already being handed off
  return !getExternal() || m.role === 'owner';
}
const GRAB = { aid: '*', name: 'Up for grabs' };
export function openHandOff(taskId, k = todayKey()) {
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
  for (let i = 0; i < 366 && !occursOn(t, next); i++) next = addDays(next, 1);
  const how = once(t) ? null : h('select.input', { id: 'handoff-how', 'aria-label': 'For how long' }, h('option', { value: 'all' }, 'From now on'), h('option', { value: 'one' }, 'Just one day'), h('option', { value: 'while' }, 'For a while'));
  const from = h('input.input', { type: 'date', value: next, min: today, 'aria-label': 'From' });
  const to = h('input.input', { type: 'date', value: addDays(next, 6), min: today, 'aria-label': 'Until' });
  const dates = h('div.handoff-dates', h('label.field-label', 'From'), from, h('label.field-label.handoff-until', 'Until'), to);
  const hint = h('p.field-hint');
  const sync = () => {
    const v = how?.value || 'all';
    dates.hidden = v === 'all';
    to.hidden = v === 'one';
    dates.querySelector('.handoff-until').hidden = v === 'one';
    hint.textContent = v === 'all' ? (once(t) ? '' : 'They take it from today on. Past check-offs stay in the history.') : 'It comes back to your list after that. They see it on their list for those days.';
  };
  if (how) { how.onchange = sync; from.onchange = () => { if (to.value < from.value) to.value = from.value; }; }
  sync();
  const cover = () => {
    const v = how?.value || 'all';
    if (v === 'all') return null;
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
      toast(p === GRAB ? `Up for grabs${span}. It stays on your list until someone takes it.` : owner ? `Handed off to ${p.name}${span}` : `Sent to ${p.name}. It stays on your list until they accept.`);
    } catch (e) { status.textContent = e?.message || 'That didn’t work. Try again.'; }
  };
  const sheet = openSheet({
    title: 'Hand off',
    content: h('div.handoff',
      h('p', h('strong', t.title)),
      how ? h('div.field', h('label.field-label', { for: 'handoff-how' }, 'For how long'), how, dates) : null,
      hint,
      h('p.field-hint', owner ? 'It goes straight onto their list.' : 'They need to accept it, or an owner can approve it.'),
      h('div.assign-list', people.map((p) => h('button.task.assign-row.handoff-person', { type: 'button', onclick: pick(p), dataset: { aid: p.aid } }, personAvatar(p, 32), h('span.assign-name', p.name))),
        people.length > 1 ? h('button.task.assign-row.handoff-grab', { type: 'button', onclick: pick(GRAB) }, h('span.grab-icon', icon('share', { size: 22 })), h('span.assign-name', 'Up for grabs'), h('span.meta', 'Anyone can take it')) : null),
      status),
  });
}
/** Owners: hand a household task from one person (the open day's, or its only person) to another. */
export function famHandOffFrom(e) {
  const m = F.model();
  if (!m || m.role !== 'owner' || e.kind !== 'task' || m.people.size < 2) return null;
  const from = e.as || (e.who.length === 1 ? e.who[0] : e.mode === 'rotate' ? e.turn : null);
  return from && e.who.includes(from) ? from : null;
}
/** Take turns: give days' turns to other people ({ day: aid }); a day's own turn person clears it. */
export async function swapTurns(entry, map) {
  const swaps = { ...(entry.rot?.swaps || {}) };
  const keepFrom = addDays(todayKey(), -60);
  for (const d of Object.keys(swaps)) if (d < keepFrom) delete swaps[d];
  Object.assign(swaps, map);
  return F.saveItem({ entry: { ...entry, rot: { ...entry.rot, swaps } }, kind: entry.kind, data: entry.item, who: entry.who, mode: 'rotate', also: entry.also, followers: entry.followers || undefined });
}
/** A rotation's next `aid` turns from `k` on, up to `to` (or the first `n`). */
function turnsOf(full, aid, k, to, n = 999) {
  const m = F.model(), it = m.items.get(full.id), out = [];
  for (let d = k, i = 0; i < 400 && d <= to && out.length < n; d = addDays(d, 1), i++) if (occursOn(full.item, d) && F.turnOf(m, it, d) === aid) out.push(d);
  return out;
}
export function openFamilyHandOff(e) {
  const from = famHandOffFrom(e);
  if (!from) return;
  const full = { ...e, ...(F.itemById(e.id) || {}) };
  const rot = full.mode === 'rotate';
  const today = todayKey();
  const status = h('p.form-error', { role: 'alert' });
  // Take turns: this turn, a trade, or a while, to anyone; from now on only to someone not taking turns yet.
  const first = rot ? turnsOf(full, from, e.date > today ? e.date : today, addDays(today, 366), 1)[0] : null;
  const how = rot && first ? h('select.input', { id: 'handoff-how', 'aria-label': 'For how long' }, h('option', { value: 'one' }, 'Just this turn'), h('option', { value: 'trade' }, 'Trade turns'), h('option', { value: 'while' }, 'For a while'), h('option', { value: 'all' }, 'From now on')) : null;
  const fromIn = h('input.input', { type: 'date', value: first || today, min: today, 'aria-label': 'From' });
  const toIn = h('input.input', { type: 'date', value: addDays(first || today, 13), min: today, 'aria-label': 'Until' });
  const dates = h('div.handoff-dates', h('label.field-label', 'From'), fromIn, h('label.field-label', 'Until'), toIn);
  const hint = h('p.field-hint');
  const list = h('div.assign-list');
  const v = () => how?.value || 'all';
  const pick = (p) => async () => {
    status.textContent = '';
    try {
      const mode = v();
      let id, msg = `Handed off to ${p.name}`, note = `passed your task to ${p.name}`;
      if (mode === 'all') {
        const who = (rot ? full.order || full.who : full.who).map((a) => (a === from ? p.aid : a));
        id = await F.saveItem({ entry: full, kind: 'task', data: full.item, who, mode: full.mode, also: full.also, followers: full.followers || undefined });
      } else {
        const map = {};
        let days = mode === 'while' ? (fromIn.value && toIn.value >= fromIn.value && toIn.value <= addDays(fromIn.value, COVER_MAX_DAYS - 1) ? turnsOf(full, from, fromIn.value < today ? today : fromIn.value, toIn.value) : null) : [first];
        if (!days) throw new Error('Pick dates from today on, up to 3 months.');
        if (!days.length) throw new Error(`${nameOf(from)} has no turns on those days.`);
        for (const d of days) map[d] = p.aid;
        if (mode === 'trade') {
          const back = full.who.includes(p.aid) ? turnsOf(full, p.aid, addDays(first, 1), addDays(first, 366), 1)[0] : null;
          if (!back) throw new Error(`${p.name} has no turn coming up to trade.`);
          map[back] = from;
          msg = `${p.name} takes ${fmtDateShort(first)}, ${nameOf(from)} takes ${fmtDateShort(back)}`;
          note = `traded turns with ${p.name}: they do ${fmtDateShort(first)}, you do ${fmtDateShort(back)}`;
        } else {
          msg += days.length === 1 ? ` for ${fmtDateShort(days[0])}` : ` for ${days.length} turns`;
          note += days.length === 1 ? ` for ${fmtDateShort(days[0])}` : ` for ${spanText(days[0], days[days.length - 1])}`;
        }
        id = await swapTurns(full, map);
        if (id) notice(p.aid, mode === 'trade' ? `traded turns with you: you do ${fmtDateShort(first)}` : `gave you ${nameOf(from)}’s turn`, full.item.title);
      }
      if (!id) return;
      sheet.close();
      notice(from, note, full.item.title);
      toast(msg);
    } catch (err) { status.textContent = err?.message || 'That didn’t work. Try again.'; }
  };
  const sync = () => {
    const mode = v();
    dates.hidden = mode !== 'while';
    const people = F.assignees().filter((p) => p.aid !== from && (mode === 'all' ? !full.who.includes(p.aid) : full.who.includes(p.aid)));
    hint.textContent = mode === 'one' ? `${fmtDateShort(first)} is ${nameOf(from)}’s turn. They do it, and the turns carry on as before.`
      : mode === 'trade' ? `They do ${nameOf(from)}’s turn on ${fmtDateShort(first)}, and ${nameOf(from)} does their next turn.`
      : mode === 'while' ? `They do ${nameOf(from)}’s turns on those days. The turns carry on as before.`
      : `From ${nameOf(from)}. ${rot ? 'They take that person’s turns from today on.' : 'It moves to their list from today on.'} It goes straight onto their list.`;
    list.replaceChildren(...(people.length ? people.map((p) => h('button.task.assign-row.handoff-person', { type: 'button', onclick: pick(p), dataset: { aid: p.aid } }, personAvatar(p, 32), h('span.assign-name', p.name))) : [h('p.field-hint', mode === 'all' && rot ? 'Everyone else already takes turns. Pick Just this turn, Trade turns or For a while.' : 'Everyone else already has it.')]));
  };
  if (how) how.onchange = sync;
  sync();
  const sheet = openSheet({
    title: 'Hand off',
    content: h('div.handoff',
      h('p', h('strong', full.item.title)),
      how ? h('div.field', h('label.field-label', { for: 'handoff-how' }, 'For how long'), how, dates) : null,
      hint, list, status),
  });
}
/** Days of the giver's tasks that someone else covers, for a dimmed line on the giver's day. */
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
export function askField() {
  const m = F.model();
  if (!asksOn() || m.role === 'owner' || getExternal()) return null;
  const sel = h('select.input', { id: 'task-who' }, h('option', { value: '' }, 'Me'), ...F.assignees().filter((p) => !p.me).map((p) => h('option', { value: p.aid }, p.name)), h('option', { value: '*' }, 'Up for grabs'));
  const hint = h('p.field-hint');
  const sync = () => { hint.hidden = !sel.value; hint.textContent = sel.value === '*' ? 'Anyone else in the household can take it. Nobody has it until then.' : 'They get it once they accept, or an owner approves. Photos and the category stay with you.'; };
  sel.onchange = sync; sync();
  return { el: h('div.field.ask-field', h('label.field-label', { for: 'task-who' }, 'Who does it'), sel, hint), value: () => sel.value || null };
}
