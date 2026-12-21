// Accounts, sessions and passkeys for sync (docs/sync/accounts.md). The server never sees a password: it keeps only a
// salted HMAC verifier of the client's authKey.
import { b64urlDecode } from './b64.js';
import { HttpError, json, readObject, sha256Hex, timingSafeEqual, randomId, hex, rateLimit, rateBump, rateCheck } from './util.js';
import { findInvite } from './invites.js';
import { verifyRegistration, verifyAssertion, WebAuthnError } from './webauthn.js';
import { verifyGoogleIdToken, googleSubHash, GoogleTokenError } from './google.js';
import { fakeSalt, saltKeyStatements } from './salts.js';
import { runAccountDelete, signupInvite, SIGNUP_OWNER } from './household.js';

export const ACCOUNT_LIMITS = {
  sessionTtlMs: 400 * 86400000,      // a session unused for 400 days ends
  lastSeenEveryMs: 3600000,          // last_seen is written at most hourly
  challengeTtlMs: 5 * 60000,
  googleChallengeTtlMs: 10 * 60000,
  signupTicketTtlMs: 15 * 60000,
  freshMs: 15 * 60000,               // a session this young, signed in with the password or a passkey, counts as proof
  maxAccountsDefault: 10,
  maxPasskeys: 20,
  smallBody: 8 * 1024,
  passkeyBody: 32 * 1024,
  rate: {                            // per hour
    create: 5,                       // per IP
    failUser: 10, failIp: 30,        // failed password checks
    passkeyLogin: 30,                // per IP (options and sign-in each)
    passkeyRegister: 30,             // per account
    googleOptions: 60,               // per IP
    googleLogin: 30,                 // per IP (failed ones also count as failures)
    googleLink: 30,                  // per account
    saltLookup: 60,                  // per IP
    renamePerDay: 3,                 // per account, per UTC day
    renameTriesPerDay: 10,           // per account, per UTC day (every answer counts: the name check is an existence check)
    displayName: 30,                 // per account
    account: 600,                    // other account calls, per account
  },
};
const L = ACCOUNT_LIMITS;
const WRONG_LOGIN = 'Wrong username or password';
// One answer for every failed Google sign-in, so the server never says whether a Google account has an account here.
// A valid token with no account linked gets GOOGLE_NOT_LINKED + a sign-up ticket: only that Google account's holder learns it.
const GOOGLE_FAIL = 'Couldn’t sign in with that Google account';
const GOOGLE_RETRY = 'Google sign-in didn’t work – try again';
/** GOOGLE_ONLY=1 (production since Dec 2026, Mick: "Just Google sign ins"): passwords and passkeys are switched off. Stored
 *  verifiers and passkeys stay untouched but count for nothing, so Google is the only way in and the only proof. */
export const googleOnly = (env) => String(env?.GOOGLE_ONLY || '').trim() === '1';
let pwOn = true; // set from env at each route entry (env is the same for every request of a deployment)
export const setSignInMode = (env) => { pwOn = !googleOnly(env); };
/** A Google-created account has no password until one is added (empty verifier: no authKey can match). */
const hasPassword = (row) => pwOn && !!(row && row.auth_hash);
const GOOGLE_ONLY_ERR = () => new HttpError(410, 'Sign in with Google', { code: 'GOOGLE_ONLY' });

