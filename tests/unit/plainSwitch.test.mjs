// The encryption switch (docs/sync/plain-switch.md): readable stand-in keys and how an encrypted space's rows become
// the readable records that replace them (js/sync/plainRows.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import * as C from '../../js/syncCrypto.js';
import { rewriteRows } from '../../js/sync/plainRows.js';

const DEV = 'd'.repeat(22), DEV2 = 'e'.repeat(22);
const keys = async () => C.dataKeys(webcrypto.getRandomValues(new Uint8Array(32)));
async function row(ek, rec, extra = {}) {
  const rid = await C.ridOf(ek.macKey, rec.k);
  return { rid, t: rec.t, dev: rec.dev, blob: await C.encryptRecord(ek.encKey, rid, rec), epoch: 0, ...extra };
}

test('readable keys: rids fit the server, records round-trip, kinds stay apart', async () => {
  const r = await C.ridOf(C.PLAIN, 'p1/task/a');
  assert.match(r, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(r, await C.ridOf(C.PLAIN, 'p1/task/a'), 'stable');
  assert.notEqual(r, await C.ridOf(C.PLAIN_PRIV, 'p1/task/a'), 'shared and private never share a rid');
  const rec = { k: 'p1/task/a', v: { title: 'Trash' }, t: 5, dev: DEV, sv: 20 };
  const blob = await C.encryptRecord(C.PLAIN, r, rec);
  assert.ok(blob.length >= 38 && /^[A-Za-z0-9_-]+$/.test(blob), 'a blob the server takes');
  assert.deepEqual(await C.decryptRecord(C.PLAIN, r, blob), rec);
  assert.equal(await C.decryptRecord(C.PLAIN, r, 'not-json'), null);
  assert.equal(await C.decryptRecord(C.PLAIN, r, C.b64u(new TextEncoder().encode('[1]'))), null, 'an object only');
  // An encrypted blob is not readable as plain, and the other way round.
  const k = await keys();
  const enc = await C.encryptRecord(k.encKey, r, rec);
  assert.equal(await C.decryptRecord(C.PLAIN, r, enc), null);
  assert.equal(await C.decryptRecord(k.encKey, r, blob), null);
});

test('rewriteRows: every row read once, newest copy per key kept, unreadable and older copies skipped', async () => {
  const k = await keys(), p = await keys();
  const a = await row(k, { k: 'p1/task/a', v: 1, t: 10, dev: DEV, sv: 20 });
  const b = await row(k, { k: 'p1/habit/b', v: { n: 'Run' }, t: 11, dev: DEV2, sv: 20 }, { writer: 'w'.repeat(22) });
  const bad = { ...(await row(k, { k: 'p1/task/c', v: 1, t: 12, dev: DEV })), t: 13 }; // its time doesn't match its record
  const forged = await row(await keys(), { k: 'p1/task/d', v: 1, t: 14, dev: DEV }); // not under this space's keys
  const priv = { ...(await row(p, { k: 'acct/registerKey', v: 'x'.repeat(32), t: 15, dev: DEV })), private: true };
  // Two copies of one key under two epochs: the newer one wins.
  const k1 = await keys();
  const oldE = await row(k, { k: 'p1/set/theme', v: 'dark', t: 20, dev: DEV });
  const newE = await row(k1, { k: 'p1/set/theme', v: 'light', t: 21, dev: DEV }, { epoch: 1 });
  const ring = { 0: k, 1: k1 };
  const out = await rewriteRows([a, b, bad, forged, priv, newE, oldE], (e) => ring[e] || null, { pEnc: p.encKey, pMac: p.macKey });
  assert.notEqual(out, 'wait');
  assert.deepEqual(out.skip.sort(), [bad.rid, forged.rid, oldE.rid].sort());
  assert.equal(out.records.length, 4);
  const byFrom = new Map(out.records.map((r) => [r.from, r]));
  for (const src of [a, b, priv, newE]) {
    const r = byFrom.get(src.rid);
    assert.ok(r, 'named by its row');
    assert.equal(r.t, src.t); assert.equal(r.dev, src.dev);
    assert.equal(!!r.private, !!src.private);
    const key = src.private ? C.PLAIN_PRIV : C.PLAIN;
    const rec = await C.decryptRecord(key, r.rid, r.blob);
    assert.equal(r.rid, await C.ridOf(key, rec.k));
    assert.equal(rec.t, src.t);
  }
  assert.deepEqual(await C.decryptRecord(C.PLAIN, byFrom.get(b.rid).rid, byFrom.get(b.rid).blob), { k: 'p1/habit/b', v: { n: 'Run' }, t: 11, dev: DEV2, sv: 20 }, 'the JSON exactly');
  assert.equal((await C.decryptRecord(C.PLAIN, byFrom.get(newE.rid).rid, byFrom.get(newE.rid).blob)).v, 'light');
});

test('rewriteRows waits when a key is missing here', async () => {
  const k = await keys(), p = await keys();
  const a = await row(k, { k: 'p1/task/a', v: 1, t: 10, dev: DEV });
  const e2 = await row(await keys(), { k: 'p1/task/b', v: 1, t: 10, dev: DEV }, { epoch: 2 });
  const priv = { ...(await row(p, { k: 'acct/hhTrust', v: {}, t: 15, dev: DEV })), private: true };
  assert.equal(await rewriteRows([a, e2], (e) => (e === 0 ? k : null)), 'wait', 'an epoch this device lacks');
  assert.equal(await rewriteRows([a, priv], () => k, null), 'wait', 'private rows without the private keys');
  assert.deepEqual((await rewriteRows([], () => k)).records, [], 'an empty space');
});
