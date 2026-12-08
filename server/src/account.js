// Accounts, sessions and passkeys for sync (SYNC.md). The server never sees a password: the app
// sends authKey (from PBKDF2 on the device) and the server keeps only a salted HMAC verifier of it.
// Wrapped keys are opaque ciphertext to the server.
// Server 1.8.0 (SYNC.md › Password for all + username change): every wrap has a random salt made by the client and
// stored here (accounts.kdf = 2). Accounts made before keep the legacy salt L(username) (kdf = 1) until their one-time
// Security update (/api/account/kdf/switch, or /kdf/restart when they hold no data), which is one guarded D1 batch.
import { b64urlDecode, b64urlEncode } from './b64.js';
import { HttpError, json, readObject, sha256Hex, timingSafeEqual, randomId, hex, rateLimit, rateBump, rateCheck } from './util.js';
import { findInvite } from './invites.js';
import { verifyRegistration, verifyAssertion, WebAuthnError } from './webauthn.js';
import { verifyGoogleIdToken, googleSubHash, GoogleTokenError } from './google.js';
import { legacySalt, fakeSalt, saltKeyStatements, pwSaltOf } from './salts.js';
import { runAccountDelete, signupInvite, SIGNUP_OWNER } from './household.js';

export const ACCOUNT_LIMITS = {
  sessionTtlMs: 400 * 86400000,      // a session unused for 400 days ends
  lastSeenEveryMs: 3600000,          // last_seen is written at most hourly
  challengeTtlMs: 5 * 60000,
  googleChallengeTtlMs: 10 * 60000, // time to pick a username and passphrase after Google answered (create)
  signupTicketTtlMs: 15 * 60000,     // an unlinked Google sign-in's ticket to Create account
  freshMs: 15 * 60000,               // a session this young holds the data key in the app: counts as proof for some changes
  dueMs: 7 * 86400000,               // "Not now" for the Security update / Choose a password, then sync pauses
  maxAccountsDefault: 10,            // override with the MAX_ACCOUNTS var
  maxPasskeys: 20,
  smallBody: 8 * 1024,
  passkeyBody: 32 * 1024,
  rate: {                            // per hour
    create: 5,                       // per IP
    failUser: 10, failIp: 30,        // failed password / recovery checks
    passkeyLogin: 30,                // per IP (options and sign-in each)
    passkeyRegister: 30,             // per account
    googleOptions: 60,               // per IP (a challenge for each Google button shown)
    googleLogin: 30,                 // per IP (Google sign-ins, failed ones also count as failures)
    googleLink: 30,                  // per account (link, passphrase change)
    saltLookup: 60,                  // per IP
    renamePerDay: 3,                 // per account, per UTC day (successful renames)
    renameTriesPerDay: 10,           // per account, per UTC day (every answer counts: the name check is an existence check)
    displayName: 30,                 // per account: display name changes
    account: 600,                    // other account calls, per account
  },
};
const L = ACCOUNT_LIMITS;
const WRONG_LOGIN = 'Wrong username or password';
const WRONG_RECOVERY = 'Wrong username or recovery key';
// One answer for every failed Google sign-in (bad token), so the server never says whether a Google account has an
// account here. Since 1.8.0 a VALID token with no account linked gets 404 GOOGLE_NOT_LINKED + a sign-up ticket: only
// the holder of that Google account learns it.
const GOOGLE_FAIL = 'Couldn’t sign in with that Google account';
const GOOGLE_RETRY = 'Google sign-in didn’t work – try again';
const UPDATE_APP = () => new HttpError(409, 'Update the app to continue', { code: 'UPDATE_APP' });
const SECURITY_UPDATE_FIRST = () => new HttpError(409, 'Finish the security update first', { code: 'SECURITY_UPDATE_FIRST' });
/** A Google-created account has no password until one is added (empty verifier: no authKey can match). */
const hasPassword = (row) => !!(row && row.auth_hash);
const hasRecovery = (row) => !!(row && row.rec_hash);

// ---------- Validation ----------
const bad = (m) => new HttpError(400, m);
/** Username: trimmed, lower-cased, 3–40 of [a-z0-9._-]. */
export function normUsername(v) {
  const u = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (!/^[a-z0-9._-]{3,40}$/.test(u)) throw bad('Username must be 3–40 characters: letters, digits, . _ -');
  return u;
}
/** Display name: NFC, trimmed, 1–40 characters (code points), no control/format/separator characters (bidi, zero-width). Empty/null = clear (NULL). */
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
/** A base64url string (no padding) that decodes to exactly `n` bytes. */
export function b64Exact(v, n, name) {
  const len = Math.ceil((n * 4) / 3);
  if (typeof v !== 'string' || v.length !== len || !/^[A-Za-z0-9_-]+$/.test(v)) throw bad(`Invalid ${name}`);
  try { if (b64urlDecode(v).length !== n) throw new Error(); } catch { throw bad(`Invalid ${name}`); }
  return v;
}
const key32 = (v, name) => b64Exact(v, 32, name);
const given = (v) => v !== undefined && v !== null;
/** A wrapped data key: iv (12) + AES-GCM of a 32-byte key (32 + 16 tag) = 60 bytes. */
const wrapped = (v, name) => b64Exact(v, 60, name);
/** Device / passkey names: 1–60 characters, no control characters. */
export function label(v, name) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s || s.length > 60 || /[\u0000-\u001f\u007f]/.test(s)) throw bad(`${name} must be 1–60 characters`);
  return s;
}
const credId = (v) => {
  if (typeof v !== 'string' || !v || v.length > 1366 || !/^[A-Za-z0-9_-]+$/.test(v)) throw bad('Invalid passkey id');
  return v;
};
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/**
 * A recovery wrap with its random salt: `{ recAuth, wrappedRec, recSalt }`, all three or none (since 1.8.0 the
 * recovery key is optional). Returns null for none.
 */
function recoveryTriple(o, what = 'recovery key') {
  const n = ['recAuth', 'wrappedRec', 'recSalt'].filter((k) => given(o[k])).length;
  if (n === 0) return null;
  if (n !== 3) throw bad(`A ${what} needs recAuth, wrappedRec and recSalt`);
  return { recAuth: key32(o.recAuth, 'recAuth'), wrappedRec: wrapped(o.wrappedRec, 'wrappedRec'), recSalt: key32(o.recSalt, 'recSalt') };
}
/** PRF wraps re-made by the Security update: [{ id, wrappedPrf, prfSalt }], ids unique. */
function prfList(v) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > L.maxPasskeys) throw bad(`prf must be a list of at most ${L.maxPasskeys} passkeys`);
  const seen = new Set();
  return v.map((p, i) => {
    if (!isObj(p)) throw bad(`prf[${i}] must be an object`);
    const id = credId(p.id);
    if (seen.has(id)) throw bad(`prf[${i}]: duplicate passkey`);
    seen.add(id);
    return { id, wrappedPrf: wrapped(p.wrappedPrf, `prf[${i}].wrappedPrf`), prfSalt: key32(p.prfSalt, `prf[${i}].prfSalt`) };
  });
}

// ---------- Secrets ----------
// authKey and recAuth are 256-bit outputs of the client's PBKDF2 (600 000 iterations) / HKDF, so they
// can't be brute-forced: a fast keyed hash is enough (and fits the Workers free plan's CPU limit).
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
/** Check authKey / recAuth against an account row. Unknown accounts do the same work (same timing). */
async function checkSecret(row, kind, secretB64) {
  if (!row) { timingSafeEqual(await verifierHex(secretB64, DUMMY_SALT), DUMMY_HASH); return false; }
  const [salt, hash] = kind === 'rec' ? [row.rec_salt, row.rec_hash] : [row.auth_salt, row.auth_hash];
  return timingSafeEqual(await verifierHex(secretB64, salt), hash);
}
/** Failed password/recovery checks: 10/hour per username and 30/hour per IP, then 429. */
async function failGuard(env, username, ip, now) {
  await rateCheck(env, 'lfu:' + username, L.rate.failUser, now);
  await rateCheck(env, 'lfi:' + ip, L.rate.failIp, now);
}
async function failCount(env, username, ip, now) {
  await rateBump(env, 'lfu:' + username, now);
  await rateBump(env, 'lfi:' + ip, now);
}
/**
 * The data-key verifier (SYNC.md › Contract changes after server QA, 1): keyAuth = HKDF(dataKey, "daily-tracker/v1/
 * key-auth") proves the caller holds the account's dataKey (a stolen session token alone doesn't). Accounts without a
 * verifier (kdf 1, before their Security update) never match. Wrong → 403, counted like a wrong password.
 */
