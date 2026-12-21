const __ROOT = require('path').resolve(__dirname, '..');
// #169 (household changes): avatars (the person card and its fallbacks), the large "Assign to" rows, Follow (the "Followed by" field of
// a household task, the follow choice in the details, Follow habits / Follow tasks on the person page with Done / Past due / Both),
// household-task notifications ("<creator> assigned you <task>", reminders for Only / Everyone tasks, the Anyone past-due push to the
// assigned people and the following owners), the owner's view of another person's Today and other people's household items on the one Today list.
// Real Worker in Miniflare (port 8846) with fake push devices that decrypt what the Worker sends. Owners O and P, member M.
const { chromium } = require('playwright');
const crypto = require('crypto');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const req = require('module').createRequire(SERVER_DIR + '/package.json');
const webpush = req('web-push');
const ece = req(req.resolve('http_ece', { paths: [req.resolve('web-push')] }));
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8846';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = keyOf(new Date());
const b64u = (b) => Buffer.from(b).toString('base64url');
const vapid = webpush.generateVAPIDKeys();
const PHOTO = { type: 'photo', data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' };
const task = (id, title, extra = {}) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], createdAt: TODAY, order: 1, ...extra });
const habit = (id, name) => ({ id, name, color: '#6366f1', icon: '', goal: { type: 'check' }, schedule: { type: 'daily' }, createdAt: '2026-01-01', order: 1, archived: false });
const data = (o = {}, notifications = false) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications, timeFormat: '24' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });
const SW_SRC = fs.readFileSync(__ROOT + '/sw.js', 'utf8');

