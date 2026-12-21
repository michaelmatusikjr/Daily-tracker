// I'm away: my tasks on those days and their choices.
import { addDays } from './dates.js';
import { occursOn } from './logic.js';
import { coverDays } from './askRules.js';

const once = (t) => !t.recur || t.recur.type === 'none';

/** Take turns: the next person in the order after `aid` who still takes turns. */
export function nextTurn(it, aid) {
  const order = (it.order || it.who).filter((a) => it.who.includes(a));
  const at = order.indexOf(aid);
  return at < 0 || order.length < 2 ? null : order[(at + 1) % order.length];
}

/** A household task's days between a and b that are `aid`'s (their turn, or theirs alone). */
export function famDays(m, it, aid, a, b, turnOf) {
  const out = [];
  if (it.kind !== 'task' || !it.who.includes(aid) || (it.mode !== 'rotate' && it.who.length !== 1)) return out;
  for (let d = a; d <= b && out.length < 92; d = addDays(d, 1)) if (occursOn(it.fields, d) && (it.mode !== 'rotate' || turnOf(m, it, d) === aid)) out.push(d);
  return out;
}

/**
 * Rows: { id, fam, title, days, opts, def }. opts: skip | move | grab | give:<aid> | ask | leave.
 * Personal: a one-time task moves, a repeating one skips; it can go up for grabs or to someone (canHand).
 * Household (take turns, or theirs alone): owners skip or give a turn (to someone who takes turns); members ask an owner.
 */
export function awayRows({ tasks, m, me, owner, start, end, others, canHand, turnOf }) {
  const rows = [];
  const give = others.map((p) => `give:${p.aid}`);
  for (const t of tasks) {
    if (t.archived || t.earlyOf || t.lateOf) continue;
    const days = once(t) ? (!t.done && t.date >= start && t.date <= end ? [t.date] : []) : coverDays(t, start, end);
    if (!days.length) continue;
    const hand = others.length && canHand(t) ? ['grab', ...give, ...(owner ? [] : ['ask'])] : [];
    const first = once(t) ? 'move' : 'skip';
    rows.push({ id: t.id, fam: false, title: t.title, days, opts: [first, ...hand, 'leave'], def: first, task: t });
  }
  for (const it of m?.items?.values() || []) {
    const days = famDays(m, it, me, start, end, turnOf);
    if (!days.length) continue;
    const rot = it.mode === 'rotate';
    const opts = owner ? ['skip', ...(rot ? give.filter((g) => it.who.includes(g.slice(5))) : []), 'leave'] : ['ask', 'leave'];
    rows.push({ id: it.id, fam: true, rot, title: it.fields.title, days, opts, def: opts[0] });
  }
  return rows;
}

/** The "For all" choice applied to one row: that option where the row has it, else the row's default. */
export function pickFor(row, all) {
  if (all === 'skip') return row.def;
  return row.opts.includes(all) ? all : row.def;
}
