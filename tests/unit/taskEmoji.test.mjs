import test from 'node:test';
import assert from 'node:assert/strict';
import { autoEmoji, taskEmoji } from '../../js/taskEmoji.js';

test('picks a picture from words in the title', () => {
  assert.equal(autoEmoji('Call the dentist'), '🦷');
  assert.equal(autoEmoji('Team standup'), '👥');
  assert.equal(autoEmoji('Take out the trash'), '🗑️');
  assert.equal(autoEmoji('Groceries at Costco'), '🛒');
  assert.equal(autoEmoji('Pay the water bill'), '💳');
});
test('matches the start of a word only', () => {
  assert.equal(autoEmoji('Scatter seeds'), '');
  assert.equal(autoEmoji('Recall notes'), '');
  assert.equal(autoEmoji('Prerun checks'), '');
});
test('nothing fits: no picture (the row shows the checklist tile)', () => {
  assert.equal(autoEmoji('Zebra'), '');
  assert.equal(autoEmoji(''), '');
});
test('a chosen picture wins over the title', () => {
  assert.equal(taskEmoji({ title: 'Call the dentist', emoji: '🌟' }), '🌟');
  assert.equal(taskEmoji({ title: 'Call the dentist' }), '🦷');
});
