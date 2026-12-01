// Google + passphrase sign-in (SYNC.md › Google sign-in) in Miniflare: ID-token verification against a locally
// generated RSA key served as Google's JWKS (through Miniflare's outbound service, so nothing leaves the machine),
// nonce = single-use server challenge, and the login / create / link / passphrase / unlink / confirm endpoints.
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
    modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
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
    headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': ip || freshIp(), ...(key ? { 'X-Register-Key': key } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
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
const newGoogleUser = () => ({ username: `guser${++n}`, recAuth: rnd(32), wrappedRec: rnd(60), wrappedGp: rnd(60), deviceName: 'iPhone', sub: `sub-${n}-${crypto.randomUUID()}` });
async function createGoogle(u = newGoogleUser(), headers = { key: REGISTER_KEY }) {
  const g = await signed({ sub: u.sub });
  const r = await send('POST', '/api/google/create', { body: { username: u.username, recAuth: u.recAuth, wrappedRec: u.wrappedRec, wrappedGp: u.wrappedGp, deviceName: u.deviceName, ...g }, ...headers });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { ...u, ...r.body };
}
async function createPassword(name) {
  const u = { username: name || `puser${++n}`, authKey: rnd(32), recAuth: rnd(32), wrappedPw: rnd(60), wrappedRec: rnd(60), deviceName: 'Mac' };
  const r = await send('POST', '/api/account/create', { body: u, key: REGISTER_KEY });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { ...u, ...r.body };
}
const login = async (sub, claims = {}, ip) => send('POST', '/api/google/login', { body: { ...(await signed({ sub, ...claims })), deviceName: 'iPad' }, ip });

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

test('create: register key or invite, stores only a hash of sub and the wrap, no password; username and Google account unique', async () => {
  const u = newGoogleUser();
  let g = await signed({ sub: u.sub });
  const body = { username: u.username, recAuth: u.recAuth, wrappedRec: u.wrappedRec, wrappedGp: u.wrappedGp, deviceName: 'iPhone' };
  assert.equal((await send('POST', '/api/google/create', { body: { ...body, ...g } })).status, 403, 'no register key');
  assert.equal((await send('POST', '/api/google/create', { body: { ...body, ...g, wrappedGp: rnd(59) }, key: REGISTER_KEY })).status, 400, 'wrappedGp must be 60 bytes');
  g = await signed({ sub: u.sub, aud: 'nope' });
  let r = await send('POST', '/api/google/create', { body: { ...body, ...g }, key: REGISTER_KEY });
  assert.equal(r.status, 400, 'bad token');
  g = await signed({ sub: u.sub });
  r = await send('POST', '/api/google/create', { body: { ...body, ...g }, key: REGISTER_KEY });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.username, u.username);
  assert.ok(r.body.token && r.body.sessionId && r.body.accountId);
  const row = await db.prepare('SELECT * FROM accounts WHERE id = ?1').bind(r.body.accountId).first();
  assert.equal(row.auth_hash, '', 'no password');
  assert.equal(row.wrapped_pw, '');
  assert.equal(row.wrapped_gp, u.wrappedGp);
  assert.equal(row.google_sub, crypto.createHash('sha256').update('daily-tracker/google-sub/' + u.sub).digest('hex'), 'only a hash of sub');
  assert.ok(!JSON.stringify(row).includes('someone@example.com') && !JSON.stringify(row).includes(u.sub), 'no email and no raw sub stored');
  // The same Google account can't make a second account; a taken username is 409 too.
  r = await send('POST', '/api/google/create', { body: { ...body, username: 'another1', ...(await signed({ sub: u.sub })) }, key: REGISTER_KEY });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /Google account is already linked/);
  r = await send('POST', '/api/google/create', { body: { ...body, ...(await signed({ sub: 'fresh-sub-x' })) }, key: REGISTER_KEY });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'Username is taken');
  // A password login can never get into it (no password yet).
  r = await send('POST', '/api/account/login', { body: { username: u.username, authKey: rnd(32), deviceName: 'x' } });
  assert.equal(r.status, 401);
  // With an invite code (made by the owner).
  const inv = await send('POST', '/api/invites', { body: { name: 'Sam' }, key: REGISTER_KEY });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  const f = newGoogleUser();
  const made = await createGoogle(f, { headers: { 'X-Invite-Code': inv.body.code } });
  assert.equal(made.invited, true, 'invited account');
  assert.equal((await send('POST', '/api/google/create', { body: { ...body, username: 'another2', ...(await signed({ sub: 'sub-z' })) }, headers: { 'X-Invite-Code': inv.body.code } })).status, 403, 'the invite is used up');
});

