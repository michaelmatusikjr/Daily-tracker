// Approve from another device (SYNC.md › Approve from another device) in Miniflare, with real P-256 ECDH in Node:
// the full flow (commitment, 6-digit code, HKDF, AES-GCM wrap of the dataKey), unknown usernames answered like real
// ones, the commitment check, expiry, single approval, the collect window, linkSecret, rate limits, deny, and the link
// as proof for a password reset (and for the Security update of a kdf 1 account).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';

const subtle = crypto.webcrypto.subtle;
const ORIGIN = 'https://app.example.org';
const KEY = 'test-register-key-0123456789';
const SCHEMA = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
let mf, db, ipN = 0;
const freshIp = () => `70.${(ipN >> 8) & 255}.${ipN & 255}.${(ipN++ % 250) + 1}`;
before(async () => {
  mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    scriptPath: new URL('../src/index.js', import.meta.url).pathname, compatibilityDate: '2026-07-01', d1Databases: ['DB'],
    bindings: { ALLOWED_ORIGINS: ORIGIN, REGISTER_KEY: KEY, MAX_ACCOUNTS: '500' },
  });
  db = await mf.getD1Database('DB');
  for (const s of SCHEMA) await db.prepare(s).run();
});
after(async () => { await mf?.dispose(); });

const b64u = (b) => Buffer.from(b).toString('base64url');
const unb64 = (s) => new Uint8Array(Buffer.from(s, 'base64url'));
const rnd = (n) => b64u(crypto.randomBytes(n));
const sha = (...parts) => crypto.createHash('sha256').update(Buffer.concat(parts.map((p) => Buffer.from(p)))).digest();
async function send(method, path, { body, key, token, ip = freshIp() } = {}) {
  const r = await mf.dispatchFetch('https://push.local' + path, {
    method,
    headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...(key ? { 'X-Register-Key': key } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}
let n = 0;
async function create() {
  const u = { username: `link${++n}`, authKey: rnd(32), wrappedPw: rnd(60), pwSalt: rnd(32), recAuth: rnd(32), wrappedRec: rnd(60), recSalt: rnd(32), deviceName: 'iPhone' };
  const r = await send('POST', '/api/account/create', { body: u, key: KEY });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { ...u, ...r.body };
}

// ---- The client side of the protocol (what the app does), with WebCrypto ----
const ecdh = () => subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
const rawPub = async (kp) => new Uint8Array(await subtle.exportKey('raw', kp.publicKey));
async function linkKey(priv, peerRaw, linkId) {
  const peer = await subtle.importKey('raw', peerRaw, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await subtle.deriveBits({ name: 'ECDH', public: peer }, priv, 256);
  const hk = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new TextEncoder().encode(linkId), info: new TextEncoder().encode('daily-tracker/v1/link') }, hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
/** The 6-digit code both screens show. */
const code = (linkId, pubN, pubO, nonceN) => String(sha(Buffer.from('daily-tracker/v1/link-sas'), Buffer.from(linkId), pubN, pubO, nonceN).readUInt32BE(0) % 1000000).padStart(6, '0');
/** N's start: its key pair, nonce, secret and the commitment. */
async function newDevice(username, deviceName = 'New iPad', ip) {
  const kp = await ecdh();
  const pubN = await rawPub(kp), nonceN = crypto.randomBytes(16), linkSecret = crypto.randomBytes(32);
  const r = await send('POST', '/api/link/start', { ip, body: { username, commit: b64u(sha(pubN, nonceN)), secretHash: b64u(sha(linkSecret)), deviceName } });
  return { kp, pubN, nonceN, linkSecret: b64u(linkSecret), res: r, linkId: r.body.linkId };
}
const poll = (N, secret = N.linkSecret) => send('POST', `/api/link/${N.linkId}/poll`, { body: { linkSecret: secret } });
const reveal = (N, over = {}) => send('POST', `/api/link/${N.linkId}/reveal`, { body: { linkSecret: N.linkSecret, pubN: b64u(N.pubN), nonceN: b64u(N.nonceN), ...over } });
const pending = (token) => send('GET', '/api/link/pending', { token });
/** O: offer, then (after N's reveal) check the commitment, compare the codes, wrap the dataKey and approve. */
async function offer(token, linkId) {
  const kp = await ecdh();
  const pubO = await rawPub(kp);
  return { kp, pubO, res: await send('POST', `/api/link/${linkId}/offer`, { token, body: { pubO: b64u(pubO) } }) };
}
async function approve(token, linkId, O, dataKey, typedCode) {
  const l = (await pending(token)).body.links.find((x) => x.id === linkId);
  assert.equal(l.state, 'revealed');
  const pubN = unb64(l.pubN), nonceN = unb64(l.nonceN);
  if (b64u(sha(pubN, nonceN)) !== l.commit) return { refused: 'commitment' };
  if (typedCode !== code(linkId, pubN, O.pubO, nonceN)) return { refused: 'code' };
  const K = await linkKey(O.kp.privateKey, pubN, linkId);
  const iv = crypto.randomBytes(12);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(linkId) }, K, dataKey));
  return send('POST', `/api/link/${linkId}/approve`, { token, body: { wrapped: b64u(Buffer.concat([iv, ct])) } });
}
async function unwrap(N, pubO, wrapped) {
  const K = await linkKey(N.kp.privateKey, pubO, N.linkId);
  const w = unb64(wrapped);
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: w.slice(0, 12), additionalData: new TextEncoder().encode(N.linkId) }, K, w.slice(12)));
}
/** The whole flow up to N's approved poll. */
async function fullFlow(a, dataKey = crypto.randomBytes(32)) {
  const N = await newDevice(a.username);
  const O = await offer(a.token, N.linkId);
  assert.equal(O.res.status, 200, JSON.stringify(O.res.body));
  const p = await poll(N);
  assert.deepEqual([p.body.state, p.body.pubO], ['offer', b64u(O.pubO)]);
  assert.equal((await reveal(N)).status, 200);
  const shown = code(N.linkId, N.pubN, unb64(p.body.pubO), N.nonceN); // N's screen
  const ap = await approve(a.token, N.linkId, O, dataKey, shown);
  assert.equal(ap.status, 200, JSON.stringify(ap.body));
  const got = await poll(N);
  assert.equal(got.body.state, 'approved');
  return { N, O, got, dataKey };
}

