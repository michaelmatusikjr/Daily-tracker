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
  await ctx.route('**/api/sync/convert*', (r) => r.abort()); // encrypted rows and epochs: hold back the 2.9.0 switch (t120)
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
        mac: await C.inviteMac(secret, 'inviteIIIIIIIIIIIIIIII', 'accountGGGGGGGGGGGGGGG', gPub, 'owner'),
        macM: await C.inviteMac(secret, 'inviteIIIIIIIIIIIIIIII', 'accountGGGGGGGGGGGGGGG', gPub, 'member'),
        frag: C.inviteFragment('inviteIIIIIIIIIIIIIIII', secret, await C.fpr(A.pub), 'owner'),
        fragBad: [C.parseInviteFragment('#hh=inviteIIIIIIIIIIIIIIII.' + secret + '.' + (await C.fpr(A.pub))), C.parseInviteFragment('#hh=inviteIIIIIIIIIIIIIIII.' + secret + '.' + (await C.fpr(A.pub)) + '.x')],
        pk: await (async () => { const k = await C.privateKeys(dk); const r = await C.ridOf(k.macKey, 'acct/registerKey'); const b = await C.encryptRecord(k.encKey, r, { k: 'acct/registerKey', v: 'x' }); return { rid: r, blob: b, ext: k.encKey.extractable || k.macKey.extractable, ridOld: await C.ridOf(old.macKey, 'acct/registerKey') }; })(),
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
    const macN = b64u(crypto.createHmac('sha256', hk(unb(r.secret), z, 'daily-tracker/v1/hh-invite-mac')).update(`accept|inviteIIIIIIIIIIIIIIII|accountGGGGGGGGGGGGGGG|${r.gPub}|owner`).digest());
    assert(r.mac === macN && r.macM !== r.mac, 'acceptance MAC = HMAC(HKDF(secret, "…/hh-invite-mac"), "accept|id|account|pub|role"): the role is bound');
    assert(r.frag === `hh=inviteIIIIIIIIIIIIIIII.${r.secret}.${r.fpr}.o`, 'invite fragment carries the role (hh=id.secret.fpr.o|m)');
    const pf = await S(X.p, `return C.parseInviteFragment('#' + a);`, r.frag);
    assert(pf && pf.role === 'owner' && pf.id === 'inviteIIIIIIIIIIIIIIII' && pf.secret === r.secret && pf.fpr === r.fpr && r.fragBad.every((x) => x === null), 'the fragment parses back; without a valid role it is refused');
    {
      // Account-private keys (QA H2): HKDF(dataKey, empty, "…/acct-private", 512) = enc ‖ mac, never the shared keys.
      const pr = hk(dk, z, 'daily-tracker/v1/acct-private', 64);
      const ridN = b64u(crypto.createHmac('sha256', pr.subarray(32)).update('acct/registerKey').digest());
      const bl = unb(r.pk.blob);
      const d = crypto.createDecipheriv('aes-256-gcm', pr.subarray(0, 32), bl.subarray(0, 12)); d.setAAD(Buffer.from(r.pk.rid)); d.setAuthTag(bl.subarray(bl.length - 16));
      let v = null; try { v = JSON.parse(Buffer.concat([d.update(bl.subarray(12, bl.length - 16)), d.final()]).toString()).v; } catch { /* below */ }
      assert(r.pk.rid === ridN && r.pk.rid !== r.pk.ridOld && v === 'x' && r.pk.ext === false, 'private keys = HKDF(dataKey, "…/acct-private", 512): enc ‖ mac, own rid namespace, non-extractable');
    }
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
  await S(B.p, `await S.storeKeyringEpoch(a.aid, 1, C.unb64u(a.es));`, { aid, es: es1 });
  assert((await syncSt(B.p)).full === true, 'receiving an epoch of its own keyring: the next cycle pulls everything');
  await B.p.reload(); await B.p.waitForTimeout(600);
  assert(await syncNow(B.p), 'B syncs once it holds epoch 1');
  assert((await profData(B.p, 'pa')).tasks.find((t) => t.id === 't1').title === 'under epoch 1', 'B reads the epoch-1 row');
  await syncNow(A.p);
  assert((await profData(A.p, 'pa')).tasks.find((t) => t.id === 't2').title === 'B offline edit', 'B\'s pending edit arrived (pushed under epoch 1)');
  // Rows of epoch 0 still read fine on a fresh full pull (mixed epochs).
  const B2 = await openApp(browser, {});
  // Signing in syncs at once, before the epoch arrives: those rows are passed over, so that full pull is incomplete
  // (QA M3): no profile is built from it and `full` stays set. Receiving the epoch pulls everything again.
  await S(B2.p, `await S.signIn({ username: 'hhfam', password: '${PW}' }); await S.syncNow();`);
  const st2 = await syncSt(B2.p);
  assert(!(await profData(B2.p, 'pa')) && st2.full === true && !(st2.synced || []).includes('pa') && !st2.pulled, 'a full pull missing an epoch builds no profile and keeps full set');
  await S(B2.p, `await S.storeKeyringEpoch(a.aid, 1, C.unb64u(a.es)); await S.syncNow();`, { aid, es: es1 });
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

  // ===== 3b. Account-private register key (QA H2) and owner-write rules on pull (QA M2) =====
  {
    const SV = await A.p.evaluate(async () => (await import('./js/store.js')).SCHEMA_VERSION);
    const Cp = await openApp(browser, { profiles: [['pc', 'Cat', data({ tasks: [task('c1', 'mine')] })]] });
    await S(Cp.p, `await S.createAccount({ username: 'hhrk', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['pc']); await S.syncNow();`);
    const cid = (await syncSt(Cp.p)).accountId;
    const rows = async () => (await db.prepare('SELECT rid, t, dev, blob, private, writer FROM records WHERE account_id = ?1').bind(cid).all()).results;
    const dec = (row, priv) => S(Cp.p, `const k = await C.loadKeys(); return C.decryptRecord(a.priv ? k.pEnc : k.encKey, a.rid, a.blob);`, { rid: row.rid, blob: row.blob, priv });
    const ridShared = await S(Cp.p, `const k = await C.loadKeys(); return C.ridOf(k.macKey, 'acct/registerKey');`);
    let rs = await rows();
    const pRow = rs.find((x) => x.private === 1);
    assert(pRow && (await dec(pRow, true))?.v === RKEY && !rs.some((x) => x.rid === ridShared), 'the register key goes up only as a private record (never under the shared keys)');
    // A 1.36 device writes the shared record (no epoch, own keys) with a newer key.
    const LEG = 'legacy-register-key-2';
    const legT = Date.now() + 1000, legDev = b64u(crypto.randomBytes(16));
    const enc = await S(Cp.p, `const k = await C.loadKeys(); const rid = await C.ridOf(k.macKey, a.k); return { rid, blob: await C.encryptRecord(k.encKey, rid, { k: a.k, v: a.v, t: a.t, dev: a.dev, sv: a.sv }) };`, { k: 'acct/registerKey', v: LEG, t: legT, dev: legDev, sv: SV });
    const tok = (await syncSt(Cp.p)).token;
    const legacyPush = (rec, t, d) => fetch(API + '/api/sync/push', { method: 'POST', headers: { Origin: 'http://localhost:8080', 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ records: [{ rid: rec.rid, t, dev: d, blob: rec.blob }] }) });
    assert((await legacyPush(enc, legT, legDev)).status === 200, 'a 1.36-style push of the shared record is still accepted');
    assert(await syncNow(Cp.p), 'the 1.37 device syncs');
    rs = await rows();
    const leg = rs.find((x) => x.rid === ridShared), pv = rs.find((x) => x.private === 1);
    const legV = await dec(leg, false);
    assert(legV && legV.v === null && legV.t > legT, 'migration: the shared record is tombstoned (a newer edit time)');
    assert((await dec(pv, true))?.v === LEG && pv.t === legT, 'the newest key moved to the private record (keeping its edit time)');
    assert((await lsJSON(Cp.p, 'dailyTracker:pushConfig')).registerKey === LEG && !(await syncSt(Cp.p)).legacyRk, 'this device took the newer key; nothing left to migrate');
    // A device of 1.36 ignores that tombstone (its decrypt path keeps its key); a new 1.37 device reads the private record.
    const D = await openApp(browser, {});
    await S(D.p, `await S.signIn({ username: 'hhrk', password: '${PW}' }); await S.syncNow();`);
    assert((await lsJSON(D.p, 'dailyTracker:pushConfig')).registerKey === LEG, 'a second device gets the register key from the private record');
    // Upgrade path: keys stored before 1.37 (no private keys) and a fresh legacy write: derived at the next unlock, then
    // everything is pulled again and migrated.
    const LEG2 = 'legacy-register-key-3', leg2T = Date.now() + 2000;
    const enc2 = await S(Cp.p, `const k = await C.loadKeys(); const rid = await C.ridOf(k.macKey, a.k); return { rid, blob: await C.encryptRecord(k.encKey, rid, { k: a.k, v: a.v, t: a.t, dev: a.dev, sv: a.sv }) };`, { k: 'acct/registerKey', v: LEG2, t: leg2T, dev: legDev, sv: SV });
    await Cp.p.evaluate(async () => { const C = await import('./js/syncCrypto.js'); const k = await C.loadKeys(); delete k.pEnc; delete k.pMac; await C.saveKeys(k); });
    assert((await legacyPush(enc2, leg2T, legDev)).status === 200, 'another legacy write');
    await Cp.p.reload(); await Cp.p.waitForTimeout(600);
    await syncNow(Cp.p);
    await waitFor(async () => (await Cp.p.evaluate(async () => !!(await (await import('./js/syncCrypto.js')).loadKeys())?.pEnc)));
    await waitFor(async () => { await syncNow(Cp.p); const r = (await rows()).find((x) => x.private === 1); return r && r.t === leg2T; });
    rs = await rows();
    assert((await dec(rs.find((x) => x.private === 1), true))?.v === LEG2 && (await dec(rs.find((x) => x.rid === ridShared), false))?.v === null, 'upgrade: private keys derived at the next unlock, the legacy record migrated');
    // QA re-check 2: the server refuses the private record twice → it is set aside, and the legacy tombstone of the
    // same push with it (the shared record stays the account's copy until the private one is in).
    await sleep(Math.max(0, leg2T + 5 - Date.now())); // past every earlier (future) time, so a restamp to "now" is newest
    const LEG3 = 'legacy-register-key-4', leg3T = Date.now();
    const enc3 = await S(Cp.p, `const k = await C.loadKeys(); const rid = await C.ridOf(k.macKey, a.k); return { rid, blob: await C.encryptRecord(k.encKey, rid, { k: a.k, v: a.v, t: a.t, dev: a.dev, sv: a.sv }) };`, { k: 'acct/registerKey', v: LEG3, t: leg3T, dev: legDev, sv: SV });
    assert((await legacyPush(enc3, leg3T, legDev)).status === 200, 'a third legacy write');
    let refused = 0;
    await Cp.ctx.route(API + '/api/sync/push*', (route) => {
      const b = route.request().postData() || '';
      if (/"private":true/.test(b)) { refused++; return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'records[0]: refused for this test' }) }); }
      return route.continue();
    });
    await syncNow(Cp.p);
    rs = await rows();
    assert(refused === 2 && (await dec(rs.find((x) => x.rid === ridShared), false))?.v === LEG3, 'a private record refused twice: the legacy tombstone is dropped with it (the shared record stays)');
    await Cp.ctx.unroute(API + '/api/sync/push*');
    await syncNow(Cp.p);
    rs = await rows();
    assert((await dec(rs.find((x) => x.private === 1), true))?.v === LEG3 && (await dec(rs.find((x) => x.rid === ridShared), false))?.v === null, 'accepted next time: migrated');
    // M2: rows written by another account (an owner): task/habit/log apply; meta tombstones, acct/* and other kinds don't.
    const OWN = 'accountOWNERxxxxxxxxxx', odev = b64u(crypto.randomBytes(16));
    const inject = async (k, v) => {
      const t = Date.now() + 3000;
      const e = await S(Cp.p, `const k = await C.loadKeys(); const rid = await C.ridOf(k.macKey, a.k); return { rid, blob: await C.encryptRecord(k.encKey, rid, { k: a.k, v: a.v, t: a.t, dev: a.dev, sv: a.sv }) };`, { k, v, t, dev: odev, sv: SV });
      const { seq } = await db.prepare('SELECT seq FROM accounts WHERE id = ?1').bind(cid).first();
      await db.prepare('INSERT OR REPLACE INTO records (account_id, rid, seq, t, dev, blob, epoch, writer) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7)').bind(cid, e.rid, seq + 1, t, odev, e.blob, OWN).run();
      await db.prepare('UPDATE accounts SET seq = seq + 1 WHERE id = ?1').bind(cid).run();
    };
    await inject('pc/task/c9', task('c9', 'from an owner'));
    await inject('pc/meta', null);
    await inject('acct/registerKey', 'owner-planted-key-1');
    await inject('pc/journal/' + TODAY, { text: 'owner wrote this' });
    const sk0 = (await syncSt(Cp.p)).skipped;
    assert(await syncNow(Cp.p), 'syncs with rows from another writer');
    const dc = await profData(Cp.p, 'pc');
    assert(dc && dc.tasks.some((t) => t.id === 'c9' && t.title === 'from an owner'), 'an owner\'s task edit applies');
    assert(dc && !(dc.journal || {})[TODAY], 'an owner\'s journal write is ignored');
    assert((await lsJSON(Cp.p, 'dailyTracker:profiles')).profiles.some((x) => x.id === 'pc'), 'an owner\'s meta tombstone never deletes the profile');
    assert((await lsJSON(Cp.p, 'dailyTracker:pushConfig')).registerKey === LEG3, 'an acct/* record from another writer is never applied');
    assert((await syncSt(Cp.p)).skipped === sk0, 'ignored rows don\'t count as unreadable (photo clean-up isn\'t paused)');
    await D.ctx.close(); await Cp.ctx.close();
  }

  // ===== 3c. A server before 1.9.0 (no householdApi): the register key stays the shared record (QA re-check 1) =====
  {
    const O = await openApp(browser, { profiles: [['po', 'Ola', data()]] });
    await O.ctx.route(API + '/api/health', async (route) => {
      const r = await route.fetch(); const j = await r.json(); delete j.householdApi;
      return route.fulfill({ response: r, body: JSON.stringify(j) });
    });
    await O.p.reload(); await O.p.waitForTimeout(500);
    await S(O.p, `await S.createAccount({ username: 'hhold', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['po']); await S.syncNow();`);
    const oid = (await syncSt(O.p)).accountId;
    const ors = (await db.prepare('SELECT rid, blob, private FROM records WHERE account_id = ?1').bind(oid).all()).results;
    const oRid = await S(O.p, `const k = await C.loadKeys(); return C.ridOf(k.macKey, 'acct/registerKey');`);
    const oRow = ors.find((x) => x.rid === oRid);
    const oV = oRow && await S(O.p, `const k = await C.loadKeys(); return C.decryptRecord(k.encKey, a.rid, a.blob);`, { rid: oRow.rid, blob: oRow.blob });
    assert(!ors.some((x) => x.private) && oV?.v === RKEY && !!(await syncSt(O.p)).rk, 'older server: the register key goes up as the shared record (as before 1.37), no private record');
    await O.ctx.close();
  }

  // ===== 4. Sign-out removes every keyring =====
  await S(B.p, `await S.signOut({});`);
  const left = await B.p.evaluate(async () => (await import('./js/syncCrypto.js')).idb('keys', 'readonly', (s) => s.getAllKeys()));
  assert(!left.some((k) => String(k).startsWith('kr:')) && !left.includes('current'), 'sign-out: keys and every kr:* keyring are gone');

  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed ' + (e?.stack || e)); process.exitCode = 1; process.exit(1); });
