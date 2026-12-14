const __ROOT = require('path').resolve(__dirname, '..');
// Owner links a member's Google (Settings › Household › a person), the step before Google-only sign-in.
// Needs a real browser for Google's account chooser (a page trip, routed here) and the sign-in button (GIS stubbed as in t64) and the Settings pages. Real Worker in Miniflare (port 8857).
const { chromium } = require('playwright');
const fs = require('fs');
const crypto = require('crypto');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8857';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const GSI = 'https://accounts.google.com/gsi/client';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = keyOf(new Date());
const task = (id, title, o = {}) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1, ...o });
const data = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: false, timeFormat: '24' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });

// "Google": its signing key, published as the JWKS the Worker fetches.
const google = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'kid-t123';
const b64u = (b) => Buffer.from(b).toString('base64url');
function mint(nonce, sub) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: 'RS256', kid: KID, typ: 'JWT' }));
  const body = b64u(JSON.stringify({ iss: 'https://accounts.google.com', aud: CLIENT_ID, azp: CLIENT_ID, sub, email: sub + '@gmail.example', email_verified: true, nonce, iat: now, exp: now + 3600 }));
  return `${head}.${body}.${b64u(crypto.sign('RSA-SHA256', Buffer.from(head + '.' + body), google.privateKey))}`;
}
// The GIS stub: initialize() keeps the config, renderButton() draws a plain button that "signs in" as window.__gsiSub.
const GSI_STUB = `window.google = { accounts: { id: {
  initialize(cfg) { window.__gsiCfg = cfg; window.__gsiInits = (window.__gsiInits || 0) + 1; },
  renderButton(el, o) { const b = document.createElement('button'); b.type = 'button'; b.className = 'gsi-stub'; b.textContent = 'Continue with Google'; b.dataset.text = o.text;
    b.onclick = async () => { const cfg = window.__gsiCfg; const t = await window.__gsiMint(cfg.nonce, window.__gsiSub || 'sub-family'); cfg.callback({ credential: t, select_by: 'btn' }); };
    el.replaceChildren(b); },
  prompt() {}, cancel() {}, disableAutoSelect() {},
} } };`;

