// A tapped notice, kept until its card shows.
// iOS can drop the service worker's message, and an update can reload the app before the card is up.
import { idb } from './pushKey.js';
import { isSheetOpen } from './ui.js';
import { checkNotices, initNoticeBar, noticeOpened } from './noticeBar.js';

const FRESH_MS = 60000, SETTLE_MS = 12000;
let open = () => {};
let opened = []; // { hash, when }
let handled = 0; // the newest tap dealt with

/** Every opened link reports here, so a tap that already arrived another way isn't opened twice. */
export const linkOpened = (hash) => { opened = [...opened.slice(-5), { hash, when: Date.now() }]; noticeOpened(hash); };
/** The worker's message: true when this page still has to open it. */
export function takeTap(at) {
  if (!at) return true;
  if (handled >= at) return false;
  handled = at;
  settle(at);
  return true;
}
/** A tap that came in as the page's address. */
export function keepTap(hash) {
  const at = Date.now();
  handled = at;
  idb('readwrite', (s) => s.put({ url: new URL(hash, location.href).href, at }, 'tap')).catch(() => {});
  settle(at);
}
const drop = (at) => idb('readwrite', (s) => { const r = s.get('tap'); r.onsuccess = () => { if (r.result?.at === at) s.delete('tap'); }; return r; }).catch(() => {});
function settle(at) {
  const end = Date.now() + SETTLE_MS;
  const t = setInterval(() => { if (isSheetOpen() || Date.now() > end) { clearInterval(t); drop(at); } }, 250);
}
export async function checkTap() {
  const tap = await idb('readonly', (s) => s.get('tap')).catch(() => null);
  if (!tap || !(tap.at > handled)) return;
  if (Date.now() - tap.at > FRESH_MS) { drop(tap.at); return; }
  let hash = '';
  try { const u = new URL(tap.url, location.href); if (u.origin === location.origin) hash = u.hash; } catch { /* no target */ }
  const already = opened.some((x) => x.hash === hash && x.when >= tap.at - 1000);
  if (takeTap(tap.at) && (hash.startsWith('#open/') || hash === '#today') && !already) open(hash);
}
export function initTapLink(openLink, fromWorker) {
  open = openLink;
  const look = () => { for (const ms of [0, 700, 2500]) setTimeout(checkTap, ms); }; // the tap can be written just after the app shows
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') look(); });
  window.addEventListener('focus', look);
  window.addEventListener('pageshow', look);
  // iOS can tell the worker that no window is open while one is.
  try {
    new BroadcastChannel('dailyTracker-worker').onmessage = (e) => {
      if (document.hidden) return; // another window, or this one before it shows: the kept tap is read then
      if (e.data?.type !== 'NOTICE') { fromWorker(e); return; }
      checkNotices();
      for (const ms of [3000, 6000, 12000]) setTimeout(checkTap, ms); // a tap on its banner neither hides nor shows the page
    };
  } catch { /* not supported */ }
  initNoticeBar(openLink);
  look();
}