// ---------- Validation ----------
const bad = (m) => new HttpError(400, m);
export function normUsername(v) {
  const u = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (!/^[a-z0-9._-]{3,40}$/.test(u)) throw bad('Username must be 3–40 characters: letters, digits, . _ -');
  return u;
}
export function normDisplayName(v) {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') throw bad('Name must be text');
  const n = v.normalize('NFC').replace(/ {2,}/g, ' ').trim();
  if (!n) return null;
  if ([...n].length > 40) throw bad('Name can be up to 40 characters');
  if (/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\u2028\u2029]/u.test(n) || /[^\S ]/u.test(n)) throw bad('Name can’t contain control or invisible characters');
  if (/[\u3164\u115F\u1160\uFFA0\u2800\u034F\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/u.test(n)) throw bad('Name can’t contain blank-looking characters');
  if (!/[\p{L}\p{N}]/u.test(n)) throw bad('Name needs at least one letter or digit');
  if (/\p{M}{5,}/u.test(n)) throw bad('Name has too many combining marks');
  return n;
}
export function b64Exact(v, n, name) {
  const len = Math.ceil((n * 4) / 3);
  if (typeof v !== 'string' || v.length !== len || !/^[A-Za-z0-9_-]+$/.test(v)) throw bad(`Invalid ${name}`);
  try { if (b64urlDecode(v).length !== n) throw new Error(); } catch { throw bad(`Invalid ${name}`); }
  return v;
}
export const key32 = (v, name) => b64Exact(v, 32, name);
const given = (v) => v !== undefined && v !== null;
export function label(v, name) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s || s.length > 60 || /[\u0000-\u001f\u007f]/.test(s)) throw bad(`${name} must be 1–60 characters`);
  return s;
}
const credId = (v) => {
  if (typeof v !== 'string' || !v || v.length > 1366 || !/^[A-Za-z0-9_-]+$/.test(v)) throw bad('Invalid passkey id');
  return v;
};
// ---------- Secrets ----------
// authKey is a 256-bit PBKDF2 output that can't be brute-forced: a fast keyed hash is enough.
// Verifier = HMAC-SHA-256(key = random 16-byte per-account salt, message = the secret).
async function verifierHex(secretB64, saltB64) {
  const key = await crypto.subtle.importKey('raw', b64urlDecode(saltB64), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, b64urlDecode(secretB64)));
}
async function makeVerifier(secretB64) {
  const salt = randomId(16);
  return { salt, hash: await verifierHex(secretB64, salt) };
}
const DUMMY_SALT = 'AAAAAAAAAAAAAAAAAAAAAA';
const DUMMY_HASH = '0'.repeat(64);
/** Unknown accounts do the same work (same timing). */
async function checkSecret(row, secretB64) {
  if (!row) { timingSafeEqual(await verifierHex(secretB64, DUMMY_SALT), DUMMY_HASH); return false; }
  return timingSafeEqual(await verifierHex(secretB64, row.auth_salt), row.auth_hash);
}
async function failGuard(env, username, ip, now) {
  await rateCheck(env, 'lfu:' + username, L.rate.failUser, now);
  await rateCheck(env, 'lfi:' + ip, L.rate.failIp, now);
}
async function failCount(env, username, ip, now) {
  await rateBump(env, 'lfu:' + username, now);
  await rateBump(env, 'lfi:' + ip, now);
}
/** A session < 15 minutes old that came from the password, a new account, an owner's reset or a passkey counts as proof. */
const STRONG_VIA = ['password', 'create', 'reset', 'passkey', 'prf'];
function strongFresh(account, now) {
  return Number.isFinite(account.session_created) && now - account.session_created < L.freshMs && (!hasPassword(account) || STRONG_VIA.includes(account.session_via));
}
/** Proof for a destructive household change: the password's authKey (or, Google-only, the person's own Google), or a strong fresh session. */
export async function strongConfirm(env, account, b, ip, now) {
  setSignInMode(env);
  if (!pwOn) {
    if (strongFresh(account, now)) return;
    if (!given(b.google)) throw new HttpError(403, 'Confirm with Google');
    await failGuard(env, account.username, ip, now);
    const subHash = await googleIdentity(env, b.google, now);
    if (!subHash || !account.google_sub || !timingSafeEqual(subHash, account.google_sub)) { await failCount(env, account.username, ip, now); throw new HttpError(403, 'That Google account isn’t linked to this account'); }
    return;
  }
  if (given(b.authKey)) {
    if (!hasPassword(account)) throw new HttpError(403, 'This account has no password yet');
    const authKey = key32(b.authKey, 'authKey');
    await failGuard(env, account.username, ip, now);
    if (!(await checkSecret(account, authKey))) { await failCount(env, account.username, ip, now); throw new HttpError(403, 'Wrong password'); }
    return;
  }
  if (strongFresh(account, now)) return;
  throw new HttpError(403, 'Confirm with your password');
}
/** The columns a new password sets. */
export async function passwordCols(authKey, pwSalt) {
  const v = await makeVerifier(authKey);
  return { auth_salt: v.salt, auth_hash: v.hash, pw_kdf_salt: pwSalt };
}

// ---------- Sessions ----------
export async function newSession(env, accountId, deviceName, now, via = null) {
  const token = randomId(32), id = randomId(16);
  const tokenHash = await sha256Hex(token);
  const stmt = env.DB.prepare('INSERT INTO sessions (token_hash, id, account_id, device_name, created_at, last_seen, via) VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6)')
    .bind(tokenHash, id, accountId, deviceName, now, via);
  const stmtIf = (cond, ...args) => env.DB.prepare(`INSERT INTO sessions (token_hash, id, account_id, device_name, created_at, last_seen, via) SELECT ?1, ?2, ?3, ?4, ?5, ?5, ?6 WHERE ${cond}`)
    .bind(tokenHash, id, accountId, deviceName, now, via, ...args);
  return { token, id, tokenHash, stmt, stmtIf };
}

export async function authSession(request, env, now) {
  const m = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get('Authorization') || '');
  if (!m) throw new HttpError(401, 'Not signed in');
  const tokenHash = await sha256Hex(m[1]);
  const row = await env.DB.prepare(
    `SELECT s.id AS session_id, s.last_seen, s.created_at AS session_created, s.via AS session_via, a.* FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ?1`,
  ).bind(tokenHash).first();
  if (!row) {
    // A friend the owner removed: say so once (only the token hash is remembered).
    let gone = false;
    try { gone = !!(await env.DB.prepare('SELECT 1 FROM removed_sessions WHERE token_hash = ?1').bind(tokenHash).first()); } catch { /* migration 0004 not applied yet */ }
    if (gone) throw new HttpError(410, 'This account was removed from the server', { code: 'ACCOUNT_REMOVED' });
    throw new HttpError(401, 'Not signed in');
  }
  if (row.last_seen < now - L.sessionTtlMs) {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?1').bind(tokenHash).run();
    throw new HttpError(401, 'Not signed in');
  }
  if (now - row.last_seen >= L.lastSeenEveryMs) await env.DB.prepare('UPDATE sessions SET last_seen = ?2 WHERE token_hash = ?1').bind(tokenHash, now).run();
  return { tokenHash, sessionId: row.session_id, account: row };
}

