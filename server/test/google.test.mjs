// Google sign-in (3.0, no encryption keys) in Miniflare: ID-token verification against a locally generated RSA key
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
    bindings: { ALLOWED_ORIGINS: ORIGIN, REGISTER_KEY, MAX_ACCOUNTS: '100', GOOGLE_CLIENT_ID: CLIENT_ID },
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
const newGoogleUser = () => ({ username: `guser${++n}`, authKey: rnd(32), pwSalt: rnd(32), deviceName: 'iPhone', sub: `sub-${n}-${crypto.randomUUID()}` });
const googleBody = (u) => ({ username: u.username, authKey: u.authKey, pwSalt: u.pwSalt, deviceName: u.deviceName });
/** A Google account. With `passwordless`, turned in the database into the shape older apps made (no password). */
async function createGoogle(u = newGoogleUser(), { passwordless = true } = {}) {
  const g = await signed({ sub: u.sub });
  const r = await send('POST', '/api/google/create', { body: { ...googleBody(u), ...g }, key: REGISTER_KEY });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  if (passwordless) await db.prepare("UPDATE accounts SET auth_hash = '', auth_salt = 'AAAAAAAAAAAAAAAAAAAAAA' WHERE id = ?1").bind(r.body.accountId).run();
  return { ...u, ...r.body };
}
async function createPassword(name) {
  const u = { username: name || `puser${++n}`, authKey: rnd(32), pwSalt: rnd(32), deviceName: 'Mac' };
  const r = await send('POST', '/api/account/create', { body: u, key: REGISTER_KEY });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { ...u, ...r.body };
}
const login = async (sub, claims = {}, ip) => send('POST', '/api/google/login', { body: { ...(await signed({ sub, ...claims })), deviceName: 'iPad' }, ip });
const age = (accountId) => db.prepare('UPDATE sessions SET created_at = created_at - ?2 WHERE account_id = ?1').bind(accountId, 20 * 60000).run();

