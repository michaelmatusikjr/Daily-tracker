const __ROOT = require('path').resolve(__dirname, '..');
// Households, stage 1 (#149 build split 1: server 1.9.0 + app foundation, no visible change). Real Worker in Miniflare.
// Covers: the binding crypto encodings (epoch 0 = today's keys, account key pair wrap, grants checked independently in
// Node from the SYNC.md formulas, fpr, invite token / MAC); the key pair made at the next unlock for an existing account
// (from the approve wrap after a reload), fetched (not re-made) by a second device, refused when the server's pub doesn't
// match; epoch-aware sync: pulls ask for epochs=1, pushes carry the epoch, existing rows stay epoch 0 / writer NULL,
// rows of a later epoch are readable only with that epoch's keys, writes switch to the current epoch, a server rollback
// of the epoch is refused with nothing pushed; sign-out removes every kr:* keyring.
// (Stage 2's rotation/compaction flows are added to this suite with households.)
const { chromium } = require('playwright');
const fs = require('fs');
const crypto = require('crypto');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8834';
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
const unb = (s) => Buffer.from(s, 'base64url');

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
  p.__reqs = [];
  p.on('request', (r) => { if (r.url().startsWith(API)) p.__reqs.push({ url: r.url(), method: r.method(), body: r.postData() }); });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP); await p.waitForTimeout(500);
  return { ctx, p };
}
const lsJSON = (p, k) => p.evaluate((x) => JSON.parse(localStorage.getItem(x) || 'null'), k);
const syncSt = (p) => lsJSON(p, 'dailyTracker:sync');
const profData = (p, id) => lsJSON(p, 'dailyTracker:data:' + id);
const syncNow = (p) => p.evaluate(async () => (await import('./js/sync.js')).syncNow());
const mutate = (p, id, fnSrc) => p.evaluate(async ([id, src]) => { const s = await import('./js/store.js'); return s.mutateProfileData(id, new Function('s', src)); }, [id, fnSrc]);
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(150); } return v; };
/** keys › current as the page stores it (CryptoKeys described, not exported). */
const keysInfo = (p) => p.evaluate(async () => {
  const C = await import('./js/syncCrypto.js');
  const k = await C.loadKeys();
  const all = await C.idb('keys', 'readonly', (s) => s.getAllKeys());
  return { accountId: k?.accountId, hasPriv: !!k?.priv, privExtractable: k?.priv?.extractable, privType: k?.priv?.type, privAlg: k?.priv?.algorithm?.name, pub: k?.pub || null, ids: all };
});

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8834, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  const S = (p, fn, arg) => p.evaluate(async ([src, a]) => { const m = await import('./js/sync.js'); const C = await import('./js/syncCrypto.js'); return new Function('S', 'C', 'a', 'return (async () => {' + src + '})()')(m, C, a); }, [fn, arg]);

  // ===== 1. Crypto encodings (binding: SYNC.md › Households › Crypto), checked against Node =====
  {
    const X = await openApp(browser, {});
    const r = await S(X.p, `
      const dk = C.randomBytes(32);
      const old = await C.dataKeys(dk);
      const es0 = await C.epochSecret0(dk);
      const e0 = await C.epochKeys(es0);
      const rid1 = await C.ridOf(old.macKey, 'p1/task/t1'), rid2 = await C.ridOf(e0.macKey, 'p1/task/t1');
      const blobOld = await C.encryptRecord(old.encKey, rid1, { k: 'p1/task/t1', v: 1 });
      const blobNew = await C.encryptRecord(e0.encKey, rid1, { k: 'p1/task/t1', v: 2 });
      const crossA = await C.decryptRecord(e0.encKey, rid1, blobOld), crossB = await C.decryptRecord(old.encKey, rid1, blobNew);
      // Account key pairs.
      const A = await C.newAccountKeyPair(dk, 'accountAAAAAAAAAAAAAAA');
      const dkB = C.randomBytes(32);
      const B = await C.newAccountKeyPair(dkB, 'accountBBBBBBBBBBBBBBB');
      const back = await C.unwrapAccountPriv(dk, 'accountAAAAAAAAAAAAAAA', A.wrappedPriv, A.pub);
      const wrongDk = await C.unwrapAccountPriv(dkB, 'accountAAAAAAAAAAAAAAA', A.wrappedPriv, A.pub);
      const wrongAcct = await C.unwrapAccountPriv(dk, 'accountCCCCCCCCCCCCCCC', A.wrappedPriv, A.pub);
      let mismatch = null; try { await C.unwrapAccountPriv(dk, 'accountAAAAAAAAAAAAAAA', A.wrappedPriv, B.pub); } catch (e) { mismatch = e.code; }
      // A test-only extractable grantee pair, so Node can unwrap the grant from the formulas alone.
      const G = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
      const gJwk = await crypto.subtle.exportKey('jwk', G.privateKey);
      const gPub = C.b64u(new Uint8Array(await crypto.subtle.exportKey('raw', G.publicKey)));
      const es = C.newEpochSecret();
      const args = { senderPriv: A.priv, senderId: 'accountAAAAAAAAAAAAAAA', granteeId: 'accountGGGGGGGGGGGGGGG', granteePub: gPub, keyring: 'hk:householdHHHHHHHHHHH', epoch: 3, es };
      const w = await C.grantWrap(args);
      const un = (o) => C.grantUnwrap({ granteePriv: G.privateKey, granteeId: 'accountGGGGGGGGGGGGGGG', granteePub: gPub, senderId: 'accountAAAAAAAAAAAAAAA', senderPub: A.pub, keyring: 'hk:householdHHHHHHHHHHH', epoch: 3, wrapped: w, ...o });
      const good = await un({});
      const bad = { sender: await un({ senderPub: B.pub }), keyring: await un({ keyring: 'ok:householdHHHHHHHHHHH' }), epoch: await un({ epoch: 2 }), grantee: await un({ granteeId: 'accountXXXXXXXXXXXXXXX' }), senderId: await un({ senderId: 'accountBBBBBBBBBBBBBBB' }) };
      // Self-grant (sender = grantee) round trip with the non-extractable key.
      const sw = await C.grantWrap({ senderPriv: A.priv, senderId: 'accountAAAAAAAAAAAAAAA', granteeId: 'accountAAAAAAAAAAAAAAA', granteePub: A.pub, keyring: 'accountAAAAAAAAAAAAAAA', epoch: 1, es });
      const self = await C.grantUnwrap({ granteePriv: back, granteeId: 'accountAAAAAAAAAAAAAAA', granteePub: A.pub, senderId: 'accountAAAAAAAAAAAAAAA', senderPub: A.pub, keyring: 'accountAAAAAAAAAAAAAAA', epoch: 1, wrapped: sw });
      const secret = C.b64u(C.randomBytes(32));
      const token = await C.inviteToken(secret);
      // Stored keyrings: kr:<keyring> with non-extractable keys; maxSeen.
      await C.storeEpoch('accountTESTTESTTESTTEST', 2, es);
      const kr = await C.loadKeyring('accountTESTTESTTESTTEST');
      const e2 = await C.epochKeys(es);
      const ridKr = await C.ridOf(kr.epochs[2].macKey, 'x'), ridE2 = await C.ridOf(e2.macKey, 'x');
      return {
        sameRid: rid1 === rid2, crossA: crossA && crossA.v, crossB: crossB && crossB.v, es0: C.b64u(es0), dk: C.b64u(dk),
        pubLen: A.pub.length, wpLen: A.wrappedPriv.length, privExt: A.priv.extractable, backExt: back && back.extractable, wrongDk, wrongAcct, mismatch,
        wLen: w.length, good: good && C.b64u(good), es: C.b64u(es), bad: Object.fromEntries(Object.entries(bad).map(([k, v]) => [k, v === null])), self: self && C.b64u(self),
        w, gJwk, gPub, aPub: A.pub, fpr: await C.fpr(A.pub), secret, token, tokenHash: await C.inviteTokenHash(token),
        mac: await C.inviteMac(secret, 'inviteIIIIIIIIIIIIIIII', 'accountGGGGGGGGGGGGGGG', gPub),
        krMax: kr.maxSeen, krExt: kr.epochs[2].encKey.extractable, krSame: ridKr === ridE2,
        notifyOk: !!e2.notifyKey && e2.notifyKey.algorithm.name === 'AES-GCM' && e2.watchKey.algorithm.name === 'HMAC',
      };
    `);
    assert(r.sameRid && r.crossA === 1 && r.crossB === 2, 'epoch 0 of the account keyring = today\'s keys (same rids, each decrypts the other\'s records)');
    const z = Buffer.alloc(0);
    const hk = (ikm, salt, info, n = 32) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from(info), n));
    const dk = unb(r.dk);
    assert(r.es0 === b64u(Buffer.concat([hk(dk, z, 'daily-tracker/v1/enc'), hk(dk, z, 'daily-tracker/v1/rid')])), 'epochSecret0 = HKDF(dataKey, "…/enc") ‖ HKDF(dataKey, "…/rid")');
    assert(r.pubLen === 87 && r.wpLen <= 400 && r.privExt === false && r.backExt === false, 'key pair: raw pub 87 chars, wrap ≤ 400 chars, private key non-extractable');
    assert(r.wrongDk === null && r.wrongAcct === null, 'the private key wrap opens only with this dataKey and this account id (aad)');
    assert(r.mismatch === 'KEY_MISMATCH', 'a pub that isn\'t the wrapped key\'s → KEY_MISMATCH');
    assert(r.wLen === 210 && r.good === r.es, 'grant: 157 bytes (210 chars), round trip');
    assert(Object.values(r.bad).every(Boolean), 'grant refuses a different sender key, sender id, keyring, epoch or grantee: ' + JSON.stringify(r.bad));
    assert(r.self === r.es, 'self-grant round trip with the non-extractable private key');
    // Unwrap the grant in Node from the contract's formulas only.
    {
      const w = unb(r.w);
      const ephPub = w.subarray(0, 65), iv = w.subarray(65, 77), ct = w.subarray(77, w.length - 16), tag = w.subarray(w.length - 16);
      const g = crypto.createECDH('prime256v1'); g.setPrivateKey(unb(r.gJwk.d));
      const ikm = Buffer.concat([g.computeSecret(ephPub), g.computeSecret(unb(r.aPub))]);
      const info = 'daily-tracker/v1/grant|hk:householdHHHHHHHHHHH|3|accountAAAAAAAAAAAAAAA|accountGGGGGGGGGGGGGGG';
      const salt = crypto.createHash('sha256').update(Buffer.concat([ephPub, unb(r.gPub)])).digest();
      const K = hk(ikm, salt, info);
      const d = crypto.createDecipheriv('aes-256-gcm', K, iv); d.setAAD(Buffer.from(info)); d.setAuthTag(tag);
      const es = Buffer.concat([d.update(ct), d.final()]);
      assert(b64u(es) === r.es, 'grant encoding matches SYNC.md (ephPub ‖ iv ‖ AES-GCM; K = HKDF(ECDH(eph) ‖ ECDH(static), SHA-256(ephPub ‖ granteePub), info))');
    }
    const fprN = b64u(crypto.createHash('sha256').update(Buffer.concat([Buffer.from('daily-tracker/v1/fpr'), unb(r.aPub)])).digest().subarray(0, 16));
    assert(r.fpr === fprN && r.fpr.length === 22, 'fpr = first 16 bytes of SHA-256("…/fpr" ‖ pub), 22 chars');
    const tokN = b64u(hk(unb(r.secret), z, 'daily-tracker/v1/hh-invite-token'));
    assert(r.token === tokN && r.tokenHash === b64u(crypto.createHash('sha256').update(unb(tokN)).digest()), 'invite token = HKDF(secret, "…/hh-invite-token"), tokenHash = SHA-256(token)');
    const macN = b64u(crypto.createHmac('sha256', hk(unb(r.secret), z, 'daily-tracker/v1/hh-invite-mac')).update(`accept|inviteIIIIIIIIIIIIIIII|accountGGGGGGGGGGGGGGG|${r.gPub}`).digest());
    assert(r.mac === macN, 'acceptance MAC = HMAC(HKDF(secret, "…/hh-invite-mac"), "accept|id|account|pub")');
    assert(r.krMax === 2 && r.krExt === false && r.krSame && r.notifyOk, 'kr:<keyring> stores non-extractable epoch keys (enc, mac, notify, watch) and maxSeen');
    await X.ctx.close();
  }

  // ===== 2. Key pair at the next unlock; epoch-aware sync with epoch 0 =====
  const A = await openApp(browser, { profiles: [['pa', 'Ann', data({ tasks: [task('t1', 'first'), task('t2', 'second')] })]] });
  await S(A.p, `await S.createAccount({ username: 'hhfam', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['pa']); await S.syncNow();`);
  const aid = (await syncSt(A.p)).accountId;
  const keyRow = () => db.prepare('SELECT pub, wrapped_priv FROM account_keys WHERE account_id = ?1').bind(aid).first();
  await waitFor(async () => (await keysInfo(A.p)).hasPriv);
  let ki = await keysInfo(A.p);
  let kr = await keyRow();
  assert(kr && ki.hasPriv && ki.privExtractable === false && ki.privType === 'private' && ki.privAlg === 'ECDH' && ki.pub === kr.pub, 'sign-up: the key pair is made, sent once, and kept non-extractable on this device (pub = the server\'s)');
  const rows0 = (await db.prepare('SELECT rid, epoch, writer, blob FROM records WHERE account_id = ?1 ORDER BY rid').bind(aid).all()).results;
  assert(rows0.length > 0 && rows0.every((x) => x.epoch === 0 && x.writer === null), 'records are written at epoch 0 with no writer');
  const pulls = A.p.__reqs.filter((x) => /\/api\/sync\/pull/.test(x.url));
  const pushes = A.p.__reqs.filter((x) => /\/api\/sync\/push/.test(x.url));
  assert(pulls.length && pulls.every((x) => /epochs=1/.test(x.url)), 'every pull asks for epochs=1');
  assert(pushes.length && pushes.every((x) => JSON.parse(x.body).epoch === 0), 'every push carries epoch 0');
  // rid of a known key under the epoch-0 keys = what the account always had.
  const ridT1 = await S(A.p, `const k = await C.loadKeys(); return C.ridOf(k.macKey, 'pa/task/t1');`);
  assert(rows0.some((x) => x.rid === ridT1), 'rids are unchanged (HMAC with the account\'s own macKey)');

  // An existing account (made before 1.37): no key pair yet. After a reload the approve wrap gives the dataKey: made then.
  await db.prepare('DELETE FROM account_keys WHERE account_id = ?1').bind(aid).run();
  await A.p.evaluate(async () => { const C = await import('./js/syncCrypto.js'); const k = await C.loadKeys(); delete k.priv; delete k.pub; await C.saveKeys(k); });
  A.p.__reqs = [];
  await A.p.reload(); await A.p.waitForTimeout(600);
  await syncNow(A.p);
  await waitFor(async () => (await keysInfo(A.p)).hasPriv);
  kr = await keyRow(); ki = await keysInfo(A.p);
  assert(kr && ki.hasPriv && ki.pub === kr.pub, 'existing account: the key pair is made at the next unlock (the approve wrap after a reload)');
  const unchanged = (await db.prepare('SELECT rid, epoch, blob FROM records WHERE account_id = ?1 ORDER BY rid').bind(aid).all()).results;
  assert(JSON.stringify(unchanged.map((x) => [x.rid, x.blob])) === JSON.stringify(rows0.map((x) => [x.rid, x.blob])), 'no existing record was rewritten');
  // Another sync does not ask again (the key is on this device).
  A.p.__reqs = [];
  await syncNow(A.p); await A.p.waitForTimeout(300);
  assert(!A.p.__reqs.some((x) => /household\/keys/.test(x.url)), 'with the key on the device no household key call is made');

  // A second device signing in fetches the same key pair (never makes another).
  const B = await openApp(browser, {});
  await S(B.p, `await S.signIn({ username: 'hhfam', password: '${PW}' }); await S.syncNow();`);
  await waitFor(async () => (await keysInfo(B.p)).hasPriv);
  ki = await keysInfo(B.p);
  assert(ki.hasPriv && ki.pub === kr.pub && ki.privExtractable === false, 'second device: the existing key pair is fetched and unwrapped (same pub)');
  assert(!B.p.__reqs.some((x) => x.method === 'POST' && /household\/keys$/.test(x.url)), 'second device never sends a new key pair');
  assert((await profData(B.p, 'pa'))?.tasks?.length === 2, 'second device got the data (epoch 0)');

  // The server answers a pub that doesn't belong to the wrapped key: refused, never used.
  const realPub = kr.pub;
  const fakePub = b64u(Buffer.concat([Buffer.from([4]), crypto.randomBytes(64)]));
  await db.prepare('UPDATE account_keys SET pub = ?2 WHERE account_id = ?1').bind(aid, fakePub).run();
  await B.p.evaluate(async () => { const C = await import('./js/syncCrypto.js'); const k = await C.loadKeys(); delete k.priv; delete k.pub; await C.saveKeys(k); });
  await B.p.reload(); await B.p.waitForTimeout(600);
  await syncNow(B.p);
  await waitFor(async () => (await syncSt(B.p)).hhKeyError);
  assert((await syncSt(B.p)).hhKeyError === true && !(await keysInfo(B.p)).hasPriv, 'a mismatching pub: "Your household key doesn\'t match", the key isn\'t kept');
  await db.prepare('UPDATE account_keys SET pub = ?2 WHERE account_id = ?1').bind(aid, realPub).run();
  await B.p.reload(); await B.p.waitForTimeout(600);
  await syncNow(B.p);
  await waitFor(async () => (await keysInfo(B.p)).hasPriv);
  assert((await keysInfo(B.p)).hasPriv && (await syncSt(B.p)).hhKeyError === false, 'with the right pub again: kept, the error clears');

  // ===== 3. A later epoch (as a rotation would leave it) =====
  // A holds epoch 1 of its keyring; the server's keyring moves to 1. A's next edit is written under epoch 1.
  const es1 = b64u(crypto.randomBytes(64));
  await S(A.p, `await C.storeEpoch(a.aid, 1, C.unb64u(a.es));`, { aid, es: es1 });
  await db.prepare('UPDATE accounts SET epoch = 1 WHERE id = ?1').bind(aid).run();
  await mutate(A.p, 'pa', "s.tasks.find((t) => t.id === 't1').title = 'under epoch 1';");
  A.p.__reqs = [];
  assert(await syncNow(A.p), 'A syncs at epoch 1');
  const pushes1 = A.p.__reqs.filter((x) => /\/api\/sync\/push/.test(x.url));
  assert(pushes1.length && pushes1.every((x) => JSON.parse(x.body).epoch === 1), 'pushes now carry epoch 1');
  const e1rows = (await db.prepare('SELECT rid FROM records WHERE account_id = ?1 AND epoch = 1').bind(aid).all()).results;
  const ridE1 = await S(A.p, `const k = await C.epochKeys(C.unb64u(a)); return C.ridOf(k.macKey, 'pa/task/t1');`, es1);
  assert(e1rows.some((x) => x.rid === ridE1) && ridE1 !== ridT1, 'the edit is a new row under epoch 1\'s rid');
  assert((await syncSt(A.p)).hh?.maxSeen?.[aid] === 1, 'the device remembers the highest epoch it has seen');
  // B doesn't hold epoch 1 yet: the row is unreadable there (skipped, nothing applied), B's own edit stays pending.
  await mutate(B.p, 'pa', "s.tasks.find((t) => t.id === 't2').title = 'B offline edit';");
  const okB = await syncNow(B.p);
  assert(okB === false && (await profData(B.p, 'pa')).tasks.find((t) => t.id === 't1').title === 'first', 'without epoch 1 keys: the new row is not applied and B can\'t push (waits)');
  const shB = await B.p.evaluate(async () => (await import('./js/syncCrypto.js')).idb('shadow', 'readonly', (s) => s.get('pa')));
  assert(shB && shB['pa/task/t2'] && shB['pa/task/t2'][3] === 1, 'B\'s edit stays in its outbox');
  // B gets epoch 1 (stage 2: from a grant): reads A's edit, pushes its own under epoch 1.
  await S(B.p, `await C.storeEpoch(a.aid, 1, C.unb64u(a.es)); const st = JSON.parse(localStorage.getItem('dailyTracker:sync')); st.full = true; localStorage.setItem('dailyTracker:sync', JSON.stringify(st));`, { aid, es: es1 });
  await B.p.reload(); await B.p.waitForTimeout(600);
  assert(await syncNow(B.p), 'B syncs once it holds epoch 1');
  assert((await profData(B.p, 'pa')).tasks.find((t) => t.id === 't1').title === 'under epoch 1', 'B reads the epoch-1 row');
  await syncNow(A.p);
  assert((await profData(A.p, 'pa')).tasks.find((t) => t.id === 't2').title === 'B offline edit', 'B\'s pending edit arrived (pushed under epoch 1)');
  // Rows of epoch 0 still read fine on a fresh full pull (mixed epochs).
  const B2 = await openApp(browser, {});
  // (Signing in syncs at once, before the epoch arrives: those rows are skipped; receiving an epoch means a full pull.)
  await S(B2.p, `await S.signIn({ username: 'hhfam', password: '${PW}' }); await C.storeEpoch(a.aid, 1, C.unb64u(a.es));
    const st = JSON.parse(localStorage.getItem('dailyTracker:sync')); st.full = true; localStorage.setItem('dailyTracker:sync', JSON.stringify(st)); await S.syncNow();`, { aid, es: es1 });
  const t2 = (await profData(B2.p, 'pa'))?.tasks || [];
  assert(t2.find((t) => t.id === 't1')?.title === 'under epoch 1' && t2.find((t) => t.id === 't2')?.title === 'B offline edit', 'a new device with both epochs reads the mixed rows');
  // The server rolls the epoch back: refused, nothing is pushed under the old keys.
  await db.prepare('UPDATE accounts SET epoch = 0 WHERE id = ?1').bind(aid).run();
  await mutate(A.p, 'pa', "s.tasks.find((t) => t.id === 't2').title = 'after rollback';");
  A.p.__reqs = [];
  const rb = await syncNow(A.p);
  assert(rb === false && !A.p.__reqs.some((x) => /\/api\/sync\/push/.test(x.url)), 'an epoch lower than one seen: the cycle stops, nothing is pushed');
  assert(/older keys/.test((await syncSt(A.p)).error || ''), 'and says why');
  await db.prepare('UPDATE accounts SET epoch = 1 WHERE id = ?1').bind(aid).run();
  assert(await syncNow(A.p), 'back at epoch 1: syncing again');

  // ===== 4. Sign-out removes every keyring =====
  await S(B.p, `await S.signOut({});`);
  const left = await B.p.evaluate(async () => (await import('./js/syncCrypto.js')).idb('keys', 'readonly', (s) => s.getAllKeys()));
  assert(!left.some((k) => String(k).startsWith('kr:')) && !left.includes('current'), 'sign-out: keys and every kr:* keyring are gone');

  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed ' + (e?.stack || e)); process.exitCode = 1; process.exit(1); });
