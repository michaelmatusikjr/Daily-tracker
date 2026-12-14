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
  assert(/Sam/.test(menu) && /Settings/.test(menu) && !/Completed tasks/.test(menu), 'B1 the menu shows who you are and Settings (no Completed tasks): ' + menu.slice(0, 120));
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

  // ===== QA round (1.42.0): M1 export, M2 pending name, M3 40 code points, M4 Replace + Undo, H1 sign-in with device data =====
  // M1: a backup holds only the one profile, so it can always be imported again.
  await A.p.evaluate(async () => { const T = await import('./js/store.js'); T.addProfile({ name: 'Old extra', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }); T.switchProfile('pa'); });
  const exp = await A.p.evaluate(async () => (await import('./js/store.js')).exportPayload());
  assert(exp.profiles.length === 1 && exp.profiles[0].id === 'pa', 'M1 exportPayload holds only the active profile');
  await A.p.evaluate(async () => { const T = await import('./js/store.js'); T.deleteProfile(T.getProfiles().find((x) => x.name === 'Old extra').id); });

  // M2: a rename the server didn't take is kept and sent with a later sync; a pull doesn't undo it meanwhile.
  await go(A.p, '#settings/account');
  await A.ctx.route('**/api/account/display-name', (r) => r.abort());
  await H(A.p, `await S.setDisplayName('Offline Name');`);
  let st = await syncSt(A.p);
  assert(st.displayName === 'Offline Name' && st.pendingDisplayName && st.pendingDisplayName.v === 'Offline Name', 'M2a an unreachable server: the name is kept as pending');
  await syncAll(A.p);
  st = await syncSt(A.p);
  assert(st.displayName === 'Offline Name' && st.pendingDisplayName, 'M2b a sync (pull) while pending does not bring the old name back');
  await A.ctx.unroute('**/api/account/display-name');
  await syncAll(A.p);
  assert(await waitFor(async () => (await db.prepare("SELECT display_name FROM accounts WHERE username = 'samsmith'").first()).display_name === 'Offline Name'), 'M2c the next sync sends it');
  st = await syncSt(A.p);
  assert(!st.pendingDisplayName && st.displayName === 'Offline Name', 'M2d nothing pending any more');
  // A refusal (400): the server's reason is shown, the field returns to the old name, the profile keeps it.
  await A.ctx.route('**/api/account/display-name', (r) => r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Server says no' }) }));
  await A.p.click('#acct-name-btn');
  await A.p.waitForSelector('.sheet-root.open #display-name-input');
  await A.p.fill('#display-name-input', 'Refused Name');
  await A.p.click('#display-name-save'); await A.p.waitForTimeout(600);
  assert(/Server says no/.test(await dlg(A.p)) && await A.p.inputValue('#display-name-input') === 'Offline Name', 'M2e a 400 shows the server’s reason and keeps the old name in the field: ' + (await dlg(A.p)).slice(0, 160));
  st = await syncSt(A.p);
  assert(st.displayName === 'Offline Name' && !st.pendingDisplayName && (await meta(A.p)).name === 'Offline Name', 'M2f nothing pending, nothing changed');
  await A.ctx.unroute('**/api/account/display-name');
  await A.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());

  // M3: 40 code points (emoji are two UTF-16 units): kept whole, and no write on every sync.
  const E40 = 'Ab' + '😀'.repeat(38);
  await A.p.click('#acct-name-btn');
  await A.p.waitForSelector('.sheet-root.open #display-name-input');
  await A.p.fill('#display-name-input', E40);
  await A.p.click('#display-name-save'); await A.p.waitForTimeout(800);
  const m3 = await meta(A.p);
  assert([...m3.name].length === 40 && m3.name === E40 && (await syncSt(A.p)).displayName === E40, 'M3a a 40-emoji name is kept whole (display name and profile)');
  await syncAll(A.p);
  const u1 = (await meta(A.p)).updatedAt;
  await syncAll(A.p, A.p);
  await A.p.waitForTimeout(500);
  assert((await meta(A.p)).updatedAt === u1, 'M3b no write loop: the profile is not rewritten on each sync');
  const tooLong = await H(A.p, `try { await S.setDisplayName('x'.repeat(41)); return 'saved'; } catch (e) { return e.message; }`);
  assert(/40 characters/.test(tooLong), 'M3c 41 is refused');
  await H(A.p, `await S.setDisplayName('Samuel Smith');`);
  await syncAll(A.p);

  // M4: Replace my data can be undone.
  const bk = require('os').tmpdir() + '/t102-backup.json';
  fs.writeFileSync(bk, JSON.stringify({ app: 'daily-tracker', data: data({ tasks: [task('z1', 'replacement task')] }) }));
  await go(A.p, '#settings/all');
  await A.p.setInputFiles('input[type=file][accept^="application/json"]', bk); await A.p.waitForTimeout(400);
  await clickDlg(A.p, 'Replace my data'); await A.p.waitForTimeout(600);
  let tk = (await profData(A.p, 'pa')).tasks.map((t) => t.title);
  assert(tk.join() === 'replacement task', 'M4a Replace put the backup in: ' + tk);
  await A.p.click('.toast-action'); await A.p.waitForTimeout(600);
  tk = (await profData(A.p, 'pa')).tasks.map((t) => t.title);
  assert(tk.join() === 'solo task', 'M4b Undo brings the earlier data back: ' + tk);
  await syncAll(A.p, B.p);
  assert((await profData(B.p, 'pa')).tasks.map((t) => t.title).join() === 'solo task', 'M4c the restore syncs');

  // H1: after "Remove from this device", signing in again from Settings › Account shows the data, one profile.
  await H(A.p, `return await S.signOut({ remove: true });`);
  await A.p.waitForTimeout(600);
  assert((await lsJSON(A.p, 'dailyTracker:profiles')).profiles.length === 1, 'H1a signed out and removed: one (empty) profile');
  await go(A.p, '#settings/account');
  await A.p.click('.acct-panel button:text-is("Sign in")'); await A.p.waitForTimeout(300);
  await A.p.fill('.sheet-root.open [aria-label="Username"]', 'samsmith');
  await A.p.fill('.sheet-root.open [aria-label="Password"]', PW);
  await A.p.click('.sheet-root.open .sheet-foot button:has-text("Sign in")');
  await waitFor(async () => (await lsJSON(A.p, 'dailyTracker:profiles')).profiles.some((x) => x.id === 'pa'), 20000);
  await A.p.waitForTimeout(1500);
  const ix = await lsJSON(A.p, 'dailyTracker:profiles');
  assert(ix.profiles.length === 1 && ix.activeId === 'pa', 'H1b exactly one profile and it is the account’s: ' + JSON.stringify(ix.profiles.map((x) => x.id)));
  await go(A.p, '#today');
  assert(/solo task/.test(await text(A.p)), 'H1c the user’s data is shown');
  assert(await A.p.locator('.sheet-root.open').count() === 0, 'H1d nothing to decide (the empty device profile was dropped silently)');

  // H1 with device data: add it to the account (default) …
  const D = await openApp(browser, { profiles: [['px', 'Local', data({ tasks: [task('x1', 'local stuff')] })]] });
  await go(D.p, '#settings/account');
  await D.p.click('.acct-panel button:text-is("Sign in")'); await D.p.waitForTimeout(300);
  await D.p.fill('.sheet-root.open [aria-label="Username"]', 'samsmith');
  await D.p.fill('.sheet-root.open [aria-label="Password"]', PW);
  await D.p.click('.sheet-root.open .sheet-foot button:has-text("Sign in")');
  await waitFor(async () => /Sync this device/.test(await dlg(D.p)), 20000);
  const opts = await D.p.locator('.sheet-root.open .picker-opt').allTextContents();
  assert(opts.join('|') === 'Add to my account|Remove from this device' && await D.p.locator('.sheet-root.open input[value=add]').isChecked(), 'H1e device data: "Add to my account" (default) or "Remove from this device": ' + opts.join('|'));
  assert(/Add it to your account|Add to your account|add it to your account/i.test(await dlg(D.p)) && !/profile/i.test(await dlg(D.p)), 'H1f the sheet text is clear, no "profile"');
  assert((await lsJSON(D.p, 'dailyTracker:profiles')).activeId === 'pa', 'H1g the account’s data is already the one shown');
  await clickDlg(D.p, 'Done'); await D.p.waitForTimeout(1000);
  const ix2 = await lsJSON(D.p, 'dailyTracker:profiles');
  const titles = (await profData(D.p, 'pa')).tasks.map((t) => t.title).sort();
  assert(ix2.profiles.length === 1 && titles.includes('solo task') && titles.includes('local stuff'), 'H1h merged into the account’s profile, one profile left: ' + titles);
  await syncAll(D.p, A.p);
  assert((await profData(A.p, 'pa')).tasks.some((t) => t.title === 'local stuff'), 'H1i the merged data reached the account');
  { const dd = await profData(D.p, 'pa'); const own = dd.tasks.find((t) => t.title === 'solo task'), mine = dd.tasks.find((t) => t.title === 'local stuff');
    assert(own && own.category === null && own.updatedAt === (await profData(A.p, 'pa')).tasks.find((t) => t.title === 'solo task').updatedAt && mine && mine.category === null && !dd.categories.some((c) => /Local|Sam|Solo/.test(c.name)), 'M-a the account’s own task is untouched (no category written); the merged one has no category either'); }
  // L-b: closing the sheet is "Decide later": nothing merged or removed, asked again at the next start. M-b: an interrupted merge is asked again too, without duplicates.
  const E = await openApp(browser, { profiles: [['pe', 'Later', data({ tasks: [task('e1', 'later stuff')] })]] });
  await go(E.p, '#settings/account');
  await E.p.click('.acct-panel button:text-is("Sign in")'); await E.p.waitForTimeout(300);
  await E.p.fill('.sheet-root.open [aria-label="Username"]', 'samsmith');
  await E.p.fill('.sheet-root.open [aria-label="Password"]', PW);
  await E.p.click('.sheet-root.open .sheet-foot button:has-text("Sign in")');
  await waitFor(async () => /Sync this device/.test(await dlg(E.p)), 20000);
  await clickDlg(E.p, 'Decide later'); await E.p.waitForTimeout(600);
  let eix = await lsJSON(E.p, 'dailyTracker:profiles');
  assert(eix.profiles.length === 2 && eix.activeId === 'pa' && !(await profData(E.p, 'pa')).tasks.some((t) => t.title === 'later stuff') && (await profData(E.p, 'pe')).tasks.length === 1, 'L-b "Decide later": nothing merged, the device data is safe, the account’s data is active');
  await E.p.reload(); await E.p.waitForTimeout(500);
  assert(await waitFor(async () => /Sync this device/.test(await dlg(E.p)), 20000), 'L-b the sheet comes back at the next start');
  // an interrupted merge: the merged data is written, the device profile still exists (as after a kill)
  await E.p.evaluate(async () => { const T = await import('./js/store.js'); const CBm = await import('./js/combine.js'); const mine = T.getProfiles().find((x) => x.id === 'pa'), p = T.getProfiles().find((x) => x.id === 'pe');
    const next = CBm.planCombine({ target: { pid: 'pa', meta: { name: mine.name, avatar: mine.avatar }, data: T.readProfileState('pa') }, sources: [{ pid: 'pe', meta: { name: p.name, avatar: p.avatar }, data: T.readProfileState('pe') }], settingsFrom: 'pa', notifications: false, id: 'import', at: 0, targetCategory: false, sourceCategory: false }).data;
    T.replaceState(next); });
  await E.p.reload(); await E.p.waitForTimeout(500);
  assert(await waitFor(async () => /Sync this device/.test(await dlg(E.p)), 20000) && (await lsJSON(E.p, 'dailyTracker:profiles')).profiles.length === 2, 'M-b after an interrupted merge the next start asks again; nothing is hidden');
  await clickDlg(E.p, 'Done'); await E.p.waitForTimeout(1200);
  eix = await lsJSON(E.p, 'dailyTracker:profiles');
  assert(eix.profiles.length === 1 && (await profData(E.p, 'pa')).tasks.filter((t) => t.title === 'later stuff').length === 1, 'M-b finishing the merge adds nothing twice and leaves one profile');
  // L1: a picture-only save never sends the name
  let posts = 0;
  await A.ctx.route('**/api/account/display-name', (r) => { posts++; r.continue(); });
  await go(A.p, '#settings/account');
  await A.p.click('#acct-name-btn');
  await A.p.waitForSelector('.sheet-root.open #display-name-input');
  await A.p.click('.sheet-root.open .avatar-emojis button[aria-label="🦊"]');
  await A.p.click('#display-name-save'); await A.p.waitForTimeout(800);
  assert(posts === 0 && (await meta(A.p)).avatar.emoji === '🦊', 'L1 a picture-only save sends no name: ' + posts);
  await A.ctx.unroute('**/api/account/display-name');
  // … or remove it from this device (backup offer, then Undo while the page is open).
  const R = await openApp(browser, { profiles: [['py', 'Other', data({ tasks: [task('y1', 'other stuff')] })]] });
  await go(R.p, '#settings/account');
  await R.p.click('.acct-panel button:text-is("Sign in")'); await R.p.waitForTimeout(300);
  await R.p.fill('.sheet-root.open [aria-label="Username"]', 'samsmith');
  await R.p.fill('.sheet-root.open [aria-label="Password"]', PW);
  await R.p.click('.sheet-root.open .sheet-foot button:has-text("Sign in")');
  await waitFor(async () => /Sync this device/.test(await dlg(R.p)), 20000);
  await R.p.click('.sheet-root.open input[value=remove]');
  await clickDlg(R.p, 'Done');
  await waitDlg(R.p, /Remove Other from this device/);
  assert(/Save a backup file first/.test(await dlg(R.p)), 'H1j removing offers a backup file first');
  await clickDlg(R.p, 'Remove'); await R.p.waitForTimeout(800);
  const ix3 = await lsJSON(R.p, 'dailyTracker:profiles');
  assert(ix3.profiles.length === 1 && ix3.activeId === 'pa' && !(await profData(R.p, 'pa')).tasks.some((t) => t.title === 'other stuff'), 'H1k removed: one profile, the account’s');
  assert(await R.p.locator('#toasts .toast-action').count() >= 1, 'H1l an Undo is offered');

  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