async function openApp(browser, { profiles = null, gsi = 'stub', offline = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: 'light', deviceScaleFactor: 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  const googleReqs = [];
  ctx.on('request', (r) => { if (/accounts\.google\.com|googleapis|\/api\/google\//.test(r.url())) googleReqs.push(r.url()); });
  await ctx.route(GSI, (r) => (gsi === 'stub' ? r.fulfill({ status: 200, contentType: 'text/javascript', body: GSI_STUB }) : r.abort()));
  // Google's account chooser: answers at once as g.sub (or "cancelled"), back to the app with the token in the fragment.
  const g = { sub: 'sub-family', urls: [], deny: false };
  await ctx.route('https://accounts.google.com/**', (r) => {
    const u = new URL(r.request().url());
    if (u.href === GSI) return r.fallback();
    if (u.pathname !== '/o/oauth2/v2/auth') return r.abort();
    g.urls.push(u.href);
    const q = u.searchParams;
    const frag = g.deny ? `state=${q.get('state')}&error=access_denied` : `state=${q.get('state')}&id_token=${mint(q.get('nonce'), g.sub)}&authuser=1&prompt=consent`;
    return r.fulfill({ status: 302, headers: { location: q.get('redirect_uri') + '#' + frag } });
  });
  await ctx.addInitScript(([profs, api, rkey, off]) => {
    if (off) Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false, configurable: true });
    localStorage.setItem('dailyTracker:googleTest', '1');
    if (localStorage.getItem('dailyTracker:pushConfig')) return;
    if (profs) {
      localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: profs[0][0], profiles: profs.map(([id, name]) => ({ id, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } })) }));
      for (const [id, , d] of profs) localStorage.setItem('dailyTracker:data:' + id, JSON.stringify(d));
    }
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ serverUrl: api, registerKey: rkey }));
  }, [profiles, API, RKEY, offline]);
  const p = await ctx.newPage();
  await p.exposeFunction('__gsiMint', (nonce, sub) => mint(nonce, sub));
  await p.exposeFunction('__toastLog', (m) => { p.__toasts = [...(p.__toasts || []), m]; });
  await p.addInitScript(() => { new MutationObserver(() => { document.querySelectorAll('.toast-msg:not([data-l])').forEach((t) => { t.dataset.l = 1; window.__toastLog(t.textContent); }); }).observe(document, { childList: true, subtree: true }); });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP); await p.waitForTimeout(700);
  return { ctx, p, googleReqs, g };
}
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(300));
const lsJSON = (p, k) => p.evaluate((x) => JSON.parse(localStorage.getItem(x) || 'null'), k);
const syncSt = (p) => lsJSON(p, 'dailyTracker:sync');
const sheetTitle = (p) => p.evaluate(() => { const t = [...document.querySelectorAll('.sheet-root.open .sheet-title')].pop(); return t ? t.textContent : null; }).catch(() => null);
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(150); } return v; };
const toasts = (p) => (p.__toasts || []).join(' | ');
const visibleStub = (p, slot) => p.locator(`${slot}:not([hidden]) .gsi-stub`).count();
const H = (p, src) => p.evaluate(async (s) => {
  const S = await import('./js/sync.js'); const HH = await import('./js/household.js');
  try { return await new Function('S', 'H', 'return (async () => {' + s + '})()')(S, HH); } catch (e) { return { err: e.message, code: e.code || null }; }
}, src);
const text = (p, sel = 'main') => p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ')).catch(() => '');
const hasText = (p, re, sel = 'main') => waitFor(async () => re.test(await text(p, sel)), 10000);

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8857, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20', GOOGLE_CLIENT_ID: CLIENT_ID },
    outboundService: (req) => (req.url === 'https://www.googleapis.com/oauth2/v3/certs'
      ? new Response(JSON.stringify({ keys: [{ ...google.publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' }] }), { headers: { 'Content-Type': 'application/json' } })
      : new Response('blocked', { status: 599 })),
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  try {
    const O = await openApp(browser, { profiles: [['po', 'Olive', data()]] });
    const M = await openApp(browser, { profiles: [['pm', 'Max', data()]] });
    for (const [X, u, pid] of [[O, 'gowner', 'po'], [M, 'gmember', 'pm']]) {
      const r = await H(X.p, `await S.createAccount({ username: '${u}', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['${pid}']); await S.syncNow(); return true;`);
      assert(r === true, `setup: account ${u} ${JSON.stringify(r)}`);
    }
    const inv = await H(O.p, `await H.createHousehold({ name: 'Home' }); return (await H.makeInvite({ name: 'Max' })).link;`);
    const frag = String(inv).slice(String(inv).indexOf('#'));
    const acc = await H(M.p, `await H.acceptInvite('${frag}'); return true;`);
    assert(acc === true, 'setup: member accepted ' + JSON.stringify(acc));
    const conf = await H(O.p, `await H.refresh(); const st = H.status(); const w = st.waiting[0] || null; if (!w) return 'none'; await H.confirmJoin(w.id); await H.refresh(); return true;`);
    assert(conf === true, 'setup: owner added the member ' + JSON.stringify(conf));
    const mid = (await db.prepare("SELECT id FROM accounts WHERE username = 'gmember'").first()).id;

    // A: the owner sees who has Google
    await go(O.p, '#settings/household');
    assert(await hasText(O.p, /0 of 2 people linked/), 'A1 Household shows how many people have Google linked');
    await go(O.p, '#settings/household/' + mid);
    assert(await hasText(O.p, /Google sign-in.*Not linked yet/), 'A2 the member’s page says Google isn’t linked');
    assert(await O.p.locator('#hh-link-google').count() === 1, 'A3 with a Link Google button');

    // B: link with the member's Google through Google's account chooser (a full-page trip and back)
    O.g.sub = 'sub-max';
    await O.p.click('#hh-link-google');
    await waitFor(async () => O.p.locator('#hh-google-go').count());
    // The sheet gets its open class a frame after its buttons exist.
    assert(await waitFor(async () => /Max|gmember/.test(await sheetTitle(O.p) || ''), 5000), 'B1 the sheet names the person: ' + await O.p.evaluate(() => [...document.querySelectorAll('.sheet-root.open')].map((r) => r.className + ':' + (r.querySelector('.sheet-title')?.textContent ?? '-')).join(' | ')));
    await O.p.click('#hh-google-go');
    assert(await waitFor(async () => /can now sign in with Google/.test(toasts(O.p)), 15000), 'B2 toast: they can sign in with Google ' + toasts(O.p));
    const u0 = new URL(O.g.urls[0] || 'http://x/');
    assert(u0.searchParams.get('prompt') === 'select_account' && u0.searchParams.get('redirect_uri') === APP && u0.searchParams.get('response_type') === 'id_token', 'B0 Google is asked for its account chooser, back to the app');
    assert(!/id_token|state=/.test(await O.p.evaluate(() => location.href)), 'B6 Google’s answer is gone from the address');
    assert(!!(await db.prepare('SELECT google_sub FROM accounts WHERE id = ?1').bind(mid).first()).google_sub, 'B3 server: the member has Google linked');
    assert(await hasText(O.p, /Google sign-in.*Linked/), 'B4 back on the member’s page, now Linked');
    assert(/Replace/.test(await text(O.p, '#hh-link-google')), 'B5 Replace button');

    // C: the member stays signed in; the member's own page has no Link button and members never see Google status
    assert((await syncSt(M.p))?.token, 'C1 the member is still signed in');
    await go(M.p, '#settings/household');
    assert(await M.p.locator('#hh-google-count').count() === 0, 'C2 members don’t see the Google count');

    // D: the member's Google now signs in on a new device
    const N = await openApp(browser);
    await N.p.evaluate(() => { window.__gsiSub = 'sub-max'; });
    await waitFor(async () => visibleStub(N.p, '#google-slot-first'));
    if (await visibleStub(N.p, '#google-slot-first')) await N.p.click('#google-slot-first .gsi-stub');
    assert(await waitFor(async () => (await syncSt(N.p))?.username === 'gmember', 15000), 'D1 a new device signs in as the member with that Google account');

    // E: a co-owner's Google; an older session asks the owner's password after coming back
    const K = await openApp(browser, { profiles: [['pk', 'Kay', data()]] });
    const rk = await H(K.p, `await S.createAccount({ username: 'gowner2', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['pk']); await S.syncNow(); return true;`);
    assert(rk === true, 'setup: account gowner2 ' + JSON.stringify(rk));
    const inv2 = await H(O.p, `return (await H.makeInvite({ name: 'Kay' })).link;`);
    await H(K.p, `await H.acceptInvite('${String(inv2).slice(String(inv2).indexOf('#'))}'); return true;`);
    const kid = (await db.prepare("SELECT id FROM accounts WHERE username = 'gowner2'").first()).id;
    const c2 = await H(O.p, `await H.refresh(); const w = H.status().waiting[0]; await H.confirmJoin(w.id); await H.setRole('${kid}', 'owner'); await H.refresh(); return true;`);
    assert(c2 === true, 'setup: Kay is a co-owner ' + JSON.stringify(c2));
    await db.prepare('UPDATE sessions SET created_at = created_at - ?2 WHERE account_id = (SELECT id FROM accounts WHERE username = ?1)').bind('gowner', 20 * 60000).run();
    await go(O.p, '#settings/household/' + kid);
    assert(await waitFor(async () => O.p.locator('#hh-link-google').count()), 'E1 a co-owner’s page offers Link Google');
    O.g.sub = 'sub-kay';
    await O.p.click('#hh-link-google');
    await waitFor(async () => O.p.locator('#hh-google-go').count());
    await O.p.click('#hh-google-go');
    assert(await waitFor(async () => /Confirm it/.test(await sheetTitle(O.p) || ''), 15000), 'E2 back from Google, the owner’s password is asked');
    await O.p.fill('.sheet-root.open input[type="password"]', PW);
    await O.p.click('.sheet-root.open .btn.primary');
    assert(await waitFor(async () => !!(await db.prepare('SELECT google_sub FROM accounts WHERE id = ?1').bind(kid).first())?.google_sub, 10000), 'E3 server: the co-owner has Google linked');
    const N2 = await openApp(browser);
    await N2.p.evaluate(() => { window.__gsiSub = 'sub-kay'; });
    await waitFor(async () => visibleStub(N2.p, '#google-slot-first'));
    if (await visibleStub(N2.p, '#google-slot-first')) await N2.p.click('#google-slot-first .gsi-stub');
    assert(await waitFor(async () => (await syncSt(N2.p))?.username === 'gowner2', 15000), 'E4 the co-owner signs in with that Google account');

    // F: cancelled at Google: nothing changes and the owner is told
    const before = (await db.prepare('SELECT google_sub FROM accounts WHERE id = ?1').bind(mid).first()).google_sub;
    O.g.deny = true;
    await go(O.p, '#settings/household/' + mid);
    await waitFor(async () => O.p.locator('#hh-link-google').count());
    await O.p.click('#hh-link-google');
    await waitFor(async () => O.p.locator('#hh-google-go').count());
    await O.p.click('#hh-google-go');
    assert(await waitFor(async () => /was cancelled/.test(toasts(O.p)), 15000), 'F1 toast: Google sign-in was cancelled');
    assert((await db.prepare('SELECT google_sub FROM accounts WHERE id = ?1').bind(mid).first()).google_sub === before, 'F2 the member’s Google is unchanged');

    assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  } finally {
    await browser.close();
    await mf.dispose();
  }
})().catch((e) => { console.log('FAIL: ' + e.stack); process.exitCode = 1; });
