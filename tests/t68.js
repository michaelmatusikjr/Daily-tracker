const __ROOT = require('path').resolve(__dirname, '..');
// Passkeys after the sign-in rework (1.34.0, #138–#141). The real Worker in Miniflare (Google ID tokens verified
// against a local JWKS, as in t64), Google Identity Services stubbed, passkeys through a CDP virtual authenticator with
// and without PRF. Covers: "Sign in with passkey" + the per-device hint on the first screen and in the sign-in sheet
// (#139), one "Sign in" when signed out (#141), sign-up with Google + password: passkey offer → optional recovery key
// (Skip without a warning when the passkey unlocks; with the verbatim warning, Back / Continue anyway, when it doesn't),
// a new device signing in with the passkey or unlocking with it after Google, Sign-in methods (Unlocks your data /
// Sign-in only, Add a recovery key, remove a passkey), and the passkey offer after a password sign-in only where this
// device has none of the account's passkeys (#140).
const { chromium } = require('playwright');
const fs = require('fs');
const crypto = require('crypto');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8800';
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
const task = (id, title) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1 });
const data = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: false, timeFormat: '24' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });

const google = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'kid-t68';
const b64u = (b) => Buffer.from(b).toString('base64url');
function mint(nonce, sub) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: 'RS256', kid: KID, typ: 'JWT' }));
  const body = b64u(JSON.stringify({ iss: 'https://accounts.google.com', aud: CLIENT_ID, azp: CLIENT_ID, sub, nonce, iat: now, exp: now + 3600 }));
  return `${head}.${body}.${b64u(crypto.sign('RSA-SHA256', Buffer.from(head + '.' + body), google.privateKey))}`;
}
const GSI_STUB = `window.google = { accounts: { id: {
  initialize(cfg) { window.__gsiCfg = cfg; },
  renderButton(el, o) { const b = document.createElement('button'); b.type = 'button'; b.className = 'gsi-stub'; b.textContent = 'Continue with Google';
    b.onclick = async () => { const cfg = window.__gsiCfg; const t = await window.__gsiMint(cfg.nonce, window.__gsiSub || 'sub-x'); cfg.callback({ credential: t, select_by: 'btn' }); };
    el.replaceChildren(b); },
  prompt() {}, cancel() {}, disableAutoSelect() {},
} } };`;

async function openApp(browser, { profiles = null, prf = null, os = null, sub = 'sub-x' } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: 'light', deviceScaleFactor: 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.route(GSI, (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: GSI_STUB }));
  await ctx.route('https://accounts.google.com/**', (r) => (r.request().url() === GSI ? r.fallback() : r.abort()));
  await ctx.addInitScript(([profs, api, rkey, os, sub]) => {
    if (os) window.__platformOverride = { os };
    window.__gsiSub = sessionStorage.getItem('gsiSub') || sub;
    localStorage.setItem('dailyTracker:googleTest', '1');
    if (localStorage.getItem('dailyTracker:pushConfig')) return;
    if (profs && !sessionStorage.getItem('newDevice')) {
      localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: profs[0][0], profiles: profs.map(([id, name]) => ({ id, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } })) }));
      for (const [id, , d] of profs) localStorage.setItem('dailyTracker:data:' + id, JSON.stringify(d));
    }
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ serverUrl: api, registerKey: rkey }));
  }, [profiles, API, RKEY, os, sub]);
  const p = await ctx.newPage();
  await p.exposeFunction('__gsiMint', (nonce, s) => mint(nonce, s));
  await p.exposeFunction('__toastLog', (m) => { p.__toasts = [...(p.__toasts || []), m]; });
  await p.addInitScript(() => { new MutationObserver(() => { document.querySelectorAll('.toast-msg:not([data-l])').forEach((t) => { t.dataset.l = 1; window.__toastLog(t.textContent); }); }).observe(document, { childList: true, subtree: true }); });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  if (prf !== null) {
    const cdp = await ctx.newCDPSession(p);
    await cdp.send('WebAuthn.enable', { enableUI: false });
    await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: prf } });
  }
  await p.goto(APP); await p.waitForTimeout(700);
  return { ctx, p };
}
/** The same phone after a reset (the passkey stays in the authenticator, like iCloud Keychain on a new iPhone). */
async function asNewDevice(p) {
  await p.evaluate(async () => {
    sessionStorage.setItem('newDevice', '1');
    localStorage.clear();
    await Promise.all(['dailyTracker-sync', 'dailyTracker-files'].map((n) => new Promise((r) => { const q = indexedDB.deleteDatabase(n); q.onsuccess = q.onerror = q.onblocked = () => r(); })));
  });
  p.__toasts = [];
  await p.reload(); await p.waitForTimeout(900);
}
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(300));
const lsJSON = (p, k) => p.evaluate((x) => JSON.parse(localStorage.getItem(x) || 'null'), k);
const syncSt = (p) => lsJSON(p, 'dailyTracker:sync');
const profiles = (p) => lsJSON(p, 'dailyTracker:profiles').then((x) => x?.profiles || []);
// Read at once (no auto-wait): a locator's textContent() waits 30 s when no sheet is open.
const sheetTitle = (p) => p.evaluate(() => { const t = [...document.querySelectorAll('.sheet-root.open .sheet-title')].pop(); return t ? t.textContent : null; }).catch(() => null);
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(150); } return v; };
const clickSheet = (p, text) => p.click(`.sheet-root.open .sheet-foot button:has-text("${text}")`);
const toasts = (p) => (p.__toasts || []).join(' | ');
const stub = (p, slot) => p.locator(`${slot}:not([hidden]) .gsi-stub`);

