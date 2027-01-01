const __ROOT = require('path').resolve(__dirname, '..');
// Unit tests for the service worker's push / notificationclick handlers (sw.js run in a vm
// with a fake ServiceWorkerGlobalScope).
const vm = require('vm');
const fs = require('fs');
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const SCOPE = 'https://me.github.io/Daily-tracker-/';

/** A tiny fake of the IndexedDB calls sw.js makes (open + one store get/put). */
function fakeIdb(kv) {
  return { open: () => {
    const req = {};
    setTimeout(() => {
      req.result = { objectStoreNames: { contains: () => true }, close() {}, transaction: () => {
        const tx = {};
        tx.objectStore = () => ({
          get: (k) => { const r = { result: kv.get(k) }; setTimeout(() => tx.oncomplete?.(), 0); return r; },
          put: (v, k) => { kv.set(k, v); setTimeout(() => tx.oncomplete?.(), 0); return { result: undefined }; },
        });
        return tx;
      } };
      req.onsuccess?.();
    }, 0);
    return req;
  } };
}
const { webcrypto } = require('crypto');
const b64u = (u8) => Buffer.from(u8).toString('base64url');
const KID = 'AAAAAAAAAAA'; // 11-character key label, the first part of `enc`
async function seal(key, id, obj, kid = KID) {
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(id) }, key, new TextEncoder().encode(JSON.stringify(obj))));
  return kid + b64u(Buffer.concat([iv, ct]));
}

/** Cache Storage with the app's saved reminder texts (js/pushKey.js saveReminderTexts). */
function fakeCaches(texts) {
  return { open: async (name) => ({ match: async (url) => (texts && name === 'dailyTracker-reminderText' && url === SCOPE + '__reminder-text' ? { json: async () => ({ t: texts }) } : undefined) }), keys: async () => [], delete: async () => true };
}
function load({ nav, windows = [], kv = new Map(), texts = null, idb = null } = {}) {
  const listeners = {};
  const log = { shown: [], opened: [], focused: [], posted: [], cast: [] };
  const self = {
    navigator: nav,
    location: new URL(SCOPE + 'sw.js'),
    registration: { scope: SCOPE, showNotification: async (title, opts) => { log.shown.push({ title, opts }); } },
    clients: {
      matchAll: async () => windows.map((w) => ({ url: w, focus: async () => { log.focused.push(w); }, postMessage: (m) => log.posted.push({ w, m }) })),
      openWindow: async (u) => { log.opened.push(u); },
      claim: async () => {},
    },
    addEventListener: (t, fn) => { listeners[t] = fn; },
    skipWaiting: () => {},
  };
  vm.runInNewContext(fs.readFileSync((__ROOT + '/sw.js'), 'utf8'), { self, caches: fakeCaches(texts), fetch: () => {}, setTimeout, URL, Request: class {}, Response: class {}, console, indexedDB: idb || fakeIdb(kv), crypto: webcrypto, atob, TextEncoder, TextDecoder, Uint8Array, JSON, Date, String, Promise, Array, BroadcastChannel: class { postMessage(m) { log.cast.push(m); } close() {} } });
  const fire = async (type, ev) => { let p; ev.waitUntil = (x) => { p = x; }; listeners[type](ev); await p; };
  return { fire, log, kv };
}
const pushEvent = (obj) => ({ data: { json: () => obj, text: () => JSON.stringify(obj) } });
const clickEvent = (url) => { const n = { closed: false, data: { url }, close() { n.closed = true; } }; return { notification: n }; };