test('login: no enumeration (unknown Google account = bad token), wrappedGp back, failures rate limited', async () => {
  const u = await createGoogle();
  let r = await login(u.sub);
  assert.equal(r.status, 200);
  assert.equal(r.body.wrappedGp, u.wrappedGp);
  assert.equal(r.body.wrappedPw, undefined);
  assert.equal(r.body.hasPassword, false);
  assert.equal(r.body.username, u.username);
  assert.equal(r.body.accountId, u.accountId);
  const unknown = await login('never-linked-sub');
  const badSig = await send('POST', '/api/google/login', { body: { ...(await signed({ sub: u.sub }, { key: evil.privateKey })), deviceName: 'x' } });
  assert.equal(unknown.status, 401);
  assert.deepEqual({ ...unknown.body, now: 0 }, { ...badSig.body, now: 0 }, 'an unknown Google account and a bad token look the same');
  // 30 failures per IP per hour, then 429 even for a good token.
  const ip = freshIp();
  for (let i = 0; i < 30; i++) assert.equal((await login('nobody-' + i, {}, ip)).status, 401);
  assert.equal((await login(u.sub, {}, ip)).status, 429, 'failure limit per IP');
  // Successful sign-ins are capped too (30/h per IP).
  const ip2 = freshIp();
  for (let i = 0; i < 30; i++) assert.equal((await login(u.sub, {}, ip2)).status, 200);
  assert.equal((await login(u.sub, {}, ip2)).status, 429);
});

