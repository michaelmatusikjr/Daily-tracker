// Request rules.
import { addDays, diffDays, todayKey, toKey } from './dates.js';
import { occursOn } from './logic.js';

const ID = '([A-Za-z0-9_-]{22})';
// ---------- keys ----------
// The writer's account id is in every key, so a row planted under someone else's key is never applied (family.js donePassed).
export const ASK_RE = new RegExp(`^ask/${ID}/${ID}$`);
export const ANS_RE = new RegExp(`^ask/${ID}/${ID}/a/${ID}$`);
export const MADE_RE = new RegExp(`^ask/${ID}/${ID}/m/${ID}$`);
const ID_RE = /^[A-Za-z0-9_-]{22}$/;
export const SRC_RE = /^[A-Za-z0-9_-]{1,40}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const askKey = { ask: (w, id) => `ask/${w}/${id}`, ans: (w, id, aid) => `ask/${w}/${id}/a/${aid}`, made: (w, id, aid) => `ask/${w}/${id}/m/${aid}` };
// assign: an owner picks someone else (`to`) after a no.
export const ANSWERS = ['accept', 'decline', 'approve', 'assign', 'cancel'];
export const KEEP_MS = 30 * 86400000;
export const WAIT_DAYS = 3;
export const COVER_MAX_DAYS = 92;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const dayOf = (at) => toKey(new Date(at));
const okAt = (v) => Number.isFinite(v) && v > 0;

export function normHead(v) {
  // grab: up for grabs, no `to` until someone takes it.
  const grab = isObj(v) && v.grab === true;
  if (!isObj(v) || (grab ? v.to != null : !ID_RE.test(v.to)) || !ID_RE.test(v.from) || v.to === v.from) return null;
  if (!DATE_RE.test(v.start) || !DATE_RE.test(v.exp) || !okAt(v.at)) return null;
  const src = typeof v.src === 'string' && SRC_RE.test(v.src) ? v.src : null;
  // end: a cover, start..end.
  const end = src && DATE_RE.test(v.end) && v.end >= v.start && diffDays(v.start, v.end) < COVER_MAX_DAYS ? v.end : null;
  return { to: grab ? null : v.to, from: v.from, src, start: v.start, exp: v.exp, at: Math.round(v.at), ...(end ? { end } : {}), ...(grab ? { grab, ...(v.own === true ? { own: true } : {}) } : {}) };
}
// `h`: the edit time of the request answered; rewriting a request voids older answers.
export function normAnswer(v) {
  if (!isObj(v) || !ANSWERS.includes(v.a) || !DATE_RE.test(v.day) || !okAt(v.at) || !okAt(v.h) || (v.a === 'assign' && !ID_RE.test(v.to))) return null;
  return { a: v.a, day: v.day, at: Math.round(v.at), h: v.h, ...(v.a === 'assign' ? { to: v.to } : {}) };
}
export const normMade = (v) => (isObj(v) && okAt(v.at) ? { at: Math.round(v.at) } : null);

export const headAllowed = (head, author, members, owners) =>
  members.has(author) && (head.grab || members.has(head.to)) && members.has(head.from) && (author === head.from || owners.has(author));

export function answerAllowed(head, author, aid, a, owners) {
  if (author !== aid) return false;
  if (a === 'accept') return head.grab ? aid !== head.from && (!head.own || owners.has(aid)) : aid === head.to;
  if (a === 'approve' || a === 'assign') return owners.has(aid) && !head.grab;
  if (a === 'decline') return aid === head.to || owners.has(aid);
  if (a === 'cancel') return aid === head.author || aid === head.from;
  return false;
}

