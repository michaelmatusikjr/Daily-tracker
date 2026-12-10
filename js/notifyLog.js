// Notification history (#170): every notification this person's devices showed (reminders, assigned, follow / watch done and past
// due, not-completed-by, nudges), newest first, kept 7 days. The service worker writes an entry to a small per-device INBOX
// (IndexedDB `dailyTracker-notifs` › `log`, keyPath `id`: sw.js has a copy of `addToInbox`) when it shows a push, and
// `showNotification` (js/notify.js) writes one for the in-app timers. The app MOVES inbox entries into the profile's synced data
// (`nlog` = { <entry id>: { at, title, body, url, tag } }, records `<pid>/nlog/<id>`, schema 22) whenever it is open (start, back to
// the foreground, a worker message, opening the sheet), so the person's own list merges all their devices and owners can read it
// (Settings › Household › <person> › Notifications). Entries older than 7 days are deleted, at most NLOG_CAP (200) are kept. No
// unread state anywhere. An entry reaches owners only after the person's app has been opened and synced.
import { h, openSheet } from './ui.js';
import { icon } from './icons.js';
import { ctx } from './ctx.js';
import { getExternal, getActiveProfile, readProfileState, update, NLOG_CAP, NLOG_ID_RE, NLOG_SLOTS, normNlogEntry } from './store.js';

export const DB = 'dailyTracker-notifs', STORE = 'log';
export const KEEP_MS = 7 * 86400000, DEDUPE_MS = 10 * 60000;

