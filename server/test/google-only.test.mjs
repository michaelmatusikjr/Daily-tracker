// Google-only mode (GOOGLE_ONLY=1, Dec 2026): passwords and passkeys are refused, Google is the only way in and the only proof.
// served as Google's JWKS (through Miniflare's outbound service, so nothing leaves the machine), nonce = single-use
// server challenge, and the login / create / link / unlink / confirm endpoints.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';

const ORIGIN = 'https://app.example.org';
const REGISTER_KEY = 'test-register-key-0123456789';
const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const SCHEMA = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
const b64u = (b) => Buffer.from(b).toString('base64url');
const rnd = (n) => b64u(crypto.randomBytes(n));

// Google's signing key (and an attacker's key that isn't published).
const google = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const evil = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'test-kid-1';
let jwksFetches = 0, jwksMaxAge = 3600, jwksFail = false;
const jwks = () => ({ keys: [{ ...google.publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' }] });

let mf, db;
let ipN = 0;
const freshIp = () => `30.${(ipN >> 8) & 255}.${ipN & 255}.${(ipN++ % 250) + 1}`;
before(async () => {
  mf = new Miniflare({
    modules: true,
    modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }], modulesRoot: new URL('../..', import.meta.url).pathname,
    scriptPath: new URL('../src/index.js', import.meta.url).pathname,
    compatibilityDate: '2026-07-01',
    d1Databases: ['DB'],
    bindings: { ALLOWED_ORIGINS: ORIGIN, REGISTER_KEY, MAX_ACCOUNTS: '100', GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_ONLY: '1' },
    // The Worker's only outbound request here is Google's key set: answer it locally.
    outboundService: (req) => {
      if (req.url === 'https://www.googleapis.com/oauth2/v3/certs') { jwksFetches++; if (jwksFail) return new Response('down', { status: 503 }); return new Response(JSON.stringify(jwks()), { headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${jwksMaxAge}` } }); }
      return new Response('blocked in tests', { status: 599 });
    },
  });
  db = await mf.getD1Database('DB');
  for (const stmt of SCHEMA) await db.prepare(stmt).run();
});
after(async () => { await mf?.dispose(); });

function call(method, path, { body, token, ip, headers = {}, key } = {}) {
  return mf.dispatchFetch('https://push.local' + path, {
    method,
    headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'X-App-Api': '3', 'CF-Connecting-IP': ip || freshIp(), ...(key ? { 'X-Register-Key': key } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const send = async (...a) => { const r = await call(...a); return { status: r.status, body: await r.json() }; };

/** A Google ID token (RS256), with any claim or header overridden. */
function idToken(claims = {}, { key = google.privateKey, kid = KID, alg = 'RS256' } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg, kid, typ: 'JWT' }));
  const body = b64u(JSON.stringify({ iss: 'https://accounts.google.com', aud: CLIENT_ID, azp: CLIENT_ID, sub: '1000001', email: 'someone@example.com', iat: now, exp: now + 3600, ...claims }));
  const sig = b64u(crypto.sign('RSA-SHA256', Buffer.from(head + '.' + body), key));
  return `${head}.${body}.${sig}`;
}
async function options(ip) {
  const r = await send('POST', '/api/google/options', { body: {}, ip });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
}
/** A fresh challenge and a token bound to it. */
async function signed(claims = {}, opts = {}) {
  const o = await options();
  return { challengeId: o.challengeId, idToken: idToken({ nonce: o.nonce, ...claims }, opts) };
}
let n = 0;
/** A Google-only account (no authKey sent), optionally with an old password verifier left in the database. */
async function create({ oldPassword = false } = {}) {
  const u = { username: `gonly${++n}`, deviceName: 'iPhone', sub: `sub-${n}-${crypto.randomUUID()}` };
  const r = await send('POST', '/api/google/create', { body: { username: u.username, deviceName: u.deviceName, ...(await signed({ sub: u.sub })) }, key: REGISTER_KEY });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  if (oldPassword) await db.prepare("UPDATE accounts SET auth_hash = 'ab', auth_salt = 'AAAAAAAAAAAAAAAAAAAAAA', pw_kdf_salt = 'x' WHERE id = ?1").bind(r.body.accountId).run();
  return { ...u, ...r.body };
}
const age = (accountId) => db.prepare('UPDATE sessions SET created_at = created_at - ?2 WHERE account_id = ?1').bind(accountId, 20 * 60000).run();

test('health says Google-only; password and passkey ways in answer 410 GOOGLE_ONLY', async () => {
  assert.equal((await (await mf.dispatchFetch('https://push.local/api/health')).json()).googleOnly, true);
  const body = { username: 'someone', authKey: rnd(32), pwSalt: rnd(32), deviceName: 'Mac' };
  for (const path of ['/api/account/create', '/api/account/login', '/api/account/salt', '/api/passkey/login/options', '/api/passkey/login']) {
    const r = await send('POST', path, { body, key: REGISTER_KEY });
    assert.equal(r.status, 410, path);
    assert.equal(r.body.code, 'GOOGLE_ONLY', path);
  }
  const a = await create();
  for (const path of ['/api/passkey/register/options', '/api/passkey/register', '/api/account/password']) {
    const r = await send('POST', path, { token: a.token, body: { newAuthKey: rnd(32), pwSalt: rnd(32) } });
    assert.equal(r.status, 410, path);
  }
});

test('Google create needs no password; an old password counts for nothing', async () => {
  const a = await create({ oldPassword: true });
  const info = (await send('GET', '/api/account', { token: a.token })).body;
  assert.equal(info.hasPassword, false);
  assert.equal(info.googleOnly, true);
  assert.deepEqual(info.passkeys, []);
  const l = await send('POST', '/api/google/login', { body: { ...(await signed({ sub: a.sub })), deviceName: 'iPad' } });
  assert.equal(l.status, 200, JSON.stringify(l.body));
  assert.equal((await send('DELETE', '/api/google', { token: a.token, body: {} })).status, 409, 'Google can’t be removed: it is the only way in');
});

test('proof is a fresh session or the person’s own Google (username change, account delete)', async () => {
  const a = await create({ oldPassword: true });
  assert.equal((await send('POST', '/api/account/username', { token: a.token, body: { username: a.username + 'x' } })).status, 200, 'fresh session');
  await age(a.accountId);
  const stale = await send('POST', '/api/account/username', { token: a.token, body: { username: a.username + 'y' } });
  assert.equal(stale.status, 403);
  const other = await send('POST', '/api/account/username', { token: a.token, body: { username: a.username + 'y', google: await signed({ sub: 'someone-else' }) } });
  assert.equal(other.status, 403, 'another Google account is no proof');
  const ok = await send('POST', '/api/account/username', { token: a.token, body: { username: a.username + 'y', google: await signed({ sub: a.sub }) } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal((await send('DELETE', '/api/account', { token: a.token, body: {} })).status, 403);
  assert.equal((await send('DELETE', '/api/account', { token: a.token, body: { google: await signed({ sub: a.sub }) } })).status, 200);
});

test('household: owner proof is their own Google (b.proof) when linking; password reset is off', async () => {
  const o = await create({ oldPassword: true }), m = await create();
  assert.equal((await send('POST', '/api/household', { token: o.token, body: { id: rnd(16) } })).status, 201);
  const tok = crypto.randomBytes(32), tokenHash = b64u(crypto.createHash('sha256').update(tok).digest());
  const iv = await send('POST', '/api/household/invites', { token: o.token, body: { role: 'member', name: 'Sam', tokenHash } });
  assert.equal((await send('POST', `/api/household/invites/${iv.body.id}/accept`, { token: m.token, body: { token: b64u(tok) } })).status, 200);
  assert.equal((await send('POST', `/api/household/invites/${iv.body.id}/confirm`, { token: o.token, body: {} })).status, 200);
  const reset = await send('POST', `/api/household/members/${m.accountId}/password`, { token: o.token, body: { newAuthKey: rnd(32), pwSalt: rnd(32) } });
  assert.equal(reset.status, 410);
  await age(o.accountId);
  const newSub = 'sub-new-' + crypto.randomUUID();
  const noProof = await send('POST', `/api/household/members/${m.accountId}/google`, { token: o.token, body: { google: await signed({ sub: newSub }) } });
  assert.equal(noProof.status, 403);
  assert.equal((await send('POST', `/api/household/members/${m.accountId}/google`, { token: o.token, body: { google: await signed({ sub: newSub }), authKey: rnd(32) } })).status, 403, 'a password is no proof');
  const ok = await send('POST', `/api/household/members/${m.accountId}/google`, { token: o.token, body: { google: await signed({ sub: newSub }), proof: await signed({ sub: o.sub }) } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal((await send('POST', '/api/google/login', { body: { ...(await signed({ sub: newSub })), deviceName: 'iPad' } })).status, 200);
});
