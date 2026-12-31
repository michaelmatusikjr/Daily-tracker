// Household task hand-offs.
import { h, openSheet, toast } from './ui.js';
import { getExternal, getState } from './store.js';
import * as HH from './household.js';
import * as S from './sync.js';
import * as F from './family.js';
import { personAvatar } from './assignUi.js';
import { todayKey, fmtDateShort, fmtTime, addDays, toKey, pad } from './dates.js';
import { COVER_MAX_DAYS, faskKey, WAIT_DAYS, KEEP_MS, hoffKey, shownHoffs, wkKey } from './askRules.js';
import { isRecurring, isPerWeek } from './logic.js';
import { acceptedOf, askedPart, cameTrue, copyFields, daysIn, holds, itemDays, loneOf, maxKey, weeksOf, wkDays, wkRow } from './lendPlan.js';
import { daysField, pickPerson, sayNo } from './handOffParts.js';
import { notice } from './asks.js';

const nameOf = (aid) => F.personOf(aid)?.name || 'Someone';
const spanText = (a, b) => (a === b ? fmtDateShort(a) : `${fmtDateShort(a)} to ${fmtDateShort(b)}`);
const turnWord = (from) => (from === F.model()?.me ? 'your' : `${nameOf(from)}’s`);

/** The item as stored: a yes that isn't written yet is already shown in the model's own (lendPlan.js applyAccepted). */
const stored = (id) => { const m = F.model(); return m?.raw?.get(id) || m?.items.get(id) || null; };

/** Whose parts are still to do on the day being looked at (no day: everyone's); a finished part can't be handed off. */
function openParts(e) {
  const m = F.model(), it = m?.items.get(e.id);
  if (!it || !e.date) return e.who;
  const done = new Set([e.date, ...(isRecurring(it.fields) ? [] : [it.fields.date])].flatMap((d) => F.doneBy(m, it, d)));
  return it.mode === 'everyone' ? e.who.filter((a) => !done.has(a)) : done.size ? [] : e.turn && !e.who.includes(e.turn) ? [e.turn, ...e.who] : e.who;
}
/** Owners: the person whose part is handed off when it's plain (the open day's, the item's only person, the day's turn). */
export function famHandOffFrom(e) {
  const m = F.model();
  if (!m || m.role !== 'owner' || e.kind !== 'task' || m.people.size < 2) return null;
  const open = openParts(e);
  const from = e.as || (open.length === 1 ? open[0] : e.mode === 'rotate' ? e.turn : null);
  return from && (e.who.includes(from) || from === e.turn) ? from : null;
}
/**
 * asked: { by, at, id, took, day } when a member asked. took: the person asked said yes, and their phone noted it.
 * The hand-off has already gone through, so this never fails it.
 */