test('options: a single-use challenge as the nonce, the client id, rate limited per IP', async () => {
  const o = await options();
  assert.match(o.challengeId, /^[A-Za-z0-9_-]{22}$/);
  assert.match(o.nonce, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(o.clientId, CLIENT_ID);
  const row = await db.prepare('SELECT purpose, account_id FROM challenges WHERE id = ?1').bind(o.challengeId).first();
  assert.deepEqual({ ...row }, { purpose: 'google', account_id: null });
  const ip = freshIp();
  for (let i = 0; i < 60; i++) assert.equal((await call('POST', '/api/google/options', { body: {}, ip })).status, 200);
  assert.equal((await send('POST', '/api/google/options', { body: {}, ip })).status, 429, 'over 60/h per IP');
});


test('token verification: signature, alg, kid, iss, aud, azp, exp, iat, nonce, replay', async () => {
  const u = await createGoogle();
  assert.equal((await login(u.sub)).status, 200, 'a good token signs in');
  const fails = [
    [{ iss: 'https://evil.example.com' }, {}, 'wrong issuer'],
    [{ iss: 'accounts.google.com' }, {}, null], // the bare issuer form is fine
    [{ aud: 'other-client.apps.googleusercontent.com' }, {}, 'wrong audience'],
    [{ azp: 'other-client' }, {}, 'wrong azp'],
    [{ exp: Math.floor(Date.now() / 1000) - 600 }, {}, 'expired'],
    [{ iat: Math.floor(Date.now() / 1000) + 3600 }, {}, 'issued in the future'],
    [{}, { key: evil.privateKey }, 'signed by another key'],
    [{}, { kid: 'unknown-kid' }, 'unknown key id'],
    [{}, { alg: 'HS256' }, 'other algorithm'],
  ];
  for (const [claims, opts, why] of fails) {
    const g = await signed({ sub: u.sub, ...claims }, opts);
    const r = await send('POST', '/api/google/login', { body: { ...g, deviceName: 'iPad' } });
    if (why === null) { assert.equal(r.status, 200, 'accounts.google.com issuer accepted'); continue; }
    assert.equal(r.status, 401, why);
    assert.equal(r.body.error, 'Couldn’t sign in with that Google account', `${why}: the generic answer`);
  }
  // Wrong nonce: a token made for another challenge.
  const o1 = await options(), o2 = await options();
  let r = await send('POST', '/api/google/login', { body: { challengeId: o1.challengeId, idToken: idToken({ sub: u.sub, nonce: o2.nonce }), deviceName: 'iPad' } });
  assert.equal(r.status, 401, 'nonce of another challenge');
  r = await send('POST', '/api/google/login', { body: { challengeId: o2.challengeId, idToken: idToken({ sub: u.sub }), deviceName: 'iPad' } });
  assert.equal(r.status, 401, 'no nonce');
  // Replay: the same token and challenge again.
  const g = await signed({ sub: u.sub });
  assert.equal((await send('POST', '/api/google/login', { body: { ...g, deviceName: 'iPad' } })).status, 200);
  r = await send('POST', '/api/google/login', { body: { ...g, deviceName: 'iPad' } });
  assert.equal(r.status, 400, 'replayed token: its challenge is used up');
  assert.equal(r.body.error, 'Wrong or expired challenge');
  // The used challenge is gone even when the token was wrong.
  const bad = await signed({ sub: u.sub, aud: 'x' });
  await send('POST', '/api/google/login', { body: { ...bad, deviceName: 'iPad' } });
  assert.equal((await send('POST', '/api/google/login', { body: { challengeId: bad.challengeId, idToken: idToken({ sub: u.sub, nonce: 'x' }), deviceName: 'iPad' } })).status, 400);
  // An expired challenge.
  const o3 = await options();
  await db.prepare('UPDATE challenges SET expires_at = 1 WHERE id = ?1').bind(o3.challengeId).run();
  assert.equal((await send('POST', '/api/google/login', { body: { challengeId: o3.challengeId, idToken: idToken({ sub: u.sub, nonce: o3.nonce }), deviceName: 'iPad' } })).status, 400, 'expired challenge');
  // Malformed tokens.
  for (const t of ['', 'abc', 'a.b', 'a.b.c', 'x'.repeat(5000), 42]) {
    const o = await options();
    const s = (await send('POST', '/api/google/login', { body: { challengeId: o.challengeId, idToken: t, deviceName: 'iPad' } })).status;
    assert.ok(s === 401 || s === 400, `malformed token ${String(t).slice(0, 10)}: ${s}`);
  }
  assert.ok(jwksFetches >= 1 && jwksFetches <= 3, `Google keys are cached (${jwksFetches} fetches)`);
});


test('create: register key or invite, a password, only a hash of sub; username and Google account unique', async () => {
  const u = newGoogleUser();
  let g = await signed({ sub: u.sub });
  const body = googleBody(u);
  assert.equal((await send('POST', '/api/google/create', { body: { ...body, ...g } })).status, 403, 'no register key');
  assert.equal((await send('POST', '/api/google/create', { body: { ...body, authKey: undefined, ...g }, key: REGISTER_KEY })).status, 400, 'a password is required');
  assert.equal((await send('POST', '/api/google/create', { body: { ...body, pwSalt: rnd(31), ...g }, key: REGISTER_KEY })).status, 400, 'pwSalt must be 32 bytes');
  g = await signed({ sub: u.sub, aud: 'nope' });
  let r = await send('POST', '/api/google/create', { body: { ...body, ...g }, key: REGISTER_KEY });
  assert.equal(r.status, 400, 'bad token');
  g = await signed({ sub: u.sub });
  r = await send('POST', '/api/google/create', { body: { ...body, ...g }, key: REGISTER_KEY });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.username, u.username);
  assert.ok(r.body.token && r.body.sessionId && r.body.accountId);
  const row = await db.prepare('SELECT * FROM accounts WHERE id = ?1').bind(r.body.accountId).first();
  assert.equal(row.pw_kdf_salt, u.pwSalt);
  for (const c of ['rec_salt', 'rec_hash', 'wrapped_pw', 'wrapped_rec', 'wrapped_gp', 'kdf', 'epoch', 'plain_at']) assert.ok(!(c in row), c + ' is gone (0013)');
  assert.notEqual(row.auth_hash, '', 'a password');
  assert.equal(row.google_sub, crypto.createHash('sha256').update('daily-tracker/google-sub/' + u.sub).digest('hex'), 'only a hash of sub');
  assert.ok(!JSON.stringify(row).includes('someone@example.com') && !JSON.stringify(row).includes(u.sub), 'no email and no raw sub stored');
  r = await send('POST', '/api/account/login', { body: { username: u.username, authKey: u.authKey, deviceName: 'x' } });
  assert.deepEqual([r.status, r.body.hasPassword], [200, true]);
  r = await send('POST', '/api/google/create', { body: { ...body, username: 'another1', ...(await signed({ sub: u.sub })) }, key: REGISTER_KEY });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /Google account is already linked/);
  r = await send('POST', '/api/google/create', { body: { ...body, ...(await signed({ sub: 'fresh-sub-x' })) }, key: REGISTER_KEY });
  assert.deepEqual([r.status, r.body.error], [409, 'Username is taken']);
  const inv = await send('POST', '/api/invites', { body: { name: 'Sam' }, key: REGISTER_KEY });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  const f = newGoogleUser();
  const made = await send('POST', '/api/google/create', { body: { ...googleBody(f), ...(await signed({ sub: f.sub })) }, headers: { 'X-Invite-Code': inv.body.code } });
  assert.equal(made.body.invited, true, 'invited account');
  assert.equal((await send('POST', '/api/google/create', { body: { ...body, username: 'another2', ...(await signed({ sub: 'sub-z' })) }, headers: { 'X-Invite-Code': inv.body.code } })).status, 403, 'the invite is used up');
});