test('full flow: O approves with the typed code; N gets a session and the dataKey; collected once', async () => {
  const a = await create();
  const N = await newDevice(a.username);
  assert.equal(N.res.status, 200);
  assert.match(N.linkId, /^[A-Za-z0-9_-]{22}$/);
  assert.ok(Math.abs(N.res.body.expiresAt - (N.res.body.now + 10 * 60000)) < 1000, '10 minutes');
  assert.deepEqual((await poll(N)).body.state, 'pending');
  // O sees it in its next sync cycle.
  const pend = await pending(a.token);
  assert.equal(pend.status, 200);
  const l = pend.body.links.find((x) => x.id === N.linkId);
  assert.deepEqual([l.deviceName, l.state, l.pubN, l.commit], ['New iPad', 'pending', null, b64u(sha(N.pubN, N.nonceN))]);
  assert.equal((await send('POST', `/api/link/${N.linkId}/approve`, { token: a.token, body: { wrapped: rnd(60) } })).status, 409, 'nothing to approve before offer and reveal');
  const O = await offer(a.token, N.linkId);
  assert.equal(O.res.status, 200);
  assert.equal((await offer(a.token, N.linkId)).res.status, 409, 'one offer');
  const p = await poll(N);
  assert.equal(p.body.state, 'offer');
  assert.equal((await reveal(N)).status, 200);
  assert.equal((await reveal(N)).status, 409, 'one reveal');
  assert.equal((await poll(N)).body.state, 'revealed');
  const shown = code(N.linkId, N.pubN, unb64(p.body.pubO), N.nonceN);
  assert.match(shown, /^\d{6}$/);
  // A wrong code typed on O: nothing is sent.
  const wrongCode = String((Number(shown) + 1) % 1000000).padStart(6, '0');
  assert.deepEqual(await approve(a.token, N.linkId, O, crypto.randomBytes(32), wrongCode), { refused: 'code' });
  const dataKey = crypto.randomBytes(32);
  assert.equal((await approve(a.token, N.linkId, O, dataKey, shown)).status, 200);
  assert.equal((await send('POST', `/api/link/${N.linkId}/approve`, { token: a.token, body: { wrapped: rnd(60) } })).status, 409, 'approves once');
  assert.ok(!(await pending(a.token)).body.links.some((x) => x.id === N.linkId), 'no longer pending');
  const got = await poll(N);
  assert.deepEqual([got.body.state, got.body.accountId, got.body.username, got.body.pwSalt, got.body.kdf], ['approved', a.accountId, a.username, a.pwSalt, 2]);
  assert.deepEqual([...await unwrap(N, O.pubO, got.body.wrapped)], [...dataKey], 'N unwraps the dataKey');
  const me = await send('GET', '/api/account', { token: got.body.token });
  assert.equal(me.status, 200);
  assert.equal(me.body.sessions.find((s) => s.current).deviceName, 'New iPad');
  assert.equal((await db.prepare('SELECT via FROM sessions WHERE id = ?1').bind(got.body.sessionId).first()).via, 'link');
  const again = await poll(N);
  assert.deepEqual([again.body.state, again.body.token, again.body.wrapped], ['collected', undefined, undefined], 'the session is handed out once');
  // What the server keeps: public keys, the commitment, ciphertext; never the secret.
  const row = await db.prepare('SELECT * FROM links WHERE id = ?1').bind(N.linkId).first();
  assert.ok(!JSON.stringify(row).includes(N.linkSecret));
  assert.equal(row.secret_hash, b64u(sha(unb64(N.linkSecret))));
});

