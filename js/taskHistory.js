// The task history for Stats and the Guide: whose data, the words for a row, and its card.
import { ctx } from './ctx.js';
import { getExternal, getState } from './store.js';
import { normalize } from './store/normalize.js';
import * as F from './family.js';
import * as HH from './household.js';
import { addDays, fmt, fmtDateShort, fmtTime, pad, rangeLabel, todayKey, weekdayLabels } from './dates.js';
import { isPerWeek, perWeekTimes, recurrenceLabel } from './logic.js';
import { firstDay } from './pulseLogic.js';
import { askedRows, houseRows, isTheirs, newest, ownRows, shortRows, weeksOf } from './taskLog.js';
import { withHouseHabits } from './houseHabits.js';
import { countOnce, dropTaken, foldBack, sharedTasks } from './sharedPast.js';

/** The household with someone else in it, unless another person's day is open. */
export const home = () => { const m = F.model(); return m && m.people.size > 1 && !getExternal() ? m : null; };
export const people = () => { const m = home(); return m ? [...m.people.values()].sort((a, b) => (b.me - a.me) || a.name.localeCompare(b.name)) : []; };
export const meId = () => getExternal()?.aid || F.model()?.me || 'me';
export const nameOf = (aid) => (aid === F.model()?.me ? 'You' : F.personOf(aid)?.name || 'Someone');

const FRESH_MS = 5000;
let others = null, loading = false; // aid → { st, pid }
/** Everyone else's own tasks and habits, as last synced to this phone. Owners only: nobody else has them. */
function loadOthers() {
  if (F.model()?.role !== 'owner' || loading || (others && Date.now() - others.at < FRESH_MS)) return;
  loading = true;
  HH.tabProfiles().catch(() => []).then((list) => {
    const map = new Map(), sig = JSON.stringify(list.map((p) => [p.aid, p.data?.tasks, p.data?.logs, p.data?.habits]));
    for (const p of list) { if (map.has(p.aid)) continue; try { map.set(p.aid, { pid: p.pid, st: normalize(JSON.parse(JSON.stringify(p.data))) }); } catch { /* an unreadable copy counts as none */ } }
    const same = others?.sig === sig;
    others = { at: Date.now(), map, sig };
    loading = false;
    if (!same) ctx.rerender();
  });
}
/** Another person's data: undefined while it loads, null when it isn't on this phone. */
export function personState(aid) {
  loadOthers();
  return others ? others.map.get(aid)?.st || null : undefined;
}
export function habitState(aid = null) {
  const me = meId();
  if (!aid || aid === me) return withHouseHabits(getState(), F.model(), me);
  const st = personState(aid);
  return st && withHouseHabits(st, F.model(), aid);
}

export function firstOf(today = todayKey()) {
  const m = F.model();
  let k = firstDay(getState(), today);
  if (home()) for (const p of people()) { const st = !p.me && others?.map.get(p.aid)?.st; if (st) k = firstDay(st, k); }
  if (m) for (const it of m.items.values()) if (it.kind === 'task' && it.fields.date < k) k = it.fields.date;
  if (m) for (const days of m.done.values()) for (const d of days.keys()) if (d < k) k = d;
  return k;
}
/** Every assigned time in the range, newest first. */
export function taskHistory(from, to, aid = null) {
  const m = F.model(), me = meId(), today = todayKey(), ex = getExternal(), parts = [];
  const own = (st, who) => parts.push({ ...foldBack(ownRows(st, who, from, to, today), st), shared: sharedTasks(st, m) });
  own(getState(), me);
  const out = { loading: false, missing: [] };
  if (home() && m.role === 'owner') {
    for (const p of people()) {
      if (p.me) continue;
      const st = personState(p.aid);
      if (st) own(st, p.aid); else if (st === undefined) out.loading = true; else out.missing.push(p.name);
    }
  }
  if (m) {
    const house = houseRows(m, { hist: F.history() || [], whoOn: F.whoOn, isHousehold: F.isHousehold, seriesOf: F.seriesOf }, from, to, today);
    for (const p of parts) countOnce(p, house, p.shared);
    parts.push(house);
  }
  const rows = dropTaken(parts.flatMap((x) => x.rows)), tracks = parts.flatMap((x) => x.tracks);
  if (m && !ex) rows.push(...askedRows(m.did || [], m.me, from, to, new Set(rows.map((r) => `${r.id}|${r.k}`))));
  const weeks = weeksOf(tracks, from, to, today), who = ex ? me : aid, on = (x) => isTheirs(x, who);
  return { ...out, rows: [...rows, ...shortRows(weeks)].filter(on).sort(newest), weeks: weeks.filter(on) };
}

