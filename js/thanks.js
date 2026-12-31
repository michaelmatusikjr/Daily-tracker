// "Did it for you" notices and the thank-you card (docs/sync/households-2x.md › 2.0).
import { h, openSheet, toast } from './ui.js';
import { icon } from './icons.js';
import * as F from './family.js';
import * as HH from './household.js';
import * as S from './sync.js';
import * as W from './watch.js';
import { openNotifications, recordNotification } from './notifyLog.js';
import { todayKey, toKey, addDays, fmtTime, fmtDateShort, pad } from './dates.js';
import { getState } from './store.js';
import { personAvatar } from './assignUi.js';
import { REPLY_ART } from './thanksArt.js';

export const REPLIES = ['Thank you!', 'You’re the best', 'Lifesaver!'];
const KEEP_MS = 7 * 86400000;
const ANSWERED_MS = 14 * 86400000;
const MAX_CARD = 8;
const keyOf = (id, k, aid) => `${id}|${k}|${aid}`;
const uc = encodeURIComponent;

export const notifLink = (tag) => `#open/notifs/${uc(tag)}`;

// Whose job it really was; nobody's when several people could do it (Mick, 2026-12-22).
const ownerOfIt = (e, turn) => (e.mode === 'rotate' ? turn || null : e.mode !== 'everyone' && e.who.length === 1 ? e.who[0] : null);
function forMe(m, entry, row) {
  if (!entry) return false;
  if (entry.mode === 'everyone') return row.aid === m.me;
  return ownerOfIt(entry, row.turn || F.turnOf(m, m.items.get(entry.id), row.k)) === m.me;
}
export function pending(now = Date.now(), { prompted = true } = {}) {
  const m = F.model();
  const hist = F.history();
  if (!m || !hist) return [];
  const done = new Set((HH.tabPrefs().thanked || []).filter((x) => !x.p || !prompted).map((x) => x.k));
  const out = [];
  for (const row of hist) {
    const doer = row.by || row.aid;
    if (row.deleted || !doer || doer === m.me || !row.at || row.at < now - KEEP_MS) continue;
    const key = keyOf(row.id, row.k, doer);
    if (done.has(key)) continue;
    const entry = F.itemById(row.id);
    if (!entry) continue;
    if (!forMe(m, entry, row)) continue;
    out.push({ key, id: row.id, k: row.k, aid: doer, name: F.personOf(doer)?.name || row.name || 'Someone', title: row.title || 'a task', at: row.at, forYou: true });
  }
  // Their own task that they asked someone else to do.
  for (const x of m.did || []) {
    const key = keyOf(x.task, x.day, x.by);
    if (x.for !== m.me || x.by === m.me || !m.people.has(x.by) || !(x.at >= now - KEEP_MS) || done.has(key)) continue;
    out.push({ key, id: x.task, k: x.day, aid: x.by, name: F.personOf(x.by)?.name || 'Someone', title: x.title || 'a task', at: x.at, forYou: true, asked: true });
  }
  return out.sort((a, b) => b.at - a.at);
}
export const askedLink = (task, day, by) => notifLink(`did:${keyOf(task, day, by)}`);
/** A tapped "did it for you" about a task they asked for. review: the Guide's cards; here: still on the page the tap opened. */
export async function openAsked(key, { review = null, here = () => !document.body.classList.contains('sheet-open') } = {}) {
  const find = () => pending().find((p) => p.key === key), answered = () => (HH.tabPrefs().thanked || []).some((x) => x.k === key && !x.p);
  if (!find() && !answered()) {
    // The notice can arrive before the check-off, or before the household is loaded.
    const end = Date.now() + 6000;
    let synced = false;
    S.syncNow().catch(() => false).then(() => { synced = true; });
    while (!find() && !cardOpen && !answered() && Date.now() < end && !(synced && F.model())) await new Promise((r) => setTimeout(r, 200));
    if (answered() && !review) return; // they answered on the card that opened by itself
  }
  if (!here() || cardOpen) return;
  const p = find();
  if (!p) { openNotifications(); return; }
  if (review) { review(`thx:${key}`); return; }
  shown.add(key);
  markPrompted([key]);
  openCard([p], 1);
}
export function dismissThanks(keys) {
  if (!keys.length) return;
  const now = Date.now();
  const cur = (HH.tabPrefs().thanked || []).filter((x) => x.at > now - ANSWERED_MS && !keys.includes(x.k));
  HH.setTabPref('thanked', [...cur, ...keys.map((k) => ({ k, at: now }))].slice(-200));
}