test('login: a session and nothing wrapped; a bad token is the generic 401; an unlinked Google account gets 404 + a ticket; rate limits', async () => {
  const u = await createGoogle();
  let r = await login(u.sub);
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.username, r.body.accountId, r.body.hasPassword, r.body.hasData], [u.username, u.accountId, false, false]);
  for (const k of ['wrappedGp', 'wrappedPw', 'prfKeys', 'kdf', 'passphrase', 'pwSalt']) assert.ok(!(k in r.body), k + ' is gone');
  assert.equal((await db.prepare('SELECT via FROM sessions WHERE id = ?1').bind(r.body.sessionId).first()).via, 'google');
  const badSig = await send('POST', '/api/google/login', { body: { ...(await signed({ sub: u.sub }, { key: evil.privateKey })), deviceName: 'x' } });
  assert.equal(badSig.status, 401);
  assert.equal(badSig.body.error, 'Couldn’t sign in with that Google account');
  assert.equal(badSig.body.signupTicket, undefined);
  const unknown = await login('never-linked-sub');
  assert.deepEqual([unknown.status, unknown.body.code], [404, 'GOOGLE_NOT_LINKED']);
  assert.match(unknown.body.signupTicket, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(unknown.body.token, undefined);
  const ip = freshIp();
  for (let i = 0; i < 30; i++) assert.equal((await send('POST', '/api/google/login', { ip, body: { ...(await signed({ sub: u.sub }, { key: evil.privateKey })), deviceName: 'x' } })).status, 401);
  assert.equal((await login(u.sub, {}, ip)).status, 429, 'failure limit per IP');
  const ip2 = freshIp();
  for (let i = 0; i < 30; i++) assert.equal((await login(u.sub, {}, ip2)).status, 200);
  assert.equal((await login(u.sub, {}, ip2)).status, 429);
});

