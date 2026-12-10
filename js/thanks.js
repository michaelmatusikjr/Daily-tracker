// Thank you (#171 item 10; SYNC.md › 2.0 rotation, thanks, push kind, follow #6; server route POST /api/household/thanks).
//  - "<doer> did <task> for you": when someone checks off a household task that was assigned to other people (Only: that person; Take turns:
//    the turn person; Anyone: the other assigned people; an owner's tick of an Everyone item: that person), the doer's device tells them.
//  - The Thank-you card: only for this person's own assigned tasks done by someone else (Only: the one person; Take turns: the person
//    whose turn it was; Anyone: the assigned people, never the helpers "Let others check it off"; Everyone: that person's own check, when
//    someone else wrote it), newest first, from the last 7 days. Following an item never prompts a thanks (2.2). It shows on the next app open and when a household notification is tapped.
//    Each completion is put on the card automatically only ONCE (2.2.0): once shown it is marked prompted (`p: 1` in
//    `acct/hh/thanked`, so other devices don't ask again); closed or not answered, it never comes back by itself (2.4.1: a notification
//    tap doesn't bring it back either); the long-press "Send a thank you" is always there. Quick replies or your own words; Skip. One thanks per completion (answered and skipped ones are the account-private record `acct/hh/thanked`); several
//    pending completions show as ONE stacked card.
//  - The thanks arrives as a push; tapping it opens Notification history at that entry (`#open/notifs/<tag>`); sent thanks are also
//    logged in the sender's own history. All text goes in as text nodes.
//  - "Send a thank you" (long-press menu of any household item done by someone else, `thankMenuItem`): the same card for that item.
import { h, openSheet, toast } from './ui.js';
import { icon } from './icons.js';
import * as F from './family.js';
import * as HH from './household.js';
import * as S from './sync.js';
import * as W from './watch.js';
import { recordNotification } from './notifyLog.js';
import { todayKey, toKey, addDays, fmtTime, fmtDateShort, pad } from './dates.js';
import { getState } from './store.js';
import { personAvatar } from './assignUi.js';
import { REPLY_ART } from './thanksArt.js';

export const REPLIES = ['Thank you!', 'You’re the best', 'Lifesaver!'];
const KEEP_MS = 7 * 86400000;     // pending thanks older than this are dropped (as the notification history)
const ANSWERED_MS = 14 * 86400000; // answered / skipped marks are kept this long
const MAX_CARD = 8;               // completions on one stacked card
const keyOf = (id, k, aid) => `${id}|${k}|${aid}`;
const uc = encodeURIComponent;

/** The tap target of a thanks push: Notification history at the entry with this notification tag. */
export const notifLink = (tag) => `#open/notifs/${uc(tag)}`;

/** Does this completion count as "for me" (a task assigned to me that someone else did)? */
function forMe(m, entry, row) {
  if (!entry) return false;
  if (entry.mode === 'only') return entry.who[0] === m.me;
  if (entry.mode === 'rotate') return (row.turn || F.turnOf(m, m.items.get(entry.id), row.k)) === m.me;
  if (entry.mode === 'anyone') return entry.who.includes(m.me); // the assigned people; helpers (`also`) aren't in `who`
  if (entry.mode === 'everyone') return row.aid === m.me; // my own check, written by someone else (`by`)
  return false;
}
/**
 * The completions this person is prompted to thank, newest first: [{ key, id, k, aid (who did it), name, title, at, forYou }].
 * Done by someone else, in the last 7 days, of a task assigned to this person (`forMe`), not answered or skipped yet.
 */
export function pending(now = Date.now(), { prompted = true } = {}) {
  const m = F.model();
  const hist = F.history();
  if (!m || !hist) return [];
  // Answered / skipped entries always hide a completion; prompted-only ones (`p`) hide it from the automatic card (`prompted: false`).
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
  return out;
}
/** Remember these completions as answered / skipped (kept 14 days, at most 200). */
function markDone(keys) {
  if (!keys.length) return;
  const now = Date.now();
  const cur = (HH.tabPrefs().thanked || []).filter((x) => x.at > now - ANSWERED_MS && !keys.includes(x.k));
  HH.setTabPref('thanked', [...cur, ...keys.map((k) => ({ k, at: now }))].slice(-200));
}