/** Mark as shown: the automatic card never asks about them again. */
function markPrompted(keys) {
  const cur = HH.tabPrefs().thanked || [];
  const have = new Set(cur.map((x) => x.k));
  const add = keys.filter((k) => !have.has(k));
  if (!add.length) return;
  const now = Date.now();
  HH.setTabPref('thanked', [...cur.filter((x) => x.at > now - ANSWERED_MS), ...add.map((k) => ({ k, at: now, p: 1 }))].slice(-200));
}
export async function sendThanks(list, message) {
  const m = F.model();
  const msg = String(message || '').trim().slice(0, 140) || REPLIES[0];
  let sent = 0, failed = 0;
  const marked = [];
  for (const p of list) {
    try {
      const r = await W.sendNotice(p.aid, p.name, 'thanks', (id) => ({ title: msg, body: `Thanks for ${p.title}`.slice(0, 240), url: p.asked ? notifLink(`thanks:${id}`) : W.familyItemLink(p.id, p.k) }));
      sent++; marked.push(p.key);
      recordNotification({ title: `You thanked ${p.name}`.slice(0, 160), body: `${msg} · ${p.title}`.slice(0, 240), url: p.asked ? '' : W.familyItemLink(p.id, p.k), tag: `thanks-sent:${r.id}` }).catch(() => {});
    } catch (e) {
      failed++;
      if (e?.code === 'NOT_IN_HOUSEHOLD' || e?.code === 'FAILED') marked.push(p.key);
    }
  }
  dismissThanks(marked);
  return { sent, failed };
}

let cardOpen = false;
const shown = new Set();
export function showPending({ auto = false } = {}) {
  if (cardOpen || (auto && document.body.classList.contains('guide-on'))) return null; // the Guide has a card for each
  const list = pending(Date.now(), { prompted: false });
  if (!list.length) return null;
  if (auto && (document.body.classList.contains('sheet-open') || list.every((p) => shown.has(p.key)))) return null;
  const card = list.slice(0, MAX_CARD);
  card.forEach((p) => shown.add(p.key));
  markPrompted(card.map((p) => p.key)); // asked once: closing it without answering doesn't bring it back
  return openCard(card, list.length, true);
}
/** The card with the message field open. `then` runs once it was sent. */
export const writeThanks = (p, then) => { if (!cardOpen) openCard([p], 1, false, then); };
function openCard(card, total = card.length, skip = true, then = null) {
  cardOpen = true;
  let custom = '';
  const one = card.length === 1 && total <= 1;
  const p0 = card[0];
  const person = F.personOf(p0.aid) || { name: p0.name };
  const head = one
    ? h('div.thanks-head', personAvatar(person, 40), h('div.thanks-what', h('span.thanks-task', `“${p0.title}”`), h('span.thanks-when', whenText(p0.at))))
    : h('ul.thanks-list', card.map((p) => h('li.thanks-line', { dataset: { aid: p.aid, id: p.id } },
      personAvatar(F.personOf(p.aid) || { name: p.name }, 28),
      h('div.thanks-what', h('span.thanks-task', `${p.name} · “${p.title}”`), h('span.thanks-when', `${p.forYou ? 'For you · ' : ''}${whenText(p.at)}`)))));
  const input = h('input.input.thanks-input', { type: 'text', maxlength: 140, placeholder: 'Write a message…', 'aria-label': 'Your own message', oninput: (e) => { custom = e.target.value; send.disabled = !custom.trim(); } });
  const done = async (msg) => {
    sheet.close();
    const r = await sendThanks(card, msg);
    toast(r.failed && !r.sent ? 'Couldn’t send your thanks. Try again later.' : r.failed ? `Thanks sent (${r.failed} didn’t go through).` : one ? `Thanks sent to ${p0.name}.` : 'Thanks sent.', { force: true });
    then?.();
  };
  const send = h('button.btn.primary.thanks-send', { type: 'button', disabled: true, onclick: () => done(custom) }, 'Send');
  const custRow = h('div.thanks-custom', { hidden: true }, input, send);
  const addMsg = h('button.btn.secondary.block.thanks-add', { type: 'button', 'aria-expanded': 'false', onclick: () => {
    custRow.hidden = false; addMsg.hidden = true; addMsg.setAttribute('aria-expanded', 'true'); input.focus();
  } }, icon('edit', { size: 16 }), 'Add a message');
  const tiles = h('div.thanks-tiles', { role: 'group', 'aria-label': 'Quick replies: one tap sends it' },
    REPLIES.map((r, i) => h('button.thanks-chip.thanks-tile', { type: 'button', onclick: () => done(r) }, REPLY_ART[i](), h('span.thanks-tile-label', r))));
  const title = one ? (p0.forYou ? `${p0.name} covered for you` : `Thank ${p0.name}`) : 'Say thanks';
  const sheet = openSheet({
    title,
    cls: 'thanks-sheet',
    content: h('div.thanks-card', head, one ? null : h('p.muted.small.thanks-each', 'Each of them gets your thanks.'), tiles, addMsg, custRow),
    footer: h('div.sheet-actions', h('button.btn.ghost.thanks-skip', { type: 'button', onclick: () => { sheet.close(); if (skip) dismissThanks(card.map((p) => p.key)); } }, 'Not now')),
    onClose: () => { cardOpen = false; },
  });
  if (then) { tiles.hidden = true; addMsg.click(); }
  return sheet;
}
export function whenText(at) {
  if (!Number.isFinite(at) || at <= 0) return '';
  const d = new Date(at);
  const k = toKey(d), today = todayKey();
  const t = fmtTime(`${pad(d.getHours())}:${pad(d.getMinutes())}`, getState().settings.timeFormat);
  return `${k === today ? 'today' : k === addDays(today, -1) ? 'yesterday' : fmtDateShort(k)}, ${t}`;
}
export function thanksFor(e) {
  const m = F.model();
  // Everyone: each finished share counts; the others: once done.
  if (!m || !e || (e.mode !== 'everyone' && !e.done) || !Array.isArray(e.doneBy)) return [];
  const title = (e.kind === 'task' ? e.item?.title : e.item?.name) || 'a task';
  const k = e.date || todayKey();
  const entry = F.itemById(e.id);
  const seen = new Set();
  return F.doersOf({ ...e, date: k }).filter(({ by }) => by && by !== m.me && m.people.has(by) && !seen.has(by) && seen.add(by))
    .map(({ aid, by, at }) => ({ key: keyOf(e.id, k, by), id: e.id, k, aid: by, name: F.personOf(by)?.name || 'Someone', title, at, forYou: forMe(m, entry, { aid, k, turn: e.turn || null }) }));
}
export function thankMenuItem(e) {
  if (!W.available() || !thanksFor(e).length) return null;
  return { label: 'Send a thank you', icon: 'sparkles', run: () => { const list = thanksFor(e); if (list.length && !cardOpen) openCard(list, list.length, false); } };
}