test('link and unlink on a password account; refused when linked elsewhere; GET /api/account', async () => {
  const a = await createPassword();
  const other = await createGoogle();
  let info = await send('GET', '/api/account', { token: a.token });
  assert.deepEqual([info.body.google, info.body.hasPassword], [false, true]);
  assert.equal((await send('POST', '/api/google/link', { body: { ...(await signed({ sub: 'sub-a' })) } })).status, 401, 'not signed in');
  let r = await send('POST', '/api/google/link', { token: a.token, body: { ...(await signed({ sub: other.sub })) } });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /already linked to another account/);
  r = await send('POST', '/api/google/link', { token: a.token, body: { ...(await signed({ sub: 'sub-a', aud: 'x' })) } });
  assert.equal(r.status, 403, 'a bad token is 403, never 401');
  r = await send('POST', '/api/google/link', { token: a.token, body: { ...(await signed({ sub: 'sub-a' })) } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await send('GET', '/api/account', { token: a.token })).body.google, true);
  r = await login('sub-a');
  assert.deepEqual([r.status, r.body.accountId, r.body.hasPassword], [200, a.accountId, true]);
  assert.equal((await send('POST', '/api/google/link', { token: a.token, body: { ...(await signed({ sub: 'sub-a' })) } })).status, 200, 'the same one again');
  assert.equal((await send('POST', '/api/google/link', { token: a.token, body: { ...(await signed({ sub: 'sub-b' })) } })).status, 409, 'another Google account while one is linked');
  assert.equal((await send('DELETE', '/api/google', { token: a.token, body: {} })).status, 200);
  assert.equal((await send('DELETE', '/api/google', { token: a.token, body: {} })).status, 404);
  assert.equal((await login('sub-a')).status, 404, 'unlinked: Google no longer signs in');
  assert.equal((await db.prepare('SELECT google_sub FROM accounts WHERE id = ?1').bind(a.accountId).first()).google_sub, null);
});

test('no password: unlink refused; add a password and delete the account by confirming with Google', async () => {
  const u = await createGoogle();
  await age(u.accountId);
  let r = await send('DELETE', '/api/google', { token: u.token });
  assert.deepEqual([r.status, r.body.error], [409, 'Add a password first']);
  const newAuthKey = rnd(32), pwSalt = rnd(32);
  r = await send('POST', '/api/account/password', { token: u.token, body: { newAuthKey, pwSalt } });
  assert.equal(r.status, 403, 'an old session needs Google');
  r = await send('POST', '/api/account/password', { token: u.token, body: { newAuthKey, pwSalt, authKey: rnd(32) } });
  assert.equal(r.status, 403, 'any authKey is wrong while there is no password');
  r = await send('POST', '/api/account/password', { token: u.token, body: { newAuthKey, pwSalt, google: await signed({ sub: 'someone-else' }) } });
  assert.equal(r.status, 403, 'another Google account');
  r = await send('POST', '/api/account/password', { token: u.token, body: { newAuthKey, pwSalt, google: await signed({ sub: u.sub }) } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await send('POST', '/api/account/login', { body: { username: u.username, authKey: newAuthKey, deviceName: 'x' } })).status, 200);
  assert.equal((await send('GET', '/api/account', { token: u.token })).body.hasPassword, true);
  // A fresh Google sign-in on a passwordless account can add the password without another Google prompt.
  const w = await createGoogle();
  r = await send('POST', '/api/account/password', { token: (await login(w.sub)).body.token, body: { newAuthKey: rnd(32), pwSalt: rnd(32) } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const v = await createGoogle();
  assert.equal((await send('DELETE', '/api/account', { token: v.token, body: { google: await signed({ sub: u.sub }) } })).status, 403, 'someone else’s Google');
  assert.equal((await send('DELETE', '/api/account', { token: v.token, body: { google: await signed({ sub: v.sub }) } })).status, 200);
  assert.equal(await db.prepare('SELECT 1 FROM accounts WHERE id = ?1').bind(v.accountId).first(), null);
  assert.equal((await login(v.sub)).status, 404, 'deleted: not linked any more');
});

test('Google turned off on the server: the endpoints say it isn’t set up', async () => {
  const m2 = new Miniflare({ modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }], modulesRoot: new URL('../..', import.meta.url).pathname, scriptPath: new URL('../src/index.js', import.meta.url).pathname, compatibilityDate: '2026-07-01', d1Databases: ['DB'], bindings: { ALLOWED_ORIGINS: ORIGIN, REGISTER_KEY } });
  try {
    const d2 = await m2.getD1Database('DB');
    for (const stmt of SCHEMA) await d2.prepare(stmt).run();
    const res = await m2.dispatchFetch('https://push.local/api/google/options', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'X-App-Api': '3' }, body: '{}' });
    assert.equal(res.status, 404);
    assert.equal(typeof (await res.json()).now, 'number', 'errors carry now');
  } finally { await m2.dispose(); }
});