/** Remember these completions as shown on the card (`p: 1`): the automatic card never asks about them again (2.2.0). */
function markPrompted(keys) {
  const cur = HH.tabPrefs().thanked || [];
  const have = new Set(cur.map((x) => x.k));
  const add = keys.filter((k) => !have.has(k));
  if (!add.length) return;
  const now = Date.now();
  HH.setTabPref('thanked', [...cur.filter((x) => x.at > now - ANSWERED_MS), ...add.map((k) => ({ k, at: now, p: 1 }))].slice(-200));
}
/** Send `message` to each person of `list` (one thanks per completion) and log it. → { sent, failed }. */
export async function sendThanks(list, message) {
  const m = F.model();
  const msg = String(message || '').trim().slice(0, 140) || REPLIES[0];
  let sent = 0, failed = 0;
  const marked = [];
  for (const p of list) {
    try {
      const r = await W.sendNotice(p.aid, p.name, 'thanks', (id) => ({ title: msg, body: `Thanks for ${p.title}`.slice(0, 240), url: W.familyItemLink(p.id, p.k) })); // #172 item 18: a tap opens the task; the sender's name is added by the receiver from the server's `hh.from`
      sent++; marked.push(p.key);
      recordNotification({ title: `You thanked ${p.name}`.slice(0, 160), body: `${msg} · ${p.title}`.slice(0, 240), url: W.familyItemLink(p.id, p.k), tag: `thanks-sent:${r.id}` }).catch(() => {});
    } catch (e) {
      failed++;
      if (e?.code === 'NOT_IN_HOUSEHOLD' || e?.code === 'FAILED') marked.push(p.key); // they left: no point asking again
    }
  }
  markDone(marked);
  return { sent, failed };
}

let cardOpen = false;
const shown = new Set(); // completions already put on a card in this launch (closing a card without answering leaves them pending for the next open)
/**
 * Show the stacked Thank-you card for whatever is pending (nothing pending: nothing). `auto`: skip when another sheet is open or the
 * same completions were already shown in this launch. → the sheet or null.
 */
export function showPending({ auto = false } = {}) {
  if (cardOpen) return null;
  const list = pending(Date.now(), { prompted: false }); // only completions never put on a card before (2.4.1: a notification tap too)
  if (!list.length) return null;
  if (auto && (document.body.classList.contains('sheet-open') || list.every((p) => shown.has(p.key)))) return null;
  const card = list.slice(0, MAX_CARD);
  card.forEach((p) => shown.add(p.key));
  markPrompted(card.map((p) => p.key)); // asked once: closing it without answering doesn't bring it back on the next open
  return openCard(card, list.length, true);
}
/** The Thank-you sheet for `card` (`total`: how many are pending; `skip`: Skip marks them answered, else it only closes). */
function openCard(card, total = card.length, skip = true) {
  cardOpen = true;
  let custom = '';
  const one = card.length === 1 && total <= 1;
  const p0 = card[0];
  const person = F.personOf(p0.aid) || { name: p0.name };
  // 2.2.1 (user's pick B, mockups/thanks.html): who did which task, for you, and when; then one-tap replies with drawings.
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
    footer: h('div.sheet-actions', h('button.btn.ghost.thanks-skip', { type: 'button', onclick: () => { sheet.close(); if (skip) markDone(card.map((p) => p.key)); } }, 'Not now')),
    onClose: () => { cardOpen = false; },
  });
  return sheet;
}
/** "today, 6:12 AM" / "yesterday, 6:12 AM" / "Dec 8, 6:12 AM" (short month; the user's time format). '' when unknown. */
function whenText(at) {
  if (!Number.isFinite(at) || at <= 0) return '';
  const d = new Date(at);
  const k = toKey(d), today = todayKey();
  const t = fmtTime(`${pad(d.getHours())}:${pad(d.getMinutes())}`, getState().settings.timeFormat);
  return `${k === today ? 'today' : k === addDays(today, -1) ? 'yesterday' : fmtDateShort(k)}, ${t}`;
}
/**
 * The people who completed household entry `e` (a js/family.js day entry) other than this person, as card lines; [] when none.
 * Any household item counts here (not only ones assigned to this person): this is the "Send a thank you" menu choice.
 */
