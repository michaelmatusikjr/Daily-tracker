// Demo mode, layer 2 (layer 1 is js/demo-boot.js). demo.html runs the real app on a practice copy of the data:
//   - `DEMO` is true there only; `ls` / `ss` are THE way the app reaches localStorage / sessionStorage.
//     Never write `localStorage` or `sessionStorage` anywhere else under js/ (tests/t76.js greps for it).
//   - In the demo they are the in-memory stores made by demo-boot.js, seeded here from js/demoData.js, so the real data
//     is never read or written. app.js skips the start-ups that would reach outside (service worker, push, sync, weather...),
//     and the modules that use IndexedDB refuse to open it (`DEMO` check).
import { seedDemo } from './demoData.js';

// The page itself says it is the practice copy (demo.html has <meta name="dt-practice">): the address is not trusted (GitHub Pages
// also serves it without ".html"). If the browser doors could not be closed (demo-boot.js missing or incomplete), nothing starts.
const practicePage = typeof document !== 'undefined' && !!document.querySelector('meta[name="dt-practice"]');
if (practicePage && (!window.__DT_DEMO || window.__DT_DEMO.incomplete)) {
  throw new Error('demo-boot.js did not run completely: refusing to start the practice copy on real data.');
}
export const DEMO = !!window.__DT_DEMO;
if (DEMO && window.top === window && !/[?&]nobanner\b/.test(location.search)) {
  // Opened on its own (not inside What's new): say what it is.
  const bar = document.createElement('div');
  bar.setAttribute('role', 'note');
  bar.style.cssText = 'position:fixed;left:0;right:0;top:0;z-index:2147483000;padding:6px 12px;font:600 13px system-ui,sans-serif;text-align:center;background:#1d1a17;color:#fff6e6';
  bar.append('Practice copy – nothing here is saved · ');
  const a = document.createElement('a'); a.href = './'; a.textContent = 'Open the app'; a.style.color = 'inherit';
  bar.append(a);
  (document.body || document.documentElement).append(bar);
}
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