test('migration 0005 applies to a pre-1.23.1 accounts table and keeps its rows', async () => {
  const m3 = new Miniflare({ modules: true, script: 'export default { fetch() { return new Response("x"); } }', compatibilityDate: '2026-07-01', d1Databases: ['DB'] });
  try {
    const d = await m3.getD1Database('DB');
    await d.prepare('CREATE TABLE accounts (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, auth_salt TEXT NOT NULL, auth_hash TEXT NOT NULL, rec_salt TEXT NOT NULL, rec_hash TEXT NOT NULL, wrapped_pw TEXT NOT NULL, wrapped_rec TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0, records INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, invited INTEGER NOT NULL DEFAULT 0)').run();
    await d.prepare("INSERT INTO accounts (id, username, auth_salt, auth_hash, rec_salt, rec_hash, wrapped_pw, wrapped_rec, created_at, updated_at) VALUES ('a1', 'old', 's', 'h', 's', 'h', 'w', 'w', 1, 1)").run();
    const sql = readFileSync(new URL('../migrations/0005_google.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
    for (const s of sql) await d.prepare(s).run();
    const row = await d.prepare('SELECT username, google_sub, wrapped_gp FROM accounts').first();
    assert.deepEqual({ ...row }, { username: 'old', google_sub: null, wrapped_gp: null });
    await d.prepare("UPDATE accounts SET google_sub = 'x' WHERE id = 'a1'").run();
    await d.prepare("INSERT INTO accounts (id, username, auth_salt, auth_hash, rec_salt, rec_hash, wrapped_pw, wrapped_rec, created_at, updated_at) VALUES ('a2', 'new', 's', 'h', 's', 'h', 'w', 'w', 1, 1)").run();
    await assert.rejects(d.prepare("UPDATE accounts SET google_sub = 'x' WHERE id = 'a2'").run(), /UNIQUE/, 'one account per Google account');
  } finally { await m3.dispose(); }
});

test('proof for link and unlink: a stolen session alone is not enough (older than 15 minutes)', async () => {
  const a = await createPassword();
  await age(a.accountId);
  const authKey = a.authKey;
  assert.equal((await send('POST', '/api/google/link', { token: a.token, body: { ...(await signed({ sub: 'sub-proof' })) } })).status, 403, 'link without proof');
  assert.equal((await send('POST', '/api/google/link', { token: a.token, body: { ...(await signed({ sub: 'sub-proof' })), authKey: rnd(32) } })).status, 403, 'wrong password');
  const r = await send('POST', '/api/google/link', { token: a.token, body: { ...(await signed({ sub: 'sub-proof' })), authKey } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await send('DELETE', '/api/google', { token: a.token, body: {} })).status, 403, 'unlink without proof');
  // An account with a password never accepts Google as the proof.
  assert.equal((await send('DELETE', '/api/google', { token: a.token, body: { google: await signed({ sub: 'sub-proof' }) } })).status, 403);
  assert.equal((await send('POST', '/api/account/password', { token: a.token, body: { newAuthKey: rnd(32), pwSalt: rnd(32), google: await signed({ sub: 'sub-proof' }) } })).status, 403);
  assert.equal((await send('DELETE', '/api/account', { token: a.token, body: { google: await signed({ sub: 'sub-proof' }) } })).status, 403);
  assert.ok(await db.prepare('SELECT 1 FROM accounts WHERE id = ?1').bind(a.accountId).first(), 'still there');
  assert.equal((await send('DELETE', '/api/google', { token: a.token, body: { authKey } })).status, 200, 'unlink with the password');
  // A fresh Google sign-in on a password account is not strong enough to link a new Google account.
  const b = await createPassword();
  await send('POST', '/api/google/link', { token: b.token, body: { ...(await signed({ sub: 'sub-b-1' })) } });
  const gs = (await login('sub-b-1')).body.token;
  assert.equal((await send('DELETE', '/api/google', { token: gs, body: {} })).status, 403, 'a Google session can’t unlink');
});

test('proof on a Google-only account: only the linked Google account', async () => {
  const g = await createGoogle();
  await age(g.accountId);
  assert.equal((await send('POST', '/api/google/link', { token: g.token, body: { ...(await signed({ sub: 'sub-other-new' })) } })).status, 403);
  assert.equal((await send('POST', '/api/google/link', { token: g.token, body: { ...(await signed({ sub: g.sub })) } })).status, 200);
});

test('create: a taken username does not burn the one-time Google challenge', async () => {
  const taken = await createPassword('takenname');
  const u = newGoogleUser();
  const g = await signed({ sub: u.sub });
  const body = { ...googleBody(u), ...g };
  assert.equal((await send('POST', '/api/google/create', { body: { ...body, username: taken.username }, key: REGISTER_KEY })).status, 409);
  assert.equal((await send('POST', '/api/google/create', { body: { ...body, username: u.username }, key: REGISTER_KEY })).status, 201, 'the same challenge and token still work');
});


test('Google keys: a failing key fetch keeps using the stale list (up to an hour)', async () => {
  const u = await createGoogle();
  jwksMaxAge = 0; // the next fetch is cached as already expired
  assert.equal((await login(u.sub)).status, 200); // refetch, now expired
  jwksFail = true;
  try { assert.equal((await login(u.sub)).status, 200, 'Google is down: the stale keys still verify'); } finally { jwksFail = false; jwksMaxAge = 3600; }
  assert.equal((await login(u.sub)).status, 200);
});


test('aged session: registering a passkey needs a proof', async () => {
  const u = await createGoogle();
  await age(u.accountId);
  let r = await send('POST', '/api/passkey/register', { token: u.token, body: { challengeId: rnd(22), name: 'Mine', credential: {} } });
  assert.equal(r.status, 403, 'no proof: ' + JSON.stringify(r.body));
  r = await send('POST', '/api/passkey/register', { token: u.token, body: { challengeId: rnd(22), name: 'Mine', credential: {}, google: await signed({ sub: u.sub }) } });
  assert.notEqual(r.status, 403, 'with the proof it goes on to check the credential (and fails there)');
});

test('unlinked Google sign-in: 404 + a single-use ticket bound to that Google account → Create account with it', async () => {
  const sub = 'sub-ticket-' + crypto.randomUUID();
  const r = await login(sub);
  assert.deepEqual([r.status, r.body.code], [404, 'GOOGLE_NOT_LINKED']);
  const ticket = r.body.signupTicket;
  const row = await db.prepare('SELECT purpose, challenge, expires_at FROM challenges WHERE id = ?1').bind(ticket).first();
  assert.equal(row.purpose, 'gsignup');
  assert.equal(row.challenge, crypto.createHash('sha256').update('daily-tracker/google-sub/' + sub).digest('hex'), 'bound to the Google account (hash of sub)');
  assert.ok(row.expires_at - r.body.now > 14 * 60000 && row.expires_at - r.body.now <= 15 * 60000, '15 minutes');
  const u = newGoogleUser();
  const o = await options();
  assert.equal((await send('POST', '/api/google/create', { body: { ...googleBody(u), signupTicket: o.challengeId }, key: REGISTER_KEY })).status, 400);
  assert.equal((await send('POST', '/api/google/create', { body: { ...googleBody(u), challengeId: ticket, idToken: idToken({ sub, nonce: 'x' }) }, key: REGISTER_KEY })).status, 400);
  const taken = await createPassword();
  assert.equal((await send('POST', '/api/google/create', { body: { ...googleBody(u), username: taken.username, signupTicket: ticket }, key: REGISTER_KEY })).status, 409);
  const c = await send('POST', '/api/google/create', { body: { ...googleBody(u), signupTicket: ticket }, key: REGISTER_KEY });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  assert.equal((await send('POST', '/api/google/create', { body: { ...googleBody(newGoogleUser()), signupTicket: ticket }, key: REGISTER_KEY })).status, 400, 'single use');
  const li = await login(sub);
  assert.deepEqual([li.status, li.body.accountId, li.body.hasPassword, li.body.hasData], [200, c.body.accountId, true, false]);
});

test('owner links a member’s Google: owners only, members and co-owners, same household, proof, not in use, replaces a lost one', async () => {
  const o = await createPassword(), o2 = await createPassword(), m = await createPassword(), x = await createPassword();
  const hh = (a) => send('POST', '/api/household', { token: a.token, body: { id: rnd(16) } });
  const join = async (owner, p, role = 'member') => {
    const tok = crypto.randomBytes(32), tokenHash = b64u(crypto.createHash('sha256').update(tok).digest());
    const iv = await send('POST', '/api/household/invites', { token: owner.token, body: { role, name: 'Sam', tokenHash } });
    assert.equal(iv.status, 201, JSON.stringify(iv.body));
    assert.equal((await send('POST', `/api/household/invites/${iv.body.id}/accept`, { token: p.token, body: { token: b64u(tok) } })).status, 200);
    assert.equal((await send('POST', `/api/household/invites/${iv.body.id}/confirm`, { token: owner.token, body: {} })).status, 200);
  };
  assert.equal((await hh(o)).status, 201);
  await join(o, o2, 'owner'); await join(o, m);
  const xo = await createPassword(); await hh(xo); await join(xo, x);
  const link = async (who, target, sub, extra = {}) => send('POST', `/api/household/members/${target}/google`, { token: who.token, body: { google: await signed({ sub }), ...extra } });
  const subM = 'sub-hh-' + crypto.randomUUID();
  assert.equal((await link(m, o.accountId, subM)).status, 403, 'a member can’t');
  assert.equal((await link(o, o.accountId, subM)).status, 400, 'not your own');
  assert.equal((await link(o, x.accountId, subM)).status, 404, 'another household');
  assert.equal((await send('POST', `/api/household/members/${m.accountId}/google`, { token: o.token, body: { google: { challengeId: rnd(16), idToken: 'x' } } })).status, 400, 'bad challenge');
  // Only owners see who has Google.
  let view = (await send('GET', '/api/household', { token: o.token })).body.household;
  assert.equal(view.members.find((p) => p.accountId === m.accountId).google, false);
  assert.equal((await send('GET', '/api/household', { token: m.token })).body.household.members[0].google, undefined);
  // An old session needs the owner's password.
  await age(o.accountId);
  assert.equal((await link(o, m.accountId, subM)).status, 403);
  const r = await link(o, m.accountId, subM, { authKey: o.authKey });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  view = (await send('GET', '/api/household', { token: o.token })).body.household;
  assert.equal(view.members.find((p) => p.accountId === m.accountId).google, true);
  assert.equal((await send('GET', '/api/account', { token: m.token })).status, 200, 'the member stays signed in');
  const li = await login(subM);
  assert.deepEqual([li.status, li.body.accountId], [200, m.accountId], 'the member signs in with Google');
  // A Google account linked elsewhere is refused; a new one replaces a lost one.
  const other = await createGoogle();
  const taken = await link(o, m.accountId, other.sub, { authKey: o.authKey });
  assert.deepEqual([taken.status, taken.body.code], [409, 'GOOGLE_IN_USE']);
  const subNew = 'sub-hh-new-' + crypto.randomUUID();
  assert.equal((await link(o, m.accountId, subNew, { authKey: o.authKey })).status, 200);
  assert.equal((await login(subM)).status, 404, 'the old Google account no longer signs in');
  assert.equal((await login(subNew)).body.accountId, m.accountId);
  // A co-owner's Google too.
  const subO2 = 'sub-hh-o2-' + crypto.randomUUID();
  assert.equal((await link(o, o2.accountId, subO2, { authKey: o.authKey })).status, 200, 'a co-owner');
  assert.equal((await login(subO2)).body.accountId, o2.accountId);
});
