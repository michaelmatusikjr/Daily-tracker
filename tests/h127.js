// Helpers for the v1.28.0 suites (t75, t77-t79): the What's new viewer and its practice copy. Not a suite itself.
const h = require('./h118.js');

/** Open the real app with a seeded profile and real timers; collect console warnings of the page AND its frames. */
async function openApp(browser, opts = {}) {
  const { ctx, p } = await h.open(browser, { data: opts.data || h.base({ habits: [h.habit('h1', 'Floss')], tasks: [h.task('t1', 'Real task')] }), clock: false });
  const warns = [];
  p.on('console', (m) => { if (/\[Tooz\]/.test(m.text())) warns.push(m.text()); });
  if (opts.reduce) await p.emulateMedia({ reducedMotion: 'reduce' });
  return { ctx, p, warns };
}

/** Open the viewer (the current release) at page `at`. */
async function openViewer(p, at = 0) {
  await p.evaluate(async (at) => { const m = await import('./js/whatsNew.js'); m.showWhatsNewTour(m.tourRelease(), { at }); }, at);
  await p.waitForSelector('.wn-viewer.show', { timeout: 5000 });
}
const stateOf = (p) => p.evaluate(() => document.querySelector('.wn-viewer')?.dataset.demo || null);

/**
 * Play the page that is showing, to its end: waits for the demo to start, then steps the Tooz clock of the practice copy by hand
 * (40 ms per step, ~25 ms of real time per step so the app's own real-time timers, like the 500 ms long-press, keep up).
 * `during(frameWindow)` runs once Tooz has started (to install listeners). Returns the final state ('done' / 'error' / ...).
 */
async function playPage(p, { max = 6000 } = {}) {
  return p.evaluate(async (max) => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const root = document.querySelector('.wn-viewer');
    const frame = document.querySelector('.wn-frame');
    for (let i = 0; i < 600 && root.dataset.demo !== 'playing'; i++) await sleep(20);
    if (root.dataset.demo !== 'playing') return root.dataset.demo;
    const T = await frame.contentWindow.__demo.toozModule();
    T.clock.setManual(true);
    let n = 0;
    while (root.dataset.demo === 'playing' && n++ < max) { T.clock.advance(40); await sleep(25); }
    return root.dataset.demo;
  }, max);
}

/** Read something from inside the practice copy: fn runs in the frame's window with its `__demo` api. */
const inFrame = (p, fn, arg) => p.evaluate(async ({ src, arg }) => {
  const w = document.querySelector('.wn-frame').contentWindow;
  return new w.Function('api', 'arg', `return (${src})(api, arg)`)(w.__demo, arg);
}, { src: fn.toString(), arg });

module.exports = { ...h, openApp, openViewer, stateOf, playPage, inFrame };