test('unknown username: exactly the same answer, a row nobody sees; 3 open links per account, more are silently ignored', async () => {
  const a = await create();
  const known = await newDevice(a.username), unknown = await newDevice('nobody-at-all');
  assert.equal(unknown.res.status, 200);
  assert.deepEqual(Object.keys(unknown.res.body).sort(), Object.keys(known.res.body).sort());
  assert.equal((await db.prepare('SELECT account_id FROM links WHERE id = ?1').bind(unknown.linkId).first()).account_id, null);
  assert.equal((await poll(unknown)).body.state, 'pending', 'N just waits');
  await db.prepare('UPDATE links SET expires_at = 1 WHERE id = ?1').bind(unknown.linkId).run();
  assert.equal((await poll(unknown)).body.state, 'expired');
  // Open links: 3 per account.
  await newDevice(a.username); await newDevice(a.username);
  const fourth = await newDevice(a.username);
  assert.equal(fourth.res.status, 200);
  assert.equal((await db.prepare('SELECT account_id FROM links WHERE id = ?1').bind(fourth.linkId).first()).account_id, null);
  assert.equal((await pending(a.token)).body.links.length, 3);
  // Another account can't see or answer them.
  const b = await create();
  assert.equal((await pending(b.token)).body.links.length, 0);
  assert.equal((await offer(b.token, known.linkId)).res.status, 404);
  assert.equal((await send('GET', '/api/link/pending')).status, 401, 'pending needs a session');
});

