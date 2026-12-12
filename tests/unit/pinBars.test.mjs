// Bottom bar pinning: how far to move the bar when iOS strands it mid-screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pinOffset, rememberFull } from '../../js/pinBars.js';

test('pinOffset: stranded bar moves down to the full height', () => {
  assert.equal(pinOffset({ fullH: 852, innerH: 525, navBottom: 525 }), 327);
  // already moved: measured with the shift, the offset stays the same
  assert.equal(pinOffset({ fullH: 852, innerH: 525, navBottom: 852, current: 327 }), 327);
});

test('pinOffset: nothing to do when it fits, while typing, or for odd readings', () => {
  assert.equal(pinOffset({ fullH: 852, innerH: 852, navBottom: 852 }), 0);
  assert.equal(pinOffset({ fullH: 852, innerH: 852, navBottom: 851 }), 0);
  assert.equal(pinOffset({ fullH: 852, innerH: 525, navBottom: 525, typing: true }), 0);
  assert.equal(pinOffset({ fullH: 0, innerH: 525, navBottom: 525 }), 0);
  assert.equal(pinOffset({ fullH: 852, innerH: 852, navBottom: 900 }), 0);
  assert.equal(pinOffset({ fullH: 852, innerH: 100, navBottom: 100 }), 0);
});

test('pinOffset: hidden bar falls back to the window height', () => {
  assert.equal(pinOffset({ fullH: 852, innerH: 525, navBottom: 0 }), 327);
  assert.equal(pinOffset({ fullH: 852, innerH: 852, navBottom: 0 }), 0);
});

test('rememberFull: tallest height per width, not while typing', () => {
  const seen = new Map();
  assert.equal(rememberFull(seen, 393, 852, false), 852);
  assert.equal(rememberFull(seen, 393, 525, false), 852);
  assert.equal(rememberFull(seen, 852, 393, false), 393);
  const s2 = new Map();
  assert.equal(rememberFull(s2, 393, 525, true), 0);
  assert.equal(rememberFull(s2, 393, 852, false), 852);
});