async function openApp(browser, { profiles = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: 'light', deviceScaleFactor: 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript(([profs, api, rkey]) => {
    if (localStorage.getItem('dailyTracker:pushConfig')) return;
    if (profs) {
      localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: profs[0][0], profiles: profs.map(([id, name, , av]) => ({ id, name, avatar: av || { type: 'emoji', emoji: '', color: '#6366f1' } })) }));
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
const syncNow = (p) => p.evaluate(async () => (await import('./js/sync.js')).syncNow());
const waitFor = async (fn, ms = 10000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => false); if (v) return v; await sleep(200); } return v; };
/** Run code in the page with S (sync), H (household), F (family), C (crypto), T (store), W (watch). */
const H = (p, src, arg) => p.evaluate(async ([s, a]) => {
  const S = await import('./js/sync.js'); const HH = await import('./js/household.js'); const F = await import('./js/family.js'); const C = await import('./js/syncCrypto.js'); const T = await import('./js/store.js'); const W = await import('./js/watch.js');
  try { return await new Function('S', 'H', 'F', 'C', 'T', 'W', 'a', 'return (async () => {' + s + '})()')(S, HH, F, C, T, W, a); } catch (e) { return { err: e.message, code: e.code || null }; }
}, [src, arg]);
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(400));
const text = (p, sel = 'main') => p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ')).catch(() => '');
const toastText = (p) => text(p, '#toasts');
const closeSheets = (p) => p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
const tabBtn = (p, name) => p.locator(`.hh-switch button[role="tab"]:text-is("${name}")`);
const showTab = async (p) => { await p.waitForTimeout(400); }; // one Today list since the tabs went
/** Run the REAL sw.js push handler in the page (its indexedDB is the page's: it reads the keys the app published). → shown notifications. */
const swPush = (p, payload) => p.evaluate(async ([src, payload]) => {
  const listeners = {}; const shown = [];
  const self = { location: new URL('./sw.js', location.href), registration: { scope: location.origin + '/', showNotification: async (title, opts) => { shown.push({ title, body: opts.body, tag: opts.tag, url: opts.data.url }); } }, clients: { matchAll: async () => [], openWindow: async () => {}, claim: async () => {} }, addEventListener: (t, fn) => { listeners[t] = fn; }, skipWaiting() {} };
  new Function('self', 'caches', 'fetch', 'Request', 'Response', src)(self, {}, () => {}, class {}, class {});
  let pr; listeners.push({ data: { json: () => payload, text: () => JSON.stringify(payload) }, waitUntil: (x) => { pr = x; } }); await pr;
  return shown;
}, [SW_SRC, payload]);

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const receivers = new Map();
  const pushed = [];
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8846, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey, VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
    outboundService: async (r) => {
      const body = Buffer.from(await r.arrayBuffer());
      const rc = receivers.get(r.url);
      let payload = null;
      try { payload = JSON.parse(ece.decrypt(body, { version: 'aes128gcm', privateKey: rc.ua, authSecret: rc.auth }).toString()); } catch { /* ignore */ }
      pushed.push({ who: rc?.who, payload });
      return new Response(null, { status: 201 });
    },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const addDevice = async (aid, name) => {
    const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
    const auth = crypto.randomBytes(16);
    const endpoint = `https://fcm.googleapis.com/fcm/send/${name}`;
    receivers.set(endpoint, { ua, auth, who: aid });
    await db.prepare('INSERT INTO devices (id, token_hash, endpoint, p256dh, auth, tz, created_at, updated_at, last_seen, account_id) VALUES (?1, ?2, ?3, ?4, ?5, \'UTC\', 1, 1, ?6, ?7)')
      .bind(name, 'x'.repeat(64), endpoint, b64u(ua.getPublicKey()), b64u(auth), Date.now(), aid).run();
  };
  const to = (aid, since = 0) => pushed.slice(since).filter((x) => x.who === aid);
  const browser = await chromium.launch();
  const syncAll = async (...pages) => { for (let i = 0; i < 3; i++) for (const p of pages) await syncNow(p); };

  // ===== Setup: O (owner, with a photo) owns a household; P is an owner too; M is a member =====
  const O = await openApp(browser, { profiles: [['po', 'Olive', data({ tasks: [task('o1', 'Owner chore')] }), PHOTO]] });
  const M = await openApp(browser, { profiles: [['pm', 'Max', data({ tasks: [task('m3', 'Sweep'), task('m5', 'Water plants')], habits: [habit('mh1', 'Max read')] }, true)]] });
  const P = await openApp(browser, { profiles: [['pp', 'Pat', data({ tasks: [task('p1', 'Pat chore')] })]] });
  for (const [X, u, pid] of [[O, 'hhowner', 'po'], [M, 'hhmember', 'pm'], [P, 'hhpartner', 'pp']]) {
    await H(X.p, `await S.createAccount({ username: '${u}', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['${pid}']); await S.syncNow(); await S.syncNow();`);
  }
  const oid = (await syncSt(O.p)).accountId, mid = (await syncSt(M.p)).accountId, pid_ = (await syncSt(P.p)).accountId;
  await H(O.p, `return H.createHousehold({ name: 'Smiths' });`);
  await syncAll(O.p);
  for (const [X, nm, role] of [[M, 'Max', 'member'], [P, 'Pat', 'owner']]) {
    const inv = await H(O.p, `return H.makeInvite({ name: '${nm}', role: '${role}' });`);
    await H(X.p, `return H.acceptInvite(a);`, inv.link);
    await syncAll(O.p);
    await H(O.p, `return H.refresh();`);
    await H(O.p, `return H.confirmJoin(a);`, inv.id);
    await syncAll(X.p, O.p, X.p);
  }
  await syncAll(O.p, M.p, P.p, O.p);
  for (const [aid, n] of [[oid, 'dev-owner'], [mid, 'dev-member'], [pid_, 'dev-partner']]) await addDevice(aid, n);
  assert((await H(O.p, `return H.status().household.role;`)) === 'owner' && (await H(P.p, `return H.status().household.role;`)) === 'owner' && (await H(M.p, `return H.status().household.role;`)) === 'member', 'S0 O and P are owners, M is a member');
  assert(await waitFor(async () => (await H(O.p, `return W.available();`)) === true && (await H(M.p, `return W.available();`)) === true && (await H(P.p, `return W.available();`)) === true, 15000), 'S1 Watch / household push are available on all three');

  // ===== #2 avatars =====
  assert(await waitFor(async () => (await H(O.p, `return F.personOf('${oid}')?.avatar?.type;`)) === 'photo', 15000), 'A1 O\'s own photo is in the household model (the person card)');
  await syncAll(O.p, M.p, P.p);
  assert((await H(M.p, `return F.personOf('${oid}')?.avatar?.type;`)) === 'photo' && (await H(P.p, `return F.personOf('${oid}')?.avatar?.type;`)) === 'photo', 'A2 the other people see O\'s photo too');
  assert((await H(O.p, `return H.ownAvatar()?.type;`)) === 'photo', 'A3 the avatar for the card is the account\'s synced profile\'s photo');
  await go(O.p, '#settings/household');
  assert(await waitFor(async () => (await O.p.locator(`.hh-person[data-aid="${oid}"] .avatar.photo`).count()) === 1), 'A4 Settings › Household shows the user\'s own photo');

  // ===== #4 Assign to: large rows =====
  await go(O.p, '#today');
  await O.p.evaluate(async () => { (await import('./js/forms.js')).openTaskForm(null); });
  await O.p.waitForSelector('.sheet-root.open .assign-field');
  await O.p.click('.sheet-root.open [data-preset="other"]');
  const rowsInfo = await O.p.evaluate(() => [...document.querySelectorAll('.sheet-root.open .assign-row')].map((r) => ({ aid: r.dataset.aid, role: r.getAttribute('role'), checked: r.getAttribute('aria-checked'), h: Math.round(r.getBoundingClientRect().height), circle: !!r.querySelector('.habit-check'), avatar: !!r.querySelector('.avatar'), box: !!r.querySelector('input[type=checkbox]') })));
  assert(rowsInfo.length === 3 && rowsInfo.every((r) => r.role === 'checkbox' && r.circle && r.avatar && !r.box && r.h >= 56), 'B1 Assign to rows are large rows with an avatar and a round check circle, no small checkbox: ' + JSON.stringify(rowsInfo[0]));
  assert(rowsInfo[0].aid === oid && rowsInfo[0].checked === 'false' && rowsInfo[1].checked === 'false', 'B2 Someone else: the current user first, nobody ticked yet');
  assert(await O.p.locator('.sheet-root.open .followers-field').isHidden(), 'B3 no "Followed by" while it is just you');
  await O.p.locator(`.sheet-root.open .assign-row[data-aid="${mid}"] .assign-name`).click();
  assert((await O.p.getAttribute(`.sheet-root.open .assign-row[data-aid="${mid}"]`, 'aria-checked')) === 'true' && await O.p.locator('.sheet-root.open .assign-switches').isVisible(), 'B4 tapping anywhere on the row selects it (the name), with the switches under the list');
  await O.p.locator(`.sheet-root.open .assign-row[data-aid="${mid}"]`).click();
  assert((await O.p.getAttribute(`.sheet-root.open .assign-row[data-aid="${mid}"]`, 'aria-checked')) === 'false', 'B5 tapping again unticks');
  await O.p.locator(`.sheet-root.open .assign-row[data-aid="${mid}"]`).click();
  await O.p.locator(`.sheet-root.open .assign-row[data-aid="${oid}"]`).focus(); await O.p.keyboard.press('Space');
  assert((await O.p.getAttribute(`.sheet-root.open .assign-row[data-aid="${oid}"]`, 'aria-checked')) === 'true', 'B6 the keyboard (Space) toggles a row too');
  await O.p.click('.sheet-root.open #assign-each'); // everyone gets their own

  // ===== #3 Followed by (the task form) =====
  const fol = await O.p.evaluate(() => [...document.querySelectorAll('.sheet-root.open .followers-field input[type=checkbox]')].map((i) => ({ aid: i.dataset.aid, on: i.checked })));
  assert(fol.length === 2 && fol.every((f) => f.on) && fol.some((f) => f.aid === oid) && fol.some((f) => f.aid === pid_) && !fol.some((f) => f.aid === mid), 'C1 "Followed by" lists the owners (not the member), all checked by default: ' + JSON.stringify(fol));
  await O.p.locator('.sheet-root.open input[placeholder^="What do you need"]').fill('Walk dogs');
  await O.p.locator('.sheet-root.open #task-time').fill('23:58');
  await O.p.locator(`.sheet-root.open .followers-field input[data-aid="${oid}"]`).setChecked(false); // the creator doesn't follow it
  await O.p.locator(`.sheet-root.open .followers-field input[data-aid="${pid_}"]`).setChecked(true); // and picks the other owner on purpose
  assert(JSON.stringify(await O.p.evaluate(() => [...document.querySelectorAll('.sheet-root.open .followers-field input:checked')].map((i) => i.dataset.aid))) === JSON.stringify([pid_]), 'C1a only the other owner is checked now');
  await O.p.locator('.sheet-root.open button', { hasText: /^Add task$/ }).click(); await O.p.waitForTimeout(600);
  await syncAll(O.p, M.p, P.p, O.p);
  const dogs = await H(O.p, `const e = F.dayEntries('${TODAY}'); const x = [...e.mine, ...e.group].find((y) => y.item.title === 'Walk dogs'); return x ? { id: x.id, mode: x.mode, who: x.who, followers: x.followers } : null;`);
  assert(dogs && dogs.mode === 'everyone' && dogs.who.length === 2 && JSON.stringify(dogs.followers) === JSON.stringify([pid_]), 'C2 the household task carries its followers: ' + JSON.stringify(dogs));
  assert(await waitFor(async () => (await H(P.p, `return JSON.stringify(F.itemById('${dogs.id}')?.followers);`)) === JSON.stringify([pid_]), 15000), 'C3 the followers reached the other owner\'s device');
  assert((await H(P.p, `return F.following(F.itemById('${dogs.id}'));`)) === true && (await H(O.p, `return F.following(F.itemById('${dogs.id}'));`)) === false, 'C4 P follows it by default, the creator who unchecked herself does not');
  // The details card: P unfollows, O follows.
  const openDetails = async (X, id) => { await H(X.p, `const m = await import('./js/householdTab.js'); return await m.openHhLink(W.familyItemLink(a, '${TODAY}'));`, id); await X.p.waitForSelector('.family-details'); };
  await openDetails(P, dogs.id);
  assert((await P.p.getAttribute('#fd-follow-switch', 'aria-checked')) === 'true', 'C5 the details card shows Follow on for P');
  assert((await P.p.locator('.family-details .fd-done-row[data-done="false"]').count()) === 2 && /Who’s done it/.test(await P.p.textContent('.family-details')), 'C5b everyone-does-it: each person listed, not yet done');
  await P.p.click('#fd-follow-switch'); await P.p.waitForTimeout(300);
  assert((await P.p.getAttribute('#fd-follow-switch', 'aria-checked')) === 'false' && (await H(P.p, `return F.following(F.itemById('${dogs.id}'));`)) === false, 'C6 unfollowing in the details is stored as P\'s own choice');
  assert(JSON.stringify((await H(P.p, `return S.getHhPrefs().follow;`))) === JSON.stringify([{ t: 'f', id: dogs.id, on: false }]), 'C7 as the private record acct/hh/follow');
  await closeSheets(P.p);
  await openDetails(O, dogs.id);
  await O.p.click('#fd-follow-switch'); // opens the Done / Past due / Both sheet
  await O.p.waitForSelector('#hh-watch-save'); await O.p.locator('.hh-kind-row[data-kind="done"] input').check(); await O.p.click('#hh-watch-save'); await O.p.waitForTimeout(400);
  assert((await H(O.p, `return JSON.stringify(S.getHhPrefs().follow);`)) === JSON.stringify([{ t: 'f', id: dogs.id, on: true, kinds: ['done'] }]) && (await H(O.p, `return F.following(F.itemById('${dogs.id}'));`)) === true, 'C8 O follows it from the details with "Done"');
  await closeSheets(O.p);

  // ===== #3 Follow habits / Follow tasks on the person page =====
  await go(O.p, '#settings/household/' + encodeURIComponent(mid)); await O.p.waitForSelector('#hh-follow-habit');
  assert(await O.p.locator('#hh-follow-habit').count() === 1 && await O.p.locator('#hh-follow-task').count() === 1, 'D1 the person page has Follow habits and Follow tasks');
  await O.p.click('#hh-follow-habit'); await O.p.waitForSelector('#hh-watch-save');
  await O.p.locator('.hh-kind-row[data-kind="done"] input').check(); await O.p.click('#hh-watch-save'); await O.p.waitForTimeout(500);
  let pw = await H(O.p, `return W.personWatch('${mid}');`);
  assert(pw && JSON.stringify(pw.by) === JSON.stringify({ habit: ['done'], task: null }), 'D2 Follow habits with Done only: ' + JSON.stringify(pw && pw.by));
  assert(/Done/.test(await text(O.p, '.hh-follow-row[data-what="habit"]')) && /Off/.test(await text(O.p, '.hh-follow-row[data-what="task"]')), 'D3 the rows say what they follow (Done / Off)');
  // Settings › Reminders (3.41.0, switch grid): a Done and a Late switch per row for household members and household tasks.
  await go(O.p, '#settings/reminders'); await O.p.waitForSelector(`#set-hh-members [data-aid="${mid}"]`);
  const swOf = (what, kind) => `#set-hh-members [data-aid="${mid}"] .rem-line[data-what="${what}"] .rem-sw[aria-label$="${kind}"]`;
  const isOn = (p, sel) => p.getAttribute(sel, 'aria-checked').then((v) => v === 'true');
  assert(await isOn(O.p, swOf('habit', 'done')) && !(await isOn(O.p, swOf('habit', 'late'))) && !(await isOn(O.p, swOf('task', 'done'))) && !(await isOn(O.p, swOf('task', 'late'))), 'D3a Household members: M\'s Habits Done switch is on, the rest off');
  assert(await O.p.locator('#set-my-reminders .set-title').innerText().then((t) => /my reminders/i.test(t)), 'D3a2 the My Reminders section');
  await O.p.click(swOf('task', 'done')); await O.p.waitForTimeout(600);
  await O.p.click(swOf('task', 'late')); await O.p.waitForTimeout(600);
  assert(JSON.stringify(await H(O.p, `return W.personBy(W.personWatch('${mid}'));`)) === JSON.stringify({ habit: ['done'], task: ['done', 'pastdue'] }), 'D3c Tasks Done and Late switched on are stored right from the Reminders page');
  // A task of M's followed one by one: turning Tasks' Done off asks whether it goes too.
  await H(O.p, `await W.toggleItem({ kind: 'task', aid: '${mid}', pid: 'pm', id: 'm3', title: 'Single one', personName: 'Max' }, ['done']);`);
  await O.p.evaluate(async () => (await import('./js/ctx.js')).ctx.rerender()); await O.p.waitForSelector(`#set-hh-members [data-aid="${mid}"] .rem-single`);
  assert(await O.p.locator(`#set-hh-members [data-aid="${mid}"] .rem-single`).count() === 1, 'D3d the single follow is shown under M');
  await O.p.click(swOf('task', 'done'));
  await O.p.waitForSelector('.sheet-root.open button:has-text("Remove them too")');
  await O.p.click('.sheet-root.open button:has-text("Remove them too")'); await O.p.waitForTimeout(600);
  await O.p.click(swOf('task', 'late')); await O.p.waitForTimeout(600);
  assert((await H(O.p, `return W.personBy(W.personWatch('${mid}')).task;`)) === null && (await H(O.p, `return W.watchList().filter((w) => w.scope === 'item' && w.src?.t === 'p').length;`)) === 0, 'D3e Tasks off, and the task followed one by one removed too (asked first)');
  const itemSw = (p, kind) => `#set-hh-items [data-item="${dogs.id}"] .rem-sw[aria-label$="${kind}"]`;
  assert(await O.p.locator(`#set-hh-items [data-item="${dogs.id}"]`).count() === 1 && await isOn(O.p, itemSw(O.p, 'done')), 'D3f Household tasks lists Walk dogs with Done on');
  assert(/^(Daily|Weekly|Monthly|Every few days|One-time) · \d+$/.test(await O.p.locator(`#set-hh-items .rem-group:has([data-item="${dogs.id}"]) .rem-group-head`).textContent().then((t) => t.trim()).catch(() => '')), 'D3f2 it sits under a group heading with a count');
  await go(P.p, '#settings/reminders'); await P.p.waitForSelector(`#set-hh-items [data-item="${dogs.id}"]`);
  assert(!(await isOn(P.p, itemSw(P.p, 'done'))), 'D3g P unfollowed it: listed with Done off');
  await O.p.click(`#set-hh-items [data-item="${dogs.id}"] .rem-item-text`); await O.p.waitForSelector('#fd-follow-switch');
  assert((await O.p.getAttribute('#fd-follow-switch', 'aria-checked')) === 'true', 'D3h "Open task" opens its details');
  await closeSheets(O.p);
  assert(await waitFor(async () => (await db.prepare('SELECT COUNT(*) n FROM watches WHERE watcher = ?1 AND scope = \'person\'').bind(oid).first()).n === 1, 15000), 'D4 a person entry for the habits reached the server (opaque tag)');
  const b0 = pushed.length;
  await H(M.p, `const A = await import('./js/actions.js'); A.toggleTask('m3', '${TODAY}');`);
  await sleep(2500);
  assert(to(oid, b0).length === 0, 'D5 a task done by M doesn\'t notify O (only habits are followed)');
  await H(M.p, `const A = await import('./js/actions.js'); A.toggleHabitDay('mh1', '${TODAY}');`);
  assert(await waitFor(async () => to(oid, b0).length === 1, 15000), 'D6 a habit done by M notifies O');
  let sh = await swPush(O.p, to(oid, b0)[0].payload);
  assert(sh.length === 1 && sh[0].title === '✓ Max read' && sh[0].body === 'Completed by Max', 'D7 the notification reads "✓ Max read": ' + JSON.stringify(sh[0]));
  await go(O.p, '#settings/household/' + encodeURIComponent(mid)); await O.p.waitForSelector('#hh-follow-task');
  await O.p.click('#hh-follow-task'); await O.p.waitForSelector('#hh-watch-save'); await O.p.click('#hh-watch-save'); await O.p.waitForTimeout(500); // Both
  pw = await H(O.p, `return W.personWatch('${mid}');`);
  assert(pw && pw.by.task.length === 2 && pw.by.habit.join() === 'done', 'D8 Follow tasks with Both: ' + JSON.stringify(pw && pw.by));
  await sleep(1500);
  const b1 = pushed.length;
  await H(M.p, `const A = await import('./js/actions.js'); A.toggleTask('m5', '${TODAY}');`);
  assert(await waitFor(async () => to(oid, b1).length === 1, 15000), 'D9 now a task done by M notifies O');
  await go(O.p, '#settings/household/' + encodeURIComponent(mid)); await O.p.waitForSelector('#hh-follow-task');
  await O.p.click('#hh-follow-task'); await O.p.waitForTimeout(500);
  assert((await H(O.p, `return JSON.stringify(W.personBy(W.personWatch('${mid}')));`)) === JSON.stringify({ habit: ['done'], task: null }), 'D10 turning Follow tasks off keeps the habits');
  await go(O.p, '#settings/household/' + encodeURIComponent(pid_)); await O.p.waitForTimeout(300);
  assert(await O.p.locator('#hh-follow-habit').count() === 1, 'D11 the other owner\'s page has them too');
  await go(O.p, '#settings/household');
  await H(O.p, `await W.setPersonFollow('${mid}', 'hhmember', 'habit', null);`);
  assert(await H(O.p, `return W.personWatch('${mid}');`) === null, 'D12 both off → the watch is gone');

  // ===== #8 (a) "<creator> assigned you <task>" =====
  const items = {};
  const mkItem = async (X, title, who, mode, extra = '') => H(X.p, `return await F.saveItem({ kind: 'task', data: { title: '${title}', date: '${TODAY}', time: ${extra.includes('notime') ? 'null' : "'23:59'"}, recur: { type: '${extra.includes('daily') ? 'daily' : 'none'}' } }, who: [${who.map((x) => `'${x}'`).join(',')}], mode: '${mode}' });`);
  const c0 = pushed.length;
  items.garden = await mkItem(O, 'Water garden', [mid], 'only', 'daily');
  assert(await waitFor(async () => to(mid, c0).length === 1, 20000), 'E1 M got a push when O assigned an Only task');
  assert(to(oid, c0).length === 0 && to(pid_, c0).length === 0, 'E2 not the creator, not a bystander');
  sh = await swPush(M.p, to(mid, c0)[0].payload);
  assert(sh.length === 1 && sh[0].title === 'hhowner assigned you' && sh[0].body === 'Water garden' && new RegExp('#open/hhf/' + items.garden + '/today$').test(sh[0].url), 'E3 the real service worker shows "<creator> assigned you" / the task, opening the item: ' + JSON.stringify(sh[0]));
  await syncAll(M.p);
  const opened = await H(M.p, `const m = await import('./js/householdTab.js'); return await m.openHhLink(a);`, '#open/hhf/' + items.garden + '/today');
  assert(opened === null && await waitFor(async () => (await M.p.locator('.family-details').count()) === 1 && /Water garden/.test(await text(M.p, '.task-view-sheet'))), 'E4 tapping it opens the item\'s details card');
  await closeSheets(M.p);
  const c1 = pushed.length;
  await H(O.p, `const e = F.itemById('${items.garden}'); return await F.saveItem({ entry: e, kind: 'task', data: { ...e.item, notes: 'edited' }, who: e.who, mode: 'only' });`);
  await sleep(2500);
  assert(pushed.length === c1, 'E5 editing without adding anyone sends nothing');
  items.fish = await mkItem(O, 'Feed fish', [mid, pid_], 'anyone');
  await syncAll(O.p, M.p, P.p);
  assert(await waitFor(async () => to(mid, c1).length >= 1 && to(pid_, c1).length >= 1, 20000), 'E6 two people assigned: each is told');

  // #170: two items assigned to the same person in one go: ONE push each (own route, not batched)
  const f7 = pushed.length;
  await O.p.evaluate(() => { window.__tt = []; new MutationObserver(() => { const t = document.getElementById('toasts')?.textContent; if (t) window.__tt.push(t); }).observe(document.getElementById('toasts'), { childList: true, subtree: true, characterData: true }); });
  const f7r = await H(O.p, `return await Promise.all([F.saveItem({ kind: 'task', data: { title: 'Batch A', date: '${TODAY}', time: '23:59', recur: { type: 'none' } }, who: ['${pid_}'], mode: 'only' }), F.saveItem({ kind: 'task', data: { title: 'Batch B', date: '${TODAY}', time: '23:59', recur: { type: 'none' } }, who: ['${pid_}'], mode: 'only' })]);`);
  assert(await waitFor(async () => to(pid_, f7).length >= 2, 20000), 'E7 two items for one person → two pushes arrive (' + JSON.stringify(f7r) + ')');
  await sleep(2000);
  assert(to(pid_, f7).length === 2, 'E8 exactly one push per assignment (' + to(pid_, f7).length + ')');
  const f7s = (await Promise.all(to(pid_, f7).map((x) => swPush(P.p, x.payload)))).map((x) => x[0]);
  assert(f7s.every((x) => x && x.title === 'hhowner assigned you') && f7s.some((x) => x.body === 'Batch A') && f7s.some((x) => x.body === 'Batch B'), 'E9 each names its task: ' + JSON.stringify(f7s));
  for (const t of ['C', 'D', 'E', 'F']) await H(O.p, `await F.saveItem({ kind: 'task', data: { title: 'Batch ${t}', date: '${TODAY}', time: '23:59', recur: { type: 'none' } }, who: ['${pid_}'], mode: 'only' });`);
  assert(await waitFor(async () => to(pid_, f7).length >= 6, 25000), 'E10 no hourly cap of 3 like Nudge: all six assignments arrive (' + to(pid_, f7).length + ')');
  assert(!/Couldn’t notify/.test(JSON.stringify(await O.p.evaluate(() => window.__tt))), 'E11 no "Couldn’t notify" toast');

  // ===== #8 (b) reminders for Only / Everyone tasks =====
  const mRules = await M.p.evaluate(async () => (await import('./js/push.js')).buildRules().rules.filter((r) => r.id.startsWith('fam:')));
  const gr = mRules.find((r) => r.id === `fam:${items.garden}`);
  assert(gr && gr.time === '23:59' && gr.recur.type === 'daily' && /Water garden/.test(gr.body) && gr.url === `./#open/hhf/${items.garden}/{date}`, 'F1 M\'s reminder schedule has the Only task at its time: ' + JSON.stringify(gr && { time: gr.time, body: gr.body, url: gr.url }));
  assert(!mRules.some((r) => r.id === `fam:${items.fish}`), 'F2 an Anyone task has no time reminder');
  const oRules = await O.p.evaluate(async () => (await import('./js/push.js')).buildRules().rules.filter((r) => r.id.startsWith('fam:')));
  assert(oRules.length === 0, 'F3 nothing for a person whose notifications are off (and for tasks that aren\'t theirs)');
  const occ = await M.p.evaluate(async () => { const n = await import('./js/notify.js'); return n.reminderOccurrences(Date.now() - 86400000, Date.now() + 3 * 86400000).filter((o) => o.key.startsWith('fam:')).map((o) => o.key); });
  assert(occ.some((k) => k.startsWith(`fam:${items.garden}:`)) && !occ.some((k) => k.startsWith(`fam:${items.fish}:`)), 'F4 the in-app timers cover it too');
  await H(M.p, `const e = F.dayEntries('${TODAY}').mine.find((x) => x.id === '${items.garden}'); return await F.setCount(e, 1);`);
  const mRules2 = await M.p.evaluate(async () => (await import('./js/push.js')).buildRules().rules.filter((r) => r.id.startsWith('fam:')));
  assert(mRules2.find((r) => r.id === `fam:${items.garden}`)?.skipDates.includes(TODAY), 'F5 done today → skipped that day');

  // ===== #8 (c) Anyone tasks: past-due push to the assigned people and the following owners =====
  await syncAll(O.p, M.p, P.p, O.p);
  await H(O.p, `await W.sync({ force: true });`); await H(M.p, `await W.sync({ force: true });`); await H(P.p, `await W.sync({ force: true });`);
  const fishRows = async (aid) => (await db.prepare("SELECT * FROM watches WHERE watcher = ?1 AND kinds LIKE '%pastdue%' AND keyring LIKE 'hk:%'").bind(aid).all()).results;
  assert(await waitFor(async () => (await fishRows(oid)).length === 1 && (await fishRows(mid)).length === 1 && (await fishRows(pid_)).length === 1, 20000), 'G1 the assigned people (M, P) and the other owner (O) each have a past-due entry for the Anyone task');
  const gAll = JSON.stringify((await db.prepare('SELECT * FROM watches').all()).results);
  assert(!/Feed fish|hhmember|hhpartner/.test(gAll), 'G2 the server only sees opaque tags and ciphertext');
  const fr = (await fishRows(oid))[0];
  const g0 = pushed.length;
  await (await mf.getWorker()).scheduled({ scheduledTime: new Date(fr.next_at + 20000), cron: '* * * * *' });
  assert(await waitFor(async () => to(oid, g0).length >= 1 && to(mid, g0).length >= 1 && to(pid_, g0).length >= 1, 15000), 'G3 the cron sent the past-due push to O, M and P');
  for (const [X, aid] of [[O, oid], [M, mid], [P, pid_]]) {
    let s2 = [];
    for (const pl of to(aid, g0).map((x) => x.payload).filter((q) => q.hh && q.tag?.startsWith('hh:pd'))) { const r = await swPush(X.p, pl); if (r[0]?.title === '⏰ Feed fish') { s2 = r; break; } } // 2.4.0: Everyone items send their own per-person past-due pushes too
    assert(s2[0] && s2[0].title === '⏰ Feed fish' && s2[0].body === 'Feed fish has not been completed by Max and Pat' && s2[0].url.includes(`#open/hhf/${items.fish}/`), `G4 (${aid === oid ? 'O' : aid === mid ? 'M' : 'P'}) "<task> has not been completed by <assigned names>": ` + JSON.stringify(s2[0]));
  }
  // 3.22.0: the people who have to do it hear the moment it's past due, the following owners 15 minutes later
  const graceOf = async (aid) => JSON.parse((await fishRows(aid))[0].rule).graceMin;
  assert((await graceOf(mid)) === 0 && (await graceOf(pid_)) === 0 && (await graceOf(oid)) === 15, 'G4b assigned people at the due time, the owner 15 minutes later');
  const pastOf = async (X, id) => H(X.p, `const a = await W.autoEntries('${TODAY}', {}); return a.filter((x) => x.kinds.includes('pastdue') && x.plain?.url?.includes('${id}')).map((x) => x.rule.graceMin);`);
  assert(JSON.stringify(await pastOf(M, items.garden)) === '[]', 'G4c an Only task whose reminder fires at its time: no second notice for the assignee');
  items.dishes = await H(O.p, `return await F.saveItem({ kind: 'task', data: { title: 'Do dishes', date: '${TODAY}', time: '23:59', reminder: 10, recur: { type: 'none' } }, who: ['${mid}'], mode: 'only' });`);
  await syncAll(O.p, M.p);
  assert(await waitFor(async () => JSON.stringify(await pastOf(M, items.dishes)) === '[0]', 10000) && JSON.stringify(await pastOf(O, items.dishes)) === '[15]', 'G4d an Only task: the assignee at the due time, the following owner 15 minutes later');
  await H(M.p, `const e = F.dayEntries('${TODAY}').mine.find((x) => x.id === '${items.dishes}'); return await F.setCount(e, 1);`); // done, so G7 hears nothing for it
  await H(M.p, `await W.sync({ force: true });`);
  // Completed before the time: no push; unfollowed: none for that owner.
  items.cat = await mkItem(O, 'Feed cat', [mid, pid_], 'anyone');
  await syncAll(O.p, M.p, P.p, O.p);
  await H(O.p, `await W.sync({ force: true });`); await H(M.p, `await W.sync({ force: true });`); await H(P.p, `await W.sync({ force: true });`);
  assert(await waitFor(async () => (await fishRows(oid)).length === 2, 15000), 'G5 a second Anyone task adds an entry');
  await openDetails(O, items.cat);
  assert((await O.p.getAttribute('#fd-follow-switch', 'aria-checked')) === 'true', 'G6 an older-style item (no follower list) is followed by every owner (2.4.0)');
  await closeSheets(O.p);
  await H(P.p, `const e = F.dayEntries('${TODAY}').mine.find((x) => x.id === '${items.cat}'); return await F.setCount(e, 1);`);
  await H(P.p, `await W.sync({ force: true });`); await sleep(2000);
  const g1 = pushed.length;
  const next = (await db.prepare("SELECT MAX(next_at) m FROM watches WHERE watcher = ?1 AND kinds LIKE '%pastdue%' AND keyring LIKE 'hk:%'").bind(oid).first()).m;
  await (await mf.getWorker()).scheduled({ scheduledTime: new Date(next + 90000), cron: '* * * * *' });
  await sleep(1500);
  const lateCat = [oid, mid, pid_].flatMap((aid) => to(aid, g1)).filter((x) => x.payload?.hh);
  assert(lateCat.length === 0, 'G7 an Anyone task someone completed before it was due: no push to anyone (and none repeated for the other)');

  // F2: a follow choice decides the past-due push of an Anyone task
  const pastFor = async (X) => (await H(X.p, `const a = await W.autoEntries('${TODAY}', {}); return a.filter((x) => x.kinds.includes('pastdue') && x.plain?.title === '⏰ Feed fish').length;`));
  assert((await pastFor(O)) === 1 && (await pastFor(M)) === 1, 'I1 no follow choice: the owner and the assigned person get past due');
  for (const [X, nm] of [[O, 'owner'], [M, 'assigned']]) {
    await H(X.p, `W.followItem('${items.fish}', true, ['done']);`);
    assert((await pastFor(X)) === 0, `I2 (${nm}) following with Done only: no past-due entry`);
    await H(X.p, `W.followItem('${items.fish}', false);`);
    assert((await pastFor(X)) === 0, `I3 (${nm}) following turned off: no past-due entry`);
    await H(X.p, `W.followItem('${items.fish}', true, ['done', 'pastdue']);`);
    assert((await pastFor(X)) === 1, `I4 (${nm}) following with Past due: the entry is back`);
  }
  // F4: a watch whose household item is gone is dropped; the list is still sent
  await H(O.p, `S.setHhPref('watches', [...W.watchList(), { id: 'zzgone1', scope: 'item', ref: 'item/gone1', kr: 'hk:' + F.model().hid, src: { t: 'f', itemId: 'gone1' }, title: 'Gone', person: '', kinds: ['done', 'pastdue'], at: Date.now() }]);`);
  // A sync already running (e.g. one the follow changes above scheduled) answers a second call with its own result: wait for it, then sync again.
  const sres = await H(O.p, `await W.sync({ force: true }); return await W.sync({ force: true });`);
  assert(sres !== 'incomplete' && !(await H(O.p, `return W.watchList().some((w) => w.id === 'zzgone1');`)), 'I5 the watch of a deleted household item is dropped, the list is not held back (' + sres + ')');
  // F3: a link to an item that is not on this device yet waits for the sync; an unknown one says it could not load it
  items.fresh = await mkItem(O, 'Fresh chore', [pid_], 'only');
  await syncAll(O.p); // uploaded by O; P has not pulled it
  assert(!(await H(P.p, `return !!F.itemById('${items.fresh}');`)), 'J1 P does not have the new item yet');
  const op = await H(P.p, `const m = await import('./js/householdTab.js'); return await m.openHhLink(a);`, '#open/hhf/' + items.fresh + '/today');
  assert(op === null && await waitFor(async () => /Fresh chore/.test(await text(P.p, '.task-view-sheet')), 12000), 'J2 a link opened before the item arrived pulls it and opens the card');
  await closeSheets(P.p);
  await H(P.p, `const m = await import('./js/householdTab.js'); return await m.openHhLink(a);`, '#open/hhf/nosuchitem/today');
  const tt = await toastText(P.p);
  assert(/Couldn’t load that item yet/.test(tt) && !/deleted/.test(tt), 'J3 an item that never arrives: "Couldn’t load that item yet", not "deleted": ' + tt);

  // ===== #9 the owner viewing another person\'s Today; household items on the one Today list =====
  await go(O.p, '#today');
  assert(await waitFor(async () => (await O.p.locator('li.hh-row').count()) >= 2), 'H1 the owner\'s Today lists other people\'s household items');
  const famTitles = (await O.p.locator('li.family-row .task-title').allInnerTexts()).sort();
  const hhTitles = await O.p.locator('li.hh-row').evaluateAll((els) => els.map((e) => e.dataset.title).sort());
  const allFam = await H(O.p, `const e = F.dayEntries('${TODAY}'); return [...e.mine, ...e.group].map((x) => x.item.title).sort();`);
  const grpFam = await H(O.p, `return F.dayEntries('${TODAY}').group.map((x) => x.item.title).sort();`);
  assert(JSON.stringify(famTitles) === JSON.stringify(allFam) && JSON.stringify(hhTitles) === JSON.stringify(grpFam) && !famTitles.includes('Owner chore') && !famTitles.includes('Sweep') && famTitles.includes('Walk dogs') && famTitles.includes('Feed fish'), 'H2 every household task and habit once (other people\'s as household rows), no personal items: ' + famTitles.join('|'));
  assert(await O.p.locator('.hh-choose-btn').count() === 0 && (await O.p.evaluate(async () => typeof (await import('./js/householdTab.js')).openChoosePeople)) === 'undefined', 'H3 no "Choose people"');
  assert(!hhTitles.includes('Owner chore'), 'H4 O\'s own personal task isn\'t a household row');
  await go(M.p, '#today');
  const mTitles = (await M.p.locator('li.family-row .task-title').allInnerTexts()).sort();
  assert(mTitles.includes('Walk dogs') && mTitles.includes('Feed fish') && !mTitles.includes('Sweep'), 'H5 a member: the household items assigned to them: ' + mTitles.join('|'));
  await go(O.p, '#today');
  await O.p.evaluate(async ([a]) => { await (await import('./js/household.js')).openProfile(a, 'pm'); }, [mid]);
  await go(O.p, '#today');
  await O.p.waitForSelector('.family-row');
  const viewTitles = await O.p.locator('.family-row:not(.hh-row) .task-title').allInnerTexts();
  await go(M.p, '#today');
  const mOwn = (await M.p.locator('.family-row:not(.hh-row) .task-title').allInnerTexts()).sort();
  assert(JSON.stringify(viewTitles.slice().sort()) === JSON.stringify(mOwn) && mOwn.length >= 3 && viewTitles.includes('Water garden'), 'H6 O viewing M\'s Today sees the household items assigned to M, exactly as M sees them: ' + viewTitles.join('|'));
  assert(!viewTitles.includes('Owner chore'), 'H7 and not O\'s own items');
  // The account menu while M's day is open: role labels, and Completed / Notifications / Settings are M's.
  await O.p.click('.avatar-btn'); await O.p.waitForSelector('.hh-prof');
  assert(/Member/.test(await text(O.p, `.hh-prof[data-aid="${mid}"] .hh-role-label`)) && /Owner/.test(await text(O.p, `.hh-prof[data-aid="${pid_}"] .hh-role-label`)), 'H7a the household rows say Owner / Member, not "Household"');
  const menu = await O.p.locator('.sheet .menu-items .menu-item').allInnerTexts();
  assert(!menu.some((t) => /completed tasks/i.test(t)) && menu.some((t) => /’s notifications/.test(t)) && menu.some((t) => /’s settings/.test(t)), 'H7b the menu items name M: ' + menu.join('|'));
  await O.p.locator('.sheet .menu-items .menu-item', { hasText: /’s settings/ }).click(); await O.p.waitForSelector('#ext-settings');
  assert(await O.p.evaluate(() => location.hash) === '#settings' && await O.p.locator('.hh-person-head').count() === 0, 'H7c (2.4.0) Settings opens M\'s own Settings page, not the owner\'s Household page for M');
  await go(O.p, '#today');
  // Tick on their behalf: an Only item, and an Everyone item.
  await O.p.evaluate(() => { for (const b of document.querySelectorAll('.family-row')) if (/Walk dogs/.test(b.textContent)) b.querySelector('.habit-check').click(); });
  await O.p.waitForTimeout(800);
  await syncAll(O.p, M.p);
  assert((await H(M.p, `const e = F.dayEntries('${TODAY}').mine.find((x) => x.item.title === 'Walk dogs'); return e.done;`)) === true, 'H8 ticking an Everyone item on M\'s Today is done for M (not for O)');
  assert((await H(O.p, `const e = F.dayEntries('${TODAY}').mine.find((x) => x.item.title === 'Walk dogs'); return e.done;`)) === false, 'H9 O\'s own check for it is untouched');
  await H(O.p, `return H.closeProfile();`);

  // ===== wrap-up =====
  const bad = errs.filter((e) => !/401|403|Failed to fetch|Load failed|net::|favicon/.test(e));
  assert(bad.length === 0, 'Z no page errors: ' + bad.slice(0, 3).join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed: ' + (e && e.stack || e)); process.exitCode = 1; });
