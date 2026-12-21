// Owners hand a household task from one person to another: the whole task, or turns.
import { h, openSheet, toast } from './ui.js';
import * as F from './family.js';
import { personAvatar } from './assignUi.js';
import { todayKey, fmtDateShort, addDays } from './dates.js';
import { COVER_MAX_DAYS } from './askRules.js';
import { occursOn } from './logic.js';
import { notice } from './asks.js';

const nameOf = (aid) => F.personOf(aid)?.name || 'Someone';
const spanText = (a, b) => (a === b ? fmtDateShort(a) : `${fmtDateShort(a)} to ${fmtDateShort(b)}`);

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
    list.replaceChildren(...(people.length ? people.map((p) => h('button.task.assign-row.handoff-person', { type: 'button', onclick: pick(p), dataset: { aid: p.aid } }, personAvatar(p, 36), h('span.assign-name', p.name))) : [h('p.field-hint', mode === 'all' && rot ? 'Everyone else already takes turns. Pick Just this turn, Trade turns or For a while.' : 'Everyone else already has it.')]));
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
