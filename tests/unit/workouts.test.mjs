// Node unit tests for js/workouts.js (no browser). Run: node --test tests/unit/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_RECORD_PREFS, workoutSummary, restSec, setTimesText, repsFromDots } from '../../js/workouts.js';

test('record defaults follow the distance unit', () => {
  assert.equal(DEFAULT_RECORD_PREFS('mi').distances.length, 3);
  assert.equal(DEFAULT_RECORD_PREFS('km').distances.join(), '5,10');
});
test('a bodyweight entry shows sets × reps and the hold time', () => {
  const s = workoutSummary({ lines: [{ weight: 20, sets: 3, reps: 10 }], weightUnit: 'lb', time: 75, distance: null }, { type: 'bodyweight' }, { weightUnit: 'lb', distanceUnit: 'mi' });
  assert.match(s, /3 × 10/);
  assert.match(s, /1:15/);
});

test('rest time: the step time minus 10 s a rep, never below zero', () => {
  assert.equal(restSec({ w: false, wt: 225, r: 5, s: 120 }), 70);
  assert.equal(restSec({ w: false, wt: 225, r: 5, s: 30 }), 0);
  assert.equal(restSec({ w: true, wt: 45, r: 5, skip: true }), null);
  assert.equal(restSec({ w: false, wt: 0, r: 12, s: 200 }), 80);
});

test('history line: warm-ups, sets, the sets’ rest and the total', () => {
  const w = { setTimes: [{ w: true, wt: 45, r: 5, s: 40 }, { w: true, wt: 95, r: 3, skip: true }, { w: false, wt: 225, r: 5, s: 110 }, { w: false, wt: 225, r: 5, s: 45 }] };
  assert.equal(setTimesText(w), 'Warm-ups 0:40 · Sets 1:50 · 0:45 · Rest 1:00 · 0:00 · Total 3:15');
  assert.equal(setTimesText({ setTimes: [] }), null);
});

test('finish sheet: reps done from the dots, null when none were missed', () => {
  assert.equal(repsFromDots([[true, true], [true, true]]), null);
  assert.equal(repsFromDots([[true, true], [true, false]]), 3);
  assert.equal(repsFromDots([[false, false], [false, false]]), 0);
});