const byTime = (x, y) => (x.t - y.t) || (x.aid < y.aid ? -1 : x.aid > y.aid ? 1 : 0);
/** After a member's no the owners have at least WAIT_DAYS to answer. */
const ownersUntil = (head, no) => { const d = addDays(no.day, WAIT_DAYS), last = d > head.exp ? d : head.exp; return head.end && head.end < last ? head.end : last; };
// Every device picks the same winner, ordered by edit time `t` then account id.
export function resolve(head, answers, owners, today) {
  if (owners.has(head.author) && !head.grab) return { state: 'approved', by: head.author, day: null }; // an owner's request needs no answer
  const all = answers.filter((x) => x.h === head.t && answerAllowed(head, x.author, x.aid, x.a, owners));
  const no = !head.grab && !owners.has(head.to) ? all.find((x) => x.a === 'decline' && x.aid === head.to && x.day <= head.exp) : null;
  const until = no ? ownersUntil(head, no) : head.exp;
  const ok = all.filter((x) => x !== no && x.day <= (x.a === 'accept' ? head.exp : until));
  // An owner's answer beats a member's; the later owner wins; else the first.
  // Up for grabs: an owner's Remove wins, else the first taker.
  const own = ok.filter((x) => owners.has(x.aid) && (!head.grab || x.a === 'decline'));
  const pool = (own.length ? own : ok).sort(byTime);
  const w = own.length ? pool[pool.length - 1] : pool[0];
  const said = no ? { no: { by: no.aid, day: no.day } } : {};
  if (!w) return { state: today > until ? 'expired' : 'open', by: null, day: null, ...said };
  const state = { accept: 'accepted', approve: 'approved', assign: 'approved', decline: 'declined', cancel: 'cancelled' }[w.a];
  return { state, by: w.aid, day: w.day, ...said, ...(w.a === 'assign' ? { to: w.to } : {}) };
}
export const isYes = (state) => state === 'accepted' || state === 'approved';
export const startOf = (head, res) => (res.day && res.day > head.start ? res.day : head.start);
export function expOf(task, today, end = null) {
  const once = !task.recur || task.recur.type === 'none';
  if (once) return task.date > today ? task.date : today;
  const w = addDays(today, WAIT_DAYS);
  return end && end < w ? (end > today ? end : today) : w;
}
export function receivedTask(task, id, start, forWho, end = null, handedOff = false) {
  const once = !task.recur || task.recur.type === 'none';
  const { attachments: _a, archived: _ar, archivedOn: _ao, doneDates: _d, missedDates: _m, doneAt: _da, completedAt: _c, done: _dn, doneOn: _do, earlyOf: _e, lateOf: _l, clearedBefore: _cb, order: _o, category: _cat, forWho: _fw, handedOff: _ho, ...rest } = task;
  return { ...rest, id, done: false, doneDates: {}, exceptions: (task.exceptions || []).filter((k) => k >= start), category: null, ...(forWho ? { forWho, ...(handedOff ? { handedOff: true } : {}) } : {}), ...(once ? {} : task.date < start ? { clearedBefore: start } : {}), ...(end && !once && !(rest.endsOn && rest.endsOn < end) ? { endsOn: end } : {}) };
}
/** The giver's days in a cover. */
export function coverDays(task, start, end) {
  const out = [];
  for (let k = start; k <= end && out.length < COVER_MAX_DAYS; k = addDays(k, 1)) if (occursOn(task, k)) out.push(k);
  return out;
}
export const giverStop = (task, start) => (!task.recur || task.recur.type === 'none' ? task.date : start);