export function thanksFor(e) {
  const m = F.model();
  // Everyone: each finished share counts (the item isn't "done" until all are); the others: once it is done.
  if (!m || !e || (e.mode !== 'everyone' && !e.done) || !Array.isArray(e.doneBy)) return [];
  const title = (e.kind === 'task' ? e.item?.title : e.item?.name) || 'a task';
  const k = e.date || todayKey();
  const entry = F.itemById(e.id);
  const seen = new Set();
  return F.doersOf({ ...e, date: k }).filter(({ by }) => by && by !== m.me && m.people.has(by) && !seen.has(by) && seen.add(by))
    .map(({ aid, by, at }) => ({ key: keyOf(e.id, k, by), id: e.id, k, aid: by, name: F.personOf(by)?.name || 'Someone', title, at, forYou: forMe(m, entry, { aid, k, turn: e.turn || null }) }));
}
/** The long-press menu item "Send a thank you" for entry `e`, or null (not done by someone else, or no notices on this device). */
export function thankMenuItem(e) {
  if (!W.available() || !thanksFor(e).length) return null;
  return { label: 'Send a thank you', icon: 'sparkles', run: () => { const list = thanksFor(e); if (list.length && !cardOpen) openCard(list, list.length, false); } };
}

// ---------- "<doer> did <task> for you" ----------
/** The accounts to tell when `e` was checked off by this person (never the doer). `forAid`: ticked on someone's behalf. */
export function recipientsOf(m, e, forAid = null, { asThem = false } = {}) {
  // 2.4.1: checked off from that person's own Today: as if they did it (their assigned others are told; never the owner who tapped).
  if (asThem && forAid) return recipientsOf({ ...m, me: forAid }, e).filter((a) => a !== m.me);
  if (e.mode === 'everyone') return forAid && forAid !== m.me ? [forAid] : [];
  if (forAid && forAid !== m.me) return [forAid];
  if (e.mode === 'only') return e.who[0] && e.who[0] !== m.me ? [e.who[0]] : [];
  if (e.mode === 'rotate') return e.turn && e.turn !== m.me ? [e.turn] : [];
  return e.who.filter((a) => a !== m.me);
}
const DOFOR_KEY = 'dailyTracker:dofor';
/** Once per (item, date, recipient) on this device: un-checking and checking again doesn't notify again. */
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
  for (const aid of recipientsOf(m, e, forAid, opts)) {
    if (!firstDofor(`${e.id}|${e.date}|${aid}`)) continue;
    // The receiver titles it "<sender> did <task> for you" with the sender the server vouches for (`hh.from`).
    try { await W.sendNotice(aid, F.personOf(aid)?.name || '', 'dofor', { title: title.slice(0, 160), body: 'Tap to say thanks', url: W.familyItemLink(e.id, todayKey()) }); } catch { /* a notice is best effort */ }
  }
}
F.onFamilyDone((e, forAid, opts) => { didForYou(e, forAid, opts).catch(() => {}); });

let started = false, armed = true;
/**
 * On app open: the card for the completions already known on this device (the household model loaded from storage; no waiting for a
 * sync), as soon as no other sheet / menu is open (otherwise when it closes). Completions learned later through sync wait for the next
 * open: never mid-use. A tap on a done / did-it-for-you notification shows it right away (js/app.js).
 */
export function initThanks() {
  if (started) return;
  started = true;
  const idle = () => !document.body.classList.contains('sheet-open');
  let tries = 0;
  const attempt = () => {
    if (!armed || !idle()) return;
    if (!F.model() || !F.history()) { if (++tries < 8) setTimeout(attempt, 500); else armed = false; return; } // the model loads from storage in a moment; not ready within ~4 s: the next open
    armed = false;
    setTimeout(() => { try { showPending({ auto: true }); } catch { /* never blocks the app */ } }, 400);
  };
  new MutationObserver(attempt).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  setTimeout(attempt, 800);
}
export const _test = { pending, keyOf, forMe, thanksFor };
