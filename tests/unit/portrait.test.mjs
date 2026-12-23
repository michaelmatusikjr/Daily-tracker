// Which screens count as a phone held sideways.
import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window ??= { matchMedia: () => ({ matches: false, addEventListener() {} }), addEventListener() {}, navigator: {} };
globalThis.document ??= { addEventListener() {}, documentElement: { dataset: {} }, querySelector: () => null };
const { isPhone, isSideways } = await import('../../js/portrait.js');
const covered = (screenW, screenH, innerW, innerH, coarse = true) => { const s = { screenW, screenH, innerW, innerH, coarse }; return isPhone(s) && isSideways(s); };

test('a phone held sideways is covered', () => {
  assert.equal(covered(430, 932, 932, 430), true, 'iPhone: the screen size never turns');
  assert.equal(covered(915, 412, 915, 360), true, 'Android: the screen size turns');
  assert.equal(covered(375, 667, 667, 325), true, 'small iPhone, Safari tab');
});
test('an upright phone is not', () => {
  assert.equal(covered(430, 932, 430, 873), false);
  assert.equal(covered(412, 915, 412, 380), false, 'keyboard open: wider than tall');
});
test('tablets and computers are never covered', () => {
  assert.equal(covered(744, 1133, 1133, 744), false, 'iPad mini');
  assert.equal(covered(744, 1133, 561, 500), false, 'iPad mini, small window');
  assert.equal(covered(960, 600, 960, 540), false, 'small Android tablet');
  assert.equal(covered(1440, 900, 1000, 400, false), false, 'short desktop window');
});
