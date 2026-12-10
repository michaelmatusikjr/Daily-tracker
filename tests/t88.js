// Merged suite (BACKLOG #111): t88 + t89. Sign-in rework and approving a new device. Each part below is the original file, run one after the other in this process.
(async () => {
// ================= from t88.js =================
{ try {
const __ROOT = require('path').resolve(__dirname, '..');
// 1.34.0 sign-in rework (#138, #142; SYNC.md › Password for all + username change): the real Worker in Miniflare.
// Accounts from before 1.34 ("kdf 1": salts from the username) are made here as the old app made them (the app's own
// legacy crypto, then the row switched back to kdf 1 the way server/test/signin.test.mjs does).
// Covers: the empty-account restart at sign-in (new keys, optional recovery key), the Security update at sign-in on an
// account with data (recovery key kept), another device carrying on with the same key, the recovery key afterwards,
// a restart whose answer was lost (kept key, retries offline and online), changing the username (other devices keep going; the new name signs in), "Key changed for the same account" (a
// device with offline edits signs in again after a restart elsewhere and loses nothing), and the 7-day pause (only
// uploads pause; Finish the security update resumes them).
const { chromium } = require('playwright');
const fs = require('fs');
const crypto = require('crypto');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8807';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = keyOf(new Date());
const task = (id, title, o = {}) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1, ...o });
const data = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: false, timeFormat: '24' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });

async function openApp(browser, { profiles } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: 'light', deviceScaleFactor: 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript(([profs, api, rkey]) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    if (profs) {
      localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: profs[0][0], profiles: profs.map(([id, name]) => ({ id, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } })) }));
      for (const [id, , d] of profs) localStorage.setItem('dailyTracker:data:' + id, JSON.stringify(d));
    }
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ serverUrl: api, registerKey: rkey }));
  }, [profiles, API, RKEY]);
  const p = await ctx.newPage();
  await p.exposeFunction('__toastLog', (m) => { p.__toasts = [...(p.__toasts || []), m]; });
  await p.addInitScript(() => { new MutationObserver(() => { document.querySelectorAll('.toast-msg:not([data-l])').forEach((t) => { t.dataset.l = 1; window.__toastLog(t.textContent); }); }).observe(document, { childList: true, subtree: true }); });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP); await p.waitForTimeout(500);
  return { ctx, p };
}
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(250));
const lsJSON = (p, k) => p.evaluate((x) => JSON.parse(localStorage.getItem(x) || 'null'), k);
const syncSt = (p) => lsJSON(p, 'dailyTracker:sync');
const profData = (p, id) => lsJSON(p, 'dailyTracker:data:' + id);
const profiles = (p) => lsJSON(p, 'dailyTracker:profiles').then((x) => x?.profiles || []);
const syncNow = (p) => p.evaluate(async () => (await import('./js/sync.js')).syncNow());
const mutate = (p, id, fnSrc) => p.evaluate(async ([id, src]) => { const s = await import('./js/store.js'); return s.mutateProfileData(id, new Function('s', src)); }, [id, fnSrc]);
const addTask = (p, pid, id, title) => mutate(p, pid, `s.tasks.push({ id: '${id}', title: '${title}', date: '${TODAY}', recur: { type: 'none' }, doneDates: {}, exceptions: [], order: 9, createdAt: 1 });`);
const hasTask = async (p, pid, id) => ((await profData(p, pid))?.tasks || []).some((t) => t.id === id);
// Read at once (no auto-wait): a locator's textContent() waits 30 s when no sheet is open.
const sheetTitle = (p) => p.evaluate(() => { const t = [...document.querySelectorAll('.sheet-root.open .sheet-title')].pop(); return t ? t.textContent : null; }).catch(() => null);
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(150); } return v; };
const clickSheet = (p, text) => p.click(`.sheet-root.open .sheet-foot button:has-text("${text}")`);
const toasts = (p) => (p.__toasts || []).join(' | ');
async function signInUI(p, user, pw = PW) {
  await go(p, '#settings/all');
  await p.click('.acct-panel button:text-is("Sign in")'); await p.waitForTimeout(300);
  await p.fill('.sheet-root.open [aria-label="Username"]', user);
  await p.fill('.sheet-root.open [aria-label="Password"]', pw);
  await clickSheet(p, 'Sign in');
}
/** Dismiss the picker / passkey offer that may follow a sign-in. */
async function settle(p) {
  for (let i = 0; i < 12; i++) {
    const t = await sheetTitle(p);
    if (t === 'Sync this device’s data?') await clickSheet(p, 'Done');
    else if (t === 'Add a passkey?') await p.click('.sheet-root.open .dialog-actions button:has-text("Cancel")');
    else if (!(await p.locator('.sheet-root.open').count())) return;
    await sleep(300);
  }
}