const hasDataSql = 'EXISTS (SELECT 1 FROM records WHERE account_id = ?1)';
async function hasData(env, aid) {
  const r = await env.DB.prepare(`SELECT ${hasDataSql} AS d`).bind(aid).first();
  return !!(r && r.d);
}
async function signInExtras(env, row) {
  return { displayName: row.display_name || null, hasData: await hasData(env, row.id), hasPassword: hasPassword(row) };
}

function rpOf(request) {
  const origin = (request.headers.get('Origin') || '').replace(/\/+$/, '');
  let rpId;
  try { rpId = new URL(origin).hostname; } catch { throw new HttpError(403, 'Origin not allowed'); }
  return { origin, rpId };
}
async function newChallenge(env, purpose, accountId, now, ttl = L.challengeTtlMs, challenge = randomId(32)) {
  const id = randomId(16);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM challenges WHERE expires_at < ?1').bind(now),
    env.DB.prepare('INSERT INTO challenges (id, challenge, purpose, account_id, expires_at) VALUES (?1, ?2, ?3, ?4, ?5)')
      .bind(id, challenge, purpose, accountId, now + ttl),
  ]);
  return { id, challenge };
}
/** single use: deleted whether or not the response then verifies */
async function takeChallenge(env, id, purpose, accountId, now) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(id)) throw bad('Wrong or expired challenge');
  const row = await env.DB.prepare('DELETE FROM challenges WHERE id = ?1 AND purpose = ?2 AND (account_id IS ?3) RETURNING challenge, expires_at')
    .bind(id, purpose, accountId).first();
  if (!row || row.expires_at < now) throw bad('Wrong or expired challenge');
  return row.challenge;
}

/** The challenge is used up first and must be the token's nonce, so a token can't be replayed. */
export async function googleIdentity(env, b, now) {
  const clientId = String(env.GOOGLE_CLIENT_ID || '').trim();
  if (!clientId) throw new HttpError(404, 'Google sign-in isn’t set up on this server');
  if (!b || typeof b !== 'object') throw bad('Invalid Google sign-in');
  const nonce = await takeChallenge(env, b.challengeId, 'google', null, now);
  try {
    const { sub } = await verifyGoogleIdToken(b.idToken, { clientId, nonce, now });
    return await googleSubHash(sub);
  } catch (e) {
    if (e instanceof GoogleTokenError) return null;
    console.error('Google keys unavailable', e?.message);
    throw new HttpError(503, 'Can’t reach Google right now – try again');
  }
}
// Password and passkey ways in, refused when Google-only (old apps then show the server's "Sign in with Google").
const PW_ROUTES = new Set(['/api/account/create', '/api/account/salt', '/api/account/login', '/api/account/password']);
const GOOGLE_PATH = (path) => path === '/api/google' || path.startsWith('/api/google/');