test('commitment mismatch refused (server and O), linkSecret required, bad keys refused', async () => {
  const a = await create();
  const N = await newDevice(a.username);
  const O = await offer(a.token, N.linkId);
  assert.equal((await reveal(N, { nonceN: rnd(16) })).status, 400, 'pubN/nonceN must match the commitment');
  const other = await ecdh();
  assert.equal((await reveal(N, { pubN: b64u(await rawPub(other)) })).status, 400, 'a swapped key fails the commitment');
  assert.equal((await reveal(N, { linkSecret: rnd(32) })).status, 404, 'wrong linkSecret');
  assert.equal((await poll(N, rnd(32))).status, 404);
  assert.equal((await poll(N, 'x')).status, 400);
  assert.equal((await send('POST', `/api/link/${rnd(16)}/poll`, { body: { linkSecret: N.linkSecret } })).status, 404, 'unknown id');
  assert.equal((await send('POST', `/api/link/${N.linkId}/offer`, { token: a.token, body: { pubO: b64u(await rawPub(other)) } })).status, 409, 'already offered');
  const N2 = await newDevice(a.username);
  assert.equal((await send('POST', `/api/link/${N2.linkId}/offer`, { token: a.token, body: { pubO: rnd(64) } })).status, 400, 'not a P-256 point length');
  // A server that swapped N's public key after the commitment: O refuses (nothing is sent).
  assert.equal((await reveal(N)).status, 200);
  await db.prepare('UPDATE links SET pub_n = ?2 WHERE id = ?1').bind(N.linkId, b64u(await rawPub(other))).run();
  assert.deepEqual(await approve(a.token, N.linkId, O, crypto.randomBytes(32), '000000'), { refused: 'commitment' });
  assert.equal((await db.prepare('SELECT wrapped FROM links WHERE id = ?1').bind(N.linkId).first()).wrapped, null);
});

test('expiry, deny, only the offering session approves, the 2-minute collect window', async () => {
  const a = await create();
  // Expired before approval.
  let N = await newDevice(a.username);
  await db.prepare('UPDATE links SET expires_at = ?2 WHERE id = ?1').bind(N.linkId, Date.now() - 1).run();
  assert.equal((await offer(a.token, N.linkId)).res.status, 409);
  assert.equal((await poll(N)).body.state, 'expired');
  // Deny.
  N = await newDevice(a.username);
  assert.equal((await send('POST', `/api/link/${N.linkId}/deny`, { token: a.token, body: {} })).status, 200);
  assert.equal((await poll(N)).body.state, 'denied');
  assert.equal((await offer(a.token, N.linkId)).res.status, 409, 'denied: no offer');
  // Another session of the same account can't approve what this one offered.
  const second = (await send('POST', '/api/account/login', { body: { username: a.username, authKey: a.authKey, deviceName: 'Mac' } })).body.token;
  N = await newDevice(a.username);
  const O = await offer(a.token, N.linkId);
  const p = await poll(N);
  await reveal(N);
  const shown = code(N.linkId, N.pubN, unb64(p.body.pubO), N.nonceN);
  const r = await approve(second, N.linkId, O, crypto.randomBytes(32), shown);
  assert.equal(r.status, 409);
  assert.ok((await pending(second)).body.links.find((x) => x.id === N.linkId).mine === false);
  // Collect window: approved more than 2 minutes ago → expired, no session.
  assert.equal((await approve(a.token, N.linkId, O, crypto.randomBytes(32), shown)).status, 200);
  await db.prepare('UPDATE links SET approved_at = ?2 WHERE id = ?1').bind(N.linkId, Date.now() - 3 * 60000).run();
  const late = await poll(N);
  assert.deepEqual([late.body.state, late.body.token], ['expired', undefined]);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE account_id = ?1 AND via = 'link'").bind(a.accountId).first()).n, 0);
});

