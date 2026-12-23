// The Guide's looks: the default, and the circle of choices in Orbit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOOKS, pickLook, ringSpot } from '../../js/guide/looks.js';

test('five looks; Color fields is the default, also for an unknown one', () => {
  assert.equal(LOOKS.length, 5);
  assert.equal(pickLook(null).id, 'fields');
  assert.equal(pickLook('atelier').id, 'fields');
  assert.equal(pickLook('orbit').name, 'Orbit');
});

test('six or seven choices don’t touch on any phone that shows the circle', () => {
  for (const n of [6, 7]) for (let w = 350; w <= 430; w += 5) {
    const node = Math.min(104, w * 0.27), r = (Math.min(w, 400) - 32 - node) / 2; // as in guide-looks.css
    const at = Array.from({ length: n }, (_, i) => ringSpot(i, n)).map(({ x, y }) => [x * r, y * (r + 10)]);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) assert.ok(Math.hypot(at[i][0] - at[j][0], at[i][1] - at[j][1]) > node, `${n} at ${w}`);
  }
});
