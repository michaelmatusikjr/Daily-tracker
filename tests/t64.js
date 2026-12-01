const __ROOT = require('path').resolve(__dirname, '..');
// 1.23.1: Google + passphrase sign-in (SYNC.md › Google sign-in). The real Worker in Miniflare verifies RS256 ID tokens
// against a locally generated key served as Google's JWKS (Miniflare outbound service); Google Identity Services is
// stubbed (page.route), and the stub's button mints a token in Node with the nonce the app initialised it with.
// Covers: first-screen and sign-in buttons, Add Google in Settings, a new device with the passphrase, a wrong
// passphrase, the recovery fallback (then a new passphrase), a device that already has the keys, creating an account
// with Google (no password; Add a password; Remove refused), Remove Google sign-in, the script failing to load and
// offline (button hidden, no Google request).
const { chromium } = require('playwright');
const fs = require('fs');
const crypto = require('crypto');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8792';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const PASS = 'blue kettle morning';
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
const sheetTitle = (p) => p.locator('.sheet-root.open .sheet-title').last().textContent().catch(() => null);
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(150); } return v; };
const clickSheet = (p, text) => p.click(`.sheet-root.open .sheet-foot button:has-text("${text}")`);
const toasts = (p) => (p.__toasts || []).join(' | ');
const visibleStub = (p, slot) => p.locator(`${slot}:not([hidden]) .gsi-stub`).count();
async function dismissPasskeyOffer(p) {
  await p.waitForTimeout(400);
  if ((await sheetTitle(p)) === 'Add a passkey?') { await p.click('.sheet-root.open button:has-text("Cancel")'); await p.waitForTimeout(300); }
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

  // ===== A: password account "Family" with Mick's data; then Settings › Add Google sign-in =====
  const A = await openApp(browser, { profiles: [['pm', 'Mick', data({ tasks: [task('t1', 'Buy milk')] })]] });
  await go(A.p, '#settings/all');
  await A.p.click('.acct-panel button:has-text("Create account")');
  await A.p.waitForTimeout(400);
  assert(await visibleStub(A.p, '#google-slot-create') === 1, 'C0 the Create account sheet offers Google too');
  await A.p.fill('[aria-label="Username"]', 'Family');
  await A.p.fill('.sheet-root.open [aria-label="Password"]', PW);
  await A.p.fill('[aria-label="Confirm password"]', PW);
  await clickSheet(A.p, 'Create account');
  await waitFor(async () => (await sheetTitle(A.p)) === 'Your recovery key', 15000);
  const recovery = (await A.p.locator('.recovery-key').textContent()).trim();
  await A.p.check('#rec-saved');
  await A.p.click('.sheet-root.open .sheet-foot .btn.primary');
  await waitFor(async () => (await sheetTitle(A.p)) === 'Sync this device’s profiles?');
  await clickSheet(A.p, 'Done');
  await dismissPasskeyOffer(A.p);
  await waitFor(async () => (await syncSt(A.p))?.synced?.includes('pm') && (await syncSt(A.p))?.lastOk, 12000);
  await go(A.p, '#settings/all');
  await waitFor(() => A.p.locator('#acct-google-add').count(), 8000);
  assert(await A.p.locator('.acct-google .info-btn').count() === 1, 'S1 Settings › Account: Google sign-in with an ⓘ');
  await A.p.click('#acct-google-add');
  await A.p.waitForTimeout(500);
  assert(await sheetTitle(A.p) === 'Add Google sign-in', 'S2 Add Google sign-in sheet');
  assert(await A.p.locator('.sheet-root.open [aria-label="Password"]').count() === 0, 'S3 just signed in: no password needed to wrap the key');
  await A.p.fill('[aria-label="New passphrase"]', 'short');
  await A.p.fill('[aria-label="Confirm passphrase"]', 'short');
  await A.p.click('#google-slot-link .gsi-stub');
  await waitFor(async () => (await A.p.locator('#google-slot-link .google-msg').textContent()).length > 0);
  assert(/at least 10/.test(await A.p.locator('#google-slot-link .google-msg').textContent()), 'S4 a short passphrase is refused before anything is sent');
  assert(!(await db.prepare("SELECT google_sub FROM accounts WHERE username = 'family'").first()).google_sub, 'S5 …and nothing was linked');
  await A.p.fill('[aria-label="New passphrase"]', PASS);
  await A.p.fill('[aria-label="Confirm passphrase"]', PASS);
  await waitFor(() => A.p.locator('#google-slot-link:not([hidden]) .gsi-stub').count());
  await A.p.click('#google-slot-link .gsi-stub');
  await waitFor(async () => toasts(A.p).includes('Google sign-in added'), 10000);
  assert(toasts(A.p).includes('Google sign-in added'), 'S6 Google sign-in added');
  const row = await db.prepare("SELECT * FROM accounts WHERE username = 'family'").first();
  assert(/^[0-9a-f]{64}$/.test(row.google_sub) && row.wrapped_gp && row.wrapped_gp.length === 80, 'S7 server: a hash of sub and a 60-byte wrap');
  assert(!JSON.stringify(row).includes('gmail') && !JSON.stringify(row).includes('sub-family'), 'S8 no email and no raw sub on the server');
  await A.p.waitForTimeout(800);
  assert(await A.p.locator('#acct-google-remove').count() === 1 && await A.p.locator('#acct-google-pass').count() === 1, 'S9 linked: Change passphrase / Remove Google sign-in');

  // ===== F: a brand-new install. Unknown Google account first, then Family's on the first screen =====
  {
    const F = await openApp(browser, {});
    assert(await F.p.locator('.onboarding.ob-first').count() === 1, 'F1 first screen');
    await waitFor(() => visibleStub(F.p, '#google-slot-first'));
    assert(await visibleStub(F.p, '#google-slot-first') === 1, 'F2 first screen shows Continue with Google');
    await F.p.evaluate(() => { window.__gsiSub = 'sub-stranger'; });
    await F.p.click('#google-slot-first .gsi-stub');
    await waitFor(async () => (await F.p.locator('#google-slot-first .google-msg').textContent()).length > 0, 8000);
    const msg = await F.p.locator('#google-slot-first .google-msg').textContent();
    assert(/Couldn’t sign in with that Google account/.test(msg) && await F.p.locator('.onboarding.ob-first').count() === 1, 'F3 an unlinked Google account: a plain message, the first screen stays');
    assert(!(await syncSt(F.p))?.token, 'F4 …and not signed in');
    await waitFor(() => visibleStub(F.p, '#google-slot-first'));
    await F.p.evaluate(() => { window.__gsiSub = 'sub-family'; });
    await F.p.click('#google-slot-first .gsi-stub');
    await waitFor(async () => (await sheetTitle(F.p)) === 'Unlock your data', 10000);
    assert(await F.p.locator('.sheet-root.open .field-label').first().textContent() === 'Passphrase', 'N1 a new device asks for the passphrase');
    assert(await F.p.locator('.sheet-root.open .info-btn').count() === 1, 'N2 with an ⓘ about the passphrase');
    await F.p.fill('.sheet-root.open [aria-label="Passphrase"]', 'not the passphrase');
    await clickSheet(F.p, 'Unlock');
    await waitFor(async () => (await F.p.locator('.sheet-root.open .form-error').textContent()) === 'Wrong passphrase', 15000);
    assert(await F.p.locator('.sheet-root.open .form-error').textContent() === 'Wrong passphrase', 'N3 a wrong passphrase: clear message, nothing unlocked');
    assert((await syncSt(F.p)).locked === true, 'N4 still locked');
    await F.p.fill('.sheet-root.open [aria-label="Passphrase"]', PASS);
    await clickSheet(F.p, 'Unlock');
    await waitFor(async () => (await profiles(F.p)).some((x) => x.id === 'pm'), 20000);
    await F.p.waitForTimeout(800);
    const pf = await profiles(F.p);
    assert(pf.some((x) => x.id === 'pm') && !pf.some((x) => x.placeholder), 'N5 the account downloads and replaces the untouched placeholder');
    const st = await syncSt(F.p);
    assert(st.via === 'google' && !st.locked && st.username === 'family', 'N6 signed in with Google, unlocked');
    assert(JSON.stringify(await lsJSON(F.p, 'dailyTracker:data:pm')).includes('Buy milk'), 'N7 Mick’s data is on the new device');
    assert(await F.p.locator('.onboarding.ob-first').count() === 0, 'N8 the first screen is gone');
    await F.ctx.close();
  }

  // ===== R: a new device that forgot the passphrase: recovery key, then a new passphrase =====
  {
    const R = await openApp(browser, {});
    await waitFor(() => visibleStub(R.p, '#google-slot-first'));
    await R.p.click('.ob-first button:has-text("Sign in")');
    await R.p.waitForTimeout(500);
    await waitFor(() => visibleStub(R.p, '#google-slot-signin'));
    assert(await visibleStub(R.p, '#google-slot-signin') === 1, 'R1 the sign-in sheet shows Continue with Google');
    await R.p.click('#google-slot-signin .gsi-stub');
    await waitFor(async () => (await sheetTitle(R.p)) === 'Unlock your data', 10000);
    await R.p.click('.sheet-root.open button:has-text("Use recovery key instead")');
    await R.p.fill('.sheet-root.open [aria-label="Recovery key"]', recovery);
    await clickSheet(R.p, 'Unlock');
    await waitFor(async () => (await sheetTitle(R.p)) === 'New passphrase', 20000);
    assert(await sheetTitle(R.p) === 'New passphrase', 'R2 unlocked with the recovery key: offered a new passphrase');
    await R.p.fill('[aria-label="New passphrase"]', 'a brand new passphrase');
    await R.p.fill('[aria-label="Confirm passphrase"]', 'a brand new passphrase');
    await clickSheet(R.p, 'Save passphrase');
    await waitFor(async () => toasts(R.p).includes('Passphrase saved'), 10000);
    assert(toasts(R.p).includes('Passphrase saved'), 'R3 new passphrase saved');
    await waitFor(async () => (await profiles(R.p)).some((x) => x.id === 'pm'), 15000);
    assert((await profiles(R.p)).some((x) => x.id === 'pm'), 'R4 the account is on this device');
    await R.ctx.close();
    // The old passphrase no longer unlocks; the new one does.
    const D = await openApp(browser, {});
    await waitFor(() => visibleStub(D.p, '#google-slot-first'));
    await D.p.click('#google-slot-first .gsi-stub');
    await waitFor(async () => (await sheetTitle(D.p)) === 'Unlock your data', 10000);
    await D.p.fill('.sheet-root.open [aria-label="Passphrase"]', PASS);
    await clickSheet(D.p, 'Unlock');
    await waitFor(async () => (await D.p.locator('.sheet-root.open .form-error').textContent()) === 'Wrong passphrase', 15000);
    assert(await D.p.locator('.sheet-root.open .form-error').textContent() === 'Wrong passphrase', 'R5 the old passphrase is replaced');
    await D.p.fill('.sheet-root.open [aria-label="Passphrase"]', 'a brand new passphrase');
    await clickSheet(D.p, 'Unlock');
    await waitFor(async () => (await profiles(D.p)).some((x) => x.id === 'pm'), 20000);
    assert((await profiles(D.p)).some((x) => x.id === 'pm'), 'R6 the new passphrase unlocks');
    await D.ctx.close();
  }

  // ===== K: a device that already has the keys (session ended): Google signs in with no passphrase =====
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
    assert(s.token && !s.locked && s.via === 'google' && await sheetTitle(A.p) !== 'Unlock your data', 'K1 same device, keys kept: no passphrase asked');
  }

  // ===== G: create an account with Google (register key), no password; Add a password; Remove =====
  {
    const G = await openApp(browser, { profiles: [['pg', 'Gail', data({ tasks: [task('g1', 'Water plants')] })]] });
    await G.p.evaluate(() => { window.__gsiSub = 'sub-gail'; });
    await go(G.p, '#settings/all');
    await G.p.click('.acct-panel button:has-text("Create account")');
    await G.p.waitForTimeout(400);
    await waitFor(() => visibleStub(G.p, '#google-slot-create'));
    assert(await G.p.locator('#google-slot-create .gsi-stub').getAttribute('data-text') === 'signup_with', 'G1 the create sheet uses "Sign up with Google"');
    await G.p.fill('[aria-label="Username"]', 'gail');
    await G.p.click('#google-slot-create .gsi-stub');
    await waitFor(() => G.p.locator('.acct-pp-fields:not([hidden])').count());
    assert(await G.p.locator('.acct-pw-fields[hidden]').count() === 1 && await G.p.locator('#google-slot-create[hidden]').count() === 1, 'G2 after Google: passphrase instead of password');
    await G.p.fill('[aria-label="Passphrase"]', 'gail passphrase 1');
    await G.p.fill('[aria-label="Confirm passphrase"]', 'gail passphrase 1');
    await clickSheet(G.p, 'Create account');
    await waitFor(async () => (await sheetTitle(G.p)) === 'Your recovery key', 15000);
    assert((await G.p.locator('.sheet-root.open .set-desc').first().textContent()).includes('forget your passphrase'), 'G3 the recovery key is shown (and required)');
    await G.p.check('#rec-saved');
    await G.p.click('.sheet-root.open .sheet-foot .btn.primary');
    await waitFor(async () => (await sheetTitle(G.p)) === 'Sync this device’s profiles?');
    await clickSheet(G.p, 'Done');
    await dismissPasskeyOffer(G.p);
    await waitFor(async () => (await syncSt(G.p))?.synced?.includes('pg') && (await syncSt(G.p))?.lastOk, 12000);
    const g = await db.prepare("SELECT * FROM accounts WHERE username = 'gail'").first();
    assert(g && g.auth_hash === '' && g.wrapped_pw === '' && g.google_sub && g.wrapped_gp, 'G4 server: no password, Google + passphrase wrap');
    assert((await syncSt(G.p)).via === 'google', 'G5 signed in with Google');
    await go(G.p, '#settings/all');
    await waitFor(async () => (await G.p.locator('#acct-pw-btn').textContent()) === 'Add a password', 8000);
    assert(await G.p.locator('#acct-pw-btn').textContent() === 'Add a password', 'G6 Settings offers "Add a password"');
    await G.p.click('#acct-google-remove');
    await G.p.waitForTimeout(400);
    assert(toasts(G.p).includes('Add a password first'), 'G7 Remove Google is refused while there is no password');
    await G.p.click('#acct-pw-btn');
    await G.p.waitForTimeout(500);
    assert(await sheetTitle(G.p) === 'Add a password', 'G8 Add a password sheet');
    await G.p.fill('[aria-label="New password"]', 'gail password 123');
    await G.p.fill('[aria-label="Confirm new password"]', 'gail password 123');
    await waitFor(() => visibleStub(G.p, '#google-slot-password'));
    await G.p.click('#google-slot-password .gsi-stub');
    await waitFor(async () => toasts(G.p).includes('Password added'), 15000);
    assert(toasts(G.p).includes('Password added'), 'G9 password added (confirmed with Google)');
    assert((await db.prepare("SELECT auth_hash FROM accounts WHERE username = 'gail'").first()).auth_hash.length === 64, 'G10 server has a password verifier now');
    // The new password unlocks on a new device.
    const H = await openApp(browser, {});
    await H.p.click('.ob-first button:has-text("Sign in")');
    await H.p.waitForTimeout(400);
    await H.p.fill('.sheet-root.open [aria-label="Username"]', 'gail');
    await H.p.fill('.sheet-root.open [aria-label="Password"]', 'gail password 123');
    await clickSheet(H.p, 'Sign in');
    await waitFor(async () => (await profiles(H.p)).some((x) => x.id === 'pg'), 20000);
    assert((await profiles(H.p)).some((x) => x.id === 'pg'), 'G11 the added password signs in and unlocks on a new device');
    await H.ctx.close();
    // Remove Google sign-in now works.
    await go(G.p, '#settings/all');
    await waitFor(() => G.p.locator('#acct-google-remove').count(), 8000);
    await G.p.click('#acct-google-remove');
    await G.p.waitForTimeout(400);
    await G.p.click('.sheet-root.open button.btn.danger:has-text("Remove")');
    await waitFor(async () => toasts(G.p).includes('Google sign-in removed'), 10000);
    assert(!(await db.prepare("SELECT google_sub FROM accounts WHERE username = 'gail'").first()).google_sub, 'G12 Remove Google sign-in unlinks it on the server');
    await G.ctx.close();
  }

  // ===== O: offline and a script that fails to load: no button, no Google request, sign-in still works =====
  {
    const O = await openApp(browser, { offline: true });
    await O.p.waitForTimeout(800);
    assert(await O.p.locator('#google-slot-first[hidden]').count() === 1, 'O1 offline: the first screen’s Google button stays hidden');
    await O.p.click('.ob-first button:has-text("Sign in")');
    await O.p.waitForTimeout(800);
    assert(await O.p.locator('#google-slot-signin[hidden]').count() === 1 && await O.p.locator('.sheet-root.open [aria-label="Password"]').count() === 1, 'O2 offline: the sign-in sheet has no Google button, password sign-in is there');
    assert(O.googleReqs.length === 0, 'O3 offline: no request to Google or the Google endpoints (' + O.googleReqs.join(', ') + ')');
    await O.ctx.close();
    const X = await openApp(browser, { gsi: 'fail' });
    await X.p.waitForTimeout(1500);
    assert(await X.p.locator('#google-slot-first[hidden]').count() === 1, 'X1 the script fails to load: the button stays hidden');
    assert(!X.googleReqs.some((u) => /\/api\/google\//.test(u)), 'X2 …and no challenge was asked for');
    await X.p.click('.ob-first button:has-text("Sign in")');
    await X.p.waitForTimeout(400);
    await X.p.fill('.sheet-root.open [aria-label="Username"]', 'family');
    await X.p.fill('.sheet-root.open [aria-label="Password"]', PW);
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
