// Where the latest edit alone would lose something: counts tapped on two devices, and fields an older app drops (docs/sync/records.md › Merged fields).
import { hashOf } from '../store/hash.js';
import { toKey } from '../dates.js';
import { COUNT_MAX, archiveIn, habitAt, ruleChanged, rulesBefore } from '../habitRules.js';

const LOG_RE = /^[^/]+\/log\//;
/** The number a log record was synced with, from its hash; undefined if it can't be told. */
function numberOf(hash, near = 0) {
  if (hash === null) return 0;
  for (let d = 0; d <= COUNT_MAX; d++) for (const n of d ? [near - d, near + d] : [near]) if (n > 0 && n <= COUNT_MAX && hashOf(n) === hash) return n;
  return undefined;
}
/** The synced count a pending edit started from, kept as the shadow entry's fifth value. `e`: the entry before the edit. */
export function withBase(k, entry, e, v = 0) {
  if (!LOG_RE.test(k)) return entry;
  const base = !e ? 0 : e[3] === 1 ? e[4] : numberOf(e[0], v || 0);
  return Number.isInteger(base) ? [...entry.slice(0, 4), base] : entry;
}

/** Remote count records over a count tapped here meanwhile: both sets of taps. Up to the goal, or what either device had. */
export function mergeCounts(recs, data, sh, dev, nextT) {
  return recs.map((r) => {
    const e = sh[r.k], hb = r.p.kind === 'log' && data.habits.find((x) => x.id === r.p.id);
    if (!hb || !e || e[3] !== 1 || e[4] === undefined || r.dev === dev) return r;
    const { goal } = habitAt(hb, r.p.date), theirs = r.v || 0, mine = data.logs[r.p.id]?.[r.p.date] || 0;
    if (!['count', 'none'].includes(goal?.type) || hb.bible || !Number.isInteger(theirs)) return r;
    const sum = Math.max(0, theirs + mine - e[4]);
    const v = goal.type === 'none' ? Math.min(sum, COUNT_MAX) : Math.min(sum, Math.max(goal.target || 1, mine, theirs));
    return v === theirs && (r.t > e[1] || (r.t === e[1] && r.dev > e[2])) ? r : { ...r, v: v || null, t: nextT([null, Math.max(r.t, e[1])]), dev, base: theirs };
  });
}

/** A habit record from an app before 4.30 has no `was` and `off`: they are kept, and brought up to date with what it changed. */
export function healHabit(local, v, t) {
  if (!local || !v) return v;
  const day = toKey(new Date(t)), out = { ...v };
  if (!v.was && (local.was || ruleChanged(local, v))) { const was = rulesBefore(local, v, day) || []; if (was.length || local.was) out.was = was; }
  if (!v.off && (local.off || (v.archived && !local.archived))) {
    out.off = JSON.parse(JSON.stringify(local.off || []));
    if (!!v.archived !== !!out.off.some((r) => !r.to) && !(v.archived && local.archived)) archiveIn(out, !!v.archived, day);
  }
  if (!v.paused && local.paused) out.paused = JSON.parse(JSON.stringify(local.paused));
  return out;
}
/** A task record from an app before 4.30 has no `series`: it stays one of its parts. */
export const healTask = (local, v) => (local?.series && v && !v.series && (v.recur?.type || 'none') !== 'none' ? { ...v, series: local.series } : v);
const kept = (x) => JSON.stringify([x?.was, x?.off, x?.paused, x?.series]);
export const healed = (rec, v) => ['habit', 'task'].includes(rec.p.kind) && kept(rec.v) !== kept(v);