// ---------- did it for you ----------
export function recipientsOf(m, e, forAid = null, { asThem = false } = {}) {
  // Checked off from that person's own Today: as if they did it.
  if (asThem && forAid) return recipientsOf({ ...m, me: forAid }, e).filter((a) => a !== m.me);
  if (forAid && forAid !== m.me) return [forAid]; // their share of an Everyone item
  const a = ownerOfIt(e, e.turn);
  return a && a !== m.me ? [a] : [];
}
const DOFOR_KEY = 'dailyTracker:dofor';
/** Once per (item, date, recipient) on this device: re-checking doesn't notify again. */
function firstDofor(key) {
  try {
    const now = Date.now();
    const cur = JSON.parse(localStorage.getItem(DOFOR_KEY) || '{}');
    const kept = Object.fromEntries(Object.entries(cur).filter(([, at]) => now - at < 3 * 86400000));
    if (kept[key]) return false;
    kept[key] = now;
    localStorage.setItem(DOFOR_KEY, JSON.stringify(kept));
    return true;
  } catch { return true; }
}
async function didForYou(e, forAid, opts = {}) {
  const m = F.model();
  if (!m || !W.available() || !(await S.hhInternals.householdThanksApi())) return;
  const title = (e.kind === 'task' ? e.item.title : e.item.name) || 'a task';
  const by = opts.asThem && forAid && forAid !== m.me ? forAid : undefined; // an owner said who did it
  for (const aid of recipientsOf(m, e, forAid, opts)) {
    if (!firstDofor(`${e.id}|${e.date}|${aid}`)) continue;
    // The receiver shows the name the server vouches for (`hh.from`).
    try { await W.sendNotice(aid, F.personOf(aid)?.name || '', 'dofor', { title: title.slice(0, 160), body: 'Tap to say thanks', url: W.familyItemLink(e.id, e.date) }, by); } catch { /* a notice is best effort */ }
  }
}
F.onFamilyDone((e, forAid, opts) => { didForYou(e, forAid, opts).catch(() => {}); });

let started = false, armed = true;
// On app open, once no other sheet is open; completions learned later wait for the next open.
export function initThanks() {
  if (started) return;
  started = true;
  const idle = () => !document.body.classList.contains('sheet-open');
  let tries = 0;
  const attempt = () => {
    if (!armed || !idle()) return;
    if (!F.model() || !F.history()) { if (++tries < 8) setTimeout(attempt, 500); else armed = false; return; } // not ready within ~4 s: the next open
    armed = false;
    setTimeout(() => { try { showPending({ auto: true }); } catch { /* never blocks the app */ } }, 400);
  };
  new MutationObserver(attempt).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  setTimeout(attempt, 800);
}
export const _test = { pending, keyOf, forMe, thanksFor };