const their = (aid, turn) => (nameOf(aid) === 'You' ? (turn ? 'Your turn' : 'Yours') : `${nameOf(aid)}’s${turn ? ' turn' : ''}`);
const list = (aids) => aids.map(nameOf).join(' and ');
/** Whose it was, and who did it when that was someone else. */
export function whoText(x) {
  if (x.week) return `${x.week.n} of ${x.week.times} that week${x.to ? ` · ${nameOf(x.to)}` : ''}`;
  const from = x.from && x.from !== x.to ? x.from : null;
  if (!x.by.length) return !x.to ? 'Nobody did it' : from ? `${nameOf(x.to)}, for ${nameOf(from) === 'You' ? 'you' : nameOf(from)}` : x.turn ? their(x.to, true) : nameOf(x.to);
  const whose = from || (x.to && !x.by.includes(x.to) ? x.to : null), did = list(x.by);
  return whose ? `${their(whose, x.turn)} · ${did === 'You' ? 'you' : did} did it` : did;
}
export const faceOf = (x) => x.by[0] || x.to || null;
export const dayName = (k) => fmt(k, { weekday: 'short', month: 'short', day: 'numeric' });
export const dayHead = (k, today = todayKey()) => (k === today ? 'Today' : k === addDays(today, -1) ? 'Yesterday' : dayName(k));
export function clockAt(at) {
  const d = new Date(at);
  return !(at > 1e12) || (!d.getHours() && !d.getMinutes() && !d.getSeconds()) ? '' : fmtTime(`${pad(d.getHours())}:${pad(d.getMinutes())}`, getState().settings.timeFormat);
}
export const stateText = (x) => (x.st === 'missed' ? 'Missed' : x.st === 'open' ? 'Late, still open' : x.st === 'late' ? `Done ${fmtDateShort(x.day)}` : clockAt(x.at) || 'Done');
export const weekName = (w) => (w.st === 'now' ? 'This week so far' : w.from.slice(0, 7) === w.to.slice(0, 7) ? `${fmtDateShort(w.from)} – ${Number(w.to.slice(8))}` : rangeLabel(w.from, w.to));
export function aboutText(g) {
  const f = g.item, often = isPerWeek(f) ? `${perWeekTimes(f)} times a week` : recurrenceLabel(f, weekdayLabels('short'));
  const id = g.id, it = F.itemById(F.latestOf(id));
  const who = !it ? null : it.mode === 'rotate' ? `Taking turns: ${it.who.map(nameOf).join(', ')}` : it.mode === 'everyone' ? `Each: ${it.who.map(nameOf).join(', ')}` : it.who.map(nameOf).join(' or ');
  const own = !it && home() && (g.rows[0]?.own || g.weeks[0]?.own);
  return [often, who || (own ? `${their(own)}${nameOf(own) === 'You' ? '' : ' own'}` : null)].filter(Boolean).join(' · ');
}

export function openHousehold(id, k) {
  const e = F.entryById(id, k) || F.entryById(F.latestOf(id));
  if (e) import('./familyDetails.js').then((m) => m.openFamilyDetails(e));
}
/** Opens the task a row is about on that day; null when there is nothing left to open. */
export function openerOf(x) {
  if (!x.open) return null;
  const { id, k } = x.open;
  if (x.hh) return F.entryById(id, k) || F.entryById(F.latestOf(id)) ? () => openHousehold(id, k) : null;
  if (x.own && x.own !== meId()) { const pid = others?.map.get(x.own)?.pid; return pid ? () => import('./theirTask.js').then((m) => m.openTheirTask({ aid: x.own, pid, id, k })) : null; }
  const t = getState().tasks.find((y) => y.id === id);
  if (!t) return null;
  return t.archived ? () => import('./archivedTasks.js').then((m) => m.openArchivedTask(id)) : () => import('./taskView.js').then((m) => m.openTaskView(id, k));
}
/** A week's card opens on its last day done, or the day it ended. */
export const weekRow = (w) => ({ ...w, by: [], open: { id: w.id, k: w.days.at(-1)?.k || (w.to > todayKey() ? todayKey() : w.to) } });
