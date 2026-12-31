// Household habits counted with a person's own (js/houseHabits.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withHouseHabits } from '../../js/houseHabits.js';
import { pulse, periodRange } from '../../js/pulseLogic.js';
import { setWeekStartDay } from '../../js/dates.js';

setWeekStartDay(0);
const T = '2026-12-31'; // a Thursday
const fields = { name: 'Walk', goal: { type: 'check', target: 1 }, schedule: { type: 'daily', days: [] }, createdAt: '2026-12-27' };
const home = (mode, who, done, o = {}) => ({ items: new Map([['w', { id: 'w', kind: 'habit', mode, who, fields, ...o }], ['t', { id: 't', kind: 'task', mode, who, fields }]]), done: new Map([['w', new Map(done)]]) });
const mine = { settings: {}, tasks: [], habits: [], logs: {}, workouts: [] };
const num = (m, aid) => { const st = withHouseHabits(mine, m, aid), h = pulse(st, periodRange('week', st, T), T).habits; return [h.done, h.total]; };

test('an everyone habit counts each person’s own check-offs, and tasks stay out', () => {
  const m = home('everyone', ['a', 'b'], [['2026-12-27', { per: { a: { n: 1 }, b: { n: 1 } } }], ['2026-12-28', { per: { a: { n: 1 } } }]]);
  assert.deepEqual(num(m, 'a'), [2, 4]);
  assert.deepEqual(num(m, 'b'), [1, 4]);
  assert.equal(withHouseHabits(mine, m, 'a').habits.length, 1);
});
test('someone who isn’t on it, or has no household, keeps their own numbers', () => {
  assert.equal(withHouseHabits(mine, home('everyone', ['b'], []), 'a'), mine);
  assert.equal(withHouseHabits(mine, null, 'a'), mine);
});
test('a day someone sits out isn’t counted against them', () => {
  const m = home('everyone', ['a', 'b'], [['2026-12-28', { per: {}, off: new Set(['a']) }]]);
  assert.deepEqual([num(m, 'a')[1], num(m, 'b')[1]], [3, 4]);
});
