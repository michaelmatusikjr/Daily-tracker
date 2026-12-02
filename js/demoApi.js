// `window.__demo`: how What's new (js/whatsNew.js) and the tests drive the practice copy (demo.html). Only loaded in demo mode.
//   ready       a Promise: the app has rendered
//   go(hash)    navigate ('today', 'habits', '#settings' ...)
//   use(path)   dynamic import of an app module ('sleep.js', 'views/today.js'), so a setup can call real functions
//   state()     the practice profile's data
//   tooz()      loads vendor/tooz/tooz.js and makes the ONE act-mode Tooz (his taps and swipes are real input in this copy)
//   play(steps) Tooz.tour(steps) with that Tooz, no Skip button of his own (the viewer has Skip)
//   stop()      cancel the running tour and take Tooz away
//   win(), doc()  the copy's own window and document (page definitions run in the viewer's window, but act on the copy)
import { DEMO } from './demo.js';
import { ctx } from './ctx.js';
import { getState } from './store.js';
import { closeAllSheets } from './ui.js';
import { todayKey } from './dates.js';

const frame = () => new Promise((r) => requestAnimationFrame(() => r()));

export function installDemoApi() {
  if (!DEMO) return;
  const api = window.__demo;
  let Tooz = null, tz = null, running = null;
  Object.assign(api, {
    async go(hash) {
      const target = String(hash).startsWith('#') ? String(hash) : '#' + hash;
      closeAllSheets();
      ctx.ui.date = todayKey();
      // An ABSOLUTE address built from this copy's own location: a relative one would be resolved against the caller's page
      // (the viewer calls this from its own window) and load the real app into the frame.
      const to = new URL(location.href); to.hash = target;
      if (location.hash === target) ctx.rerender(); else location.replace(to.href);
      await frame(); await frame();
    },
    win: () => window,
    doc: () => document,
    use: (path) => import(new URL(path, import.meta.url).href),
    state: () => getState(),
    async tooz() {
      if (!Tooz) ({ default: Tooz } = await import('../vendor/tooz/tooz.js'));
      if (!tz) tz = Tooz.create({ act: true, size: 84 });
      return tz;
    },
    async play(steps) {
      const t = await api.tooz();
      running = Tooz.tour(steps, { tooz: t, skip: false, once: false });
      try { return await running; } finally { running = null; }
    },
    stop() {
      const t = tz;
      tz = null;
      try { t?.cancel?.(); } catch { /* ignore */ }
      try { t?.destroy?.(); } catch { /* ignore */ }
    },
    // Tests: the module the Tooz clock lives in (to step it by hand).
    async toozModule() { if (!Tooz) ({ default: Tooz } = await import('../vendor/tooz/tooz.js')); return Tooz; },
  });
  frame().then(frame).then(() => api.markReady());
}