function open() {
  return new Promise((resolve, reject) => {
    let req;
    try { req = indexedDB.open(DB, 1); } catch (e) { reject(e); return; }
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
/** Run `fn(store)` in one transaction; resolves with fn's request result. */
async function tx(mode, fn) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const r = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(r && r.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  } finally { db.close(); }
}
/** Only a relative same-app hash is kept as a target. */
export function hashOf(url) {
  try { const u = new URL(url || './', location.href); return u.origin === location.origin && /^#(open\/[^\s]{1,400}|today)$/.test(u.hash) && !u.hash.includes('..') ? u.hash : ''; } catch { return ''; }
}
const newId = (at) => at.toString(36) + Math.random().toString(36).slice(2, 6).padEnd(4, '0');
/** The same notification (also shown on two devices): within 10 minutes, the same tag, or the same title and body. */
const same = (a, b) => Math.abs(a.at - b.at) < DEDUPE_MS && ((!!a.tag && a.tag === b.tag) || (a.title === b.title && a.body === b.body));
/** Newest first, entries older than 7 days dropped, duplicates across devices counted once. */
function tidy(list, now = Date.now()) {
  const out = [];
  for (const e of list.filter((x) => x.at >= now - KEEP_MS).sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1))) if (!out.some((k) => same(k, e))) out.push(e);
  return out;
}
/** This device's slot ids: a stable 5-character device id (localStorage; a new one after Erase) + a ring counter, so one device never uses more than NLOG_SLOTS keys. */
function nextSlot() {
  let dev = '', n = 0;
  try {
    dev = localStorage.getItem('dailyTracker:nlogDev') || '';
    if (!/^[a-z0-9]{5}$/.test(dev)) { dev = Array.from({ length: 5 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join(''); localStorage.setItem('dailyTracker:nlogDev', dev); }
    n = Number(localStorage.getItem('dailyTracker:nlogN')) || 0;
    localStorage.setItem('dailyTracker:nlogN', String((n + 1) % NLOG_SLOTS));
  } catch { dev = dev || 'nodev'; n = Math.floor(Math.random() * NLOG_SLOTS); }
  return `${dev}${n % NLOG_SLOTS}`;
}

/** Add an entry to this device's inbox (the same tag, title and body within 10 minutes counts once), then move the inbox on. */
export async function recordNotification({ title, body, url = '', tag = '', at = Date.now() }) {
  try {
    const rec = normNlogEntry({ at, title, body, url: hashOf(url), tag });
    if (!rec) return false;
    const inbox = (await tx('readonly', (s) => s.getAll())) || [];
    if (inbox.some((e) => same(e, rec))) return false;
    await tx('readwrite', (s) => s.add({ id: newId(at), ...rec }));
    flushNotifications();
    return true;
  } catch { return false; }
}
/**
 * 2.1 (#172 item 15): inbox entries of household pushes the service worker couldn't read carry the sealed text (`hh`). Open them with
 * this page's keys and write the readable title / body / tap target back (a thanks then says who sent it and what they wrote).
 * → the ids still sealed and younger than a day (they stay in the inbox until the keys arrive; older ones move on as they are).
 */
async function openSealedEntries(inbox, now) {
  const keep = new Set();
  const sealed = inbox.filter((e) => e.hh && typeof e.hh === 'object');
  if (!sealed.length) return keep;
  let W = null;
  try { W = await import('./watch.js'); } catch { /* not available */ }
  for (const e of sealed) {
    const t = W ? await W.openSealed(e.hh) : null;
    if (t) {
      Object.assign(e, { title: t.title || e.title, body: t.body, url: t.url || e.url }); delete e.hh;
      try { await tx('readwrite', (s) => s.put(e)); } catch { /* moved below anyway */ }
    } else if (now - (e.at || 0) < 86400000) keep.add(e.id);
  }
  return keep;
}
/**
 * Move the inbox into the profile's synced `nlog`, dropping entries older than 7 days and keeping the newest NLOG_CAP. Not while
 * another person's profile is open (their data is shown instead of ours; it runs again when ours is back). Never throws.
 */
let flushing = null, dirty = false;
export function flushNotifications(now = Date.now()) {
  if (flushing) { dirty = true; return flushing; } // L5: run once more after the running flush
  flushing = (async () => {
    try {
      if (getExternal()) return false;
      const all = ((await tx('readonly', (s) => s.getAll())) || []).filter((e) => e && typeof e.id === 'string');
      const held = await openSealedEntries(all, now);
      const inbox = all.filter((e) => !held.has(e.id));
      const cur = getActiveProfile() && readProfileState(getActiveProfile().id);
      const stale = cur && Object.values(cur.nlog || {}).some((e) => e.at < now - KEEP_MS);
      if (!inbox.length && !stale) return false;
      let aborted = false;
      const ok = update((st) => {
        if (getExternal()) { aborted = true; return; } // M3: another person's profile came open meanwhile: nothing is written into it
        const log = st.nlog || (st.nlog = {});
        for (const e of inbox) {
          const rec = normNlogEntry(e);
          if (!rec || rec.at < now - KEEP_MS || Object.values(log).some((x) => same(x, rec))) continue;
          log[nextSlot()] = rec; // overwrites the oldest slot of this device once the ring is full
        }
        const ids = Object.keys(log).sort((a, b) => log[b].at - log[a].at || (a < b ? -1 : 1));
        ids.forEach((id, i) => { if (log[id].at < now - KEEP_MS || i >= NLOG_CAP) delete log[id]; });
      });
      if (!aborted && ok && inbox.length) await tx('readwrite', (s) => { inbox.forEach((e) => s.delete(e.id)); return null; });
      return !aborted && !!ok;
    } catch { return false; } finally {
      flushing = null;
      if (dirty) { dirty = false; flushNotifications(); }
    }
  })();
  return flushing;
}
/** This person's history, newest first: the synced `nlog` plus anything still in this device's inbox. */
async function ownEntries() {
  await flushNotifications();
  const now = Date.now();
  const st = getActiveProfile() && readProfileState(getActiveProfile().id);
  const out = new Map(Object.entries(st?.nlog || {}));
  try { for (const e of (await tx('readonly', (s) => s.getAll())) || []) { const r = normNlogEntry(e); if (r && !out.has('i:' + e.id)) out.set('i:' + e.id, r); } } catch { /* ignore */ }
  return tidy([...out].map(([id, e]) => ({ id, ...e })), now);
}
/** Another person's history (owners): the `nlog` of their profile as this device holds it. */
async function personEntries(aid) {
  const HH = await import('./household.js');
  const p = (await HH.tabProfiles()).find((x) => x.aid === aid);
  const now = Date.now();
  return tidy(Object.entries(p?.data?.nlog || {}).map(([id, e]) => ({ id, ...e })), now);
}
/**
 * 2.1 (#172 item 18): the item a history entry (by tag) opens, once its text is readable (an unreadable household push opens the history
 * at its entry; the app opens the sealed text with its keys and goes on to the item). Thank-you notes stay in the history (their message).
 */
export async function itemLinkOf(tag) {
  if (!tag || /^thanks:/.test(tag)) return null;
  const e = (await listNotifications()).find((x) => x.tag === tag);
  return e && typeof e.url === 'string' && /^#open\/(?!notifs)/.test(e.url) ? e.url : null;
}
/** Entries newest first (own, or of person `aid` for an owner). */
export const listNotifications = (aid = null) => (aid ? personEntries(aid) : ownEntries());
export const fmtWhen = (ms) => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** The sheet: every notification this device showed in the last 7 days. A tap opens what the notification opened. */
export async function openNotifications({ aid = null, name = '', focus = '' } = {}) {
  const body = h('div.notif-list', { id: 'notif-list' }, h('p.muted', 'Loading…'));
  const sheet = openSheet({ title: 'Notifications', content: [h('p.muted.small', aid ? `What ${name || 'they'} got on their devices in the last 7 days. It shows once their app has been opened and synced.` : 'What your devices showed you in the last 7 days.'), body] });
  const canOpen = (e) => !!e.url && (!aid || e.url.startsWith('#open/hhf/')); // another person's own tasks aren't in your app
  const rows = await listNotifications(aid);
  body.replaceChildren(...(rows.length ? rows.map((e) => {
    const inner = [h('span.notif-main', h('span.notif-title', e.title || 'Notification'), e.body ? h('span.notif-body', e.body) : null), h('span.notif-time', fmtWhen(e.at))];
    const hit = !!focus && e.tag === focus; // a thanks push opens the history at its entry (#171 item 10)
    return canOpen(e)
      ? h('button.notif-row' + (hit ? '.focus' : ''), { type: 'button', dataset: { url: e.url }, onclick: () => { sheet.close(); if (e.url.startsWith('#open/')) ctx.openDeepLink?.(e.url); else location.hash = e.url; } }, ...inner)
      : h('div.notif-row.static' + (hit ? '.focus' : ''), ...inner);
  }) : [h('p.muted.notif-empty', icon('bell', { size: 18 }), ' Nothing in the last 7 days.')]));
  body.querySelector('.focus')?.scrollIntoView?.({ block: 'center' });
}
