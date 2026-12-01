const __ROOT = require('path').resolve(__dirname, '..');
// 1.25.0 (#88): Face ID first. The real Worker in Miniflare (Google ID tokens verified against a local JWKS, as in t64),
// Google Identity Services stubbed, passkeys through a CDP virtual authenticator with and without PRF.
// Covers: the first screen and sign-in sheet order (Face ID first, platform wording), Google create with a PRF passkey
// and no passphrase, Google sign-in on a new device unlocking with the passkey, the fallback to a passphrase when the
// authenticator gives no PRF output, "use only the recovery key" only after a warning, an unfinished setup resumed
// after the app was closed, "Turn on Face ID sign-in" after a password sign-in, removing the passphrase only while a
// PRF passkey exists, and the warning before removing the last passkey.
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
const sheetTitle = (p) => p.locator('.sheet-root.open .sheet-title').last().textContent().catch(() => null);
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(150); } return v; };
const clickSheet = (p, text) => p.click(`.sheet-root.open .sheet-foot button:has-text("${text}")`);
const toasts = (p) => (p.__toasts || []).join(' | ');
const stub = (p, slot) => p.locator(`${slot}:not([hidden]) .gsi-stub`);

/** Settings › Create account › Continue with Google (Face ID first) › Create › recovery key. Leaves the next sheet open. */
async function googleCreate(p, username) {
  await go(p, '#settings/all');
  await p.click('.acct-panel button:has-text("Create account")');
  await waitFor(() => stub(p, '#google-slot-create').count());
  await p.fill('[aria-label="Username"]', username);
  await p.click('#google-slot-create .gsi-stub');
  await waitFor(() => p.locator('.acct-face-fields:not([hidden])').count());
  const face = await p.locator('.acct-face-fields:not([hidden])').count() === 1 && await p.locator('.acct-pp-fields[hidden]').count() === 1;
  if (!face) console.log('no face fields:', await p.locator('#google-slot-create').innerHTML(), await p.evaluate(() => [document.querySelector('.acct-face-fields')?.hidden, document.querySelector('.acct-pp-fields')?.hidden, document.querySelector('.acct-pw-fields')?.hidden]));
  await clickSheet(p, 'Create account');
  await waitFor(async () => (await sheetTitle(p)) === 'Your recovery key', 15000);
  if ((await sheetTitle(p)) !== 'Your recovery key') console.log('create failed:', await sheetTitle(p), await p.locator('.sheet-root.open .form-error').allTextContents(), errs);
  const recovery = (await p.locator('.recovery-key').textContent()).trim();
  await p.check('#rec-saved');
  await p.click('.sheet-root.open .sheet-foot .btn.primary');
  await p.waitForTimeout(500);
  return { face, recovery };
}
async function finishPicker(p) {
  await waitFor(async () => (await sheetTitle(p)) === 'Sync this device’s profiles?', 8000);
  if ((await sheetTitle(p)) === 'Sync this device’s profiles?') await clickSheet(p, 'Done');
  await p.waitForTimeout(500);
}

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

  // ===== O: first screen and sign-in sheet order; platform wording =====
  {
    const O = await openApp(browser, {});
    await waitFor(() => stub(O.p, '#google-slot-first').count());
    const order = await O.p.$$eval('.ob-first-actions > *', (els) => els.filter((e) => !e.hidden).map((e) => e.id || e.className));
    assert(order[0] === 'ob-faceid' && /google-slot/.test(order[1]) && order[2] === 'ob-signin' && order[3] === 'ob-invite', 'O1 first screen: Face ID, then Google, then password, then invite: ' + order.join(', '));
    assert((await O.p.textContent('#ob-faceid')).trim() === 'Sign in with a passkey' && await O.p.locator('#ob-faceid.btn.primary').count() === 1, 'O2 no Apple device here: "Sign in with a passkey", the primary button');
    const box = await O.p.locator('#ob-faceid').boundingBox(), box2 = await O.p.locator('#ob-signin').boundingBox();
    assert(box.height >= box2.height && box.y < box2.y, 'O3 the Face ID button is the biggest and comes first');
    await O.p.click('#ob-signin'); await O.p.waitForTimeout(600);
    const sheetOrder = await O.p.$$eval('.sheet-root.open form > *', (els) => els.filter((e) => !e.hidden && e.offsetParent !== null).map((e) => e.id || e.className));
    const iFace = sheetOrder.indexOf('signin-faceid'), iG = sheetOrder.findIndex((x) => /google-slot/.test(x)), iUser = sheetOrder.findIndex((x) => /field/.test(x));
    assert(iFace === 0 && iG > iFace && iUser > iG && sheetOrder.includes('signin-invite'), 'O4 sign-in sheet: Face ID, Google, username and password, then "I have an invite": ' + sheetOrder.join(', '));
    await O.ctx.close();
    const I = await openApp(browser, { os: 'ios' });
    assert((await I.p.textContent('#ob-faceid')).trim() === 'Sign in with Face ID', 'O5 iPhone: "Sign in with Face ID"');
    await I.ctx.close();
    const N = await openApp(browser, { os: 'android' });
    assert((await N.p.textContent('#ob-faceid')).trim() === 'Sign in with fingerprint or face', 'O6 Android: "Sign in with fingerprint or face"');
    await N.ctx.close();
  }

  // ===== B: Google create with a PRF passkey and no passphrase; then a new device unlocks with the passkey =====
  const B = await openApp(browser, { profiles: [['pb', 'Bea', data({ tasks: [task('b1', 'Feed the cat')] })]], prf: true, sub: 'sub-bea', os: 'ios' });
  {
    const r = await googleCreate(B.p, 'bea');
    assert(r.face, 'B1 a device with Face ID: after Google, no passphrase fields (Face ID next)');
    assert(await sheetTitle(B.p) === 'Turn on Face ID sign-in', 'B2 right after the recovery key: "Turn on Face ID sign-in"');
    assert(await B.p.locator('.sheet-root.open .info-btn').count() === 1, 'B3 with one ⓘ');
    const mid = await acct('bea');
    assert(mid && mid.wrapped_gp === null && mid.google_sub, 'B4 the server account has no passphrase wrap');
    assert((await syncSt(B.p)).setupPending === true, 'B5 until Face ID is on, the setup is pending on this device');
    await B.p.click('#acct-faceid-on');
    await waitFor(async () => toasts(B.p).includes('Face ID sign-in is on'), 10000);
    assert(toasts(B.p).includes('Face ID sign-in is on'), 'B6 Face ID sign-in is on');
    await finishPicker(B.p);
    assert(await sheetTitle(B.p) === null || (await B.p.locator('.sheet-root.open').count()) === 0, 'B7 no second Face ID offer after the picker');
    const pks = await passkeysOf('bea');
    assert(pks.length === 1 && pks[0].wrapped_prf && pks[0].wrapped_prf.length === 80, 'B8 one passkey with a PRF wrap on the server');
    assert((await acct('bea')).wrapped_gp === null && !(await syncSt(B.p)).setupPending, 'B9 still no passphrase; the setup is done');
    const keys = await B.p.evaluate(async () => !!(await (await import('./js/syncCrypto.js')).loadKeys())?.setup);
    assert(!keys, 'B10 the local setup wrap is gone');
    await waitFor(async () => (await syncSt(B.p))?.synced?.includes('pb') && (await syncSt(B.p))?.lastOk, 12000);
    // Settings: Face ID & passkeys first, passphrase off with "Add a passphrase".
    await go(B.p, '#settings/all');
    await waitFor(() => B.p.locator('#acct-pass-add').count(), 8000);
    const blocks = await B.p.$$eval('.acct-details > .acct-block', (els) => els.map((e) => e.className));
    assert(/acct-passkeys/.test(blocks[0]) && /acct-google/.test(blocks[1]), 'B11 Settings: passkeys first, then Google sign-in');
    assert((await B.p.textContent('.acct-passkeys .set-label')).startsWith('Face ID & passkeys'), 'B12 labelled "Face ID & passkeys"');
    assert(await B.p.locator('#acct-pass-add').count() === 1 && await B.p.locator('#acct-pass-remove').count() === 0, 'B13 passphrase off: "Add a passphrase" offered');
  }
  // New device (same phone, data and keys wiped; the passkey stays, like iCloud Keychain): Google, then Face ID.
  {
    await asNewDevice(B.p);
    assert(await B.p.locator('.ob-first').count() === 1, 'N1 a fresh install shows the first screen');
    await waitFor(() => stub(B.p, '#google-slot-first').count());
    await B.p.click('#google-slot-first .gsi-stub');
    await waitFor(async () => (await sheetTitle(B.p)) === 'Unlock your data', 10000);
    assert(await B.p.locator('#acct-unlock-faceid').count() === 1 && (await B.p.textContent('#acct-unlock-faceid')).trim() === 'Unlock with Face ID', 'N2 "Unlock with Face ID" is offered first');
    assert((await B.p.locator('.sheet-root.open .field-label').first().textContent()) === 'Recovery key', 'N3 no passphrase on this account: the fallback is the recovery key');
    await B.p.click('#acct-unlock-faceid');
    await waitFor(async () => (await profiles(B.p)).some((x) => x.id === 'pb'), 20000);
    const st = await syncSt(B.p);
    assert(st.via === 'google' && !st.locked && (await profiles(B.p)).some((x) => x.id === 'pb'), 'N4 unlocked with Face ID: the account downloads');
    assert(JSON.stringify(await lsJSON(B.p, 'dailyTracker:data:pb')).includes('Feed the cat'), 'N5 Bea’s data is here');
    await B.p.waitForTimeout(800);
    assert(!/Turn on/.test((await sheetTitle(B.p)) || ''), 'N6 unlocked with Face ID: no "Turn on Face ID" offer');
  }

  // ===== P: no PRF output: Face ID declined by the device → a passphrase =====
  const P = await openApp(browser, { profiles: [['pp', 'Pat', data()]], prf: false, sub: 'sub-pat' });
  {
    const r = await googleCreate(P.p, 'pat');
    assert(r.face && await sheetTitle(P.p) === 'Turn on passkey sign-in', 'P1 elsewhere: "Turn on passkey sign-in"');
    await P.p.click('#acct-faceid-on');
    await waitFor(async () => (await sheetTitle(P.p)) === 'Choose a passphrase', 10000);
    assert(await sheetTitle(P.p) === 'Choose a passphrase' && /can’t unlock your data with it/.test(await P.p.textContent('.sheet-root.open .set-desc')), 'P2 no PRF: a passphrase is asked instead, saying why');
    assert(await P.p.locator('.sheet-root.open [aria-label="Password"]').count() === 0, 'P3 nothing to unlock first (the key is on this device)');
    await P.p.fill('[aria-label="New passphrase"]', 'pat passphrase 1');
    await P.p.fill('[aria-label="Confirm passphrase"]', 'pat passphrase 1');
    await clickSheet(P.p, 'Save passphrase');
    await waitFor(async () => toasts(P.p).includes('Passphrase saved'), 15000);
    const a = await acct('pat'), pk = await passkeysOf('pat');
    assert(a.wrapped_gp && pk.length === 1 && !pk[0].wrapped_prf, 'P4 server: the passphrase wrap, and a passkey without PRF');
    assert(!(await syncSt(P.p)).setupPending, 'P5 the setup is done');
    await finishPicker(P.p);
    // Removing the passphrase is refused here: no passkey can unlock.
    await go(P.p, '#settings/all');
    await waitFor(() => P.p.locator('#acct-pass-remove').count(), 8000);
    await P.p.click('#acct-pass-remove'); await P.p.waitForTimeout(400);
    assert(toasts(P.p).includes('Turn on passkey sign-in first') && (await acct('pat')).wrapped_gp, 'P6 Remove passphrase refused without a PRF passkey');
    // On a new device the passphrase is the way in (no Face ID button).
    await asNewDevice(P.p);
    await waitFor(() => stub(P.p, '#google-slot-first').count());
    await P.p.click('#google-slot-first .gsi-stub');
    await waitFor(async () => (await sheetTitle(P.p)) === 'Unlock your data', 10000);
    assert(await P.p.locator('#acct-unlock-faceid').count() === 0 && (await P.p.locator('.sheet-root.open .field-label').first().textContent()) === 'Passphrase', 'P7 no PRF passkey: the passphrase unlocks');
    await P.p.fill('.sheet-root.open [aria-label="Passphrase"]', 'pat passphrase 1');
    await clickSheet(P.p, 'Unlock');
    await waitFor(async () => (await profiles(P.p)).some((x) => x.id === 'pp'), 20000);
    assert((await profiles(P.p)).some((x) => x.id === 'pp'), 'P8 unlocked with the passphrase');
    await P.ctx.close();
  }

  // ===== Q: decline Face ID, then skip the passphrase: only after a clear warning =====
  {
    const Q = await openApp(browser, { profiles: [['pq', 'Quinn', data()]], prf: true, sub: 'sub-quinn' });
    await googleCreate(Q.p, 'quinn');
    await Q.p.click('#acct-faceid-passphrase');
    await waitFor(async () => (await sheetTitle(Q.p)) === 'Choose a passphrase');
    await Q.p.click('#acct-pass-skip'); await Q.p.waitForTimeout(400);
    const warn = await Q.p.textContent('.sheet-root.open .sheet, .dialog').catch(() => '');
    assert(/only with your recovery key/.test(await Q.p.textContent('body')), 'Q1 skipping warns that only the recovery key will unlock: ' + warn.slice(0, 60));
    await Q.p.click('button:has-text("Cancel")'); await Q.p.waitForTimeout(300);
    assert((await syncSt(Q.p)).setupPending === true && await sheetTitle(Q.p) === 'Choose a passphrase', 'Q2 cancelling the warning keeps the setup pending');
    await Q.p.click('#acct-pass-skip'); await Q.p.waitForTimeout(400);
    await Q.p.click('button:has-text("Use only the recovery key")'); await Q.p.waitForTimeout(600);
    assert(!(await syncSt(Q.p)).setupPending && (await acct('quinn')).wrapped_gp === null, 'Q3 accepted: only the recovery key, as the person chose');
    await Q.ctx.close();
  }

  // ===== K: the app is closed between creating the account and turning on Face ID: resumed at the next start =====
  {
    const K = await openApp(browser, { profiles: [['pk', 'Kai', data()]], prf: true, sub: 'sub-kai' });
    await googleCreate(K.p, 'kai');
    assert(await sheetTitle(K.p) === 'Turn on passkey sign-in', 'K1 the Face ID step is showing');
    const hasSetup = await K.p.evaluate(async () => !!(await (await import('./js/syncCrypto.js')).loadKeys())?.setup);
    assert(hasSetup, 'K2 the device holds the setup wrap meanwhile');
    await K.p.reload(); await K.p.waitForTimeout(500);
    await waitFor(async () => (await sheetTitle(K.p)) === 'Turn on passkey sign-in', 8000);
    assert(await sheetTitle(K.p) === 'Turn on passkey sign-in', 'K3 after a restart, the unfinished setup is offered again');
    await K.p.click('#acct-faceid-on');
    await waitFor(async () => !(await syncSt(K.p)).setupPending, 10000);
    const pk = await passkeysOf('kai');
    assert(pk.length === 1 && pk[0].wrapped_prf && !(await syncSt(K.p)).setupPending, 'K4 finished without the recovery key: a PRF passkey attached');
    await K.ctx.close();
  }

  // ===== T: "Turn on Face ID sign-in" after a password sign-in =====
  {
    const C = await openApp(browser, { profiles: [['pc', 'Cal', data()]] });
    await go(C.p, '#settings/all');
    await C.p.click('.acct-panel button:has-text("Create account")'); await C.p.waitForTimeout(400);
    await C.p.fill('[aria-label="Username"]', 'cal');
    await C.p.fill('.sheet-root.open [aria-label="Password"]', PW);
    await C.p.fill('[aria-label="Confirm password"]', PW);
    await clickSheet(C.p, 'Create account');
    await waitFor(async () => (await sheetTitle(C.p)) === 'Your recovery key', 15000);
    await C.p.check('#rec-saved');
    await C.p.click('.sheet-root.open .sheet-foot .btn.primary');
    await finishPicker(C.p);
    assert(await sheetTitle(C.p) === 'Add a passkey?', 'T0 no platform authenticator: the plain passkey offer, as before');
    await C.ctx.close();
    const T = await openApp(browser, { prf: true, os: 'ios' });
    await T.p.click('#ob-signin'); await T.p.waitForTimeout(400);
    await T.p.fill('.sheet-root.open [aria-label="Username"]', 'cal');
    await T.p.fill('.sheet-root.open [aria-label="Password"]', PW);
    await clickSheet(T.p, 'Sign in');
    await waitFor(async () => (await sheetTitle(T.p)) === 'Turn on Face ID sign-in', 20000);
    assert(await sheetTitle(T.p) === 'Turn on Face ID sign-in', 'T1 after a password sign-in on a device with Face ID: the offer');
    assert(await T.p.locator('#acct-faceid-later').count() === 1, 'T2 …skippable ("Not now")');
    await T.p.click('#acct-faceid-on');
    await waitFor(async () => (await passkeysOf('cal')).length === 1, 10000);
    assert((await passkeysOf('cal'))[0]?.wrapped_prf, 'T3 one tap: a passkey with a PRF wrap');
    await T.ctx.close();
  }

  // ===== R: remove the passphrase only while a PRF passkey exists; the last passkey only after a warning =====
  {
    await go(B.p, '#settings/all');
    // Bea signed in a moment ago (fresh session, key in memory): add a passphrase, then remove it.
    await waitFor(() => B.p.locator('#acct-pass-add').count(), 8000);
    await B.p.click('#acct-pass-add'); await B.p.waitForTimeout(500);
    assert(await sheetTitle(B.p) === 'Add a passphrase', 'R1 "Add a passphrase" sheet');
    await B.p.fill('[aria-label="New passphrase"]', 'bea passphrase 1');
    await B.p.fill('[aria-label="Confirm passphrase"]', 'bea passphrase 1');
    await clickSheet(B.p, 'Save passphrase');
    await waitFor(async () => !!(await acct('bea')).wrapped_gp, 10000);
    assert(!!(await acct('bea')).wrapped_gp, 'R2 passphrase added');
    await go(B.p, '#settings/all');
    await waitFor(() => B.p.locator('#acct-pass-remove').count(), 8000);
    await B.p.click('#acct-pass-remove'); await B.p.waitForTimeout(400);
    assert(/Remove the passphrase/.test(await B.p.textContent('body')), 'R3 a warning first');
    await B.p.click('.dialog-actions .btn.danger');
    await waitFor(async () => (await acct('bea')).wrapped_gp === null, 10000);
    assert((await acct('bea')).wrapped_gp === null && toasts(B.p).includes('Passphrase removed'), 'R4 passphrase removed (a PRF passkey can unlock)');
    // Now the passkey is the only unlock besides the recovery key: removing it warns, Cancel keeps it.
    await go(B.p, '#settings/all');
    await waitFor(() => B.p.locator('.acct-passkeys button:has-text("Remove")').count(), 8000);
    await B.p.click('.acct-passkeys button:has-text("Remove")'); await B.p.waitForTimeout(400);
    assert(/Remove your only passkey\?/.test(await B.p.textContent('body')) && /recovery key/.test(await B.p.textContent('.dialog, .sheet-root.open').catch(() => '')), 'R5 removing the last passkey warns about the recovery key');
    await B.p.click('.dialog-actions button:has-text("Cancel")'); await B.p.waitForTimeout(400);
    assert((await passkeysOf('bea')).length === 1, 'R6 cancelled: the passkey stays');
  }

  // ===== L: the create answer is lost (the server made the account): the next Google sign-in resumes the setup =====
  {
    const L = await openApp(browser, { profiles: [['pl', 'Lou', data({ tasks: [task('l1', 'Water plants')] })]], prf: true, sub: 'sub-lou' });
    await db.prepare('DELETE FROM rate').run(); // the per-IP create limit (5) is used up by the sections above
    let dropped = 0;
    await L.ctx.route('**/api/google/create', async (route) => { if (route.request().method() !== 'POST') return route.continue(); dropped++; await route.fetch(); await route.abort(); });
    await go(L.p, '#settings/all');
    await L.p.click('.acct-panel button:has-text("Create account")');
    await waitFor(() => stub(L.p, '#google-slot-create').count());
    await L.p.fill('[aria-label="Username"]', 'lou');
    await L.p.click('#google-slot-create .gsi-stub');
    await waitFor(() => L.p.locator('.acct-face-fields:not([hidden])').count());
    await clickSheet(L.p, 'Create account');
    await waitFor(() => acct('lou'), 10000);
    await L.p.waitForTimeout(800);
    assert(dropped === 1 && !!(await acct('lou')), 'L1 the server made the account but the answer was lost');
    assert((await acct('lou')).wrapped_gp === null && (await passkeysOf('lou')).length === 0, 'L2 nothing the person knows can unlock it yet');
    const pend = await L.p.evaluate(async () => { const m = await import('./js/syncCrypto.js'); const r = await m.idb('keys', 'readonly', (st) => st.get('pendingSetup')); return r ? { u: r.username, hasKek: !!r.kek, hasRec: !!r.wrapRec } : null; });
    assert(pend && pend.u === 'lou' && pend.hasKek && pend.hasRec, 'L3 the device saved a pending setup before the request went out');
    assert(!(await syncSt(L.p)).token, 'L4 this device is not signed in');
    // Close the create sheet, sign in with Google again.
    await L.p.keyboard.press('Escape'); await L.p.waitForTimeout(400);
    if (await L.p.locator('.sheet-root.open').count()) await L.p.click('.sheet-root.open .sheet-foot button:has-text("Cancel")').catch(() => {});
    await L.ctx.unroute('**/api/google/create');
    await go(L.p, '#settings/all');
    await L.p.click('.acct-panel button:text-is("Sign in")'); await L.p.waitForTimeout(400);
    await waitFor(() => stub(L.p, '#google-slot-signin').count());
    await L.p.click('#google-slot-signin .gsi-stub');
    await waitFor(async () => (await sheetTitle(L.p)) === 'Your recovery key', 15000);
    assert(await sheetTitle(L.p) === 'Your recovery key', 'L5 the setup resumes with the recovery key shown again');
    const rk = (await L.p.locator('.recovery-key').textContent()).trim().replace(/[\s-]/g, '');
    assert(/^[A-Z2-7]{52}$/.test(rk), 'L6 a real recovery key (52 characters): ' + rk.length);
    // That key really opens the account: the server accepts its auth half.
    const ok = await L.p.evaluate(async ([text, api]) => {
      const C = await import('./js/syncCrypto.js');
      const { recAuth } = await C.fromRecovery('lou', C.parseRecovery(text));
      const r = await fetch(api + '/api/account/recover/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'lou', recAuth }) });
      return r.status;
    }, [(await L.p.locator('.recovery-key').textContent()).trim(), API]);
    assert(ok === 200, 'L7 the shown recovery key is the account\'s: ' + ok);
    await L.p.check('#rec-saved');
    await L.p.click('.sheet-root.open .sheet-foot .btn.primary');
    await waitFor(async () => /Turn on/.test((await sheetTitle(L.p)) || ''), 8000);
    await L.p.click('#acct-faceid-on');
    await waitFor(async () => (await passkeysOf('lou')).length === 1 && !(await syncSt(L.p)).setupPending, 12000);
    const pk = await passkeysOf('lou');
    assert(pk.length === 1 && pk[0].wrapped_prf && !(await syncSt(L.p)).setupPending, 'L8 Face ID attached: the setup is finished');
    const left = await L.p.evaluate(async () => { const m = await import('./js/syncCrypto.js'); return !!(await m.idb('keys', 'readonly', (st) => st.get('pendingSetup'))); });
    assert(!left, 'L9 the pending setup is deleted');
    await L.ctx.close();
  }

  await B.ctx.close();
  await browser.close();
  await mf.dispose();
  assert(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
  process.exit(process.exitCode || 0);
})().catch((e) => { console.log('FAIL: crash ' + (e.stack || e)); process.exit(1); });
