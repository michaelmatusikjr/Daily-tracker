// The opening check's timings summary (js/gateTimes.js) in Node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gateSummary } from '../../js/gateTimes.js';

test('no timings yet', () => {
  assert.match(gateSummary([]), /^No checks timed yet\./);
  assert.match(gateSummary([{ ms: 9000, why: 'timeout' }]), /^No checks timed yet\./, 'only finished checks give a typical time');
});

test('typical and slowest come from finished checks; slow and failed ones are counted', () => {
  const list = [{ ms: 400, why: 'ok' }, { ms: 900, why: 'ok' }, { ms: 2100, why: 'ok' }, { ms: 8000, why: 'timeout' }, { ms: 120, why: 'failed' }, { ms: 50, why: 'hidden' }];
  assert.equal(gateSummary(list), 'Last 6 opens: usually 0.9 s, slowest 2.1 s. 1 took over 8 s, 1 couldn’t connect.');
  assert.equal(gateSummary(list.slice(0, 2)), 'Last 2 opens: usually 0.4 s, slowest 0.9 s.');
});