await (async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8807, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '30' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const acct = (u) => db.prepare('SELECT * FROM accounts WHERE username = ?1').bind(u).first();
  const records = async (u) => (await db.prepare('SELECT COUNT(*) n FROM records WHERE account_id = (SELECT id FROM accounts WHERE username = ?1)').bind(u).first()).n;
  const browser = await chromium.launch();
  const helper = await openApp(browser, {});
  const verifier = (secretB64) => { const salt = crypto.randomBytes(16).toString('base64url'); return { salt, hash: crypto.createHmac('sha256', Buffer.from(salt, 'base64url')).update(Buffer.from(secretB64, 'base64url')).digest('hex') }; };
  /** An account as the app before 1.34 made it: legacy salts L(name), a recovery key, kdf 1. Returns its recovery key. */
  async function legacyAccount(username, password) {
    const k = await helper.p.evaluate(async ([u, pw]) => {
      const C = await import('./js/syncCrypto.js');
      const dk = C.randomBytes(32), rec = C.randomBytes(32);
      const p = await C.fromPassword(u, pw), r = await C.fromRecovery(u, rec);
      return { authKey: p.authKey, wrappedPw: await C.wrap(p.kek, dk), recAuth: r.recAuth, wrappedRec: await C.wrap(r.recKek, dk), recText: C.formatRecovery(rec) };
    }, [username, password]);
    const filler = crypto.randomBytes(32).toString('base64url');
    const res = await fetch(API + '/api/account/create', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Register-Key': RKEY, Origin: 'http://localhost:8080' }, body: JSON.stringify({ username, authKey: filler, wrappedPw: k.wrappedPw, pwSalt: filler, keyAuth: filler, deviceName: 'old app' }) });
    const { accountId } = await res.json();
    const a = verifier(k.authKey), r = verifier(k.recAuth);
    await db.prepare(`UPDATE accounts SET kdf = 1, auth_salt = ?2, auth_hash = ?3, wrapped_pw = ?4, pw_kdf_salt = NULL, rec_salt = ?5, rec_hash = ?6, wrapped_rec = ?7,
      rec_kdf_salt = NULL, key_salt = NULL, key_hash = NULL WHERE id = ?1`).bind(accountId, a.salt, a.hash, k.wrappedPw, r.salt, r.hash, k.wrappedRec).run();
    await db.prepare('DELETE FROM sessions WHERE account_id = ?1').bind(accountId).run();
    return k.recText;
  }

  // ===== E: an empty unswitched account: new keys at the first sign-in (no Security update screen) =====
  {
    await legacyAccount('emma', PW);
    const E = await openApp(browser, { profiles: [['pe', 'Emma', data({ tasks: [task('e1', 'Plant seeds')] })]] });
    await signInUI(E.p, 'emma');
    await waitFor(async () => (await sheetTitle(E.p)) === 'Recovery key', 15000);
    assert(await sheetTitle(E.p) === 'Recovery key' && await E.p.locator('#secu-rec-skip').count() === 1, 'E1 empty account: straight to the optional recovery key (Save / Skip)');
    await E.p.locator('.sheet-root.open #secu-next').last().click();
    await waitFor(async () => (await sheetTitle(E.p)) === 'Your recovery key', 8000);
    const rec2 = (await E.p.locator('.recovery-key').textContent()).trim();
    await E.p.check('#rec-saved');
    await E.p.click('.sheet-root.open .sheet-foot .btn.primary');
    await waitFor(async () => (await sheetTitle(E.p)) === 'Finish setting up', 8000);
    await E.p.locator('.sheet-root.open #secu-next').last().click();
    await waitFor(async () => toasts(E.p).includes('Your account is set up'), 15000);
    const a = await acct('emma');
    assert(a.kdf === 2 && /^[A-Za-z0-9_-]{43}$/.test(a.pw_kdf_salt || '') && a.key_hash && a.wrapped_rec, 'E2 restarted: kdf 2, a random password salt, a keyAuth verifier, the new recovery key');
    await settle(E.p);
    await E.p.evaluate(async () => { const S = await import('./js/sync.js'); await S.syncProfiles(['pe']); await S.syncNow(); });
    await waitFor(async () => (await records('emma')) > 0, 10000);
    assert((await syncSt(E.p)).synced.includes('pe') && (await records('emma')) > 0, 'E3 then this device’s profile syncs under the new keys');
    const F = await openApp(browser, { profiles: [['pf', 'Spare', data()]] });
    await signInUI(F.p, 'emma');
    await waitFor(async () => hasTask(F.p, 'pe', 'e1'), 15000);
    assert(await hasTask(F.p, 'pe', 'e1'), 'E4 the password signs in on another device with the new salt and reads the data');
    await settle(F.p);
    await F.ctx.close();
    void rec2;
    await E.ctx.close();
  }

  // ===== L: the restart's answer is lost (QA 1): the new key is kept until the server says; retries never replace it =====
  {
    await legacyAccount('liam', PW);
    const L = await openApp(browser, { profiles: [['pl', 'Liam', data({ tasks: [task('l1', 'Fix the fence')] })]] });
    const r0 = await L.p.evaluate(async (pw) => (await (await import('./js/sync.js')).signIn({ username: 'liam', password: pw })).update, PW);
    const lk = () => L.p.evaluate(async () => { const k = await (await import('./js/syncCrypto.js')).loadKeys(); return { kdf: k?.kdf, pwSalt: k?.pwSalt, rekey: k?.rekey?.pwSalt || null }; });
    const upd = () => L.p.evaluate(async (pw) => { const S = await import('./js/sync.js'); try { return await S.securityUpdate({ restart: true, password: pw }); } catch (e) { return { err: e.code || e.message }; } }, PW);
    // The restart reaches the server, its answer doesn't; the check afterwards can't reach it either (offline).
    await L.ctx.route('**/api/account', (r) => r.abort());
    await L.ctx.route('**/api/account/kdf/restart', async (r) => { await r.fetch().catch(() => {}); await r.abort(); });
    const u1 = await upd();
    const a1 = await acct('liam'), k1 = await lk();
    assert(r0?.restart && a1.kdf === 2 && u1.err === 'UNDECIDED' && k1.rekey === a1.pw_kdf_salt && k1.kdf !== 2, 'L1 lost answer while offline: the restart is in, this device keeps its new key and says it finishes when back online');
    await syncNow(L.p);
    assert((await lk()).rekey === a1.pw_kdf_salt, 'L2 a sync meanwhile doesn’t drop the undecided key');
    const u2 = await upd();
    const k2 = await lk();
    assert(u2.err === 'UNDECIDED' && k2.rekey === a1.pw_kdf_salt && (await acct('liam')).pw_kdf_salt === a1.pw_kdf_salt, 'L3 a retry while still offline is refused and never replaces the kept key');
    await L.ctx.unroute('**/api/account');
    await L.ctx.unroute('**/api/account/kdf/restart');
    const u3 = await upd();
    const k3 = await lk();
    assert(u3.ok && u3.restarted && k3.kdf === 2 && k3.pwSalt === a1.pw_kdf_salt && !k3.rekey, 'L4 the retry once back online adopts the kept key (the restart that went in)');
    await L.p.evaluate(async () => { const S = await import('./js/sync.js'); await S.retryFirstSync(); await S.syncProfiles(['pl']); await S.syncNow(); });
    await waitFor(async () => (await records('liam')) > 0, 10000);
    const M = await openApp(browser, { profiles: [['pm', 'Spare', data()]] });
    await signInUI(M.p, 'liam');
    await waitFor(async () => hasTask(M.p, 'pl', 'l1'), 15000);
    assert(await hasTask(M.p, 'pl', 'l1'), 'L5 its data syncs under that key: the password reads it on another device');
    await settle(M.p);
    await M.ctx.close(); await L.ctx.close();
  }

  // ===== S: an unswitched account with data: the Security update at sign-in keeps the recovery key =====
  const OLD_REC = await legacyAccount('olivia', PW);
  const A = await openApp(browser, { profiles: [['pa', 'Olivia', data({ tasks: [task('a1', 'Water the garden')] })]] });
  {
    // A: an older sign-in that chose "Not now": keeps syncing for now (7 days).
    const r = await A.p.evaluate(async (pw) => { const S = await import('./js/sync.js'); const x = await S.signIn({ username: 'olivia', password: pw }); const y = await S.retryFirstSync(); await S.syncProfiles(['pa']); await S.syncNow(); return { update: x.update, pulled: y.pulled }; }, PW);
    assert(r.update && r.update.restart === true && r.pulled, 'S0 an empty unswitched account signs in with an update pending; "Not now" downloads');
    await waitFor(async () => (await records('olivia')) > 0, 10000);
    assert((await records('olivia')) > 0 && (await acct('olivia')).kdf === 1, 'S1 …and uploads under the old keys (not paused yet)');
    const B = await openApp(browser, { profiles: [['pb', 'Tablet', data()]] });
    await signInUI(B.p, 'olivia');
    await waitFor(async () => (await sheetTitle(B.p)) === 'Security update', 15000);
    assert(await sheetTitle(B.p) === 'Security update' && await B.p.locator('.sheet-root.open [aria-label="Recovery key"]').count() === 1, 'S2 an account with data: the Security update (password just typed, so it asks about the recovery key)');
    assert(!(await hasTask(B.p, 'pa', 'a1')), 'S3 nothing is downloaded while the update is being decided');
    await B.p.fill('.sheet-root.open [aria-label="Recovery key"]', OLD_REC);
    await B.p.locator('.sheet-root.open #secu-next').last().click();
    await waitFor(async () => (await sheetTitle(B.p)) === 'Security update' && (await B.p.locator('.sheet-root.open #secu-next').last().textContent()) === 'Finish', 8000);
    await B.p.locator('.sheet-root.open #secu-next').last().click();
    await waitFor(async () => toasts(B.p).includes('Security update done'), 15000);
    const a = await acct('olivia');
    assert(toasts(B.p).includes('Security update done') && a.kdf === 2 && a.pw_kdf_salt && a.rec_kdf_salt && a.key_hash, 'S4 Security update done: kdf 2, random salts for the password and the recovery key');
    await waitFor(async () => hasTask(B.p, 'pa', 'a1'), 15000);
    assert(await hasTask(B.p, 'pa', 'a1'), 'S5 then the account downloads (same data key)');
    await settle(B.p);
    // A (signed in before the switch, password proof kept its session) carries on with the same key.
    await addTask(A.p, 'pa', 'a2', 'After the switch');
    await syncNow(A.p); await syncNow(B.p);
    assert((await syncSt(A.p)).token && await hasTask(B.p, 'pa', 'a2'), 'S6 the other device keeps syncing with the same key');
    // The kept recovery key works with its new salt.
    const D = await openApp(browser, {});
    await D.p.click('#ob-signin'); await D.p.waitForTimeout(400);
    await D.p.click('#signin-forgot'); await D.p.waitForTimeout(300);
    await D.p.click('.sheet-root.open .dialog-actions button:has-text("Use recovery key")'); await D.p.waitForTimeout(300);
    await D.p.fill('.sheet-root.open [aria-label="Username"]', 'olivia');
    await D.p.fill('.sheet-root.open [aria-label="Recovery key"]', OLD_REC);
    await D.p.fill('.sheet-root.open [aria-label="New password"]', 'olivia new password');
    await D.p.fill('.sheet-root.open [aria-label="Confirm new password"]', 'olivia new password');
    await clickSheet(D.p, 'Recover');
    await waitFor(async () => hasTask(D.p, 'pa', 'a2'), 20000);
    assert(await hasTask(D.p, 'pa', 'a2'), 'S7 Forgot password › Use recovery key: the kept recovery key still works after the update');
    await D.ctx.close();
    // B was signed out by the recovery: sign in again with the new password.
    await syncNow(B.p);
    await B.p.evaluate(async () => (await import('./js/sync.js')).signIn({ username: 'olivia', password: 'olivia new password' }));
    await A.p.evaluate(async () => (await import('./js/sync.js')).signIn({ username: 'olivia', password: 'olivia new password' }));

    // ===== U: change the username (#142) =====
    await go(B.p, '#settings/account/signin');
    await waitFor(() => B.p.locator('#acct-username-btn').count(), 8000);
    assert(await B.p.textContent('#acct-username') === 'olivia', 'U1 Settings shows the username with "Change"');
    await B.p.click('#acct-username-btn');
    await waitFor(async () => (await sheetTitle(B.p)) === 'Change username', 8000);
    await B.p.fill('.sheet-root.open [aria-label="New username"]', 'Liv');
    await B.p.fill('.sheet-root.open [aria-label="Current password"]', 'wrong password!');
    await clickSheet(B.p, 'Change username');
    await waitFor(async () => (await B.p.locator('.sheet-root.open .form-error').textContent()) !== '', 8000);
    assert(await B.p.locator('.sheet-root.open .form-error').textContent() === 'Wrong password' && (await acct('olivia')), 'U2 a wrong password changes nothing');
    await B.p.fill('.sheet-root.open [aria-label="Current password"]', 'olivia new password');
    await clickSheet(B.p, 'Change username');
    await waitFor(async () => toasts(B.p).includes('Your username is now liv'), 10000);
    assert(toasts(B.p).includes('Your username is now liv') && (await acct('liv')) && !(await acct('olivia')), 'U3 renamed on the server');
    await waitFor(async () => (await B.p.textContent('#acct-username').catch(() => '')) === 'liv', 5000);
    assert(await B.p.textContent('#acct-username') === 'liv', 'U4 Settings shows the new name');
    await addTask(A.p, 'pa', 'a3', 'After the rename');
    await syncNow(A.p); await syncNow(B.p);
    assert(await hasTask(B.p, 'pa', 'a3') && (await syncSt(A.p)).username === 'liv', 'U5 the other device stays signed in, keeps syncing and shows the new name');
    const N = await openApp(browser, {});
    await N.p.click('#ob-signin'); await N.p.waitForTimeout(400);
    await N.p.fill('.sheet-root.open [aria-label="Username"]', 'olivia');
    await N.p.fill('.sheet-root.open [aria-label="Password"]', 'olivia new password');
    await clickSheet(N.p, 'Sign in');
    await waitFor(async () => (await N.p.locator('.sheet-root.open .form-error').textContent()) !== '', 10000);
    assert(/Wrong username or password/.test(await N.p.locator('.sheet-root.open .form-error').textContent()), 'U6 the old name no longer signs in');
    await N.p.fill('.sheet-root.open [aria-label="Username"]', 'liv');
    await clickSheet(N.p, 'Sign in');
    await waitFor(async () => hasTask(N.p, 'pa', 'a3'), 15000);
    assert(await hasTask(N.p, 'pa', 'a3'), 'U7 the new name signs in, same password, same data');
    await N.ctx.close();
    await B.ctx.close();
  }

  // ===== K: key changed for the same account: offline edits on another device survive a restart elsewhere =====
  {
    await legacyAccount('kim', PW);
    const X = await openApp(browser, { profiles: [['px', 'Kim', data({ tasks: [task('x1', 'Offline one')] })]] });
    // X signs in (Not now), marks its profile for sync, but can't upload (offline for uploads).
    await X.ctx.route('**/api/sync/push', (r) => r.abort());
    await X.p.evaluate(async (pw) => { const S = await import('./js/sync.js'); await S.signIn({ username: 'kim', password: pw }); await S.retryFirstSync(); await S.syncProfiles(['px']); await S.syncNow(); }, PW);
    await addTask(X.p, 'px', 'x2', 'Edited offline');
    await syncNow(X.p);
    assert((await records('kim')) === 0, 'K1 nothing reached the account yet (X is offline for uploads)');
    // Y signs in: the account is empty, so its keys restart.
    const Y = await openApp(browser, { profiles: [['py', 'Phone', data()]] });
    await signInUI(Y.p, 'kim');
    await waitFor(async () => (await sheetTitle(Y.p)) === 'Recovery key', 15000);
    await Y.p.click('#secu-rec-skip');
    await waitFor(async () => (await sheetTitle(Y.p)) === 'Continue without a recovery key?', 8000);
    assert(await Y.p.locator('.sheet-root.open .dialog-msg').last().textContent() === 'If you forget your password and lose your recovery key, your data is permanently lost.', 'K2 skipping the recovery key warns (verbatim)');
    await Y.p.click('.sheet-root.open .dialog-actions button:has-text("Continue anyway")');
    await waitFor(async () => (await sheetTitle(Y.p)) === 'Finish setting up', 8000);
    await Y.p.locator('.sheet-root.open #secu-next').last().click();
    await waitFor(async () => (await acct('kim')).kdf === 2, 15000);
    assert((await acct('kim')).kdf === 2 && !(await acct('kim')).wrapped_rec, 'K3 restarted without a recovery key');
    await settle(Y.p);
    // X comes back online: its session was ended by the restart → signed out; signing in again gets the new key.
    await X.ctx.unroute('**/api/sync/push');
    await syncNow(X.p);
    assert(!(await syncSt(X.p)).token && (await syncSt(X.p)).expired, 'K4 X was signed out by the restart (its key is old)');
    await go(X.p, '#settings/all');
    await X.p.click('.acct-panel button:has-text("Sign in again")'); await X.p.waitForTimeout(300);
    await X.p.fill('.sheet-root.open [aria-label="Password"]', PW);
    await clickSheet(X.p, 'Sign in');
    await waitFor(async () => (await syncSt(X.p))?.token && (await syncSt(X.p)).lastOk, 15000);
    await settle(X.p);
    await syncNow(X.p); await syncNow(Y.p);
    assert(await hasTask(Y.p, 'px', 'x2') && await hasTask(Y.p, 'px', 'x1'), 'K5 nothing edited offline is lost: X re-encrypts under the new key and uploads');
    const pulled = await Y.p.evaluate(async () => { const C = await import('./js/syncCrypto.js'); const k = await C.loadKeys(); return !!k; });
    assert(pulled, 'K6 Y keeps its keys');
    await X.ctx.close(); await Y.ctx.close();
  }

  // ===== P: after the 7 days only uploads pause; "Finish the security update" resumes them =====
  {
    await legacyAccount('pia', PW);
    const P = await openApp(browser, { profiles: [['pp', 'Pia', data({ tasks: [task('p1', 'Before the pause')] })]] });
    await P.p.evaluate(async (pw) => { const S = await import('./js/sync.js'); await S.signIn({ username: 'pia', password: pw }); await S.retryFirstSync(); await S.syncProfiles(['pp']); await S.syncNow(); }, PW);
    await waitFor(async () => (await records('pia')) > 0, 10000);
    const n0 = await records('pia');
    await db.prepare('UPDATE accounts SET kdf_due_at = ?2 WHERE username = ?1').bind('pia', Date.now() - 1000).run();
    await addTask(P.p, 'pp', 'p2', 'During the pause');
    await syncNow(P.p);
    assert((await syncSt(P.p)).syncPause === 'SECURITY_UPDATE_REQUIRED' && (await records('pia')) === n0, 'P1 past the date: uploads are refused, the device shows it is paused');
    await go(P.p, '#settings/all');
    await waitFor(() => P.p.locator('.acct-status.paused #acct-finish-update').count(), 8000);
    assert(/Uploading is paused/.test(await P.p.textContent('.acct-status')) && await P.p.locator('#acct-finish-update').count() >= 1, 'P2 Settings: "Uploading is paused" with "Finish the security update"');
    const pull = await P.p.evaluate(async () => { const st = JSON.parse(localStorage.getItem('dailyTracker:sync')); return (await fetch(st.serverUrl + '/api/sync/pull?since=0&limit=5', { headers: { Authorization: 'Bearer ' + st.token } })).status; });
    assert(pull === 200, 'P3 downloads keep working while paused');
    await P.p.click('.acct-status.paused #acct-finish-update');
    await waitFor(async () => (await sheetTitle(P.p)) === 'Security update', 8000);
    if (await P.p.locator('.sheet-root.open [aria-label="Password"]').count()) { await P.p.fill('.sheet-root.open [aria-label="Password"]', PW); await P.p.locator('.sheet-root.open #secu-next').last().click(); await sleep(400); }
    await waitFor(async () => (await P.p.locator('#secu-rec-skip').count()) === 1, 8000);
    await P.p.click('#secu-rec-new');
    await waitFor(async () => (await sheetTitle(P.p)) === 'Your recovery key', 8000);
    await P.p.check('#rec-saved');
    await P.p.click('.sheet-root.open .sheet-foot .btn.primary');
    await waitFor(async () => (await P.p.locator('.sheet-root.open #secu-next').last().textContent({ timeout: 500 }).catch(() => '')) === 'Finish', 8000);
    await P.p.locator('.sheet-root.open #secu-next').last().click();
    await waitFor(async () => (await acct('pia')).kdf === 2, 15000);
    await waitFor(async () => (await records('pia')) > n0, 10000);
    assert((await acct('pia')).kdf === 2 && (await records('pia')) > n0 && !(await syncSt(P.p)).syncPause, 'P4 Security update done: the pause ends and the edit uploads');
    await P.ctx.close();
  }

  await A.ctx.close();
  await helper.ctx.close();
  await browser.close();
  await mf.dispose();
  assert(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
})();
} catch (e) { console.log('FAIL: t88 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
// ================= from t89.js =================
{ try {
const __ROOT = require('path').resolve(__dirname, '..');
// 1.34.0 (#138): approve a new device from another signed-in device (SYNC.md › Approve from another device). The real
// Worker in Miniflare. N (new device) asks by username and shows a 6-digit code; O (signed in) sees the request,
// types the code, and hands the data key over end to end (ECDH; the server relays public keys and ciphertext only).
// Covers: the whole approval (wrong code first), "I remember my password" after approval, approval as "Forgot
// password?" with a new password, Deny, three wrong codes, the per-device switch, and keyAuth on offer/approve.
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8808';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = keyOf(new Date());
const task = (id, title) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1 });
const data = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: false, timeFormat: '24' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });

