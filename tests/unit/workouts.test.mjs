// Node unit tests for js/workouts.js (no browser). Run: node --test tests/unit/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_RECORD_PREFS, workoutSummary } from '../../js/workouts.js';

test('record defaults follow the distance unit', () => {
  assert.equal(DEFAULT_RECORD_PREFS('mi').distances.length, 3);
  assert.equal(DEFAULT_RECORD_PREFS('km').distances.join(), '5,10');
});
test('a bodyweight entry shows sets × reps and the hold time', () => {
  const s = workoutSummary({ lines: [{ weight: 20, sets: 3, reps: 10 }], weightUnit: 'lb', time: 75, distance: null }, { type: 'bodyweight' }, { weightUnit: 'lb', distanceUnit: 'mi' });
  assert.match(s, /3 × 10/);
  assert.match(s, /1:15/);
});
