// Node unit tests for js/workouts.js (no browser). Run: node --test tests/unit/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_RECORD_PREFS, workoutSummary, restSec, detailSteps, tapLastRep, syncHabitLink, dropWorkout } from '../../js/workouts.js';

test('record defaults follow the distance unit', () => {
  assert.equal(DEFAULT_RECORD_PREFS('mi').distances.length, 3);
  assert.equal(DEFAULT_RECORD_PREFS('km').distances.join(), '5,10');
});
test('a bodyweight entry shows sets × reps and the hold time', () => {
  const s = workoutSummary({ lines: [{ weight: 20, sets: 3, reps: 10 }], weightUnit: 'lb', time: 75, distance: null }, { type: 'bodyweight' }, { weightUnit: 'lb', distanceUnit: 'mi' });
  assert.match(s, /3 × 10/);
  assert.match(s, /1:15/);
});

test('rest time: the step time minus 5 s a rep, never below zero', () => {
  assert.equal(restSec({ w: false, wt: 225, r: 5, s: 120 }), 95);
  assert.equal(restSec({ w: false, wt: 225, r: 5, s: 20 }), 0);
  assert.equal(restSec({ w: true, wt: 45, r: 5, s: 120 }), 95);
  assert.equal(restSec({ w: true, wt: 45, r: 5, skip: true }), null);
  assert.equal(restSec({ w: false, wt: 0, r: 12, s: 200 }), 140);
});

test('details: warm-ups timed, each work set after its rest, short reps fill the sets in order', () => {
  const w = { lines: [{ weight: 225, sets: 2, reps: 5 }], repsDone: 7, setTimes: [{ w: true, wt: 45, r: 5, s: 40 }, { w: true, wt: 95, r: 3, skip: true }, { w: false, wt: 225, r: 5, s: 110 }, { w: false, wt: 225, r: 5, s: 45 }] };
  const d = detailSteps(w);
  assert.deepEqual(d.warm, [{ r: 5, wt: 45, s: 40 }, { r: 3, wt: 95, s: null }]);
  assert.deepEqual(d.work.map((x) => [x.rest, x.s, x.done]), [[85, 25, 5], [20, 25, 2]]);
  assert.equal(d.total, 195);
  const hand = detailSteps({ lines: [{ weight: 135, sets: 3, reps: 8 }] });
  assert.equal(hand.warm.length, 0);
  assert.deepEqual(hand.work.map((x) => [x.r, x.wt, x.rest, x.s]), [[8, 135, null, null], [8, 135, null, null], [8, 135, null, null]]);
  assert.equal(detailSteps({ lines: [] }).work.length, 0);
});

test('finish sheet: tapping a rep keeps it and all before it; the last kept one again drops it', () => {
  assert.equal(tapLastRep(25, 21), 22);
  assert.equal(tapLastRep(22, 21), 21);
  assert.equal(tapLastRep(3, 10), 11);
  assert.equal(tapLastRep(1, 0), 0);
});

test('taking a logged workout out again: its automatic check goes, and an exercise it made goes only if nothing else uses it', () => {
  const D = '2026-01-05', state = (more = []) => ({
    settings: { workoutHabit: [{ habitId: 'h1' }] }, habits: [{ id: 'h1', name: 'Lift', goal: { type: 'check' } }], logs: {}, autoHabit: {},
    exercises: [{ id: 'e1', name: 'Bike', type: 'cardio' }, { id: 'e2', name: 'Run', type: 'cardio' }],
    workouts: [{ id: 'w1', exerciseId: 'e1', date: D, lines: [] }, ...more],
  });
  const s = state(); syncHabitLink(s, D);
  const linked = s.logs.h1?.[D];
  dropWorkout(s, 'w1', true);
  assert.equal(linked, 1);
  assert.deepEqual([s.workouts, s.exercises.map((e) => e.id), s.logs.h1?.[D], s.autoHabit], [[], ['e2'], undefined, {}]);
  const two = state([{ id: 'w2', exerciseId: 'e1', date: D, lines: [] }]); syncHabitLink(two, D);
  dropWorkout(two, 'w1', true);
  assert.deepEqual([two.workouts.map((w) => w.id), two.exercises.length, two.logs.h1[D]], [['w2'], 2, 1]);
  const kept = state(); dropWorkout(kept, 'w1'); dropWorkout(kept, 'gone');
  assert.equal(kept.exercises.length, 2);
});
