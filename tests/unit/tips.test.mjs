// What Stats says about habits: the record tip (js/statsLogic.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { habitInsights } from '../../js/statsLogic.js';
import { addDays } from '../../js/dates.js';

const T = '2026-12-31';
const run = (from, n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [addDays(from, i), 1]));
const tip = (best, now) => {
  const h = { id: 'h', name: 'Walk', goal: { type: 'check', target: 1 }, schedule: { type: 'daily', days: [] }, archived: false, order: 1, createdAt: '2026-12-01' };
  return habitInsights({ settings: {}, tasks: [], habits: [h], logs: { h: { ...run('2026-12-01', best), ...run(addDays(T, 1 - now), now) } }, workouts: [], sleep: {} }, T, 600).find((x) => x.id === 'record')?.text;
};
test('near a record: the days it takes to beat it, not to tie it', () => {
  assert.equal(tip(10, 9), 'Walk: 2 more days to beat your best streak this year, 10.');
  assert.equal(tip(7, 5), 'Walk: 3 more days to beat your best streak this year, 7.');
  assert.equal(tip(10, 6), undefined);
});