/** Settings › Create account (optionally Google first) › username + password › Create. Leaves the next sheet open. */
async function createAccount(p, username, { google = false } = {}) {
  await go(p, '#settings/all');
  await p.click('.acct-panel button:has-text("Create account")');
  await p.waitForTimeout(400);
  if (google) {
    await waitFor(() => stub(p, '#google-slot-create').count());
    await p.click('#google-slot-create .gsi-stub');
    await waitFor(() => p.locator('.acct-google-done:not([hidden])').count());
  }
  await p.fill('.sheet-root.open [aria-label="Username"]', username);
  await p.fill('.sheet-root.open [aria-label="Password"]', PW);
  await p.fill('.sheet-root.open [aria-label="Confirm password"]', PW);
  await clickSheet(p, 'Create account');
  await waitFor(async () => ['Add a passkey?', 'Recovery key'].includes(await sheetTitle(p)), 15000);
}
async function finishPicker(p) {
  await waitFor(async () => (await sheetTitle(p)) === 'Sync this device’s data?', 8000);
  if ((await sheetTitle(p)) === 'Sync this device’s data?') await clickSheet(p, 'Done');
  await p.waitForTimeout(500);
}
const dialogBtn = (p, text) => p.click(`.sheet-root.open .dialog-actions button:has-text("${text}")`);

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8800, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20', GOOGLE_CLIENT_ID: CLIENT_ID },
    outboundService: (req) => (req.url === 'https://www.googleapis.com/oauth2/v3/certs'
      ? new Response(JSON.stringify({ keys: [{ ...google.publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' }] }), { headers: { 'Content-Type': 'application/json' } })
      : new Response('blocked', { status: 599 })),
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const acct = (u) => db.prepare('SELECT * FROM accounts WHERE username = ?1').bind(u).first();
  const passkeysOf = async (u) => (await db.prepare('SELECT p.* FROM passkeys p JOIN accounts a ON a.id = p.account_id WHERE a.username = ?1').bind(u).all()).results;
  const browser = await chromium.launch();

  // ===== O: first screen and sign-in sheet order; "Sign in with passkey" + the per-device hint (#139) =====
  {
    const O = await openApp(browser, {});
    await waitFor(() => stub(O.p, '#google-slot-first').count());
    const order = await O.p.$$eval('.ob-first-actions > *', (els) => els.filter((e) => !e.hidden).map((e) => e.id || e.className));
    assert(order[0] === 'ob-faceid' && order[1] === 'ob-faceid-hint' && /google-slot/.test(order[2]) && order[3] === 'ob-signin' && order[4] === 'ob-invite', 'O1 first screen: passkey + hint, then Google, then password, then invite: ' + order.join(', '));
    assert((await O.p.textContent('#ob-faceid')).trim() === 'Sign in with passkey' && await O.p.locator('#ob-faceid.btn.primary').count() === 1, 'O2 "Sign in with passkey", the primary button');
    assert(await O.p.textContent('#ob-faceid-hint') === 'Uses your device’s screen lock', 'O3 elsewhere the hint says "Uses your device’s screen lock"');
    await O.p.click('#ob-signin'); await O.p.waitForTimeout(600);
    const sheetOrder = await O.p.$$eval('.sheet-root.open form > *', (els) => els.filter((e) => !e.hidden && e.offsetParent !== null).map((e) => e.id || e.className));
    const iFace = sheetOrder.findIndex((x) => /acct-passkey-signin/.test(x)), iG = sheetOrder.findIndex((x) => /google-slot/.test(x)), iUser = sheetOrder.findIndex((x) => /field/.test(x));
    assert(iFace === 0 && iG > iFace && iUser > iG && sheetOrder.includes('signin-forgot') && sheetOrder.includes('signin-approve') && sheetOrder.includes('signin-invite'), 'O4 sign-in sheet: passkey, Google, username and password, then Forgot password / another device / invite: ' + sheetOrder.join(', '));
    assert((await O.p.textContent('#signin-faceid')).trim() === 'Sign in with passkey' && await O.p.locator('.sheet-root.open .acct-passkey-hint').count() === 1, 'O5 the sheet’s passkey button has the hint too');
    await O.ctx.close();
    const I = await openApp(browser, { os: 'ios' });
    assert((await I.p.textContent('#ob-faceid')).trim() === 'Sign in with passkey' && await I.p.textContent('#ob-faceid-hint') === 'Uses Face ID or Touch ID', 'O6 iPhone: "Sign in with passkey" · "Uses Face ID or Touch ID"');
    await I.ctx.close();
    const N = await openApp(browser, { os: 'android' });
    assert(await N.p.textContent('#ob-faceid-hint') === 'Uses your fingerprint or face', 'O7 Android: "Uses your fingerprint or face"');
    await N.ctx.close();
  }

  // ===== B: sign-up with Google + password on a device with a PRF passkey: passkey offer → recovery key (Skip, no warning) =====
  const B = await openApp(browser, { profiles: [['pb', 'Bea', data({ tasks: [task('b1', 'Feed the cat')] })]], prf: true, sub: 'sub-bea', os: 'ios' });
  {
    await go(B.p, '#settings/all');
    assert(await B.p.locator('#acct-signin-faceid').count() === 0 && await B.p.locator('.acct-panel button:text-is("Sign in")').count() === 1, 'B0 signed out: one "Sign in" (no extra Face ID button, #141)');
    await createAccount(B.p, 'bea', { google: true });
    assert(await sheetTitle(B.p) === 'Add a passkey?' && /Uses Face ID or Touch ID/.test(await B.p.locator('.sheet-root.open .dialog-msg').last().textContent()), 'B1 right after creating: "Add a passkey?" with the hint');
    await dialogBtn(B.p, 'Add a passkey');
    await waitFor(async () => (await sheetTitle(B.p)) === 'Recovery key', 10000);
    assert(toasts(B.p).includes('Passkey added') && await sheetTitle(B.p) === 'Recovery key', 'B2 passkey added, then the recovery key step');
    await dialogBtn(B.p, 'Skip');
    await finishPicker(B.p);
    assert(!toasts(B.p).includes('Continue without'), 'B3 Skip with a passkey that unlocks: no warning');
    const a = await acct('bea'), pks = await passkeysOf('bea');
    assert(a.google_sub && a.auth_hash.length === 64 && !a.wrapped_rec && a.kdf === 2 && a.key_hash, 'B4 server: Google + password, no recovery key, kdf 2, a keyAuth verifier');
    assert(pks.length === 1 && pks[0].wrapped_prf && /^[A-Za-z0-9_-]{43}$/.test(pks[0].prf_kdf_salt || ''), 'B5 one passkey with a PRF wrap and its own random salt');
    await waitFor(async () => (await syncSt(B.p))?.synced?.includes('pb') && (await syncSt(B.p))?.lastOk, 12000);
    // Settings › Sign-in methods: the passkey "Unlocks your data"; Add a passkey with the hint.
    await go(B.p, '#settings/account/signin');
    await waitFor(() => B.p.locator('.acct-methods [data-method="passkeys"]').count(), 8000);
    assert(/Unlocks your data/.test(await B.p.textContent('.acct-passkey-list li')) && await B.p.locator('#acct-faceid-add').textContent() === 'Add a passkey', 'B6 Sign-in methods: the passkey unlocks the data; "Add a passkey" (#139)');
  }
  // New device (same phone, data and keys wiped; the passkey stays, like iCloud Keychain): passkey sign-in, no password.
  {
    await asNewDevice(B.p);
    assert(await B.p.locator('.ob-first').count() === 1, 'N1 a fresh install shows the first screen');
    await B.p.click('#ob-faceid');
    await waitFor(async () => (await profiles(B.p)).some((x) => x.id === 'pb'), 20000);
    const st = await syncSt(B.p);
    assert(st.via === 'passkey' && !st.locked && JSON.stringify(await lsJSON(B.p, 'dailyTracker:data:pb')).includes('Feed the cat'), 'N2 "Sign in with passkey": signed in and unlocked, Bea’s data is here');
    await B.p.waitForTimeout(1200);
    assert(await sheetTitle(B.p) !== 'Add a passkey?', 'N3 signed in with a passkey: no "Add a passkey?" offer (#140)');
  }
  // Another new device with Google: "Unlock with passkey" first.
  {
    await asNewDevice(B.p);
    await waitFor(() => stub(B.p, '#google-slot-first').count());
    await B.p.click('#google-slot-first .gsi-stub');
    await waitFor(async () => (await sheetTitle(B.p)) === 'Unlock your data', 10000);
    assert((await B.p.textContent('#acct-unlock-faceid')).trim() === 'Unlock with passkey' && (await B.p.locator('.sheet-root.open .field-label').first().textContent()) === 'Password', 'G1 Google on a new device: "Unlock with passkey", or the password');
    await B.p.click('#acct-unlock-faceid');
    await waitFor(async () => (await profiles(B.p)).some((x) => x.id === 'pb'), 20000);
    assert(!(await syncSt(B.p)).locked && (await syncSt(B.p)).via === 'google', 'G2 unlocked with the passkey');
    await B.p.waitForTimeout(1200);
    assert(await sheetTitle(B.p) !== 'Add a passkey?', 'G3 unlocked with a passkey: no offer');
  }

  // ===== P: no PRF output: the passkey signs in only; Skip the recovery key → the warning (Back / Continue anyway) =====
  {
    const P = await openApp(browser, { profiles: [['pp', 'Pat', data()]], prf: false, sub: 'sub-pat' });
    await createAccount(P.p, 'pat');
    await dialogBtn(P.p, 'Add a passkey');
    await waitFor(async () => (await sheetTitle(P.p)) === 'Recovery key', 10000);
    assert(toasts(P.p).includes('New devices will ask for your password once'), 'P1 no PRF: the passkey is added for sign-in only');
    await dialogBtn(P.p, 'Skip');
    await waitFor(async () => (await sheetTitle(P.p)) === 'Continue without a recovery key?', 8000);
    assert(await P.p.locator('.sheet-root.open .dialog-msg').last().textContent() === 'If you forget your password and lose your recovery key, your data is permanently lost.', 'P2 the warning, verbatim');
    await dialogBtn(P.p, 'Back');
    await waitFor(async () => (await sheetTitle(P.p)) === 'Recovery key', 8000);
    assert(await sheetTitle(P.p) === 'Recovery key', 'P3 Back returns to the recovery key step');
    await dialogBtn(P.p, 'Skip');
    await waitFor(async () => (await sheetTitle(P.p)) === 'Continue without a recovery key?', 8000);
    await dialogBtn(P.p, 'Continue anyway');
    await finishPicker(P.p);
    const a = await acct('pat'), pk = await passkeysOf('pat');
    assert(!a.wrapped_rec && pk.length === 1 && !pk[0].wrapped_prf, 'P4 server: no recovery key, a passkey without a wrap');
    // Settings: Add a recovery key later.
    await go(P.p, '#settings/account/signin');
    await waitFor(() => P.p.locator('#acct-rec-add').count(), 8000);
    assert(/Sign-in only/.test(await P.p.textContent('.acct-passkey-list li')), 'P5 Sign-in methods: the passkey is "Sign-in only"');
    await P.p.click('#acct-rec-add');
    await waitFor(async () => (await sheetTitle(P.p)) === 'Your recovery key', 8000);
    await P.p.check('#rec-saved');
    await P.p.click('.sheet-root.open .sheet-foot .btn.primary');
    await waitFor(async () => !!(await acct('pat')).wrapped_rec, 10000);
    assert(!!(await acct('pat')).wrapped_rec && /^[A-Za-z0-9_-]{43}$/.test((await acct('pat')).rec_kdf_salt || ''), 'P6 Settings › Recovery key › Add: saved with its own salt');
    // Remove the passkey (a fresh session: no password needed).
    await go(P.p, '#settings/account/signin');
    await waitFor(() => P.p.locator('.acct-passkey-list button:has-text("Remove")').count(), 8000);
    await P.p.click('.acct-passkey-list button:has-text("Remove")'); await P.p.waitForTimeout(400);
    await dialogBtn(P.p, 'Remove');
    await waitFor(async () => (await passkeysOf('pat')).length === 0, 10000);
    assert((await passkeysOf('pat')).length === 0, 'P7 passkey removed');
    await P.ctx.close();
  }

  // ===== T: the passkey offer after a password sign-in (#140): only where this device has no passkey of the account =====
  {
    const T = await openApp(browser, { prf: true, os: 'ios' });
    await T.p.click('#ob-signin'); await T.p.waitForTimeout(400);
    await T.p.fill('.sheet-root.open [aria-label="Username"]', 'pat');
    await T.p.fill('.sheet-root.open [aria-label="Password"]', PW);
    await clickSheet(T.p, 'Sign in');
    await waitFor(async () => (await sheetTitle(T.p)) === 'Add a passkey?', 20000);
    assert(await sheetTitle(T.p) === 'Add a passkey?', 'T1 after a password sign-in on a device with a platform authenticator: "Add a passkey?"');
    await dialogBtn(T.p, 'Add a passkey');
    await waitFor(async () => (await passkeysOf('pat')).length === 1, 10000);
    assert((await passkeysOf('pat'))[0]?.wrapped_prf, 'T2 one tap: a passkey with a PRF wrap');
    // Signed out and in again with the password on the same device: its passkey is here → no second offer.
    await T.p.evaluate(async () => (await import('./js/sync.js')).signOut({ remove: false }));
    await T.p.evaluate(() => localStorage.removeItem('dailyTracker:faceIdOffer'));
    await go(T.p, '#settings/all');
    await T.p.click('.acct-panel button:text-is("Sign in")'); await T.p.waitForTimeout(400);
    await T.p.fill('.sheet-root.open [aria-label="Username"]', 'pat');
    await T.p.fill('.sheet-root.open [aria-label="Password"]', PW);
    await clickSheet(T.p, 'Sign in');
    await waitFor(async () => (await syncSt(T.p))?.token && (await syncSt(T.p)).lastOk, 15000);
    await T.p.waitForTimeout(400);
    if ((await sheetTitle(T.p)) === 'Sync this device’s data?') await clickSheet(T.p, 'Not now');
    await T.p.waitForTimeout(1500);
    assert(await sheetTitle(T.p) !== 'Add a passkey?', 'T3 a passkey of this account was made on this device: no offer (the wrong "Turn on Face ID" offer is fixed)');
    await T.ctx.close();
  }

  await B.ctx.close();
  await browser.close();
  await mf.dispose();
  assert(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
  process.exit(process.exitCode || 0);
})().catch((e) => { console.log('FAIL: crash ' + (e.stack || e)); process.exit(1); });
