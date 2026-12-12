// One-time code (2.9.0, docs/sync/plain-switch.md; removed with js/sync/plainSwitch.js): an encrypted space's rows as
// the readable records that replace them.
import * as C from '../syncCrypto.js';

const newer = (a, b) => a.t > b.t || (a.t === b.t && a.dev > b.dev);

/**
 * Each row read with the keys of its epoch (private rows with `priv`), checked as on any pull (rid, t, dev). Each record
 * keeps its JSON exactly (k, v, t, dev, sv) and its row's time, device and kind; the server keeps its writer. A row that
 * fails its checks under keys this device holds (unreadable everywhere already) and older copies of the same key go in
 * `skip`: they stay only in the server's fallback table. 'wait': a key is missing here, nothing is sent.
 */
export async function rewriteRows(rows, keysFor, priv = null) {
  const best = new Map(), skip = [];
  for (const row of rows) {
    if (!row || typeof row.rid !== 'string' || typeof row.blob !== 'string') continue;
    const isPriv = row.private === true;
    const ek = isPriv ? (priv?.pEnc && priv?.pMac ? { encKey: priv.pEnc, macKey: priv.pMac } : null) : await keysFor(Number.isSafeInteger(row.epoch) ? row.epoch : 0);
    if (!ek?.encKey || !ek?.macKey) return 'wait';
    let rec = await C.decryptRecord(ek.encKey, row.rid, row.blob);
    if (rec && (typeof rec.k !== 'string' || rec.t !== row.t || rec.dev !== row.dev || (await C.ridOf(ek.macKey, rec.k)) !== row.rid)) rec = null;
    if (!rec) { console.warn('Encryption switch: a row that could not be read stays only in the server’s fallback copy'); skip.push(row.rid); continue; }
    const id = (isPriv ? 'q|' : 'p|') + rec.k;
    const cur = best.get(id);
    if (cur && !newer(row, cur.row)) { skip.push(row.rid); continue; }
    if (cur) skip.push(cur.row.rid);
    best.set(id, { row, rec, isPriv });
  }
  const records = [];
  for (const { row, rec, isPriv } of best.values()) {
    const key = isPriv ? C.PLAIN_PRIV : C.PLAIN;
    const rid = await C.ridOf(key, rec.k);
    records.push({ rid, t: row.t, dev: row.dev, blob: await C.encryptRecord(key, rid, rec), ...(isPriv ? { private: true } : {}), from: row.rid });
  }
  return { records, skip };
}
