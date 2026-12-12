// One-time code (2.9.0, docs/sync/plain-switch.md): the encryption switch. A device rewrites one space's encrypted rows as
// readable ones, in one server transaction (POST /api/sync/convert). Remove in the cleanup release, once every account
// and household space shows plain_at on the server.
import { readState } from './state.js';
import { authed } from './api.js';
import { epochKeysOf } from './shadows.js';
import { checkAlive } from './cycle.js';
import { rewriteRows } from './plainRows.js';

const tried = new Map(); // space → last attempt that failed (ms): at most one try every 10 minutes after a failure
const WAIT_MS = 10 * 60000;

/**
 * Reads every row of the space (rewriteRows) and sends them back readable. Returns 'done', 'already', or 'wait' (a key is
 * missing here: another try later). `keysFor(epoch)`: the keys of that epoch, or null. `priv`: { pEnc, pMac } (own account).
 */
export async function rewriteSpace({ space = null, keysFor, priv = null, alive = () => {} }) {
  const q = space ? `space=${encodeURIComponent(space)}&` : '';
  const rows = [];
  let seq = 0;
  for (let page = 0; page < 10000; page++) {
    const r = await authed('GET', `/api/sync/pull?${q}since=${seq}&limit=1000&epochs=1&plain=1`);
    alive();
    if (r.plain === true) return 'already';
    if (r.plain !== false) return 'wait'; // a server before the switch
    if (Array.isArray(r.records)) rows.push(...r.records);
    if (!Number.isSafeInteger(r.seq) || r.seq < seq) throw new Error('Bad answer from the server');
    seq = r.seq;
    if (!r.more) break;
  }
  const built = await rewriteRows(rows, keysFor, priv);
  if (built === 'wait') return 'wait';
  const { records, skip } = built;
  alive();
  try {
    await authed('POST', `/api/sync/convert${space ? `?space=${encodeURIComponent(space)}` : ''}`, { seq, records, skip });
  } catch (e) {
    if (e?.status === 409 && e.code === 'PLAIN') return 'already';
    throw e;
  }
  return 'done';
}

/** Whether a space may be tried now (after a failure, once every 10 minutes). */
export function mayTry(space) { const t = tried.get(space); return !t || Date.now() - t > WAIT_MS; }
export function noteTry(space, ok) { if (ok) tried.delete(space); else tried.set(space, Date.now()); }

/** The own account, at the end of a sync cycle on a server that can switch it. */
export async function switchOwn(my, token, keys) {
  const id = readState().accountId;
  if (!id || !keys?.pEnc || !keys?.pMac || !mayTry(id)) return null; // the private keys come at the next unlock
  let res = null;
  try {
    res = await rewriteSpace({ keysFor: (e) => epochKeysOf(keys, e), priv: keys, alive: () => checkAlive(my, token) });
  } finally { noteTry(id, res === 'done' || res === 'already'); }
  return res;
}
