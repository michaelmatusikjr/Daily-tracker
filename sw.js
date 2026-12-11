// Daily Tracker service worker: cache-first app shell, versioned cache.
// Bump VERSION whenever any app file changes so clients get the update.
const VERSION = '2.4.2';
const CACHE = `daily-tracker-${VERSION}`;
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/styles.css',
  './js/app.js',
  './js/actions.js',
  './js/ctx.js',
  './js/dates.js',
  './js/forms.js',
  './js/icons.js',
  './js/logic.js',
  './js/notify.js',
  './js/notifyLog.js',
  './js/onboarding.js',
  './js/whatsNew.js',
  './js/biblePlans.js',
  './js/bibleLogic.js',
  './js/biblePlan.js',
  './js/sleep.js',
  './js/firstRun.js',
  './js/eraseDevice.js',
  './js/views/journalStats.js',
  './js/invites.js',
  './js/google.js',
  './js/info.js',
  './js/colorPick.js',
  './js/friends.js',
  './js/ownServer.js',
  './js/nudge.js',
  './js/setup.js',
  './js/platform.js',
  './js/parse.js',
  './js/profiles.js',
  './js/pwa.js',
  './js/reminders.js',
  './js/store.js',
  './js/store/allProfiles.js',
  './js/store/legacy.js',
  './js/store/normalize.js',
  './js/store/profiles.js',
  './js/store/runtime.js',
  './js/store/schema.js',
  './js/store/syncHelpers.js',
  './js/store/workoutData.js',
  './js/theme.js',
  './js/ui.js',
  './js/header.js',
  './js/views/stats.js',
  './js/statsLogic.js',
  './js/monthGrid.js',
  './js/rowSwipe.js',
  './js/counterPad.js',
  './js/keyboard.js',
  './js/pushKey.js',
  './js/views/habitDetail.js',
  './js/views/habits.js',
  './js/views/settings.js',
  './js/views/habitStats.js',
  './js/views/journal.js',
  './js/journalForm.js',
  './js/takeover.js',
  './js/motion.js',
  './js/views/today.js',
  './js/views/widgets.js',
  './js/views/workouts.js',
  './js/workoutForm.js',
  './js/activeWorkout.js',
  './js/barbell.js',
  './js/barbellArt.js',
  './js/implementArt.js',
  './js/prCelebration.js',
  './js/itemMenu.js',
  './js/taskView.js',
  './js/habitSheet.js',
  './js/attachments.js',
  './js/clearCompleted.js',
  './js/views/completed.js',
  './js/habitIcon.js',
  './js/noZoom.js',
  './js/cropper.js',
  './js/picker.js',
  './js/push.js',
  './js/pushConfig.js',
  './js/sync.js',
  './js/sync/accountMgmt.js',
  './js/sync/acctRecords.js',
  './js/sync/api.js',
  './js/sync/approve.js',
  './js/sync/approveWrap.js',
  './js/sync/combineMarkers.js',
  './js/sync/apply.js',
  './js/sync/push.js',
  './js/sync/combineSync.js',
  './js/sync/cycle.js',
  './js/sync/diff.js',
  './js/sync/files.js',
  './js/sync/flatten.js',
  './js/sync/google.js',
  './js/sync/keys.js',
  './js/sync/passkeys.js',
  './js/sync/recovery.js',
  './js/sync/signIn.js',
  './js/sync/securityUpdate.js',
  './js/sync/shadows.js',
  './js/sync/state.js',
  './js/sync/status.js',
  './js/sync/wiring.js',
  './js/syncCrypto.js',
  './js/household.js',
  './js/household/core.js',
  './js/household/cycle.js',
  './js/household/external.js',
  './js/household/family.js',
  './js/household/flows.js',
  './js/household/records.js',
  './js/household/spaceSync.js',
  './js/household/status.js',
  './js/household/trust.js',
  './js/householdUi.js', './js/myReminders.js',
  './js/extGuard.js',
  './js/family.js',
  './js/freshGate.js',
  './js/familyDetails.js',
  './js/familyRemind.js',
  './js/assignUi.js',
  './js/combine.js',
  './js/views/familyRows.js',
  './js/householdTab.js',
  './js/householdHistory.js',
  './js/archivedTasks.js',
  './js/watch.js',
  './js/hhRemind.js',
  './js/thanks.js',
  './js/thanksArt.js',
  './js/householdItems.js',
  './js/householdOrder.js',
  './js/upcomingReminders.js',
  './js/fileSync.js',
  './js/account.js',
  './js/account/afterSignIn.js',
  './js/account/flows.js',
  './js/account/manage.js',
  './js/account/pages.js',
  './js/account/panel.js',
  './js/account/shared.js',
  './js/acctUi.js',
  './js/secUpdate.js',
  './js/deviceLink.js',
  './js/workouts.js',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
  );
  // No skipWaiting here: the page activates the new worker itself once the user isn't busy
  // (no open sheet, no typed text), then reloads (js/pwa.js).
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('daily-tracker-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
    // Tell every open tab a new version is live, so tabs running older code reload.
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    clients.forEach((c) => c.postMessage({ type: 'APP_UPDATED', version: VERSION }));
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    // App shell: serve cached index.html (works offline), fall back to network.
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match('./index.html');
      if (cached) return cached;
      try { return await fetch(req); } catch { return Response.error(); }
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req, { ignoreSearch: true });
    if (cached) return cached;
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    } catch {
      return new Response('', { status: 504, statusText: 'Offline' });
    }
  })());
});

