// Readable sync records and household invite links (js/syncCrypto.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../../js/syncCrypto.js';

test('readable records: rids fit the server, records round-trip, kinds stay apart', async () => {
  const r = await C.ridOf(C.PLAIN, 'p1/task/a');
  assert.match(r, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(r, await C.ridOf(C.PLAIN, 'p1/task/a'), 'stable');
  assert.notEqual(r, await C.ridOf(C.PLAIN_PRIV, 'p1/task/a'), 'shared and private never share a rid');
  const rec = { k: 'p1/task/a', v: { title: 'Trash' }, t: 5, dev: 'd'.repeat(22), sv: 20 };
  const blob = await C.encryptRecord(C.PLAIN, r, rec);
  assert.ok(blob.length >= 38 && /^[A-Za-z0-9_-]+$/.test(blob), 'a blob the server takes');
  assert.deepEqual(await C.decryptRecord(C.PLAIN, r, blob), rec);
  assert.equal(await C.decryptRecord(C.PLAIN, r, 'not-json'), null);
  assert.equal(await C.decryptRecord(C.PLAIN, r, C.b64u(new TextEncoder().encode('[1]'))), null, 'an object only');
  assert.equal(await C.decryptRecord(C.PLAIN, r, C.b64u(C.randomBytes(40))), null, 'an old encrypted blob reads as nothing');
  await assert.rejects(() => C.ridOf({}, 'x'), 'no other keys');
});

test('rids match what 2.9 wrote', async () => {
  // SHA-256 of "daily-tracker/plain/p|a": the format the switch wrote and the server holds.
  const { createHash } = await import('node:crypto');
  const want = createHash('sha256').update('daily-tracker/plain/p|a').digest('base64url');
  assert.equal(await C.ridOf(C.PLAIN, 'a'), want);
});

test('invite links: 3.0 format, and links made before 3.0 still open', () => {
  const id = 'A'.repeat(22), secret = 'b'.repeat(43);
  const f = C.inviteFragment(id, secret, 'owner');
  assert.equal(f, `hh=${id}.${secret}.o`);
  assert.deepEqual(C.parseInviteFragment('#' + f), { id, secret, role: 'owner' });
  assert.deepEqual(C.parseInviteFragment(`hh=${id}.${secret}.${'c'.repeat(22)}.m`), { id, secret, role: 'member' });
  assert.equal(C.parseInviteFragment(`hh=${id}.${secret}.x`), null);
  assert.throws(() => C.inviteFragment(id, secret, 'admin'));
});

test('password: the same salt and password give the same authKey', async () => {
  const salt = C.newSalt();
  const a = await C.fromPasswordSalt(salt, 'correct horse', 1000), b = await C.fromPasswordSalt(salt, 'correct horse', 1000);
  assert.equal(a.authKey, b.authKey);
  assert.notEqual(a.authKey, (await C.fromPasswordSalt(salt, 'other', 1000)).authKey);
  assert.throws(() => C.saltBytes('short'));
});
