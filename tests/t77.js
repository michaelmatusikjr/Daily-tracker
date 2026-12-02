// v1.28.0 (#102) part 1: the practice copy (demo.html) is isolated from the real app. Two independent layers (js/demo-boot.js in the browser,
// js/demo.js `ls` + app guards in the app): real data first, then every demo page played to its end, then each layer alone.
// Phone size, real app timers; Tooz's clock (in the copy) is stepped by hand. Runs the demo pages directly in demo.html, and once in an iframe.
const { chromium, assert, base, habit, task, open, finish } = require('./h118.js');
const fs = require('fs');
const ORIGIN = 'http://127.0.0.1:8080/';
const STATIC = ORIGIN + 'icons/icon.svg'; // a page with no app code: its storage is the real one
const PAGES = ['intro', 'swipe', 'hold', 'missed', 'bible', 'sleep'];

const dump = (p) => p.evaluate(async () => {
  const ls = JSON.stringify({ ...localStorage }), ss = JSON.stringify({ ...sessionStorage });
  const dbs = await indexedDB.databases();
  const out = {};
  for (const d of dbs) {
    out[d.name] = await new Promise((res, rej) => {
      const r = indexedDB.open(d.name);
      r.onerror = () => rej(r.error);
      r.onsuccess = () => {
        const db = r.result, names = [...db.objectStoreNames], o = {};
        if (!names.length) { db.close(); res(o); return; }
        let n = 0;
        for (const s of names) { const g = db.transaction(s).objectStore(s).getAll(); g.onsuccess = () => { o[s] = g.result.map((v) => JSON.stringify(v, (k, x) => (x instanceof Blob ? 'blob:' + x.size : x))); if (++n === names.length) { db.close(); res(o); } }; }
      };
    });
  }
  return JSON.stringify({ ls, ss, dbs: dbs.map((d) => d.name + '@' + d.version).sort(), out });
});

/** Play the demo page `key` on a page showing demo.html (window or iframe), stepping Tooz's clock; resolves with 'done' or an error. */
const play = (p, key, { frameSel = null, max = 6000 } = {}) => p.evaluate(async ({ key, frameSel, max }) => {
  const w = frameSel ? document.querySelector(frameSel).contentWindow : window;
  const api = w.__demo;
  await api.ready;
  const { DEMOS } = await api.use('demos.js');
  const def = DEMOS[key];
  await def.setup?.(api);
  const T = await api.toozModule();
  T.clock.setManual(true);
  let fin = null;
  api.play(def.steps(api)).then(() => { fin = 'done'; }, (e) => { fin = 'error: ' + e; });
  for (let n = 0; !fin && n < max; n++) { T.clock.advance(40); await new Promise((r) => setTimeout(r, 25)); }
  return fin || 'timeout';
}, { key, frameSel, max });