export const DID_RE = /^did\/([A-Za-z0-9_-]{22})\/([A-Za-z0-9_-]{1,40})\/(\d{4}-\d{2}-\d{2})$/;
export const didKey = (w, task, day) => `did/${w}/${task}/${day}`;
export const DID_KEEP_DAYS = 400;
export function normDid(v) {
  if (!isObj(v) || !ID_RE.test(v.for) || !Number.isFinite(v.at) || v.at <= 0) return null;
  return { for: v.for, at: Math.round(v.at), title: typeof v.title === 'string' ? v.title.slice(0, 160) : '', ...(v.ho === true ? { ho: true } : {}) };
}
/** Check-offs done for someone else: [{ by, task, day, for, at, title }], only the writer's own rows. */
export function buildDid(rows, members) {
  const out = [];
  for (const { k, v, author } of rows) {
    const m = v && DID_RE.exec(k);
    if (m && author === m[1] && members.has(m[1]) && v.for !== m[1]) out.push({ by: m[1], task: m[2], day: m[3], for: v.for, at: v.at, title: v.title, ...(v.ho === true ? { ho: true } : {}) });
  }
  return out;
}
// I'm away: a person's own row or an owner's for them; the latest `at` counts, so coming back writes an ended row.
export const AWAY_RE = /^away\/([A-Za-z0-9_-]{22})$/;
export const AWAY_BY_RE = /^away\/([A-Za-z0-9_-]{22})\/([A-Za-z0-9_-]{22})$/;
export const awayKey = (aid, by = null) => (by && by !== aid ? `away/${by}/${aid}` : `away/${aid}`);
export function normAway(v) {
  if (!isObj(v) || !DATE_RE.test(v.start) || !DATE_RE.test(v.end) || v.end < v.start || diffDays(v.start, v.end) >= COVER_MAX_DAYS || !okAt(v.at)) return null;
  const fam = Array.isArray(v.fam) ? [...new Set(v.fam.filter((x) => typeof x === 'string' && SRC_RE.test(x)))].slice(0, 40) : [];
  const undo = normUndo(v.undo);
  return { start: v.start, end: v.end, at: Math.round(v.at), fam, ...(undo.length ? { undo } : {}) };
}
/** For I'm back (awayBack.js): `d` in days from the start. */
const normUndo = (l) => (Array.isArray(l) ? l : []).filter((x) => isObj(x) && typeof x.id === 'string' && SRC_RE.test(x.id) && ['own', 'fam', 'rot', 'move'].includes(x.k) && Array.isArray(x.d))
  .slice(0, 80).map((x) => ({ id: x.id, k: x.k, d: [...new Set(x.d.filter((n) => Number.isInteger(n) && n >= 0 && n < COVER_MAX_DAYS))] })).filter((x) => x.d.length);
export function buildAway(rows, members, owners = new Set()) {
  const out = new Map();
  const take = (aid, v, by) => { const cur = out.get(aid); if (!cur || v.at > cur.at || (v.at === cur.at && !by)) out.set(aid, { ...v, by }); };
  for (const { k, v, t, author } of rows) {
    let m;
    // An older app's I'm back deletes its own row: that counts as ended at the delete.
    if (!v) { if ((m = AWAY_RE.exec(k)) && author === m[1] && members.has(m[1]) && Number(t) > 0) take(m[1], { start: '1970-01-01', end: '1970-01-01', at: Number(t), fam: [] }, null); continue; }
    if ((m = AWAY_RE.exec(k))) { if (author === m[1] && members.has(m[1])) take(m[1], v, null); }
    else if ((m = AWAY_BY_RE.exec(k))) { if (author === m[1] && owners.has(m[1]) && members.has(m[2]) && m[1] !== m[2]) take(m[2], { ...v, fam: [] }, m[1]); }
  }
  return out;
}
export const isAskKey = (k) => ASK_RE.test(k) || ANS_RE.test(k) || MADE_RE.test(k) || DID_RE.test(k) || AWAY_RE.test(k) || AWAY_BY_RE.test(k) || FASK_RE.test(k) || FANS_RE.test(k) || HOFF_RE.test(k) || WK_RE.test(k);
export function askPlanted(k, w) {
  const m = ASK_RE.exec(k) || ANS_RE.exec(k) || MADE_RE.exec(k) || FANS_RE.exec(k);
  if (!m) { const d = DID_RE.exec(k) || AWAY_RE.exec(k) || AWAY_BY_RE.exec(k) || FASK_RE.exec(k) || HOFF_RE.exec(k) || WK_RE.exec(k); return !!d && w !== d[1]; }
  return w !== (m[3] || m[1]);
}

