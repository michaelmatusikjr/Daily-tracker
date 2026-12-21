// Owners hand a household task from one person to another: the whole task, or turns.
import { h, openSheet, toast } from './ui.js';
import * as F from './family.js';
import { personAvatar } from './assignUi.js';
import { todayKey, fmtDateShort, addDays } from './dates.js';
import { COVER_MAX_DAYS } from './askRules.js';
import { occursOn } from './logic.js';
import { notice } from './asks.js';
import { sendFamAsk } from './famAsks.js';

const nameOf = (aid) => F.personOf(aid)?.name || 'Someone';
const spanText = (a, b) => (a === b ? fmtDateShort(a) : `${fmtDateShort(a)} to ${fmtDateShort(b)}`);
const turnWord = (from) => (from === F.model()?.me ? 'your' : `${nameOf(from)}’s`);

/** Owners: the person whose part is handed off when it's plain (the open day's, the item's only person, the day's turn). */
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
export function turnsOf(full, aid, k, to, n = 999) {
  const m = F.model(), it = m.items.get(full.id), out = [];
  for (let d = k, i = 0; i < 400 && d <= to && out.length < n; d = addDays(d, 1), i++) if (occursOn(full.item, d) && F.turnOf(m, it, d) === aid) out.push(d);
  return out;
}
/** Owners hand off anyone's part of a household task; a member in it asks to hand off their own (an owner approves). */
export function canFamHandOff(e) {
  const m = F.model();
  if (!m || e?.kind !== 'task' || m.people.size < 2 || !e.who?.length) return false;
  return m.role === 'owner' || e.who.includes(m.me);
}
/**
 * Makes the change: how = one (the turn on `first`), trade, while (from..until), all (from now on).
 * Throws with a message the person can read. → { id, msg, note } (note: for the person it came from).
 */
export async function applyHandOff(full, from, p, how, { first = null, from: a = null, until: b = null } = {}) {
  const rot = full.mode === 'rotate';
  const today = todayKey();
  if (!full.who.includes(from)) throw new Error(`${nameOf(from)} doesn’t have this task any more.`);
  let id, msg = `Handed off to ${p.name}`, note = `passed your task to ${p.name}`;
  if (how === 'all' || !rot) {
    if (full.who.includes(p.aid)) throw new Error(`${p.name} already has it.`);
    const who = (rot ? full.order || full.who : full.who).map((x) => (x === from ? p.aid : x));
    id = await F.saveItem({ entry: full, kind: 'task', data: full.item, who, mode: full.mode, also: full.also, followers: full.followers || undefined });
    return id ? { id, msg, note } : null;
  }
  if (!full.who.includes(p.aid)) throw new Error(`${p.name} doesn’t take turns on this task.`);
  const map = {};
  const days = how === 'while' ? (a && b && b >= a && b <= addDays(a, COVER_MAX_DAYS - 1) ? turnsOf(full, from, a < today ? today : a, b) : null) : first && first >= today ? turnsOf(full, from, first, first) : [];
  if (!days) throw new Error('Pick dates from today on, up to 3 months.');
  if (!days.length) throw new Error(how === 'while' ? `${nameOf(from)} has no turns on those days.` : `${first ? fmtDateShort(first) : 'That day'} isn’t ${nameOf(from)}’s turn any more.`);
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
  id = await swapTurns(full, map);
  if (id) notice(p.aid, how === 'trade' ? `traded turns with you: you do ${fmtDateShort(first)}` : `gave you ${nameOf(from)}’s turn`, full.item.title);
  return id ? { id, msg, note } : null;
}
/** Owners, when it isn't plain whose part: pick the person first. */
function pickWhose(e) {
  const people = e.who.map((a) => F.personOf(a)).filter(Boolean);
  const pick = (p) => () => { sheet.close(); openFamilyHandOff({ ...e, as: p.aid }); };
  const sheet = openSheet({
    title: 'Hand off',
    content: h('div.handoff', h('p', h('strong', e.item.title)), h('p.field-hint', 'Whose part?'),
      h('div.assign-list', people.map((p) => h('button.task.assign-row.handoff-whose', { type: 'button', onclick: pick(p), dataset: { aid: p.aid } }, personAvatar(p, 36), h('span.assign-name', p.me ? 'You' : p.name))))),
  });
}
export function openFamilyHandOff(e) {
  const m = F.model();
  if (!canFamHandOff(e)) return;
  const owner = m.role === 'owner';
  const from = owner ? famHandOffFrom(e) : m.me;
  if (!from) { pickWhose(e); return; }
  const full = { ...e, ...(F.itemById(e.id) || {}) };
  const rot = full.mode === 'rotate';
  const today = todayKey();
  const status = h('p.form-error', { role: 'alert' });
  // Take turns: this turn, a trade, or a while, to anyone; from now on only to someone not taking turns yet.
  const first = rot ? turnsOf(full, from, e.date > today ? e.date : today, addDays(today, 366), 1)[0] : null;
  const how = rot && first ? h('select.input', { id: 'handoff-how', 'aria-label': 'For how long' }, h('option', { value: 'one' }, 'Just this turn'), owner ? h('option', { value: 'trade' }, 'Trade turns') : null, h('option', { value: 'while' }, 'For a while'), h('option', { value: 'all' }, 'From now on')) : null;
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
      const span = { first, from: fromIn.value, until: toIn.value };
      if (!owner) {
        if (mode === 'while' && !(span.from && span.until >= span.from && span.until <= addDays(span.from, COVER_MAX_DAYS - 1))) throw new Error('Pick dates from today on, up to 3 months.');
        if (mode === 'while' && !turnsOf(full, from, span.from < today ? today : span.from, span.until).length) throw new Error('You have no turns on those days.');
        await sendFamAsk({ item: full.id, title: full.item.title, to: p.aid, how: mode, start: mode === 'one' ? first : mode === 'while' ? (span.from < today ? today : span.from) : today, end: mode === 'while' ? span.until : null });
        sheet.close();
        toast(`Sent to an owner to approve. It stays yours until then.`);
        return;
      }
      const r = await applyHandOff(full, from, p, mode, span);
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
    const tw = turnWord(from);
    hint.textContent = (mode === 'one' ? `${fmtDateShort(first)} is ${tw} turn. They do it, and the turns carry on as before.`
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
    title: 'Hand off',
    content: h('div.handoff',
      h('p', h('strong', full.item.title)),
      owner && from !== m.me ? h('p.field-hint.handoff-from', `${nameOf(from)}’s part`) : null,
      how ? h('div.field', h('label.field-label', { for: 'handoff-how' }, 'For how long'), how, dates) : null,
      hint, list, status),
  });
}