// ---------- Notifications ----------
/** Only URLs inside this app (relative to the SW scope) are ever opened. */
function appUrl(url) {
  try {
    const u = new URL(url || './', self.registration.scope);
    return u.origin === self.location.origin && u.href.startsWith(self.registration.scope) ? u.href : self.registration.scope;
  } catch { return self.registration.scope; }
}

// The reminder's text arrives encrypted ({ enc, id, url, tag }): js/pushKey.js explains the key. This is a small copy of
// its reading side (a classic service worker can't import the module).
function pushDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('dailyTracker-push', 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('kv')) req.result.createObjectStore('kv'); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function pushKv(mode, fn) {
  const db = await pushDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('kv', mode);
      const r = fn(tx.objectStore('kv'));
      tx.oncomplete = () => resolve(r.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}
const unb64 = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4)), (c) => c.charCodeAt(0));
/** enc = kid (11 chars) + base64url(iv ‖ ciphertext). Returns { text } or { text: null, flag } (flag: tell the app to re-send). */
async function decryptReminder(enc, id) {
  const rec = await pushKv('readonly', (s) => s.get('reminder'));
  if (!rec || !rec.key) return { text: null, flag: true }; // no key at all: the app makes a new one
  const kid = String(enc).slice(0, 11);
  if (rec.kid !== kid) return { text: null, flag: true }; // made under another key: the app re-sends its rules under the current one (#67)
  try {
    const raw = unb64(String(enc).slice(11));
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12), additionalData: new TextEncoder().encode(String(id)) }, rec.key, raw.slice(12));
    const o = JSON.parse(new TextDecoder().decode(pt));
    return { text: { title: String(o.title || ''), body: String(o.body || '') } };
  } catch { return { text: null, flag: true }; } // the current key can't read it
}

/**
 * What an unreadable household push says, by its non-secret `kind` (server 2.0.0; SYNC.md › 2.0 rotation, thanks, push kind, follow #4).
 * Never "Household update" with nothing to tap: its tap opens Notification history (#open/notifs).
 */
const HH_UNREADABLE = {
  done: ['A task you follow was completed', 'Open Daily Tracker to see which'],
  pastdue: ['A task you follow is past due', 'Open Daily Tracker to see which'],
  nudge: ['Someone nudged you', 'Open Daily Tracker to see more'],
  assign: ['You were assigned a task', 'Open Daily Tracker to see it'],
  reminder: ['A household reminder', 'Open Daily Tracker to see it'],
  thanks: ['Someone said thank you', 'Open Daily Tracker to read it'],
  dofor: ['Someone did a task for you', 'Open Daily Tracker to say thanks'],
};
/**
 * A household push { hh: { kr, e, id, enc, kind } } (a watched item done / past due, a nudge; SYNC.md › Stage 4b as built): enc = base64url(iv ‖
 * AES-GCM({ title, body })) under the notifyKey of keyring `kr` at epoch `e` (kept by the page in the `hh` map, js/pushKey.js),
 * AAD = id. Returns { title, body } or null when this device can't read it (the caller shows a generic notification).
 */
