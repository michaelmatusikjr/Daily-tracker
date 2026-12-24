// Household task hand-offs.
import { h, openSheet, toast } from './ui.js';
import { getExternal, getState } from './store.js';
import * as HH from './household.js';
import * as S from './sync.js';
import * as F from './family.js';
import { personAvatar } from './assignUi.js';
import { todayKey, fmtDateShort, fmtTime, addDays, toKey, pad } from './dates.js';
import { COVER_MAX_DAYS, faskKey, WAIT_DAYS, KEEP_MS, hoffKey, shownHoffs } from './askRules.js';
import { occursOn, isRecurring, isPerWeek } from './logic.js';
import { notice } from './asks.js';

const nameOf = (aid) => F.personOf(aid)?.name || 'Someone';
const spanText = (a, b) => (a === b ? fmtDateShort(a) : `${fmtDateShort(a)} to ${fmtDateShort(b)}`);
const turnWord = (from) => (from === F.model()?.me ? 'your' : `${nameOf(from)}’s`);

/** Whose parts are still to do on the day being looked at (no day: everyone's); a finished part can't be handed off. */
function openParts(e) {
  const m = F.model(), it = m?.items.get(e.id);
  if (!it || !e.date) return e.who;
  const done = new Set([e.date, ...(isRecurring(it.fields) ? [] : [it.fields.date])].flatMap((d) => F.doneBy(m, it, d)));
  return it.mode === 'everyone' ? e.who.filter((a) => !done.has(a)) : done.size ? [] : e.who;
}
/** Owners: the person whose part is handed off when it's plain (the open day's, the item's only person, the day's turn). */
export function famHandOffFrom(e) {
  const m = F.model();
  if (!m || m.role !== 'owner' || e.kind !== 'task' || m.people.size < 2) return null;
  const open = openParts(e);
  const from = e.as || (open.length === 1 ? open[0] : e.mode === 'rotate' ? e.turn : null);
  return from && e.who.includes(from) ? from : null;
}
/** asked: { by, at, id } when a member asked. The hand-off has already gone through, so this never fails it. */
async function noteHoff(item, { from, to, start, end = null, turn = false }, asked = null) {
  const v = { from, to, start, ...(end ? { end } : {}), at: Date.now(), ...(asked ? { ask: { by: asked.by, at: asked.at } } : {}), ...(turn ? { turn } : {}) };
  try { await write({ [hoffKey(F.model().me, item, asked?.id || rnd22())]: v }); } catch { }
}
/** Take turns: give days' turns to other people ({ day: aid }); a day's own turn person clears it. */
export async function swapTurns(entry, map, asked = null) {
  const m = F.model(), it = m.items.get(entry.id), given = new Map();
  for (const d of Object.keys(map).sort()) {
    const from = it && F.turnOf(m, it, d), to = map[d];
    if (!from || from === to) continue;
    const g = given.get(from + to);
    if (g) g.end = d; else given.set(from + to, { from, to, start: d, end: d, turn: true });
  }
  const swaps = { ...(entry.rot?.swaps || {}) };
  const keepFrom = addDays(todayKey(), -60);
  for (const d of Object.keys(swaps)) if (d < keepFrom) delete swaps[d];
  Object.assign(swaps, map);
  const id = await F.saveItem({ entry: { ...entry, rot: { ...entry.rot, swaps } }, kind: entry.kind, data: entry.item, who: entry.who, mode: 'rotate', also: entry.also, followers: entry.followers || undefined });
  if (id) for (const g of given.values()) { await noteHoff(id, g, asked); asked = asked && { ...asked, id: null }; }
  return id;
}
/** A rotation's next `aid` turns from `k` on, up to `to` (or the first `n`). */
function turnsOf(full, aid, k, to, n = 999) {
  const m = F.model(), it = m.items.get(full.id), out = [];
  for (let d = k, i = 0; i < 400 && d <= to && out.length < n; d = addDays(d, 1), i++) if (occursOn(full.item, d) && F.turnOf(m, it, d) === aid && !F.doneBy(m, it, d).length) out.push(d);
  return out;
}
/** A repeating task that is one person's alone can be handed off for some days: a copy for those days, skipped on theirs. */
const lone = (full, from) => full.mode !== 'rotate' && full.who.length === 1 && full.who[0] === from && isRecurring(full.item) && !isPerWeek(full.item);
/** `from`'s days in a..b: their turns, or (a task theirs alone) the days it happens and isn't done yet. */
function daysOf(full, from, a, b, n = 999) {
  if (full.mode === 'rotate') return turnsOf(full, from, a, b, n);
  const m = F.model(), out = [];
  for (let d = a, i = 0; i < 400 && d <= b && out.length < n; d = addDays(d, 1), i++) if (occursOn(full.item, d) && !m.done.get(full.id)?.get(d)) out.push(d);
  return out;
}
/** Owners hand off anyone's part of a household task; a member in it asks to hand off their own (an owner approves). */
function mayHandOff(e) {
  const m = F.model();
  if (!m || e?.kind !== 'task' || m.people.size < 2 || !e.who?.length) return false;
  return m.role === 'owner' || e.who.includes(m.me);
}
/** Whether a day's menu or card offers it. */
export function canFamHandOff(e) {
  if (!mayHandOff(e)) return false;
  const m = F.model(), open = openParts(e);
  const whose = m.role !== 'owner' ? m.me : e.who.includes(e.as) ? e.as : null;
  return whose ? open.includes(whose) : open.length > 0;
}
/**
 * Makes the change: how = one (the turn on `first`), trade, while (from..until), all (from now on).
 * asked: { by, at, id } of the member's request being approved.
 * Throws with a message the person can read. → { id, msg, note } (note: for the person it came from).
 */