// Members can't change household items: a yes counts at once on every phone (lendPlan.js), an owner's phone then writes it.
export const FASK_RE = new RegExp(`^hask/${ID}/${ID}$`);
export const FANS_RE = new RegExp(`^hask/${ID}/${ID}/a/${ID}$`);
export const faskKey = { ask: (w, id) => `hask/${w}/${id}`, ans: (w, id, aid) => `hask/${w}/${id}/a/${aid}` };
export const FASK_HOW = ['one', 'while', 'all'];
export function normFask(v) {
  if (!isObj(v) || typeof v.item !== 'string' || !SRC_RE.test(v.item) || !ID_RE.test(v.to) || !FASK_HOW.includes(v.how)) return null;
  if (!DATE_RE.test(v.start) || !DATE_RE.test(v.exp) || !okAt(v.at) || v.exp < v.start || diffDays(v.start, v.exp) >= COVER_MAX_DAYS) return null;
  const end = v.how === 'while' ? (DATE_RE.test(v.end) && v.end >= v.start && diffDays(v.start, v.end) < COVER_MAX_DAYS ? v.end : null) : null;
  if (v.how === 'while' && !end) return null;
  return { item: v.item, to: v.to, how: v.how, start: v.start, ...(end ? { end } : {}), exp: v.exp, at: Math.round(v.at), title: typeof v.title === 'string' ? v.title.slice(0, 160) : '' };
}
// `off`: the yes passed nothing on.
export function normFans(v) {
  if (!isObj(v) || !['accept', 'approve', 'decline', 'cancel'].includes(v.a) || !okAt(v.at) || !okAt(v.h)) return null;
  return { a: v.a, at: Math.round(v.at), h: v.h, ...(v.a === 'approve' && ID_RE.test(v.to) ? { to: v.to } : {}), ...(v.a === 'approve' && v.off === true ? { off: true } : {}) };
}
export const faskAllowed = (head, author, members, owners) => members.has(author) && !owners.has(author) && members.has(head.to) && head.to !== author;
const fansAllowed = (head, aid, a, owners) => (a === 'cancel' ? aid === head.author : a === 'accept' ? aid === head.to : owners.has(aid) || (a === 'decline' && aid === head.to));
export function buildFasks(rows, members, owners, today = todayKey(), now = Date.now()) {
  const heads = new Map(), answers = new Map(), out = new Map(), orphans = [];
  for (const { k, v, t, author } of rows) {
    if (v === null || v === undefined) continue;
    let m;
    if ((m = FASK_RE.exec(k))) { if (author === m[1]) heads.set(`${m[1]}/${m[2]}`, { ...v, id: m[2], author, t: Number(t) || 0 }); }
    else if ((m = FANS_RE.exec(k))) { if (author === m[3]) { const hk = `${m[1]}/${m[2]}`; (answers.get(hk) || answers.set(hk, []).get(hk)).push({ ...v, aid: m[3], t: Number(t) || 0 }); } }
  }
  for (const [hk, head] of heads) {
    if (!faskAllowed(head, head.author, members, owners)) continue;
    const all = (answers.get(hk) || []).filter((x) => x.h === head.t && fansAllowed(head, x.aid, x.a, owners) && (!x.to || (members.has(x.to) && x.to !== head.author))).sort(byTime);
    const inTime = (x, last) => owners.has(x.aid) || dayOf(x.at) <= last;
    const no = all.find((x) => x.a === 'decline' && !owners.has(x.aid) && inTime(x, head.exp));
    const until = no ? ownersUntil({ exp: head.exp, end: head.end || (head.how === 'one' ? head.start : null) }, { day: dayOf(no.at) }) : head.exp;
    const ok = all.filter((x) => x !== no && (owners.has(x.aid) || x.a !== 'decline') && inTime(x, x.a === 'accept' ? head.exp : until));
    // An approve's change is made before it is written, so the first one wins over any other answer.
    const w = ok.find((x) => x.a === 'approve') || ok[0], yes = ok.find((x) => x.a === 'accept');
    const state = w ? { accept: 'accepted', approve: 'approved', decline: 'declined', cancel: 'cancelled' }[w.a] : today > until ? 'expired' : 'open';
    out.set(head.id, { ...head, asked: head.to, to: w?.to || head.to, state, by: w ? w.aid : null, okAt: w ? w.at : null, ...(yes && w && ['accept', 'approve'].includes(w.a) && !w.to ? { yesAt: yes.at } : {}), ...(no ? { no: { by: no.aid } } : {}), ...(w?.off ? { off: true } : {}), old: now - head.t > KEEP_MS });
  }
  for (const [hk, list] of answers) if (!heads.has(hk)) for (const x of list) orphans.push({ hk, aid: x.aid, t: x.t });
  return { fasks: out, orphans };
}

