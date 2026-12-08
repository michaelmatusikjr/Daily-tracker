const __ROOT = require('path').resolve(__dirname, '..');
// Account = profile (1.42.0; SYNC.md › One profile per account › Account = profile). Real Worker in Miniflare (port 8841).
// Covers: Settings › Account "Name & picture" (signed out: local name + picture; signed in: the display name and the profile's
// name/avatar change together and reach a second device), the account's display name wins over the profile's name on sync,
// the avatar menu is the account menu (no profile list, switcher, Edit profile, Delete, Combine), and no user-facing "profile"
// text on Today, Settings, Account, Household and the menu. Import and the planner: t100.
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8841';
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
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP); await p.waitForTimeout(500);
  return { ctx, p };
}
const lsJSON = (p, k) => p.evaluate((x) => JSON.parse(localStorage.getItem(x) || 'null'), k);
const syncSt = (p) => lsJSON(p, 'dailyTracker:sync');
const profData = (p, id) => lsJSON(p, 'dailyTracker:data:' + id);
const syncNow = (p) => p.evaluate(async () => (await import('./js/sync.js')).syncNow());
const waitFor = async (fn, ms = 10000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => false); if (v) return v; await sleep(200); } return v; };
/** Run code in the page with S (sync), H (household), F (family), C (crypto), T (store); errors come back as { err, code }. */
const H = (p, src, arg) => p.evaluate(async ([s, a]) => {
  const S = await import('./js/sync.js'); const HH = await import('./js/household.js'); const F = await import('./js/family.js'); const C = await import('./js/syncCrypto.js'); const T = await import('./js/store.js');
  try { return await new Function('S', 'H', 'F', 'C', 'T', 'a', 'return (async () => {' + s + '})()')(S, HH, F, C, T, a); } catch (e) { return { err: e.message, code: e.code || null }; }
}, [src, arg]);
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(400));
const text = (p, sel = 'main') => p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ')).catch(() => '');
const dlg = (p) => p.locator('.sheet-root.open .sheet').last().textContent().then((t) => (t || '').replace(/\s+/g, ' ')).catch(() => ''); // the top-most dialog
const clickDlg = async (p, label) => { const b = p.locator(`.sheet-root.open button:text-is("${label}")`).last(); await b.waitFor({ timeout: 8000 }); await b.click(); await p.waitForTimeout(250); };
const waitDlg = (p, re) => waitFor(async () => re.test(await dlg(p)), 10000);
const toastText = (p) => text(p, '#toasts');
/** Stage 4a: items assigned to others live in the Household tab (was Today's "Family" group). */
const tabTo = async (p, t) => { await p.evaluate(async (v) => { localStorage.setItem('dailyTracker:todayTab', v); (await import('./js/ctx.js')).ctx.rerender(); }, t); await p.waitForTimeout(500); };
const hhRow = (p, title) => p.locator('li.hh-row[data-kind="family"]', { hasText: title });

