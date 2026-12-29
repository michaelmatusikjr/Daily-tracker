// One day of a repeating task moved, pure (docs/logic-rules.md › One day moved).
import { addDays, fmtDateShort } from './dates.js';
import { isPerWeek, isRecurring, isTaskDone, lapsed, occursOn, rotationTurn } from './logic.js';
import { copyFields } from './lendPlan.js';

const ONCE = { type: 'none', days: [], interval: 2 };

export const movableDay = (t, k, today) => isRecurring(t) && !isPerWeek(t) && !t.archived && occursOn(t, k) && !isTaskDone(t, k) && !lapsed(t, k, today);

export const movedText = (title, k, date, today) => `Moved “${title}” from ${fmtDateShort(k)} to ${date === today ? 'today' : date === addDays(today, 1) ? 'tomorrow' : fmtDateShort(date)}`;

// Both halves at once: neither is ever saved without the other.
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

function keepTurns(f, who, rot, k) {
  const parts = [...(rot.prev || []), { from: rot.from, who }], next = addDays(k, 1);
  const i = parts.findLastIndex((p) => p.from <= k), part = parts[i], turn = part && rotationTurn(f, part.who, part, k);
  if (!turn || parts[i + 1]?.from === next) return { who, rot };
  const at = part.who.indexOf(turn);
  parts.splice(i + 1, 0, { from: next, who: [...part.who.slice(at + 1), ...part.who.slice(0, at + 1)] });
  const last = parts.pop();
  return { who: last.who, rot: { ...rot, from: last.from, prev: parts.slice(-6) } };
}

/** `value`: a household item as stored. `turn`: whose day it was. */
export function moveOneValue(value, { k, date, copyId, turn = null, now }) {
  const { kind, mode, who, rot, also, hh, followers, ...f } = value;
  const rest = { ...value, exceptions: [...new Set([...(f.exceptions || []), k])].sort().slice(-200) };
  const copy = { kind, mode, ...(who ? { who } : {}), ...(also ? { also } : {}), ...(hh ? { hh } : {}), ...(followers ? { followers } : {}), ...copyFields(f, value.id, [date], true), id: copyId, recur: { ...ONCE }, createdAt: now };
  if (mode !== 'rotate') return { rest, copy };
  Object.assign(rest, keepTurns(f, who, rot, k));
  Object.assign(copy, { mode: 'anyone', who: turn ? [turn] : who });
  if (turn && also !== 'all' && (hh || also)) copy.also = [...new Set([...who, ...(also || [])])].filter((a) => a !== turn);
  return { rest, copy };
}
