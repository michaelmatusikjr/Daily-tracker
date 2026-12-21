const __ROOT = require('path').resolve(__dirname, '..');
// Google-only sign-in (server GOOGLE_ONLY=1, Dec 2026): Google is the one way in and the only proof.
// Needs a real browser for the sign-in sheet, the GIS button (stubbed as in t64/t123), Google's account chooser (routed) and the Settings pages. Real Worker in Miniflare (port 8889).
const { chromium } = require('playwright');
const fs = require('fs');
const crypto = require('crypto');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8889';
const RKEY = 'reg-key-for-sync-tests-1';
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

/** A Google-only account made in the page (no password), signed in on that page. */
const makeGoogle = (p, username, sub, pid = null) => H(p, `await S.checkServer(); const o = await S.googleOptions(); const t = await window.__gsiMint(o.nonce, '${sub}');
  await S.createAccountWithGoogle({ challengeId: o.challengeId, idToken: t, username: '${username}', registerKey: '${RKEY}' });
  ${pid ? `await S.syncProfiles(['${pid}']);` : ''} await S.syncNow(); return true;`);

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8889, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20', GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_ONLY: '1' },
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
    assert(await makeGoogle(O.p, 'gowner', 'sub-owner', 'po') === true, 'setup: owner account made with Google, no password');
    assert(await makeGoogle(M.p, 'gmember', 'sub-max', 'pm') === true, 'setup: member account made with Google, no password');
    const inv = await H(O.p, `await H.createHousehold({ name: 'Home' }); return (await H.makeInvite({ name: 'Max' })).link;`);
    await H(M.p, `await H.acceptInvite('${String(inv).slice(String(inv).indexOf('#'))}'); return true;`);
    const conf = await H(O.p, `await H.refresh(); const w = H.status().waiting[0] || null; if (!w) return 'none'; await H.confirmJoin(w.id); await H.refresh(); return true;`);
    assert(conf === true, 'setup: owner added the member ' + JSON.stringify(conf));
    const mid = (await db.prepare("SELECT id FROM accounts WHERE username = 'gmember'").first()).id;
    assert((await db.prepare("SELECT auth_hash FROM accounts WHERE username = 'gowner'").first()).auth_hash === '', 'setup: no password verifier stored');

    // A: passwords are refused, old sign-in calls say so
    const pw = await H(O.p, `try { await S.signIn({ username: 'gowner', password: 'correct horse battery' }); return 'signed in'; } catch (e) { return e.message; }`);
    assert(pw !== 'signed in', 'A1 a password sign-in is refused: ' + JSON.stringify(pw));

    // B: a signed-out device: the sign-in sheet is the Google button only
    const N = await openApp(browser, { profiles: [['pn', 'New', data()]] });
    await H(N.p, 'await S.checkServer(); return true;');
    await go(N.p, '#settings/account');
    await waitFor(async () => N.p.locator('#acct-signin').count());
    await N.p.click('#acct-signin');
    assert(await waitFor(async () => visibleStub(N.p, '#google-slot-signin')), 'B1 the sign-in sheet shows the Google button');
    assert(await N.p.locator('.sheet-root.open input[type="password"]').count() === 0 && await N.p.locator('#signin-faceid').count() === 0 && await N.p.locator('#signin-forgot').count() === 0, 'B2 no password field, passkey button or Forgot password');
    await N.p.evaluate(() => { window.__gsiSub = 'sub-owner'; });
    await N.p.click('#google-slot-signin .gsi-stub');
    assert(await waitFor(async () => (await syncSt(N.p))?.username === 'gowner', 15000), 'B3 Google signs this device in');

    // C: Settings › Account: no password row, Ways to sign in is Google only
    await go(O.p, '#settings/account');
    assert(await hasText(O.p, /Ways to sign in\s*Google/), 'C0 the account page sums up the ways to sign in as Google');
    await go(O.p, '#settings/account/signin');
    assert(await waitFor(async () => O.p.locator('#acct-username').count()), 'C1a Ways to sign in page');
    assert(await O.p.locator('#acct-pw-btn').count() === 0 && !/Password/.test(await text(O.p, '.acct-cred')), 'C1 no password row');
    assert(await hasText(O.p, /Google.*Connected/), 'C2 Ways to sign in lists Google');
    assert(await O.p.locator('#acct-faceid-add').count() === 0 && await O.p.locator('#acct-google-remove').count() === 0 && !/Passkeys/.test(await text(O.p)), 'C3 no passkeys, no Disconnect');

    // D: the owner's page for a member: Link Google, no Reset password; after a while the owner confirms with their own Google
    await db.prepare('UPDATE sessions SET created_at = created_at - ?2 WHERE account_id = (SELECT id FROM accounts WHERE username = ?1)').bind('gowner', 20 * 60000).run();
    await go(O.p, '#settings/household/' + mid);
    assert(await waitFor(async () => O.p.locator('#hh-link-google').count()), 'D1 Link Google (Replace) is there');
    assert(await O.p.locator('#hh-reset-pw').count() === 0, 'D2 no Reset password');
    O.g.sub = 'sub-max-2';
    await O.p.click('#hh-link-google');
    await waitFor(async () => O.p.locator('#hh-google-go').count());
    await O.p.click('#hh-google-go');
    assert(await waitFor(async () => visibleStub(O.p, '#google-slot-proof'), 15000), 'D3 back from Google, the owner is asked for their own Google');
    await O.p.evaluate(() => { window.__gsiSub = 'sub-owner'; });
    await O.p.click('#google-slot-proof .gsi-stub');
    assert(await waitFor(async () => /can now sign in with Google/.test(toasts(O.p)), 15000), 'D4 toast: linked ' + toasts(O.p));
    const N2 = await openApp(browser);
    await H(N2.p, 'await S.checkServer(); return true;');
    const g2 = await H(N2.p, `const o = await S.googleOptions(); const t = await window.__gsiMint(o.nonce, 'sub-max-2'); await S.googleSignIn({ challengeId: o.challengeId, idToken: t }); return S.syncState().username;`);
    assert(g2 === 'gmember', 'D5 the member signs in with the new Google account: ' + JSON.stringify(g2));

    // E: a username change after a while asks for Google, not a password
    await go(O.p, '#settings/account/signin');
    await waitFor(async () => O.p.locator('#acct-username-btn').count());
    await O.p.click('#acct-username-btn');
    await waitFor(async () => O.p.locator('.sheet-root.open input').count());
    assert(await O.p.locator('.sheet-root.open input[type="password"]').count() === 0, 'E1 the username sheet has no password field');
    await O.p.fill('.sheet-root.open input', 'gowner-new');
    await O.p.click('.sheet-root.open .btn.primary');
    assert(await waitFor(async () => visibleStub(O.p, '#google-slot-proof'), 10000), 'E2 Google confirms it');
    await O.p.click('#google-slot-proof .gsi-stub');
    assert(await waitFor(async () => !!(await db.prepare("SELECT 1 AS x FROM accounts WHERE username = 'gowner-new'").first()), 10000), 'E3 server: renamed');

    assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  } finally {
    await browser.close();
    await mf.dispose();
  }
})().catch((e) => { console.log('FAIL: ' + e.stack); process.exitCode = 1; });