async function openApp(browser, { profiles = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: 'light', deviceScaleFactor: 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript(([profs, api, rkey]) => {
    if (localStorage.getItem('dailyTracker:pushConfig')) return;
    if (profs) {
      localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: profs[0][0], profiles: profs.map(([id, name]) => ({ id, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } })) }));
      for (const [id, , d] of profs) localStorage.setItem('dailyTracker:data:' + id, JSON.stringify(d));
    }
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ serverUrl: api, registerKey: rkey }));
  }, [profiles, API, RKEY]);
  const p = await ctx.newPage();
  await p.exposeFunction('__toastLog', (m) => { p.__toasts = [...(p.__toasts || []), m]; });
  await p.addInitScript(() => { new MutationObserver(() => { document.querySelectorAll('.toast-msg:not([data-l])').forEach((t) => { t.dataset.l = 1; window.__toastLog(t.textContent); }); }).observe(document, { childList: true, subtree: true }); });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  const bodies = [];
  p.on('request', (r) => { if (/\/api\/link\/[^/]+\/(offer|approve|reveal)$/.test(r.url())) bodies.push({ url: r.url(), body: r.postDataJSON() }); });
  await p.goto(APP); await p.waitForTimeout(600);
  return { ctx, p, bodies };
}
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(250));
const lsJSON = (p, k) => p.evaluate((x) => JSON.parse(localStorage.getItem(x) || 'null'), k);
const syncSt = (p) => lsJSON(p, 'dailyTracker:sync');
const profData = (p, id) => lsJSON(p, 'dailyTracker:data:' + id);
const hasTask = async (p, pid, id) => ((await profData(p, pid))?.tasks || []).some((t) => t.id === id);
// Read at once (no auto-wait): a locator's textContent() waits 30 s when no sheet is open.
const sheetTitle = (p) => p.evaluate(() => { const t = [...document.querySelectorAll('.sheet-root.open .sheet-title')].pop(); return t ? t.textContent : null; }).catch(() => null);
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(150); } return v; };
const clickSheet = (p, text) => p.click(`.sheet-root.open .sheet-foot button:has-text("${text}")`);
const toasts = (p) => (p.__toasts || []).join(' | ');
const checkApprovals = (p) => p.evaluate(async () => (await import('./js/deviceLink.js')).checkApprovals({ force: true }));

