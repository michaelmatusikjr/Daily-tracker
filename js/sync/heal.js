// Fields an older app drops from a record it writes (docs/sync/records.md › Merged fields).
import { toKey } from '../dates.js';
import { archiveIn, ruleChanged, rulesBefore } from '../habitRules.js';

const copy = (v) => JSON.parse(JSON.stringify(v));
/** An app before 4.30 drops `was` and `off`, before 4.32 `paused`: they are kept. */
export function healHabit(local, v, t) {
  if (!local || !v) return v;
  const day = toKey(new Date(t)), out = { ...v };
  if (!v.was && (local.was || ruleChanged(local, v))) { const was = rulesBefore(local, v, day) || []; if (was.length || local.was) out.was = was; }
  if (!v.off && (local.off || (v.archived && !local.archived))) {
    out.off = copy(local.off || []);
    if (!!v.archived !== !!out.off.some((r) => !r.to) && !(v.archived && local.archived)) archiveIn(out, !!v.archived, day);
  }
  if (!v.paused && local.paused) out.paused = copy(local.paused);
  return out;
}
/** An app before 4.30 drops `series`: it stays one of its parts. */
export const healTask = (local, v) => (local?.series && v && !v.series && (v.recur?.type || 'none') !== 'none' ? { ...v, series: local.series } : v);
const kept = (x) => JSON.stringify([x?.was, x?.off, x?.paused, x?.series]);
export const healed = (rec, v) => ['habit', 'task'].includes(rec.p.kind) && kept(rec.v) !== kept(v);
