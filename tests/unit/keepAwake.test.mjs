// The workout keeps the screen on: every way the return from the Home Screen can go wrong on an iPhone.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { keepAwake } from '../../js/keepAwake.js';

const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

/** A phone: `mode` is how it answers a request ('ok' | 'refuse' | 'hang' | 'tap' = only from a tap). */
function phone(mode = 'ok') {
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const win = new EventTarget();
  const f = { mode, asked: 0, locks: [], tapping: false };
  const nav = { wakeLock: { request: () => {
    f.asked++;
    if (f.mode === 'hang') return new Promise(() => {});
    if (f.mode === 'refuse' || (f.mode === 'tap' && !f.tapping)) return Promise.reject(new Error('NotAllowedError'));
    const l = Object.assign(new EventTarget(), { released: false, release: async () => { l.released = true; } });
    f.locks.push(l);
    return Promise.resolve(l);
  } } };
  f.held = () => f.locks.filter((l) => !l.released).length;
  f.away = async ({ tellsLock = true } = {}) => {
    doc.visibilityState = 'hidden';
    f.locks.forEach((l) => { l.released = tellsLock || l.released; });
    doc.dispatchEvent(new Event('visibilitychange')); await settle();
  };
  f.return = async () => { doc.visibilityState = 'visible'; doc.dispatchEvent(new Event('visibilitychange')); await settle(); };
  f.tap = async () => { f.tapping = true; doc.dispatchEvent(new Event('touchend')); f.tapping = false; await settle(); };
  f.wait = async (ms) => { mock.timers.tick(ms); await settle(); };
  f.open = async () => { f.stop = keepAwake({ doc, win, nav }); await settle(); };
  f.doc = doc; f.win = win;
  return f;
}
const run = (name, fn) => test(name, async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1e12 });
  try { await fn(); } finally { mock.timers.reset(); }
});

run('asks once when it opens, and not again while it holds', async () => {
  const f = phone(); await f.open(); await f.wait(30000); await f.tap();
  assert.equal(f.asked, 1); assert.equal(f.held(), 1);
});

run('comes back: held again, once', async () => {
  const f = phone(); await f.open(); await f.away();
  assert.equal(f.held(), 0);
  await f.return();
  assert.equal(f.held(), 1);
  await f.wait(10000);
  assert.equal(f.held(), 1);
});

run('the old lock’s release event arrives after the app is visible again', async () => {
  const f = phone(); await f.open(); const old = f.locks[0];
  f.doc.visibilityState = 'hidden'; old.released = true; // iOS suspends the page before any event
  await f.return(); old.dispatchEvent(new Event('release')); await settle();
  assert.equal(f.held(), 1); assert.equal(f.locks.at(-1).released, false);
});

run('iOS never says the old lock is gone: a new one is taken anyway', async () => {
  const f = phone(); await f.open(); await f.away({ tellsLock: false }); await f.return();
  assert.equal(f.asked, 2); assert.equal(f.held(), 1);
});

run('refused on the way back: asked again by itself', async () => {
  const f = phone(); await f.open(); await f.away(); f.mode = 'refuse'; await f.return();
  assert.equal(f.held(), 0);
  f.mode = 'ok'; await f.wait(3000);
  assert.equal(f.held(), 1);
});

run('only a tap may ask (the app was reloaded): the first tap does it', async () => {
  const f = phone('tap'); await f.open(); await f.wait(10000);
  assert.equal(f.held(), 0);
  await f.tap();
  assert.equal(f.held(), 1);
});

run('a request that never answers doesn’t block the next one', async () => {
  const f = phone('hang'); await f.open(); f.mode = 'ok'; await f.wait(3000);
  assert.equal(f.held(), 0);
  await f.wait(3000);
  assert.equal(f.held(), 1);
  const g = phone(); await g.open(); await g.away(); g.mode = 'hang'; await g.return(); await g.away(); g.mode = 'ok'; await g.return();
  assert.equal(g.held(), 1);
});

run('taken again once the app is fully back, and at the first tap after it', async () => {
  const f = phone(); await f.open(); await f.away(); await f.return();
  const first = f.locks.at(-1); await f.wait(1500);
  assert.notEqual(f.locks.at(-1), first); assert.equal(f.held(), 1);
  const n = f.asked; await f.tap(); await f.tap();
  assert.equal(f.asked, n + 1); assert.equal(f.held(), 1);
});

run('released when the workout closes, and never held again', async () => {
  const f = phone(); await f.open(); await f.away(); await f.return(); f.stop(); await settle();
  assert.equal(f.held(), 0);
  await f.wait(1000); assert.equal(f.held(), 1, 'one last lock, so iOS checks again');
  await f.wait(1000); assert.equal(f.held(), 0, 'and it goes too');
  const n = f.asked;
  await f.wait(10000); await f.tap(); await f.away(); await f.return(); f.win.dispatchEvent(new Event('pageshow')); await settle();
  assert.equal(f.asked, n); assert.equal(f.held(), 0);
});

run('closed by the first tap after a return: a lock granted late goes too', async () => {
  const f = phone(); await f.open(); await f.away(); await f.return();
  f.doc.dispatchEvent(new Event('touchend')); f.stop(); await settle(); // asks and stops in the same tap
  assert.equal(f.held(), 0);
  await f.wait(1000); await f.wait(1000);
  assert.equal(f.held(), 0);
});

run('closed while the phone refuses, or while the app is away: nothing is left held', async () => {
  const f = phone(); await f.open(); f.stop(); f.mode = 'refuse'; await f.wait(3000);
  assert.equal(f.held(), 0);
  const g = phone(); await g.open(); g.stop(); await g.away(); const n = g.asked; await g.wait(3000);
  assert.equal(g.asked, n); assert.equal(g.held(), 0);
});

run('no wake lock on this phone: nothing breaks', async () => {
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const stop = keepAwake({ doc, win: new EventTarget(), nav: {} });
  doc.dispatchEvent(new Event('touchend')); stop();
});