export function buildAsks(rows, members, owners, today = todayKey(), now = Date.now()) {
  const heads = new Map(), answers = new Map(), made = new Map(), seen = new Map();
  const ago14 = addDays(today, -14);
  for (const { k, v, t, author } of rows) {
    if (v === null) continue;
    let m;
    if ((m = ASK_RE.exec(k))) {
      if (author !== m[1]) continue;
      seen.set(m[2], (seen.get(m[2]) || 0) + 1);
      heads.set(`${m[1]}/${m[2]}`, { ...v, id: m[2], author, t: Number(t) || 0 });
    } else if ((m = ANS_RE.exec(k))) {
      if (author !== m[3]) continue;
      const hk = `${m[1]}/${m[2]}`;
      (answers.get(hk) || answers.set(hk, []).get(hk)).push({ ...v, aid: m[3], author, t: Number(t) || 0 });
    } else if ((m = MADE_RE.exec(k))) {
      if (author !== m[3]) continue;
      const hk = `${m[1]}/${m[2]}`;
      (made.get(hk) || made.set(hk, []).get(hk)).push({ aid: m[3], t: Number(t) || 0 });
    }
  }
  const out = new Map();
  for (const [hk, head] of heads) {
    // Two requests with one id can only be planted: neither is followed (the id is the receiver's task id).
    if (seen.get(head.id) > 1 || !headAllowed(head, head.author, members, owners)) continue;
    const ans = (answers.get(hk) || []).filter((x) => x.h === head.t && answerAllowed(head, x.author, x.aid, x.a, owners) && (x.a !== 'assign' || (members.has(x.to) && x.to !== head.from)));
    const res = resolve(head, ans, owners, today);
    const to = head.grab ? (res.state === 'accepted' ? res.by : null) : res.to || head.to;
    const madeBy = (made.get(hk) || []).map((x) => x.aid);
    out.set(head.id, { ...head, answers: ans, ...res, to, asked: head.to, start: startOf(head, res), askedFrom: head.start, madeBy, made: !!to && madeBy.includes(to), gave: madeBy.includes(head.from), old: now - head.t > KEEP_MS && !(head.end && head.end >= ago14) });
  }
  const orphans = [];
  for (const [hk, list] of answers) if (!heads.has(hk)) for (const x of list) orphans.push({ hk, aid: x.aid, t: x.t });
  for (const [hk, list] of made) if (!heads.has(hk)) for (const x of list) orphans.push({ hk, aid: x.aid, t: x.t, made: true });
  return { asks: out, orphans };
}

