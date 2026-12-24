// The Guide's looks: the default, and the circle of choices in Orbit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOOKS, pickLook, ringSpot, TONES, PLAIN, cardTone } from '../../js/guide/looks.js';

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

test('Color fields: a page’s color is never on its cards, and the other six all are', () => {
  for (let page = 0; page < TONES.length; page++) {
    const on = [0, 1, 2, 3, 4, 5].map((i) => cardTone(page, i));
    assert.ok(!on.includes(page) && new Set(on).size === 6, String(page));
    assert.equal(cardTone(page, 6), on[0]);
  }
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((i) => cardTone(PLAIN, i)), [0, 1, 2, 3, 4, 5]);
});