async function noteHoff(item, { from, to, start, end = null, turn = false }, asked = null) {
  if (asked?.took) return;
  const v = { from, to, start, ...(end ? { end } : {}), at: Date.now(), ...(asked ? { ask: { by: asked.by, at: asked.at } } : {}), ...(turn ? { turn } : {}) };
  try { await write({ [hoffKey(F.model().me, item, asked?.id || rnd22())]: v }); } catch { }
}
/** Take turns: give days' turns to other people ({ day: aid }); a day's own turn person clears it. */
export async function swapTurns(entry, map, asked = null) {
  const m = F.model(), it = stored(entry.id), given = new Map();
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
  const id = await F.saveItem({ entry: { ...entry, rot: { ...entry.rot, swaps } }, kind: entry.kind, data: entry.item, who: entry.who, mode: 'rotate', also: entry.also, followers: entry.followers || undefined, quiet: !!asked?.took });
  if (id) for (const g of given.values()) { await noteHoff(id, g, asked); asked = asked && { ...asked, id: null }; }
  return id;
}
const lone = (full, from) => loneOf(full.mode, full.who, full.item, from);
const daysOf = (full, from, a, b, n) => { const it = stored(full.id); return it ? daysIn(F.model(), it, from, a, b, n) : []; };
/** Owners hand off anyone's part of a household task; a member asks to hand off their own. */
function mayHandOff(e) {
  const m = F.model();
  if (!m || e?.kind !== 'task' || m.people.size < 2 || !e.who?.length) return false;
  return m.role === 'owner' || e.who.includes(m.me) || e.turn === m.me;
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
 * asked: { by, at, id, took, day, start } of the member's request; took: they said yes on `day`, and have heard; start: their first day.
 * Throws with a message the person can read. → { id, msg, note } (note: for the person it came from).
 */
export async function applyHandOff(full, from, p, how, { first = null, from: a = null, until: b = null, asked = null } = {}) {
  const rot = full.mode === 'rotate';
  const today = asked?.day || todayKey(), tell = asked?.took ? () => {} : notice;
  if (!holds(full, from, how)) throw new Error(`${nameOf(from)} doesn’t have this task any more.`);
  let id, msg = `Handed off to ${p.name}`, note = `passed your task to ${p.name}`;
  if (how !== 'all' && !rot) return lendDays(full, from, p, how, { first, from: a, until: b, asked });
  if (how === 'all') {
    if (full.who.includes(p.aid)) throw new Error(`${p.name} already has it.`);
    const who = (rot ? full.order || full.who : full.who).map((x) => (x === from ? p.aid : x));
    id = await F.saveItem({ entry: full, kind: 'task', data: full.item, who, mode: full.mode, also: full.also, followers: full.followers || undefined, turnsFrom: today, quiet: !!asked?.took, yes: asked?.start ? { id: asked.id, start: asked.start } : null });
    if (id) await noteHoff(id, { from, to: p.aid, start: today }, asked);
    if (id) tell(p.aid, rot ? `gave you ${nameOf(from)}’s turns` : `gave you ${nameOf(from)}’s task`, full.item.title);
    return id ? { id, msg, note } : null;
  }
  if (how === 'trade' && !full.who.includes(p.aid)) throw new Error(`${p.name} doesn’t take turns on this task.`);
  const map = {};
  const days = how === 'while' ? (a && b && b >= a && b <= addDays(a, COVER_MAX_DAYS - 1) ? daysOf(full, from, a < today ? today : a, b) : null) : first && first >= today ? daysOf(full, from, first, first) : [];
  if (!days) throw new Error('Pick dates from today on, up to 3 months.');
  if (!days.length) throw new Error(how === 'while' ? `${nameOf(from)} has no turns on those days.` : `${first ? fmtDateShort(first) : 'That day'} isn’t ${nameOf(from)}’s turn any more, or it’s done.`);
  for (const d of days) map[d] = p.aid;
  if (how === 'trade') {
    const back = daysOf(full, p.aid, addDays(first, 1), addDays(first, 366), 1)[0];
    if (!back) throw new Error(`${p.name} has no turn coming up to trade.`);
    map[back] = from;
    msg = `${p.name} takes ${fmtDateShort(first)}, ${nameOf(from)} takes ${fmtDateShort(back)}`;
    note = `traded turns with ${p.name}: they do ${fmtDateShort(first)}, you do ${fmtDateShort(back)}`;
  } else {
    msg += days.length === 1 ? ` for ${fmtDateShort(days[0])}` : ` for ${days.length} turns`;
    note += days.length === 1 ? ` for ${fmtDateShort(days[0])}` : ` for ${spanText(days[0], days[days.length - 1])}`;
  }
  id = await swapTurns(full, map, asked);
  if (id) tell(p.aid, how === 'trade' ? `traded turns with you: you do ${fmtDateShort(first)}` : `gave you ${nameOf(from)}’s turn`, full.item.title);
  return id ? { id, msg, note } : null;
}
// The copy goes up first, so a failure between the two saves leaves the task twice, never on nobody's list.
async function lendDays(full, from, p, how, { first, from: a, until: b, asked }) {
  if (!lone(full, from)) throw new Error('This task now has more than one person. Pick From now on, or ask again.');
  if (full.who.includes(p.aid)) throw new Error(`${p.name} already has it.`);
  const today = asked?.day || todayKey(), week = isPerWeek(full.item), m = F.model();
  const days = how === 'while' ? (a && b && b >= a && b <= addDays(a, COVER_MAX_DAYS - 1) ? daysOf(full, from, a < today ? today : a, b) : null) : first && first >= today ? daysOf(full, from, first, first) : [];
  if (!days) throw new Error('Pick dates from today on, up to 3 months.');
  if (!days.length) throw new Error(how === 'while' ? 'It doesn’t happen on those days, or they’re done.' : `It doesn’t happen on ${first ? fmtDateShort(first) : 'that day'}, or it’s done.`);
  const f = full.item, first0 = days[0], end = how === 'while' ? b : first, last = week ? end : days[days.length - 1];
  const { exceptions, ...data } = copyFields(f, full.id, days, how === 'one', end);
  if (exceptions) data.skipDays = exceptions;
  // A shared copy when its id is already in use (a yes) or its check-offs must reach the giver's phone (a week's count).
  const copyId = asked?.took ? asked.id : week ? asked?.id || rnd22() : null;
  if (week && !asked?.took) await write({ [wkKey(m.me, copyId)]: { days: weekSoFar(full.id, first0, end), at: Date.now() } });
  const there = copyId && m.items.has(copyId) && !m.virtual.has(copyId); // cut off after the first save last time
  const id = there ? copyId : await F.saveItem({ kind: 'task', data, who: [p.aid], mode: copyId ? 'anyone' : full.mode, also: full.also, hh: full.hhSet, followers: full.followers || undefined, copyId, quiet: !!asked?.took });
  if (!id) return null;
  if (!(await F.saveItem({ entry: full, kind: 'task', data: { ...f, skipDays: days }, who: full.who, mode: full.mode, also: full.also, followers: full.followers || undefined, quiet: !!asked?.took }))) return null;
  await noteHoff(id, { from, to: p.aid, start: first0, end: last }, asked);
  const span = days.length === 1 ? fmtDateShort(first0) : spanText(first0, last);
  if (!asked?.took) notice(p.aid, `gave you ${nameOf(from)}’s task for ${span}`, f.title);
  return { id, msg: `Handed off to ${p.name} for ${days.length === 1 ? span : `${days.length} days`}`, note: `passed your task to ${p.name} for ${span}` };
}
/** The days a times-a-week item was done in the weeks a..b touches, by its person or on any copy but `not`. */
function weekSoFar(id, a, b, not = null) {
  const m = F.model(), root = stored(id)?.fields.coverOf || id, days = new Set(weeksOf(a, b)), out = [];
  for (const it of m.items.values()) if (it.id !== not && (it.id === root || it.fields.coverOf === root)) out.push(...itemDays(m, it.id));
  if (id !== root) out.push(...wkDays(m, id, m.hoffs.get(id)?.[0]?.from));
  return [...new Set(out)].filter((d) => days.has(d)).sort();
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
  const span = rot || lone(full, from);
  const first = span ? daysOf(full, from, e.date > today ? e.date : today, addDays(today, 366), 1)[0] : null;
  const guest = rot && !full.who.includes(from); // only given this turn: no later turns to trade or pass on
  if (guest && !first) { if (owner) pickWhose({ ...e, turn: null }); return; }
  const week = !rot && !!span && isPerWeek(full.item);
  const count = week && first ? daysField({ first, task: full.item, done: (d) => itemDays(m, full.id).includes(d), self: from === m.me }) : null;
  const how = count ? h('select.input', { id: 'handoff-how', 'aria-label': 'For how long' }, h('option', { value: 'while' }, 'For some days'), h('option', { value: 'all' }, 'From now on'))
    : span && first ? h('select.input', { id: 'handoff-how', 'aria-label': 'For how long' }, h('option', { value: 'one' }, rot ? 'Just this turn' : `Just ${fmtDateShort(first)}`), owner && rot && !guest ? h('option', { value: 'trade' }, 'Trade turns') : null, h('option', { value: 'while' }, 'For a while'), guest ? null : h('option', { value: 'all' }, 'From now on')) : null;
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
      const cv = count?.value(), sp = cv ? { first, from: cv.start, until: cv.end } : { first, from: fromIn.value, until: toIn.value };
      if (!owner) {
        if (mode === 'while' && !(sp.from && sp.until >= sp.from && sp.until <= addDays(sp.from, COVER_MAX_DAYS - 1))) throw new Error('Pick dates from today on, up to 3 months.');
        if (mode === 'while' && !daysOf(full, from, sp.from < today ? today : sp.from, sp.until).length) throw new Error(rot ? 'You have no turns on those days.' : 'It doesn’t happen on those days.');
        await sendFamAsk({ item: full.id, title: full.item.title, task: full.item, to: p.aid, how: mode, start: mode === 'one' ? first : mode === 'while' ? (sp.from < today ? today : sp.from) : today, end: mode === 'while' ? sp.until : null });
        sheet.close();
        toast(`Asked ${p.name}. It stays yours until they say yes.`);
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
    dates.hidden = mode !== 'while' || !!count;
    if (count) count.el.hidden = mode !== 'while';
    // An owner gives a turn to anyone; a trade, and a member’s request, stay with the people taking turns.
    const people = F.assignees().filter((p) => p.aid !== from && (mode === 'all' || !rot ? !full.who.includes(p.aid) : (owner && mode !== 'trade') || full.who.includes(p.aid)));
    const tw = turnWord(from), stays = `Every other day stays with ${from === m.me ? 'you' : nameOf(from)}.`;
    hint.textContent = (count && mode === 'while' ? 'They do it on those days.' : !rot && mode === 'one' ? `They do it on ${fmtDateShort(first)}. ${stays}`
      : !rot && mode === 'while' ? `They do it on those days. ${stays}`
      : mode === 'one' ? `${fmtDateShort(first)} is ${tw} turn. They do it, and the turns carry on as before.`
      : mode === 'trade' ? `They do ${tw} turn on ${fmtDateShort(first)}, and ${nameOf(from)} does their next turn.`
      : mode === 'while' ? `They do ${tw} turns on those days. The turns carry on as before.`
      : owner ? `From ${nameOf(from)}. ${rot ? 'They take that person’s turns from today on.' : 'It moves to their list from today on.'}`
      : rot ? 'They take your turns from today on.' : 'It moves to their list from today on.')
      + (owner ? ' It goes straight onto their list.' : ' They’re asked first. If they say no, an owner decides.');
    list.replaceChildren(...(people.length ? people.map((p) => h('button.task.assign-row.handoff-person', { type: 'button', onclick: pick(p), dataset: { aid: p.aid } }, personAvatar(p, 36), h('span.assign-name', p.name))) : [h('p.field-hint', mode === 'all' && rot ? `Everyone else already takes turns. Pick Just this turn${owner ? ', Trade turns' : ''} or For a while.` : 'Everyone else already has it.')]));
  };
  if (how) how.onchange = sync;
  sync();
  const sheet = openSheet({
    title: 'Hand off', cancel: true,
    content: h('div.handoff',
      h('p', h('strong', full.item.title)),
      owner && from !== m.me ? h('p.field-hint.handoff-from', `${nameOf(from)}’s part`) : null,
      how ? h('div.field', h('label.field-label', { for: 'handoff-how' }, 'For how long'), how, count?.el, dates) : null,
      hint, list, status),
  });
}

const SEEN_KEY = 'dailyTracker:faskSeen';
const SHOW_MS = 14 * 86400000;
const rnd22 = () => { const b = crypto.getRandomValues(new Uint8Array(16)); return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const write = (recs) => HH.famWrite(Object.entries(recs).map(([k, v]) => ({ space: 'done', k, v })));
const whenOf = (x) => (x.how === 'all' ? 'From now on' : x.how === 'one' ? `Just ${fmtDateShort(x.start)}` : spanText(x.start, x.end));

/** A member asks `to` to take their part of a household task. task: its fields, as `to` may not have the item. */
export async function sendFamAsk({ item, title, task = null, to, how, start, end = null }) {
  const m = F.model();
  if (!m) throw new Error('You’re not in a household.');
  const today = todayKey(), id = rnd22(), wait = addDays(today, WAIT_DAYS);
  const exp = how === 'all' ? wait : how === 'while' ? (end < maxKey(wait, start) ? end : maxKey(wait, start)) : start;
  const x = { item, to, how, start, ...(end ? { end } : {}), exp, at: Date.now(), title, ...(task ? { task } : {}) };
  const wk = task && isPerWeek(task) && how !== 'all' ? { [wkKey(m.me, id)]: { days: weekSoFar(item, start, end || start), at: Date.now() } } : {};
  await write({ ...wk, [faskKey.ask(m.me, id)]: x });
  notice(to, 'asks if you can help with a task', `${title} · ${whenOf(x)}`);
}

/**
 * a: accept (the member asked) | approve (an owner; `to`: someone else than was asked) | decline | cancel.
 * Syncs first, so an answer that came in meanwhile wins.
 */
export async function answerFamAsk(id, a, to = null) {
  await S.syncNow().catch(() => false);
  const m = F.model();
  const x = m?.fasks?.get(id);
  if (!x || x.state !== 'open') { toast(x ? 'This request was already answered.' : 'This request is gone.', { force: true }); return false; }
  const aid = to || x.to, today = todayKey(), start = maxKey(x.start, today);
  const it = askedPart(m, x), full = it && F.itemById(it.id);
  if (a === 'accept' && it && !holds(it, x.author, x.how)) throw new Error(`${nameOf(x.author)} doesn’t have this task any more.`);
  if (a === 'approve') {
    if (!full) throw new Error('This task is gone.');
    const p = F.personOf(aid);
    if (!p) throw new Error(`${nameOf(aid)} isn’t in the household any more.`);
    const r = await applyHandOff(full, x.author, p, x.how, { first: x.start, from: start, until: x.end || null, asked: { by: x.author, at: x.at, id: x.id } });
    if (!r) return false;
  }
  const rows = { [faskKey.ans(x.author, id, m.me)]: { a, at: Date.now(), h: x.t, ...(a === 'approve' && aid !== x.asked ? { to: aid } : {}) } };
  if (a === 'accept') {
    const rot = it?.mode === 'rotate' && x.how !== 'all', copy = !rot && x.how !== 'all';
    rows[hoffKey(m.me, copy ? x.id : it?.id || x.item, x.id)] = { from: x.author, to: m.me, start, ...(x.how === 'all' ? {} : { end: x.end || x.start }), at: Date.now(), ask: { by: x.author, at: x.at }, took: true, ...(rot ? { turn: true } : {}) };
  }
  await write(rows);
  if (a === 'accept' || (a === 'approve' && aid === m.me)) { notice(x.author, 'said yes and takes your task', x.title); toast('It’s yours. Added to your list'); }
  else if (a === 'approve') { notice(x.author, `gave your task to ${nameOf(aid)}`, x.title); toast(`It goes to ${nameOf(aid)}.`); }
  else if (a === 'decline' && m.role !== 'owner') {
    for (const o of m.owners) notice(o, `can’t take a task ${nameOf(x.author)} asked for help with`, `${x.title} · ${whenOf(x)}`);
    toast('An owner decides what happens next');
  } else if (a === 'decline') { notice(x.author, 'sent your task back to you', x.title); toast(`Sent back to ${nameOf(x.author)}`); } else toast('Request canceled');
  return true;
}
/** Owners: who takes it instead. */
function reassign(x) {
  const it = askedPart(F.model(), x), turn = it?.mode === 'rotate' && x.how !== 'all';
  const people = F.assignees().filter((p) => p.aid !== x.author && (!it || turn || !it.who.includes(p.aid)));
  pickPerson({ title: 'Who takes it?', task: x.title, hint: `From ${nameOf(x.author)}. ${whenOf(x)}. It goes straight onto their list.`, people, said: x.no ? { [x.no.by]: 'Said no' } : {}, onPick: (p) => answerFamAsk(x.id, 'approve', p.aid) });
}
/**
 * An owner's phone writes what a yes changed: members can't. Each step can be repeated, by this phone or another owner's.
 * In the order they were accepted, as shown: one that can't be written yet holds up the later ones.
 */
export async function settleYes() {
  const m = F.model(), x = m?.role === 'owner' && acceptedOf(m)[0];
  if (!x) {
    for (const y of m?.role === 'owner' ? m.fasks.values() : []) {
      const past = y.how === 'all' && y.state === 'approved' ? m.items.get(y.id) : null, cur = past?.fields.endsOn ? askedPart(m, y) : null;
      if (cur && cur.id !== y.id && cur.mode !== 'rotate') await F.trimTo(past, cur);
    }
    return;
  }
  const p = F.personOf(x.to), at = toKey(new Date(x.okAt)), due = m.due.get(x.id);
  let off = false;
  if (due && p) {
    const it = m.raw.get(due.item) || m.items.get(due.item);
    if (!(await applyHandOff(F.entryOf(it), x.author, p, x.how, { first: x.start, from: maxKey(x.start, at), until: x.end || null, asked: { by: x.author, at: x.at, id: x.id, took: true, day: at, start: due.start } }))) return;
  } else if (!askedPart(m, x) && !(await HH.famPulled(x.author))) return; // not here yet: it may still need doing
  else off = !cameTrue(m, x);
  if (off) for (const aid of [x.author, x.to]) notice(aid, 'couldn’t pass a task on: it changed after it was asked', x.title);
  await write({ [faskKey.ans(x.author, x.id, m.me)]: { a: 'approve', at: Date.now(), h: x.t, ...(off ? { off } : {}) } }); // the change brings the next one
}

function seen() { try { const o = JSON.parse(localStorage.getItem(SEEN_KEY) || '{}'); return o && typeof o === 'object' ? o : {}; } catch { return {}; } }
function dismiss(id, done) {
  const o = seen(); o[id] = Date.now();
  for (const [k, at] of Object.entries(o)) if (Date.now() - at > 2 * KEEP_MS) delete o[k];
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(o)); } catch { }
  done();
}
function outcome(x) {
  if (x.off) return `This changed after ${x.author === F.model().me ? 'you' : nameOf(x.author)} asked, so it wasn’t passed on`;
  if (x.state === 'accepted' || x.yesAt) return `${nameOf(x.to)} said yes`;
  if (x.state === 'approved') return x.by === x.to ? `${nameOf(x.to)} takes it` : `${nameOf(x.by)} gave it to ${nameOf(x.to)}`;
  if (x.state === 'declined') return `${nameOf(x.by)} sent it back to you`;
  return x.no ? 'No owner answered in time' : `${nameOf(x.to)} didn’t answer`;
}

