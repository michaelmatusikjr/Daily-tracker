const __ROOT = require('path').resolve(__dirname, '..');
// Google sign-in with a password for every account (1.34.0, SYNC.md › Password for all, #138). The real Worker in
// Miniflare verifies RS256 ID tokens against a locally generated key served as Google's JWKS (Miniflare outbound
// service); Google Identity Services is stubbed (page.route), and the stub's button mints a token in Node with the
// nonce the app initialised it with. Covers: Create account offering Google, one "Sign-in methods" list, Connect
// Google (no passphrase), a new device signed in with Google unlocking with the password (wrong password, recovery
// key then a new password), a device that has the keys, an unlinked Google account → Create account with its ticket
// (recovery key skipped with the warning), Disconnect Google, the retired passphrase endpoint, the script failing to
// load and offline (button hidden, no Google request).
const { chromium } = require('playwright');
const fs = require('fs');
const crypto = require('crypto');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8792';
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
const KID = 'kid-t64';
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
  await ctx.route('https://accounts.google.com/**', (r) => (r.request().url() === GSI ? r.fallback() : r.abort()));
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
  return { ctx, p, googleReqs };
}
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(300));
const lsJSON = (p, k) => p.evaluate((x) => JSON.parse(localStorage.getItem(x) || 'null'), k);
const syncSt = (p) => lsJSON(p, 'dailyTracker:sync');
const profiles = (p) => lsJSON(p, 'dailyTracker:profiles').then((x) => x.profiles);
// Read at once (no auto-wait): a locator's textContent() waits 30 s when no sheet is open.
const sheetTitle = (p) => p.evaluate(() => { const t = [...document.querySelectorAll('.sheet-root.open .sheet-title')].pop(); return t ? t.textContent : null; }).catch(() => null);
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(150); } return v; };
const clickSheet = (p, text) => p.click(`.sheet-root.open .sheet-foot button:has-text("${text}")`);
const toasts = (p) => (p.__toasts || []).join(' | ');
const visibleStub = (p, slot) => p.locator(`${slot}:not([hidden]) .gsi-stub`).count();
/** After Create account: decline the passkey offer, then save (or skip) the recovery key, then finish the picker. */
async function finishSignUp(p, { save = true } = {}) {
  const out = {};
  await waitFor(async () => ['Recovery key', 'Add a passkey?'].includes(await sheetTitle(p)), 15000);
  if (!['Recovery key', 'Add a passkey?'].includes(await sheetTitle(p))) console.log('sign-up stuck:', await sheetTitle(p), await p.locator('.sheet-root.open .form-error').allTextContents());
  if ((await sheetTitle(p)) === 'Add a passkey?') { await p.click('.sheet-root.open .dialog-actions button:has-text("Cancel")'); await waitFor(async () => (await sheetTitle(p)) === 'Recovery key', 8000); }
  if (save) {
    await p.click('.sheet-root.open .dialog-actions button:has-text("Save a recovery key")');
    await waitFor(async () => (await sheetTitle(p)) === 'Your recovery key', 8000);
    out.recovery = (await p.locator('.recovery-key').textContent()).trim();
    await p.check('#rec-saved');
    await p.click('.sheet-root.open .sheet-foot .btn.primary');
  } else {
    await p.click('.sheet-root.open .dialog-actions button:has-text("Skip")');
    await waitFor(async () => (await sheetTitle(p)) === 'Continue without a recovery key?', 8000);
    out.warning = await p.locator('.sheet-root.open .dialog-msg').last().textContent();
    await p.click('.sheet-root.open .dialog-actions button:has-text("Continue anyway")');
  }
  await waitFor(async () => (await sheetTitle(p)) === 'Sync this device’s data?' || !(await p.locator('.sheet-root.open').count()), 10000);
  if ((await sheetTitle(p)) === 'Sync this device’s data?') await clickSheet(p, 'Done');
  await p.waitForTimeout(400);
  return out;
}

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8792, host: '127.0.0.1',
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

  // ===== A: password account "Family" (Create account offers Google too); then Settings › Connect Google =====
  const A = await openApp(browser, { profiles: [['pm', 'Mick', data({ tasks: [task('t1', 'Buy milk')] })]] });
  await go(A.p, '#settings/all');
  await A.p.click('.acct-panel button:has-text("Create account")');
  await waitFor(() => visibleStub(A.p, '#google-slot-create'));
  assert(await visibleStub(A.p, '#google-slot-create') === 1 && await A.p.locator('#google-slot-create .gsi-stub').getAttribute('data-text') === 'signup_with', 'C0 the Create account sheet offers "Sign up with Google" too');
  await A.p.fill('[aria-label="Username"]', 'Family');
  await A.p.fill('.sheet-root.open [aria-label="Password"]', PW);
  await A.p.fill('[aria-label="Confirm password"]', PW);
  await clickSheet(A.p, 'Create account');
  const { recovery } = await finishSignUp(A.p, { save: true });
  await waitFor(async () => (await syncSt(A.p))?.synced?.includes('pm') && (await syncSt(A.p))?.lastOk, 12000);
  await go(A.p, '#settings/account/signin');
  await waitFor(() => A.p.locator('#acct-google-add').count(), 8000);
  const methods = await A.p.$$eval('.acct-methods li[data-method]', (e) => e.map((x) => x.dataset.method));
  assert(methods[0] === 'google' && methods.includes('passkeys') && methods.includes('recovery'), 'S1 Settings › one "Sign-in methods" list: Google, passkeys, recovery key… (#140): ' + methods.join());
  assert(await A.p.locator('#acct-username').textContent() === 'family' && await A.p.locator('#acct-pw-btn').textContent() === 'Change password', 'S1b Username and Change password near the top (#140, #142)');
  await A.p.click('#acct-google-add');
  await waitFor(async () => ['Connect Google', 'Confirm it’s you'].includes(await sheetTitle(A.p)), 8000);
  if ((await sheetTitle(A.p)) === 'Confirm it’s you') { await A.p.fill('.sheet-root.open [aria-label="Password"]', PW); await clickSheet(A.p, 'Continue'); await waitFor(async () => (await sheetTitle(A.p)) === 'Connect Google', 8000); }
  assert(await sheetTitle(A.p) === 'Connect Google' && await A.p.locator('.sheet-root.open input[aria-label*="assphrase"]').count() === 0, 'S2 Connect Google: no passphrase any more (#138)');
  await waitFor(() => visibleStub(A.p, '#google-slot-link'));
  await A.p.click('#google-slot-link .gsi-stub');
  await waitFor(async () => toasts(A.p).includes('Google connected'), 10000);
  assert(toasts(A.p).includes('Google connected'), 'S3 Google connected');
  const row = await db.prepare("SELECT * FROM accounts WHERE username = 'family'").first();
  assert(/^[0-9a-f]{64}$/.test(row.google_sub) && !row.wrapped_gp, 'S4 server: a hash of sub, no passphrase wrap');
  assert(!JSON.stringify(row).includes('gmail') && !JSON.stringify(row).includes('sub-family'), 'S5 no email and no raw sub on the server');
  await waitFor(() => A.p.locator('#acct-google-remove').count(), 8000);
  assert(await A.p.locator('#acct-google-remove').count() === 1, 'S6 linked: Disconnect is offered');

  // ===== F: a brand-new install; Family's Google on the first screen → the password unlocks (no passphrase) =====
  {
    const F = await openApp(browser, {});
    assert(await F.p.locator('.onboarding.ob-first').count() === 1, 'F1 first screen');
    await waitFor(() => visibleStub(F.p, '#google-slot-first'));
    assert(await visibleStub(F.p, '#google-slot-first') === 1, 'F2 first screen shows Continue with Google');
    await F.p.click('#google-slot-first .gsi-stub');
    await waitFor(async () => (await sheetTitle(F.p)) === 'Unlock your data', 10000);
    assert(await F.p.locator('.sheet-root.open .field-label').first().textContent() === 'Password', 'N1 a new device signed in with Google asks for the password once');
    assert(await F.p.locator('.sheet-root.open button:has-text("Use recovery key instead")').count() === 1 && await F.p.locator('#unlock-approve').count() === 1, 'N2 …or the recovery key, or approval from another device');
    await F.p.fill('.sheet-root.open [aria-label="Password"]', 'not the password');
    await clickSheet(F.p, 'Unlock');
    await waitFor(async () => (await F.p.locator('.sheet-root.open .form-error').textContent()) === 'Wrong password', 15000);
    assert(await F.p.locator('.sheet-root.open .form-error').textContent() === 'Wrong password' && (await syncSt(F.p)).locked === true, 'N3 a wrong password: clear message, still locked');
    await F.p.fill('.sheet-root.open [aria-label="Password"]', PW);
    await clickSheet(F.p, 'Unlock');
    await waitFor(async () => (await profiles(F.p)).some((x) => x.id === 'pm'), 20000);
    await F.p.waitForTimeout(800);
    const pf = await profiles(F.p);
    assert(pf.some((x) => x.id === 'pm') && !pf.some((x) => x.placeholder), 'N4 the account downloads and replaces the untouched placeholder');
    const st = await syncSt(F.p);
    assert(st.via === 'google' && !st.locked && st.username === 'family', 'N5 signed in with Google, unlocked');
    assert(JSON.stringify(await lsJSON(F.p, 'dailyTracker:data:pm')).includes('Buy milk') && await F.p.locator('.onboarding.ob-first').count() === 0, 'N6 Mick’s data is on the new device; the first screen is gone');
    await F.ctx.close();
  }

  // ===== R: a new device that forgot the password: Google, then the recovery key, then a new password =====
  {
    const R = await openApp(browser, {});
    await waitFor(() => visibleStub(R.p, '#google-slot-first'));
    await R.p.click('#ob-signin');
    await R.p.waitForTimeout(500);
    await waitFor(() => visibleStub(R.p, '#google-slot-signin'));
    assert(await visibleStub(R.p, '#google-slot-signin') === 1, 'R1 the sign-in sheet shows Continue with Google');
    await R.p.click('#google-slot-signin .gsi-stub');
    await waitFor(async () => (await sheetTitle(R.p)) === 'Unlock your data', 10000);
    await R.p.click('.sheet-root.open button:has-text("Use recovery key instead")');
    await R.p.fill('.sheet-root.open [aria-label="Recovery key"]', recovery);
    await clickSheet(R.p, 'Unlock');
    await waitFor(async () => (await sheetTitle(R.p)) === 'Set a new password', 20000);
    assert(await sheetTitle(R.p) === 'Set a new password', 'R2 unlocked with the recovery key: offered a new password');
    await R.p.fill('.sheet-root.open [aria-label="New password"]', 'a brand new password 9');
    await R.p.fill('.sheet-root.open [aria-label="Confirm new password"]', 'a brand new password 9');
    await clickSheet(R.p, 'Save password');
    await waitFor(async () => toasts(R.p).includes('Password changed'), 10000);
    assert(toasts(R.p).includes('Password changed'), 'R3 new password saved');
    await waitFor(async () => (await profiles(R.p)).some((x) => x.id === 'pm'), 15000);
    assert((await profiles(R.p)).some((x) => x.id === 'pm'), 'R4 the account is on this device');
    await R.ctx.close();
    const D = await openApp(browser, {});
    await D.p.click('#ob-signin'); await D.p.waitForTimeout(400);
    await D.p.fill('.sheet-root.open [aria-label="Username"]', 'family');
    await D.p.fill('.sheet-root.open [aria-label="Password"]', 'a brand new password 9');
    await clickSheet(D.p, 'Sign in');
    await waitFor(async () => (await profiles(D.p)).some((x) => x.id === 'pm'), 20000);
    assert((await profiles(D.p)).some((x) => x.id === 'pm'), 'R5 the new password signs in and unlocks');
    await D.ctx.close();
  }

  // ===== K: a device that already has the keys (session ended): Google signs in with nothing to type =====
  {
    const sid = (await syncSt(A.p)).sessionId;
    await db.prepare('DELETE FROM sessions WHERE id = ?1').bind(sid).run();
    await A.p.evaluate(async () => (await import('./js/sync.js')).syncNow());
    await waitFor(async () => (await syncSt(A.p))?.expired, 8000);
    await go(A.p, '#settings/all');
    await A.p.click('.acct-panel button:has-text("Sign in again")');
    await A.p.waitForTimeout(500);
    await waitFor(() => visibleStub(A.p, '#google-slot-signin'));
    await A.p.click('#google-slot-signin .gsi-stub');
    await waitFor(async () => { const s = await syncSt(A.p); return s?.token && !s.expired; }, 10000);
    await A.p.waitForTimeout(600);
    const s = await syncSt(A.p);
    assert(s.token && !s.locked && s.via === 'google' && await sheetTitle(A.p) !== 'Unlock your data', 'K1 same device, keys kept: nothing asked');
  }

  // ===== G: an unlinked Google account → Create account with its ticket (username + password), recovery skipped =====
  {
    const G = await openApp(browser, {});
    await G.p.evaluate(() => { window.__gsiSub = 'sub-gail'; });
    await waitFor(() => visibleStub(G.p, '#google-slot-first'));
    await G.p.click('#google-slot-first .gsi-stub');
    await waitFor(async () => (await sheetTitle(G.p)) === 'Create account', 10000);
    assert(/No account is linked to this Google account yet/.test(await G.p.locator('.sheet-root.open .acct-create-note').textContent()), 'G1 an unlinked Google account: Create account opens with a note');
    assert(await G.p.locator('.sheet-root.open .acct-google-done:not([hidden])').count() === 1 && await visibleStub(G.p, '#google-slot-create') === 0, 'G2 Google is attached already (no second Google button)');
    assert(!(await syncSt(G.p))?.token, 'G3 …and nothing is signed in yet');
    await G.p.fill('.sheet-root.open [aria-label="Username"]', 'gail');
    await G.p.fill('.sheet-root.open [aria-label="Password"]', 'gail password 123');
    await G.p.fill('.sheet-root.open [aria-label="Confirm password"]', 'gail password 123');
    await clickSheet(G.p, 'Create account');
    const sk = await finishSignUp(G.p, { save: false });
    assert(sk.warning === 'If you forget your password and lose your recovery key, your data is permanently lost.', 'G4 Skip without a passkey that unlocks: the warning, verbatim');
    await waitFor(async () => (await syncSt(G.p))?.token, 10000);
    const g = await db.prepare("SELECT * FROM accounts WHERE username = 'gail'").first();
    assert(g && g.auth_hash.length === 64 && g.wrapped_pw && g.google_sub && !g.wrapped_gp && !g.wrapped_rec && g.kdf === 2, 'G5 server: password + Google, no recovery key, no passphrase, kdf 2');
    // Google then signs in on a new device; the password unlocks.
    const H = await openApp(browser, {});
    await H.p.evaluate(() => { window.__gsiSub = 'sub-gail'; });
    await waitFor(() => visibleStub(H.p, '#google-slot-first'));
    await H.p.click('#google-slot-first .gsi-stub');
    await waitFor(async () => (await sheetTitle(H.p)) === 'Unlock your data', 10000);
    await H.p.fill('.sheet-root.open [aria-label="Password"]', 'gail password 123');
    await clickSheet(H.p, 'Unlock');
    await waitFor(async () => (await syncSt(H.p))?.token && !(await syncSt(H.p)).locked, 15000);
    assert((await syncSt(H.p)).username === 'gail' && !(await syncSt(H.p)).locked, 'G6 Google signs in on a new device and the password unlocks');
    await H.ctx.close();
    // Disconnect Google (a password account may). A brand-new install with an empty account got the welcome tour first.
    for (let i = 0; i < 6 && await G.p.locator('.onboarding .ob-skip').count(); i++) { await G.p.click('.onboarding .ob-skip'); await G.p.waitForTimeout(500); }
    await go(G.p, '#settings/account/signin');
    await waitFor(() => G.p.locator('#acct-google-remove').count(), 8000);
    await G.p.click('#acct-google-remove');
    await G.p.waitForTimeout(400);
    await G.p.click('.sheet-root.open .dialog-actions button:has-text("Disconnect")');
    await waitFor(async () => ['Confirm it’s you'].includes(await sheetTitle(G.p)) || toasts(G.p).includes('Google sign-in removed'), 10000);
    if ((await sheetTitle(G.p)) === 'Confirm it’s you') { await G.p.fill('.sheet-root.open [aria-label="Password"]', 'gail password 123'); await clickSheet(G.p, 'Continue'); }
    await waitFor(async () => toasts(G.p).includes('Google sign-in removed'), 10000);
    assert(!(await db.prepare("SELECT google_sub FROM accounts WHERE username = 'gail'").first()).google_sub, 'G7 Disconnect unlinks Google on the server');
    await G.ctx.close();
  }

  // ===== P: the passphrase is retired: its endpoint answers PASSPHRASE_RETIRED =====
  {
    const r = await A.p.evaluate(async () => { const st = JSON.parse(localStorage.getItem('dailyTracker:sync')); const x = await fetch(st.serverUrl + '/api/google/passphrase', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + st.token }, body: '{}' }); return { status: x.status, body: await x.json().catch(() => null) }; });
    assert(r.body?.code === 'PASSPHRASE_RETIRED', 'P1 the passphrase endpoint is retired (' + r.status + ')');
  }

  // ===== O: offline and a script that fails to load: no button, no Google request, sign-in still works =====
  {
    const O = await openApp(browser, { offline: true });
    await O.p.waitForTimeout(800);
    assert(await O.p.locator('#google-slot-first[hidden]').count() === 1, 'O1 offline: the first screen’s Google button stays hidden');
    await O.p.click('#ob-signin');
    await O.p.waitForTimeout(800);
    assert(await O.p.locator('#google-slot-signin[hidden]').count() === 1 && await O.p.locator('.sheet-root.open [aria-label="Password"]').count() === 1, 'O2 offline: the sign-in sheet has no Google button, password sign-in is there');
    assert(O.googleReqs.length === 0, 'O3 offline: no request to Google or the Google endpoints (' + O.googleReqs.join(', ') + ')');
    await O.ctx.close();
    const X = await openApp(browser, { gsi: 'fail' });
    await X.p.waitForTimeout(1500);
    assert(await X.p.locator('#google-slot-first[hidden]').count() === 1, 'X1 the script fails to load: the button stays hidden');
    assert(!X.googleReqs.some((u) => /\/api\/google\//.test(u)), 'X2 …and no challenge was asked for');
    await X.p.click('#ob-signin');
    await X.p.waitForTimeout(400);
    await X.p.fill('.sheet-root.open [aria-label="Username"]', 'family');
    await X.p.fill('.sheet-root.open [aria-label="Password"]', 'a brand new password 9');
    await clickSheet(X.p, 'Sign in');
    await waitFor(async () => (await profiles(X.p)).some((x) => x.id === 'pm'), 20000);
    assert((await profiles(X.p)).some((x) => x.id === 'pm'), 'X3 password sign-in works as before');
    await X.ctx.close();
  }

  await A.ctx.close();
  await browser.close();
  await mf.dispose();
  assert(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
  process.exit(process.exitCode || 0);
})().catch((e) => { console.log('FAIL: crash ' + (e.stack || e)); process.exit(1); });