(async () => {
  const browser = await chromium.launch();
  const tz = [];
  const noteWarn = (p) => p.on('console', (m) => { if (/\[Tooz\]/.test(m.text())) tz.push(m.text()); });

  // ===== A. Real data first, then every page played, real data unchanged =====
  {
    const att = { id: 'att1', w: 1, h: 1, type: 'image/png' };
    const { ctx, p: real } = await open(browser, { data: base({ habits: [habit('h1', 'Floss')], tasks: [task('t1', 'Real task', { attachments: [att] })] }), clock: false });
    await real.evaluate(async () => {
      await new Promise((res, rej) => {
        const r = indexedDB.open('dailyTracker-files', 1);
        r.onupgradeneeded = () => { const s = r.result.createObjectStore('files', { keyPath: 'id' }); s.createIndex('profileId', 'profileId'); };
        r.onsuccess = () => { const tx = r.result.transaction('files', 'readwrite'); tx.objectStore('files').put({ id: 'att1', profileId: 'p', taskId: 't1', type: 'image/png', blob: new Blob(['real photo']), thumbBlob: new Blob(['t']) }); tx.oncomplete = () => { r.result.close(); res(); }; tx.onerror = () => rej(tx.error); };
        r.onerror = () => rej(r.error);
      });
    });
    await real.waitForTimeout(3600); // the app's own start-up work (photo clean-up) is done
    const snap = await ctx.newPage(); await snap.goto(STATIC);
    const before = await dump(snap);
    assert(/real photo|blob:10/.test(before) && /dailyTracker:data:p/.test(before), 'A1 the real data is in place (profile in localStorage, photo in IndexedDB)');
    const swBefore = await snap.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length);
    const reqs = [], socks = [];
    ctx.on('request', (r) => reqs.push({ m: r.method(), u: r.url() }));
    const demo = await ctx.newPage();
    demo.on('websocket', (w) => socks.push(w.url()));
    noteWarn(demo);
    const pageErrs = []; demo.on('pageerror', (e) => pageErrs.push(e.message));
    await demo.setViewportSize({ width: 358, height: 540 });
    const blocked = [];
    for (const key of PAGES) {
      await demo.goto(ORIGIN + 'demo.html?nobanner'); // a fresh copy for every page
      const res = await play(demo, key);
      assert(res === 'done', `A2 page "${key}" plays to the end (${res})`);
      assert(await demo.evaluate(() => /\/demo\.html$/.test(location.pathname)), `A3 page "${key}": still on demo.html`);
      blocked.push(...await demo.evaluate(() => window.__DT_DEMO.blocked.slice()));
    }
    assert(blocked.length === 0, 'A4 the practice copy never even tried to reach outside: ' + blocked.join(' | '));
    assert(await demo.evaluate(() => Notification.permission === 'denied' && (() => { try { new Notification('x'); return false; } catch { return true; } })()), 'A5 no OS notification can be made');
    await demo.close();
    const after = await dump(snap);
    assert(after === before, 'A6 localStorage, sessionStorage and IndexedDB (names and records) are exactly as before');
    assert(reqs.length > 0 && reqs.some((r) => /demo\.html/.test(r.u)), 'A7 requests were seen (' + reqs.length + ')');
    assert(reqs.every((r) => r.m === 'GET'), 'A8 no non-GET request: ' + reqs.filter((r) => r.m !== 'GET').map((r) => r.m + ' ' + r.u).join(' | '));
    assert(reqs.every((r) => r.u.startsWith(ORIGIN) || r.u.startsWith('data:') || r.u.startsWith('blob:')), 'A9 no request left the origin: ' + reqs.filter((r) => !r.u.startsWith(ORIGIN) && !/^(data|blob):/.test(r.u)).map((r) => r.u).join(' | '));
    assert(socks.length === 0, 'A10 no WebSocket');
    assert(await snap.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length) === swBefore, 'A11 service worker registrations unchanged');
    assert(pageErrs.length === 0, 'A12 no page errors in the copy: ' + pageErrs.join(' | '));
    await ctx.close();
  }

  // ===== B. demo.html opened directly =====
  {
    const ctx = await browser.newContext({ viewport: { width: 358, height: 540 }, serviceWorkers: 'block', hasTouch: true, isMobile: true });
    const st = await ctx.newPage(); await st.goto(STATIC);
    await st.evaluate(() => { window.__se = 0; window.addEventListener('storage', () => { window.__se++; }); });
    const d = await ctx.newPage(); await d.goto(ORIGIN + 'demo.html?nobanner');
    await d.evaluate(() => window.__demo.ready);
    await d.evaluate(() => { window.__se = 0; window.addEventListener('storage', () => { window.__se++; }); });
    assert(await d.evaluate(() => !!window.__DT_DEMO && !!window.__DT_DEMO.storage), 'B1 __DT_DEMO is set');
    const r = await d.evaluate(async () => {
      localStorage.setItem('zz', '1'); sessionStorage.setItem('zz', '1');
      const o = {};
      o.idb = (() => { try { indexedDB.open('x'); return 'opened'; } catch { return 'refused'; } })();
      o.post = await fetch('/x', { method: 'POST', body: '1' }).then(() => 'sent', () => 'refused');
      o.ext = await fetch('https://example.com/').then(() => 'sent', () => 'refused');
      o.beacon = navigator.sendBeacon('/x', '1');
      o.ws = (() => { try { new WebSocket('wss://example.com'); return 'opened'; } catch { return 'refused'; } })();
      o.cred = await navigator.credentials.get({ publicKey: { challenge: new Uint8Array(4) } }).then(() => 'ok', () => 'refused');
      o.sw = (await navigator.serviceWorker.getRegistrations()).length;
      return o;
    });
    assert(r.idb === 'refused' && r.post === 'refused' && r.ext === 'refused' && r.beacon === false && r.ws === 'refused' && r.cred === 'refused' && r.sw === 0, 'B2 IndexedDB, POST, external fetch, beacon, WebSocket and passkeys are all refused: ' + JSON.stringify(r));
    // a real tap in the copy changes its own data only
    await d.evaluate(() => window.scrollTo(0, 0));
    await d.evaluate(() => document.querySelector('#main li[data-id="dm-bill"] .habit-check').click()); await d.waitForTimeout(400);
    assert(await d.evaluate(() => window.__demo.state().tasks.find((t) => t.id === 'dm-bill').done) === true, 'B3 the copy really works (a task was completed)');
    assert(await st.evaluate(() => localStorage.length === 0 && sessionStorage.length === 0 && localStorage.getItem('zz') === null), 'B4 writes in the copy never reach the real localStorage / sessionStorage');
    assert(await st.evaluate(async () => (await indexedDB.databases()).length) === 0, 'B5 no real IndexedDB database was made');
    await st.evaluate(() => localStorage.setItem('real', '1')); await d.waitForTimeout(300);
    assert(await d.evaluate(() => window.__se) === 0, 'B6 storage events from the real app never reach the copy');
    assert(await d.evaluate(() => localStorage.getItem('real')) === null, 'B7 the copy cannot see the real localStorage');
    await ctx.close();
  }

  // ===== C. Each layer alone is enough =====
  const clickBill = async (d) => { await d.evaluate(() => window.__demo.ready); await d.evaluate(() => document.querySelector('#main li[data-id="dm-bill"] .habit-check').click()); await d.waitForTimeout(400); };
  const untouched = async (st) => st.evaluate(async () => localStorage.length === 0 && sessionStorage.length === 0 && (await indexedDB.databases()).length === 0);
  {
    // C1 app layer alone: a boot script that shadows nothing
    const ctx = await browser.newContext({ viewport: { width: 358, height: 540 }, serviceWorkers: 'block' });
    await ctx.route('**/js/demo-boot.js', (route) => route.fulfill({ contentType: 'text/javascript', body: `(function(){function mk(){var m=new Map();return{getItem:function(k){return m.has(k)?m.get(k):null},setItem:function(k,v){m.set(k,String(v))},removeItem:function(k){m.delete(k)},clear:function(){m.clear()},key:function(i){return Array.from(m.keys())[i]||null},get length(){return m.size}}}
      window.__DT_DEMO={storage:mk(),session:mk(),blocked:[]};var r;window.__demo={ready:new Promise(function(x){r=x}),markReady:function(){r()}};})();` }));
    const st = await ctx.newPage(); await st.goto(STATIC);
    const d = await ctx.newPage(); await d.goto(ORIGIN + 'demo.html?nobanner'); await clickBill(d);
    assert(await d.evaluate(() => JSON.parse(window.__DT_DEMO.storage.getItem('dailyTracker:data:demo-alex')).tasks.find((t) => t.id === 'dm-bill').done) === true, 'C1 app layer alone: the app saved into the in-memory store');
    assert(await untouched(st), 'C2 app layer alone: the real storage is untouched');
    await ctx.close();
  }
  {
    // C3 browser layer alone: the app is told to use the real `localStorage` (which the boot script has swapped for the copy's)
    const ctx = await browser.newContext({ viewport: { width: 358, height: 540 }, serviceWorkers: 'block' });
    await ctx.route('**/js/demo.js', (route) => route.fulfill({ contentType: 'text/javascript', body: `import { seedDemo } from './demoData.js';
      export const DEMO = true; if (!window.__DT_DEMO.seeded) { window.__DT_DEMO.seeded = true; seedDemo(window.__DT_DEMO.storage, {}); }
      export const ls = window.localStorage; export const ss = window.sessionStorage;` }));
    const st = await ctx.newPage(); await st.goto(STATIC);
    const d = await ctx.newPage(); await d.goto(ORIGIN + 'demo.html?nobanner'); await clickBill(d);
    assert(await d.evaluate(() => JSON.parse(window.__DT_DEMO.storage.getItem('dailyTracker:data:demo-alex')).tasks.find((t) => t.id === 'dm-bill').done) === true, 'C3 browser layer alone: the app’s plain localStorage went to the in-memory store');
    assert(await untouched(st), 'C4 browser layer alone: the real storage is untouched');
    await ctx.close();
  }
  {
    // C5 demo.html without its boot script refuses to start (it would be running on real data)
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    await ctx.route('**/js/demo-boot.js', (route) => route.fulfill({ contentType: 'text/javascript', body: '// nothing' }));
    const st = await ctx.newPage(); await st.goto(STATIC);
    await st.evaluate(() => { localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Real' }] })); });
    const d = await ctx.newPage(); const errs = []; d.on('pageerror', (e) => errs.push(e.message));
    await d.goto(ORIGIN + 'demo.html?nobanner'); await d.waitForTimeout(1000);
    assert(errs.some((e) => /refusing to start/.test(e)) && await d.evaluate(() => !document.querySelector('#main .app-head')), 'C5 without demo-boot.js the copy refuses to start');
    assert(await st.evaluate(() => localStorage.length) === 1, 'C6 and the real data was not touched');
    await ctx.close();
  }

  // ===== D. In an iframe (how What's new uses it) =====
  {
    const ctx = await browser.newContext({ viewport: { width: 400, height: 700 }, serviceWorkers: 'block', hasTouch: true, isMobile: true });
    await ctx.route('**/harness.html', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>harness</title><body></body>' }));
    const p = await ctx.newPage(); noteWarn(p); await p.goto(ORIGIN + 'harness.html');
    await p.evaluate(() => { const f = document.createElement('iframe'); f.id = 'f'; f.style.cssText = 'position:fixed;left:0;top:0;width:358px;height:540px;border:0'; f.src = 'demo.html'; document.body.append(f); });
    await p.waitForFunction(() => document.getElementById('f').contentWindow.__demo);
    const res = await play(p, 'swipe', { frameSel: '#f' });
    assert(res === 'done', 'D1 a page plays inside an iframe (' + res + ')');
    assert(await p.evaluate(() => /\/demo\.html/.test(document.getElementById('f').contentWindow.location.pathname)), 'D2 the iframe stays on demo.html (api.go from the outer page does not load the real app into it)');
    assert(await p.evaluate(() => document.getElementById('f').contentWindow.__demo.state().tasks.find((t) => t.id === 'dm-sam').done) === true && await untouched(p), 'D3 the swipe really completed the task in the copy; real storage untouched');
    await ctx.close();
  }

  // ===== G. QA round: Google/CSP on the live address, fail closed, framed app, history, more doors, banner =====
  {
    // G1 the live origin: nothing leaves it, Google is never offered, also at the extensionless address GitHub Pages serves
    const PAGES_ORIGIN = 'https://michaelmatusikjr.github.io';
    const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', json: 'application/json', webmanifest: 'application/manifest+json' };
    const ctx = await browser.newContext({ viewport: { width: 358, height: 540 }, serviceWorkers: 'block' });
    const seen = [], csp = [];
    ctx.on('request', (r) => seen.push(r.url()));
    await ctx.route(PAGES_ORIGIN + '/**', (route) => {
      let path = new URL(route.request().url()).pathname.replace(/^\/daily-tracker\/?/, '') || 'index.html';
      if (path === 'demo') path = 'demo.html';
      const file = __dirname + '/../' + path;
      if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ body: fs.readFileSync(file), contentType: types[path.split('.').pop()] || 'text/plain' });
    });
    for (const addr of ['demo.html?nobanner', 'demo?nobanner']) {
      const d = await ctx.newPage();
      d.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
      await d.goto(PAGES_ORIGIN + '/daily-tracker/' + addr);
      await d.evaluate(() => window.__demo.ready);
      assert(await d.evaluate(() => !!window.__DT_DEMO), `G1 ${addr}: the copy runs in demo mode (the page says so, not its address)`);
      const r = await d.evaluate(async () => {
        const g = await window.__demo.use('google.js'), a = await window.__demo.use('account.js');
        a.openCreateSheet(); await new Promise((x) => setTimeout(x, 400)); a.openSignInSheet(); await new Promise((x) => setTimeout(x, 400));
        return { configured: g.googleConfigured(), offered: g.googleOffered(), scripts: [...document.scripts].map((s) => s.src).filter((u) => u && !u.startsWith(location.origin)), sheets: document.querySelectorAll('.sheet').length };
      });
      assert(r.configured === false && r.offered === false && r.scripts.length === 0 && r.sheets > 0, `G1 ${addr}: the account sheets open and Google is never offered or loaded: ` + JSON.stringify(r));
      await d.close();
    }
    assert(seen.every((u) => u.startsWith(PAGES_ORIGIN + '/') || /^(data|blob):/.test(u)), 'G1 no request left the live origin: ' + seen.filter((u) => !u.startsWith(PAGES_ORIGIN + '/')).join(' | '));
    assert(csp.length === 0, 'G1 nothing hit the Content-Security-Policy: ' + csp.join(' | '));
    const meta = fs.readFileSync(__dirname + '/../demo.html', 'utf8');
    assert(/Content-Security-Policy/.test(meta) && /connect-src 'self'/.test(meta) && /name="dt-practice"/.test(meta) && !/apple-mobile-web-app|rel="manifest"/.test(meta), 'G1 demo.html has the CSP and the practice marker, no manifest / apple-mobile-web-app tags');
    await ctx.close();
  }
  {
    // G2 fail closed: a browser door that cannot be closed stops the copy from starting
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    await ctx.addInitScript(() => { const o = Object.defineProperty; Object.defineProperty = function (obj, name) { if (obj === window && name === 'localStorage') throw new Error('nope'); return o.apply(this, arguments); }; });
    const st = await ctx.newPage(); await st.goto(STATIC);
    const d = await ctx.newPage(); const errs = []; d.on('pageerror', (e) => errs.push(e.message));
    await d.goto(ORIGIN + 'demo.html?nobanner'); await d.waitForTimeout(1000);
    assert(errs.some((e) => /refusing to start/.test(e)) && await d.evaluate(() => window.__DT_DEMO.incomplete === true) && await d.evaluate(() => !document.querySelector('#main .app-head')), 'G2 a failed redefine marks the boot incomplete and the copy refuses to start');
    assert(await untouched(st), 'G2 the real storage was not touched');
    await ctx.close();
  }
  {
    // G3 the real app never runs framed; G4 no history entries; G5 doors and banner
    const ctx = await browser.newContext({ viewport: { width: 400, height: 700 }, serviceWorkers: 'block', hasTouch: true, isMobile: true });
    await ctx.route('**/harness.html', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>harness</title><body></body>' }));
    const p = await ctx.newPage(); noteWarn(p); await p.goto(ORIGIN + 'harness.html');
    await p.evaluate(() => { const f = document.createElement('iframe'); f.id = 'real'; f.style.cssText = 'position:fixed;left:0;top:0;width:358px;height:540px;border:0'; f.src = 'index.html'; document.body.append(f); });
    await p.waitForTimeout(1500);
    assert(await p.evaluate(() => { const d = document.getElementById('real').contentDocument; return !d.querySelector('.fab') && !d.querySelector('#main .app-head'); }), 'G3 the real app does not start inside a frame');
    assert(await untouched(p), 'G3 and it wrote nothing');
    await p.evaluate(() => document.getElementById('real').remove());
    await p.evaluate(() => { const f = document.createElement('iframe'); f.id = 'f'; f.style.cssText = 'position:fixed;left:0;top:0;width:358px;height:540px;border:0'; f.src = 'demo.html'; document.body.append(f); });
    await p.waitForFunction(() => document.getElementById('f').contentWindow.__demo);
    await p.evaluate(() => document.getElementById('f').contentWindow.__demo.ready);
    const h0 = await p.evaluate(() => history.length);
    for (const key of ['intro', 'missed']) assert(await play(p, key, { frameSel: '#f' }) === 'done', `G4 page ${key} plays in the frame`);
    assert(await p.evaluate(() => history.length) === h0 && await p.evaluate(() => /\/demo\.html/.test(document.getElementById('f').contentWindow.location.pathname)), 'G4 the page that holds the copy gets no new history entries (' + h0 + ' before and after)');
    assert(await p.evaluate(() => !document.getElementById('f').contentDocument.querySelector('[role="note"]')), 'G5 no "practice copy" banner inside a frame');
    // direct: stubs + banner
    const d = await ctx.newPage(); await d.goto(ORIGIN + 'demo.html'); await d.evaluate(() => window.__demo.ready);
    assert(/Practice copy – nothing here is saved/.test(await d.textContent('[role="note"]')) && await d.getAttribute('[role="note"] a', 'href') === './', 'G5 opened on its own, the copy shows a banner with a link to the app');
    const r = await d.evaluate(async () => {
      const o = {};
      o.geo = await new Promise((res) => navigator.geolocation.getCurrentPosition(() => res('ok'), (e) => res('code ' + e.code)));
      o.lock = await navigator.locks.request('x', () => 'ran');
      o.share = await navigator.share({ title: 'x' }).then(() => 'shared', () => 'refused');
      const a = document.createElement('a'); a.href = 'https://example.com/x'; a.target = '_blank'; a.textContent = 'x'; document.body.append(a);
      const ev = new MouseEvent('click', { bubbles: true, cancelable: true }); a.dispatchEvent(ev); o.linkPrevented = ev.defaultPrevented;
      o.notify = await (await window.__demo.use('notify.js')).showNotification('t', 'b', 'tag');
      o.blocked = window.__DT_DEMO.blocked.slice();
      return o;
    });
    assert(r.geo === 'code 1' && r.lock === 'ran' && r.share === 'refused' && r.linkPrevented === true && r.notify === false && r.blocked.some((b) => /link https:\/\/example\.com/.test(b)), 'G5 location, share and external links are refused, locks run without a lock, showNotification does nothing: ' + JSON.stringify(r));
    await ctx.close();
    const sw = fs.readFileSync(__dirname + '/../sw.js', 'utf8');
    assert(/endsWith\('\/demo'\)/.test(sw.slice(sw.indexOf('async function onNotificationClick'))), 'G6 sw.js notification clicks never pick the practice copy');
  }

  // ===== E. Source rules =====
  {
    const root = __dirname + '/../js';
    const files = [];
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(dir + '/' + e.name) : /\.js$/.test(e.name) && files.push(dir + '/' + e.name)));
    walk(root);
    const code = (f) => fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\s;{}()])\/\/.*$/gm, '$1');
    // TODO(1.28.0 part 2): js/whatsNew.js is held back (another release is editing it); it moves to `ls` with the viewer.
    const exempt = /\/(demo|demo-boot|whatsNew|whatsNewViewer)\.js$/;
    const bad = files.filter((f) => !exempt.test(f) && /\b(localStorage|sessionStorage)\b/.test(code(f)));
    assert(bad.length === 0, 'E1 no js/ file but demo.js / demo-boot.js touches localStorage or sessionStorage directly: ' + bad.join(', '));
    const idb = files.filter((f) => /\bindexedDB\b/.test(code(f)) && !/\/demo-boot\.js$/.test(f));
    assert(idb.length === 3 && idb.every((f) => /DEMO\)/.test(code(f))), 'E2 the three IndexedDB modules each check DEMO: ' + idb.map((f) => f.split('/').pop()).join(', '));
    const app = code(root + '/app.js');
    assert(/DEMO \? none : (registerSW|initPush|initSync|reschedule)/.test(app) && /const initWhatsNew = DEMO/.test(app) && /const refreshWeather = DEMO/.test(app) && /const initSleepPrompt = DEMO/.test(app) && /const maybeNudge = DEMO/.test(app), 'E3 app.js skips the start-ups in demo mode');
    const sw = fs.readFileSync(root + '/../sw.js', 'utf8'); const shell = sw.slice(sw.indexOf('SHELL = ['), sw.indexOf('];', sw.indexOf('SHELL = [')));
    for (const f of ['./demo.html', './js/demo-boot.js', './js/demo.js', './js/demoData.js', './js/demoApi.js', './js/demos.js', './vendor/tooz/tooz.js']) assert(shell.includes(`'${f}'`), `E4 sw.js SHELL has ${f}`);
    assert(/demo\.html/.test(sw.slice(sw.indexOf("req.mode === 'navigate'"), sw.indexOf("req.mode === 'navigate'") + 500)), 'E5 sw.js serves demo.html its own page on navigation');
    assert(fs.readFileSync(root + '/../vendor/tooz/VERSION', 'utf8').trim() === '1.3.0' && !fs.existsSync(root + '/../vendor/tooz/tooz.iife.js'), 'E6 vendored Tooz 1.3.0, no iife build');
  }

  assert(tz.length === 0, 'F1 no [Tooz] warnings: ' + tz.join(' | '));
  await browser.close();
  finish('t77');
})();