// ---------- Routes ----------
export async function accountRoute(request, env, now, path, ip) {
  const M = request.method;
  const ok = (data, status = 200) => json({ ...data, now }, status);
  setSignInMode(env);
  if (!pwOn && (PW_ROUTES.has(path) || (path.startsWith('/api/passkey/') && M === 'POST'))) throw GOOGLE_ONLY_ERR();

  const authorizeCreate = async () => {
    if (!env.REGISTER_KEY) throw new HttpError(503, 'Server not set up: REGISTER_KEY is missing');
    await rateLimit(env, 'acr:' + ip, L.rate.create, now);
    const givenKey = request.headers.get('X-Register-Key') || '';
    const givenInvite = request.headers.get('X-Invite-Code') || '';
    const givenHh = request.headers.get('X-Household-Invite') || '';
    if (givenHh && !givenKey && !givenInvite) return { hhInvite: (await signupInvite(env, givenHh, now)).id };
    if (givenKey || !givenInvite) {
      if (!timingSafeEqual(await sha256Hex(givenKey), await sha256Hex(env.REGISTER_KEY))) throw new HttpError(403, 'Wrong register key');
      return null;
    }
    return findInvite(env, givenInvite, now);
  };
  /** Former names stay reserved for their account. */
  const nameTaken = async (username, exceptAccount = null) => !!(await env.DB.prepare(
    'SELECT 1 FROM accounts WHERE username = ?1 AND id IS NOT ?2 UNION ALL SELECT 1 FROM username_history WHERE username = ?1 AND account_id IS NOT ?2',
  ).bind(username, exceptAccount).first());
  const accountCap = async (username) => {
    const max = Number(env.MAX_ACCOUNTS) > 0 ? Number(env.MAX_ACCOUNTS) : L.maxAccountsDefault;
    const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM accounts').first();
    if (n >= max) throw new HttpError(503, 'Account limit reached');
    if (await nameTaken(username)) throw new HttpError(409, 'Username is taken');
  };
  const insertAccount = async (cols, inviteHash, deviceName) => {
    const accountId = randomId(16);
    const s = await newSession(env, accountId, deviceName, now, 'create');
    const all = { id: accountId, ...cols, created_at: now, updated_at: now, invited: inviteHash ? 1 : 0 };
    const names = Object.keys(all), args = Object.values(all);
    const marks = names.map((_, i) => `?${i + 1}`).join(', ');
    const insert = `INSERT INTO accounts (${names.join(', ')})`;
    const unameArg = `?${names.indexOf('username') + 1}`;
    const notFormer = `NOT EXISTS (SELECT 1 FROM username_history WHERE username = ${unameArg})`;
    try {
      if (inviteHash && typeof inviteHash === 'object') {
        const res = await env.DB.batch([
          env.DB.prepare(`UPDATE household_invites SET signup_account = ?2 WHERE id = ?1 AND state = 'open' AND expires_at > ?3 AND signup_account IS NULL
            AND NOT EXISTS (SELECT 1 FROM username_history WHERE username = ?4)
            AND EXISTS (${SIGNUP_OWNER.replace('?1', 'household_invites.household_id')})`).bind(inviteHash.hhInvite, accountId, now, cols.username),
          env.DB.prepare(`${insert} SELECT ${marks} WHERE EXISTS (SELECT 1 FROM household_invites WHERE id = ?${args.length + 1} AND signup_account = ?1)`)
            .bind(...args, inviteHash.hhInvite),
          s.stmtIf('EXISTS (SELECT 1 FROM accounts WHERE id = ?3)'),
        ]);
        if (res[0].meta.changes !== 1) {
          if (await nameTaken(cols.username)) throw new HttpError(409, 'Username is taken');
          await signupInvite(env, null, now, inviteHash.hhInvite);
          throw new HttpError(403, 'This invite link isn’t valid any more', { code: 'INVITE_INVALID' });
        }
      } else if (!inviteHash) {
        // A name that became someone's former name meanwhile is refused inside the insert itself.
        const res = await env.DB.batch([env.DB.prepare(`${insert} SELECT ${marks} WHERE ${notFormer}`).bind(...args), s.stmtIf('EXISTS (SELECT 1 FROM accounts WHERE id = ?3)')]);
        if (!res[0].meta.changes) throw new HttpError(409, 'Username is taken');
      } else {
        // One atomic batch: the conditional UPDATE spends the code; the account and session are only inserted when this request
        // won it. Any failure rolls the whole batch back, so a code is never used up without an account.
        const res = await env.DB.batch([
          env.DB.prepare('UPDATE invites SET used_at = ?2, account_id = ?3 WHERE code_hash = ?1 AND used_at IS NULL AND revoked = 0 AND expires_at > ?2 AND NOT EXISTS (SELECT 1 FROM username_history WHERE username = ?4)')
            .bind(inviteHash, now, accountId, cols.username),
          env.DB.prepare(`${insert} SELECT ${marks} WHERE EXISTS (SELECT 1 FROM invites WHERE code_hash = ?${args.length + 1} AND account_id = ?1)`)
            .bind(...args, inviteHash),
          s.stmtIf('EXISTS (SELECT 1 FROM accounts WHERE id = ?3)'),
        ]);
        if (res[0].meta.changes !== 1) {
          if (await nameTaken(cols.username)) throw new HttpError(409, 'Username is taken');
          throw new HttpError(403, 'Invalid or expired invite code');
        }
      }
    } catch (e) {
      if (e instanceof HttpError) throw e;
      if (/UNIQUE/i.test(String(e?.message))) {
        if (/google/i.test(String(e?.message))) throw new HttpError(409, 'This Google account is already linked to an account');
        throw new HttpError(409, 'Username is taken');
      }
      throw e;
    }
    return { accountId, username: cols.username, displayName: null, token: s.token, sessionId: s.id, invited: !!inviteHash };
  };

  if (path === '/api/account/create' && M === 'POST') {
    const inviteHash = await authorizeCreate();
    const b = await readObject(request, L.smallBody);
    const username = normUsername(b.username);
    const authKey = key32(b.authKey, 'authKey'), pwSalt = key32(b.pwSalt, 'pwSalt');
    const deviceName = label(b.deviceName, 'deviceName');
    await accountCap(username);
    const r = await insertAccount({ username, ...(await passwordCols(authKey, pwSalt)) }, inviteHash, deviceName);
    return ok(r, 201);
  }

  // The same work and the same shape for every name, never 404.
  if (path === '/api/account/salt' && M === 'POST') {
    await rateLimit(env, 'slk:' + ip, L.rate.saltLookup, now);
    const b = await readObject(request, L.smallBody);
    const username = normUsername(b.username);
    const [, keyRes, accRes] = await env.DB.batch([
      ...saltKeyStatements(env),
      env.DB.prepare('SELECT a.pw_kdf_salt FROM (SELECT ?1 AS u) q LEFT JOIN accounts a ON a.username = q.u').bind(username),
    ]);
    const key = keyRes.results[0].value;
    const a = accRes.results[0] || {};
    const fake = await fakeSalt(key, 'pw', username); // computed for every name, so timing tells nothing
    const salt = a.pw_kdf_salt || fake;
    return ok({ salt, v: 2 });
  }

  // ----- Google sign-in (SYNC.md › Google sign-in) -----
  if (path === '/api/google/options' && M === 'POST') {
    if (!String(env.GOOGLE_CLIENT_ID || '').trim()) throw new HttpError(404, 'Google sign-in isn’t set up on this server');
    await rateLimit(env, 'gko:' + ip, L.rate.googleOptions, now);
    const c = await newChallenge(env, 'google', null, now, L.googleChallengeTtlMs);
    return ok({ challengeId: c.id, nonce: c.challenge, clientId: String(env.GOOGLE_CLIENT_ID).trim() });
  }

  if (path === '/api/google/create' && M === 'POST') {
    const inviteHash = await authorizeCreate();
    const b = await readObject(request, L.smallBody);
    const username = normUsername(b.username);
    const pwCols = pwOn ? await passwordCols(key32(b.authKey, 'authKey'), key32(b.pwSalt, 'pwSalt')) : { auth_salt: '', auth_hash: '' };
    const deviceName = label(b.deviceName, 'deviceName');
    if (given(b.signupTicket) && !String(env.GOOGLE_CLIENT_ID || '').trim()) throw new HttpError(404, 'Google sign-in isn’t set up on this server');
    await accountCap(username); // "username taken" / "account limit" must not burn the one-time Google challenge or ticket
    const subHash = given(b.signupTicket) ? await takeChallenge(env, b.signupTicket, 'gsignup', null, now) : await googleIdentity(env, b, now);
    if (!subHash) throw bad(GOOGLE_RETRY);
    if (await env.DB.prepare('SELECT 1 FROM accounts WHERE google_sub = ?1').bind(subHash).first()) throw new HttpError(409, 'This Google account is already linked to an account');
    const r = await insertAccount({ username, ...pwCols, google_sub: subHash }, inviteHash, deviceName);
    return ok(r, 201);
  }

  if (path === '/api/google/login' && M === 'POST') {
    const b = await readObject(request, L.smallBody);
    const deviceName = label(b.deviceName, 'deviceName');
    await rateCheck(env, 'lfi:' + ip, L.rate.failIp, now);
    await rateLimit(env, 'gkl:' + ip, L.rate.googleLogin, now);
    const subHash = await googleIdentity(env, b, now);
    if (!subHash) { await rateBump(env, 'lfi:' + ip, now); throw new HttpError(401, GOOGLE_FAIL); }
    const row = await env.DB.prepare('SELECT * FROM accounts WHERE google_sub = ?1').bind(subHash).first();
    if (!row) {
      const t = await newChallenge(env, 'gsignup', null, now, L.signupTicketTtlMs, subHash);
      throw new HttpError(404, 'No account is linked to this Google account yet', { code: 'GOOGLE_NOT_LINKED', signupTicket: t.id });
    }
    const s = await newSession(env, row.id, deviceName, now, 'google');
    await s.stmt.run();
    return ok({ accountId: row.id, username: row.username, token: s.token, sessionId: s.id, invited: !!row.invited, ...(await signInExtras(env, row)) });
  }

  if (path === '/api/account/login' && M === 'POST') {
    const b = await readObject(request, L.smallBody);
    const username = normUsername(b.username);
    const authKey = key32(b.authKey, 'authKey');
    const deviceName = label(b.deviceName, 'deviceName');
    await failGuard(env, username, ip, now);
    const row = await env.DB.prepare('SELECT * FROM accounts WHERE username = ?1').bind(username).first();
    if (!(await checkSecret(row, authKey))) { await failCount(env, username, ip, now); throw new HttpError(401, WRONG_LOGIN); }
    const s = await newSession(env, row.id, deviceName, now, 'password');
    await s.stmt.run();
    return ok({ accountId: row.id, username: row.username, token: s.token, sessionId: s.id, invited: !!row.invited, ...(await signInExtras(env, row)) });
  }

  if (path === '/api/passkey/login/options' && M === 'POST') {
    await rateLimit(env, 'pko:' + ip, L.rate.passkeyLogin, now);
    const { rpId } = rpOf(request);
    const c = await newChallenge(env, 'login', null, now);
    return ok({ challengeId: c.id, options: { challenge: c.challenge, rpId, allowCredentials: [], userVerification: 'required', timeout: L.challengeTtlMs } });
  }

  if (path === '/api/passkey/login' && M === 'POST') {
    await rateLimit(env, 'pkl:' + ip, L.rate.passkeyLogin, now);
    const b = await readObject(request, L.passkeyBody);
    const deviceName = label(b.deviceName, 'deviceName');
    const cred = b.credential;
    if (!cred || typeof cred !== 'object') throw bad('credential is required');
    const id = credId(cred.id);
    const { origin, rpId } = rpOf(request);
    const challenge = await takeChallenge(env, b.challengeId, 'login', null, now);
    const pk = await env.DB.prepare(
      'SELECT p.alg, p.jwk, p.sign_count, a.* FROM passkeys p JOIN accounts a ON a.id = p.account_id WHERE p.id = ?1',
    ).bind(id).first();
    if (!pk) throw new HttpError(401, 'Unknown passkey');
    const uh = cred.response && cred.response.userHandle;
    if (uh !== undefined && uh !== null && uh !== pk.id) throw new HttpError(401, 'Passkey does not match the account');
    let res;
    try {
      res = await verifyAssertion(cred, { alg: pk.alg, jwk: JSON.parse(pk.jwk), signCount: pk.sign_count }, { challenge, origin, rpId });
    } catch (e) {
      if (e instanceof WebAuthnError) throw new HttpError(401, e.message);
      throw e;
    }
    const s = await newSession(env, pk.id, deviceName, now, 'passkey');
    await env.DB.batch([
      env.DB.prepare('UPDATE passkeys SET sign_count = ?2, last_used = ?3 WHERE id = ?1').bind(id, res.signCount, now),
      s.stmt,
    ]);
    return ok({ accountId: pk.id, username: pk.username, token: s.token, sessionId: s.id, invited: !!pk.invited, ...(await signInExtras(env, pk)) });
  }

  // ----- Everything below needs a session -----
  const isAuthed = path === '/api/account' || path.startsWith('/api/account/') || path.startsWith('/api/passkey/') || GOOGLE_PATH(path);
  if (!isAuthed) return null;
  const { tokenHash, sessionId, account } = await authSession(request, env, now);
  const aid = account.id;
  // An account with a password never accepts Google as proof, so a stolen session can't link its own Google and use it
  // to take the account over.
  const confirm = async (b, { fresh = false } = {}) => {
    if (fresh && strongFresh(account, now)) return;
    if (!hasPassword(account)) {
      if (b.google === undefined) throw new HttpError(403, 'Confirm with Google');
      await failGuard(env, account.username, ip, now);
      const subHash = await googleIdentity(env, b.google, now);
      if (!subHash || !account.google_sub || !timingSafeEqual(subHash, account.google_sub)) { await failCount(env, account.username, ip, now); throw new HttpError(403, 'That Google account isn’t linked to this account'); }
      return;
    }
    if (b.authKey === undefined && (b.google !== undefined || fresh)) throw new HttpError(403, 'This account has a password: confirm with it');
    const authKey = key32(b.authKey, 'authKey');
    await failGuard(env, account.username, ip, now);
    if (!(await checkSecret(account, authKey))) { await failCount(env, account.username, ip, now); throw new HttpError(403, 'Wrong password'); }
  };

  if (path === '/api/passkey/register/options' && M === 'POST') {
    await rateLimit(env, 'pkr:' + aid, L.rate.passkeyRegister, now);
    const { rpId } = rpOf(request);
    const existing = (await env.DB.prepare('SELECT id FROM passkeys WHERE account_id = ?1').bind(aid).all()).results;
    if (existing.length >= L.maxPasskeys) throw new HttpError(409, `At most ${L.maxPasskeys} passkeys`);
    const c = await newChallenge(env, 'register', aid, now);
    return ok({
      challengeId: c.id,
      options: {
        challenge: c.challenge,
        rp: { id: rpId, name: 'Daily Tracker' },
        user: { id: aid, name: account.username, displayName: account.username },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        timeout: L.challengeTtlMs,
        attestation: 'none',
        authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
        excludeCredentials: existing.map((r) => ({ type: 'public-key', id: r.id })),
      },
    });
  }

  if (path === '/api/passkey/register' && M === 'POST') {
    await rateLimit(env, 'pkr:' + aid, L.rate.passkeyRegister, now);
    const b = await readObject(request, L.passkeyBody);
    const name = label(b.name, 'name');
    // A new passkey is a new way in: only a strong fresh session or the password.
    await confirm(b, { fresh: true });
    if (!b.credential || typeof b.credential !== 'object') throw bad('credential is required');
    const { origin, rpId } = rpOf(request);
    const challenge = await takeChallenge(env, b.challengeId, 'register', aid, now);
    let reg;
    try { reg = await verifyRegistration(b.credential, { challenge, origin, rpId }); } catch (e) {
      if (e instanceof WebAuthnError) throw bad(e.message);
      throw e;
    }
    const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM passkeys WHERE account_id = ?1').bind(aid).first();
    if (n >= L.maxPasskeys) throw new HttpError(409, `At most ${L.maxPasskeys} passkeys`);
    const r = await env.DB.prepare(`INSERT INTO passkeys (id, account_id, alg, jwk, sign_count, name, created_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) ON CONFLICT(id) DO NOTHING`)
      .bind(reg.id, aid, reg.alg, JSON.stringify(reg.jwk), reg.signCount, name, now).run();
    if (!r.meta.changes) throw new HttpError(409, 'This passkey is already registered');
    return ok({ ok: true, id: reg.id });
  }

  if (path === '/api/google/link' && M === 'POST') {
    await rateLimit(env, 'gkr:' + aid, L.rate.googleLink, now);
    const b = await readObject(request, L.smallBody);
    const recent = strongFresh(account, now);
    if (!recent && hasPassword(account)) await confirm(b, { fresh: true }); // the password first: a wrong one must not use up the Google challenge
    const subHash = await googleIdentity(env, b, now);
    if (!subHash) throw new HttpError(403, GOOGLE_RETRY);
    if (!recent && !hasPassword(account) && (!account.google_sub || account.google_sub !== subHash)) throw new HttpError(403, 'Confirm with the Google account that is linked');
    if (account.google_sub && account.google_sub !== subHash) throw new HttpError(409, 'Another Google account is linked. Remove it first.');
    let r;
    try {
      r = await env.DB.prepare('UPDATE accounts SET google_sub = ?2 WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM accounts WHERE google_sub = ?2 AND id != ?1)')
        .bind(aid, subHash).run();
    } catch (e) {
      if (/UNIQUE/i.test(String(e?.message))) r = { meta: { changes: 0 } }; else throw e;
    }
    if (!r.meta.changes) throw new HttpError(409, 'This Google account is already linked to another account');
    return ok({ ok: true });
  }

  await rateLimit(env, 'acc:' + aid, L.rate.account, now);

  if (path === '/api/google' && M === 'DELETE') {
    if (!account.google_sub) throw new HttpError(404, 'Google sign-in isn’t on for this account');
    if (!hasPassword(account)) throw new HttpError(409, 'Add a password first');
    await confirm(await readObject(request, L.smallBody), { fresh: true });
    await env.DB.prepare('UPDATE accounts SET google_sub = NULL WHERE id = ?1').bind(aid).run();
    return ok({ ok: true });
  }

  if (path.startsWith('/api/passkey/') && M === 'DELETE') {
    const id = credId(path.slice('/api/passkey/'.length));
    // A passkey is a way in: removing it needs a fresh strong session or the password, and never the last way in.
    let b = {};
    try { b = await readObject(request, L.smallBody); } catch { b = {}; }
    if (!(await env.DB.prepare('SELECT 1 FROM passkeys WHERE id = ?1 AND account_id = ?2').bind(id, aid).first())) throw new HttpError(404, 'Passkey not found');
    await confirm(b, { fresh: true });
    const r = await env.DB.prepare(`DELETE FROM passkeys WHERE id = ?1 AND account_id = ?2 AND (EXISTS (SELECT 1 FROM accounts WHERE id = ?2 AND (auth_hash != '' OR google_sub IS NOT NULL))
      OR EXISTS (SELECT 1 FROM passkeys WHERE account_id = ?2 AND id != ?1))`).bind(id, aid).run();
    if (!r.meta.changes) throw new HttpError(409, 'This is your last way to sign in', { code: 'LAST_SIGNIN' });
    return ok({ ok: true });
  }

  if (path === '/api/account' && M === 'GET') {
    const [pks, sess, data, hm] = await env.DB.batch([
      env.DB.prepare('SELECT id, name, created_at, last_used FROM passkeys WHERE account_id = ?1 ORDER BY created_at').bind(aid),
      env.DB.prepare('SELECT id, device_name, created_at, last_seen FROM sessions WHERE account_id = ?1 ORDER BY last_seen DESC').bind(aid),
      env.DB.prepare(`SELECT ${hasDataSql} AS d`).bind(aid),
      env.DB.prepare('SELECT household_id, role FROM household_members WHERE account_id = ?1').bind(aid),
    ]);
    const hhRow = hm.results[0];
    return ok({
      household: hhRow ? { id: hhRow.household_id, role: hhRow.role } : null,
      accountId: aid, username: account.username, displayName: account.display_name || null, invited: !!account.invited, google: !!account.google_sub, hasPassword: hasPassword(account),
      records: account.records, bytes: account.bytes,
      pwSalt: account.pw_kdf_salt || null, hasData: !!data.results[0]?.d,
      googleOnly: !pwOn,
      passkeys: (pwOn ? pks.results : []).map((p) => ({ id: p.id, name: p.name, createdAt: p.created_at, lastUsed: p.last_used ?? null })),
      sessions: sess.results.map((s) => ({ id: s.id, deviceName: s.device_name, createdAt: s.created_at, lastSeen: s.last_seen, current: s.id === sessionId })),
    });
  }

  if (path === '/api/account/logout' && M === 'POST') {
    let devId = null;
    try { const b = await request.clone().json(); if (b && typeof b.deviceId === 'string' && b.deviceId.length <= 64) devId = b.deviceId; } catch { /* no body */ }
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?1').bind(tokenHash),
      env.DB.prepare('DELETE FROM household_devices WHERE device_id = ?1 AND account_id = ?2').bind(devId || '', aid),
    ]);
    return ok({ ok: true });
  }

  if (path.startsWith('/api/account/session/') && M === 'DELETE') {
    const id = path.slice('/api/account/session/'.length);
    if (!/^[A-Za-z0-9_-]{22}$/.test(id)) throw new HttpError(404, 'Session not found');
    const r = await env.DB.prepare('DELETE FROM sessions WHERE id = ?1 AND account_id = ?2').bind(id, aid).run();
    if (!r.meta.changes) throw new HttpError(404, 'Session not found');
    return ok({ ok: true, current: id === sessionId });
  }

  if (path === '/api/account/password' && M === 'POST') {
    const b = await readObject(request, L.smallBody);
    const newAuthKey = key32(b.newAuthKey, 'newAuthKey'), pwSalt = key32(b.pwSalt, 'pwSalt');
    // The current password, or a fresh sign-in with the password or a passkey. Every other session is signed out.
    await confirm(b, { fresh: !given(b.authKey) });
    const cols = await passwordCols(newAuthKey, pwSalt);
    const set = Object.keys(cols).map((c, i) => `${c} = ?${i + 3}`).join(', ');
    await env.DB.batch([
      env.DB.prepare(`UPDATE accounts SET ${set}, updated_at = ?2 WHERE id = ?1`).bind(aid, now, ...Object.values(cols)),
      env.DB.prepare('DELETE FROM sessions WHERE account_id = ?1 AND token_hash != ?2').bind(aid, tokenHash),
    ]);
    return ok({ ok: true });
  }

  if (path === '/api/account/username' && M === 'POST') {
    const b = await readObject(request, L.smallBody);
    const username = normUsername(b.username);
    await confirm(pwOn ? { authKey: b.authKey === undefined ? null : b.authKey } : b, { fresh: !pwOn });
    if (username === account.username) return ok({ ok: true, username });
    await rateLimit(env, 'd:rena:' + aid, L.rate.renameTriesPerDay, now); // every attempt counts ("taken" too)
    await rateCheck(env, 'd:ren:' + aid, L.rate.renamePerDay, now);
    if (await nameTaken(username, aid)) throw new HttpError(409, 'Username is taken');
    let res;
    try {
      res = await env.DB.batch([
        env.DB.prepare('UPDATE accounts SET username = ?2, updated_at = ?4 WHERE id = ?1 AND username = ?3 AND NOT EXISTS (SELECT 1 FROM username_history WHERE username = ?2 AND account_id != ?1)')
          .bind(aid, username, account.username, now),
        env.DB.prepare('DELETE FROM username_history WHERE username = ?2 AND account_id = ?1 AND EXISTS (SELECT 1 FROM accounts WHERE id = ?1 AND username = ?2)').bind(aid, username),
        env.DB.prepare('INSERT OR REPLACE INTO username_history (username, account_id, retired_at) SELECT ?2, ?1, ?4 WHERE EXISTS (SELECT 1 FROM accounts WHERE id = ?1 AND username = ?3)')
          .bind(aid, account.username, username, now),
      ]);
    } catch (e) {
      if (/UNIQUE/i.test(String(e?.message))) throw new HttpError(409, 'Username is taken');
      throw e;
    }
    if (!res[0].meta.changes) throw new HttpError(409, 'Username is taken');
    await rateBump(env, 'd:ren:' + aid, now);
    return ok({ ok: true, username });
  }

  if (path === '/api/account/display-name' && M === 'POST') {
    // Display name: cosmetic, session only. Never used for sign-in, salts, keys, limits or the passkey name.
    const b = await readObject(request, L.smallBody);
    await rateCheck(env, 'dn:' + aid, L.rate.displayName, now);
    const displayName = normDisplayName(b.displayName);
    await env.DB.prepare('UPDATE accounts SET display_name = ?2 WHERE id = ?1').bind(aid, displayName).run();
    await rateBump(env, 'dn:' + aid, now);
    return ok({ ok: true, displayName });
  }

  if (path === '/api/account' && M === 'DELETE') {
    await confirm(await readObject(request, L.smallBody), { fresh: !pwOn });
    // A last owner with others in the household gets 409 LAST_OWNER; otherwise its membership goes in the same batch.
    await runAccountDelete(env, aid, deleteAccountStatements(env, aid));
    return ok({ ok: true });
  }

  return null;
}

