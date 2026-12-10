// Smart sleeps for the browser suites (loaded by run-all.sh with `node -r ./fastwait.js`).
//
// `page.waitForTimeout(ms)` normally always sleeps `ms`. Here it returns early once nothing can change before
// `ms` is up: in every open page of the browser there is no timer due before the deadline, no fetch, IndexedDB
// transaction, crypto, lock, image or file work in flight, no pending animation frame, and no CSS animation or
// transition ending before the deadline. Checked twice in a row, 25 ms apart. Waiting longer could not change the
// page, so a test behaves as before, only faster.
//
// With Playwright's fake clock installed, its own timer list is checked instead (a paused clock fires nothing).
// Not sped up (the full sleep runs): pages
// mid-navigation, and anything the page can't see: server-side work after a response (Worker waitUntil, cron),
// service-worker push delivery, and the test's own Node-side timers. A test that sleeps to wait for one of those
// must use a real sleep: `await new Promise((r) => setTimeout(r, ms))`.
// FAST_WAIT=0 turns it off.
const pw = require('playwright');

const INSTRUMENT = `(() => {
  if (window.__fw) return;
  const now = performance.now.bind(performance);
  const timers = new Map();
  let inflight = 0, frames = 0;
  const begin = () => { inflight++; let done = false; return () => { if (!done) { done = true; inflight--; } }; };
  const track = (p) => { const end = begin(); Promise.resolve(p).then(end, end); return p; };
  const oST = window.setTimeout, oCT = window.clearTimeout, oSI = window.setInterval, oCI = window.clearInterval;
  const st = function (fn, d, ...a) {
    const delay = Math.max(0, Number(d) || 0); let id;
    const cb = typeof fn === 'function' ? function (...x) { timers.delete(id); return fn.apply(this, x); } : fn;
    id = oST.call(window, cb, delay, ...a); timers.set(id, now() + delay); return id;
  };
  const si = function (fn, d, ...a) {
    const delay = Math.max(0, Number(d) || 0); let id;
    const cb = typeof fn === 'function' ? function (...x) { timers.set(id, now() + delay); return fn.apply(this, x); } : fn;
    id = oSI.call(window, cb, delay, ...a); timers.set(id, now() + delay); return id;
  };
  const ct = function (id) { timers.delete(id); return oCT.call(window, id); };
  const ci = function (id) { timers.delete(id); return oCI.call(window, id); };
  window.setTimeout = st; window.setInterval = si; window.clearTimeout = ct; window.clearInterval = ci;
  const oRAF = window.requestAnimationFrame, oCAF = window.cancelAnimationFrame; const rafs = new Set();
  window.requestAnimationFrame = function (fn) { let id; id = oRAF.call(window, (t) => { rafs.delete(id); fn(t); }); rafs.add(id); return id; };
  window.cancelAnimationFrame = function (id) { rafs.delete(id); return oCAF.call(window, id); };
  const oFetch = window.fetch; if (oFetch) window.fetch = function (...a) { return track(oFetch.apply(this, a)); };
  const S = window.SubtleCrypto && SubtleCrypto.prototype;
  if (S) for (const k of ['encrypt', 'decrypt', 'sign', 'verify', 'digest', 'generateKey', 'deriveKey', 'deriveBits', 'importKey', 'exportKey', 'wrapKey', 'unwrapKey']) {
    const o = S[k]; if (typeof o === 'function') S[k] = function (...a) { return track(o.apply(this, a)); };
  }
  if (window.IDBDatabase) {
    const oTx = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...a) { const tx = oTx.apply(this, a); const end = begin(); for (const e of ['complete', 'abort', 'error']) tx.addEventListener(e, end); return tx; };
    for (const k of ['open', 'deleteDatabase']) { const o = IDBFactory.prototype[k]; IDBFactory.prototype[k] = function (...a) { const r = o.apply(this, a); const end = begin(); for (const e of ['success', 'error', 'blocked']) r.addEventListener(e, end); return r; }; }
  }
  if (navigator.locks) { const o = navigator.locks.request.bind(navigator.locks); navigator.locks.request = (...a) => track(o(...a)); }
  if (navigator.credentials) for (const k of ['create', 'get']) { const o = navigator.credentials[k]?.bind(navigator.credentials); if (o) navigator.credentials[k] = (...a) => track(o(...a)); }
  if (window.createImageBitmap) { const o = window.createImageBitmap; window.createImageBitmap = function (...a) { return track(o.apply(this, a)); }; }
  if (window.HTMLCanvasElement) { const o = HTMLCanvasElement.prototype.toBlob; HTMLCanvasElement.prototype.toBlob = function (cb, ...a) { const end = begin(); return o.call(this, (b) => { end(); cb(b); }, ...a); }; }
  if (window.FileReader) for (const k of ['readAsDataURL', 'readAsText', 'readAsArrayBuffer']) { const o = FileReader.prototype[k]; FileReader.prototype[k] = function (...a) { const end = begin(); this.addEventListener('loadend', end); return o.apply(this, a); }; }
  window.__fw = {
    /** Can anything change the page in the next \`left\` ms? */
    busy(left) { return !!this.why(left); },
    /** Why the page may still change in the next \`left\` ms ('' = it can't). */
    why(left) {
      if (inflight > 0) return 'inflight';
      if (rafs.size > 0) return 'raf';
      const t = now(), deadline = t + left;
      if (window.setTimeout !== st || window.setInterval !== si) {
        // Playwright's fake clock owns the page's timers (its own ticker is the only real timer left): ask it.
        const c = window.__pwClock && window.__pwClock.controller;
        if (!c || typeof c._firstTimer !== 'function') return 'override'; // something else replaced the timers: don't guess
        if (c._realTime) { // running in real time (install); a paused clock fires nothing by itself
          c._syncRealTime();
          const f = c._firstTimer();
          if (f && f.callAt <= c._now.ticks + left) return 'clock-timer:' + Math.round(f.callAt - c._now.ticks);
        }
      } else {
        for (const [id, at] of timers) { if (at < t - 2000) timers.delete(id); else if (at <= deadline) return 'timer:' + Math.round(at - t); }
      }
      if (document.readyState !== 'complete') return 'loading';
      for (const a of document.getAnimations ? document.getAnimations() : []) {
        if (a.playState === 'pending') return 'anim-pending';
        if (a.playState !== 'running') continue;
        const c = a.effect && a.effect.getComputedTiming();
        if (!c || !isFinite(c.endTime) || a.currentTime == null) continue; // endless (spinners): never settles anyway
        const rest = (c.endTime - a.currentTime) / Math.abs(a.playbackRate || 1);
        if (rest > 0 && rest <= left) return 'anim';
      }
      return '';
    },
  };
})();`;

