// Every time a task was assigned and what came of it, pure. Rules and words: docs/task-history.md.
import { addDays, startOfWeek, toKey } from './dates.js';
import { isPerWeek, isRecurring, isTaskDone, isTaskMissed, lapsed, occursOn, perWeekTimes, tasksOn } from './logic.js';
import { seriesOf } from './taskEdit.js';
import { coverOf, turnOf } from './turns.js';

const min = (a, b) => (a < b ? a : b), max = (a, b) => (a > b ? a : b);
// Copies of one day from before they kept `coverOf`: same name, and the repeat has days taken out.
function linkCopies(tasks, idOf) {
  const by = new Map(tasks.filter((t) => isRecurring(t) && !isPerWeek(t) && t.exceptions?.length).map((t) => [t.title, idOf(t)]));
  return (t) => t.coverOf || (!isRecurring(t) && !t.lateOf && !t.earlyOf && by.get(t.title)) || null;
}
const dayAt = (at, k) => (at > 1e12 ? toKey(new Date(at)) : k);
/** Done, or not: a repeating task is missed once its next day has come; any other stays late until someone does it. */
const undone = (t, k, today) => (isTaskMissed(t, k) || (t.archived && k < today) || lapsed(t, k, today) ? 'missed' : k < today ? 'open' : 'todo');

/**
 * Rows: { key (the task over all its changes), id, k (the day it was assigned), title, item, st, to (whose it was, null: anyone's),
 * by (who did it), from (who handed it over), at, day (when it was finished), hh, open: { id, k } }.
 */
export function ownRows(st, aid, from, to, today) {
  const rows = [], tracks = [], byId = new Map(st.tasks.map((t) => [t.id, t])), linked = linkCopies(st.tasks, (t) => t.id);
  const add = (t, k, x) => {
    const src = t.lateOf || t.earlyOf, of = (src && byId.get(src.id)) || t, cover = linked(of), orig = byId.get(cover);
    if (x.st === 'todo') return;
    rows.push({ key: orig ? seriesOf(orig) : cover || (src && of === t ? src.id : seriesOf(of)), id: of.id, k, title: t.title, item: of, rec: isRecurring(of) || !!src || !!cover, to: aid, by: [], from: of.forWho && of.forWho !== aid ? of.forWho : null, at: 0, day: k, hh: false, own: aid, open: { id: t.id, k: t.lateOf ? t.date : k }, ...x });
  };
  const did = (t, k, at, day) => ({ st: day > k ? 'late' : 'done', by: [aid], at: at || 0, day });
  for (const t of st.tasks) {
    if (isRecurring(t)) continue;
    const k = (t.lateOf || t.earlyOf)?.date || t.date, day = t.doneOn || t.date;
    if (k < from || k > to) continue;
    if (t.done) { if (!(t.clearedBefore && day < t.clearedBefore)) add(t, k, did(t, k, t.completedAt, day)); } else if (k <= today && !t.archived) add(t, k, { st: undone(t, k, today) });
  }
  for (let k = from; k <= to && k <= today; k = addDays(k, 1)) {
    for (const t of tasksOn(st, k)) {
      if (!isRecurring(t)) continue;
      if (isTaskDone(t, k)) add(t, k, did(t, k, t.doneAt?.[k], k)); else if (!isPerWeek(t)) add(t, k, { st: undone(t, k, today) });
    }
  }
  for (const t of st.tasks) {
    if (!isPerWeek(t)) continue;
    const days = new Map();
    for (const k of Object.keys(t.doneDates || {})) if (t.doneDates[k] && !(t.clearedBefore && k < t.clearedBefore)) days.set(k, [{ by: aid, at: t.doneAt?.[k] || 0 }]);
    tracks.push({ key: seriesOf(byId.get(t.coverOf) || t), to: aid, each: true, t, days, hh: false, own: aid });
  }
  return { rows, tracks };
}

