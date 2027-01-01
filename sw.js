// Service worker: cache-first app shell, versioned cache. Bump VERSION whenever any app file changes.
const VERSION = '4.43.2';
const CACHE = `daily-tracker-${VERSION}`;
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/styles.css', './css/toast.css',
  './css/calendar.css',
  './css/stats.css',
  './css/asks.css',
  './css/today.css',
  './css/guide.css', './css/guide-looks.css', './css/guide-cheer.css', './css/guide-motion.css',
  './css/portrait.css', './css/find.css',
  './js/app.js',
  './js/actions.js',
  './js/ctx.js',
  './js/guide/index.js',
  './js/guide/screens.js',
  './js/guide/review.js',
  './js/guide/added.js',
  './js/guide/past.js',
  './js/guide/pastLogic.js',
  './js/guide/progress.js', './js/guide/history.js',
  './js/guide/stats.js',
  './js/guide/progressLogic.js',
  './js/guide/data.js',
  './js/pushServer.js', './js/guide/account.js', './js/guide/few.js',
  './js/guide/act.js', './js/guide/away.js', './js/guide/news.js', './js/guide/settings.js',
  './js/guide/list.js', './js/guide/work.js', './js/guide/habits.js', './js/guide/household.js', './js/guide/tasks.js', './js/guide/their.js', './js/guide/ahead.js', './js/guide/followed.js', './js/guide/forOther.js', './js/guide/whoDid.js', './js/guide/houseDay.js', './js/guide/aheadLogic.js', './js/guide/remind.js', './js/guide/lists.js', './js/trackPrefs.js',
  './js/guide/rules.js',
  './js/guide/motion.js', './js/guide/backdrop.js', './js/guide/entrance.js', './js/guide/cheer.js', './js/guide/looks.js', './js/guide/face.js', './js/guide/mark.js', './js/guide/find.js',
  './js/dates.js',
  './js/forms.js',
  './js/icons.js',
  './js/logic.js',
  './js/notify.js',
  './js/notifyLog.js',
  './js/noticeLink.js',
  './js/onboarding.js',
  './js/whatsNew.js',
  './js/biblePlans.js',
  './js/bibleLogic.js',
  './js/biblePlan.js',
  './js/sleep.js',
  './js/backup.js', './js/accentPicker.js', './js/notifSwitch.js',
  './js/eraseDevice.js',
  './js/views/sleepStats.js',
  './js/invites.js',
  './js/google.js',
  './js/info.js',
  './js/colorPick.js',
  './js/friends.js',
  './js/ownServer.js',
  './js/nudge.js',
  './js/setup.js',
  './js/platform.js',
  './js/profiles.js',
  './js/pwa.js', './js/taps.js',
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
  './js/toast.js',
  './js/header.js',
  './js/views/stats.js', './js/views/taskStats.js', './js/views/habitsTab.js', './js/taskHistory.js', './js/taskLog.js', './js/houseHabits.js', './js/sharedPast.js',
  './js/statsLogic.js',
  './js/pulseLogic.js',
  './js/monthGrid.js',
  './js/rowSwipe.js',
  './js/counterPad.js',
  './js/keepAwake.js',
  './js/keyboard.js',
  './js/pinBars.js',
  './js/portrait.js',
  './js/pushKey.js',
  './js/views/habitDetail.js',
  './js/views/habits.js',
  './js/views/settings.js',
  './js/views/habitStats.js',
  './js/takeover.js',
  './js/tapLink.js',
  './js/motion.js',
  './js/views/today.js',
  './js/views/todayDone.js',
  './js/addArc.js',
  './js/remindersNotice.js',
  './js/views/todayChips.js',
  './js/todayView.js',
  './js/dayCount.js',
  './js/drafts.js',
  './js/views/widgets.js',
  './js/views/workouts.js',
  './js/workoutForm.js',
  './js/activeWorkout.js',
  './js/setFlip.js',
  './js/barbell.js',
  './js/barbellArt.js',
  './js/implementArt.js',
  './js/prCelebration.js',
  './js/itemMenu.js',
  './js/taskView.js',
  './js/habitSheet.js',
  './js/clearCompleted.js',
  './js/dropPhotos.js',
  './js/habitIcon.js',
  './js/noZoom.js',
  './js/cropper.js',
  './js/picker.js',
  './js/push.js',
  './js/pushConfig.js',
  './js/sync.js',
  './js/sync/accountEdit.js',
  './js/sync/accountMgmt.js',
  './js/sync/acctRecords.js',
  './js/sync/api.js',
  './js/sync/combineMarkers.js',
  './js/sync/apply.js',
  './js/sync/push.js',
  './js/sync/cycle.js',
  './js/sync/diff.js',
  './js/sync/dropKeys.js',
  './js/sync/files.js',
  './js/sync/flatten.js',
  './js/sync/google.js',
  './js/sync/keys.js',
  './js/sync/passkeys.js',
  './js/sync/signIn.js',
  './js/sync/session.js',
  './js/sync/shadows.js',
  './js/sync/state.js',
  './js/sync/status.js',
  './js/sync/wiring.js',
  './js/syncCrypto.js',
  './js/household.js',
  './js/household/ahead.js',
  './js/household/asks.js',
  './js/household/core.js',
  './js/household/errors.js',
  './js/household/cycle.js',
  './js/household/external.js',
  './js/household/family.js', './js/household/names.js',
  './js/household/flows.js',
  './js/household/records.js',
  './js/household/spaceSync.js',
  './js/household/status.js',
  './js/householdUi.js', './js/householdActions.js', './js/householdReset.js', './js/householdGoogle.js', './js/householdPhoto.js', './js/avatarPicker.js', './js/taskEmoji.js', './js/taskPicField.js', './js/myReminders.js',
  './js/extGuard.js',
  './js/family.js',
  './js/turns.js',
  './js/follow.js',
  './js/away.js', './js/awayPlan.js', './js/awayBack.js', './js/familyMove.js', './js/famWhen.js',
  './js/taskEdit.js', './js/finish.js', './js/askWhen.js', './js/pickSheet.js', './js/pastBox.js', './js/habitRules.js', './js/habitScore.js', './js/familySave.js', './js/backStep.js', './js/workoutLeft.js', './js/leftWorkout.js', './js/finishSheet.js', './js/sync/merge.js', './js/sync/heal.js', './js/habitPause.js', './js/repeats.js', './js/repeatField.js', './js/serverRepeat.js', './js/lastDone.js', './js/findLogic.js', './js/find.js', './js/store/hash.js',
  './js/freshGate.js',
  './js/gateTimes.js',
  './js/familyDetails.js',
  './js/familyRemind.js',
  './js/assignUi.js',
  './js/asks.js',
  './js/famHandOff.js',
  './js/handOffParts.js',
  './js/lendPlan.js',
  './js/weekShare.js',
  './js/famHistory.js',
  './js/askRules.js',
  './js/combine.js',
  './js/views/familyRows.js',
  './js/repeatDelete.js', './js/moveOne.js',
  './js/householdTab.js',
  './js/hhNudge.js',
  './js/whoDid.js', './js/famReopen.js', './js/theirTask.js', './js/noticeBar.js', './js/guide/completed.js',
  './js/archivedTasks.js',
  './js/watch.js',
  './js/hhRemind.js',
  './js/dayLists.js',
  './js/thanks.js',
  './js/thanksArt.js',
  './js/householdItems.js',
  './js/householdOrder.js',
  './js/upcomingReminders.js',
  './js/account.js',
  './js/account/afterSignIn.js',
  './js/account/flows.js',
  './js/account/manage.js',
  './js/account/pages.js',
  './js/account/panel.js',
  './js/account/shared.js',
  './js/acctUi.js',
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
  // No skipWaiting: the page activates the new worker once the user isn't busy (js/pwa.js).
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('daily-tracker-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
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

/** iPhone, iPad and Safari open this address themselves when the notification is tapped; the click event below then never comes, and on iOS it is often lost. */
function opens(url) {
  const ua = self.navigator?.userAgent || '';
  if (!/AppleWebKit/.test(ua) || /Chrom|Edg|Android/.test(ua) || !/#(open\/|today$)/.test(url)) return {};
  return { navigate: url.replace(/#today$/, '#open/today') }; // the app has to tell a tap from its own #today page
}

// Reading side of js/pushKey.js (a classic worker can't import modules).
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
/** → { text } or { text: null, flag } (flag: tell the app to re-send). */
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

async function savedText(id) {
  try {
    const res = await (await caches.open('dailyTracker-reminderText')).match(new URL('__reminder-text', self.registration.scope).href);
    const t = res && (await res.json()).t?.[String(id)];
    return t && (t.title || t.body) ? { title: String(t.title || ''), body: String(t.body || '') } : null;
  } catch { return null; }
}
function genericText(id) {
  const s = String(id || '');
  if (/:hw:/.test(s)) return ['Habit reminder', 'Tap to see which habit'];
  if (/^fam/.test(s)) return ['Household task reminder', 'Tap to see which task'];
  if (/:(t|cu):/.test(s)) return ['Task reminder', 'Tap to see which task'];
  return ['Reminder', 'Open ToozDaily to see it'];
}

/** Never a text with nothing to tap: it opens Notification history. */
const HH_UNREADABLE = {
  done: ['A task you follow was completed', 'Open ToozDaily to see which'],
  pastdue: ['A task you follow is late', 'Open ToozDaily to see which'],
  nudge: ['Someone nudged you', 'Open ToozDaily to see more'],
  assign: ['You were assigned a task', 'Open ToozDaily to see it'],
  reminder: ['A household reminder', 'Open ToozDaily to see it'],
  thanks: ['Someone said thank you', 'Open ToozDaily to read it'],
  dofor: ['Someone did a task for you', 'Open ToozDaily to say thanks'],
  ask: ['You have a task request', 'Open ToozDaily to see it'],
};
/** Household push: docs/sync/households-stage4.md. The text is base64url JSON since 3.0. */
async function readHousehold(hh) {
  try {
    const o = JSON.parse(new TextDecoder().decode(unb64(String(hh.enc))));
    if (!o || typeof o !== 'object') return null;
    // #156/#157: only a relative "#open/…" hash is ever used as the tap target (else the server url).
    const url = typeof o.url === 'string' && /^#open\/[A-Za-z0-9._~%!*'()\/-]{1,400}$/.test(o.url) && !o.url.includes('..') ? o.url : null;
    return { title: String(o.title || '').slice(0, 160), body: String(o.body || '').slice(0, 240), url };
  } catch { return null; }
}

// Notification history: js/notifyLog.js is the page's side (same database and rules).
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

/** Every open page, also one that matchAll misses. */
function broadcast(msg) { try { const c = new BroadcastChannel('dailyTracker-worker'); c.postMessage(msg); c.close(); } catch { /* not supported */ } }
/** For js/noticeBar.js: what was shown and not opened yet. */
async function keepNotice(title, body, url) {
  if (!/#open\//.test(url)) return;
  try {
    const was = await pushKv('readonly', (s) => s.get('notices'));
    await pushKv('readwrite', (s) => s.put([...(Array.isArray(was) ? was : []).slice(-19), { title: String(title), body: String(body || ''), url, at: Date.now() }], 'notices'));
    broadcast({ type: 'NOTICE' });
  } catch { /* the notification itself was shown */ }
}

/** History is written AFTER the notification is shown and waits at most ~1 s. */
const logQuick = (title, body, url, tag, hh = null) => Promise.race([Promise.all([logShown(title, body, url, tag, hh), keepNotice(title, body, url)]), new Promise((r) => setTimeout(r, 1000))]);

async function onPush(event) {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = {}; }
  if (d.hh && typeof d.hh === 'object') {
    // Never an error and never a missing notification: iOS needs every push to show one.
    const t = await readHousehold(d.hh);
    // Unreadable (a notice sent before 3.0): the tap opens Notification history.
    let generic = HH_UNREADABLE[d.hh.kind] || ['Household update', 'Open ToozDaily to see it'];
    let names = {};
    try { names = (await pushKv('readonly', (s) => s.get('hhNames'))) || {}; } catch { /* unknown: generic */ }
    const nameOf = (aid) => (typeof aid === 'string' && typeof names[aid] === 'string' && names[aid]) || null;
    const sender = nameOf(d.hh.from), owner = /^(hk|ok):/.test(String(d.hh.kr || '')) ? null : nameOf(d.hh.kr);
    if (!t) {
      if (d.hh.kind === 'done' && sender) generic = ['A task you follow was completed', `Checked off by ${sender}. Tap to see which.`];
      else if (d.hh.kind === 'pastdue' && owner) generic = [`${owner}’s task is late`, 'Tap to see which'];
      else if (d.hh.kind === 'nudge' && sender) generic = [`${sender} nudged you`, 'Tap to see which task'];
      else if (d.hh.kind === 'assign' && sender) generic = [`${sender} assigned you a task`, 'Tap to see which'];
    }
    let tBody = t ? t.body : '';
    if (t && d.hh.kind === 'done' && (!tBody || /^Completed( for .+)?$/.test(tBody)) && sender) tBody = `Completed by ${sender}${tBody.slice(9)}`;
    const tapTo = t ? (t.url || d.url) : './#open/notifs' + (d.tag ? '/' + encodeURIComponent(String(d.tag)) : '');
    const opts = { body: t ? tBody : generic[1], data: { url: appUrl(tapTo) }, ...opens(appUrl(tapTo)), icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' };
    if (d.tag) opts.tag = String(d.tag);
    let title = t && t.title ? t.title : generic[0];
    // thanks / dofor: the SERVER names the sender (`hh.from`); any sender name inside the text is ignored.
    if (d.hh.kind === 'thanks' || d.hh.kind === 'dofor') {
      const who = sender;
      if (t) title = (d.hh.kind === 'thanks' ? `${who || 'Someone'}: ${t.title || 'Thank you!'}` : `${who || 'Someone'} did ${t.title || 'a task'} for you`).slice(0, 160);
      else if (who) title = (d.hh.kind === 'thanks' ? `${who} said thank you` : `${who} did a task for you`).slice(0, 160);
    }
    // ask (docs/sync/households-asks.md): the text is what happened ("accepted your request"); the server names who.
    if (d.hh.kind === 'ask') title = t ? `${sender || 'Someone'} ${t.title || 'sent you a task request'}`.slice(0, 160) : sender ? `${sender} sent you a task request` : title;
    await self.registration.showNotification(title, opts);
    // an unreadable text goes into the history entry as it came
    const sealed = t ? null : { kr: String(d.hh.kr || ''), e: Number(d.hh.e) || 0, id: String(d.hh.id || ''), enc: String(d.hh.enc || ''), kind: String(d.hh.kind || ''), ...(typeof d.hh.from === 'string' ? { from: d.hh.from } : {}) };
    return logQuick(title, opts.body, opts.data.url, d.tag, sealed);
  }
  let [title, body] = genericText(d.id), got = false;
  if (d.enc) {
    let r = null;
    for (let i = 0; i < 2 && !r; i++) { try { r = await decryptReminder(d.enc, d.id); } catch { /* storage error: try again */ } }
    if (r?.text) { title = r.text.title || title; body = r.text.body; got = true; }
    else if (r?.flag) { try { await pushKv('readwrite', (s) => s.put(Date.now(), 'decryptFailed')); } catch { /* ignore */ } }
    if (!got) { const t = await savedText(d.id); if (t) { title = t.title || title; body = t.body; } }
  } else {
    try { await pushKv('readwrite', (s) => s.put(Date.now(), 'decryptFailed')); } catch { /* ignore */ }
  }
  const opts = { body, data: { url: appUrl(d.url) }, ...opens(appUrl(d.url)), icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' };
  if (d.tag) opts.tag = String(d.tag); // same tag as the in-app reminder: no duplicates
  await self.registration.showNotification(title, opts);
  return logQuick(title, body, opts.data.url, d.tag);
}
self.addEventListener('push', (event) => { event.waitUntil(onPush(event)); });

async function onNotificationClick(event) {
  event.notification.close();
  const url = appUrl(event.notification.data && event.notification.data.url);
  const at = Date.now();
  // iOS can wake or reload the app without delivering the message below: the app also reads the tap from here (js/tapLink.js).
  const kept = /#(open\/|today$)/.test(url) ? pushKv('readwrite', (s) => s.put({ url, at }, 'tap')).catch(() => {}) : null;
  broadcast({ type: 'OPEN_URL', url, at });
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const client = all.find((c) => c.url.startsWith(self.registration.scope)) || all[0];
  if (client && 'focus' in client) {
    client.postMessage({ type: 'OPEN_URL', url, at });
    await client.focus();
  } else await self.clients.openWindow(url);
  await kept;
}
self.addEventListener('notificationclick', (event) => { event.waitUntil(onNotificationClick(event)); });
