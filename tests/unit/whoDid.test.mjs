// Who can be picked after "Mark complete".
import test from 'node:test';
import assert from 'node:assert/strict';
import { whoMay } from '../../js/turns.js';

const e = (o) => ({ mode: 'anyone', who: ['kay'], doneBy: [], done: false, mine: false, ...o });
test('someone else’s task: you, then them, then the people allowed to help', () => {
  assert.deepEqual(whoMay(e(), 'me'), ['me', 'kay']);
  assert.deepEqual(whoMay(e({ mode: 'only' }), 'me'), ['me', 'kay']);
  assert.deepEqual(whoMay(e(), 'me', ['max', 'me']), ['me', 'kay', 'max']);
  assert.deepEqual(whoMay(e({ mode: 'rotate', who: ['me', 'kay', 'max'], turn: 'max' }), 'me'), ['me', 'max', 'kay']);
});
test('your own task asks nothing; one anyone can do does', () => {
  assert.deepEqual(whoMay(e({ who: ['me'], mine: true }), 'me', ['kay']), []);
  assert.deepEqual(whoMay(e({ mode: 'rotate', who: ['me', 'kay'], turn: 'me', mine: true }), 'me'), []);
  assert.deepEqual(whoMay(e({ who: ['me', 'kay'], mine: true }), 'me'), ['me', 'kay']);
});
test('everyone does it: the share on that person’s card, else the shares still open', () => {
  const all = { mode: 'everyone', who: ['me', 'kay', 'max'], mine: true };
  assert.deepEqual(whoMay(e(all), 'me'), []);
  assert.deepEqual(whoMay(e(all), 'me', [], 'kay'), ['me', 'kay']);
  assert.deepEqual(whoMay(e({ ...all, doneBy: ['kay'] }), 'me', [], 'kay'), []);
  assert.deepEqual(whoMay(e({ ...all, doneBy: ['kay'] }), 'me', [], '*'), ['me', 'max']);
});
test('nothing to ask once it is done', () => assert.deepEqual(whoMay(e({ done: true, doneBy: ['kay'] }), 'me'), []));
