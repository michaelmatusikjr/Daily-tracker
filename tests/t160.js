// Guide › Account and data (js/guide/account.js): needs real taps, the app's own sheets and a real Worker in Miniflare (port 8870).
// A: on this device only. B: ways to sign in. C: devices. D: storage. E: friends and invites. F: the server, own server. SHOTS=dir saves pictures.
const __ROOT = require('path').resolve(__dirname, '..');
const { chromium } = require('playwright');
const fs = require('fs');
const { everyLook } = require('./guideLooks.js');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/', API = 'http://127.0.0.1:8870';
const RKEY = 'reg-key-for-sync-tests-1', PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [], looks = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => false); if (v) return v; await sleep(100); } return v; };
const task = (id, title, o = {}) => ({ id, title, notes: '', date: '2026-01-05', time: null, duration: null, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1, ...o });
const data = () => ({ version: 6, settings: { onboarded: true, theme: 'light', notifications: false, timeFormat: '12' }, habits: [], logs: {}, journal: {}, exercises: [], workouts: [],
  tasks: [task('old', 'Long done', { done: true, completedAt: Date.parse('2026-01-05T12:00') }), ...Array.from({ length: 9 }, (_, i) => task('a' + i, `Moved ${i} <b>x</b>`, { archived: true, archivedOn: `2026-12-0${i + 1}` }))] });

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({ modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }], modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8870, host: '127.0.0.1', d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' } });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  const open = async (name) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', hasTouch: true, acceptDownloads: true, deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://localhost:8080' });
    await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
    await ctx.addInitScript(([name, d, cfg]) => {
      if (localStorage.getItem('dailyTracker:profiles')) return;
      localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p-' + name, profiles: [{ id: 'p-' + name, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
      localStorage.setItem('dailyTracker:data:p-' + name, JSON.stringify(d)); localStorage.setItem('dailyTracker:guide', '1');
      localStorage.setItem('dailyTracker:pushConfig', JSON.stringify(cfg));
    }, [name, data(), { serverUrl: API, registerKey: RKEY }]);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(APP + '#guide'); await p.waitForSelector('.gd');
    return p;
  };
  const sync = (p, src, arg) => p.evaluate(async ([s, a]) => new Function('S', 'a', `return (async () => {${s}})()`)(await import('./js/sync.js'), a), [src, arg]);
  const h1 = (p) => p.evaluate(() => document.querySelector('.gd h1')?.textContent ?? null);
  const says = (p, t) => waitFor(async () => (await h1(p)) === t);
  const picks = (p) => p.evaluate(() => [...document.querySelectorAll('.gd-pick')].map((b) => b.innerText.replace(/\n/g, ' | ')));
  const has = (p, t) => waitFor(async () => (await picks(p)).some((x) => x.includes(t)));
  const pick = async (p, t) => { await p.locator('.gd-pick', { hasText: t }).first().click({ timeout: 5000 }); await p.waitForFunction(() => !document.querySelector('.gd-flood:not(.over)')); };
  const tab = (p, t) => p.locator('.gd-tab', { hasText: t }).first().click({ timeout: 5000 });
  const link = (p, t) => p.locator('.gd-links button', { hasText: t }).click({ timeout: 5000 });
  const sheet = (p) => p.evaluate(() => [...document.querySelectorAll('.sheet-root.open')].at(-1)?.innerText ?? '');
  const sheetHas = (p, re) => waitFor(async () => re.test(await sheet(p)));
  const answer = (p, t) => p.locator('.sheet-root.open').last().locator('button', { hasText: t }).last().click({ timeout: 5000 });
  const shut = (p) => waitFor(async () => await p.locator('.sheet-root').count() === 0);
  const toast = (p, re) => waitFor(async () => re.test(await p.evaluate(() => document.querySelector('#toasts')?.textContent ?? '')));
  const shot = async (p, n) => { await sleep(350); looks.push(...await everyLook(p, 'acct-' + n)); };
  const account = async (p) => { await p.locator('.gd-home').click(); await says(p, 'What do you need?'); await p.locator('.gd-pill', { hasText: 'Settings' }).click(); await pick(p, 'Account and data'); await says(p, 'What about your account?'); };

  // ===== A: on this device only =====
  const L = await open('Lou'); await account(L);
  assert((await picks(L)).map((x) => x.split(' | ')[0]).join() === 'Name and picture,Sign in,Create an account,Backup,Server and invites,Reset or erase', 'A1 the cards without an account: ' + (await picks(L)).join(' / ')); await shot(L, 'signed-out');
  await pick(L, 'Create an account'); assert(await sheetHas(L, /Register key/), 'A2 Create an account opens the app’s own form'); await L.keyboard.press('Escape'); await shut(L);
  await pick(L, 'Sign in'); await L.fill('.sheet-root.open [aria-label="Username"]', 'nobody'); await L.fill('.sheet-root.open [aria-label="Password"]', PW); await L.locator('.sheet-root.open .sheet-foot button', { hasText: 'Sign in' }).click(); await L.locator('#signin-own-server').click({ timeout: 8000 });
  assert(await says(L, 'Which step are you on?') && await shut(L), 'A2b a failed sign-in’s way to your own server stays in the Guide'); await account(L);
  await link(L, 'I have an invite code'); assert(await waitFor(() => L.locator('.onboarding').count()), 'A3 an invite code has its way in');

  // ===== B: ways to sign in =====
  const O = await open('Olive');
  await sync(O, `await S.createAccount({ username: 'olive', password: a[0], registerKey: a[1] });`, [PW, RKEY]);
  await account(O);
  assert(await O.locator('.gd-links button', { hasText: 'Sync it to my account' }).count() === 1, 'B1 data that isn’t in the account yet can be synced to it'); await link(O, 'Sync it to my account');
  assert(await waitFor(async () => await O.locator('.gd-links button').count() === 0 && await sync(O, `return S.isSynced('p-Olive');`)), 'B2 and then the offer is gone'); await sync(O, 'await S.syncNow();');
  assert((await picks(O)).length === 6, 'B3 six cards: ' + (await picks(O)).join(' / ')); await shot(O, 'signed-in');
  await pick(O, 'Ways to sign in'); assert(await says(O, 'How do you sign in?') && await has(O, 'Username | olive') && await has(O, 'Passkeys | None yet'), 'B4 the ways: ' + (await picks(O)).join(' / ')); await shot(O, 'ways');
  await pick(O, 'Username'); await O.fill('[aria-label="New username"]', 'olive2'); await O.fill('.sheet-root.open [aria-label="Current password"]', PW); await answer(O, 'Change username');
  assert(await has(O, 'Username | olive2'), 'B5 a new username shows at once'); await shut(O);
  await pick(O, 'Password'); await sheetHas(O, /Change password/); assert(await O.locator('.sheet-cancel').count() === 1, 'B6 Change password has a Cancel'); await shot(O, 'form-password'); await O.locator('.sheet-cancel').click(); await shut(O);
  const cdp = await O.context().newCDPSession(O); await cdp.send('WebAuthn.enable'); await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await pick(O, 'Passkeys'); assert(await says(O, 'No passkeys yet'), 'B7 no passkeys yet'); await shot(O, 'passkeys-none'); await O.locator('.gd-next').click();
  assert(await says(O, 'Which passkey should go?') && (await picks(O)).length === 1, 'B8 adding one lists it: ' + await h1(O)); await shot(O, 'passkeys');
  await O.locator('.gd-pick').click(); await sheetHas(O, /Remove this passkey/); await answer(O, 'Cancel'); await shut(O); assert((await picks(O)).length === 1, 'B9 removing asks first');
  await O.locator('.gd-pick').click(); await sheetHas(O, /Remove this passkey/); await answer(O, 'Remove'); assert(await says(O, 'No passkeys yet'), 'B10 then it’s gone');

  // ===== C: devices =====
  await account(O); await pick(O, 'My devices'); assert(await says(O, 'Only this device is signed in'), 'C1 one device'); await shot(O, 'devices-one');
  const aid = await sync(O, 'return S.syncState().accountId;');
  const cols = (await db.prepare('SELECT * FROM sessions WHERE account_id = ?1').bind(aid).first());
  for (let i = 0; i < 8; i++) { const row = { ...cols, id: ('dev' + i).padEnd(22, 'x'), token_hash: 'hash' + i, device_name: 'iPhone ' + i }; const k = Object.keys(row); await db.prepare(`INSERT INTO sessions (${k.join()}) VALUES (${k.map((_, n) => '?' + (n + 1)).join()})`).bind(...Object.values(row)).run(); }
  await O.evaluate(() => { const real = Date.now; Date.now = () => real() + 40000; }); await account(O); await pick(O, 'My devices');
  assert(await says(O, 'Which device should be signed out?') && (await picks(O)).length === 6 && await has(O, 'More | 3 left'), 'C2 nine devices: never more than six cards: ' + (await picks(O)).join(' / ')); await shot(O, 'devices');
  await pick(O, 'More'); assert(await waitFor(async () => (await picks(O)).length === 3), 'C3 More has the rest'); await shot(O, 'devices-more');
  const gone = (await picks(O))[0].split(' | ')[0]; await pick(O, gone); await sheetHas(O, /That device stops syncing/); await answer(O, 'Sign out');
  assert(await waitFor(async () => (await picks(O)).length === 2 && !(await picks(O)).some((x) => x.includes(gone))) && !(await db.prepare('SELECT 1 FROM sessions WHERE account_id = ?1 AND device_name = ?2').bind(aid, gone).first()), 'C4 signed out on the server, and off the list'); await shut(O);

  // ===== D: storage =====
  await account(O); await pick(O, 'Backup'); await pick(O, 'Storage'); assert(await waitFor(async () => /on this device$/.test(await h1(O))) && await waitFor(() => O.locator('.gd-say').count()), 'D1 what it takes up: ' + await h1(O)); await shot(O, 'storage');
  await pick(O, 'Clear completed'); await sheetHas(O, /1 completed task before/); await answer(O, 'Clear…'); await sheetHas(O, /Clear completed tasks\?/); await answer(O, 'Clear');
  assert(await toast(O, /Cleared 1 completed task/), 'D2 clears old completed tasks, asking first'); await shut(O);
  await pick(O, 'Archived tasks'); assert(await says(O, 'Which archived task?') && (await picks(O)).length === 6 && (await picks(O))[0].startsWith('Moved 8 <b>x</b>'), 'D3 archived tasks, six at most, text escaped'); await shot(O, 'archived');
  await O.locator('.gd-pick').first().click(); await waitFor(() => O.locator('#archived-delete').count()); await O.locator('#archived-delete').click(); assert(await waitFor(async () => !(await picks(O)).some((x) => x.startsWith('Moved 8'))) || (await answer(O, 'Delete'), await waitFor(async () => !(await picks(O)).some((x) => x.startsWith('Moved 8')))), 'D4 one can be deleted'); await shut(O);

  // ===== E: friends and invites =====
  await account(O); await pick(O, 'Server and invites'); assert(await has(O, 'Friends and invites'), 'E0 the server’s owner has friends and invites'); await shot(O, 'server');
  await pick(O, 'Friends and invites'); await shot(O, 'friends'); await pick(O, 'Invite someone'); await O.fill('[aria-label="Friend’s name"]', 'Jake'); await answer(O, 'Create invite');
  const code = await waitFor(() => O.locator('.invite-code').textContent({ timeout: 500 })); assert(/^\w{4}-\w{4}$/.test(code) && !/Your invites/.test(await sheet(O)), 'E1 a code, without the list of old invites'); await shot(O, 'form-invite'); await O.keyboard.press('Escape'); await shut(O);
  const J = await open('Jake'); await J.evaluate(() => localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ ...JSON.parse(localStorage.getItem('dailyTracker:pushConfig')), registerKey: '' })));
  await sync(J, `await S.createAccount({ username: 'jake', password: a[0], registerKey: '', inviteCode: a[1] });`, [PW, code.replace('-', '')]);
  await account(J); await pick(J, 'Server and invites'); assert(!(await picks(J)).some((x) => x.startsWith('Friends')), 'E2 a friend has no such card: ' + (await picks(J)).join(' / '));
  await pick(O, 'Invites'); assert(await has(O, 'Jake | Used by'), 'E3 the invite and who used it: ' + (await picks(O)).join(' / ')); await shot(O, 'invites');
  await pick(O, 'Jake'); await pick(O, 'Revoke it'); await sheetHas(O, /Revoke this invite/); await answer(O, 'Revoke'); assert(await has(O, 'Delete it'), 'E4 revoked, after asking'); await shot(O, 'invite');
  await pick(O, 'Delete it'); assert(await says(O, 'No invites yet'), 'E5 deleted, back to the list'); await O.locator('.toast-action').click(); assert(await has(O, 'Jake'), 'E6 Undo brings it back');
  await tab(O, 'Friends'); await pick(O, 'Who joined'); assert(await has(O, 'jake | Synced'), 'E7 who joined'); await shot(O, 'joined'); await pick(O, 'jake'); await shot(O, 'friend');
  await pick(O, 'Delete their account'); assert(await sheetHas(O, /still using it/) && await sheetHas(O, /This removes from your server/), 'E8 deleting shows what goes first'); await O.locator('#friend-delete-confirm').click();
  assert(await says(O, 'No friends have joined yet') && !(await db.prepare("SELECT 1 FROM accounts WHERE username = 'jake'").first()), 'E9 the account is gone from the server');

  // ===== F: the server =====
  await account(O); await pick(O, 'Server and invites'); await pick(O, 'Opening check'); assert(await says(O, 'How long opening takes'), 'F1 the opening check'); await shot(O, 'opening');
  await tab(O, 'Server'); await pick(O, 'Reminder server'); assert(await O.inputValue('[aria-label="Push server URL"]') === API, 'F2 the server’s address and keys'); await shot(O, 'form-server');
  await O.fill('[aria-label="Push server URL"]', 'nonsense'); await answer(O, 'Save'); assert(await waitFor(async () => (await O.locator('.sheet-root.open .form-error').textContent({ timeout: 500 })).length > 3), 'F3 a bad address is refused in the form'); await O.locator('.sheet-cancel').click(); await shut(O);
  await pick(O, 'Use my own server'); assert(await says(O, 'Which step are you on?'), 'F4 own server, step by step'); await shot(O, 'own');
  const [dl] = await Promise.all([O.waitForEvent('download'), pick(O, 'Back up your data')]); assert(/^toozdaily-backup-/.test(dl.suggestedFilename()) && await has(O, 'Backup saved'), 'F5 step 1 saves a backup and says when');
  await pick(O, 'Create the server'); assert(/help|helping/.test(await waitFor(() => O.evaluate(() => navigator.clipboard.readText()))), 'F6 step 2 copies the prompt'); await link(O, 'Show the prompt'); assert(await sheetHas(O, /Cloudflare/), 'F7 and shows it'); await O.keyboard.press('Escape'); await shut(O);
  await pick(O, 'Connect this app'); await O.fill('#own-url', 'https://my-own.example.workers.dev'); await O.fill('#own-key', 'B' + 'A'.repeat(86)); await O.click('#own-connect'); assert(await sheetHas(O, /Sign out of your current account/), 'F8 step 3 asks before it signs out'); await answer(O, 'Cancel');
  assert(await sync(O, 'return S.hasAccount();') === true, 'F9 Cancel keeps the account'); await O.locator('.sheet-cancel').click(); await shut(O);

  // Google-only, as on the live server; trouble with syncing; an expired sign-in.
  await O.route('**/api/account', async (r) => { if (r.request().method() !== 'GET') return r.continue(); const x = await r.fetch(); return r.fulfill({ response: x, json: { ...(await x.json()), googleOnly: true, google: true } }); });
  await O.reload(); await O.waitForSelector('.gd'); await account(O); await pick(O, 'Ways to sign in'); assert(await says(O, 'You sign in with Google') && (await picks(O)).length === 0, 'G1 with Google only there is nothing to choose'); await shot(O, 'google-only');
  await O.unroute('**/api/account'); await O.route('**/api/account', (r) => r.abort()); await O.reload(); await O.waitForSelector('.gd'); await account(O); await pick(O, 'My devices'); assert(await says(O, 'That didn’t load'), 'G2 no connection: it says so'); await shot(O, 'no-load');
  await O.unroute('**/api/account'); await pick(O, 'Try again'); assert(await says(O, 'Which device should be signed out?'), 'G3 Try again works');
  await db.prepare('DELETE FROM sessions WHERE account_id = ?1').bind(aid).run(); await sync(O, 'await S.syncNow().catch(() => {});'); await account(O);
  assert(await has(O, 'Sign in again') && !(await picks(O)).some((x) => /My devices/.test(x)), 'G4 signed out elsewhere: sign in again comes first: ' + (await picks(O)).join(' / ')); await shot(O, 'expired');
  await pick(O, 'Sign in again'); assert(await sheetHas(O, /Sign in/), 'G5 with the sign-in form');

  assert(looks.length === 0, 'every screen fits in all five looks:\n' + looks.join('\n'));
  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed: ' + e.stack); process.exitCode = 1; }).finally(() => process.exit());