export async function applyHandOff(full, from, p, how, { first = null, from: a = null, until: b = null, asked = null } = {}) {
  const rot = full.mode === 'rotate';
  const today = todayKey();
  if (!full.who.includes(from)) throw new Error(`${nameOf(from)} doesn’t have this task any more.`);
  let id, msg = `Handed off to ${p.name}`, note = `passed your task to ${p.name}`;
  if (how !== 'all' && !rot) return lendDays(full, from, p, how, { first, from: a, until: b, asked });
  if (how === 'all') {
    if (full.who.includes(p.aid)) throw new Error(`${p.name} already has it.`);
    const who = (rot ? full.order || full.who : full.who).map((x) => (x === from ? p.aid : x));
    id = await F.saveItem({ entry: full, kind: 'task', data: full.item, who, mode: full.mode, also: full.also, followers: full.followers || undefined });
    if (id) await noteHoff(id, { from, to: p.aid, start: today }, asked);
    if (id) notice(p.aid, rot ? `gave you ${nameOf(from)}’s turns` : `gave you ${nameOf(from)}’s task`, full.item.title);
    return id ? { id, msg, note } : null;
  }
  if (!full.who.includes(p.aid)) throw new Error(`${p.name} doesn’t take turns on this task.`);
  const map = {};
  const days = how === 'while' ? (a && b && b >= a && b <= addDays(a, COVER_MAX_DAYS - 1) ? turnsOf(full, from, a < today ? today : a, b) : null) : first && first >= today ? turnsOf(full, from, first, first) : [];
  if (!days) throw new Error('Pick dates from today on, up to 3 months.');
  if (!days.length) throw new Error(how === 'while' ? `${nameOf(from)} has no turns on those days.` : `${first ? fmtDateShort(first) : 'That day'} isn’t ${nameOf(from)}’s turn any more, or it’s done.`);
  for (const d of days) map[d] = p.aid;
  if (how === 'trade') {
    const back = turnsOf(full, p.aid, addDays(first, 1), addDays(first, 366), 1)[0];
    if (!back) throw new Error(`${p.name} has no turn coming up to trade.`);
    map[back] = from;
    msg = `${p.name} takes ${fmtDateShort(first)}, ${nameOf(from)} takes ${fmtDateShort(back)}`;
    note = `traded turns with ${p.name}: they do ${fmtDateShort(first)}, you do ${fmtDateShort(back)}`;
  } else {
    msg += days.length === 1 ? ` for ${fmtDateShort(days[0])}` : ` for ${days.length} turns`;
    note += days.length === 1 ? ` for ${fmtDateShort(days[0])}` : ` for ${spanText(days[0], days[days.length - 1])}`;
  }
  id = await swapTurns(full, map, asked);
  if (id) notice(p.aid, how === 'trade' ? `traded turns with you: you do ${fmtDateShort(first)}` : `gave you ${nameOf(from)}’s turn`, full.item.title);
  return id ? { id, msg, note } : null;
}
// The copy goes up first, so a failure between the two saves leaves the task twice, never on nobody's list.
async function lendDays(full, from, p, how, { first, from: a, until: b, asked }) {
  if (!lone(full, from)) throw new Error('This task now has more than one person. Pick From now on, or ask again.');
  if (full.who.includes(p.aid)) throw new Error(`${p.name} already has it.`);
  const today = todayKey();
  const days = how === 'while' ? (a && b && b >= a && b <= addDays(a, COVER_MAX_DAYS - 1) ? daysOf(full, from, a < today ? today : a, b) : null) : first && first >= today ? daysOf(full, from, first, first) : [];
  if (!days) throw new Error('Pick dates from today on, up to 3 months.');
  if (!days.length) throw new Error(how === 'while' ? 'It doesn’t happen on those days, or they’re done.' : `It doesn’t happen on ${first ? fmtDateShort(first) : 'that day'}, or it’s done.`);
  const first0 = days[0], last = days[days.length - 1];
  const f = full.item;
  const data = days.length === 1 && how === 'one'
    ? { ...f, date: first0, recur: { type: 'none', days: [], interval: 2 }, endsOn: undefined }
    : { ...f, date: first0, endsOn: last, skipDays: (f.exceptions || []).filter((d) => d >= first0 && d <= last) };
  delete data.exceptions; delete data.id;
  if (data.endsOn === undefined) delete data.endsOn;
  const id = await F.saveItem({ kind: 'task', data, who: [p.aid], mode: full.mode, also: full.also, hh: full.hhSet, followers: full.followers || undefined });
  if (!id) return null;
  if (!(await F.saveItem({ entry: full, kind: 'task', data: { ...f, skipDays: days }, who: full.who, mode: full.mode, also: full.also, followers: full.followers || undefined }))) return null;
  await noteHoff(id, { from, to: p.aid, start: first0, end: last }, asked);
  const span = days.length === 1 ? fmtDateShort(first0) : spanText(first0, last);
  notice(p.aid, `gave you ${nameOf(from)}’s task for ${span}`, f.title);
  return { id, msg: `Handed off to ${p.name} for ${days.length === 1 ? span : `${days.length} days`}`, note: `passed your task to ${p.name} for ${span}` };
}
// ---------- ui ----------
/** Owners, when it isn't plain whose part: pick the person first. */
function pickWhose(e) {
  const people = openParts(e).map((a) => F.personOf(a)).filter(Boolean);
  const pick = (p) => () => { sheet.close(); openFamilyHandOff({ ...e, as: p.aid }); };
  const sheet = openSheet({
    title: 'Hand off', cancel: true,
    content: h('div.handoff', h('p', h('strong', e.item.title)), h('p.field-hint', 'Whose part?'),
      h('div.assign-list', people.map((p) => h('button.task.assign-row.handoff-whose', { type: 'button', onclick: pick(p), dataset: { aid: p.aid } }, personAvatar(p, 36), h('span.assign-name', p.me ? 'You' : p.name))))),
  });
}
export function openFamilyHandOff(e) {
  const m = F.model();
  if (!mayHandOff(e)) return;
  const owner = m.role === 'owner';
  const from = owner ? famHandOffFrom(e) : m.me;
  if (!from) { pickWhose(e); return; }
  const full = { ...e, ...(F.itemById(e.id) || {}) };
  const rot = full.mode === 'rotate';
  const today = todayKey();
  const status = h('p.form-error', { role: 'alert' });
  // Take turns: this turn, a trade, or a while, to anyone; from now on only to someone not taking turns yet.
  const span = rot || lone(full, from);
  const first = span ? daysOf(full, from, e.date > today ? e.date : today, addDays(today, 366), 1)[0] : null;
  const how = span && first ? h('select.input', { id: 'handoff-how', 'aria-label': 'For how long' }, h('option', { value: 'one' }, rot ? 'Just this turn' : `Just ${fmtDateShort(first)}`), owner && rot ? h('option', { value: 'trade' }, 'Trade turns') : null, h('option', { value: 'while' }, 'For a while'), h('option', { value: 'all' }, 'From now on')) : null;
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
      const sp = { first, from: fromIn.value, until: toIn.value };
      if (!owner) {
        if (mode === 'while' && !(sp.from && sp.until >= sp.from && sp.until <= addDays(sp.from, COVER_MAX_DAYS - 1))) throw new Error('Pick dates from today on, up to 3 months.');
        if (mode === 'while' && !daysOf(full, from, sp.from < today ? today : sp.from, sp.until).length) throw new Error(rot ? 'You have no turns on those days.' : 'It doesn’t happen on those days.');
        await sendFamAsk({ item: full.id, title: full.item.title, to: p.aid, how: mode, start: mode === 'one' ? first : mode === 'while' ? (sp.from < today ? today : sp.from) : today, end: mode === 'while' ? sp.until : null });
        sheet.close();
        toast(`Sent to an owner to approve. It stays yours until then.`);
        return;
      }
      const r = await applyHandOff(full, from, p, mode, sp);
      if (!r) return;
      sheet.close();
      notice(from, r.note, full.item.title);
      toast(r.msg);
    } catch (err) { status.textContent = err?.message || 'That didn’t work. Try again.'; }
  };
  const sync = () => {
    const mode = v();
    dates.hidden = mode !== 'while';
    const people = F.assignees().filter((p) => p.aid !== from && (mode === 'all' || !rot ? !full.who.includes(p.aid) : full.who.includes(p.aid)));
    const tw = turnWord(from), stays = `Every other day stays with ${from === m.me ? 'you' : nameOf(from)}.`;
    hint.textContent = (!rot && mode === 'one' ? `They do it on ${fmtDateShort(first)}. ${stays}`
      : !rot && mode === 'while' ? `They do it on those days. ${stays}`
      : mode === 'one' ? `${fmtDateShort(first)} is ${tw} turn. They do it, and the turns carry on as before.`
      : mode === 'trade' ? `They do ${tw} turn on ${fmtDateShort(first)}, and ${nameOf(from)} does their next turn.`
      : mode === 'while' ? `They do ${tw} turns on those days. The turns carry on as before.`
      : owner ? `From ${nameOf(from)}. ${rot ? 'They take that person’s turns from today on.' : 'It moves to their list from today on.'}`
      : rot ? 'They take your turns from today on.' : 'It moves to their list from today on.')
      + (owner ? ' It goes straight onto their list.' : ' An owner approves it first.');
    list.replaceChildren(...(people.length ? people.map((p) => h('button.task.assign-row.handoff-person', { type: 'button', onclick: pick(p), dataset: { aid: p.aid } }, personAvatar(p, 36), h('span.assign-name', p.name))) : [h('p.field-hint', mode === 'all' && rot ? `Everyone else already takes turns. Pick Just this turn${owner ? ', Trade turns' : ''} or For a while.` : 'Everyone else already has it.')]));
  };
  if (how) how.onchange = sync;
  sync();
  const sheet = openSheet({
    title: 'Hand off', cancel: true,
    content: h('div.handoff',
      h('p', h('strong', full.item.title)),
      owner && from !== m.me ? h('p.field-hint.handoff-from', `${nameOf(from)}’s part`) : null,
      how ? h('div.field', h('label.field-label', { for: 'handoff-how' }, 'For how long'), how, dates) : null,
      hint, list, status),
  });
}

