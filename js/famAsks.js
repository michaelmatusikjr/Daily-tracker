// Members' household hand-off requests (docs/sync/households-asks.md): sending, an owner's answer, Requests card rows.
import { h, toast } from './ui.js';
import { getExternal } from './store.js';
import * as HH from './household.js';
import * as F from './family.js';
import * as S from './sync.js';
import { personAvatar } from './assignUi.js';
import { todayKey, addDays, fmtDateShort } from './dates.js';
import { faskKey, WAIT_DAYS, KEEP_MS } from './askRules.js';
import { notice } from './asks.js';
import { applyHandOff } from './famHandOff.js';

const SEEN_KEY = 'dailyTracker:faskSeen';
const SHOW_MS = 14 * 86400000;
const rnd22 = () => { const b = crypto.getRandomValues(new Uint8Array(16)); return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const nameOf = (aid) => F.personOf(aid)?.name || 'Someone';
const spanText = (a, b) => (a === b ? fmtDateShort(a) : `${fmtDateShort(a)} to ${fmtDateShort(b)}`);
const write = (recs) => HH.famWrite(Object.entries(recs).map(([k, v]) => ({ space: 'done', k, v })));
const whenOf = (x) => (x.how === 'all' ? 'From now on' : x.how === 'one' ? `Just ${fmtDateShort(x.start)}` : spanText(x.start, x.end));

/** A member asks the owners to hand their part of a household task to `to`. Every owner gets a notice. */
export async function sendFamAsk({ item, title, to, how, start, end = null }) {
  const m = F.model();
  if (!m) throw new Error('You’re not in a household.');
  const today = todayKey();
  const exp = how === 'all' ? addDays(today, WAIT_DAYS) : how === 'while' ? end : start;
  const x = { item, to, how, start, ...(end ? { end } : {}), exp, at: Date.now(), title };
  await write({ [faskKey.ask(m.me, rnd22())]: x });
  for (const o of m.owners) if (o !== m.me) notice(o, `asks to hand a task to ${nameOf(to)}`, `${title} · ${whenOf(x)}`);
}

/** a: approve | decline | cancel. Syncs first, so an answer from another owner that came in meanwhile wins. */
export async function answerFamAsk(id, a) {
  await S.syncNow().catch(() => false);
  const m = F.model();
  const x = m?.fasks?.get(id);
  if (!x || x.state !== 'open') { toast(x ? 'This request was already answered.' : 'This request is gone.', { force: true }); return false; }
  if (a === 'approve') {
    const full = F.itemById(x.item);
    if (!full) throw new Error('This task is gone.');
    if (x.how !== 'all' && full.mode !== 'rotate') throw new Error('This task no longer takes turns. Ask for it again.');
    const p = F.personOf(x.to);
    if (!p) throw new Error(`${nameOf(x.to)} isn’t in the household any more.`);
    const today = todayKey();
    const r = await applyHandOff(full, x.author, p, x.how, { first: x.start, from: x.start < today ? today : x.start, until: x.end || null });
    if (!r) return false;
  }
  await write({ [faskKey.ans(x.author, id, m.me)]: { a, at: Date.now(), h: x.t } });
  if (a === 'approve') {
    notice(x.author, `approved your hand-off to ${nameOf(x.to)}`, x.title);
    if (x.how === 'all') notice(x.to, `gave you ${nameOf(x.author)}’s task`, x.title); // a turn's notice went with the swap
    toast(`Approved. It goes to ${nameOf(x.to)}.`);
  } else if (a === 'decline') { notice(x.author, 'declined your hand-off', x.title); toast('Declined'); } else toast('Request canceled');
  return true;
}

function seen() { try { const o = JSON.parse(localStorage.getItem(SEEN_KEY) || '{}'); return o && typeof o === 'object' ? o : {}; } catch { return {}; } }
function dismiss(id, done) {
  const o = seen(); o[id] = Date.now();
  for (const [k, at] of Object.entries(o)) if (Date.now() - at > 2 * KEEP_MS) delete o[k];
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(o)); } catch { }
  done();
}
function outcome(x) {
  if (x.state === 'approved') return `${nameOf(x.by)} approved it for ${nameOf(x.to)}`;
  if (x.state === 'declined') return `${nameOf(x.by)} declined it`;
  return 'No owner answered in time';
}

/** Rows for the Requests card. button(label, cls, fn) is the card's own button maker. */
export function famAskRows(button, rerender) {
  const m = F.model();
  if (!m?.fasks || getExternal()) return [];
  const me = m.me, owner = m.role === 'owner', s = seen(), out = [];
  for (const x of [...m.fasks.values()].sort((a, b) => b.at - a.at)) {
    let line, btns, who;
    if (x.state === 'open' && x.author === me) { line = `Waiting for an owner to approve it for ${nameOf(x.to)}`; who = x.to; btns = [button('Cancel', '.secondary', () => answerFamAsk(x.id, 'cancel'))]; }
    else if (x.state === 'open' && owner) { line = `${nameOf(x.author)} asks to hand this to ${nameOf(x.to)}`; who = x.author; btns = [button('Approve', '.primary', () => answerFamAsk(x.id, 'approve')), button('Decline', '.secondary', () => answerFamAsk(x.id, 'decline'))]; }
    else if (x.state !== 'open' && x.state !== 'cancelled' && x.author === me && !s[x.id] && Date.now() - x.at < SHOW_MS) { line = outcome(x); who = x.to; btns = [button('OK', '.secondary', () => dismiss(x.id, rerender))]; }
    else continue;
    const p = F.personOf(who);
    out.push(h('li.ask-row.fask-row', { dataset: { id: x.id, kind: 'fask' } }, p ? personAvatar(p, 36) : null,
      h('div.ask-text', h('span.meta.ask-line', line), h('span.ask-title', F.itemById(x.item)?.item?.title || x.title), h('span.meta.ask-when', whenOf(x))),
      h('div.ask-btns', btns)));
  }
  return out;
}

/** Each phone tidies its own rows: a finished request a month on, and answers left without their request. */
export async function tidyFamAsks() {
  const m = F.model();
  if (!m?.fasks || getExternal()) return;
  const rows = {};
  for (const x of m.fasks.values()) if (x.author === m.me && x.old && x.state !== 'open') rows[faskKey.ask(m.me, x.id)] = null;
  for (const o of m.faskOrphans || []) if (o.aid === m.me && Date.now() - o.t > KEEP_MS) { const [w, id] = o.hk.split('/'); rows[faskKey.ans(w, id, m.me)] = null; }
  if (Object.keys(rows).length) await write(rows);
}
