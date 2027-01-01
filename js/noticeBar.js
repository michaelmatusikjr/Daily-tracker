// Offers the card of a notification that wasn't opened: iPhones can lose its tap (webkit.org/b/268797).
import { idb } from './pushKey.js';
import { toast } from './ui.js';

const FRESH_MS = 10 * 60000, GONE_MS = 86400000, ARRIVED_MS = 1200, BACK_MS = 3200, RETRY_MS = 2000, SHOW_MS = 15000;
let open = null, shownAt = 0, timer = 0, up = null;

const hashOf = (url) => { try { const u = new URL(url, location.href); return u.origin === location.origin && u.hash.startsWith('#open/') ? u.hash : ''; } catch { return ''; } };
/** One transaction, so a notice the worker adds meanwhile isn't lost. */
const change = (fn) => idb('readwrite', (s) => { const r = s.get('notices'); r.onsuccess = () => { const was = Array.isArray(r.result) ? r.result : [], next = fn(was); if (next.length !== was.length) s.put(next, 'notices'); }; return r; });
export const addNotice = (n) => { if (hashOf(n.url)) change((l) => [...l.slice(-18), { ...n, at: Date.now() }]).then(checkNotices, () => {}); };
export function noticeOpened(hash) {
  if (up?.hash === hash) { up.close(); up = null; }
  change((l) => l.filter((n) => hashOf(n.url) !== hash)).catch(() => {});
}
const later = (ms) => { clearTimeout(timer); timer = setTimeout(checkNotices, ms); };
/** What the phone still shows wasn't tapped; an older one that is gone may have been. */
async function unseen(list) {
  const now = Date.now(), all = list.filter((n) => now - n.at < GONE_MS && hashOf(n.url));
  if (all.every((n) => now - n.at < FRESH_MS)) return all;
  const shown = await navigator.serviceWorker?.getRegistration().then((r) => r?.getNotifications()).catch(() => null);
  return all.filter((n) => now - n.at < FRESH_MS || (shown && !shown.some((x) => hashOf(x.data?.url) === hashOf(n.url))));
}
export async function checkNotices() {
  if (!open || document.hidden) return;
  const kept = await idb('readonly', (s) => s.get('notices')).catch(() => null);
  const fresh = await unseen(Array.isArray(kept) ? kept : []);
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