/** N: first screen › Sign in › "Sign in with another device" › username › Continue. */
async function startOnN(N, username) {
  await N.p.click('#ob-signin'); await N.p.waitForTimeout(400);
  await N.p.click('#signin-approve'); await N.p.waitForTimeout(300);
  await N.p.fill('.sheet-root.open [aria-label="Username"]', username);
  await N.p.click('#link-start');
  await waitFor(() => N.p.locator('.link-wait').count(), 8000);
}
/** O: the request sheet appears; Continue (offer); returns once the code input is there. */
async function offerOnO(O) {
  await waitFor(async () => { await checkApprovals(O.p).catch(() => {}); return (await sheetTitle(O.p)) === 'Approve a new device?'; }, 15000);
  await O.p.click('#link-continue');
  await waitFor(() => O.p.locator('.sheet-root.open [aria-label="Code from the new device"]').count(), 15000);
}

await (async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8808, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();

  // O: an account with data, signed in and unlocked.
  const O = await openApp(browser, { profiles: [['pm', 'Mick', data({ tasks: [task('t1', 'Buy milk')] })]] });
  await O.p.evaluate(async ([pw, rk]) => { const S = await import('./js/sync.js'); await S.createAccount({ username: 'family', password: pw, registerKey: rk }); await S.syncProfiles(['pm']); await S.syncNow(); }, [PW, RKEY]);
  await waitFor(async () => (await syncSt(O.p))?.lastOk, 10000);
  await go(O.p, '#settings/account/signin');
  await waitFor(() => O.p.locator('#acct-approve-switch').count(), 8000);
  assert(await O.p.locator('#acct-approve-switch').isChecked(), 'A0 Settings › Sign-in methods: "This device can approve new devices" is on');

  // ===== A: approve N; a wrong code first; then "I remember my password" =====
  {
    const N = await openApp(browser, {});
    await startOnN(N, 'family');
    assert(/Open Daily Tracker on a device where you’re signed in/.test(await N.p.textContent('.link-n')), 'A1 N: waiting for the other device');
    await offerOnO(O);
    assert(await O.p.locator('.sheet-root.open [aria-label="Code from the new device"]').count() === 1, 'A2 O: the request, then a field for the code N shows');
    await waitFor(() => N.p.locator('#link-code').count(), 15000);
    const code = (await N.p.textContent('#link-code')).replace(/\s/g, '');
    assert(/^\d{6}$/.test(code), 'A3 N shows a 6-digit code');
    const wrong = String((Number(code) + 1) % 1000000).padStart(6, '0');
    await O.p.fill('.sheet-root.open [aria-label="Code from the new device"]', wrong);
    await O.p.click('#link-continue');
    await waitFor(async () => /doesn’t match/.test(await O.p.textContent('.sheet-root.open .form-error')), 5000);
    assert(/That code doesn’t match\. 2 tries left\./.test(await O.p.textContent('.sheet-root.open .form-error')), 'A4 a wrong code: refused, 2 tries left (nothing sent)');
    await O.p.fill('.sheet-root.open [aria-label="Code from the new device"]', code);
    await O.p.click('#link-continue');
    await waitFor(async () => / is signed in/.test(toasts(O.p)), 10000);
    assert(/ is signed in/.test(toasts(O.p)), 'A5 O approved');
    const offer = O.bodies.find((b) => /offer$/.test(b.url)), appr = O.bodies.find((b) => /approve$/.test(b.url));
    assert(/^[A-Za-z0-9_-]{43}$/.test(offer?.body?.keyAuth || '') && appr?.body?.keyAuth === offer.body.keyAuth && appr.body.wrapped.length === 80, 'A6 offer and approve carry keyAuth; the key travels as a 60-byte wrap');
    const reveal = N.bodies.find((b) => /reveal$/.test(b.url));
    assert(reveal?.body?.pubO === offer.body.pubO, 'A7 N’s reveal names the pubO it computed the code with');
    await waitFor(async () => (await sheetTitle(N.p)) === 'Set a new password', 15000);
    assert(await sheetTitle(N.p) === 'Set a new password', 'A8 N signed in: offered a new password (in case it was forgotten)');
    await N.p.click('#newpw-skip');
    await waitFor(async () => hasTask(N.p, 'pm', 't1'), 15000);
    assert(await hasTask(N.p, 'pm', 't1') && (await syncSt(N.p)).via === 'link' && !(await syncSt(N.p)).locked, 'A9 "I remember my password": the account downloads, unlocked with the approved key');
    // N's edits reach O (same key).
    await N.p.evaluate(async (today) => { const s = await import('./js/store.js'); s.mutateProfileData('pm', (d) => { d.tasks.push({ id: 'n1', title: 'From N', date: today, recur: { type: 'none' }, doneDates: {}, exceptions: [], order: 2, createdAt: 1 }); }); await (await import('./js/sync.js')).syncNow(); }, TODAY);
    await O.p.evaluate(async () => (await import('./js/sync.js')).syncNow());
    assert(await hasTask(O.p, 'pm', 'n1'), 'A10 N syncs with the same data key');
    await N.ctx.close();
  }

  // ===== F: Forgot password: approve, then set a new password =====
  {
    const N = await openApp(browser, {});
    await startOnN(N, 'family');
    await offerOnO(O);
    await waitFor(() => N.p.locator('#link-code').count(), 15000);
    await O.p.fill('.sheet-root.open [aria-label="Code from the new device"]', (await N.p.textContent('#link-code')).replace(/\s/g, ''));
    await O.p.click('#link-continue');
    await waitFor(async () => (await sheetTitle(N.p)) === 'Set a new password', 15000);
    await N.p.fill('.sheet-root.open [aria-label="New password"]', 'forgot it new pw');
    await N.p.fill('.sheet-root.open [aria-label="Confirm new password"]', 'forgot it new pw');
    await clickSheet(N.p, 'Save password');
    await waitFor(async () => toasts(N.p).includes('Password changed'), 10000);
    assert(toasts(N.p).includes('Password changed'), 'F1 a new password without the old one (link proof + keyAuth)');
    const r = await O.p.evaluate(async () => { const S = await import('./js/sync.js'); try { await S.signIn({ username: 'family', password: 'forgot it new pw' }); return 'ok'; } catch (e) { return e.message; } });
    assert(r === 'ok', 'F2 the new password signs in');
    await N.ctx.close();
  }

  // ===== D: Deny; three wrong codes deny too =====
  {
    const N = await openApp(browser, {});
    await startOnN(N, 'family');
    await waitFor(async () => { await checkApprovals(O.p).catch(() => {}); return (await sheetTitle(O.p)) === 'Approve a new device?'; }, 15000);
    await O.p.click('#link-deny');
    await waitFor(async () => /said no/.test(await N.p.textContent('.link-n')), 15000);
    assert(/The other device said no/.test(await N.p.textContent('.link-n')) && !(await syncSt(N.p))?.token, 'D1 Deny: N is told, nothing signed in');
    await N.p.click('#link-start');
    await waitFor(() => N.p.locator('.link-wait').count(), 8000);
    await offerOnO(O);
    await waitFor(() => N.p.locator('#link-code').count(), 15000);
    const code = (await N.p.textContent('#link-code')).replace(/\s/g, '');
    const bad = String((Number(code) + 7) % 1000000).padStart(6, '0');
    for (let i = 0; i < 3; i++) { await O.p.fill('.sheet-root.open [aria-label="Code from the new device"]', bad); await O.p.click('#link-continue'); await sleep(400); }
    await waitFor(async () => /said no/.test(await N.p.textContent('.link-n')), 15000);
    assert(toasts(O.p).includes('Wrong code 3 times') && /said no/.test(await N.p.textContent('.link-n')), 'D2 three wrong codes: the request is refused');
    await N.ctx.close();
  }

  // ===== S: the per-device switch: off → no requests shown here =====
  {
    await go(O.p, '#settings/account/signin');
    await waitFor(() => O.p.locator('#acct-approve-switch').count(), 8000);
    await O.p.click('#acct-approve-switch');
    const offHere = () => O.p.evaluate(() => { const st = JSON.parse(localStorage.getItem('dailyTracker:sync') || '{}'); return JSON.parse(localStorage.getItem('dailyTracker:approveOff') || '{}')[st.accountId] === true; });
    await waitFor(offHere, 5000);
    const N = await openApp(browser, {});
    await startOnN(N, 'family');
    await checkApprovals(O.p).catch(() => {});
    await sleep(1500);
    assert(await sheetTitle(O.p) !== 'Approve a new device?' && (await O.p.evaluate(async () => (await import('./js/sync.js')).linkPending())).length === 0, 'S1 switched off: this device shows no requests');
    await N.ctx.close();
    // A device setting: signing out and in again keeps it off (no approve wrap made).
    const r = await O.p.evaluate(async (pw) => { const S = await import('./js/sync.js'); await S.signOut(); await S.signIn({ username: 'family', password: pw }); const C = await import('./js/syncCrypto.js'); return { on: S.approveOn(), wrap: !!(await C.loadKeys())?.approve }; }, 'forgot it new pw');
    assert(r.on === false && r.wrap === false && await offHere(), 'S2 the switch stays off after signing out and in again');
  }

  await O.ctx.close();
  await browser.close();
  await mf.dispose();
  assert(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
})();
} catch (e) { console.log('FAIL: t89 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
process.exit(process.exitCode || 0);
})();