const SEEN_KEY = 'dailyTracker:faskSeen';
const SHOW_MS = 14 * 86400000;
const rnd22 = () => { const b = crypto.getRandomValues(new Uint8Array(16)); return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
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
    const p = F.personOf(x.to);
    if (!p) throw new Error(`${nameOf(x.to)} isn’t in the household any more.`);
    const today = todayKey();
    const r = await applyHandOff(full, x.author, p, x.how, { first: x.start, from: x.start < today ? today : x.start, until: x.end || null, asked: { by: x.author, at: x.at, id: x.id } });
    if (!r) return false;
  }
  await write({ [faskKey.ans(x.author, id, m.me)]: { a, at: Date.now(), h: x.t } });
  if (a === 'approve') {
    notice(x.author, `approved your hand-off to ${nameOf(x.to)}`, x.title);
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
  for (const x of m.hoffStale || []) if (x.aid === m.me) rows[x.k] = null;
  if (Object.keys(rows).length) await write(rows);
}

// ---------- who handed it off ----------
export function handOffsOf(id, { day, who, recurring, done, mode = null }) {
  const m = F.model(), list = m?.hoffs?.get(id);
  if (!list) return [];
  const it = m.items.get(id), rot = mode === 'rotate' && it;
  return shownHoffs(list, { day, who, recurring, done, turn: rot ? F.turnOf(m, it, day) : null, cover: rot ? F.coverOf(m, it, day) : null });
}
function whenAt(at) {
  const d = new Date(at);
  return `${fmtDateShort(toKey(d))}, ${fmtTime(`${pad(d.getHours())}:${pad(d.getMinutes())}`, getState().settings.timeFormat)}`.replace(/ /g, '\u00a0');
}
export function handOffSection(list, recurring) {
  if (!list.length) return null;
  const me = F.model().me;
  const to = (x) => (x.to === me ? 'you' : nameOf(x.to));
  const gave = (x, aid) => (aid === x.from ? `Handed it to ${to(x)}` : `Gave ${x.from === me ? 'your' : `${nameOf(x.from)}’s`} ${x.turn ? 'turn' : 'task'} to ${to(x)}`);
  const row = (aid, text, at) => { const p = F.personOf(aid); return h('li.fd-done-row.ho-row', { dataset: { aid } }, p ? personAvatar(p, 28) : null, h('div', h('span.fd-done-name', p?.me ? 'You' : p?.name || 'Someone'), h('span.meta', `${text} · ${whenAt(at)}`))); };
  return h('section.tv-section.ho-by', { 'aria-label': 'Handed off' }, list.map((x) => [
    h('h3.tv-head', `Handed off${x.end ? ` · ${spanText(x.start, x.end)}` : recurring ? ` · from ${fmtDateShort(x.start)}` : ''}`),
    h('ul.fd-done-list', x.ask ? [row(x.ask.by, x.grab ? 'Put it up for grabs' : gave(x, x.ask.by), x.ask.at), row(x.by, x.took ? 'Took it' : 'Approved it', x.at)] : row(x.by, gave(x, x.by), x.at))]));
}
