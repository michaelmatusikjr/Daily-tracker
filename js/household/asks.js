// Request rows.
import * as S from '../sync.js';
import { ASK_RE, ANS_RE, MADE_RE, DID_RE, AWAY_RE, AWAY_BY_RE, FASK_RE, FANS_RE, HOFF_RE, WK_RE, normHead, normAnswer, normMade, normDid, normAway, normFask, normFans, normHoff, normWk } from '../askRules.js';
export { askPlanted, buildAsks, buildDid, buildAway, buildFasks, buildHoffs, buildWk, isAskKey } from '../askRules.js';

/** { ok, v } like famNorm. The task is checked with the import normalizers, under the request's id. */
export function askNorm(k, v, sv) {
  if (v === null) return { ok: true, v: null };
  let m;
  if ((m = ASK_RE.exec(k))) {
    const head = normHead(v);
    if (!head || !v.task || typeof v.task !== 'object') return { ok: false };
    const r = S.validateValue({ kind: 'task', id: m[2] }, { ...v.task, id: m[2] }, sv);
    if (!r.ok || !r.v) return { ok: false };
    return { ok: true, v: { ...head, task: r.v } };
  }
  if (ANS_RE.test(k)) { const a = normAnswer(v); return a ? { ok: true, v: a } : { ok: false }; }
  if (MADE_RE.test(k)) { const a = normMade(v); return a ? { ok: true, v: a } : { ok: false }; }
  if (DID_RE.test(k)) { const a = normDid(v); return a ? { ok: true, v: a } : { ok: false }; }
  if (AWAY_RE.test(k) || AWAY_BY_RE.test(k)) { const a = normAway(v); return a ? { ok: true, v: a } : { ok: false }; }
  if ((m = FASK_RE.exec(k))) {
    const a = normFask(v);
    if (!a) return { ok: false };
    // The task as asked: the person asked can't see an item in someone else's account.
    const r = v.task && typeof v.task === 'object' ? S.validateValue({ kind: 'task', id: m[2] }, { ...v.task, id: m[2] }, sv) : null;
    return { ok: true, v: { ...a, ...(r?.ok && r.v ? { task: r.v } : {}) } };
  }
  if (WK_RE.test(k)) { const a = normWk(v); return a ? { ok: true, v: a } : { ok: false }; }
  if (HOFF_RE.test(k)) { const a = normHoff(v); return a ? { ok: true, v: a } : { ok: false }; }
  if (FANS_RE.test(k)) { const a = normFans(v); return a ? { ok: true, v: a } : { ok: false }; }
  return { ok: false };
}
