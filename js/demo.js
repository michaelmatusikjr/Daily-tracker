// Demo mode, layer 2 (layer 1 is js/demo-boot.js). demo.html runs the real app on a practice copy of the data:
//   - `DEMO` is true there only; `ls` / `ss` are THE way the app reaches localStorage / sessionStorage.
//     Never write `localStorage` or `sessionStorage` anywhere else under js/ (tests/t76.js greps for it).
//   - In the demo they are the in-memory stores made by demo-boot.js, seeded here from js/demoData.js, so the real data
//     is never read or written. app.js skips the start-ups that would reach outside (service worker, push, sync, weather...),
//     and the modules that use IndexedDB refuse to open it (`DEMO` check).
import { seedDemo } from './demoData.js';

const demoPage = typeof location !== 'undefined' && /\/demo\.html$/.test(location.pathname);
if (demoPage && !window.__DT_DEMO) {
  // demo.html without its boot script would run on the person's REAL data: refuse to start at all.
  throw new Error('demo-boot.js did not run: refusing to start the practice copy on real data.');
}
export const DEMO = !!window.__DT_DEMO;
if (DEMO && !window.__DT_DEMO.seeded) { window.__DT_DEMO.seeded = true; seedDemo(window.__DT_DEMO.storage, Object.fromEntries(new URLSearchParams(location.search))); }

/** A storage area that looks the real one up on every call (like the global would): in the demo it is the in-memory copy. */
function area(name, demoName) {
  const s = () => (DEMO ? window.__DT_DEMO[demoName] : window[name]);
  return {
    getItem: (k) => s().getItem(k),
    setItem: (k, v) => s().setItem(k, v),
    removeItem: (k) => s().removeItem(k),
    clear: () => s().clear(),
    key: (i) => s().key(i),
    get length() { return s().length; },
  };
}
export const ls = area('localStorage', 'storage');
export const ss = area('sessionStorage', 'session');
