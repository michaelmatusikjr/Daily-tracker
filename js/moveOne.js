// One day of a repeating task moved, pure (docs/logic-rules.md › One day moved).
import { addDays, fmtDateShort } from './dates.js';
import { isPerWeek, isRecurring, isTaskDone, lapsed, lastOccurrence, occursOn, rotationTurn } from './logic.js';
import { copyFields } from './lendPlan.js';

const MAX_WHO = 12, MAX_PREV = 6; // as famNorm
const ONCE = { type: 'none', days: [], interval: 2 };

export const movableDay = (t, k, today) => isRecurring(t) && !isPerWeek(t) && !t.archived && occursOn(t, k) && !isTaskDone(t, k) && !lapsed(t, k, today);

export const movedText = (title, k, date, today) => `Moved “${title}” from ${fmtDateShort(k)} to ${date === today ? 'today' : date === addDays(today, 1) ? 'tomorrow' : fmtDateShort(date)}`;

export function moveOneIn(s, id, k, date, copyId, now) {
  const t = s.tasks.find((x) => x.id === id);
  if (!t) return false;
  const copy = copyFields(JSON.parse(JSON.stringify(t)), id, [date], true);
  for (const f of ['doneAt', 'completedAt', 'missedDates', 'fixedDay', 'todayOrder', 'earlyOf', 'lateOf', 'doneOn', 'archivedOn']) delete copy[f];
  s.tasks.push({ ...copy, id: copyId, recur: { ...ONCE }, done: false, doneDates: {}, exceptions: [], createdAt: now, updatedAt: now, order: (t.order || 0) + 0.5 });
  t.exceptions = [...(t.exceptions || []), k];
  t.updatedAt = now;
  return true;
}
// Only what the move did: a change synced meanwhile stays.
export function undoMoveIn(s, id, k, copyId, now) {
  s.tasks = s.tasks.filter((x) => x.id !== copyId);
  const t = s.tasks.find((x) => x.id === id);
  if (t) { t.exceptions = (t.exceptions || []).filter((d) => d !== k); t.updatedAt = now; }
}

function hasDay(f, from, until) {
  for (let d = from; d < until; d = addDays(d, 1)) if (occursOn(f, d)) return true;
  return false;
}
// null: no room left for the turns of a day still open.
function keepTurns(f, who, rot, k, today) {
  const parts = [...(rot.prev || []), { from: rot.from, who }], next = addDays(k, 1);
  const i = parts.findLastIndex((p) => p.from <= k), part = parts[i], turn = part && rotationTurn(f, part.who, part, k);
  if (!turn || parts[i + 1]?.from === next) return { who, rot };
  const at = part.who.indexOf(turn);
  parts.splice(i + 1, 0, { from: next, who: [...part.who.slice(at + 1), ...part.who.slice(0, at + 1)] });
  const used = parts.filter((p, j) => j === parts.length - 1 || hasDay(f, p.from, parts[j + 1].from)), last = used.pop(), prev = used.slice(-MAX_PREV);
  const oldest = lastOccurrence(f, addDays(today, -1)) || today;
  if (used.length > MAX_PREV && prev[0].from > oldest) return null;
  return { who: last.who, rot: { ...rot, from: last.from, prev } };
}

/** `value`: as stored. `turn`: whose day it was. Null: see keepTurns. */
export function moveOneValue(value, { k, date, copyId, turn = null, now, today }) {
  const { kind, mode, who, rot, also, hh, followers, ...f } = value;
  const rest = { ...value, exceptions: [...new Set([...(f.exceptions || []), k])].sort().slice(-200) };
  const copy = { kind, mode, ...(who ? { who } : {}), ...(also ? { also } : {}), ...(hh ? { hh } : {}), ...(followers ? { followers } : {}), ...copyFields(f, value.id, [date], true), id: copyId, recur: { ...ONCE }, createdAt: now };
  if (mode !== 'rotate') return { rest, copy };
  const kept = keepTurns({ ...f, exceptions: rest.exceptions }, who, rot, k, today);
  if (!kept) return null;
  Object.assign(rest, kept);
  Object.assign(copy, { mode: 'anyone', who: turn ? [turn] : who });
  if (turn && also !== 'all' && (hh || also)) copy.also = [...new Set([...who, ...(also || [])])].filter((a) => a !== turn).slice(0, MAX_WHO);
  return { rest, copy };
}
// Edits made since the move stay.
export function undoMoveValue(now, { before, after, k }) {
  const same = JSON.stringify([now.who, now.rot]) === JSON.stringify([after.who, after.rot]);
  const out = { ...now, ...(same && before.rot ? { who: before.who, rot: before.rot } : {}), exceptions: (now.exceptions || []).filter((d) => d !== k) };
  if (!out.exceptions.length) delete out.exceptions;
  return out;
}
