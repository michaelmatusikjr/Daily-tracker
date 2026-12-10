const __ROOT = require('path').resolve(__dirname, '..');
// Display name + handle (#150, server 1.10.0). Real Worker in Miniflare (port 8852). Owner O and member M in one household.
// Covers: the Name row in Settings › Account (Not set · Add → saved, Change, cleared again), the account summary with
// "@username" under the name, validation errors, the name in another member's People list with the @handle, sign-in
// still by the lowercase username only, and an older server (no displayNameApi, no displayName in answers) hides the row.
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8852';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const SHOTS = process.env.SHOT_DIR || '';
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
const syncNow = (p) => p.evaluate(async () => (await import('./js/sync.js')).syncNow());
const waitFor = async (fn, ms = 10000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => false); if (v) return v; await sleep(200); } return v; };
const H = (p, src, arg) => p.evaluate(async ([s, a]) => {
  const S = await import('./js/sync.js'); const HH = await import('./js/household.js'); const T = await import('./js/store.js');
  try { return await new Function('S', 'H', 'T', 'a', 'return (async () => {' + s + '})()')(S, HH, T, a); } catch (e) { return { err: e.message, code: e.code || null }; }
}, [src, arg]);
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(300));
const text = (p, sel = 'main') => p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ')).catch(() => '');
const hasText = (p, re, sel = 'main') => waitFor(async () => re.test(await text(p, sel)), 10000);
const dlg = (p) => text(p, '.sheet-root.open .sheet');
const clickDlg = async (p, label) => { const b = p.locator(`.sheet-root.open button:text-is("${label}")`).last(); await b.waitFor({ timeout: 8000 }); await b.click(); await p.waitForTimeout(250); };
const waitDlg = (p, re) => waitFor(async () => re.test(await dlg(p)), 10000);
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };
const refresh = (p) => H(p, `return H.refresh();`);

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8852, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();

  const O = await openApp(browser, { profiles: [['po', 'Olive', data({ tasks: [task('o1', 'owner task')] })]] });
  const M = await openApp(browser, { profiles: [['pm', 'Max', data({ tasks: [task('m1', 'homework')] })]] });
  for (const [X, u, pid] of [[O, 'hhowner', 'po'], [M, 'hhmember', 'pm']]) {
    await H(X.p, `await S.createAccount({ username: '${u}', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['${pid}']); await S.syncNow(); await S.ensureKeyPair(); await S.syncNow();`);
  }
  const syncAll = async (...ps) => { for (let i = 0; i < 2; i++) for (const p of ps) await syncNow(p); };
  await H(O.p, `return H.ready();`);
  await H(O.p, `return H.createHousehold({ name: 'Smiths' });`);
  const inv = await H(O.p, `return H.makeInvite({ name: 'Max', role: 'member' });`);
  await H(M.p, `return H.acceptInvite(a);`, inv.link);
  await syncAll(O.p);
  await H(O.p, `return H.refresh();`);
  const cf = await H(O.p, `return H.confirmJoin(a);`, inv.id);
  assert(cf.people?.length === 2, 'setup: M is in the household');
  await syncAll(M.p, O.p, M.p);

  // ===== A: Settings › Account: the Name row =====
  assert((await H(M.p, `return S.displayNameApi();`)) === true, 'A0 the server advertises displayNameApi');
  await go(M.p, '#settings/account');
  await M.p.waitForSelector('#acct-name-btn', { timeout: 10000 }).catch(() => {});
  assert(await M.p.locator('#acct-name-btn').count() === 1 && /Max/.test(await text(M.p, '#acct-name')) && /Change/.test(await text(M.p, '#acct-name-btn')), 'A1 Name & picture row: the profile name (Max) and Change');
  const order = await M.p.evaluate(() => { const b = document.querySelector('#acct-name'), c = document.querySelector('#acct-signin-row'); return !!(b && c && !document.querySelector('.acct-head') && (b.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING)); });
  assert(order, 'A2 the Name row is on the main Account page, with nothing above it (#159), above Ways to sign in');
  await go(M.p, '#settings/account/signin');
  await M.p.waitForSelector('#acct-username', { timeout: 10000 });
  assert(await text(M.p, '#acct-username') === 'hhmember' && await M.p.locator('#acct-name-btn').count() === 0, 'A3 Ways to sign in keeps the Username row, no Name row');
  await go(M.p, '#settings/account');
  await M.p.waitForSelector('#acct-name-btn', { timeout: 10000 });
  await M.p.click('#acct-name-btn');
  await waitDlg(M.p, /household members see this name.*@hhmember.*still sign in with your username/i);
  await shot(M.p, 'a-name-sheet');
  await M.p.locator('.sheet-root.open #display-name-input').fill('  MickMatus02 ');
  await clickDlg(M.p, 'Save');
  assert(await hasText(M.p, /MickMatus02/, '#acct-name'), 'A4 saved: the row shows MickMatus02');
  assert(/Change/.test(await text(M.p, '#acct-name-btn')), 'A5 the button says Change');
  const row = await db.prepare("SELECT username, display_name FROM accounts WHERE username = 'hhmember'").first();
  assert(row && row.display_name === 'MickMatus02', 'A6 server: trimmed display_name stored, username unchanged (lowercase)');
  assert((await lsJSON(M.p, 'dailyTracker:sync')).displayName === 'MickMatus02', 'A7 state.displayName set');
  await go(M.p, '#settings/account');
  await M.p.waitForSelector('#acct-handle', { timeout: 8000 });
  assert(await text(M.p, '#acct-name') === 'MickMatus02' && await text(M.p, '#acct-handle') === '@hhmember', 'A8 profile row: name with @username under it');
  await shot(M.p, 'a-summary');

  // ===== B: validation =====
  const bad = [];
  for (const v of ['x'.repeat(41), 'a‮b', 'a​b', 'a\u0007b']) bad.push((await H(M.p, `try { await S.setDisplayName(a); return 'saved'; } catch (e) { return e.message; }`, v)));
  assert(bad.every((m) => m !== 'saved' && m.length > 3), 'B1 too long / bidi / zero-width / control are refused: ' + JSON.stringify(bad));
  assert((await db.prepare("SELECT display_name FROM accounts WHERE username = 'hhmember'").first()).display_name === 'MickMatus02', 'B2 a refused name changes nothing');

  // ===== C: another member sees it =====
  await syncAll(M.p, O.p);
  await H(O.p, `return H.refresh();`);
  const st = await H(O.p, `const s = H.status(); return { p: s.people.map((x) => ({ u: x.username, d: x.displayName })), n: s.canSeeMineNames };`);
  assert(st.p.some((x) => x.u === 'hhmember' && x.d === 'MickMatus02'), 'C1 status people carry displayName');
  await go(O.p, '#settings/household');
  await hasText(O.p, /People/);
  const rowText = await waitFor(async () => { const rows = await O.p.locator('.hh-person').allTextContents(); const r = rows.find((x) => /MickMatus02/.test(x)); return r ? r.replace(/\s+/g, ' ') : null; });
  assert(rowText && /MickMatus02/.test(rowText) && /@hhmember/.test(rowText) && /Member/.test(rowText), 'C2 People list shows MickMatus02 with @hhmember under it: ' + rowText);
  await shot(O.p, 'c-people');
  await go(M.p, '#settings/household');
  assert(await hasText(M.p, /These people can see your synced data: hhowner/), 'C3 a member with no display name sees the owner by username');

  // ===== D: sign-in is by username only =====
  const N = await openApp(browser, {});
  const bad2 = await H(N.p, `try { await S.signIn({ username: 'MickMatus02', password: a }); return 'ok'; } catch (e) { return e.message; }`, PW);
  assert(/Wrong username or password/.test(bad2), 'D1 the display name is not a login name: ' + bad2);
  const good = await H(N.p, `await S.signIn({ username: 'HHMember', password: a }); return { u: S.syncState().username, d: S.syncState().displayName };`, PW);
  assert(good.u === 'hhmember' && good.d === 'MickMatus02', 'D2 signing in with the username works and brings the display name: ' + JSON.stringify(good));

  // ===== E: clear =====
  await go(M.p, '#settings/account');
  await M.p.waitForSelector('#acct-name-btn', { timeout: 10000 });
  await M.p.click('#acct-name-btn');
  await waitDlg(M.p, /Name/);
  await M.p.locator('.sheet-root.open #display-name-input').fill('');
  await clickDlg(M.p, 'Save');
  assert((await text(M.p, '#acct-name')).length > 0 && !/MickMatus02 \(/.test(await text(M.p, '#acct-name')), 'E1 cleared: the row still shows the profile name');
  assert((await db.prepare("SELECT display_name FROM accounts WHERE username = 'hhmember'").first()).display_name === null, 'E2 server: NULL');
  await go(M.p, '#settings/account');
  assert(await text(M.p, '#acct-handle') === '@hhmember' && (await text(M.p, '#acct-name')).length > 0, 'E3 profile row: @username stays under the name');
  await syncAll(M.p, O.p);
  await H(O.p, `return H.refresh();`);
  await go(O.p, '#settings/household');
  const rowText2 = await waitFor(async () => { const rows = await O.p.locator('.hh-person').allTextContents(); const r = rows.find((x) => /hhmember/.test(x) && !/MickMatus02/.test(x)); return r ? r.replace(/\s+/g, ' ') : null; });
  assert(rowText2 && /Max/.test(rowText2) && /@hhmember/.test(rowText2) && !/MickMatus02/.test(rowText2), 'E4 (#167) O sees the invite name with @hhmember under it again: ' + rowText2);
  // Set again for the next part (the toast text names it)
  await H(M.p, `return S.setDisplayName('Max M');`);

  // ===== G: an impostor with the same display name: the confirm row shows their own @handle =====
  const P = await openApp(browser, { profiles: [['pp', 'Pat', data()]] });
  await H(P.p, `await S.createAccount({ username: 'hhimpostor', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['pp']); await S.syncNow(); await S.ensureKeyPair(); await S.syncNow(); return S.setDisplayName('Max M');`);
  const inv2 = await H(O.p, `return H.makeInvite({ name: 'Pat', role: 'member' });`);
  await H(P.p, `return H.acceptInvite(a);`, inv2.link);
  await syncAll(O.p, P.p);
  await H(O.p, `return H.refresh();`);
  await go(O.p, '#settings/household');
  const wt = await waitFor(async () => { const t = await text(O.p, '.hh-waiting'); return /accepted/.test(t) ? t : null; });
  assert(/Max M \(@hhimpostor\) accepted the invite/.test(wt || ''), 'G1 the waiting row names the display name and the @handle: ' + wt);
  const wst = await H(O.p, `return H.status().waiting.map((w) => H.withHandle(w));`);
  assert(wst[0] === 'Max M (@hhimpostor)', 'G2 withHandle(waiting): ' + JSON.stringify(wst));
  assert((await H(O.p, `return [H.withHandle({ username: 'a1b', displayName: 'a1b' }), H.withHandle({ username: 'a1b' })].join('|');`)) === 'a1b|a1b', 'G3 withHandle: plain username when no different display name');
  const inv3 = await H(O.p, `return H.status().people.find((p) => p.username === 'hhmember').displayName;`);
  assert(inv3 === 'Max M', 'G4 member carries displayName');
  // client-side blank-lookalike validation (same as the server)
  const blanks = [];
  for (const v of ['\u3164', 'a\u2800b', 'a\uFE0Fb', '...', 'a' + '\u0301'.repeat(6), '\u{1F600}']) blanks.push(await H(M.p, `try { await S.setDisplayName(a); return 'saved'; } catch (e) { return e.message; }`, v));
  assert(blanks.every((m) => m !== 'saved'), 'G5 blank-lookalikes, no letters and many marks refused client-side: ' + JSON.stringify(blanks));
  assert((await H(M.p, `return S.setDisplayName(a);`, 'a' + '\u{1F600}'.repeat(39))) !== null, 'G6 40 code points with emoji are fine');
  await H(M.p, `return S.setDisplayName('Max M');`);

  // ===== F: an older server: Name & picture stays =====
  await M.p.route(API + '/api/health', async (r) => { const res = await r.fetch(); const j = await res.json(); delete j.displayNameApi; await r.fulfill({ response: res, json: j }); });
  await M.p.route(API + '/api/account', async (r) => { if (r.request().method() !== 'GET') return r.continue(); const res = await r.fetch(); const j = await res.json(); delete j.displayName; await r.fulfill({ response: res, json: j }); });
  await M.p.reload(); await M.p.waitForTimeout(1200);
  await go(M.p, '#settings/account');
  await M.p.waitForSelector('#acct-signin-row', { timeout: 10000 });
  await M.p.waitForTimeout(1500);
  assert(await M.p.locator('#acct-name-btn').count() === 1 && await M.p.locator('#acct-signin-row').count() === 1, 'F1 older server: Name & picture still there (local), nothing breaks');
  assert((await H(M.p, `return S.displayNameApi();`)) === false, 'F2 displayNameApi() is false');

  assert(errs.length === 0, 'no page errors: ' + errs.join(' | ').slice(0, 300));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed: ' + (e && e.stack || e)); process.exit(1); });