const noProfileWord = async (p, where) => {
  const t = await p.evaluate(() => document.body.innerText);
  const m = t.match(/[^\n]*\bprofiles?\b[^\n]*/i);
  assert(!m, `T no user-facing "profile" text on ${where}${m ? ': ' + m[0].slice(0, 100) : ''}`);
};
(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8841, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  const syncAll = async (...pages) => { for (let i = 0; i < 3; i++) for (const p of pages) await syncNow(p); };
  const meta = (p) => lsJSON(p, 'dailyTracker:profiles').then((x) => x.profiles.find((y) => y.id === 'pa'));

  // ===== Signed out: the single local profile's name and picture are "you" =====
  const A = await openApp(browser, { profiles: [['pa', 'Solo', data({ tasks: [task('a1', 'solo task')] })]] });
  await go(A.p, '#today');
  await noProfileWord(A.p, 'Today');
  await go(A.p, '#settings');
  await noProfileWord(A.p, 'Settings');
  await go(A.p, '#settings/account');
  await noProfileWord(A.p, 'Settings › Account (signed out)');
  assert(/Name & picture/.test(await text(A.p)) && await A.p.locator('#acct-name-btn').count() === 1, 'A1 Settings › Account has "Name & picture"');
  await A.p.click('#acct-name-btn');
  await A.p.waitForSelector('.sheet-root.open #display-name-input');
  assert(/Name & picture/.test(await dlg(A.p)), 'A2 the sheet is "Name & picture" (name and picture together)');
  await A.p.fill('#display-name-input', 'Sam');
  await A.p.click('.sheet-root.open .avatar-emojis button[aria-label="🦊"]');
  await A.p.click('#display-name-save'); await A.p.waitForTimeout(500);
  const m1 = await meta(A.p);
  assert(m1.name === 'Sam' && m1.avatar.emoji === '🦊', 'A3 signed out: saved locally (name and picture): ' + JSON.stringify(m1));

  // ===== The avatar menu is the account menu =====
  await go(A.p, '#today');
  await A.p.click('.avatar-btn'); await A.p.waitForSelector('.sheet-root.open .acct-menu-head');
  const menu = await dlg(A.p);
  assert(/Sam/.test(menu) && /Settings/.test(menu) && /Completed tasks/.test(menu), 'B1 the menu shows who you are, Completed tasks and Settings: ' + menu.slice(0, 120));
  assert(await A.p.locator('.sheet-root.open .profile-list, .sheet-root.open .profile-item').count() === 0, 'B2 no profile list or switcher');
  assert(!/Edit|Delete|Combine|Add profile|Switch to|profile/i.test(menu), 'B3 no Edit profile, Delete, Combine or Add: ' + menu);
  await noProfileWord(A.p, 'the account menu');
  await A.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
  await go(A.p, '#today');
  assert(!(await A.p.locator('.combine-card').count()), 'B4 no Combine card on Today');

  // ===== Signed in: name and picture are the account\'s; they reach a second device =====
  await H(A.p, `await S.createAccount({ username: 'samsmith', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['pa']); await S.syncNow(); await S.syncNow();`);
  await go(A.p, '#settings/account');
  await noProfileWord(A.p, 'Settings › Account (signed in)');
  await A.p.click('#acct-name-btn');
  await A.p.waitForSelector('.sheet-root.open #display-name-input');
  await A.p.fill('#display-name-input', 'Sam Smith');
  await A.p.click('.sheet-root.open .avatar-emojis button[aria-label="🐼"]');
  await A.p.click('#display-name-save'); await A.p.waitForTimeout(800);
  const dn = (await syncSt(A.p)).displayName;
  const m2 = await meta(A.p);
  assert(dn === 'Sam Smith' && m2.name === 'Sam Smith' && m2.avatar.emoji === '🐼', 'C1 one save: the display name and the profile\'s name and picture changed together: ' + dn + ' / ' + JSON.stringify(m2));
  await syncAll(A.p);
  const B = await openApp(browser, {});
  await H(B.p, `await S.signIn({ username: 'samsmith', password: '${PW}' }); await S.syncNow(); await S.syncNow();`);
  await B.p.evaluate(async () => { const T = await import('./js/store.js'); T.switchProfile('pa'); T.update((s) => { s.settings.onboarded = true; }); });
  await B.p.reload(); await B.p.waitForTimeout(1200);
  const mb = await meta(B.p);
  assert(mb.name === 'Sam Smith' && mb.avatar.emoji === '🐼', 'C2 the second device has the same name and picture: ' + JSON.stringify(mb));
  await B.p.click('.avatar-btn'); await B.p.waitForSelector('.sheet-root.open .acct-menu-head');
  const bm = await dlg(B.p);
  assert(/Sam Smith/.test(bm) && /@samsmith/.test(bm), 'C3 the menu shows the name and @handle: ' + bm.slice(0, 100));
  await B.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
  // The display name wins: changed on the server side, the profile's name follows on both devices.
  await H(A.p, `await S.setDisplayName('Samuel Smith');`);
  await syncAll(A.p, B.p);
  assert(await waitFor(async () => (await meta(B.p)).name === 'Samuel Smith' && (await meta(A.p)).name === 'Samuel Smith'), 'D1 the display name wins: the profile\'s name follows it on both devices');
  // An empty display name keeps the profile's name.
  await H(A.p, `await S.setDisplayName('');`);
  await syncAll(A.p, B.p);
  assert((await meta(A.p)).name === 'Samuel Smith' && (await meta(B.p)).name === 'Samuel Smith', 'D2 an empty display name: the profile\'s name is kept');
  await go(B.p, '#today'); await noProfileWord(B.p, 'Today (second device)');
  await go(B.p, '#settings'); await noProfileWord(B.p, 'Settings (second device)');

  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