/** The household's tasks this phone may show. `fx`: { hist, whoOn, isHousehold, seriesOf } from family.js. */
export function houseRows(m, fx, from, to, today) {
  const rows = [], tracks = [], done = new Map(), owner = m.role === 'owner', linked = linkCopies([...m.items.values()].filter((it) => it.kind === 'task').map((it) => ({ ...it.fields, id: it.id })), (t) => t.id);
  const doer = (r) => (r.by && r.by !== r.aid ? r.by : r.aid);
  for (const r of fx.hist) { if (!done.has(r.id)) done.set(r.id, new Map()); const d = done.get(r.id); if (!d.has(r.k)) d.set(r.k, []); d.get(r.k).push(r); }
  const add = (it, k, whose, list, x = {}) => {
    const f = it.fields, cover = linked(f), first = list.length ? list.reduce((a, b) => (b.at && b.at < a.at ? b : a)) : null, day = first ? first.day || dayAt(first.at, k) : k, week = isPerWeek(f);
    const st = !first ? undone(f, k, today) : !week && day > k ? 'late' : 'done';
    if (st === 'todo' || (week && !first)) return;
    rows.push({ key: fx.seriesOf(cover || it.id), id: it.id, k, title: f.title, item: f, rec: isRecurring(f) || !!cover, to: whose, by: [...new Set(list.map(doer))], from: null, at: first?.at || 0, day, st, hh: true, open: { id: it.id, k }, ...x });
  };
  for (const it of m.items.values()) {
    if (it.kind !== 'task') continue;
    const f = it.fields, given = !owner && !it.who.includes(m.me) && !fx.isHousehold(it), mine = done.get(it.id) || new Map();
    if (given && it.mode !== 'rotate') continue; // members see others' tasks only where the app shows them anyway
    const days = new Set([...mine.keys()].filter((k) => k >= from && k <= to));
    for (let k = max(from, f.date); k <= to && k <= today && (isRecurring(f) || k === f.date); k = addDays(k, 1)) if (occursOn(f, k)) days.add(k);
    for (const k of days) {
      const list = mine.get(k) || [];
      if (it.mode === 'everyone') { for (const a of new Set([...fx.whoOn(m, it, k), ...list.map((r) => r.aid)])) add(it, k, a, list.filter((r) => r.aid === a), { each: true }); continue; }
      if (it.mode !== 'rotate') { add(it, k, it.who.length === 1 ? it.who[0] : null, list, { any: it.who.length > 1 }); continue; }
      const turn = turnOf(m, it, k);
      if (turn && !(given && turn !== m.me)) add(it, k, turn, list, { turn: true, from: coverOf(m, it, k) });
    }
    if (!isPerWeek(f) || given) continue;
    for (const a of it.mode === 'everyone' ? it.who : [null]) {
      const d = new Map([...mine].map(([k, l]) => [k, l.filter((r) => !a || r.aid === a).map((r) => ({ by: doer(r), at: r.at }))]).filter(([, l]) => l.length));
      tracks.push({ key: fx.seriesOf(f.coverOf || it.id), to: a || (it.who.length === 1 ? it.who[0] : null), each: !!a, t: f, days: d, hh: true, id: it.id });
    }
  }
  for (const r of fx.hist) if (r.deleted && r.kind !== 'habit' && r.k >= from && r.k <= to) { const day = r.day || dayAt(r.at, r.k); rows.push({ key: `gone:${r.id}`, id: r.id, k: r.k, title: r.title, item: r.item || { title: r.title }, rec: false, to: r.turn || r.aid, by: [doer(r)], from: r.cov || null, at: r.at, day, st: day > r.k ? 'late' : 'done', hh: true, gone: true, open: null }); }
  return { rows, tracks };
}

/** What someone did of `me`'s own tasks after a yes: their phone holds the task, this one only knows that it was done. */
export const askedRows = (did, me, from, to, had) => did.filter((d) => d.for === me && d.by !== me && d.day >= from && d.day <= to && !had.has(`${d.task}|${d.day}`))
  .map((d) => ({ key: `did:${d.task}`, id: d.task, k: d.day, title: d.title || '', item: { title: d.title || '' }, rec: false, to: d.by, by: [d.by], from: me, at: d.at || 0, day: d.day, st: 'done', hh: false, open: null }));

const covers = (t, d) => d >= t.date && !(t.endsOn && d > t.endsOn) && !(t.clearedBefore && d < t.clearedBefore) && !(t.archived && (!t.archivedOn || d >= t.archivedOn));
/**
 * Weeks of times-a-week tasks that end in the range, and the one under way, newest first:
 * { key, from, to, n, times, days: [{ k, by, at }], who, st: hit, short, now or part }.
 */