/** Rows for the Requests card. button(label, cls, fn) is the card's own button maker. */
export function famAskRows(button, rerender) {
  const m = F.model();
  if (!m?.fasks || getExternal()) return [];
  const me = m.me, owner = m.role === 'owner', s = seen(), out = [];
  for (const x of [...m.fasks.values()].sort((a, b) => b.at - a.at)) {
    let line, btns, who;
    const yes = (how) => button('I’ll do it', '.primary', () => answerFamAsk(x.id, how));
    if (x.state === 'open' && x.author === me) { line = x.no ? `${nameOf(x.no.by)} can’t. Waiting for an owner to decide` : `Waiting for ${nameOf(x.to)}`; who = x.to; btns = [button('Cancel', '.secondary', () => answerFamAsk(x.id, 'cancel'))]; }
    else if (x.state === 'open' && x.no && owner) { line = `${nameOf(x.no.by)} can’t do this for ${nameOf(x.author)}`; who = x.author; btns = [button('Pick someone', '.primary', () => reassign(x)), button('Send it back', '.secondary', () => answerFamAsk(x.id, 'decline'))]; }
    else if (x.state === 'open' && x.to === me && owner) { line = `${nameOf(x.author)} asks if you can help`; who = x.author; btns = [yes('approve'), button('I can’t', '.secondary', () => sayNo({ task: x.title, name: nameOf(x.author), someoneElse: () => reassign(x), back: () => answerFamAsk(x.id, 'decline') }))]; }
    else if (x.state === 'open' && x.to === me && !x.no) { line = `${nameOf(x.author)} asks if you can help`; who = x.author; btns = [yes('accept'), button('I can’t', '.secondary', () => answerFamAsk(x.id, 'decline'))]; }
    else if (x.state !== 'open' && x.state !== 'cancelled' && (x.author === me || (x.off && x.to === me)) && !s[x.id] && Date.now() - x.at < SHOW_MS) { line = outcome(x); who = x.author === me ? x.to : x.author; btns = [button('OK', '.secondary', () => dismiss(x.id, rerender))]; }
    else continue;
    const p = F.personOf(who);
    out.push(h('li.ask-row.fask-row', { dataset: { id: x.id, kind: 'fask' } }, p ? personAvatar(p, 36) : null,
      h('div.ask-text', h('span.meta.ask-line', line), h('span.ask-title', askedPart(m, x)?.fields.title || x.title), h('span.meta.ask-when', whenOf(x))),
      h('div.ask-btns', btns)));
  }
  return out;
}

