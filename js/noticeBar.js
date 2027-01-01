// A notification that wasn't opened yet: a message in the app with a button for its card.
// iPhones can lose the tap on a notification (webkit.org/b/268797), and nothing tells the app that it happened.
import { idb } from './pushKey.js';
import { toast } from './ui.js';

const FRESH_MS = 10 * 60000, ARRIVED_MS = 1200, BACK_MS = 3200, RETRY_MS = 2000, SHOW_MS = 15000; // a tap that does arrive comes first
let open = null, shownAt = 0, timer = 0, up = null;

const hashOf = (url) => { try { const u = new URL(url, location.href); return u.origin === location.origin && u.hash.startsWith('#open/') ? u.hash : ''; } catch { return ''; } };
/** One transaction, so a notice the worker adds meanwhile isn't lost. */
const change = (fn) => idb('readwrite', (s) => { const r = s.get('notices'); r.onsuccess = () => { const was = Array.isArray(r.result) ? r.result : [], next = fn(was); if (next.length !== was.length) s.put(next, 'notices'); }; return r; });
/** The worker adds its own; this is for the notifications that the page shows. */
export const addNotice = (n) => { if (hashOf(n.url)) change((l) => [...l.slice(-18), { ...n, at: Date.now() }]).then(checkNotices, () => {}); };
/** Its card is opening: nothing left to offer. */
export function noticeOpened(hash) {
  if (up?.hash === hash) { up.close(); up = null; }
  change((l) => l.filter((n) => hashOf(n.url) !== hash)).catch(() => {});
}
const later = (ms) => { clearTimeout(timer); timer = setTimeout(checkNotices, ms); };
export async function checkNotices() {
  if (!open || document.hidden) return;
  const kept = await idb('readonly', (s) => s.get('notices')).catch(() => null);
  const fresh = (Array.isArray(kept) ? kept : []).filter((n) => Date.now() - n.at < FRESH_MS && hashOf(n.url));
  if (!fresh.length || document.hidden) return;
  const wait = Math.max(fresh.at(-1).at + ARRIVED_MS, shownAt + BACK_MS) - Date.now();
  if (wait > 0) { later(wait + 20); return; }
  const now = document.querySelector('#toasts .toast:not(.leaving)'), mine = now && up?.el === now;
  if ((now && !mine && now.querySelector('.toast-action')) || document.querySelector('.onboarding')) { later(RETRY_MS); return; } // never over an Undo
  await change((l) => l.filter((n) => !fresh.some((f) => f.at === n.at && f.url === n.url))).catch(() => {});
  const list = [...new Map([...(mine ? up.list : []), ...fresh].map((n) => [hashOf(n.url), n])).values()], n = list.at(-1), many = list.length > 1;
  const hash = many ? '#open/notifs' : hashOf(n.url);
  const close = toast(many ? `${list.length} new notifications` : [n.title, n.body].filter(Boolean).join(' · '), { action: many ? 'See them' : 'Open', onAction: () => { up = null; open(hash); }, duration: SHOW_MS, force: true, anywhere: true });
  up = close ? { hash, list, close, el: document.querySelector('#toasts .toast') } : null;
}
export function initNoticeBar(openLink) {
  open = openLink; shownAt = Date.now();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { shownAt = Date.now(); checkNotices(); } });
  checkNotices();
}
