// The Today view chips: which parts each view shows and what each chip counts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shows, viewCounts, savedView, saveView, VIEWS } from '../../js/todayView.js';

test('All shows every part', () => {
  for (const part of ['own', 'mine', 'other']) assert.equal(shows('all', part), true);
});
test('Mine: your own items and household items that are yours today, not other people\'s', () => {
  assert.equal(shows('mine', 'own'), true);
  assert.equal(shows('mine', 'mine'), true);
  assert.equal(shows('mine', 'other'), false);
});
test('Household: every household item, yours included, but not your own personal ones', () => {
  assert.equal(shows('hh', 'own'), false);
  assert.equal(shows('hh', 'mine'), true);
  assert.equal(shows('hh', 'other'), true);
});
test('counts: household items that are yours count in both Mine and Household', () => {
  assert.deepEqual(viewCounts({ own: 3, mine: 2, other: 4 }), { all: 9, mine: 5, hh: 6 });
  assert.deepEqual(viewCounts({}), { all: 0, mine: 0, hh: 0 });
});
test('no saved choice (or no storage) means All', () => {
  assert.equal(savedView(), 'all');
  assert.deepEqual(VIEWS, ['all', 'mine', 'hh']);
});
test('your own day and other people\'s days keep separate choices', () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  try {
    saveView('mine');
    saveView('hh', true);
    assert.equal(savedView(), 'mine');
    assert.equal(savedView(true), 'hh');
  } finally { delete globalThis.localStorage; }
});
