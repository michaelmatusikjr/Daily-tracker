const __ROOT = require('path').resolve(__dirname, '..');
// 2.7.6 (BACKLOG #189): household notices keep reaching a phone. Real Worker in Miniflare (port 8854). Covers: the phone's
// push device is tied to the account on app start; signing in again with a password keeps the tie (the 2.7.5 bug: the old
// session's logout sent this phone's deviceId and untied it); a refused tie shows a warning in Settings › Notifications and
// Fix it ties it again; owners see "No phone set up for notices yet" for people with no recent device.
const { chromium } = require('playwright');
const fs = require('fs');
const crypto = require('crypto');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8854';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const data = () => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: true, timeFormat: '24' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [] });

async function openApp(browser, pid, name) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: 'light', deviceScaleFactor: 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript(([api, rkey, pid, name, d]) => {
    if (localStorage.getItem('dailyTracker:pushConfig')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: pid, profiles: [{ id: pid, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:' + pid, JSON.stringify(d));
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ serverUrl: api, publicKey: 'BTestPublicKeyForNoticeLink', registerKey: rkey }));
  }, [API, RKEY, pid, name, data()]);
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
  const S = await import('./js/sync.js'); const HH = await import('./js/household.js'); const N = await import('./js/noticeLink.js');
  try { return await new Function('S', 'H', 'N', 'a', 'return (async () => {' + s + '})()')(S, HH, N, a); } catch (e) { return { err: e.message, code: e.code || null }; }
}, [src, arg]);
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(500));
const text = (p, sel = 'main') => p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ')).catch(() => '');

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8854, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  const syncAll = async (...pages) => { for (let i = 0; i < 3; i++) for (const p of pages) await syncNow(p); };

  // ===== Setup: owner O, members M and P =====
  const O = await openApp(browser, 'po', 'Olive'), M = await openApp(browser, 'pm', 'Max'), P = await openApp(browser, 'pp', 'Pat');
  for (const [X, u, pid] of [[O, 'nlowner', 'po'], [M, 'nlmember', 'pm'], [P, 'nlpartner', 'pp']]) {
    await H(X.p, `await S.createAccount({ username: '${u}', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['${pid}']); await S.syncNow(); await S.syncNow();`);
  }
  const mid = (await lsJSON(M.p, 'dailyTracker:sync')).accountId, pid_ = (await lsJSON(P.p, 'dailyTracker:sync')).accountId;
  await H(O.p, `return H.createHousehold({ name: 'Notices' });`);
  await syncAll(O.p);
  for (const [X, nm] of [[M, 'Max'], [P, 'Pat']]) {
    const inv = await H(O.p, `return H.makeInvite({ name: '${nm}', role: 'member' });`);
    await H(X.p, `return H.acceptInvite(a);`, inv.link);
    await syncAll(O.p);
    await H(O.p, `return H.refresh();`);
    await H(O.p, `return H.confirmJoin(a);`, inv.id);
    await syncAll(X.p, O.p, X.p);
  }
  await syncAll(O.p, M.p, P.p, O.p);

  // ===== M's phone: a register-key push device (like an iPhone), tied on app start =====
  const sub = { endpoint: `https://web.push.apple.com/t119-${crypto.randomBytes(4).toString('hex')}`, keys: { p256dh: Buffer.from(crypto.createECDH('prime256v1').generateKeys()).toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } };
  const reg = await (await fetch(API + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Register-Key': RKEY, Origin: 'http://localhost:8080' }, body: JSON.stringify({ subscription: sub }) })).json();
  assert(reg.deviceId && reg.token, 'L0 a register-key device: ' + JSON.stringify(Object.keys(reg)));
  await M.p.evaluate(([r, api, ep]) => localStorage.setItem('dailyTracker:push', JSON.stringify({ on: true, deviceId: r.deviceId, token: r.token, endpoint: ep, serverUrl: api, lastOk: Date.now(), pending: false })), [reg, API, sub.endpoint]);
  const ties = async () => (await db.prepare('SELECT account_id FROM household_devices WHERE device_id = ?1').bind(reg.deviceId).all()).results.map((r) => r.account_id);
  await M.p.reload(); await M.p.waitForTimeout(500);
  await syncNow(M.p);
  assert(await waitFor(async () => (await ties()).includes(mid), 15000), 'L1 app start ties the phone to the account: ' + JSON.stringify(await ties()));

  // ===== Signing in again with a password keeps the tie =====
  const before = (await lsJSON(M.p, 'dailyTracker:sync')).token;
  const re = await H(M.p, `return S.signIn({ username: S.syncState().username, password: '${PW}' });`);
  assert(!re?.err, 'L2 sign in again with the password: ' + JSON.stringify(re));
  const after = (await lsJSON(M.p, 'dailyTracker:sync')).token;
  assert(after && after !== before, 'L3 a new session');
  await sleep(1500);
  const oldGone = await waitFor(async () => !(await db.prepare('SELECT 1 x FROM sessions WHERE account_id = ?1 AND token_hash = ?2').bind(mid, crypto.createHash('sha256').update(before).digest('hex')).first()), 8000);
  assert(oldGone, 'L4 the old session is signed out');
  assert((await ties()).includes(mid), 'L5 the phone is still tied after signing in again: ' + JSON.stringify(await ties()));
  await syncNow(M.p); await sleep(1500);
  assert((await ties()).includes(mid), 'L6 and still after the next sync');

  // ===== A refused tie: warning in Settings › Notifications, Fix it ties it again =====
  const row = await db.prepare('SELECT * FROM devices WHERE id = ?1').bind(reg.deviceId).first();
  await db.prepare('DELETE FROM household_devices WHERE device_id = ?1').bind(reg.deviceId).run();
  await db.prepare('DELETE FROM devices WHERE id = ?1').bind(reg.deviceId).run();
  const failed = await H(M.p, `return N.link(a, { force: true });`, mid);
  assert(failed === false && (await lsJSON(M.p, 'dailyTracker:watchDeviceErr'))?.code === 'UNKNOWN_DEVICE', 'W1 the refused tie is noted: ' + JSON.stringify(await lsJSON(M.p, 'dailyTracker:watchDeviceErr')));
  await go(M.p, '#settings/reminders');
  const warn = await waitFor(async () => /This phone isn’t getting household notices/.test(await text(M.p)), 8000);
  assert(warn, 'W2 Settings › Reminders warns: ' + (await text(M.p)).slice(0, 300));
  assert(await M.p.locator('#notice-link-fix').isVisible(), 'W3 with a Fix it button');
  // The phone comes back on the server (the push service still has it); Fix it re-sends the tie.
  await db.prepare('INSERT INTO devices (id, token_hash, endpoint, p256dh, auth, tz, created_at, updated_at, last_seen, account_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)')
    .bind(row.id, row.token_hash, row.endpoint, row.p256dh, row.auth, row.tz, row.created_at, row.updated_at, Date.now(), row.account_id).run();
  await M.p.locator('#notice-link-fix').click();
  assert(await waitFor(async () => (await ties()).includes(mid), 8000), 'W4 Fix it ties the phone again');
  assert(await waitFor(async () => !/This phone isn’t getting household notices/.test(await text(M.p)), 8000), 'W5 the warning goes away');

  // ===== Owners see who has no phone set up for notices =====
  await go(O.p, '#settings/household');
  const people = async () => O.p.locator('.hh-person-line').evaluateAll((els) => els.map((e) => ({ id: e.dataset.id, warn: !!e.querySelector('.hh-nodevice') })));
  const ppl = await waitFor(async () => { const v = await people(); return v.some((x) => x.warn) && v; }, 10000);
  assert(ppl && ppl.find((x) => x.id === pid_)?.warn, 'N1 Pat (no device) gets the note: ' + JSON.stringify(ppl));
  assert(ppl && !ppl.find((x) => x.id === mid)?.warn, 'N2 Max (phone tied) gets none');
  assert(/No phone set up for notices yet/.test(await text(O.p)), 'N3 the note text');
  await go(M.p, '#settings/household');
  assert(!/No phone set up for notices yet/.test(await text(M.p)), 'N4 members see no such note');

  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + (e.stack || e)); process.exit(1); });