export function deleteAccountStatements(env, aid, { tombstone = false, now = 0 } = {}) {
  return [
    ...(tombstone ? [env.DB.prepare('UPDATE invites SET username = (SELECT username FROM accounts WHERE id = ?1) WHERE account_id = ?1').bind(aid), env.DB.prepare('INSERT OR IGNORE INTO removed_sessions (token_hash, removed_at) SELECT token_hash, ?2 FROM sessions WHERE account_id = ?1').bind(aid, now)] : []),
    // register-key devices have account_id NULL
    env.DB.prepare('DELETE FROM rules WHERE device_id IN (SELECT id FROM devices WHERE account_id = ?1)').bind(aid),
    env.DB.prepare('DELETE FROM fired WHERE device_id IN (SELECT id FROM devices WHERE account_id = ?1)').bind(aid),
    env.DB.prepare('DELETE FROM devices WHERE account_id = ?1').bind(aid),
    env.DB.prepare('DELETE FROM household_devices WHERE account_id = ?1').bind(aid),
    env.DB.prepare('DELETE FROM records WHERE account_id = ?1').bind(aid),
    env.DB.prepare('DELETE FROM passkeys WHERE account_id = ?1').bind(aid),
    env.DB.prepare('DELETE FROM challenges WHERE account_id = ?1').bind(aid),
    env.DB.prepare('DELETE FROM sessions WHERE account_id = ?1').bind(aid),
    env.DB.prepare('DELETE FROM username_history WHERE account_id = ?1').bind(aid),
    env.DB.prepare('DELETE FROM accounts WHERE id = ?1').bind(aid),
  ];
}

export async function purgeAccounts(env, now) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM challenges WHERE expires_at < ?1').bind(now),
    env.DB.prepare('DELETE FROM sessions WHERE last_seen < ?1').bind(now - L.sessionTtlMs),
  ]);
  try { await env.DB.prepare('DELETE FROM removed_sessions WHERE removed_at < ?1').bind(now - L.sessionTtlMs).run(); } catch (e) { console.error('tombstone purge failed', e?.message); }
}