async function decryptHousehold(hh) {
  try {
    const map = await pushKv('readonly', (s) => s.get('hh'));
    const key = map && map[`${hh.kr}|${hh.e}`];
    if (!key) return null;
    const raw = unb64(String(hh.enc));
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12), additionalData: new TextEncoder().encode(String(hh.id)) }, key, raw.slice(12));
    const o = JSON.parse(new TextDecoder().decode(pt));
    // #156/#157: the tap target travels inside the ciphertext; only a relative "#open/…" hash is ever used (the server's url otherwise).
    const url = typeof o.url === 'string' && /^#open\/[A-Za-z0-9._~%!*'()\/-]{1,400}$/.test(o.url) && !o.url.includes('..') ? o.url : null;
    return { title: String(o.title || '').slice(0, 160), body: String(o.body || '').slice(0, 240), url };
  } catch { return null; }
}

// Notification history (#170; js/notifyLog.js is the page's side: same database, entry shape and rules). Every notification this worker
// shows is first written to this device's INBOX; the app moves the inbox into the profile's synced history when it is open (it is
// told below). Entries older than 7 days are dropped and at most 200 are kept. Best effort: never stops the notification.
async function logShown(title, body, url, tag, hh = null) {
  try {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('dailyTracker-notifs', 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('log')) req.result.createObjectStore('log', { keyPath: 'id' }); };
      req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
    });
    try {
      const run = (mode, fn) => new Promise((resolve, reject) => {
        const t = db.transaction('log', mode); const r = fn(t.objectStore('log'));
        t.oncomplete = () => resolve(r && r.result); t.onerror = () => reject(t.error); t.onabort = () => reject(t.error);
      });
      const now = Date.now();
      let hash = '';
      try { const h = new URL(url || './', self.registration.scope).hash; hash = /^#(open\/[^\s]{1,400}|today)$/.test(h) && !h.includes('..') ? h : ''; } catch { /* no target */ }
      const rec = { at: now, title: String(title || '').slice(0, 160), body: String(body || '').slice(0, 240), url: hash, tag: String(tag || '').slice(0, 128) };
      if (!rec.title && !rec.body) return;
      const all = (await run('readonly', (s) => s.getAll())) || [];
      if (all.some((e) => Math.abs(now - e.at) < 600000 && ((!!rec.tag && rec.tag === e.tag) || (e.title === rec.title && e.body === rec.body)))) return;
      const sorted = all.sort((a, b) => b.at - a.at);
      const drop = sorted.filter((e, i) => e.at < now - 7 * 86400000 || i >= 199);
      const id = now.toString(36) + Math.random().toString(36).slice(2, 6).padEnd(4, '0');
      await run('readwrite', (s) => { s.add({ id, ...rec, ...(hh ? { hh } : {}) }); drop.forEach((e) => s.delete(e.id)); return null; });
      try { for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) c.postMessage({ type: 'NOTIF_LOGGED' }); } catch { /* no window */ }
    } finally { db.close(); }
  } catch { /* history is best effort */ }
}

/** The history is written AFTER the notification is shown, and waits at most about 1 s (a blocked database never delays or prevents a notification). */
const logQuick = (title, body, url, tag, hh = null) => Promise.race([logShown(title, body, url, tag, hh), new Promise((r) => setTimeout(r, 1000))]);

