const __ROOT = require('path').resolve(__dirname, '..');
// #149 stage 1: the Settings cleanup. The real Worker in Miniflare. The signed-in Account page shows only the head,
// the profiles, two navigating rows (Ways to sign in, Signed-in devices) and Sign out / Delete account; each sub-page
// opens and goes back; "Allow notifications" is in Reminders; Friends and invites (owner) are in Advanced.
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8809';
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



(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8809, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();

  const O = await openApp(browser, { profiles: [['pm', 'Mick', data({ tasks: [task('t1', 'Buy milk')] })]] });
  await O.p.evaluate(async ([pw, rk]) => { const S = await import('./js/sync.js'); await S.createAccount({ username: 'family', password: pw, registerKey: rk }); await S.syncProfiles(['pm']); await S.syncNow(); }, [PW, RKEY]);
  await waitFor(async () => (await syncSt(O.p))?.lastOk, 10000);

  // ===== A: the Account page =====
  await go(O.p, '#settings/account');
  await waitFor(async () => /Password/.test(await O.p.textContent('#acct-signin-row').catch(() => '')) && /Only this device/.test(await O.p.textContent('#acct-devices-row').catch(() => '')), 8000);
  assert(await O.p.locator('.acct-head').count() === 0 && /family/.test(await O.p.textContent('#acct-handle')) && /family/.test(await O.p.textContent('.acct-nameblock')), 'A1 (#159) nothing above the profile row; the username is in it');
  assert(await O.p.locator('#acct-name').count() === 1 && await O.p.locator('.acct-prof').count() === 0 && await O.p.locator('#prof-add').count() === 0, 'A2 the Name & picture block is there, no profile list');
  assert(await O.p.locator('#acct-signin-row').count() === 1 && await O.p.locator('#acct-devices-row').count() === 1, 'A3 the two navigating rows');
  const sum = (await O.p.textContent('#acct-signin-row')).trim();
  assert(/Ways to sign in/.test(sum) && /Password/.test(sum), 'A4 "Ways to sign in" summarises what is set up: ' + sum);
  assert(/Signed-in devices/.test(await O.p.textContent('#acct-devices-row')) && /Only this device/.test(await O.p.textContent('#acct-devices-row')), 'A5 "Signed-in devices" says "Only this device"');
  const gone = ['#acct-username', '#acct-pw-btn', '#acct-google-add', '#acct-faceid-add', '#acct-rec-add', '.acct-devices', '#acct-setup', '#friends-block', '#acct-invite', '.acct-methods'];
  const present = [];
  for (const sel of gone) if (await O.p.locator(sel).count()) present.push(sel);
  assert(present.length === 0, 'A6 nothing else is on the Account page (' + present.join(',') + ')');
  assert(await O.p.locator('.acct-bottom button:has-text("Sign out")').count() === 1 && await O.p.locator('.acct-bottom button:has-text("Delete account")').count() === 1, 'A7 Sign out and Delete account at the bottom');
  const order = await O.p.$$eval('.acct-panel > *', (e) => e.map((x) => x.className.includes('acct-syncblock') ? 'sync' : x.className.includes('acct-nameblock') ? 'name' : x.className.includes('acct-navs') ? 'navs' : x.className.includes('acct-bottom') ? 'bottom' : '?'));
  assert(order.join() === 'name,navs,bottom', 'A8 order: Name & picture, rows, bottom (' + order.join() + ')');
  assert(await O.p.locator('#acct-sync-now, .acct-status, .acct-syncblock, .small-badge, .acct-nameblock .badge').count() === 0 && !/synced/i.test(await O.p.textContent('.acct-panel')), 'A9 (#159) while sync works nothing about sync shows on the Account page');

  // ===== B: the sub-pages =====
  await O.p.click('#acct-signin-row'); await O.p.waitForTimeout(500);
  assert((await O.p.evaluate(() => location.hash)) === '#settings/account/signin' && /Ways to sign in/.test(await O.p.textContent('.page-title')), 'B1 the row opens Ways to sign in');
  await waitFor(() => O.p.locator('#acct-faceid-add, .acct-methods [data-method="passkeys"]').count(), 8000);
  assert(await O.p.locator('#acct-username').textContent() === 'family' && await O.p.locator('#acct-username-btn').count() === 1 && await O.p.locator('#acct-pw-btn').textContent() === 'Change password', 'B2 username and password with their Change buttons');
  const methods = await O.p.$$eval('.acct-methods li[data-method]', (e) => e.map((x) => x.dataset.method));
  assert(!methods.includes('password') && methods.includes('passkeys') && !methods.includes('recovery') && !methods.includes('approve'), 'B3 no duplicate Password row; passkeys listed (no recovery key or device approval since 3.0): ' + methods.join());
  assert(await O.p.locator('.acct-devices').count() === 0, 'B4 no devices list on this sub-page');
  assert(/Back to Account/.test(await O.p.getAttribute('.head-back', 'aria-label')), 'B5 the back link says Back to Account');
  await O.p.click('.head-back'); await O.p.waitForTimeout(500);
  assert((await O.p.evaluate(() => location.hash)) === '#settings/account' && await O.p.locator('#acct-signin-row').count() === 1, 'B6 back returns to the Account page');
  await O.p.click('#acct-devices-row'); await O.p.waitForTimeout(500);
  await waitFor(() => O.p.locator('.acct-devices li').count(), 8000);
  assert((await O.p.evaluate(() => location.hash)) === '#settings/account/devices' && await O.p.locator('.acct-devices li:has-text("This device")').count() === 1 && await O.p.locator('.acct-methods').count() === 0, 'B7 Signed-in devices lists this device (and no sign-in methods)');
  await O.p.click('.head-back'); await O.p.waitForTimeout(500);
  assert((await O.p.evaluate(() => location.hash)) === '#settings/account', 'B8 back again');
  // A second device appears in the summary.
  const N = await openApp(browser, {});
  await N.p.evaluate(async ([pw]) => { const S = await import('./js/sync.js'); await S.signIn({ username: 'family', password: pw }); }, [PW]);
  await waitFor(async () => (await syncSt(N.p))?.token, 10000);
  await O.p.reload(); await O.p.waitForTimeout(800);
  await go(O.p, '#settings/account');
  await waitFor(async () => /This device and 1 other/.test(await O.p.textContent('#acct-devices-row')), 8000);
  assert(/This device and 1 other/.test(await O.p.textContent('#acct-devices-row')), 'B9 the summary counts the other devices');
  await N.ctx.close();

  // ===== C: Get set up in Reminders =====
  await go(O.p, '#settings/reminders');
  assert((await O.p.locator('#push-allow').count()) + (await O.p.locator('.push-status').count()) === 1 && await O.p.locator('#acct-setup').count() === 0, 'C1 (#171.6) Reminders offers one "Allow notifications" button, or the blocked help (headless Chromium reports denied; no switch; Get set up only where the app must be added to the Home Screen first)');

  // ===== D: Friends and invites (owner) in Advanced =====
  await go(O.p, '#settings/advanced');
  assert(await O.p.locator('#friends-block').count() === 1 && await O.p.locator('#acct-invite').count() === 1 && /Friends and invites/.test(await O.p.textContent('.view-settings')), 'D1 the owner sees Friends and invites in Advanced');

  await O.ctx.close();
  // A device without the register key sees neither.
  const F = await openApp(browser, {});
  await F.p.evaluate(() => { localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ serverUrl: 'http://127.0.0.1:8809' })); });
  await F.p.reload(); await F.p.waitForTimeout(600);
  await go(F.p, '#settings/advanced');
  assert(await F.p.locator('#friends-block, #acct-invite').count() === 0 && !/Friends and invites/.test(await F.p.textContent('.view-settings')), 'D2 no register key: no Friends and invites group');
  await F.ctx.close();

  await browser.close();
  await mf.dispose();
  assert(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
  process.exit(process.exitCode || 0);
})().catch((e) => { console.log('FAIL: crash ' + (e.stack || e)); process.exit(1); });
