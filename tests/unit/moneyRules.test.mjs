// Money for helping: what pays, how it is split, and who owes whom.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMoney, fmtMoney, splitCents, settle, balances, helpHidden } from '../../js/moneyRules.js';

const by = (who, n = 1, price = null) => Array.from({ length: n }, () => ({ by: who, ...(price ? { price } : {}) }));
const week = (...done) => settle({ who: 'old', times: 4, value: 200, done: done.flat() });
const owes = (to, cents) => ({ from: 'old', to, cents });

test('amounts are read and shown', () => {
  assert.deepEqual(['$2', '2.5', '.75', '1,000', ' 0.05 '].map(parseMoney), [200, 250, 75, 100000, 5]);
  assert.deepEqual(['', '0', '-2', '2.555', 'two', '1,00', '1000.01', '.', null].map(parseMoney), Array(9).fill(null));
  assert.deepEqual([200, 250, 5, 100000, -300].map(fmtMoney), ['$2', '$2.50', '$0.05', '$1,000', '-$3']);
});

test('the dog walks: 4 times a week, $2 each', () => {
  assert.deepEqual(week(by('old', 2), by('a'), by('b')), [owes('a', 200), owes('b', 200)], 'missed two, two were done by others');
  assert.deepEqual(week(by('old', 4), by('a'), by('b')), [], 'met it: owes nothing');
  assert.deepEqual(week(by('old', 3), by('a')), [owes('a', 200)], 'missed one: owes one');
  assert.deepEqual(week(by('old', 3), by('a'), by('b')), [owes('a', 100), owes('b', 100)], 'missed one, two helped: they split it');
  assert.deepEqual(week(by('old', 1)), [], 'missed with no help: owes nobody');
  assert.deepEqual(week(by('old', 1), by('a')), [owes('a', 200)], 'only the help given is owed');
  assert.deepEqual(week(by('old', 2), by('a', 3), by('b')), [owes('a', 300), owes('b', 100)], 'more help than missed: split by how many each did');
});

test('an agreed hand-off always pays, and is counted before unasked help', () => {
  assert.deepEqual(week(by('old', 4), by('a', 1, 350)), [owes('a', 350)]);
  assert.deepEqual(week(by('old', 3), by('a', 1, 350), by('b')), [owes('a', 350)]);
  assert.deepEqual(week(by('old', 2), by('a', 1, 350), by('b'), by('a')), [owes('a', 450), owes('b', 100)]);
  assert.deepEqual(settle({ who: 'old', done: by('a', 1, 500) }), [owes('a', 500)], 'a price can be agreed on a task with no value');
});

test('a hand-off agreed without a price counts toward the target and pays nothing', () => {
  assert.deepEqual(week(by('old', 3), { by: 'a', handed: true }, by('b')), []);
  assert.deepEqual(week(by('old', 2), { by: 'a', handed: true }, by('b')), [owes('b', 200)]);
});

test('unasked help stays hidden from the person it was for until they miss the week', () => {
  const see = (done, x = {}) => !helpHidden({ viewer: 'old', who: 'old', times: 4, ended: true, done: done.flat(), ...x });
  assert.ok(!see([by('old', 3), by('a')], { ended: false }), 'not during the week');
  assert.ok(see([by('old', 3), by('a')]), 'missed: shown when the week is over');
  assert.ok(!see([by('old', 4), by('a')]), 'met: never shown');
  assert.ok(!see([by('old', 3), { by: 'b', handed: true }, by('a')]), 'met with a hand-off: never shown');
  assert.ok(see([by('old', 1), by('a')], { ended: false, viewer: 'b', canTick: true }), 'anyone else who may check it off sees it');
  assert.ok(!see([by('old', 1), by('a')], { viewer: 'c', canTick: false }), 'someone who may not check it off never does');
});

test('one day, and tasks without a value', () => {
  assert.deepEqual(settle({ who: 'old', value: 300, done: by('a') }), [owes('a', 300)]);
  assert.deepEqual(settle({ who: 'old', value: 300, done: by('old') }), []);
  assert.deepEqual(settle({ who: 'old', done: by('a') }), []);
});

test('a split loses no cent and does not depend on order', () => {
  const want = [['x', 34], ['y', 33], ['z', 33]];
  for (const ids of [['x', 'y', 'z'], ['z', 'y', 'x']]) assert.deepEqual([...splitCents(100, new Map(ids.map((i) => [i, 1])))].sort(), want);
});

test('balances: paid with cash or worked off', () => {
  const d = [owes('a', 500)];
  assert.deepEqual(balances(d), d);
  assert.deepEqual(balances(d, [owes('a', 200)]), [owes('a', 300)]);
  assert.deepEqual(balances([...d, { from: 'a', to: 'old', cents: 500 }]), [], 'helped back for the same amount');
  assert.deepEqual(balances([...d, { from: 'a', to: 'old', cents: 700 }]), [{ from: 'a', to: 'old', cents: 200 }]);
});
