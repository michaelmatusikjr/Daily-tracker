// I'm away: my tasks on those days and their choices.
import { addDays } from './dates.js';
import { habitPaused, isNoGoal, isScheduled, occursOn } from './logic.js';
import { coverDays } from './askRules.js';

const once = (t) => !t.recur || t.recur.type === 'none';

export function nextTurn(it, aid) {
  const order = (it.order || it.who).filter((a) => it.who.includes(a));
  const at = order.indexOf(aid);
  return at < 0 || order.length < 2 ? null : order[(at + 1) % order.length];
}

export function famDays(m, it, aid, a, b, turnOf, share = false) {
  const out = [];
  if (it.kind !== 'task' || (it.mode !== 'rotate' && !it.who.includes(aid)) || (it.mode !== 'rotate' && it.who.length !== 1 && !(share && it.mode === 'everyone'))) return out;
  for (let d = a; d <= b && out.length < 92; d = addDays(d, 1)) if (occursOn(it.fields, d) && (it.mode !== 'rotate' || turnOf(m, it, d) === aid)) out.push(d);
  return out;
}

/** opts: skip | move | grab | give:<aid> | ask | leave (they still do it). Nobody approves a grab, so members ask an owner instead. */
export function awayRows({ tasks, m, me, owner, start, end, others, canHand, turnOf }) {
  const rows = [];
  const give = others.map((p) => `give:${p.aid}`);
  for (const t of tasks) {
    if (t.archived || t.earlyOf || t.lateOf) continue;
    const days = once(t) ? (!t.done && t.date >= start && t.date <= end ? [t.date] : []) : coverDays(t, start, end);
    if (!days.length) continue;
    const hand = others.length && canHand(t) ? [...(owner ? ['grab'] : []), ...give, ...(owner ? [] : ['ask'])] : [];
    const first = once(t) ? 'move' : 'skip';
    rows.push({ id: t.id, fam: false, title: t.title, days, opts: [first, ...hand, 'leave'], def: first, task: t });
  }
  for (const it of m?.items?.values() || []) {
    const share = it.mode === 'everyone' && it.who.length > 1, days = famDays(m, it, me, start, end, turnOf, share);
    if (!days.length) continue;
    if (share) { rows.push({ id: it.id, fam: true, share, title: it.fields.title, days, opts: ['skip', 'leave'], def: 'skip' }); continue; }
    const rot = it.mode === 'rotate';
    const opts = owner ? [...(it.who.includes(me) ? ['skip'] : []), ...(rot ? give : []), 'leave'] : ['ask', 'leave'];
    rows.push({ id: it.id, fam: true, rot, title: it.fields.title, days, opts, def: opts.includes('skip') || !owner ? opts[0] : 'leave' });
  }
  return rows;
}

export function pickFor(row, all) {
  if (all === 'skip') return row.def;
  return row.opts.includes(all) ? all : row.def;
}

export function restChoices(rows) {
  const has = (o) => rows.some((r) => r.opts.includes(o) || (o === 'skip' && r.opts.includes('move')));
  return [...new Set(['grab', ...rows.flatMap((r) => r.opts.filter((o) => o.startsWith('give:'))), 'ask', 'skip'])].filter(has);
}
/** left: rows that can't take the answer, to be asked about again. */
export function takeChoice(rows, choice) {
  const done = [], left = [];
  for (const r of rows) {
    const pick = choice === 'skip' && r.opts.includes('move') ? 'move' : choice;
    if (r.opts.includes(pick)) done.push({ ...r, pick }); else left.push(r);
  }
  return { done, left };
}

/** All start paused; while already away (`now`), as they are. */
export function awayHabits(habits, start, end, now = false) {
  const days = [];
  for (let d = start; d <= end && days.length < 7; d = addDays(d, 1)) days.push(d);
  return habits.filter((x) => !x.archived && !isNoGoal(x) && days.some((d) => isScheduled(x, d))).sort((x, y) => x.order - y.order)
    .map((x) => ({ id: x.id, name: x.name, item: x, pause: !now || habitPaused(x, start) }));
}
