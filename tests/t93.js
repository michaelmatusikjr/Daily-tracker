const __ROOT = require('path').resolve(__dirname, '..');
// Households, stage 2 (#149 build split 2): the device side, against the real Worker in Miniflare (port 8833).
// Covers: the three stage-2 blockers (re-assert of rows another writer wrote; refusal until a full pull with the
// private keys and the register key moved; compaction tombstones shared acct/* rows), Settings › Household (start,
// invite link, join by link for a new account and through the page, the owner's confirm prompt), keyAuth on every
// membership/key call, the members' "Who can see your profiles", owners' view/edit of a member's tasks (kept out of the
// profiles index and localStorage, other fields read-only), roles (promote, demote with rotations), "Couldn't verify",
// last-owner refusal, remove (rotation, the removed device's clean-up and own-keyring rotation + compaction),
// epoch-aware photos context, delete.
const { chromium } = require('playwright');
const fs = require('fs');
const crypto = require('crypto');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8833';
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
const b64u = (b) => Buffer.from(b).toString('base64url');

async function openApp(browser, { profiles = null, hash = '' } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: 'light', deviceScaleFactor: 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript(([profs, api, rkey]) => {
    if (localStorage.getItem('dailyTracker:pushConfig')) return;
    if (profs) {
      localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: profs[0][0], profiles: profs.map(([id, name]) => ({ id, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } })) }));
      for (const [id, , d] of profs) localStorage.setItem('dailyTracker:data:' + id, JSON.stringify(d));
    }
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    localStorage.setItem('dailyTracker:whatsNewSeen', '9.9.9');
    localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ serverUrl: api, registerKey: rkey }));
  }, [profiles, API, RKEY]);
  const p = await ctx.newPage();
  p.__reqs = [];
  p.on('request', (r) => { if (r.url().startsWith(API)) p.__reqs.push({ url: r.url(), method: r.method(), body: r.postData() }); });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP + hash); await p.waitForTimeout(500);
  return { ctx, p };
}
const lsJSON = (p, k) => p.evaluate((x) => JSON.parse(localStorage.getItem(x) || 'null'), k);
const syncSt = (p) => lsJSON(p, 'dailyTracker:sync');
const profData = (p, id) => lsJSON(p, 'dailyTracker:data:' + id);
const syncNow = (p) => p.evaluate(async () => (await import('./js/sync.js')).syncNow());
const mutate = (p, id, fnSrc) => p.evaluate(async ([id, src]) => { const s = await import('./js/store.js'); return s.mutateProfileData(id, new Function('s', src)); }, [id, fnSrc]);
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(150); } return v; };
const dialogOk = async (p) => { const b = p.locator('.sheet.dialog .dialog-actions .btn').first(); await b.waitFor({ timeout: 4000 }); await b.click(); await p.waitForTimeout(200); };

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8833, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  // Evaluate with S = js/sync.js, C = js/syncCrypto.js, H = js/household.js, St = js/store.js.
  const E = (p, fn, arg) => p.evaluate(async ([src, a]) => {
    const [m, C, H, St] = await Promise.all([import('./js/sync.js'), import('./js/syncCrypto.js'), import('./js/household.js'), import('./js/store.js')]);
    return new Function('S', 'C', 'H', 'St', 'a', 'return (async () => {' + src + '})()')(m, C, H, St, a);
  }, [fn, arg]);
  const ready = (p) => waitFor(async () => { await syncNow(p); return E(p, 'return S.householdReady();'); }, 15000);
  const rowsOf = async (aid) => (await db.prepare('SELECT rid, t, dev, blob, epoch, writer, private FROM records WHERE account_id = ?1').bind(aid).all()).results;

  // ===== Owner: account, the readiness gate (blocker 2) =====
  const O = await openApp(browser, { profiles: [['po', 'Olivia', data({ tasks: [task('o1', 'owner task')] })]] });
  await E(O.p, `await S.createAccount({ username: 'hhowner', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['po']); await S.syncNow();`);
  const oid = (await syncSt(O.p)).accountId;
  assert(await ready(O.p), 'owner device: ready for households after its first full pull with the private keys');
  const gate = await E(O.p, `
    const I = S.hhInternal;
    I.patchState({ privPulled: false }); const a = await H.notReady(); let threw = null; try { await H.createHousehold('X'); } catch (e) { threw = e.message; }
    I.patchState({ privPulled: true, legacyRk: [1, 'dev', 0] }); const b = await H.notReady();
    I.patchState({ legacyRk: null }); const c = await H.notReady();
    return { a, b, c, threw };`);
  assert(/getting ready/.test(gate.a || '') && /getting ready/.test(gate.threw || '') && /getting ready/.test(gate.b || '') && gate.c === null, 'create/accept/grants are refused until a full pull with private keys has run and no legacy register key is left');
  assert(!(await db.prepare('SELECT 1 FROM households').first()), 'nothing was created while refused');

  // ===== Settings › Household: start, invite =====
  await O.p.goto(APP + '#settings/account'); await O.p.waitForTimeout(400);
  await O.p.locator('#acct-household-row').waitFor({ state: 'visible', timeout: 5000 });
  assert(await O.p.locator('#acct-household-row').isVisible(), 'Account page: a Household row (1.9.0 server)');
  await O.p.locator('#acct-household-row').click();
  await O.p.locator('#hh-start').waitFor({ timeout: 5000 });
  await O.p.locator('#hh-start').click();
  await O.p.locator('#hh-name').fill('The <b>Testers</b>');
  O.p.__reqs = [];
  await O.p.locator('#hh-create').click();
  await O.p.locator('#hh-invite-name').waitFor({ timeout: 8000 });
  const hhRow = await db.prepare('SELECT * FROM households').first();
  assert(hhRow && O.p.__reqs.some((r) => r.method === 'POST' && /\/api\/household$/.test(r.url) && JSON.parse(r.body).keyAuth), 'Start a household: created on the server (with keyAuth), then the invite step opens');
  await O.p.locator('#hh-invite-name').fill('Sam');
  await O.p.locator('#hh-make-invite').click();
  await O.p.locator('#hh-link').waitFor({ timeout: 8000 });
  const link = await O.p.locator('#hh-link').inputValue();
  assert(/#hh=[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{22}\.m$/.test(link), 'the invite link carries id, secret, the owner\'s key fingerprint and the role');
  const inv = await db.prepare('SELECT * FROM household_invites').first();
  assert(inv && inv.role === 'member' && inv.state === 'open' && !String(inv.token_hash || '').includes(link.split('.')[1]), 'the server keeps only the token hash (never the secret)');
  await O.p.locator('.sheet .btn.ghost', { hasText: 'Done' }).click();
  await O.p.waitForTimeout(300);
  await syncNow(O.p);
  await O.p.goto(APP + '#settings/account/household'); await O.p.waitForTimeout(800);
  const headTxt = await O.p.locator('.hh-name').textContent();
  assert(headTxt === 'The <b>Testers</b>' && (await O.p.locator('.hh-name b').count()) === 0, 'the household name is shown as text (escaped)');
  assert(await O.p.locator('.hh-invite[data-invite]').count() === 1 && await O.p.locator('.hh-people li').count() === 1, 'People: the owner; Open invites: the new invite');

  // ===== A new account through the link =====
  const frag = link.slice(link.indexOf('#'));
  const M = await openApp(browser, { profiles: [['pm', 'Sam', data({ tasks: [task('m1', 'sam task')], journal: {} })]], hash: frag });
  await M.p.waitForTimeout(800);
  assert(!/hh=/.test(await M.p.evaluate(() => location.href)), 'the link\'s fragment is taken out of the address');
  await M.p.locator('.hh-join-sheet').waitFor({ timeout: 6000 });
  const joinTxt = await M.p.locator('.hh-join-sheet').textContent();
  assert(/hhowner invited you/.test(joinTxt) && /member/.test(joinTxt), 'signed out: the invite is checked (inviter\'s fingerprint) and explained');
  await M.p.locator('#hh-join-create').click();
  await M.p.waitForTimeout(500);
  assert(await M.p.locator('.sheet input[aria-label="Register key"]').count() === 0 && await M.p.locator('.sheet input[aria-label="Invite code"]').count() === 0, 'Create account through a household link: no register key or invite code asked');
  await M.p.locator('.sheet .btn.ghost', { hasText: 'Cancel' }).first().click();
  await M.p.waitForTimeout(300);
  await E(M.p, `const l = H.pendingLink(); await S.createAccount({ username: 'hhsam', password: '${PW}', registerKey: '', householdInvite: await H.signupHeader(l) }); await S.syncProfiles(['pm']); await S.syncNow();`);
  const mid = (await syncSt(M.p)).accountId;
  assert(!!mid, 'account made with X-Household-Invite (no register key)');
  assert(await ready(M.p), 'member device ready');
  // Join through the page.
  await M.p.goto(APP + '#settings/account/household'); await M.p.waitForTimeout(800);
  await M.p.locator('#hh-join').waitFor({ timeout: 6000 });
  M.p.__reqs = [];
  await M.p.locator('#hh-join').click();
  await dialogOk(M.p);
  await waitFor(async () => (await syncSt(M.p)).hhPending, 8000);
  const acc = M.p.__reqs.find((r) => /\/accept$/.test(r.url));
  const accBody = acc && JSON.parse(acc.body);
  assert(accBody && accBody.keyAuth && accBody.mac && accBody.grants.length >= 1 && accBody.grants.every((g) => g.grantee === oid && g.keyring === mid), 'accept: the MAC, keyAuth, and the member\'s keyring granted to the inviter only');
  await M.p.waitForTimeout(400);
  assert(/Waiting for hhowner/.test(await M.p.locator('#set-household').textContent()), 'the member sees "Waiting for hhowner"');

  // ===== The owner's confirm =====
  await O.p.goto(APP + '#today'); await O.p.waitForTimeout(300);
  await syncNow(O.p);
  await O.p.locator('.hh-accept-sheet').waitFor({ timeout: 6000 });
  assert(/hhsam accepted the invite for Sam as a member/.test(await O.p.locator('.hh-accept-sheet').textContent()), 'owner: "hhsam accepted the invite for Sam as a member. Add them?"');
  O.p.__reqs = [];
  await O.p.locator('#hh-accept-add').click();
  await waitFor(async () => (await db.prepare("SELECT COUNT(*) AS n FROM household_members").first()).n === 2, 8000);
  const conf = O.p.__reqs.find((r) => /\/confirm$/.test(r.url));
  const cb = conf && JSON.parse(conf.body);
  assert(cb && cb.keyAuth && cb.grants.every((g) => g.grantee === mid && g.keyring.startsWith('hk:')), 'confirm: keyAuth; a member gets only the household (hk) key, never the owner key or anyone\'s keyring');
  await syncNow(M.p); await syncNow(M.p);
  const ms = await syncSt(M.p);
  assert(ms.hh?.role === 'member' && !ms.hhPending, 'the member is in the household');
  const mKeys = await E(M.p, `return C.idb('keys', 'readonly', (s) => s.getAllKeys());`);
  assert(mKeys.some((k) => String(k).startsWith('kr:hk:')) && !mKeys.some((k) => String(k).startsWith('kr:ok:')) && !mKeys.includes('kr:' + oid), 'member device holds hk only (no owner key, no owner keyring)');
  await M.p.goto(APP + '#settings/account/household'); await M.p.waitForTimeout(800);
  assert(/hhowner can see and edit/.test(await M.p.locator('#hh-who-sees').textContent()), 'member: "Who can see your profiles" names the owner');
  assert(await M.p.locator('#hh-invite').count() === 0 && await M.p.locator('#hh-delete').count() === 0, 'members can\'t invite or delete');

  // ===== The owner sees and edits the member's tasks =====
  await syncNow(O.p); await syncNow(O.p);
  const ext = await E(O.p, `return H.externalProfiles();`);
  assert(ext.length === 1 && ext[0].aid === mid && ext[0].pid === 'pm' && ext[0].person === 'hhsam', 'owner device: the member\'s synced profile is listed');
  const lsKeys = await O.p.evaluate(() => Object.keys(localStorage));
  const prof = await lsJSON(O.p, 'dailyTracker:profiles');
  assert(!lsKeys.some((k) => k.includes('pm')) && prof.profiles.every((x) => x.id === 'po'), 'it is not in the profiles index or localStorage');
  await O.p.goto(APP + '#today'); await O.p.waitForTimeout(300);
  await O.p.locator('.app-head .avatar-btn, .app-head button[aria-label*="rofile"]').first().click();
  await O.p.locator('.hh-ext').first().waitFor({ timeout: 4000 });
  await O.p.locator('.hh-ext').first().click();
  await O.p.locator('#hh-strip').waitFor({ timeout: 4000 });
  assert(/Viewing hhsam · Sam/.test(await O.p.locator('#hh-strip').textContent()) && /sam task/.test(await O.p.locator('main').textContent()), 'opening it shows "Viewing hhsam · Sam" and Sam\'s tasks');
  await E(O.p, `St.update((s) => { s.tasks.push(${JSON.stringify(task('m2', 'added by owner'))}); s.journal['${TODAY}'] = { text: 'owner journal' }; });`);
  const after = await E(O.p, `const s = St.getState(); return { t: s.tasks.map((x) => x.id), j: !!(s.journal || {})['${TODAY}'] };`);
  assert(after.t.includes('m2') && !after.j, 'a task edit sticks; a journal edit is undone (read-only)');
  assert((await profData(O.p, 'po')).tasks.every((t) => t.id === 'o1'), 'the owner\'s own profile is untouched');
  await E(O.p, `await new Promise((r) => setTimeout(r, 300)); await S.syncNow();`);
  const mRows = await rowsOf(mid);
  assert(mRows.some((r) => r.writer === oid), 'the edit went into the member\'s account (written by the owner)');
  await syncNow(M.p);
  assert((await profData(M.p, 'pm')).tasks.some((t) => t.id === 'm2' && t.title === 'added by owner'), 'the member\'s device receives the owner\'s task');
  await mutate(M.p, 'pm', "s.tasks.find((t) => t.id === 'm1').title = 'sam edited';");
  await syncNow(M.p); await syncNow(O.p);
  assert(/sam edited/.test(await O.p.locator('main').textContent()), 'the member\'s edit shows in the owner\'s open view');
  // Settings closes the view (the own profile again).
  await O.p.goto(APP + '#settings'); await O.p.waitForTimeout(400);
  assert(!(await E(O.p, 'return St.isExternal();')) && (await E(O.p, 'return St.getActiveProfile().id;')) === 'po', 'leaving Today/Habits closes the other profile');

  // ===== Blocker 1: rows another writer wrote that the account doesn't take are re-asserted =====
  {
    const SVv = await E(M.p, 'return St.SCHEMA_VERSION;');
    const odev = b64u(crypto.randomBytes(16));
    const inject = async (k, v) => {
      const t = Date.now() + 3000;
      const e = await E(M.p, `const k = await C.loadKeys(); const rid = await C.ridOf(k.macKey, a.k); return { rid, blob: await C.encryptRecord(k.encKey, rid, { k: a.k, v: a.v, t: a.t, dev: a.dev, sv: a.sv }) };`, { k, v, t, dev: odev, sv: SVv });
      const { seq } = await db.prepare('SELECT seq FROM accounts WHERE id = ?1').bind(mid).first();
      await db.prepare('INSERT OR REPLACE INTO records (account_id, rid, seq, t, dev, blob, epoch, writer) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7)').bind(mid, e.rid, seq + 1, t, odev, e.blob, oid).run();
      await db.prepare('UPDATE accounts SET seq = seq + 1 WHERE id = ?1').bind(mid).run();
      return { rid: e.rid, t };
    };
    const j = await inject('pm/journal/' + TODAY, { text: 'planted' });
    const mt = await inject('pm/meta', null);
    const rk = await inject('acct/registerKey', 'planted-register-key');
    await syncNow(M.p); await syncNow(M.p);
    const rs = await rowsOf(mid);
    const dec = (row) => E(M.p, `const k = await C.loadKeys(); return C.decryptRecord(k.encKey, a.rid, a.blob);`, { rid: row.rid, blob: row.blob });
    const jr = rs.find((r) => r.rid === j.rid), mr = rs.find((r) => r.rid === mt.rid), rr = rs.find((r) => r.rid === rk.rid);
    assert(jr && jr.writer === null && jr.t > j.t && (await dec(jr))?.v === null, 'a journal row an owner wrote: re-asserted (the account\'s own value, newer, writer = itself)');
    assert(mr && mr.writer === null && mr.t > mt.t && (await dec(mr))?.v?.name === 'Sam', 'a meta tombstone from another writer: the meta is pushed again');
    assert(rr && rr.writer === null && (await dec(rr))?.v === null && !(await lsJSON(M.p, 'dailyTracker:pushConfig')).registerKey?.startsWith('planted'), 'a shared acct/registerKey another writer wrote: tombstoned by the account, never applied');
  }

  // ===== Couldn't verify =====
  {
    const real = (await db.prepare('SELECT pub FROM account_keys WHERE account_id = ?1').bind(mid).first()).pub;
    await db.prepare('UPDATE account_keys SET pub = ?2 WHERE account_id = ?1').bind(mid, b64u(Buffer.concat([Buffer.from([4]), crypto.randomBytes(64)]))).run();
    await O.p.goto(APP + '#settings/account/household'); await O.p.waitForTimeout(1200);
    await O.p.reload(); await O.p.waitForTimeout(1200);
    assert(await O.p.locator(`.hh-person[data-aid="${mid}"] .hh-unverified`).count() === 1, 'a swapped key on the server: "Couldn\'t verify" next to the person');
    const r = await E(O.p, `try { await H.setRole(a, 'owner'); return 'done'; } catch (e) { return e.code; }`, mid);
    assert(r === 'UNVERIFIED', 'no keys are given to an unverified key (promote refused)');
    await db.prepare('UPDATE account_keys SET pub = ?2 WHERE account_id = ?1').bind(mid, real).run();
    await E(O.p, 'await H.refresh();');
  }

  // ===== Roles: last owner, promote, demote =====
  const lo = await E(O.p, `try { await H.leaveHousehold(); return 'left'; } catch (e) { return e.code; }`);
  assert(lo === 'LAST_OWNER', 'the last owner can\'t leave while others are in it');
  O.p.__reqs = [];
  await E(O.p, `await H.setRole(a, 'owner');`, mid);
  const pr = O.p.__reqs.find((r) => /\/role$/.test(r.url));
  assert(pr && JSON.parse(pr.body).keyAuth && JSON.parse(pr.body).grants.every((g) => g.grantee === mid), 'promote: keyAuth, grants to the promoted person only');
  await syncNow(M.p); await syncNow(M.p);
  const mk2 = await E(M.p, `return C.idb('keys', 'readonly', (s) => s.getAllKeys());`);
  assert((await syncSt(M.p)).hh.role === 'owner' && mk2.some((k) => String(k).startsWith('kr:ok:')) && mk2.includes('kr:' + oid), 'the new owner\'s device takes the owner key and the other account\'s keyring');
  await syncNow(M.p);
  const mext = await E(M.p, 'return H.externalProfiles();');
  assert(mext.some((x) => x.aid === oid && x.pid === 'po'), 'and now sees the other account\'s profiles');
  O.p.__reqs = [];
  await E(O.p, `await H.setRole(a, 'member');`, mid);
  const dm = O.p.__reqs.find((r) => /\/role$/.test(r.url));
  const dmb = dm && JSON.parse(dm.body);
  assert(dmb && dmb.keyAuth && dmb.rotations.map((x) => x.keyring).sort().join() === [`ok:${hhRow.id}`, oid].sort().join() && dmb.rotations.every((x) => x.grants.every((g) => g.grantee === oid)), 'demote: new owner key and owner keyring epochs, granted to the remaining owner only');
  await syncNow(M.p); await syncNow(M.p);
  const mk3 = await E(M.p, `return C.idb('keys', 'readonly', (s) => s.getAllKeys());`);
  assert((await syncSt(M.p)).hh.role === 'member' && !mk3.some((k) => String(k).startsWith('kr:ok:')) && !mk3.includes('kr:' + oid) && (await E(M.p, 'return H.externalProfiles().length;')) === 0, 'demoted: the owner key, the other keyring and the profiles are gone from that device');
  await syncNow(O.p);
  assert((await profData(O.p, 'po'))?.tasks?.length >= 1 && await syncNow(O.p), 'the owner still syncs its own profile at the new epoch');

  // ===== Remove: rotation, clean-up, own-keyring rotation + compaction =====
  O.p.__reqs = [];
  await E(O.p, `await H.removePerson(a);`, mid);
  const rm = O.p.__reqs.find((r) => r.method === 'DELETE' && /\/members\//.test(r.url));
  const rmb = rm && JSON.parse(rm.body);
  assert(rmb && rmb.keyAuth && rmb.rotations.length === 1 && rmb.rotations[0].keyring === `hk:${hhRow.id}` && rmb.rotations[0].grants.every((g) => g.grantee === oid), 'remove a member: a new household key for the remaining people only');
  assert((await E(O.p, 'return H.externalProfiles().length;')) === 0, 'the owner device drops the removed person\'s profiles');
  await syncNow(M.p); await syncNow(M.p); await syncNow(M.p);
  const msx = await syncSt(M.p);
  const mk4 = await E(M.p, `return C.idb('keys', 'readonly', (s) => s.getAllKeys());`);
  assert(!msx.hh?.id && msx.hhGone === 1 && !mk4.some((k) => String(k).startsWith('kr:hk:')), 'removed device: "no longer in the household", household keys deleted');
  const acc2 = await db.prepare('SELECT epoch, rotate_due FROM accounts WHERE id = ?1').bind(mid).first();
  assert(acc2.epoch === 1 && !acc2.rotate_due && msx.acctEpoch === 1, 'its own keyring was rotated by its device (the owner held it)');
  const left0 = (await rowsOf(mid)).filter((r) => r.epoch === 0 && !r.private);
  assert(left0.length === 0, 'compaction: no rows of the old epoch are left: ' + left0.length);
  const rkRow = await E(M.p, `const ek = (await C.loadKeyring(a)).epochs[1]; return C.ridOf(ek.macKey, 'acct/registerKey');`, mid);
  const rkr = (await rowsOf(mid)).find((r) => r.rid === rkRow);
  const rkv = rkr && await E(M.p, `const ek = (await C.loadKeyring(a.aid)).epochs[1]; return C.decryptRecord(ek.encKey, a.rid, a.blob);`, { aid: mid, rid: rkr.rid, blob: rkr.blob });
  assert(rkv && rkv.v === null, 'compaction tombstones the shared acct/registerKey row (never re-encrypted)');
  assert((await profData(M.p, 'pm')).tasks.some((t) => t.id === 'm2') && await syncNow(M.p), 'the removed person keeps their own data and syncs on');
  const fc = await E(M.p, 'const f = await S.fileContext(); return { cur: f.cur, ring: Object.keys(f.ring) };');
  assert(fc.cur === 1 && fc.ring.includes('1') && fc.ring.includes('0'), 'photos: uploads use the current epoch, older epochs stay readable');
  await M.p.goto(APP + '#settings/account/household'); await M.p.waitForTimeout(800);
  assert(await M.p.locator('.hh-gone').count() === 1, 'the page says so once');

  // ===== Join again (an account keyring past epoch 0), then leave =====
  {
    const r = await E(O.p, `return H.makeInvite({ name: 'Sam again', role: 'member' });`);
    await E(M.p, `H.dismissGone(); const l = H.parseLink(a.slice(a.indexOf('#'))); await H.joinLink(l);`, r.link);
    await syncNow(O.p);
    const mine = await E(O.p, 'return (await H.snapshot()).mine;');
    assert(mine.length === 1 && mine[0].accountId === mid, 'the second acceptance waits for the inviting owner');
    await O.p.goto(APP + '#settings/account/household'); await O.p.waitForTimeout(800);
    while (await O.p.locator('.sheet-root.open').count()) { await O.p.keyboard.press('Escape'); await O.p.waitForTimeout(300); } // the "Add to your household?" prompt
    assert(await O.p.locator('.hh-wait [data-act="add"]').count() === 1, 'Settings › Household: "Waiting for you" with Add / Not them');
    await O.p.locator('.hh-wait [data-act="add"]').click();
    await waitFor(async () => (await db.prepare('SELECT COUNT(*) AS n FROM household_members').first()).n === 2, 8000);
    await syncNow(M.p); await syncNow(M.p); await syncNow(O.p); await syncNow(O.p);
    const ex = await E(O.p, 'return H.externalProfiles();');
    // Through Settings › Household › the person › Profiles you see.
    await O.p.goto(APP + '#settings/account/household'); await O.p.waitForTimeout(800);
    while (await O.p.locator('.sheet-root.open').count()) { await O.p.keyboard.press('Escape'); await O.p.waitForTimeout(300); }
    await O.p.locator(`.hh-person[data-aid="${mid}"]`).click();
    await O.p.locator('.hh-prof').first().click();
    await O.p.locator('#hh-strip').waitFor({ timeout: 4000 });
    const t = await E(O.p, `const ids = St.getState().tasks.map((x) => x.id); return ids;`);
    await O.p.locator('#hh-strip-back').click(); await O.p.waitForTimeout(300);
    assert(ex.length === 1 && t.includes('m1') && t.includes('m2'), 'rejoined: the owner reads the rows of both of the member\'s epochs (through Settings › Household › the person)');
    M.p.__reqs = [];
    await E(M.p, 'await H.leaveHousehold();');
    const lv = M.p.__reqs.find((x) => /\/leave$/.test(x.url));
    const lvb = lv && JSON.parse(lv.body);
    assert(lvb && lvb.keyAuth && lvb.rotations.length === 1 && lvb.rotations[0].keyring === mid && lvb.rotations[0].grants.every((g) => g.grantee === mid), 'leave: keyAuth, a new epoch of the own keyring for itself only');
    const mk5 = await E(M.p, `return C.idb('keys', 'readonly', (s) => s.getAllKeys());`);
    assert(!(await syncSt(M.p)).hh?.id && !mk5.some((k) => String(k).startsWith('kr:hk:')) && (await db.prepare('SELECT COUNT(*) AS n FROM household_members').first()).n === 1, 'left: not a member, household keys gone');
    await syncNow(O.p);
    assert((await E(O.p, 'return H.externalProfiles().length;')) === 0, 'the owner no longer keeps their profiles');
    assert(await syncNow(M.p) && (await profData(M.p, 'pm')).tasks.length >= 2, 'the person who left syncs on with their own data');
  }

  // ===== Delete =====
  await O.p.goto(APP + '#settings/account/household'); await O.p.waitForTimeout(800);
  await O.p.locator('#hh-delete').click();
  await dialogOk(O.p); await dialogOk(O.p);
  await O.p.waitForTimeout(800);
  if (await O.p.locator('.sheet input[type=password]').count()) { await O.p.locator('.sheet input[type=password]').fill(PW); await O.p.locator('.sheet .btn.primary', { hasText: 'Continue' }).click(); }
  await waitFor(async () => !(await db.prepare('SELECT 1 AS x FROM households').first()), 6000);
  assert(!(await db.prepare('SELECT 1 AS x FROM households').first()) && !(await syncSt(O.p)).hh?.id, 'Delete household: gone on the server and on the device');
  assert(await syncNow(O.p), 'the owner syncs on');

  // ===== Sign-out clears the household database =====
  await E(O.p, `await S.signOut({});`);
  const dbs = await O.p.evaluate(async () => { const H = await import('./js/household.js'); return H.externalProfiles().length; });
  assert(dbs === 0, 'sign-out: other people\'s profiles are gone');

  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed ' + (e?.stack || e)); process.exitCode = 1; process.exit(1); });