export function weeksOf(tracks, from, to, today) {
  const groups = new Map(), out = [];
  for (const x of tracks) { const g = `${x.key} ${x.each ? x.to : ''}`; groups.set(g, [...(groups.get(g) || []), x]); }
  for (const parts of groups.values()) {
    const first = parts.reduce((a, x) => min(a, x.t.date), today), start = startOfWeek(max(from, first));
    for (let ws = start; ws <= min(to, today); ws = addDays(ws, 7)) {
      const we = addDays(ws, 6), now = we >= today;
      if (we > to && !(now && to >= today)) continue;
      const week = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(ws, i)), on = parts.filter((x) => week.some((d) => covers(x.t, d)));
      if (!on.length) continue;
      const own = on.filter((x) => !x.t.coverOf), last = (own.length ? own : on).reduce((a, x) => (x.t.date > a.t.date ? x : a)), times = perWeekTimes(last.t);
      const days = week.map((k) => {
        const did = parts.flatMap((x) => x.days.get(k) || []);
        return did.length || on.some((x) => x.t.alsoDone?.includes(k)) ? { k, by: [...new Set(did.map((d) => d.by))], at: did[0]?.at || 0 } : null;
      }).filter(Boolean);
      const ours = (d) => on.some((x) => covers(x.t, d) || x.t.lentDays?.includes(d)), free = week.filter((d) => days.some((x) => x.k === d) || on.some((x) => (covers(x.t, d) && !x.t.exceptions?.includes(d)) || x.t.lentDays?.includes(d)));
      const n = days.length, hit = n >= times, whole = ours(we) && free.length >= times;
      out.push({ key: last.key, id: last.t.id, title: last.t.title, item: last.t, from: ws, to: we, n, times, days, who: last.to, hh: last.hh, own: last.own, st: now ? 'now' : !ours(ws) ? 'part' : hit ? 'hit' : whole ? 'short' : 'part' });
    }
  }
  return out.sort((a, b) => b.from.localeCompare(a.from));
}
export const shortRows = (weeks) => weeks.filter((w) => w.st === 'short').map((w) => ({ key: w.key, id: w.id, k: w.to, title: w.title, item: w.item, rec: true, to: w.who, by: [], from: null, at: 0, day: w.to, st: 'missed', hh: w.hh, own: w.own, week: w, open: { id: w.id, k: w.to } }));

export const isTheirs = (x, aid) => !aid || x.to === aid || x.who === aid || !!x.by?.includes(aid) || !!x.days?.some((d) => d.by.includes(aid));
export const STATES = { all: () => true, missed: (r) => r.st === 'missed', late: (r) => r.st === 'late' || r.st === 'open', done: (r) => r.st === 'done' };
export const WEEK_STATES = { all: () => true, short: (w) => w.st === 'short', hit: (w) => w.st === 'hit' };
export const counts = (rows) => Object.fromEntries(Object.entries(STATES).map(([id, on]) => [id, rows.filter(on).length]));
export const weekCounts = (weeks) => Object.fromEntries(Object.entries(WEEK_STATES).map(([id, on]) => [id, weeks.filter((w) => on(w) && (id !== 'all' || w.st === 'hit' || w.st === 'short')).length]));

export function tally(g, aid = null) {
  const mine = (x) => !aid || x.by.includes(aid);
  if (!g.weekly) return { done: g.rows.filter((r) => r.by.length && mine(r)).length, missed: g.rows.filter((r) => r.st === 'missed' && (!aid || r.to === aid)).length };
  const w = weekCounts(g.weeks.filter((x) => !aid || x.who === aid)), days = g.weeks.flatMap((x) => x.days).filter(mine).length;
  return aid && !g.weeks.some((x) => x.who === aid) ? { times: days } : { done: w.hit, missed: w.short, weeks: true };
}

export const newest = (a, b) => b.k.localeCompare(a.k) || (b.at || 0) - (a.at || 0) || String(a.title).localeCompare(String(b.title));
export function byTask(rows, weeks) {
  const m = new Map(), of = (x) => m.get(x.key) || m.set(x.key, { key: x.key, rows: [], weeks: [] }).get(x.key), once = [];
  for (const w of weeks) of(w).weeks.push(w);
  for (const r of rows) { if (r.gone) continue; if (r.rec) of(r).rows.push(r); else once.push(r); }
  const out = [...m.values()].map((g) => {
    g.rows.sort(newest);
    const last = g.weeks[0] || g.rows.find((r) => isRecurring(r.item) && !r.item.coverOf) || g.rows[0], c = counts(g.rows), w = weekCounts(g.weeks);
    return { ...g, id: last.id, title: last.title, item: last.item, c, w, weekly: g.weeks.length > 0, missed: g.weeks.length ? w.short : c.missed };
  }).sort((a, b) => b.missed - a.missed || a.title.localeCompare(b.title));
  if (once.length) out.push({ key: 'once', once: true, title: 'One-time tasks', rows: once.sort(newest), weeks: [], c: counts(once), weekly: false, missed: counts(once).missed });
  return out;
}
