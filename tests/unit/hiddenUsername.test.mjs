// The hidden username a Google-only sign-up sends: always valid for the server, never shown.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hiddenUsername, normUsername } from '../../js/syncCrypto.js';

const r = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n); return b; };

test('made from the name plus six digits', () => {
  assert.equal(hiddenUsername('Mick', r(42)), 'mick-000042');
  assert.equal(hiddenUsername('René Dupont', r(1234567)), 'rene-dupont-234567');
});
test('names with no letters or digits fall back to member', () => {
  assert.equal(hiddenUsername('😀', r(7)), 'member-000007');
  assert.equal(hiddenUsername('', r(7)), 'member-000007');
});
test('always passes the username rule', () => {
  for (const n of ['A', 'Mary-Kate O’Neil', 'x'.repeat(80), '李雷', '  ..  ']) {
    const u = hiddenUsername(n);
    assert.equal(normUsername(u), u, n);
  }
});
