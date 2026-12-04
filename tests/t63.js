const __ROOT = require('path').resolve(__dirname, '..');
// v1.23.0 (#46): the owner's friend list and "Delete account", the removed friend's one-time notice (data stays, sync and
// closed-app reminders off), the "Use your own server" walkthrough + AI prompt, and the failed-sign-in hint.
// Browser + the REAL Worker in Miniflare (local D1); app on http://localhost:8080.
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const req = require('module').createRequire(SERVER_DIR + '/package.json');
const webpush = req('web-push');
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8805';
const RKEY = 'reg-key-for-friends-tests-1';
const PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const vapid = webpush.generateVAPIDKeys();
const data = () => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: false, timeFormat: '24' }, tasks: [{ id: 't1', title: 'Keep me', notes: '', date: '2026-11-18', time: null, duration: null, priority: 0, category: null, reminder: null, reminderAt: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {} }], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], categories: [] });
const count = (p, sel) => p.locator(sel).count();
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(150); } return v; };
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(500));
const sheetText = (p) => p.locator('.sheet-root.open .sheet').last().textContent().catch(() => '');
const raw = async (m, path, o = {}) => { const r = await fetch(API + path, { method: m, headers: { Origin: 'http://localhost:8080', 'Content-Type': 'application/json', ...(o.key ? { 'X-Register-Key': o.key } : {}), ...(o.token ? { Authorization: 'Bearer ' + o.token } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined }); return { status: r.status, body: await r.json() }; };

async function openApp(browser, { rkey = null, name = 'Me', grant = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', acceptDownloads: true });
  if (grant) await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://localhost:8080' });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript(([nm, api, key, vpub, d]) => {
    if (localStorage.getItem('dailyTracker:pushConfig')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p1', profiles: [{ id: 'p1', name: nm, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p1', d);
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ serverUrl: api, publicKey: vpub, ...(key ? { registerKey: key } : {}) }));
  }, [name, API, rkey, vapid.publicKey, JSON.stringify(data())]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|status of 4/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP); await p.waitForTimeout(800);
  return { ctx, p };
}
const newInvite = async () => (await raw('POST', '/api/invites', { key: RKEY, body: { name: 'f' } })).body.code;
async function joinAs(p, username, code) {
  return p.evaluate(async ([u, pw, c]) => { const S = await import('./js/sync.js'); await S.createAccount({ username: u, password: pw, registerKey: '', inviteCode: c }); return S.syncState().accountId; }, [username, PW, code]);
}

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8805, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey, VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '25', MAX_DEVICES: '60' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();

  // Two friends join with invites (one phone each).
  const J = await openApp(browser, { name: 'Jake' });
  const Sa = await openApp(browser, { name: 'Sarah' });
  const jakeId = await joinAs(J.p, 'jake_r', await newInvite());
  const saraId = await joinAs(Sa.p, 'sarah.m', await newInvite());
  assert(!!jakeId && !!saraId, 'A0 two friends have accounts made from invites');
  await db.prepare('UPDATE accounts SET updated_at = ?2 WHERE id = ?1').bind(saraId, Date.now() - 74 * 86400000).run();
  const ownerAcct = (await raw('POST', '/api/account/create', { key: RKEY, body: { username: 'ownerx', authKey: Buffer.alloc(32, 1).toString('base64url'), recAuth: Buffer.alloc(32, 2).toString('base64url'), wrappedPw: Buffer.alloc(60, 3).toString('base64url'), wrappedRec: Buffer.alloc(60, 4).toString('base64url'), keyAuth: Buffer.alloc(32, 5).toString('base64url'), deviceName: 'x' } })).body;

  // ===== B: the owner's friend list =====
  const O = await openApp(browser, { rkey: RKEY, name: 'Owner' });
  // 1.32.0 (#132): the list needs a signed-in owner account (with the register key on this device).
  await O.p.evaluate(async ([pw, k]) => { const S = await import('./js/sync.js'); await S.createAccount({ username: 'owner_app', password: pw, registerKey: k }); }, [PW, RKEY]);
  await go(O.p, '#settings/account');
  await waitFor(async () => (await count(O.p, '#friends-block .friend-list li')) === 2);
  const names = await O.p.$$eval('#friends-block .friend-list li', (e) => e.map((x) => x.dataset.friend));
  // #138: the owner sees who has done the Security update (an unswitched account is kdf 1).
  await db.prepare('UPDATE accounts SET kdf = 1 WHERE id = ?1').bind(saraId).run();
  await go(O.p, '#settings/all'); await go(O.p, '#settings/account');
  await waitFor(async () => (await count(O.p, '#friends-block .friend-secu[data-secu="pending"]')) === 1);
  assert(await O.p.textContent('[data-friend="jake_r"] .friend-secu') === 'Security update: done' && await O.p.textContent('[data-friend="sarah.m"] .friend-secu') === 'Security update: not yet', 'B0 friends list: "Security update: done / not yet" (#138)');
  await db.prepare('UPDATE accounts SET kdf = 2 WHERE id = ?1').bind(saraId).run();
  assert(names.sort().join() === 'jake_r,sarah.m', 'B1 the friend list shows the invited accounts only (not the owner): ' + names);
  const sarahRow = await O.p.locator('#friends-block li[data-friend="sarah.m"]').textContent();
  const jakeRow = await O.p.locator('#friends-block li[data-friend="jake_r"]').textContent();
  assert(/Inactive/.test(sarahRow) && /74 days ago/.test(sarahRow) && !/Inactive/.test(jakeRow) && /Synced/.test(jakeRow) && /· .*\d/.test(jakeRow), 'B2 last sync, storage, and Inactive after 60 days: ' + sarahRow.slice(0, 80));
  assert((await O.p.locator('#friends-block').boundingBox()).y < (await O.p.locator('#acct-invite').boundingBox()).y, 'B3 the friend list sits above the invites');
  await O.p.screenshot({ path: process.env.SHOTS ? process.env.SHOTS + '/r4-friends.png' : '/dev/null' }).catch(() => {});

  // delete confirm: exact list, active warning only for the active account, no type-the-username step
  await db.prepare('INSERT INTO files (account_id, fid, upload, size, chunks, created_at) VALUES (?1, \'f1\', \'u1\', 2048, 1, 1)').bind(jakeId).run();
  await O.p.click('#friends-block li[data-friend="jake_r"] button:has-text("Delete account")');
  await waitFor(async () => /Delete jake_r.s account/.test(await sheetText(O.p)));
  const t = await sheetText(O.p);
  assert(/still using it/.test(t) && /sign-ins/.test(t) && /1 photo/.test(t) && /This can’t be undone/.test(t) && /tells them, once/.test(t), 'B4 the confirm lists what goes and warns that jake is still active: ' + t.slice(0, 160));
  assert(await count(O.p, '.sheet-root.open input') === 0, 'B5 no type-the-username step');
  await O.p.click('.sheet-root.open button:has-text("Cancel")'); await O.p.waitForTimeout(500);
  assert(!!(await db.prepare('SELECT 1 FROM accounts WHERE id = ?1').bind(jakeId).first()), 'B6 Cancel deletes nothing');
  await O.p.click('#friends-block li[data-friend="sarah.m"] button:has-text("Delete account")');
  await waitFor(async () => /Delete sarah.m.s account/.test(await sheetText(O.p)));
  assert(!/still using it/.test(await sheetText(O.p)) && await count(O.p, '#friend-active-warning') === 0, 'B7 an inactive account has no "still using it" warning');
  await O.p.click('.sheet-root.open button:has-text("Cancel")'); await O.p.waitForTimeout(400);
  // the owner's own account can never be deleted
  assert((await raw('DELETE', `/api/invites/friends/${ownerAcct.accountId}`, { key: RKEY })).status === 403, 'B8 the owner’s own account is refused by the server');

  // ===== C: delete jake; his phone tells him once =====
  await O.p.click('#friends-block li[data-friend="jake_r"] button:has-text("Delete account")');
  await waitFor(async () => /Delete jake_r.s account/.test(await sheetText(O.p)));
  await O.p.click('#friend-delete-confirm');
  await waitFor(async () => (await count(O.p, '#friends-block .friend-list li')) === 1);
  assert(!(await db.prepare('SELECT 1 FROM accounts WHERE id = ?1').bind(jakeId).first()) && (await db.prepare('SELECT COUNT(*) AS n FROM files WHERE account_id = ?1').bind(jakeId).first()).n === 0, 'C1 jake’s account and files are gone from the server, the list shows one friend');
  assert(await count(O.p, '#friends-block li[data-friend="sarah.m"]') === 1, 'C2 sarah is untouched');
  // jake's phone: his next sync gets ACCOUNT_REMOVED
  await J.p.evaluate(async () => { const S = await import('./js/sync.js'); await S.syncNow().catch(() => {}); });
  const shown = await waitFor(async () => /Your account was removed/.test(await sheetText(J.p)), 10000);
  assert(shown, 'C3 jake’s app shows the one-time notice');
  const txt = await sheetText(J.p);
  assert(/Everything on this phone is still here/.test(txt) && /Sync between devices: Off/.test(txt) && /Reminders with the app closed: Off/.test(txt) && /Reminders while the app is open: Still on/.test(txt), 'C4 notice: data stays, sync off, closed-app reminders off, local reminders on');
  const st = await J.p.evaluate(() => ({ sync: JSON.parse(localStorage.getItem('dailyTracker:sync') || '{}'), data: JSON.parse(localStorage.getItem('dailyTracker:data:p1')), idx: JSON.parse(localStorage.getItem('dailyTracker:profiles')), push: JSON.parse(localStorage.getItem('dailyTracker:push') || '{}') }));
  assert(!st.sync.token && !st.sync.accountId && st.data.tasks.length === 1 && st.data.tasks[0].title === 'Keep me' && st.idx.profiles.length === 1, 'C5 signed out, local data and profile are never wiped');
  assert(!st.push.on, 'C6 closed-app reminders are off');
  await J.p.click('#removed-ok'); await J.p.waitForTimeout(500);
  await J.p.reload(); await J.p.waitForTimeout(3000);
  assert(await count(J.p, '.sheet-root.open') === 0, 'C7 the notice is shown only once');
  // an old token gets the distinct answer, a made-up one does not
  const oldTok = (await db.prepare('SELECT token_hash FROM removed_sessions').all()).results.length;
  assert(oldTok >= 1, 'C8 the server remembers only token hashes of the removed account');
  // sign in as the removed user: the same error as a wrong password
  await go(J.p, '#settings/account');
  await J.p.click('.acct-panel button:text-is("Sign in")'); await J.p.waitForTimeout(500);
  await J.p.fill('.sheet-root.open [aria-label="Username"]', 'jake_r'); await J.p.fill('.sheet-root.open [aria-label="Password"]', PW);
  await J.p.click('.sheet-root.open .sheet-foot button:has-text("Sign in")');
  await waitFor(async () => (await count(J.p, '.sheet-root.open .form-error')) && (await J.p.locator('.sheet-root.open .form-error').textContent()).length > 0);
  const e1 = (await J.p.locator('.sheet-root.open .form-error').textContent()).trim();
  assert(/Wrong username or password/.test(e1) && await count(J.p, '#signin-own-server') === 1, 'D1 a removed user sees the generic error plus the own-server hint: ' + e1);
  await Sa.p.evaluate(() => { location.hash = '#settings/account'; }); await Sa.p.waitForTimeout(500);
  await J.p.fill('.sheet-root.open [aria-label="Username"]', 'sarah.m'); await J.p.fill('.sheet-root.open [aria-label="Password"]', 'wrong wrong wrong');
  await J.p.click('.sheet-root.open .sheet-foot button:has-text("Sign in")');
  await sleep(1500);
  const e2 = (await J.p.locator('.sheet-root.open .form-error').textContent()).trim();
  assert(e1 === e2, 'D2 unknown user and wrong password give the same error text');
  await J.p.click('#signin-own-server'); await J.p.waitForTimeout(600);
  assert((await J.p.evaluate(() => location.hash)) === '#settings/ownserver', 'D3 the hint opens the own-server walkthrough');

  // ===== E: Use your own server =====
  const G = await openApp(browser, { name: 'Walk', grant: true, rkey: 'old-server-register-key-9' });
  const sentKeys = [];
  G.p.on('request', (r) => { if (r.headers()['x-register-key']) sentKeys.push(r.url()); });
  await go(G.p, '#settings/advanced');
  await G.p.click('#own-server-open'); await G.p.waitForTimeout(500);
  assert((await G.p.evaluate(() => location.hash)) === '#settings/ownserver' && (await G.p.textContent('.page-title')) === 'Use your own server', 'E1 Advanced opens the walkthrough');
  assert(await count(G.p, '.own-steps > li') === 4, 'E2 four steps: back up, create server, connect, account + import');
  const dl = G.p.waitForEvent('download');
  await G.p.click('#own-backup');
  const d = await dl;
  assert(/^daily-tracker-backup-/.test(d.suggestedFilename()), 'E3 step 1 downloads the existing backup export');
  await G.p.waitForTimeout(500);
  assert(/Backup saved/.test(await G.p.textContent('.own-steps > li:first-child')), 'E4 the step shows when the backup was saved');
  await G.p.click('#own-copy'); await G.p.waitForTimeout(400);
  const prompt = await G.p.evaluate(() => navigator.clipboard.readText());
  const readme = fs.readFileSync(SERVER_DIR + '/README.md', 'utf8');
  const toml = fs.readFileSync(SERVER_DIR + '/wrangler.toml', 'utf8');
  const cmds = ['npm install', 'npx wrangler login', 'npm run setup-keys', 'npx wrangler d1 create daily-tracker-push', 'npm run db:init', 'npx wrangler deploy', 'npx wrangler secret put VAPID_PRIVATE_KEY', 'npx wrangler secret put REGISTER_KEY'];
  assert(cmds.every((c) => prompt.includes(c) && readme.includes(c)), 'E5 every command in the AI prompt exists in server/README.md: ' + cmds.filter((c) => !prompt.includes(c) || !readme.includes(c)));
  const vars = ['VAPID_PUBLIC_KEY', 'VAPID_SUBJECT', 'ALLOWED_ORIGINS', 'MAX_DEVICES', 'MAX_ACCOUNTS', 'database_id'];
  assert(vars.every((v) => prompt.includes(v) && toml.includes(v)), 'E6 every wrangler.toml setting the prompt names exists there: ' + vars.filter((v) => !prompt.includes(v) || !toml.includes(v)));
  assert(prompt.includes('http://localhost:8080') && /Cloudflare/.test(prompt) && /never (ask me to )?paste a secret/i.test(prompt) && /api\/health/.test(prompt), 'E7 the prompt names this app’s address, Cloudflare, keeps secrets out of the chat and checks /api/health');
  await G.p.fill('#own-url', 'https://my-own.example.workers.dev'); await G.p.fill('#own-key', vapid.publicKey);
  await G.p.click('#own-connect'); await G.p.waitForTimeout(600);
  const cfg = await G.p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:pushConfig')));
  assert(cfg.serverUrl === 'https://my-own.example.workers.dev' && cfg.publicKey === vapid.publicKey, 'E8 Connect stores the server address and public key');
  assert(!cfg.registerKey && cfg.registerKeyT === undefined && cfg.registerKeyDev === undefined, 'E8b Connect drops the old register key completely (no key, no edit time): ' + JSON.stringify(cfg));
  assert(sentKeys.length === 0, 'E8c no request carried X-Register-Key after Connect');
  assert(await count(G.p, '#own-default') === 1 && await count(G.p, '#own-create') === 1 && await count(G.p, '#own-import') === 1, 'E9 step 4 has Create account + Import backup; a way back exists');
  await G.p.click('#own-create'); await G.p.waitForTimeout(500);
  assert(/Create account/.test(await sheetText(G.p)) && await count(G.p, '.sheet-root.open [aria-label="Register key"]') === 1, 'E10 Create account asks for the server’s register key');
  await G.p.keyboard.press('Escape'); await G.p.waitForTimeout(500);
  await G.p.click('#own-default'); await G.p.waitForTimeout(500);
  await G.p.click('.sheet-root.open button:has-text("Go back")'); await G.p.waitForTimeout(700);
  const cfg2 = await G.p.evaluate(() => localStorage.getItem('dailyTracker:pushConfig'));
  assert(!cfg2 || (!/my-own/.test(cfg2) && !/registerKey/.test(cfg2)), 'E11 Go back to the default server clears the override');

  // household is gone from the server list too
  assert(!fs.existsSync(__ROOT + '/tests/t56.js') && !fs.existsSync(__ROOT + '/tests/household-server.js'), 'F1 household tests removed');
  assert(errs.length === 0, 'no console errors: ' + errs.slice(0, 5).join(' | '));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed: ' + (e.stack || e)); process.exit(1); });