test('rate limits: start 5/h per IP and 10/h per username; offer/approve/deny 20/h per account; poll 600/h per link', async () => {
  const a = await create();
  const ip = freshIp();
  for (let i = 0; i < 5; i++) assert.equal((await newDevice('ghost-' + i, 'x', ip)).res.status, 200);
  assert.equal((await newDevice(a.username, 'x', ip)).res.status, 429, 'per IP');
  const b = await create();
  for (let i = 0; i < 10; i++) assert.equal((await newDevice(b.username)).res.status, 200);
  const u1 = await newDevice(b.username), u2 = await newDevice('ghost-name-x');
  assert.equal(u1.res.status, 429, 'per username');
  for (let i = 0; i < 10; i++) await newDevice('ghost-name-y');
  assert.deepEqual([(await newDevice('ghost-name-y')).res.status], [429], 'unknown names count the same');
  assert.equal(u2.res.status, 200);
  // Owner actions.
  const c = await create();
  const win = Math.floor(Date.now() / 3600000);
  await db.prepare('INSERT OR REPLACE INTO rate (key, win, count) VALUES (?1, ?2, 20)').bind('lnk:' + c.accountId, win).run();
  const N = await newDevice(c.username);
  assert.equal((await offer(c.token, N.linkId)).res.status, 429);
  assert.equal((await send('POST', `/api/link/${N.linkId}/deny`, { token: c.token, body: {} })).status, 429);
  await db.prepare('INSERT OR REPLACE INTO rate (key, win, count) VALUES (?1, ?2, 600)').bind('lpoll:' + N.linkId, win).run();
  assert.equal((await poll(N)).status, 429);
});

test('the link as proof: Set a new password ends every other session except the approver; 15 minutes, single use; a kdf 1 account switches with it', async () => {
  const a = await create();
  const third = (await send('POST', '/api/account/login', { body: { username: a.username, authKey: a.authKey, deviceName: 'Old laptop' } })).body.token;
  const { N, got } = await fullFlow(a);
  const proof = { linkId: N.linkId, linkSecret: N.linkSecret };
  const change = (p, token = got.body.token) => send('POST', '/api/account/password', { token, body: { newAuthKey: rnd(32), newWrappedPw: rnd(60), pwSalt: rnd(32), proof: p } });
  assert.equal((await change({ linkId: N.linkId, linkSecret: rnd(32) })).status, 403, 'wrong secret');
  const b = await create();
  assert.equal((await change(proof, b.token)).status, 403, 'another account');
  assert.equal((await change(proof)).status, 200);
  assert.equal((await send('GET', '/api/account', { token: third })).status, 401, 'other sessions end');
  assert.equal((await send('GET', '/api/account', { token: a.token })).status, 200, 'the approving device stays signed in');
  assert.equal((await send('GET', '/api/account', { token: got.body.token })).status, 200);
  assert.equal((await change(proof)).status, 403, 'single use');
  // 15 minutes after approval.
  const second = await fullFlow(a);
  await db.prepare('UPDATE links SET approved_at = ?2 WHERE id = ?1').bind(second.N.linkId, Date.now() - 16 * 60000).run();
  assert.equal((await change({ linkId: second.N.linkId, linkSecret: second.N.linkSecret }, second.got.body.token)).status, 403, 'expired proof');
  // A kdf 1 account: the reset after an approval is the Security update with the link proof.
  const c = await create();
  await db.prepare('UPDATE accounts SET kdf = 1, pw_kdf_salt = NULL, rec_kdf_salt = NULL WHERE id = ?1').bind(c.accountId).run();
  const other = (await send('POST', '/api/account/login', { body: { username: c.username, authKey: c.authKey, deviceName: 'Old laptop' } })).body.token;
  const f = await fullFlow(c);
  assert.equal(f.got.body.kdf, 1);
  assert.equal(f.got.body.pwSalt, crypto.createHash('sha256').update('daily-tracker/v1/' + c.username).digest('base64url'));
  const sw = { proof: { linkId: f.N.linkId, linkSecret: f.N.linkSecret }, newAuthKey: rnd(32), newWrappedPw: rnd(60), pwSalt: rnd(32), recovery: { mode: 'none' }, prf: [] };
  const r = await send('POST', '/api/account/kdf/switch', { token: f.got.body.token, body: sw });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await db.prepare('SELECT kdf FROM accounts WHERE id = ?1').bind(c.accountId).first()).kdf, 2);
  assert.equal((await send('GET', '/api/account', { token: other })).status, 401, 'a reset: other sessions end');
  assert.equal((await send('GET', '/api/account', { token: c.token })).status, 200, 'except the approver');
});