/** The giver's phone keeps a handed-off item's week count up to date for the person who has it. */
function weekRows(m) {
  const rows = {}, today = todayKey();
  const put = (item, copy, a, b) => {
    const wide = weeksOf(a, b);
    if (addDays(wide[wide.length - 1], 7) < today || !stored(item)) return;
    const days = weekSoFar(item, a, b, copy);
    if (days.join() !== wkDays(m, copy, m.me).join()) rows[wkKey(m.me, copy)] = wkRow(m, copy, days);
  };
  for (const it of m.items.values()) if (it.fields.coverOf && isPerWeek(it.fields) && m.hoffs.get(it.id)?.[0]?.from === m.me) put(it.fields.coverOf, it.id, it.fields.date, it.fields.endsOn || it.fields.date);
  for (const x of m.fasks.values()) if (x.author === m.me && x.state === 'open' && x.how !== 'all' && x.task && isPerWeek(x.task)) put(askedPart(m, x)?.id || x.item, x.id, x.start, x.end || x.start);
  return rows;
}
/** Each phone tidies its own rows: a finished request a month on, and answers left without their request. */
export async function tidyFamAsks() {
  const m = F.model();
  if (!m?.fasks || getExternal()) return;
  const rows = weekRows(m);
  for (const x of m.fasks.values()) if (x.author === m.me && x.old && x.state !== 'open' && x.state !== 'accepted') rows[faskKey.ask(m.me, x.id)] = null;
  for (const o of m.faskOrphans || []) if (o.aid === m.me && Date.now() - o.t > KEEP_MS) { const [w, id] = o.hk.split('/'); rows[faskKey.ans(w, id, m.me)] = null; }
  for (const x of m.wkOld || []) if (x.aid === m.me) rows[x.k] = null;
  for (const x of m.hoffStale || []) if (x.aid === m.me) rows[x.k] = null;
  if (Object.keys(rows).length) await write(rows);
}

// ---------- who handed it off ----------
export function handOffsOf(id, { day, who, recurring, done, mode = null }) {
  const m = F.model();
  const list = [...(m?.hoffs?.get(id) || []), ...F.halvesOf(id).flatMap((x) => (x.id === id ? [] : (m.hoffs?.get(x.id) || []).filter((y) => day >= y.start)))].sort((a, b) => a.at - b.at);
  if (!list.length) return [];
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