(async () => {
  {
    // v1.18: the push carries { enc, id, url, tag }; the SW decrypts with the device key from IndexedDB.
    const key = await webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const kv = new Map([['reminder', { key, kid: KID }]]);
    const { fire, log } = load({ kv });
    const enc = await seal(key, 'p:t:t1', { title: 'Now', body: 'Dentist – 9:00 AM' });
    await fire('push', pushEvent({ enc, id: 'p:t:t1', url: './#open/task/p/t1/2026-11-20', tag: 'p:t:t1:2026-11-20' }));
    const s = log.shown[0];
    assert(s.title === 'Now' && s.opts.body === 'Dentist – 9:00 AM' && s.opts.tag === 'p:t:t1:2026-11-20' && s.opts.data.url === SCOPE + '#open/task/p/t1/2026-11-20' && s.opts.icon && s.opts.badge, 'push → decrypted showNotification(title, {body, tag, data:{url}, icon, badge})');
    assert(!kv.has('decryptFailed'), 'no failure flag after a good decrypt');
    assert(kv.get('notices')?.length === 1 && kv.get('notices')[0].body === 'Dentist – 9:00 AM' && log.cast.at(-1)?.type === 'NOTICE', 'N1 the open app is told what was shown, in case the tap never arrives');
    await fire('push', pushEvent({ enc, id: 'p:t:OTHER', url: './#today' }));
    assert(log.shown[1].title === 'Task reminder' && log.shown[1].opts.body === 'Tap to see which task' && kv.has('decryptFailed'), 'wrong rule id (AAD) → generic notification naming the kind + failure flag');
    kv.delete('decryptFailed');
    await fire('push', pushEvent({ enc: await seal(key, 'p:t:t1', { title: 'Old', body: 'x' }, 'BBBBBBBBBBB'), id: 'p:t:t1', url: './#today' }));
    assert(log.shown[log.shown.length - 1].title === 'Task reminder' && kv.has('decryptFailed'), 'a push made under an older key label: generic notification + flag, so the app sends its rules again (1.21.0 #67)');
    await fire('push', pushEvent({ enc, id: 'p:t:t1', url: 'https://evil.example/#x' }));
    assert(log.shown[log.shown.length - 1].opts.data.url === SCOPE, 'foreign URLs are replaced by the app scope');
    await fire('push', { data: null });
    assert(log.shown[log.shown.length - 1].title === 'Reminder', 'empty push still shows a notification (userVisibleOnly)');
    // plaintext from an old server is never shown as text
    await fire('push', pushEvent({ title: 'Secret name', body: 'x' }));
    assert(log.shown[log.shown.length - 1].title === 'Reminder' && !JSON.stringify(log.shown[log.shown.length - 1]).includes('Secret'), 'a plaintext push is not shown');
  }
  {
    // no key at all (storage cleared): generic notification, flag left for the app
    const key = await webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const { fire, log, kv } = load();
    await fire('push', pushEvent({ enc: await seal(key, 'a', { title: 'T', body: 'B' }), id: 'a', url: './' }));
    assert(log.shown[0].title === 'Reminder' && log.shown[0].opts.body === 'Open ToozDaily to see it' && kv.has('decryptFailed'), 'missing key → generic notification, the app is told to make a new key');
  }
  {
    // Dec 18: two habit reminders on an iPhone showed only "Reminder / Open ToozDaily to see it". Whatever stops the
    // decrypt (no key, a replaced key, IndexedDB failing), the app's local copy of the texts is shown instead.
    const key = await webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const id = 'pmx:hw:h1';
    const texts = { [id]: { title: 'Read the Bible', body: '15 minutes left today' } };
    const enc = await seal(key, id, { title: 'Read the Bible', body: '15 minutes left today' });
    const push = pushEvent({ enc, id, url: './#open/habit/pmx/h1/2026-12-18', tag: id + ':2026-12-18' });
    const real = (s) => s.title === 'Read the Bible' && s.opts.body === '15 minutes left today';
    {
      const { fire, log, kv } = load({ texts });
      await fire('push', push);
      assert(real(log.shown[0]) && kv.has('decryptFailed'), 'R1 key missing: the saved text is shown, and the app is still told to re-send');
    }
    {
      const other = await webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      const { fire, log } = load({ texts, kv: new Map([['reminder', { key: other, kid: 'CCCCCCCCCCC' }]]) });
      await fire('push', push);
      assert(real(log.shown[0]), 'R2 key replaced (new key label not uploaded yet): the saved text is shown');
    }
    {
      const broken = { open: () => { throw new Error('Connection to Indexed Database server lost'); } };
      const { fire, log } = load({ texts, idb: broken });
      await fire('push', push);
      assert(real(log.shown[0]), 'R3 IndexedDB fails in the worker: the saved text is shown');
    }
    {
      let calls = 0; const kv = new Map([['reminder', { key, kid: KID }]]); const ok = fakeIdb(kv);
      const flaky = { open: () => { if (calls++ === 0) throw new Error('Connection to Indexed Database server lost'); return ok.open(); } };
      const { fire, log } = load({ idb: flaky });
      await fire('push', push);
      assert(real(log.shown[0]), 'R4 IndexedDB fails once: a second try decrypts it');
    }
    {
      const { fire, log } = load();
      await fire('push', push);
      assert(log.shown[0].title === 'Habit reminder' && log.shown[0].opts.body === 'Tap to see which habit' && log.shown[0].opts.data.url === SCOPE + '#open/habit/pmx/h1/2026-12-18', 'R5 nothing to read at all: it says it is a habit, and the tap opens that habit');
    }
  }
  {
    const { fire, log, kv } = load({ windows: [SCOPE + '#today'] });
    const ev = clickEvent(SCOPE + '#open/habit/sam/h1/2026-11-20');
    await fire('notificationclick', ev);
    assert(kv.get('tap')?.url === SCOPE + '#open/habit/sam/h1/2026-11-20' && kv.get('tap').at === log.posted[0].m.at, 'the tap is kept for the app too, in case the message is lost');
    assert(ev.notification.closed && log.focused.length === 1 && log.posted[0].m.type === 'OPEN_URL' && log.posted[0].m.url === SCOPE + '#open/habit/sam/h1/2026-11-20' && !log.opened.length, 'existing window: focused and told to open the deep link');
  }
  {
    // An iPhone can lose the click: there the notification itself carries the address to open.
    const nav = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148' };
    const text = (o) => ({ hh: { kr: 'a', e: 1, id: 'x', kind: 'done', enc: Buffer.from(JSON.stringify(o)).toString('base64url') }, url: './#today', tag: 'x' });
    const a = load({ nav }), b = load({ nav: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36' } });
    for (const x of [a, b]) await x.fire('push', pushEvent(text({ title: 'Dishes', body: 'Completed', url: '#open/hhf/d1/2026-12-31' })));
    await a.fire('push', pushEvent({ id: 'p:t:t1', url: './#open/task/p/t1/2026-12-31' })); await a.fire('push', pushEvent({ id: 'd', url: './#today' })); await a.fire('push', pushEvent({ id: 'd', url: './' }));
    assert(a.log.shown.map((s) => s.opts.navigate).join() === [SCOPE + '#open/hhf/d1/2026-12-31', SCOPE + '#open/task/p/t1/2026-12-31', SCOPE + '#open/today', ''].join(), 'N2 iPhone: the address to open is on the notification: ' + a.log.shown.map((s) => s.opts.navigate).join());
    assert(!('navigate' in b.log.shown[0].opts), 'N3 Chrome keeps the click event');
  }
  {
    const { fire, log } = load();
    const ev = clickEvent(SCOPE + '#open/task/p/t1/2026-11-20');
    await fire('notificationclick', ev);
    assert(ev.notification.closed && log.opened[0] === SCOPE + '#open/task/p/t1/2026-11-20', 'no window: openWindow(deep link)');
  }
  {
    const { fire, log } = load();
    await fire('notificationclick', clickEvent(undefined));
    assert(log.opened[0] === SCOPE, 'local notification without url opens the app');
  }
})();
