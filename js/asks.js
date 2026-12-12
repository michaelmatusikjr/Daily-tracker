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
import { askKey, expOf, isYes, receivedTask, giverStop, KEEP_MS, SRC_RE, didKey, DID_KEEP_DAYS } from './askRules.js';

const SEEN_KEY = 'dailyTracker:askSeen';
const SHOW_MS = 14 * 86400000; // an answered request shows on the card this long, until dismissed
const rnd22 = () => { const b = crypto.getRandomValues(new Uint8Array(16)); return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const nameOf = (aid) => F.personOf(aid)?.name || 'Someone';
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
  return out;
}

async function notice(aid, title, body) {
  if (!aid || aid === F.model()?.me) return;
  try { await W.sendNotice(aid, nameOf(aid), 'ask', { title: title.slice(0, 160), body: String(body || '').slice(0, 240), url: '#open/notifs' }); } catch { /* a notice is best effort */ }
}
const write = (recs) => HH.famWrite(Object.entries(recs).map(([k, v]) => ({ space: 'done', k, v })));

/** Ask `to` to do `task` (a new one, or `src`: the giver's own task, handed off). An owner's request is approved at once. */
export async function sendRequest({ to, task, src = null, from = null }) {
  const m = F.model();
  if (!m) throw new Error('You’re not in a household.');
  const me = m.me;
  const giver = from || me;
  if (to === giver) throw new Error('That’s already their task.');
  const today = todayKey();
  const id = rnd22();
  const t = travelling(task);
  const start = once(t) || t.date > today ? t.date : today;
  const owner = m.role === 'owner';
  await write({ [askKey.ask(me, id)]: { to, from: giver, ...(src ? { src } : {}), start, exp: expOf(t, today), at: Date.now(), task: t } });
  if (owner) {
    notice(to, 'gave you a task', t.title);
    if (giver !== me) notice(giver, `passed your task to ${nameOf(to)}`, t.title);
  } else notice(to, src ? 'asked you to take over a task' : 'asked you to do a task', t.title);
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
  if (a === 'accept') { notice(x.author, 'accepted your request', title); toast('Added to your list'); }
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
  const add = (id, d, at, t) => { if (SRC_RE.test(id) && d && d >= since) want.set(didKey(me, id, d), { for: t.forWho, at: Math.round(at || fromKey(d).getTime()), title: String(t.title || '').slice(0, 160) }); };
  for (const t of getState().tasks) {
    if (!t.forWho || t.forWho === me) continue;
    const of = t.earlyOf || t.lateOf;
    if (of) { if (t.done) add(of.id, of.date, t.completedAt, t); } else if (t.recur && t.recur.type !== 'none') { for (const d of Object.keys(t.doneDates || {})) if (t.doneDates[d]) add(t.id, d, t.doneAt?.[d], t); } else if (t.done) add(t.id, t.doneOn || t.date, t.completedAt, t);
  }
  const have = new Map((m.did || []).filter((x) => x.by === me).map((x) => [didKey(me, x.task, x.day), x]));
  for (const [k, v] of want) { const x = have.get(k); if (!x || x.for !== v.for || x.at !== v.at || x.title !== v.title) rows[k] = v; }
  for (const k of have.keys()) if (!want.has(k)) rows[k] = null;
  return rows;
}
// An owner's no that arrives after a member's yes: the receiver's untouched copy is archived, the giver's comes back.
function undoFlip(x, me) {
  if (x.to === me && x.made) {
    const t = getState().tasks.find((y) => y.id === x.id);
    if (t && !t.archived && !t.done && !t.updatedAt && !Object.keys(t.doneDates || {}).length) update((s) => { const y = s.tasks.find((z) => z.id === x.id); if (y && !y.archived) { y.archived = true; y.archivedOn = todayKey(); } });
  }
  if (x.from === me && x.src) {
    const t = getState().tasks.find((y) => y.id === x.src);
    if (t?.archived && t.passedTo === x.to) update((s) => { const y = s.tasks.find((z) => z.id === x.src); if (y) { delete y.archived; delete y.archivedOn; delete y.passedTo; y.updatedAt = Date.now(); } });
  }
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
    if (!isYes(x.state)) { if (x.state !== 'open') undoFlip(x, me); continue; }
    if (x.to === me && !x.made) {
      if (!getState().tasks.some((t) => t.id === x.id)) {
        const task = receivedTask(x.task, x.id, x.start, x.from);
        update((s) => {
          if (s.tasks.some((t) => t.id === x.id)) return;
          const order = s.tasks.reduce((n, t) => Math.max(n, t.order || 0), 0) + 1;
          s.tasks.push({ ...task, order, createdAt: Date.now() });
        });
      }
      rows[askKey.made(x.author, x.id, me)] = { at: Date.now() };
    }
    // The giver's copy retires only once the receiver's phone has added theirs.
    if (x.from === me && x.src && x.made) {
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
  return `Repeats, from ${fmtDateShort(x.start)}${t.time ? ', ' + fmtTime(t.time, getState().settings.timeFormat) : ''}`;
}
export function cardItems() {
  const m = F.model();
  if (!m?.asks) return [];
  const me = m.me, owner = m.role === 'owner', s = seen();
  const out = [];
  for (const x of asks().sort((a, b) => b.at - a.at)) {
    if (x.state === 'open') {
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
    case 'toMe': return x.src && x.from !== x.author ? `${by} asked you to take over ${nameOf(x.from)}’s task` : x.src ? `${by} asked you to take over` : `${by} asked you to do`;
    case 'approve': return `${by} asked ${to} to do`;
    case 'sent': return `Waiting for ${to}`;
    case 'given': return `${nameOf(x.by)} gave you`;
    case 'passed': return `${by} passed your task to ${to}`;
    default: return x.state === 'accepted' ? `${to} accepted` : x.state === 'approved' ? `${nameOf(x.by)} approved it for ${to}` : x.state === 'expired' ? `${to} didn’t answer` : x.by === x.to ? `${to} declined` : `${nameOf(x.by)} declined it`;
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
    const person = F.personOf(kind === 'sent' || kind === 'approve' || kind === 'outcome' ? x.to : x.author);
    const btns = kind === 'toMe' ? [button('Accept', '.primary', () => answer(x.id, 'accept')), button('Decline', '.secondary', () => answer(x.id, 'decline'))]
      : kind === 'approve' ? [button('Approve', '.primary', () => answer(x.id, 'approve')), button('Decline', '.secondary', () => answer(x.id, 'decline'))]
      : kind === 'sent' ? [button('Cancel', '.secondary', () => answer(x.id, 'cancel'))]
      : [button('OK', '.secondary', () => dismiss(x.id))];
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
export function openHandOff(taskId) {
  const t = getState().tasks.find((x) => x.id === taskId);
  if (!canHandOff(t)) return;
  const m = F.model();
  const giver = getExternal()?.aid || m.me;
  const owner = m.role === 'owner';
  const people = F.assignees().filter((p) => p.aid !== giver);
  const status = h('p.form-error', { role: 'alert' });
  const pick = (p) => async () => {
    status.textContent = '';
    try {
      await sendRequest({ to: p.aid, task: t, src: t.id, from: giver });
      sheet.close();
      toast(owner ? `Handed off to ${p.name}` : `Sent to ${p.name}. It stays on your list until they accept.`);
    } catch (e) { status.textContent = e?.message || 'That didn’t work. Try again.'; }
  };
  const sheet = openSheet({
    title: 'Hand off',
    content: h('div.handoff',
      h('p', h('strong', t.title)),
      h('p.field-hint', once(t) ? '' : 'They take it from today on. Past check-offs stay in the history.'),
      h('p.field-hint', owner ? 'It goes straight onto their list.' : 'They need to accept it, or an owner can approve it.'),
      h('div.assign-list', people.map((p) => h('button.task.assign-row.handoff-person', { type: 'button', onclick: pick(p), dataset: { aid: p.aid } }, personAvatar(p, 32), h('span.assign-name', p.name)))),
      status),
  });
}
/** "Who does it" in a member's new-task form (owners have Assign to). value(): another person's id, or null for me. */
export function askField() {
  const m = F.model();
  if (!asksOn() || m.role === 'owner' || getExternal()) return null;
  const sel = h('select.input', { id: 'task-who' }, h('option', { value: '' }, 'Me'), ...F.assignees().filter((p) => !p.me).map((p) => h('option', { value: p.aid }, p.name)));
  const hint = h('p.field-hint', 'They get it once they accept, or an owner approves. Photos and the category stay with you.');
  const sync = () => { hint.hidden = !sel.value; };
  sel.onchange = sync; sync();
  return { el: h('div.field.ask-field', h('label.field-label', { for: 'task-who' }, 'Who does it'), sel, hint), value: () => sel.value || null };
}
