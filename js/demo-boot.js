// Demo mode, layer 1 (a classic script: it runs BEFORE any app module, see demo.html).
// demo.html is the real app running on a practice copy of the data. Nothing it does may touch the person's own data,
// register anything, reach the network or show an OS notification. This file makes that true for the browser itself;
// layer 2 (js/demo.js: every storage use goes through `ls`, app.js skips the start-ups) makes it true for the app.
// Either layer alone is enough to keep the real data safe: do not remove one because the other exists.
(function () {
  'use strict';
  var w = window;
  var blocked = []; // what was refused (the isolation test reads this)

  function makeStore() {
    var m = new Map();
    return {
      getItem: function (k) { k = String(k); return m.has(k) ? m.get(k) : null; },
      setItem: function (k, v) { m.set(String(k), String(v)); },
      removeItem: function (k) { m.delete(String(k)); },
      clear: function () { m.clear(); },
      key: function (i) { var a = Array.from(m.keys()); return i >= 0 && i < a.length ? a[i] : null; },
      get length() { return m.size; },
    };
  }
  var storage = makeStore();
  var session = makeStore();
  w.__DT_DEMO = { storage: storage, session: session, blocked: blocked };
  // `__demo` (js/demoApi.js fills it in once the app has rendered): its `ready` promise exists from the start.
  var markReady; w.__demo = { ready: new Promise(function (r) { markReady = r; }), markReady: function () { markReady(); } };

  function define(obj, name, value) {
    try { Object.defineProperty(obj, name, { configurable: true, get: function () { return value; } }); } catch (e) { /* app layer still holds */ }
  }
  function refuse(what) { blocked.push(what); }

  // ---- Storage: in-memory stand-ins (never the real localStorage / sessionStorage / IndexedDB / caches) ----
  define(w, 'localStorage', storage);
  define(w, 'sessionStorage', session);
  var idbStub = {
    open: function () { refuse('indexedDB.open'); throw new Error('Practice copy: no database'); },
    deleteDatabase: function () { refuse('indexedDB.deleteDatabase'); throw new Error('Practice copy: no database'); },
    databases: function () { refuse('indexedDB.databases'); return Promise.reject(new Error('Practice copy: no database')); },
    cmp: function () { return 0; },
  };
  define(w, 'indexedDB', idbStub);
  var cachesStub = {};
  ['open', 'delete', 'keys', 'match', 'has'].forEach(function (n) { cachesStub[n] = function () { refuse('caches.' + n); return Promise.reject(new Error('Practice copy: no cache')); }; });
  define(w, 'caches', cachesStub);
  // The parent page writes the real localStorage; those `storage` events must never reach this copy.
  w.addEventListener('storage', function (e) { e.stopImmediatePropagation(); }, true);

  // ---- Network: only same-origin GETs for the app's own files; everything else is refused ----
  var realFetch = typeof w.fetch === 'function' ? w.fetch.bind(w) : null;
  w.fetch = function (input, init) {
    try {
      var method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      var url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url, location.href);
      if ((method === 'GET' || method === 'HEAD') && url.origin === location.origin && realFetch) return realFetch(input, init);
      refuse('fetch ' + method + ' ' + url.href);
    } catch (e) { refuse('fetch ?'); }
    return Promise.reject(new TypeError('Practice copy: no network'));
  };
  w.XMLHttpRequest = function () { refuse('XMLHttpRequest'); throw new Error('Practice copy: no network'); };
  w.WebSocket = function () { refuse('WebSocket'); throw new Error('Practice copy: no network'); };
  w.EventSource = function () { refuse('EventSource'); throw new Error('Practice copy: no network'); };
  try { navigator.sendBeacon = function () { refuse('sendBeacon'); return false; }; } catch (e) { /* ignore */ }
  w.open = function () { refuse('window.open'); return null; };
  w.BroadcastChannel = function () { return { postMessage: function () {}, close: function () {}, addEventListener: function () {}, removeEventListener: function () {}, onmessage: null }; };

  // ---- Notifications, passkeys, service worker: stubs ----
  var N = function () { refuse('Notification'); throw new Error('Practice copy: no notifications'); };
  N.permission = 'denied';
  N.requestPermission = function () { return Promise.resolve('denied'); };
  try { Object.defineProperty(w, 'Notification', { configurable: true, writable: true, value: N }); } catch (e) { /* ignore */ }
  define(navigator, 'credentials', {
    get: function () { refuse('credentials.get'); return Promise.reject(new Error('Practice copy: no passkeys')); },
    create: function () { refuse('credentials.create'); return Promise.reject(new Error('Practice copy: no passkeys')); },
    store: function () { return Promise.reject(new Error('Practice copy: no passkeys')); },
  });
  var never = new Promise(function () {});
  define(navigator, 'serviceWorker', {
    controller: null,
    ready: never,
    register: function () { refuse('serviceWorker.register'); return never; },
    getRegistration: function () { return Promise.resolve(undefined); },
    getRegistrations: function () { return Promise.resolve([]); },
    addEventListener: function () {}, removeEventListener: function () {},
  });
})();