test('link, passphrase change, unlink on a password account; refused when linked elsewhere; GET /api/account', async () => {
  const a = await createPassword();
  const other = await createGoogle();
  let info = await send('GET', '/api/account', { token: a.token });
  assert.equal(info.body.google, false);
  assert.equal(info.body.hasPassword, true);
  const wrappedGp = rnd(60);
  // Not signed in → 401.
  assert.equal((await send('POST', '/api/google/link', { body: { ...(await signed({ sub: 'sub-a' })), wrappedGp } })).status, 401);
  // The Google account of another account → 409.
  let r = await send('POST', '/api/google/link', { token: a.token, body: { ...(await signed({ sub: other.sub })), wrappedGp } });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /already linked to another account/);
  // A bad token → 403 (never 401: the session is fine).
  r = await send('POST', '/api/google/link', { token: a.token, body: { ...(await signed({ sub: 'sub-a', aud: 'x' })), wrappedGp } });
  assert.equal(r.status, 403);
  r = await send('POST', '/api/google/link', { token: a.token, body: { ...(await signed({ sub: 'sub-a' })), wrappedGp } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  info = await send('GET', '/api/account', { token: a.token });
  assert.equal(info.body.google, true);
  r = await login('sub-a');
  assert.equal(r.status, 200);
  assert.equal(r.body.accountId, a.accountId);
  assert.equal(r.body.wrappedGp, wrappedGp);
  assert.equal(r.body.wrappedPw, undefined, 'the password wrap is not handed out to a Google sign-in (the app unlocks with the password via a normal sign-in)');
  assert.equal(r.body.hasPassword, true);
  // Relinking the same Google account replaces the wrap; a different one is refused.
  const gp2 = rnd(60);
  assert.equal((await send('POST', '/api/google/link', { token: a.token, body: { ...(await signed({ sub: 'sub-a' })), wrappedGp: gp2 } })).status, 200);
  assert.equal((await send('POST', '/api/google/link', { token: a.token, body: { ...(await signed({ sub: 'sub-b' })), wrappedGp: gp2 } })).status, 409, 'another Google account while one is linked');
  // Passphrase change (session only).
  const gp3 = rnd(60);
  assert.equal((await send('POST', '/api/google/passphrase', { token: a.token, body: { wrappedGp: rnd(10) } })).status, 400);
  assert.equal((await send('POST', '/api/google/passphrase', { token: a.token, body: { wrappedGp: gp3 } })).status, 200);
  assert.equal((await login('sub-a')).body.wrappedGp, gp3);
  // Unlink.
  assert.equal((await send('DELETE', '/api/google', { token: a.token, body: {} })).status, 200);
  assert.equal((await send('DELETE', '/api/google', { token: a.token, body: {} })).status, 404);
  assert.equal((await send('POST', '/api/google/passphrase', { token: a.token, body: { wrappedGp: gp3 } })).status, 404, 'no passphrase without Google');
  assert.equal((await login('sub-a')).status, 401, 'unlinked: Google no longer signs in');
  const row = await db.prepare('SELECT google_sub, wrapped_gp FROM accounts WHERE id = ?1').bind(a.accountId).first();
  assert.deepEqual({ ...row }, { google_sub: null, wrapped_gp: null });
});

test('no password: unlink refused, add a password and delete the account by confirming with Google', async () => {
  const u = await createGoogle();
  let r = await send('DELETE', '/api/google', { token: u.token });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'Add a password first');
  // Add a password: confirmed with a fresh Google sign-in (there is no current password).
  const newAuthKey = rnd(32), newWrappedPw = rnd(60);
  r = await send('POST', '/api/account/password', { token: u.token, body: { newAuthKey, newWrappedPw, authKey: rnd(32) } });
  assert.equal(r.status, 403, 'any authKey is wrong while there is no password');
  r = await send('POST', '/api/account/password', { token: u.token, body: { newAuthKey, newWrappedPw, google: await signed({ sub: 'someone-else' }) } });
  assert.equal(r.status, 403, 'another Google account');
  r = await send('POST', '/api/account/password', { token: u.token, body: { newAuthKey, newWrappedPw, google: await signed({ sub: u.sub }) } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await send('POST', '/api/account/login', { body: { username: u.username, authKey: newAuthKey, deviceName: 'x' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.wrappedPw, newWrappedPw);
  assert.equal((await send('GET', '/api/account', { token: u.token })).body.hasPassword, true);
  // Delete with Google confirmation.
  const v = await createGoogle();
  assert.equal((await send('DELETE', '/api/account', { token: v.token, body: { google: await signed({ sub: u.sub }) } })).status, 403, 'someone else’s Google');
  assert.equal((await send('DELETE', '/api/account', { token: v.token, body: { google: await signed({ sub: v.sub }) } })).status, 200);
  assert.equal(await db.prepare('SELECT 1 FROM accounts WHERE id = ?1').bind(v.accountId).first(), null);
  assert.equal((await login(v.sub)).status, 401, 'deleted: gone');
});

test('recovery on a Google account adds a password and keeps Google; Google turned off on the server', async () => {
  const u = await createGoogle();
  // Recovery sets a password on a Google-only account and keeps Google.
  const newAuthKey = rnd(32), newWrappedPw = rnd(60);
  let r = await send('POST', '/api/account/recover/start', { body: { username: u.username, recAuth: u.recAuth } });
  assert.equal(r.status, 200);
  assert.equal(r.body.wrappedRec, u.wrappedRec);
  r = await send('POST', '/api/account/recover/finish', { body: { username: u.username, recAuth: u.recAuth, newAuthKey, newWrappedPw, deviceName: 'x' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.googleRemoved, true, 'the app is told Google sign-in was removed');
  r = await login(u.sub);
  assert.equal(r.status, 401, 'recovery removes Google sign-in (a stolen session may have linked its own)');
  const gone = await db.prepare('SELECT google_sub, wrapped_gp FROM accounts WHERE id = ?1').bind(u.accountId).first();
  assert.deepEqual({ ...gone }, { google_sub: null, wrapped_gp: null });
  // A server without GOOGLE_CLIENT_ID: the endpoints say it isn't set up.
  const m2 = new Miniflare({ modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }], scriptPath: new URL('../src/index.js', import.meta.url).pathname, compatibilityDate: '2026-07-01', d1Databases: ['DB'], bindings: { ALLOWED_ORIGINS: ORIGIN, REGISTER_KEY } });
  try {
    const d2 = await m2.getD1Database('DB');
    for (const stmt of SCHEMA) await d2.prepare(stmt).run();
    const res = await m2.dispatchFetch('https://push.local/api/google/options', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: '{}' });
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

const age = (accountId) => db.prepare('UPDATE sessions SET created_at = created_at - ?2 WHERE account_id = ?1').bind(accountId, 20 * 60000).run();

test('proof for link / passphrase / unlink: a stolen session alone is not enough (older than 15 minutes)', async () => {
  const a = await createPassword();
  await age(a.accountId);
  const wrappedGp = rnd(60);
  const authKey = a.authKey;
  let r = await send('POST', '/api/google/link', { token: a.token, body: { ...(await signed({ sub: 'sub-proof' })), wrappedGp } });
  assert.equal(r.status, 403, 'link without proof');
  r = await send('POST', '/api/google/link', { token: a.token, body: { ...(await signed({ sub: 'sub-proof' })), wrappedGp, authKey: rnd(32) } });
  assert.equal(r.status, 403, 'link with a wrong password');
  r = await send('POST', '/api/google/link', { token: a.token, body: { ...(await signed({ sub: 'sub-proof' })), wrappedGp, authKey } });
  assert.equal(r.status, 200, 'link with the password: ' + JSON.stringify(r.body));
  assert.equal((await send('POST', '/api/google/passphrase', { token: a.token, body: { wrappedGp: rnd(60) } })).status, 403, 'passphrase without proof');
  assert.equal((await send('POST', '/api/google/passphrase', { token: a.token, body: { wrappedGp: rnd(60), authKey } })).status, 200);
  assert.equal((await send('DELETE', '/api/google', { token: a.token, body: {} })).status, 403, 'unlink without proof');
  // An account with a password never accepts Google as the proof (finding 2).
  assert.equal((await send('DELETE', '/api/google', { token: a.token, body: { google: await signed({ sub: 'sub-proof' }) } })).status, 403);
  assert.equal((await send('POST', '/api/account/password', { token: a.token, body: { newAuthKey: rnd(32), newWrappedPw: rnd(60), google: await signed({ sub: 'sub-proof' }) } })).status, 403, 'password change by Google on a password account');
  assert.equal((await send('DELETE', '/api/account', { token: a.token, body: { google: await signed({ sub: 'sub-proof' }) } })).status, 403, 'delete by Google on a password account');
  assert.ok(await db.prepare('SELECT 1 FROM accounts WHERE id = ?1').bind(a.accountId).first(), 'still there');
  assert.equal((await send('DELETE', '/api/google', { token: a.token, body: { authKey } })).status, 200, 'unlink with the password');
});

test('proof on a Google-only account: a fresh Google token for the linked account', async () => {
  const g = await createGoogle();
  await age(g.accountId);
  assert.equal((await send('POST', '/api/google/passphrase', { token: g.token, body: { wrappedGp: rnd(60) } })).status, 403, 'no proof');
  assert.equal((await send('POST', '/api/google/passphrase', { token: g.token, body: { wrappedGp: rnd(60), google: await signed({ sub: 'someone-else' }) } })).status, 403, 'another Google account');
  assert.equal((await send('POST', '/api/google/passphrase', { token: g.token, body: { wrappedGp: rnd(60), google: await signed({ sub: g.sub }) } })).status, 200);
  // linking a different Google account over the linked one, or re-linking without being the linked one
  assert.equal((await send('POST', '/api/google/link', { token: g.token, body: { ...(await signed({ sub: 'sub-other-new' })), wrappedGp: rnd(60) } })).status, 403);
  assert.equal((await send('POST', '/api/google/link', { token: g.token, body: { ...(await signed({ sub: g.sub })), wrappedGp: rnd(60) } })).status, 200, 'the linked Google account re-wraps its passphrase');
});

test('create: a taken username does not burn the one-time Google challenge', async () => {
  const taken = await createPassword('takenname');
  const u = newGoogleUser();
  const g = await signed({ sub: u.sub });
  const body = { recAuth: u.recAuth, wrappedRec: u.wrappedRec, wrappedGp: u.wrappedGp, deviceName: 'x', ...g };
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

// ----- 1.25.0: Face ID first (SYNC.md › Face ID first) -----
const addPrfPasskey = (accountId, { prf = true, id = rnd(32) } = {}) => db.prepare('INSERT INTO passkeys (id, account_id, alg, jwk, sign_count, wrapped_prf, name, created_at) VALUES (?1, ?2, -7, ?3, 0, ?4, ?5, ?6)')
  .bind(id, accountId, '{}', prf ? rnd(60) : null, 'iPhone', Date.now()).run().then(() => id);
async function createGoogleNoGp(u = newGoogleUser()) {
  const g = await signed({ sub: u.sub });
  const r = await send('POST', '/api/google/create', { body: { username: u.username, recAuth: u.recAuth, wrappedRec: u.wrappedRec, deviceName: 'iPhone', ...g }, key: REGISTER_KEY });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { ...u, wrappedGp: null, ...r.body };
}

test('Face ID first: Google create without a passphrase wrap; login returns the PRF passkeys (only after Google)', async () => {
  const u = await createGoogleNoGp();
  const row = await db.prepare('SELECT * FROM accounts WHERE id = ?1').bind(u.accountId).first();
  assert.equal(row.wrapped_gp, null, 'no passphrase wrap stored');
  assert.ok(row.google_sub && row.wrapped_rec === u.wrappedRec);
  // wrappedGp: null is accepted too; a malformed one is still refused.
  const v = newGoogleUser();
  assert.equal((await send('POST', '/api/google/create', { body: { username: v.username, recAuth: v.recAuth, wrappedRec: v.wrappedRec, wrappedGp: null, deviceName: 'x', ...(await signed({ sub: v.sub })) }, key: REGISTER_KEY })).status, 201);
  assert.equal((await send('POST', '/api/google/create', { body: { username: 'badgp1', recAuth: rnd(32), wrappedRec: rnd(60), wrappedGp: 'xx', deviceName: 'x', ...(await signed({ sub: 'sub-badgp' })) }, key: REGISTER_KEY })).status, 400);
  // Signing in with Google works without a passphrase wrap; no PRF passkey yet.
  let r = await login(u.sub);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.wrappedGp, null);
  assert.deepEqual(r.body.prfKeys, []);
  // A PRF passkey (and one without PRF, which isn't listed).
  const pid = await addPrfPasskey(u.accountId);
  await addPrfPasskey(u.accountId, { prf: false });
  r = await login(u.sub);
  assert.equal(r.body.prfKeys.length, 1);
  assert.equal(r.body.prfKeys[0].id, pid);
  assert.equal(r.body.prfKeys[0].wrappedPrf.length, 80);
  // Nothing about passkeys before authentication: a bad token / unknown account says nothing more.
  const bad = await login('nobody-faceid');
  assert.equal(bad.status, 401);
  assert.equal(bad.body.prfKeys, undefined);
  const info = await send('GET', '/api/account', { token: u.token });
  assert.equal(info.body.passphrase, false);
  assert.equal(info.body.passkeys.filter((p) => p.prf).length, 1);
});

test('Face ID first: removing the passphrase needs proof and a PRF passkey (or a password)', async () => {
  const g = await createGoogle();
  assert.equal((await send('GET', '/api/account', { token: g.token })).body.passphrase, true);
  // No PRF passkey and no password: refused even in a fresh session.
  let r = await send('DELETE', '/api/google/passphrase', { token: g.token, body: {} });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'LAST_UNLOCK');
  const pid = await addPrfPasskey(g.accountId);
  // An old session: needs a fresh Google token for the linked account.
  await age(g.accountId);
  assert.equal((await send('DELETE', '/api/google/passphrase', { token: g.token, body: {} })).status, 403, 'no proof');
  assert.equal((await send('DELETE', '/api/google/passphrase', { token: g.token, body: { google: await signed({ sub: 'someone-else-2' }) } })).status, 403, 'another Google account');
  r = await send('DELETE', '/api/google/passphrase', { token: g.token, body: { google: await signed({ sub: g.sub }) } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await db.prepare('SELECT wrapped_gp FROM accounts WHERE id = ?1').bind(g.accountId).first()).wrapped_gp, null);
  assert.equal((await send('DELETE', '/api/google/passphrase', { token: g.token, body: { google: await signed({ sub: g.sub }) } })).status, 404, 'already gone');
  // Google sign-in still works; the PRF passkey is how it unlocks.
  const l = await login(g.sub);
  assert.equal(l.status, 200);
  assert.equal(l.body.prfKeys[0].id, pid);
  // A fresh session skips the proof; a password account may remove it with its password.
  const a = await createPassword();
  const sub = 'sub-pw-' + crypto.randomUUID();
  assert.equal((await send('POST', '/api/google/link', { token: a.token, body: { ...(await signed({ sub })), wrappedGp: rnd(60) } })).status, 200);
  await age(a.accountId);
  assert.equal((await send('DELETE', '/api/google/passphrase', { token: a.token, body: { authKey: rnd(32) } })).status, 403, 'wrong password');
  assert.equal((await send('DELETE', '/api/google/passphrase', { token: a.token, body: { authKey: a.authKey } })).status, 200, 'with the password');
  const f = await createGoogle();
  await addPrfPasskey(f.accountId);
  assert.equal((await send('DELETE', '/api/google/passphrase', { token: f.token, body: {} })).status, 200, 'fresh session: no proof');
});

test('Face ID first: the last way to unlock (a PRF passkey) is only removed with recoveryOnly', async () => {
  const u = await createGoogleNoGp();
  const p1 = await addPrfPasskey(u.accountId);
  const p2 = await addPrfPasskey(u.accountId);
  const plain = await addPrfPasskey(u.accountId, { prf: false });
  assert.equal((await send('DELETE', '/api/passkey/' + plain, { token: u.token })).status, 200, 'a passkey without PRF never unlocks: always removable');
  assert.equal((await send('DELETE', '/api/passkey/' + p1, { token: u.token })).status, 200, 'another PRF passkey is left');
  let r = await send('DELETE', '/api/passkey/' + p2, { token: u.token });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'LAST_UNLOCK');
  assert.ok(await db.prepare('SELECT 1 FROM passkeys WHERE id = ?1').bind(p2).first(), 'still there');
  r = await send('DELETE', '/api/passkey/' + p2 + '?recoveryOnly=1', { token: u.token });
  assert.equal(r.status, 200, 'accepted with the warning');
  assert.equal((await send('DELETE', '/api/passkey/' + p2, { token: u.token })).status, 404);
  // An account with a passphrase (or a password) can remove its only PRF passkey.
  const g = await createGoogle();
  const gp = await addPrfPasskey(g.accountId);
  assert.equal((await send('DELETE', '/api/passkey/' + gp, { token: g.token })).status, 200);
});

// ----- 1.25.0 QA round: a stolen / old session can't strip or replace unlock wraps -----
test('aged session: removing the last PRF passkey (recoveryOnly) needs a proof', async () => {
  const u = await createGoogleNoGp();
  const p = await addPrfPasskey(u.accountId);
  await age(u.accountId);
  let r = await send('DELETE', '/api/passkey/' + p + '?recoveryOnly=1', { token: u.token });
  assert.equal(r.status, 403, 'no proof');
  r = await send('DELETE', '/api/passkey/' + p + '?recoveryOnly=1', { token: u.token, body: { google: await signed({ sub: 'someone-else-3' }) } });
  assert.equal(r.status, 403, 'another Google account');
  assert.ok(await db.prepare('SELECT 1 FROM passkeys WHERE id = ?1').bind(p).first(), 'still there');
  r = await send('DELETE', '/api/passkey/' + p + '?recoveryOnly=1', { token: u.token, body: { google: await signed({ sub: u.sub }) } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await send('DELETE', '/api/passkey/' + p, { token: u.token })).status, 404);
});

test('aged session: any passkey with a PRF wrap needs a proof to be removed; one without a wrap does not', async () => {
  const a = await createPassword();
  const p1 = await addPrfPasskey(a.accountId), plain = await addPrfPasskey(a.accountId, { prf: false });
  await age(a.accountId);
  assert.equal((await send('DELETE', '/api/passkey/' + p1, { token: a.token })).status, 403, 'a password account too: no proof');
  assert.equal((await send('DELETE', '/api/passkey/' + p1, { token: a.token, body: { authKey: rnd(32) } })).status, 403, 'wrong password');
  assert.equal((await send('DELETE', '/api/passkey/' + plain, { token: a.token })).status, 200, 'no wrap, nothing to strip');
  assert.equal((await send('DELETE', '/api/passkey/' + p1, { token: a.token, body: { authKey: a.authKey } })).status, 200, 'with the password');
  assert.equal((await send('DELETE', '/api/passkey/' + rnd(32), { token: a.token })).status, 404);
});

test('aged session: a PRF wrap is set once for free but replaced only with a proof', async () => {
  const u = await createGoogleNoGp();
  const fresh = await addPrfPasskey(u.accountId, { prf: false });
  await age(u.accountId);
  const w1 = rnd(60), w2 = rnd(60);
  let r = await send('POST', '/api/passkey/prf', { token: u.token, body: { id: fresh, wrappedPrf: w1 } });
  assert.equal(r.status, 200, 'the first wrap needs no proof: ' + JSON.stringify(r.body));
  r = await send('POST', '/api/passkey/prf', { token: u.token, body: { id: fresh, wrappedPrf: w2 } });
  assert.equal(r.status, 403, 'replacing it needs one');
  assert.equal((await db.prepare('SELECT wrapped_prf FROM passkeys WHERE id = ?1').bind(fresh).first()).wrapped_prf, w1, 'unchanged');
  r = await send('POST', '/api/passkey/prf', { token: u.token, body: { id: fresh, wrappedPrf: w2, google: await signed({ sub: u.sub }) } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await db.prepare('SELECT wrapped_prf FROM passkeys WHERE id = ?1').bind(fresh).first()).wrapped_prf, w2);
  assert.equal((await send('POST', '/api/passkey/prf', { token: u.token, body: { id: rnd(32), wrappedPrf: w1 } })).status, 404);
  // A fresh session replaces it directly (the repair right after signing in).
  const g = await createGoogleNoGp();
  const pk = await addPrfPasskey(g.accountId);
  assert.equal((await send('POST', '/api/passkey/prf', { token: g.token, body: { id: pk, wrappedPrf: w1 } })).status, 200, 'fresh session');
});

test('aged session: registering a passkey that carries a PRF wrap needs a proof', async () => {
  const u = await createGoogleNoGp();
  await age(u.accountId);
  let r = await send('POST', '/api/passkey/register', { token: u.token, body: { challengeId: rnd(22), name: 'Mine', wrappedPrf: rnd(60), credential: {} } });
  assert.equal(r.status, 403, 'no proof: ' + JSON.stringify(r.body));
  r = await send('POST', '/api/passkey/register', { token: u.token, body: { challengeId: rnd(22), name: 'Mine', wrappedPrf: rnd(60), credential: {}, google: await signed({ sub: u.sub }) } });
  assert.notEqual(r.status, 403, 'with the proof it goes on to check the credential (and fails there)');
  // Without a wrap there's no proof to ask for: it reaches the credential check.
  r = await send('POST', '/api/passkey/register', { token: u.token, body: { challengeId: rnd(22), name: 'Mine', credential: {} } });
  assert.notEqual(r.status, 403);
});