/** A reminder sent by the push server (see server/): { enc, id, url, tag }; enc = the encrypted { title, body }. */
async function onPush(event) {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = {}; }
  if (d.hh && typeof d.hh === 'object') {
    // Never an error and never a missing notification: iOS needs every push to show one.
    const t = await decryptHousehold(d.hh);
    // Unreadable (no key for that keyring and epoch): a kind-specific text, the tap opens Notification history, and the page is told to
    // republish its keys and sync (flag `hhUnreadable`, read by js/pushKey.js).
    let generic = HH_UNREADABLE[d.hh.kind] || ['Household update', 'Open Daily Tracker to see it'];
    if (!t) { try { await pushKv('readwrite', (s) => s.put(Date.now(), 'hhUnreadable')); } catch { /* ignore */ } }
    // 2.1 (#172 item 18): the people's names (the page's `hhNames` map). `from` = the server-proven sender (done, nudge, assign, thanks,
    // did-it-for-you); a person's own keyring `kr` (not hk:/ok:) = whose item it is (a person watch, a past-due of their task).
    let names = {};
    try { names = (await pushKv('readonly', (s) => s.get('hhNames'))) || {}; } catch { /* unknown: generic */ }
    const nameOf = (aid) => (typeof aid === 'string' && typeof names[aid] === 'string' && names[aid]) || null;
    const sender = nameOf(d.hh.from), owner = /^(hk|ok):/.test(String(d.hh.kr || '')) ? null : nameOf(d.hh.kr);
    if (!t) {
      // As specific as the encryption allows: the person, and the item once the app is opened (Notification history opens it with the app's keys).
      if (d.hh.kind === 'done' && sender) generic = ['A task you follow was completed', `Checked off by ${sender}. Tap to see which.`];
      else if (d.hh.kind === 'pastdue' && owner) generic = [`${owner}’s task is past due`, 'Tap to see which'];
      else if (d.hh.kind === 'nudge' && sender) generic = [`${sender} nudged you`, 'Tap to see which task'];
      else if (d.hh.kind === 'assign' && sender) generic = [`${sender} assigned you a task`, 'Tap to see which'];
    }
    // Readable but without a name (the doer's device didn't know it): the proven poster.
    let tBody = t ? t.body : '';
    if (t && d.hh.kind === 'done' && (!tBody || tBody === 'Completed') && sender) tBody = `Completed by ${sender}`;
    // An unreadable one opens Notification history at its entry; the app opens the sealed text there and goes on to the item.
    const tapTo = t ? (t.url || d.url) : './#open/notifs' + (d.tag ? '/' + encodeURIComponent(String(d.tag)) : '');
    const opts = { body: t ? tBody : generic[1], data: { url: appUrl(tapTo) }, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' };
    if (d.tag) opts.tag = String(d.tag);
    let title = t && t.title ? t.title : generic[0];
    // thanks / dofor: the SERVER names the sender (`hh.from`); any sender name inside the ciphertext is ignored. The ciphertext's title is the
    // message (thanks) or the task (dofor). 2.1 (#172 item 15): an unreadable one still names its sender (the page's `hhNames` map: the
    // server only adds the account id, which it knows anyway; no text leaves the end-to-end encryption).
    if (d.hh.kind === 'thanks' || d.hh.kind === 'dofor') {
      const who = sender;
      if (t) title = (d.hh.kind === 'thanks' ? `${who || 'Someone'}: ${t.title || 'Thank you!'}` : `${who || 'Someone'} did ${t.title || 'a task'} for you`).slice(0, 160);
      else if (who) title = (d.hh.kind === 'thanks' ? `${who} said thank you` : `${who} did a task for you`).slice(0, 160);
    }
    await self.registration.showNotification(title, opts);
    // Unreadable: the sealed text goes into the history entry too, so the app can open it once it holds the key (js/notifyLog.js).
    const sealed = t ? null : { kr: String(d.hh.kr || ''), e: Number(d.hh.e) || 0, id: String(d.hh.id || ''), enc: String(d.hh.enc || ''), kind: String(d.hh.kind || ''), ...(typeof d.hh.from === 'string' ? { from: d.hh.from } : {}) };
    return logQuick(title, opts.body, opts.data.url, d.tag, sealed);
  }
  // iOS requires every push to show a notification: when the text can't be read, a generic one (the app then re-sends its rules).
  let title = 'Reminder', body = 'Open Daily Tracker to see it';
  if (d.enc) {
    try {
      const r = await decryptReminder(d.enc, d.id);
      if (r.text) { title = r.text.title || title; body = r.text.body; }
      else if (r.flag) await pushKv('readwrite', (s) => s.put(Date.now(), 'decryptFailed'));
    } catch { /* storage unavailable: generic notification */ }
  } else {
    // A rule with no encrypted text at all (stored before 1.18.0): the app sends its schedule again (#67).
    try { await pushKv('readwrite', (s) => s.put(Date.now(), 'decryptFailed')); } catch { /* ignore */ }
  }
  const opts = { body, data: { url: appUrl(d.url) }, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' };
  if (d.tag) opts.tag = String(d.tag); // same tag as an in-app reminder for the same occurrence: no duplicates
  await self.registration.showNotification(title, opts);
  return logQuick(title, body, opts.data.url, d.tag);
}
self.addEventListener('push', (event) => { event.waitUntil(onPush(event)); });

/** Focus an open window (and show the reminder's day there), or open the app at its URL. */
async function onNotificationClick(event) {
  event.notification.close();
  const url = appUrl(event.notification.data && event.notification.data.url);
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const client = all.find((c) => c.url.startsWith(self.registration.scope)) || all[0];
  if (client && 'focus' in client) {
    client.postMessage({ type: 'OPEN_URL', url });
    return client.focus();
  }
  return self.clients.openWindow(url);
}
self.addEventListener('notificationclick', (event) => { event.waitUntil(onNotificationClick(event)); });
