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
import { getExternal, getActiveProfile, readProfileState, update, NLOG_CAP, NLOG_ID_RE, normNlogEntry } from './store.js';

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
const same = (a, b) => a.title === b.title && a.body === b.body && a.tag === b.tag && Math.abs(a.at - b.at) < DEDUPE_MS;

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
 * Move the inbox into the profile's synced `nlog`, dropping entries older than 7 days and keeping the newest NLOG_CAP. Not while
 * another person's profile is open (their data is shown instead of ours; it runs again when ours is back). Never throws.
 */
let flushing = null;
export function flushNotifications(now = Date.now()) {
  if (flushing) return flushing;
  flushing = (async () => {
    try {
      if (getExternal()) return false;
      const inbox = ((await tx('readonly', (s) => s.getAll())) || []).filter((e) => e && NLOG_ID_RE.test(String(e.id)));
      const cur = getActiveProfile() && readProfileState(getActiveProfile().id);
      const stale = cur && Object.values(cur.nlog || {}).some((e) => e.at < now - KEEP_MS);
      if (!inbox.length && !stale) return false;
      update((st) => {
        const log = st.nlog || (st.nlog = {});
        for (const e of inbox) {
          const rec = normNlogEntry(e);
          if (!rec || rec.at < now - KEEP_MS || log[e.id] || Object.values(log).some((x) => same(x, rec))) continue;
          log[e.id] = rec;
        }
        const ids = Object.keys(log).sort((a, b) => log[b].at - log[a].at || (a < b ? -1 : 1));
        ids.forEach((id, i) => { if (log[id].at < now - KEEP_MS || i >= NLOG_CAP) delete log[id]; });
      });
      if (inbox.length) await tx('readwrite', (s) => { inbox.forEach((e) => s.delete(e.id)); return null; });
      return true;
    } catch { return false; } finally { flushing = null; }
  })();
  return flushing;
}
/** This person's history, newest first: the synced `nlog` plus anything still in this device's inbox. */
async function ownEntries() {
  await flushNotifications();
  const now = Date.now();
  const st = getActiveProfile() && readProfileState(getActiveProfile().id);
  const out = new Map(Object.entries(st?.nlog || {}));
  try { for (const e of (await tx('readonly', (s) => s.getAll())) || []) { const r = normNlogEntry(e); if (r && NLOG_ID_RE.test(String(e.id)) && !out.has(e.id)) out.set(e.id, r); } } catch { /* ignore */ }
  return [...out].map(([id, e]) => ({ id, ...e })).filter((e) => e.at >= now - KEEP_MS).sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
}
/** Another person's history (owners): the `nlog` of their profile as this device holds it. */
async function personEntries(aid) {
  const HH = await import('./household.js');
  const p = (await HH.tabProfiles()).find((x) => x.aid === aid);
  const now = Date.now();
  return Object.entries(p?.data?.nlog || {}).map(([id, e]) => ({ id, ...e })).filter((e) => e.at >= now - KEEP_MS).sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
}
/** Entries newest first (own, or of person `aid` for an owner). */
export const listNotifications = (aid = null) => (aid ? personEntries(aid) : ownEntries());
export const fmtWhen = (ms) => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** The sheet: every notification this device showed in the last 7 days. A tap opens what the notification opened. */
export async function openNotifications({ aid = null, name = '' } = {}) {
  const body = h('div.notif-list', { id: 'notif-list' }, h('p.muted', 'Loading…'));
  const sheet = openSheet({ title: 'Notifications', content: [h('p.muted.small', aid ? `What ${name || 'they'} got on their devices in the last 7 days. It shows once their app has been opened and synced.` : 'What your devices showed you in the last 7 days.'), body] });
  const canOpen = (e) => !!e.url && (!aid || e.url.startsWith('#open/hhf/')); // another person's own tasks aren't in your app
  const rows = await listNotifications(aid);
  body.replaceChildren(...(rows.length ? rows.map((e) => {
    const inner = [h('span.notif-main', h('span.notif-title', e.title || 'Notification'), e.body ? h('span.notif-body', e.body) : null), h('span.notif-time', fmtWhen(e.at))];
    return canOpen(e)
      ? h('button.notif-row', { type: 'button', dataset: { url: e.url }, onclick: () => { sheet.close(); if (e.url.startsWith('#open/')) ctx.openDeepLink?.(e.url); else location.hash = e.url; } }, ...inner)
      : h('div.notif-row.static', ...inner);
  }) : [h('p.muted.notif-empty', icon('bell', { size: 18 }), ' Nothing in the last 7 days.')]));
}
