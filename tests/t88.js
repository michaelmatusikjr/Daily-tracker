// Merged suite (BACKLOG #111): t88 (+ t89, removed in 3.0 with approving a new device). Sign-in rework.
(async () => {
// ================= from t88.js =================
{ try {
const __ROOT = require('path').resolve(__dirname, '..');
// 1.34.0 sign-in rework (#138, #142; SYNC.md › Password for all + username change): the real Worker in Miniflare.
// Covers: changing the username (other devices keep going; the new name signs in). The Security update and the
// empty-account restart were removed in 2.4.4.
const { chromium } = require('playwright');
const fs = require('fs');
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
    modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8807, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '30' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const acct = (u) => db.prepare('SELECT * FROM accounts WHERE username = ?1').bind(u).first();
  const records = async (u) => (await db.prepare('SELECT COUNT(*) n FROM records WHERE account_id = (SELECT id FROM accounts WHERE username = ?1)').bind(u).first()).n;
  const browser = await chromium.launch();

  // ===== U: change the username (#142) =====
  const A = await openApp(browser, { profiles: [['pa', 'Olivia', data({ tasks: [task('a1', 'Water the garden')] })]] });
  {
    await A.p.evaluate(async ([pw, k]) => { const S = await import('./js/sync.js'); await S.createAccount({ username: 'olivia', password: pw, registerKey: k }); await S.syncNow(); await S.syncProfiles(['pa']); await S.syncNow(); }, [PW, RKEY]);
    await waitFor(async () => (await records('olivia')) > 0, 10000);
    const B = await openApp(browser, { profiles: [['pb', 'Tablet', data()]] });
    await signInUI(B.p, 'olivia');
    await waitFor(async () => hasTask(B.p, 'pa', 'a1'), 15000);
    await settle(B.p);
    assert(await hasTask(B.p, 'pa', 'a1'), 'U0 a second device signs in and downloads');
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
    await B.p.fill('.sheet-root.open [aria-label="Current password"]', PW);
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
    await N.p.fill('.sheet-root.open [aria-label="Password"]', PW);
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

  await A.ctx.close();
  await browser.close();
  await mf.dispose();
  assert(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
})();
} catch (e) { console.log('FAIL: t88 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
process.exit(process.exitCode || 0);
})();