// Who made a hand-off, kept after its request is gone (docs/sync/households-asks.md).
export const HOFF_RE = new RegExp(`^hoff/${ID}/([A-Za-z0-9_-]{1,40})/${ID}$`);
export const hoffKey = (w, item, id) => `hoff/${w}/${item}/${id}`;
export const HOFF_KEEP_MS = 400 * 86400000;
export function normHoff(v) {
  if (!isObj(v) || !ID_RE.test(v.from) || !ID_RE.test(v.to) || v.from === v.to || !DATE_RE.test(v.start) || !okAt(v.at)) return null;
  const end = DATE_RE.test(v.end) && v.end >= v.start ? v.end : null;
  const ask = isObj(v.ask) && ID_RE.test(v.ask.by) && okAt(v.ask.at) ? { by: v.ask.by, at: Math.round(v.ask.at) } : null;
  return { from: v.from, to: v.to, start: v.start, ...(end ? { end } : {}), at: Math.round(v.at), ...(ask ? { ask } : {}), ...Object.fromEntries(['turn', 'took', 'grab'].filter((f) => v[f] === true).map((f) => [f, true])) };
}
/** Item id → its hand-offs, oldest first. */
export function buildHoffs(rows, asks, fasks, members, owners, now = Date.now()) {
  const byId = new Map(), stale = [];
  for (const { k, v, author } of rows) {
    const m = v && HOFF_RE.exec(k);
    if (!m || author !== m[1] || !members.has(author) || !(owners.has(author) || (v.took && v.to === author))) continue;
    if (now - v.at > HOFF_KEEP_MS) { stale.push({ k, aid: author }); continue; }
    const had = byId.get(m[3]);
    if (!asks.has(m[3]) && (!had || v.at < had.at)) byId.set(m[3], { ...v, item: m[2], by: author }); // a request still here speaks for itself
  }
  for (const x of asks.values()) {
    if (!x.src || !x.to || !isYes(x.state)) continue;
    const direct = x.by === x.author && !x.grab, a = x.answers.find((y) => y.aid === x.by);
    byId.set(x.id, { item: x.id, from: x.from, to: x.to, start: x.start, ...(x.end ? { end: x.end } : {}), by: x.by, at: direct || !a ? x.at : a.at, ...(direct ? {} : { ask: { by: x.author, at: x.at } }), ...(x.state === 'accepted' ? { took: true } : {}), ...(x.grab ? { grab: true } : {}) });
  }
  for (const x of fasks.values()) {
    if (byId.has(x.id) || x.state !== 'approved' || x.off) continue;
    byId.set(x.id, { item: x.item, from: x.author, to: x.to, start: x.start, ...(x.how === 'all' ? {} : { end: x.end || x.start, turn: true }), ...(x.yesAt ? { by: x.to, at: x.yesAt, took: true } : { by: x.by, at: x.okAt }), ask: { by: x.author, at: x.at } });
  }
  const out = new Map();
  for (const x of [...byId.values()].sort((a, b) => a.at - b.at)) (out.get(x.item) || out.set(x.item, []).get(x.item)).push(x);
  return { hoffs: out, stale };
}
/** The latest per person who has the task on `day`. turn: whose turn it is; cover: whose turn was given away. */
export function shownHoffs(list, { day, who, recurring, done = false, turn = null, cover = null }) {
  const out = new Map();
  for (const x of list || []) {
    if (turn && turn !== x.to) continue;
    if (x.turn ? !cover || day < x.start || day > (x.end || x.start) : !who.includes(x.to) || (recurring && ((day < x.start && done) || (x.end && day > x.end)))) continue;
    out.set(x.to, x);
  }
  return [...out.values()];
}

// wk/<writer>/<id>: the giver's own days in the weeks of a hand-off (`id`: the request or household copy).
// The giver's phone writes it, or an owner for them.
export const WK_RE = new RegExp(`^wk/${ID}/${ID}$`);
export const wkKey = (w, id) => `wk/${w}/${id}`;
export const WK_KEEP_MS = 200 * 86400000;
export function normWk(v) {
  if (!isObj(v) || !Array.isArray(v.days) || !okAt(v.at)) return null;
  return { days: [...new Set(v.days.filter((d) => typeof d === 'string' && DATE_RE.test(d)))].sort().slice(-120), at: Math.round(v.at) };
}
/** id → its rows, latest first; `old`: this writer's to delete. */
export function buildWk(rows, members, now = Date.now()) {
  const wk = new Map(), old = [];
  for (const { k, v, author } of rows) {
    const m = v && WK_RE.exec(k);
    if (!m || author !== m[1] || !members.has(author)) continue;
    if (now - v.at > WK_KEEP_MS) old.push({ k, aid: author });
    else (wk.get(m[2]) || wk.set(m[2], []).get(m[2])).push({ w: author, ...v });
  }
  for (const list of wk.values()) list.sort((a, b) => b.at - a.at || (a.w < b.w ? -1 : 1));
  return { wk, old };
}