export async function requireKeyAuth(env, account, v, ip, now) {
  if (!given(v)) throw new HttpError(403, 'Confirm on a device that has your data unlocked (keyAuth missing)');
  const keyAuth = key32(v, 'keyAuth');
  await failGuard(env, account.username, ip, now);
  let good;
  if (!account.key_hash) { timingSafeEqual(await verifierHex(keyAuth, DUMMY_SALT), DUMMY_HASH); good = false; } else good = timingSafeEqual(await verifierHex(keyAuth, account.key_salt), account.key_hash);
  if (!good) { await failCount(env, account.username, ip, now); throw new HttpError(403, 'This device’s data key doesn’t match the account: sign in again'); }
}
/**
 * Proof for a destructive household change (SYNC.md › Households: delete household): the password's authKey, or a
 * strong fresh session (< 15 minutes and a password / create / recovery sign-in, or a valid keyAuth), as QA change 3.
 */
export async function strongConfirm(env, account, b, ip, now) {
  const fresh = Number.isFinite(account.session_created) && now - account.session_created < L.freshMs;
  if (given(b.authKey)) {
    if (!hasPassword(account)) throw new HttpError(403, 'This account has no password yet');
    const authKey = key32(b.authKey, 'authKey');
    await failGuard(env, account.username, ip, now);
    if (!(await checkSecret(account, 'auth', authKey))) { await failCount(env, account.username, ip, now); throw new HttpError(403, 'Wrong password'); }
    return;
  }
  if (fresh) {
    if (!hasPassword(account) || ['password', 'create', 'recovery'].includes(account.session_via)) return;
    if (given(b.keyAuth) && account.key_hash) { await requireKeyAuth(env, account, b.keyAuth, ip, now); return; }
  }
  throw new HttpError(403, 'Confirm with your password');
}
/** The verifier columns for a (new) dataKey's keyAuth. */
async function keyCols(keyAuth) {
  const v = await makeVerifier(keyAuth);
  return { key_salt: v.salt, key_hash: v.hash };
}

// ---------- Sessions ----------
/** A new session (token, public id) and its INSERT. `via`: how it signed in ('prf' = a passkey with a PRF wrap). */
export async function newSession(env, accountId, deviceName, now, via = null) {
  const token = randomId(32), id = randomId(16);
  const tokenHash = await sha256Hex(token);
  const stmt = env.DB.prepare('INSERT INTO sessions (token_hash, id, account_id, device_name, created_at, last_seen, via) VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6)')
    .bind(tokenHash, id, accountId, deviceName, now, via);
  /** The same INSERT, only when `cond` (SQL over the bound ?7.., e.g. "the switch just applied") holds. */
  const stmtIf = (cond, ...args) => env.DB.prepare(`INSERT INTO sessions (token_hash, id, account_id, device_name, created_at, last_seen, via) SELECT ?1, ?2, ?3, ?4, ?5, ?5, ?6 WHERE ${cond}`)
    .bind(tokenHash, id, accountId, deviceName, now, via, ...args);
  return { token, id, tokenHash, stmt, stmtIf };
}

/** The signed-in session for `Authorization: Bearer <token>`, with its account row. 401 otherwise. */
export async function authSession(request, env, now) {
  const m = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get('Authorization') || '');
  if (!m) throw new HttpError(401, 'Not signed in');
  const tokenHash = await sha256Hex(m[1]);
  const row = await env.DB.prepare(
    `SELECT s.id AS session_id, s.last_seen, s.created_at AS session_created, s.via AS session_via, a.* FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ?1`,
  ).bind(tokenHash).first();
  if (!row) {
    // A friend the owner removed: say so once, distinctly (the session rows are gone, only the token hash is remembered).
    // (An older database without the tombstone table just answers 401.)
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

/**
 * Sync pause (SYNC.md › The one-time switch): once "Not now" has run out, pull / push / files answer 403 until the
 * account chose a password (PASSWORD_REQUIRED) or finished its Security update (SECURITY_UPDATE_REQUIRED). The app
 * keeps everything local and its outbox, and retries afterwards.
 */
export function syncGate(account, now) {
  if (!hasPassword(account) && account.pw_due_at != null && now >= account.pw_due_at) throw new HttpError(403, 'Choose a password to keep syncing', { code: 'PASSWORD_REQUIRED' });
  if (account.kdf === 1 && account.kdf_due_at != null && now >= account.kdf_due_at) throw new HttpError(403, 'Finish the security update to keep syncing', { code: 'SECURITY_UPDATE_REQUIRED' });
}

/** Any synced data in the account: a record (tombstones and acct/registerKey count), a file or an upload in progress. */
const hasDataSql = '(EXISTS (SELECT 1 FROM records WHERE account_id = ?1) OR EXISTS (SELECT 1 FROM files WHERE account_id = ?1) OR EXISTS (SELECT 1 FROM file_uploads WHERE account_id = ?1))';
async function hasData(env, aid) {
  const r = await env.DB.prepare(`SELECT ${hasDataSql} AS d`).bind(aid).first();
  return !!(r && r.d);
}
/** What every sign-in answer adds since 1.8.0 (the app picks the Security update or the empty-account restart). */
async function signInExtras(env, row) {
  return { displayName: row.display_name || null, pwSalt: await pwSaltOf(row), kdf: row.kdf, hasData: await hasData(env, row.id), hasPassword: hasPassword(row), passphrase: !!row.wrapped_gp };
}
/** The salt of a passkey's PRF wrap: stored (kdf 2) or L(username) (kdf 1; computed, never stored). */
async function prfSaltOf(row, stored) {
  return row.kdf === 2 ? stored || null : legacySalt(row.username);
}

/** Request Origin (already checked against ALLOWED_ORIGINS) and its hostname as the WebAuthn rpId. */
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
/** Use up a challenge (single use: deleted whether or not the response then verifies). */
async function takeChallenge(env, id, purpose, accountId, now) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(id)) throw bad('Wrong or expired challenge');
  const row = await env.DB.prepare('DELETE FROM challenges WHERE id = ?1 AND purpose = ?2 AND (account_id IS ?3) RETURNING challenge, expires_at')
    .bind(id, purpose, accountId).first();
  if (!row || row.expires_at < now) throw bad('Wrong or expired challenge');
  return row.challenge;
}

/**
 * The Google account behind `{ challengeId, idToken }`: the challenge (purpose 'google') is used up first and must be
 * the token's nonce, so a token can't be replayed. Returns the stored hash of its `sub`, or null when the token is wrong.
 */