let patchedProto = false;
function patchPage(page) {
  if (patchedProto || !page) return;
  const proto = Object.getPrototypeOf(page);
  const orig = proto.waitForTimeout;
  if (typeof orig !== 'function') return;
  patchedProto = true;
  proto.waitForTimeout = async function fastWaitForTimeout(ms) {
    if (process.env.FAST_WAIT === '0' || !(ms > 60)) return orig.call(this, ms);
    const end = Date.now() + ms;
    if (process.env.FW_PROFILE) { const t0 = Date.now(); const site = callSite(); try { return await waitLoop.call(this, end); } finally { const w = Date.now() - t0; const r = (prof[site] ||= { calls: 0, waited: 0, asked: 0, why: {} }); r.calls++; r.waited += w; r.asked += ms; r.why[lastWhy] = (r.why[lastWhy] || 0) + w; } }
    return waitLoop.call(this, end);
  };
  async function waitLoop(end) {
    const sleep = (t) => new Promise((r) => setTimeout(r, Math.max(0, t)));
    let quiet = 0;
    for (;;) {
      const left = end - Date.now();
      if (left <= 0) return;
      let busy = true;
      try { busy = await anyBusy(this, left); } catch { busy = true; }
      if (!busy) { if (++quiet >= 2) return; } else quiet = 0;
      await sleep(Math.min(25, end - Date.now()));
    }
  }
}
const prof = {}; let lastWhy = '';
function callSite() { const l = (new Error().stack || '').split('\n').find((x) => /tests\/(t\d+|h118|testprep)[^/]*\.js/.test(x) && !/fastwait/.test(x)) || '?'; const m = /tests\/([^/]+\.js):(\d+)/.exec(l); return m ? m[1] + ':' + m[2] : '?'; }
if (process.env.FW_PROFILE) process.on('exit', () => { require('fs').writeFileSync(require('path').join(process.env.FW_PROFILE, process.pid + '.json'), JSON.stringify(prof)); });

const stats = {};
if (process.env.FW_DEBUG) process.on('exit', () => console.error('fastwait reasons:', JSON.stringify(stats)));
async function anyBusy(page, left) {
  const browser = page.context().browser();
  const pages = browser ? browser.contexts().flatMap((c) => c.pages()) : page.context().pages();
  for (const p of pages) {
    if (p.isClosed()) continue;
    if (p.url() === 'about:blank') continue;
    const b = await p.evaluate((l) => (window.__fw ? window.__fw.why(l) : 'no-fw'), left);
    lastWhy = String(b).replace(/:-?\d+$/, '');
    if (process.env.FW_DEBUG) { const k = String(b).replace(/:(-?\d+)$/, (m, n) => ':' + (n < 0 ? 'due' : n < 200 ? '<200' : n < 1000 ? '<1s' : '>=1s')); stats[k] = (stats[k] || 0) + 1; }
    if (b) return true;
  }
  return false;
}

function wrapContext(ctx) {
  if (ctx.__fwWrapped) return ctx;
  ctx.__fwWrapped = true;
  ctx.on('page', patchPage);
  for (const p of ctx.pages()) patchPage(p);
  return ctx;
}

const origLaunch = pw.chromium.launch.bind(pw.chromium);
pw.chromium.launch = async (...a) => {
  const b = await origLaunch(...a);
  const origNewContext = b.newContext.bind(b);
  b.newContext = async (...c) => { const ctx = await origNewContext(...c); await ctx.addInitScript(INSTRUMENT); return wrapContext(ctx); };
  const origNewPage = b.newPage.bind(b);
  b.newPage = async (...c) => { const p = await origNewPage(...c); await p.context().addInitScript(INSTRUMENT); wrapContext(p.context()); patchPage(p); return p; };
  return b;
};
if (pw.chromium.launchPersistentContext) {
  const o = pw.chromium.launchPersistentContext.bind(pw.chromium);
  pw.chromium.launchPersistentContext = async (...a) => { const ctx = await o(...a); await ctx.addInitScript(INSTRUMENT); return wrapContext(ctx); };
}
