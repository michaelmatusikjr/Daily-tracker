// Thank you (#171 item 10; SYNC.md › 2.0 rotation, thanks, push kind, follow #6; server route POST /api/household/thanks).
//  - "<doer> did <task> for you": when someone checks off a household task that was assigned to other people (Only: that person; Take turns:
//    the turn person; Anyone: the other assigned people; an owner's tick of an Everyone item: that person), the doer's device tells them.
//  - The Thank-you card: for completions of items this person follows and of their own assigned tasks done by someone else, newest
//    first, from the last 7 days. It shows on the next app open and when a household notification is tapped. Quick replies or your own
//    words; Skip. One thanks per completion (answered and skipped ones are the account-private record `acct/hh/thanked`); several
//    pending completions show as ONE stacked card.
//  - The thanks arrives as a push; tapping it opens Notification history at that entry (`#open/notifs/<tag>`); sent thanks are also
//    logged in the sender's own history. All text goes in as text nodes.
import { h, openSheet, toast } from './ui.js';
import { icon } from './icons.js';
import * as F from './family.js';
import * as HH from './household.js';
import * as S from './sync.js';
import * as W from './watch.js';
import { recordNotification } from './notifyLog.js';
import { todayKey } from './dates.js';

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
  if (entry.mode === 'anyone') return entry.who.includes(m.me);
  return false; // Everyone: each person's own check; an owner's tick for me is the `dofor` notice
}
/**
 * The completions this person could thank, newest first: [{ key, id, k, aid (who did it), name, title, at, forYou }].
 * Done by someone else, in the last 7 days, of an item this person follows or that was assigned to them, not answered or skipped yet.
 */
export function pending(now = Date.now()) {
  const m = F.model();
  const hist = F.history();
  if (!m || !hist) return [];
  const done = new Set((HH.tabPrefs().thanked || []).map((x) => x.k));
  const out = [];
  for (const row of hist) {
    const doer = row.by || row.aid;
    if (row.deleted || !doer || doer === m.me || !row.at || row.at < now - KEEP_MS) continue;
    const key = keyOf(row.id, row.k, doer);
    if (done.has(key)) continue;
    const entry = F.itemById(row.id);
    if (!entry) continue;
    const forYou = forMe(m, entry, row);
    if (!forYou && !F.following(entry, m)) continue;
    out.push({ key, id: row.id, k: row.k, aid: doer, name: F.personOf(doer)?.name || row.name || 'Someone', title: row.title || 'a task', at: row.at, forYou });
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
  const list = pending();
  if (!list.length) return null;
  if (auto && (document.body.classList.contains('sheet-open') || list.every((p) => shown.has(p.key)))) return null;
  const card = list.slice(0, MAX_CARD);
  card.forEach((p) => shown.add(p.key));
  cardOpen = true;
  let custom = '';
  const lines = card.map((p) => h('li.thanks-line', { dataset: { aid: p.aid, id: p.id } }, h('span.thanks-text', p.forYou ? `${p.name} did “${p.title}” for you` : `${p.name} did “${p.title}”`)));
  const input = h('input.input.thanks-input', { type: 'text', maxlength: 140, placeholder: 'Or write your own…', 'aria-label': 'Your own message', oninput: (e) => { custom = e.target.value; send.disabled = !custom.trim(); } });
  const done = async (msg) => {
    sheet.close();
    const r = await sendThanks(card, msg);
    toast(r.failed && !r.sent ? 'Couldn’t send your thanks. Try again later.' : r.failed ? `Thanks sent (${r.failed} didn’t go through).` : 'Thanks sent.', { force: true });
  };
  const send = h('button.btn.primary.thanks-send', { type: 'button', disabled: true, onclick: () => done(custom) }, 'Send');
  const chips = h('div.chips.thanks-chips', { role: 'group', 'aria-label': 'Quick replies' }, REPLIES.map((r) => h('button.chip.thanks-chip', { type: 'button', onclick: () => done(r) }, r)));
  const sheet = openSheet({
    title: list.length > 1 ? 'Say thanks' : `Thank ${card[0].name}`,
    content: h('div.thanks-card', h('p.muted.small', list.length > 1 ? 'They did these. One note goes to each.' : 'They did this.'), h('ul.thanks-list', lines), chips, h('div.thanks-custom', input, send)),
    footer: h('div.sheet-actions', h('button.btn.secondary.thanks-skip', { type: 'button', onclick: () => { sheet.close(); markDone(card.map((p) => p.key)); } }, 'Skip')),
    onClose: () => { cardOpen = false; },
  });
  return sheet;
}

// ---------- "<doer> did <task> for you" ----------
/** The accounts to tell when `e` was checked off by this person (never the doer). `forAid`: ticked on someone's behalf. */
export function recipientsOf(m, e, forAid = null) {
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
async function didForYou(e, forAid) {
  const m = F.model();
  if (!m || !W.available() || !(await S.hhInternals.householdThanksApi())) return;
  const title = (e.kind === 'task' ? e.item.title : e.item.name) || 'a task';
  for (const aid of recipientsOf(m, e, forAid)) {
    if (!firstDofor(`${e.id}|${e.date}|${aid}`)) continue;
    // The receiver titles it "<sender> did <task> for you" with the sender the server vouches for (`hh.from`).
    try { await W.sendNotice(aid, F.personOf(aid)?.name || '', 'dofor', { title: title.slice(0, 160), body: 'Tap to say thanks', url: W.familyItemLink(e.id, todayKey()) }); } catch { /* a notice is best effort */ }
  }
}
F.onFamilyDone((e, forAid) => { didForYou(e, forAid).catch(() => {}); });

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
export const _test = { pending, keyOf, forMe };