async function googleIdentity(env, b, now) {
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
const GOOGLE_PATH = (path) => path === '/api/google' || path.startsWith('/api/google/');

/**
 * An approved link (SYNC.md › Approve from another device) used as proof for a password reset or the Security
 * update: same account, approved less than 15 minutes ago, the new device's linkSecret, single use (used up here).
 */
export async function useLinkProof(env, aid, p, now) {
  const fail = () => new HttpError(403, 'This approval has expired: approve again from your other device');
  if (typeof p.linkId !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(p.linkId)) throw fail();
  const secret = key32(p.linkSecret, 'linkSecret');
  const hash = b64urlEncode(await crypto.subtle.digest('SHA-256', b64urlDecode(secret)));
  const row = await env.DB.prepare('SELECT * FROM links WHERE id = ?1').bind(p.linkId).first();
  if (!row || row.account_id !== aid || !timingSafeEqual(row.secret_hash, hash) || !['approved', 'collected'].includes(row.state)
    || row.proof_used_at != null || !(now - row.approved_at < L.freshMs)) throw fail();
  const r = await env.DB.prepare('UPDATE links SET proof_used_at = ?2 WHERE id = ?1 AND proof_used_at IS NULL').bind(row.id, now).run();
  if (!r.meta.changes) throw fail();
  return row;
}

// ---------- Routes ----------
/** Handle /api/account*, /api/passkey/*, /api/google*. Returns a Response, or null for an unknown route. */
export async function accountRoute(request, env, now, path, ip) {
  const M = request.method;
  const ok = (data, status = 200) => json({ ...data, now }, status);

  // Account creation is authorised by the register key (the server owner's) or by a single-use invite code (X-Invite-Code).
  const authorizeCreate = async () => {
    if (!env.REGISTER_KEY) throw new HttpError(503, 'Server not set up: REGISTER_KEY is missing');
    await rateLimit(env, 'acr:' + ip, L.rate.create, now);
    const givenKey = request.headers.get('X-Register-Key') || '';
    const givenInvite = request.headers.get('X-Invite-Code') || '';
    // A household invite link (SYNC.md › Households › Invites): one sign-up per invite, counted as an invited account.
    const givenHh = request.headers.get('X-Household-Invite') || '';
    if (givenHh && !givenKey && !givenInvite) return { hhInvite: (await signupInvite(env, givenHh, now)).id };
    if (givenKey || !givenInvite) {
      if (!timingSafeEqual(await sha256Hex(givenKey), await sha256Hex(env.REGISTER_KEY))) throw new HttpError(403, 'Wrong register key');
      return null;
    }
    return findInvite(env, givenInvite, now);
  };
  /** Any current name, or a name another account used before (former names stay reserved for their account). */
  const nameTaken = async (username, exceptAccount = null) => !!(await env.DB.prepare(
    'SELECT 1 FROM accounts WHERE username = ?1 AND id IS NOT ?2 UNION ALL SELECT 1 FROM username_history WHERE username = ?1 AND account_id IS NOT ?2',
  ).bind(username, exceptAccount).first());
  const accountCap = async (username) => {
    const max = Number(env.MAX_ACCOUNTS) > 0 ? Number(env.MAX_ACCOUNTS) : L.maxAccountsDefault;
    const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM accounts').first();
    if (n >= max) throw new HttpError(503, 'Account limit reached');
    if (await nameTaken(username)) throw new HttpError(409, 'Username is taken');
  };
  /** Insert the account (cols: column → value) and its first session; with an invite, spend the code in the same batch. */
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
        // A household invite: the invite is marked used for a sign-up (once) in the same batch as the account.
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
          await signupInvite(env, null, now, inviteHash.hhInvite); // INVITE_SIGNUP_NOT_ALLOWED when the owners changed meanwhile
          throw new HttpError(403, 'This invite link isn’t valid any more', { code: 'INVITE_INVALID' });
        }
      } else if (!inviteHash) {
        // A name that became someone's former name meanwhile is refused inside the insert itself.
        const res = await env.DB.batch([env.DB.prepare(`${insert} SELECT ${marks} WHERE ${notFormer}`).bind(...args), s.stmtIf('EXISTS (SELECT 1 FROM accounts WHERE id = ?3)')]);
        if (!res[0].meta.changes) throw new HttpError(409, 'Username is taken');
      } else {
        // One atomic batch: the conditional UPDATE spends the code (only if still unused, unrevoked and
        // unexpired, and the name isn't someone's former name); the account and session are only inserted when this
        // request won it. Any failure (e.g. a username race) rolls the whole batch back, so a code is never used up
        // without an account.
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
  /** Columns of a new (kdf 2) account's password and optional recovery key. */
  const newAccountCols = async (authKey, wrappedPw, pwSalt, rec, keyAuth) => {
    const auth = await makeVerifier(authKey);
    const r = rec ? await makeVerifier(rec.recAuth) : { salt: DUMMY_SALT, hash: '' };
    return {
      auth_salt: auth.salt, auth_hash: auth.hash, wrapped_pw: wrappedPw, pw_kdf_salt: pwSalt,
      rec_salt: r.salt, rec_hash: r.hash, wrapped_rec: rec ? rec.wrappedRec : '', rec_kdf_salt: rec ? rec.recSalt : null, kdf: 2,
      ...(await keyCols(keyAuth)),
    };
  };

  if (path === '/api/account/create' && M === 'POST') {
    const inviteHash = await authorizeCreate();
    const b = await readObject(request, L.smallBody);
    // An older app (no random salt): no new legacy account is ever made.
    if (!given(b.pwSalt)) throw UPDATE_APP();
    const username = normUsername(b.username);
    const authKey = key32(b.authKey, 'authKey'), wrappedPw = wrapped(b.wrappedPw, 'wrappedPw'), pwSalt = key32(b.pwSalt, 'pwSalt');
    const keyAuth = key32(b.keyAuth, 'keyAuth');
    const rec = recoveryTriple(b);
    const deviceName = label(b.deviceName, 'deviceName');
    await accountCap(username);
    const r = await insertAccount({ username, ...(await newAccountCols(authKey, wrappedPw, pwSalt, rec, keyAuth)) }, inviteHash, deviceName);
    return ok(r, 201);
  }

  // Salt lookup (SYNC.md › Crypto: random salts): the same work and the same shape for every name, never 404.
  if (path === '/api/account/salt' && M === 'POST') {
    await rateLimit(env, 'slk:' + ip, L.rate.saltLookup, now);
    const b = await readObject(request, L.smallBody);
    const username = normUsername(b.username);
    const [, keyRes, accRes] = await env.DB.batch([
      ...saltKeyStatements(env),
      env.DB.prepare(`SELECT a.kdf, a.pw_kdf_salt, a.rec_kdf_salt, a.rec_hash, (SELECT COUNT(*) FROM username_history h WHERE h.username = q.u) AS former
        FROM (SELECT ?1 AS u) q LEFT JOIN accounts a ON a.username = q.u`).bind(username),
    ]);
    const key = keyRes.results[0].value;
    const [fPw, fRec, leg] = await Promise.all([fakeSalt(key, 'pw', username), fakeSalt(key, 'rec', username), legacySalt(username)]);
    const a = accRes.results[0] || {};
    let salt = fPw, recSalt = fRec;
    if (a.kdf === 2) { salt = a.pw_kdf_salt; if (a.rec_hash && a.rec_kdf_salt) recSalt = a.rec_kdf_salt; } else if (a.kdf === 1) salt = leg; // accepted temporary leak
    return ok({ salt, recSalt, v: 2 });
  }

  // ----- Google sign-in (SYNC.md › Google sign-in) -----
  if (path === '/api/google/options' && M === 'POST') {
    if (!String(env.GOOGLE_CLIENT_ID || '').trim()) throw new HttpError(404, 'Google sign-in isn’t set up on this server');
    await rateLimit(env, 'gko:' + ip, L.rate.googleOptions, now);
    const c = await newChallenge(env, 'google', null, now, L.googleChallengeTtlMs);
    return ok({ challengeId: c.id, nonce: c.challenge, clientId: String(env.GOOGLE_CLIENT_ID).trim() });
  }

  if (path === '/api/google/create' && M === 'POST') {
    // Like /api/account/create, with Google attached. Since 1.8.0 a password is required (Google and the password are
    // equal ways in; the passphrase is retired); the recovery key is optional. Google is proven by a fresh token, or by
    // the sign-up ticket an unlinked Google sign-in got (single use, bound to that Google account).
    const inviteHash = await authorizeCreate();
    const b = await readObject(request, L.smallBody);
    if (!given(b.authKey) || !given(b.pwSalt) || !given(b.wrappedPw)) throw UPDATE_APP(); // the old password-less shape
    if (given(b.wrappedGp)) throw bad('wrappedGp is no longer accepted: the account has a password');
    const username = normUsername(b.username);
    const authKey = key32(b.authKey, 'authKey'), wrappedPw = wrapped(b.wrappedPw, 'wrappedPw'), pwSalt = key32(b.pwSalt, 'pwSalt');
    const keyAuth = key32(b.keyAuth, 'keyAuth');
    const rec = recoveryTriple(b);
    const deviceName = label(b.deviceName, 'deviceName');
    if (given(b.signupTicket) && !String(env.GOOGLE_CLIENT_ID || '').trim()) throw new HttpError(404, 'Google sign-in isn’t set up on this server');
    await accountCap(username); // "username taken" / "account limit" must not burn the one-time Google challenge or ticket
    const subHash = given(b.signupTicket) ? await takeChallenge(env, b.signupTicket, 'gsignup', null, now) : await googleIdentity(env, b, now);
    if (!subHash) throw bad(GOOGLE_RETRY);
    if (await env.DB.prepare('SELECT 1 FROM accounts WHERE google_sub = ?1').bind(subHash).first()) throw new HttpError(409, 'This Google account is already linked to an account');
    const r = await insertAccount({ username, ...(await newAccountCols(authKey, wrappedPw, pwSalt, rec, keyAuth)), google_sub: subHash }, inviteHash, deviceName);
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
      // A valid token, no account linked: a single-use ticket to Create account with this Google account (only its holder learns this).
      const t = await newChallenge(env, 'gsignup', null, now, L.signupTicketTtlMs, subHash);
      throw new HttpError(404, 'No account is linked to this Google account yet', { code: 'GOOGLE_NOT_LINKED', signupTicket: t.id });
    }
    const s = await newSession(env, row.id, deviceName, now, 'google');
    await s.stmt.run();
    // Only now (Google proved who it is): the account's passkeys with their PRF wraps (and salts), so a new device can
    // unlock with a passkey (allowCredentials = these ids). A wrap is useless without that authenticator's PRF output.
    const prf = (await env.DB.prepare('SELECT id, wrapped_prf, prf_kdf_salt FROM passkeys WHERE account_id = ?1 AND wrapped_prf IS NOT NULL ORDER BY created_at').bind(row.id).all()).results;
    const prfKeys = [];
    for (const p of prf) prfKeys.push({ id: p.id, wrappedPrf: p.wrapped_prf, prfSalt: await prfSaltOf(row, p.prf_kdf_salt) });
    return ok({ accountId: row.id, username: row.username, token: s.token, sessionId: s.id, wrappedGp: row.wrapped_gp || null, invited: !!row.invited, prfKeys, ...(await signInExtras(env, row)) });
  }

  if (path === '/api/account/login' && M === 'POST') {
    const b = await readObject(request, L.smallBody);
    const username = normUsername(b.username);
    const authKey = key32(b.authKey, 'authKey');
    const deviceName = label(b.deviceName, 'deviceName');
    await failGuard(env, username, ip, now);
    const row = await env.DB.prepare('SELECT * FROM accounts WHERE username = ?1').bind(username).first();
    if (!(await checkSecret(row, 'auth', authKey))) { await failCount(env, username, ip, now); throw new HttpError(401, WRONG_LOGIN); }
    const s = await newSession(env, row.id, deviceName, now, 'password');
    await s.stmt.run();
    return ok({ accountId: row.id, username: row.username, token: s.token, sessionId: s.id, wrappedPw: row.wrapped_pw, invited: !!row.invited, ...(await signInExtras(env, row)) });
  }

  if ((path === '/api/account/recover/start' || path === '/api/account/recover/finish') && M === 'POST') {
    // recAuth: from L(typed name) (legacy accounts); recAuth2: from the stored recSalt (switched accounts). The one for
    // the account's kdf is checked: one verifier check either way.
    const finish = path.endsWith('/finish');
    const b = await readObject(request, L.smallBody);
    const username = normUsername(b.username);
    const recAuth = given(b.recAuth) ? key32(b.recAuth, 'recAuth') : null;
    const recAuth2 = given(b.recAuth2) ? key32(b.recAuth2, 'recAuth2') : null;
    if (!recAuth && !recAuth2) throw bad('Invalid recAuth');
    let newAuthKey, newWrappedPw, deviceName, pwSalt = null, rec = null, recMode = null, keyAuth = null;
    if (finish) {
      newAuthKey = key32(b.newAuthKey, 'newAuthKey');
      newWrappedPw = wrapped(b.newWrappedPw, 'newWrappedPw');
      deviceName = label(b.deviceName, 'deviceName');
      if (given(b.pwSalt)) pwSalt = key32(b.pwSalt, 'pwSalt');
    }
    await failGuard(env, username, ip, now);
    const row = await env.DB.prepare('SELECT * FROM accounts WHERE username = ?1').bind(username).first();
    const proof = row ? (row.kdf === 2 ? recAuth2 : recAuth) : null;
    let good = false;
    if (proof) good = await checkSecret(row, 'rec', proof); else await checkSecret(null, 'rec', recAuth2 || recAuth);
    if (!good) { await failCount(env, username, ip, now); throw new HttpError(401, WRONG_RECOVERY); }
    if (!finish) return ok({ wrappedRec: row.wrapped_rec, recSalt: row.kdf === 2 ? row.rec_kdf_salt : await legacySalt(row.username), kdf: row.kdf });
    if (row.kdf === 2 && !pwSalt) throw bad('Invalid pwSalt');
    if (row.kdf === 1 && pwSalt) {
      // The new app on an unswitched account: the reset IS its Security update (same batch). The recovery key just used
      // is proven, so "rewrap" needs no old proof; no passkey is at hand, so every PRF wrap is cleared.
      const r = isObj(b.recovery) ? b.recovery : null;
      if (!r || !['rewrap', 'new', 'none'].includes(r.mode)) throw bad('recovery.mode must be rewrap, new or none');
      recMode = r.mode;
      rec = recMode === 'none' ? null : recoveryTriple(r);
      if (recMode !== 'none' && !rec) throw bad('A recovery key needs recAuth, wrappedRec and recSalt');
      keyAuth = key32(b.keyAuth, 'keyAuth'); // the data-key verifier starts with the switch
    }
    // New password; every other device is signed out; Google is unlinked (the user's decision); the passphrase goes.
    const auth = await makeVerifier(newAuthKey);
    const s = await newSession(env, row.id, deviceName, now, 'recovery');
    if (row.kdf === 1 && !pwSalt) {
      // An older app on an unswitched account: as before (legacy salt). Sessions change only if the update applied.
      const applied = 'EXISTS (SELECT 1 FROM accounts WHERE id = ?1 AND auth_salt = ?2)';
      const res = await env.DB.batch([
        env.DB.prepare('UPDATE accounts SET auth_salt = ?2, auth_hash = ?3, wrapped_pw = ?4, updated_at = ?5, google_sub = NULL, wrapped_gp = NULL WHERE id = ?1 AND kdf = 1').bind(row.id, auth.salt, auth.hash, newWrappedPw, now),
        env.DB.prepare(`DELETE FROM sessions WHERE account_id = ?1 AND ${applied}`).bind(row.id, auth.salt),
        s.stmtIf('EXISTS (SELECT 1 FROM accounts WHERE id = ?3 AND auth_salt = ?7)', auth.salt),
      ]);
      if (!res[0].meta.changes) throw new HttpError(409, 'The account changed meanwhile – try again', { code: 'ALREADY_SWITCHED' });
    } else {
      const sw = row.kdf === 1;
      const cols = { auth_hash: auth.hash, wrapped_pw: newWrappedPw, pw_kdf_salt: pwSalt, updated_at: now, google_sub: null, wrapped_gp: null, pw_due_at: null };
      if (sw) Object.assign(cols, await recoveryCols(rec), await keyCols(keyAuth), { kdf: 2, kdf_due_at: null });
      const set = ["auth_salt = ?2", ...Object.keys(cols).map((c, i) => `${c} = ?${i + 3}`)].join(", ");
      const applied = 'EXISTS (SELECT 1 FROM accounts WHERE id = ?1 AND auth_salt = ?2)';
      const res = await env.DB.batch([
        env.DB.prepare(`UPDATE accounts SET ${set} WHERE id = ?1 AND kdf = ${row.kdf}`).bind(row.id, auth.salt, ...Object.values(cols)),
        ...(sw ? [env.DB.prepare(`UPDATE passkeys SET wrapped_prf = NULL, prf_kdf_salt = NULL, legacy_prf = 0 WHERE account_id = ?1 AND ${applied}`).bind(row.id, auth.salt)] : []),
        env.DB.prepare(`DELETE FROM sessions WHERE account_id = ?1 AND ${applied}`).bind(row.id, auth.salt),
        s.stmtIf('EXISTS (SELECT 1 FROM accounts WHERE id = ?3 AND auth_salt = ?7)', auth.salt),
      ]);
      if (!res[0].meta.changes) throw new HttpError(409, 'The account changed meanwhile – try again', { code: 'ALREADY_SWITCHED' });
    }
    return ok({ accountId: row.id, username: row.username, displayName: row.display_name || null, token: s.token, sessionId: s.id, invited: !!row.invited, googleRemoved: !!row.google_sub, kdf: pwSalt ? 2 : row.kdf, pwSalt: pwSalt || await legacySalt(row.username) });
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
      'SELECT p.alg, p.jwk, p.sign_count, p.wrapped_prf, p.prf_kdf_salt, p.legacy_prf, a.* FROM passkeys p JOIN accounts a ON a.id = p.account_id WHERE p.id = ?1',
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
    // via 'prf': this passkey has an unlock wrap (with keyAuth, a fresh session from it is proof for a password change);
    // 'prf-legacy': a kdf 1 account's wrap from before migration 0006 (proof for its Security update, SYNC.md).
    const via = !pk.wrapped_prf ? 'passkey' : (pk.kdf === 1 && pk.legacy_prf === 1 ? 'prf-legacy' : 'prf');
    const s = await newSession(env, pk.id, deviceName, now, via);
    await env.DB.batch([
      env.DB.prepare('UPDATE passkeys SET sign_count = ?2, last_used = ?3 WHERE id = ?1').bind(id, res.signCount, now),
      s.stmt,
    ]);
    // The PRF wrap and its salt only now, after the assertion verified (no leak).
    return ok({
      accountId: pk.id, username: pk.username, token: s.token, sessionId: s.id, wrappedPw: pk.wrapped_pw || null, wrappedPrf: pk.wrapped_prf || null,
      prfSalt: pk.wrapped_prf ? await prfSaltOf(pk, pk.prf_kdf_salt) : null, wrappedGp: pk.wrapped_gp || null, invited: !!pk.invited, ...(await signInExtras(env, pk)),
    });
  }

  // ----- Everything below needs a session -----
  const isAuthed = path === '/api/account' || path.startsWith('/api/account/') || path.startsWith('/api/passkey/') || GOOGLE_PATH(path);
  if (!isAuthed) return null;
  const { tokenHash, sessionId, account } = await authSession(request, env, now);
  const aid = account.id;
  const isFresh = () => Number.isFinite(account.session_created) && now - account.session_created < L.freshMs;
  /**
   * A fresh session that counts as proof (SYNC.md › Contract changes after server QA, 3): < 15 minutes old AND signed
   * in with the password / created / from recovery, or sending a valid keyAuth (it holds the dataKey). A Google or plain
   * passkey sign-in alone never counts. Legacy password-less accounts: any fresh session (as before).
   */
  const strongFresh = async (b) => {
    if (!isFresh()) return false;
    if (!hasPassword(account)) return true;
    if (['password', 'create', 'recovery'].includes(account.session_via)) return true;
    if (isObj(b) && given(b.keyAuth) && account.key_hash) { await requireKeyAuth(env, account, b.keyAuth, ip, now); return true; }
    return false;
  };

  // Password-confirmed changes. A wrong password is 403 (the session itself is still fine).
  // An account WITHOUT a password confirms with a fresh Google sign-in for its linked Google account instead
  // (`google: { challengeId, idToken }`); an account with a password never accepts Google as proof, so a stolen
  // session can't link its own Google and use it to take the account over.
  // `fresh`: some changes skip the proof for a strong fresh session (see strongFresh: < 15 minutes and a password /
  // create / recovery sign-in, or a valid keyAuth; any fresh session on a legacy password-less account).
  const confirm = async (b, { fresh = false } = {}) => {
    if (fresh && await strongFresh(b)) return;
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
    if (!(await checkSecret(account, 'auth', authKey))) { await failCount(env, account.username, ip, now); throw new HttpError(403, 'Wrong password'); }
  };
  /**
   * Proofs for the 1.8.0 changes (Security update, password change on kdf 2). `p` is the body's `proof` object, or the
   * body itself. Kinds: password `{ authKey }`, recovery key `{ recAuth }`, approved link `{ linkId, linkSecret, keyAuth }`
   * (kdf 2), a fresh session from a PRF passkey sign-in `{ prf: true, keyAuth }` (kdf 2; on kdf 1 only via 'prf-legacy',
   * no keyAuth); for an account without a password also a fresh Google token `{ google }` or a fresh session
   * `{ fresh: true }`. Returns { kind, link }.
   */
  const strongProof = async (p, allow) => {
    if (!isObj(p)) p = {};
    if (given(p.authKey) && allow.includes('password')) {
      if (!hasPassword(account)) throw new HttpError(403, 'This account has no password yet');
      await confirm({ authKey: p.authKey });
      return { kind: 'password' };
    }
    if (given(p.recAuth) && allow.includes('recovery')) {
      const recAuth = key32(p.recAuth, 'recAuth');
      await failGuard(env, account.username, ip, now);
      if (!(await checkSecret(account, 'rec', recAuth))) { await failCount(env, account.username, ip, now); throw new HttpError(403, 'Wrong recovery key'); }
      return { kind: 'recovery' };
    }
    // Link and passkey proofs need the data-key verifier too (a stolen session must not reset anything): kdf 2 only,
    // except a kdf 1 account's pre-0006 Face ID passkey for its Security update (via 'prf-legacy').
    if (given(p.linkId) && allow.includes('link')) {
      if (account.kdf !== 2) throw new HttpError(403, 'Finish the security update with your password first');
      await requireKeyAuth(env, account, p.keyAuth, ip, now); // before the single-use approval is spent
      return { kind: 'link', link: await useLinkProof(env, aid, p, now) };
    }
    if (p.prf === true && allow.includes('prf')) {
      const again = () => new HttpError(403, 'Sign in with your passkey again to confirm');
      if (!isFresh()) throw again();
      if (account.kdf === 2) {
        if (!['prf', 'prf-legacy'].includes(account.session_via)) throw again();
        await requireKeyAuth(env, account, p.keyAuth, ip, now);
      } else if (account.session_via !== 'prf-legacy') throw again();
      return { kind: 'prf' };
    }
    if (!hasPassword(account)) {
      if (given(p.google) && allow.includes('google')) { await confirm({ google: p.google }); return { kind: 'google' }; }
      if (p.fresh === true && allow.includes('fresh')) {
        if (!isFresh()) throw new HttpError(403, 'Confirm with Google');
        return { kind: 'fresh' };
      }
    }
    throw new HttpError(403, hasPassword(account) ? 'Confirm with your password' : 'Confirm with Google');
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
        user: { id: aid, name: account.username, displayName: account.username }, // id: the account id's bytes (base64url)
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        timeout: L.challengeTtlMs,
        attestation: 'none',
        authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
        excludeCredentials: existing.map((r) => ({ type: 'public-key', id: r.id })),
      },
    });
  }

  /**
   * A PRF wrap's salt by the account's kdf: kdf 2 needs the random salt (an older app without it → UPDATE_APP);
   * kdf 1 takes none (legacy salt, re-made or cleared by the Security update; a salt → SECURITY_UPDATE_FIRST).
   */
  const prfSaltFor = (b) => {
    if (account.kdf === 2) { if (!given(b.prfSalt)) throw UPDATE_APP(); return key32(b.prfSalt, 'prfSalt'); }
    if (given(b.prfSalt)) throw SECURITY_UPDATE_FIRST();
    return null;
  };

  if (path === '/api/passkey/register' && M === 'POST') {
    await rateLimit(env, 'pkr:' + aid, L.rate.passkeyRegister, now);
    const b = await readObject(request, L.passkeyBody);
    const name = label(b.name, 'name');
    const wrappedPrf = given(b.wrappedPrf) ? wrapped(b.wrappedPrf, 'wrappedPrf') : null;
    const prfSalt = wrappedPrf ? prfSaltFor(b) : null;
    // A new passkey is a new way in (and, once it has a wrap, a PRF proof): only a strong fresh session or the password.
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
    // The kdf is checked again in the insert: a wrap is never stored under a salt kind the account no longer has.
    const r = await env.DB.prepare(`INSERT INTO passkeys (id, account_id, alg, jwk, sign_count, wrapped_prf, name, created_at, prf_kdf_salt)
      SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9 WHERE ?6 IS NULL OR EXISTS (SELECT 1 FROM accounts WHERE id = ?2 AND kdf = ?10) ON CONFLICT(id) DO NOTHING`)
      .bind(reg.id, aid, reg.alg, JSON.stringify(reg.jwk), reg.signCount, wrappedPrf, name, now, prfSalt, account.kdf).run();
    if (!r.meta.changes) {
      if (await env.DB.prepare('SELECT 1 FROM passkeys WHERE id = ?1').bind(reg.id).first()) throw new HttpError(409, 'This passkey is already registered');
      throw new HttpError(409, 'The account changed meanwhile – try again');
    }
    return ok({ ok: true, id: reg.id });
  }

  if (path === '/api/google/link' && M === 'POST') {
    // Attach Google to this account. Since 1.8.0 the passphrase wrap is ignored for an account with a password (the
    // passphrase is retired); an older app's password-less account still sends (and replaces) it.
    await rateLimit(env, 'gkr:' + aid, L.rate.googleLink, now);
    const b = await readObject(request, L.smallBody);
    const wrappedGp = hasPassword(account) ? null : wrapped(b.wrappedGp, 'wrappedGp');
    const recent = await strongFresh(b);
    if (!recent && hasPassword(account)) await confirm(b, { fresh: true }); // the password first: a wrong one must not use up the Google challenge
    const subHash = await googleIdentity(env, b, now);
    if (!subHash) throw new HttpError(403, GOOGLE_RETRY);
    // An account without a password: the token being linked must be the already linked Google account (re-wrapping the passphrase).
    if (!recent && !hasPassword(account) && (!account.google_sub || account.google_sub !== subHash)) throw new HttpError(403, 'Confirm with the Google account that is linked');
    if (account.google_sub && account.google_sub !== subHash) throw new HttpError(409, 'Another Google account is linked. Remove it first.');
    let r;
    try {
      r = await env.DB.prepare('UPDATE accounts SET google_sub = ?2, wrapped_gp = CASE WHEN ?3 IS NULL THEN wrapped_gp ELSE ?3 END WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM accounts WHERE google_sub = ?2 AND id != ?1)')
        .bind(aid, subHash, wrappedGp).run();
    } catch (e) {
      if (/UNIQUE/i.test(String(e?.message))) r = { meta: { changes: 0 } }; else throw e;
    }
    if (!r.meta.changes) throw new HttpError(409, 'This Google account is already linked to another account');
    return ok({ ok: true });
  }

  if (path === '/api/google/passphrase' && M === 'POST') {
    await rateLimit(env, 'gkr:' + aid, L.rate.googleLink, now);
    const b = await readObject(request, L.smallBody);
    // Retired (SYNC.md › Password for all): only an older app's password-less, unswitched account may still set one.
    if (account.kdf === 2 || hasPassword(account)) throw new HttpError(409, 'The passphrase is replaced by your password', { code: 'PASSPHRASE_RETIRED' });
    const wrappedGp = wrapped(b.wrappedGp, 'wrappedGp');
    if (!account.google_sub) throw new HttpError(404, 'Google sign-in isn’t on for this account');
    await confirm(b, { fresh: true });
    const r = await env.DB.prepare('UPDATE accounts SET wrapped_gp = ?2 WHERE id = ?1 AND google_sub IS NOT NULL AND kdf = 1 AND auth_hash = \'\'').bind(aid, wrappedGp).run();
    if (!r.meta.changes) throw new HttpError(404, 'Google sign-in isn’t on for this account');
    return ok({ ok: true });
  }

  if (path === '/api/google/passphrase' && M === 'DELETE') {
    // Remove the passphrase wrap (Google stays linked). Allowed only while another way to unlock exists besides
    // the recovery key: a Face ID passkey with a PRF wrap, or a password. Same proof as changing it.
    await rateLimit(env, 'gkr:' + aid, L.rate.googleLink, now);
    const b = await readObject(request, L.smallBody);
    if (!account.wrapped_gp) throw new HttpError(404, 'No passphrase is set');
    const other = 'auth_hash != \'\' OR EXISTS (SELECT 1 FROM passkeys WHERE account_id = ?1 AND wrapped_prf IS NOT NULL)';
    if (!(await env.DB.prepare(`SELECT 1 FROM accounts WHERE id = ?1 AND (${other})`).bind(aid).first())) throw new HttpError(409, 'Turn on Face ID sign-in first', { code: 'LAST_UNLOCK' });
    await confirm(b, { fresh: true });
    // Checked again in the same statement, so a passkey removed meanwhile can't leave only the recovery key.
    const r = await env.DB.prepare(`UPDATE accounts SET wrapped_gp = NULL WHERE id = ?1 AND wrapped_gp IS NOT NULL AND (${other})`).bind(aid).run();
    if (!r.meta.changes) throw new HttpError(409, 'Turn on Face ID sign-in first', { code: 'LAST_UNLOCK' });
    return ok({ ok: true });
  }

  await rateLimit(env, 'acc:' + aid, L.rate.account, now);

  if (path === '/api/google' && M === 'DELETE') {
    if (!account.google_sub) throw new HttpError(404, 'Google sign-in isn’t on for this account');
    // Without a password, Google is the only way in (besides the recovery key): add a password first.
    if (!hasPassword(account)) throw new HttpError(409, 'Add a password first');
    await confirm(await readObject(request, L.smallBody), { fresh: true });
    await env.DB.prepare('UPDATE accounts SET google_sub = NULL, wrapped_gp = NULL WHERE id = ?1').bind(aid).run();
    return ok({ ok: true });
  }

  if (path === '/api/passkey/prf' && M === 'POST') {
    const b = await readObject(request, L.smallBody);
    const id = credId(b.id), wrappedPrf = wrapped(b.wrappedPrf, 'wrappedPrf');
    const prfSalt = prfSaltFor(b);
    const kdfOk = 'EXISTS (SELECT 1 FROM accounts WHERE id = ?2 AND kdf = ?5)';
    // Any wrap (the first one too: it makes the passkey a PRF proof) needs a strong fresh session or the password.
    if (!(await env.DB.prepare('SELECT 1 FROM passkeys WHERE id = ?1 AND account_id = ?2').bind(id, aid).first())) throw new HttpError(404, 'Passkey not found');
    await confirm(b, { fresh: true });
    const r = await env.DB.prepare(`UPDATE passkeys SET wrapped_prf = ?3, prf_kdf_salt = ?4, legacy_prf = 0 WHERE id = ?1 AND account_id = ?2 AND ${kdfOk}`).bind(id, aid, wrappedPrf, prfSalt, account.kdf).run();
    if (!r.meta.changes) throw new HttpError(409, 'The account changed meanwhile – try again');
    return ok({ ok: true });
  }

  if (path.startsWith('/api/passkey/') && M === 'DELETE') {
    const id = credId(path.slice('/api/passkey/'.length));
    // The last way to unlock besides the recovery key (no password, no passphrase, no other PRF passkey) is only
    // removed when the app says the person accepted that (?recoveryOnly=1, after a clear warning). Since 1.8.0 this
    // only matters for legacy password-less accounts: a switched account always has a password.
    const recoveryOnly = new URL(request.url).searchParams.get('recoveryOnly') === '1' ? 1 : 0;
    // Removing a passkey that holds an unlock wrap needs a fresh session or a proof in the body (a stolen/old session can't strip Face ID).
    const pk = await env.DB.prepare('SELECT wrapped_prf IS NOT NULL AS prf FROM passkeys WHERE id = ?1 AND account_id = ?2').bind(id, aid).first();
    if (!pk) throw new HttpError(404, 'Passkey not found');
    if (pk.prf) {
      let b = {};
      try { b = await readObject(request, L.smallBody); } catch { b = {}; }
      await confirm(b, { fresh: true });
    }
    const r = await env.DB.prepare(`DELETE FROM passkeys WHERE id = ?1 AND account_id = ?2 AND (?3 = 1 OR wrapped_prf IS NULL
      OR EXISTS (SELECT 1 FROM accounts WHERE id = ?2 AND (auth_hash != '' OR wrapped_gp IS NOT NULL))
      OR EXISTS (SELECT 1 FROM passkeys WHERE account_id = ?2 AND id != ?1 AND wrapped_prf IS NOT NULL))`).bind(id, aid, recoveryOnly).run();
    if (!r.meta.changes) {
      if (await env.DB.prepare('SELECT 1 FROM passkeys WHERE id = ?1 AND account_id = ?2').bind(id, aid).first()) throw new HttpError(409, 'This is the last way to unlock your data besides the recovery key', { code: 'LAST_UNLOCK' });
      throw new HttpError(404, 'Passkey not found');
    }
    return ok({ ok: true });
  }

  if (path === '/api/account' && M === 'GET') {
    const [pks, sess, files, uploads, data, kp, hm] = await env.DB.batch([
      env.DB.prepare('SELECT id, name, created_at, last_used, wrapped_prf IS NOT NULL AS prf FROM passkeys WHERE account_id = ?1 ORDER BY created_at').bind(aid),
      env.DB.prepare('SELECT id, device_name, created_at, last_seen FROM sessions WHERE account_id = ?1 ORDER BY last_seen DESC').bind(aid),
      env.DB.prepare('SELECT COUNT(*) AS n FROM files WHERE account_id = ?1').bind(aid),
      env.DB.prepare('SELECT COUNT(*) AS n FROM file_uploads WHERE account_id = ?1').bind(aid),
      env.DB.prepare(`SELECT ${hasDataSql} AS d`).bind(aid),
      env.DB.prepare('SELECT 1 AS x FROM account_keys WHERE account_id = ?1').bind(aid),
      env.DB.prepare('SELECT household_id, role FROM household_members WHERE account_id = ?1').bind(aid),
    ]);
    const hhRow = hm.results[0];
    return ok({
      keyPair: kp.results.length > 0, household: hhRow ? { id: hhRow.household_id, role: hhRow.role } : null,
      accountId: aid, username: account.username, displayName: account.display_name || null, invited: !!account.invited, google: !!account.google_sub, passphrase: !!account.wrapped_gp, hasPassword: hasPassword(account),
      records: account.records, bytes: account.bytes, files: files.results[0]?.n ?? 0, uploads: uploads.results[0]?.n ?? 0,
      pwSalt: await pwSaltOf(account), kdf: account.kdf, kdfDueAt: account.kdf_due_at ?? null, pwDueAt: account.pw_due_at ?? null,
      hasData: !!data.results[0]?.d, recovery: hasRecovery(account),
      passkeys: pks.results.map((p) => ({ id: p.id, name: p.name, createdAt: p.created_at, lastUsed: p.last_used ?? null, prf: !!p.prf })),
      sessions: sess.results.map((s) => ({ id: s.id, deviceName: s.device_name, createdAt: s.created_at, lastSeen: s.last_seen, current: s.id === sessionId })),
    });
  }

  if (path === '/api/account/logout' && M === 'POST') {
    // The device the app tied to this account for household pushes (as the client sends it) is untied with the session.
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

  if (path === '/api/account/kdf/shown' && M === 'POST') {
    // The app showed the Security update / Choose a password: the 7 days of "Not now" start the first time (set once,
    // by the server, so every device counts the same days).
    const due = now + L.dueMs;
    const r = await env.DB.prepare(`UPDATE accounts SET kdf_due_at = CASE WHEN kdf = 1 THEN COALESCE(kdf_due_at, ?2) ELSE NULL END,
      pw_due_at = CASE WHEN auth_hash = '' THEN COALESCE(pw_due_at, ?2) ELSE NULL END WHERE id = ?1 RETURNING kdf_due_at, pw_due_at`).bind(aid, due).first();
    return ok({ kdfDueAt: r?.kdf_due_at ?? null, pwDueAt: r?.pw_due_at ?? null });
  }

  if ((path === '/api/account/kdf/switch' || path === '/api/account/kdf/restart') && M === 'POST') {
    // The one-time Security update (switch: keeps the dataKey, re-wraps it under random salts) or the empty-account
    // restart (a brand-new dataKey; only while the account holds no data, decided inside the same transaction).
    const restart = path.endsWith('/restart');
    const b = await readObject(request, L.smallBody);
    if (account.kdf !== 1) throw new HttpError(409, 'The security update is already done', { code: 'ALREADY_SWITCHED' });
    const newAuthKey = key32(b.newAuthKey, 'newAuthKey'), newWrappedPw = wrapped(b.newWrappedPw, 'newWrappedPw'), pwSalt = key32(b.pwSalt, 'pwSalt');
    const keyAuth = key32(b.keyAuth, 'keyAuth'); // the data-key verifier starts here (restart: of the new dataKey)
    const r = isObj(b.recovery) ? b.recovery : {};
    const modes = restart ? ['new', 'none'] : ['rewrap', 'new', 'none'];
    if (!modes.includes(r.mode)) throw bad(`recovery.mode must be ${modes.join(', ')}`);
    const rec = r.mode === 'none' ? null : recoveryTriple(r);
    if (r.mode !== 'none' && !rec) throw bad('A recovery key needs recAuth, wrappedRec and recSalt');
    let oldRecAuth = null;
    if (r.mode === 'rewrap') {
      if (!hasRecovery(account)) throw bad('This account has no recovery key to keep');
      oldRecAuth = key32(r.oldRecAuth, 'oldRecAuth');
    }
    const prf = prfList(b.prf);
    if (prf.length) {
      const have = (await env.DB.prepare('SELECT id FROM passkeys WHERE account_id = ?1 AND id IN (SELECT value FROM json_each(?2))').bind(aid, JSON.stringify(prf.map((p) => p.id))).all()).results;
      if (have.length !== prf.length) throw new HttpError(404, 'Passkey not found');
    }
    if (oldRecAuth) {
      // "Type your recovery key": proven with its legacy recAuth, or the whole update is refused (failure limits).
      // Checked before the proof, so a typo doesn't use up a single-use link approval.
      await failGuard(env, account.username, ip, now);
      if (!(await checkSecret(account, 'rec', oldRecAuth))) { await failCount(env, account.username, ip, now); throw new HttpError(403, 'Wrong recovery key'); }
    }
    // kdf 1: the password, a pre-0006 Face ID passkey sign-in, or (password-less) Google / a fresh session; never a link.
    const proof = await strongProof(b.proof, ['password', 'prf', 'google', 'fresh']);
    const auth = await makeVerifier(newAuthKey);
    const cols = { auth_hash: auth.hash, wrapped_pw: newWrappedPw, pw_kdf_salt: pwSalt, ...(await recoveryCols(rec)), ...(await keyCols(keyAuth)),
      wrapped_gp: null, kdf: 2, kdf_due_at: null, pw_due_at: null, updated_at: now };
    const set = ["auth_salt = ?2", ...Object.keys(cols).map((c, i) => `${c} = ?${i + 3}`)].join(", ");
    // Later statements only act once this request's update is in (the server-made auth_salt is unique to it).
    const applied = 'EXISTS (SELECT 1 FROM accounts WHERE id = ?1 AND auth_salt = ?2)';
    const guard = restart ? `kdf = 1 AND NOT ${hasDataSql}` : 'kdf = 1';
    // Sessions: a switch proven by the password keeps them; any other proof is a reset (every other session ends,
    // except an approving device's); a restart ends every other session (they hold the old dataKey).
    const keepSessions = !restart && proof.kind === 'password';
    const stmts = [
      env.DB.prepare(`UPDATE accounts SET ${set} WHERE id = ?1 AND ${guard}`).bind(aid, auth.salt, ...Object.values(cols)),
      // Every PRF wrap not re-made here is cleared (the passkey still signs in: "Sign-in only"), never left legacy.
      env.DB.prepare(`UPDATE passkeys SET wrapped_prf = NULL, prf_kdf_salt = NULL, legacy_prf = 0 WHERE account_id = ?1 AND ${applied}`).bind(aid, auth.salt),
      ...prf.map((p) => env.DB.prepare(`UPDATE passkeys SET wrapped_prf = ?3, prf_kdf_salt = ?4, legacy_prf = 0 WHERE id = ?5 AND account_id = ?1 AND ${applied}`).bind(aid, auth.salt, p.wrappedPrf, p.prfSalt, p.id)),
      ...(keepSessions ? [] : [env.DB.prepare(`DELETE FROM sessions WHERE account_id = ?1 AND token_hash != ?3 AND ${applied}`).bind(aid, auth.salt, tokenHash)]),
    ];
    const res = await env.DB.batch(stmts);
    if (!res[0].meta.changes) {
      const now1 = await env.DB.prepare('SELECT kdf FROM accounts WHERE id = ?1').bind(aid).first();
      if (now1 && now1.kdf === 2) throw new HttpError(409, 'The security update is already done', { code: 'ALREADY_SWITCHED' });
      throw new HttpError(409, 'The account has data: use the security update', { code: 'HAS_DATA' });
    }
    return ok({ ok: true, kdf: 2 });
  }

  if (path === '/api/account/password' && M === 'POST') {
    const b = await readObject(request, L.smallBody);
    const newAuthKey = key32(b.newAuthKey, 'newAuthKey'), newWrappedPw = wrapped(b.newWrappedPw, 'newWrappedPw');
    if (account.kdf === 2) {
      // Switched account: a new random salt with every new password; the passphrase (if any was left) goes.
      if (!given(b.pwSalt)) throw UPDATE_APP(); // an older app's legacy request
      const pwSalt = key32(b.pwSalt, 'pwSalt');
      const proof = await strongProof(isObj(b.proof) ? b.proof : b, ['password', 'recovery', 'link', 'prf']);
      const auth = await makeVerifier(newAuthKey);
      // Every other device is signed out (this session stays; with a link proof also the approving device).
      const res = await env.DB.batch([
        env.DB.prepare('UPDATE accounts SET auth_salt = ?2, auth_hash = ?3, wrapped_pw = ?4, pw_kdf_salt = ?5, wrapped_gp = NULL, pw_due_at = NULL, updated_at = ?6 WHERE id = ?1 AND kdf = 2')
          .bind(aid, auth.salt, auth.hash, newWrappedPw, pwSalt, now),
        env.DB.prepare('DELETE FROM sessions WHERE account_id = ?1 AND token_hash != ?2 AND id IS NOT ?3 AND EXISTS (SELECT 1 FROM accounts WHERE id = ?1 AND auth_salt = ?4)')
          .bind(aid, tokenHash, proof.link ? proof.link.approved_by_session : null, auth.salt),
      ]);
      if (!res[0].meta.changes) throw new HttpError(409, 'The account changed meanwhile – try again');
      return ok({ ok: true });
    }
    // Unswitched account: the new app sends the Security update instead; an older app's legacy request still works.
    if (given(b.pwSalt)) throw SECURITY_UPDATE_FIRST();
    await confirm(b);
    const auth = await makeVerifier(newAuthKey);
    // Every other device is signed out (this session stays), only if the update applied (else nothing changed: 409).
    const res = await env.DB.batch([
      env.DB.prepare('UPDATE accounts SET auth_salt = ?2, auth_hash = ?3, wrapped_pw = ?4, updated_at = ?5 WHERE id = ?1 AND kdf = 1')
        .bind(aid, auth.salt, auth.hash, newWrappedPw, now),
      env.DB.prepare('DELETE FROM sessions WHERE account_id = ?1 AND token_hash != ?2 AND EXISTS (SELECT 1 FROM accounts WHERE id = ?1 AND auth_salt = ?3)').bind(aid, tokenHash, auth.salt),
    ]);
    if (!res[0].meta.changes) throw new HttpError(409, 'The account changed meanwhile – try again', { code: 'ALREADY_SWITCHED' });
    return ok({ ok: true });
  }

  if (path === '/api/account/recovery' && (M === 'POST' || M === 'DELETE')) {
    // Add / replace / remove the (optional) recovery key. Proof: the password, or a fresh session (the app holds the
    // data key then). Only on switched accounts: a new wrap is never stored under a legacy salt.
    let b = {};
    if (M === 'POST') b = await readObject(request, L.smallBody);
    else { try { b = await readObject(request, L.smallBody); } catch { b = {}; } }
    if (account.kdf !== 2) throw SECURITY_UPDATE_FIRST();
    const rec = M === 'POST' ? recoveryTriple(b) : null;
    if (M === 'POST' && !rec) throw bad('A recovery key needs recAuth, wrappedRec and recSalt');
    if (M === 'DELETE' && !hasRecovery(account)) throw new HttpError(404, 'No recovery key is set');
    if (given(b.authKey) || !(await strongFresh(b))) await confirm(b);
    const cols = await recoveryCols(rec);
    const set = Object.keys(cols).map((c, i) => `${c} = ?${i + 2}`).join(', ');
    await env.DB.prepare(`UPDATE accounts SET ${set} WHERE id = ?1 AND kdf = 2`).bind(aid, ...Object.values(cols)).run();
    return ok({ ok: true, recovery: !!rec });
  }

  if (path === '/api/account/username' && M === 'POST') {
    // Change the username (SYNC.md › Username change): password proof always, only after the Security update (no salt
    // depends on the name then), former names stay reserved for this account, 3 per day.
    const b = await readObject(request, L.smallBody);
    const username = normUsername(b.username);
    if (account.kdf !== 2) throw SECURITY_UPDATE_FIRST();
    await confirm({ authKey: b.authKey === undefined ? null : b.authKey });
    if (username === account.username) return ok({ ok: true, username });
    await rateLimit(env, 'd:rena:' + aid, L.rate.renameTriesPerDay, now); // every attempt counts ("taken" too)
    await rateCheck(env, 'd:ren:' + aid, L.rate.renamePerDay, now);
    if (await nameTaken(username, aid)) throw new HttpError(409, 'Username is taken');
    let res;
    try {
      res = await env.DB.batch([
        env.DB.prepare('UPDATE accounts SET username = ?2, updated_at = ?4 WHERE id = ?1 AND username = ?3 AND kdf = 2 AND NOT EXISTS (SELECT 1 FROM username_history WHERE username = ?2 AND account_id != ?1)')
          .bind(aid, username, account.username, now),
        // Own former name taken back: no longer a former name. The old name becomes one (only if the rename applied).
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
    // Display name (SYNC.md › Display name): cosmetic, session only. Never used for sign-in, salts, keys, limits or the passkey name.
    const b = await readObject(request, L.smallBody);
    await rateCheck(env, 'dn:' + aid, L.rate.displayName, now);
    const displayName = normDisplayName(b.displayName);
    await env.DB.prepare('UPDATE accounts SET display_name = ?2 WHERE id = ?1').bind(aid, displayName).run();
    await rateBump(env, 'dn:' + aid, now);
    return ok({ ok: true, displayName });
  }

  if (path === '/api/account' && M === 'DELETE') {
    await confirm(await readObject(request, L.smallBody));
    // In a household: a last owner with others in it gets 409 LAST_OWNER (SYNC.md › Households); otherwise its
    // membership, keys and grants go in the same batch.
    await runAccountDelete(env, aid, deleteAccountStatements(env, aid));
    return ok({ ok: true });
  }

  return null;
}

/** Columns for the recovery wrap: a new one (random salt) or none (`rec_hash = ''`: recovery calls fail like a wrong key). */
async function recoveryCols(rec) {
  if (!rec) return { rec_salt: DUMMY_SALT, rec_hash: '', wrapped_rec: '', rec_kdf_salt: null };
  const v = await makeVerifier(rec.recAuth);
  return { rec_salt: v.salt, rec_hash: v.hash, wrapped_rec: rec.wrappedRec, rec_kdf_salt: rec.recSalt };
}

/**
 * Every statement that removes an account and all its rows (records, files and their chunks, sessions, passkeys,
 * push devices and their reminder rules, former usernames, device links). Invites it used stay as history. With
 * `tombstone` the account's session token hashes are first copied to `removed_sessions`, so a removed friend's next
 * request gets 410 ACCOUNT_REMOVED instead of a plain 401 (nothing in that table can sign anyone in).
 */
export function deleteAccountStatements(env, aid, { tombstone = false, now = 0 } = {}) {
  return [
    ...(tombstone ? [env.DB.prepare('UPDATE invites SET username = (SELECT username FROM accounts WHERE id = ?1) WHERE account_id = ?1').bind(aid), env.DB.prepare('INSERT OR IGNORE INTO removed_sessions (token_hash, removed_at) SELECT token_hash, ?2 FROM sessions WHERE account_id = ?1').bind(aid, now)] : []),
    // The devices this account added for notifications go with it (register-key devices have account_id NULL).
    env.DB.prepare('DELETE FROM rules WHERE device_id IN (SELECT id FROM devices WHERE account_id = ?1)').bind(aid),
    env.DB.prepare('DELETE FROM fired WHERE device_id IN (SELECT id FROM devices WHERE account_id = ?1)').bind(aid),
    env.DB.prepare('DELETE FROM devices WHERE account_id = ?1').bind(aid),
    env.DB.prepare('DELETE FROM household_devices WHERE account_id = ?1').bind(aid),
    env.DB.prepare('DELETE FROM records WHERE account_id = ?1').bind(aid),
    env.DB.prepare('DELETE FROM file_chunks WHERE account_id = ?1').bind(aid),
    env.DB.prepare('DELETE FROM file_uploads WHERE account_id = ?1').bind(aid),
    env.DB.prepare('DELETE FROM files WHERE account_id = ?1').bind(aid),
    env.DB.prepare('DELETE FROM passkeys WHERE account_id = ?1').bind(aid),
    env.DB.prepare('DELETE FROM challenges WHERE account_id = ?1').bind(aid),
    env.DB.prepare('DELETE FROM sessions WHERE account_id = ?1').bind(aid),
    env.DB.prepare('DELETE FROM username_history WHERE account_id = ?1').bind(aid),
    env.DB.prepare('DELETE FROM links WHERE account_id = ?1').bind(aid),
    env.DB.prepare('DELETE FROM accounts WHERE id = ?1').bind(aid),
  ];
}

/** Daily purge: expired challenges, sessions unused for 400 days, device links an hour after they expired. */
export async function purgeAccounts(env, now) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM challenges WHERE expires_at < ?1').bind(now),
    env.DB.prepare('DELETE FROM sessions WHERE last_seen < ?1').bind(now - L.sessionTtlMs),
  ]);
  try { await env.DB.prepare('DELETE FROM removed_sessions WHERE removed_at < ?1').bind(now - L.sessionTtlMs).run(); } catch (e) { console.error('tombstone purge failed', e?.message); }
  try { await env.DB.prepare('DELETE FROM links WHERE expires_at < ?1').bind(now - 3600000).run(); } catch (e) { console.error('links purge failed', e?.message); }
}
